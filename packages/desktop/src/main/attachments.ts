// File-system side of "attach a file to a note". No Electron imports, so it can
// be unit-tested with temp directories.
//
// Layout: `<note dir>/<imagesDirName(note)>/files/<sanitized name>`. The
// renderer never supplies a destination; everything below is derived here
// from the note path. Nothing in this file calls a `shell.*` API. Opening a
// file (Ctrl+Click) happens in `attachmentOpenFlow.ts`, only after
// `resolveAttachmentTarget` below has approved the path.

import { constants as fsConstants, promises as fs } from "node:fs";
import type { Stats } from "node:fs";
import path from "node:path";
import {
  ATTACHMENTS_SUBFOLDER,
  MAX_ATTACHMENT_BYTES,
  MAX_NOTE_ATTACHMENT_BYTES,
  attachmentKindLabel,
  attachmentNameWithSuffix,
  buildAttachmentHref,
  hasImageExtension,
  isAllowedAttachmentName,
  parseAttachmentHref,
  sanitizeAttachmentName,
  type AttachRefusalInfo,
  type AttachResult,
  type AttachmentRefusalReason,
} from "@pennivo/core";

/** `my.notes.md` becomes `my-notes-md-images`. Same rule the sidecar uses. */
export function imagesDirName(notePath: string): string {
  return path.basename(notePath).replace(/\./g, "-") + "-images";
}

const MAX_COLLISION_TRIES = 1000;
const MAX_SCAN_ENTRIES = 50_000;

/**
 * True for a path on a local drive: `X:\...` on Windows, an absolute path
 * elsewhere. UNC (`\\server\share`), `\\?\` and `\\.\` forms, a colon after
 * the drive letter (an NTFS alternate data stream) and NUL are refused.
 */
export function isLocalAbsolutePath(
  p: unknown,
  platform: NodeJS.Platform = process.platform,
): p is string {
  if (typeof p !== "string" || p.length === 0 || p.length > 32_000)
    return false;
  if (p.includes("\0")) return false;
  if (platform === "win32") {
    if (p.startsWith("\\\\") || p.startsWith("//")) return false;
    if (!/^[A-Za-z]:[\\/]/.test(p)) return false;
    if (p.indexOf(":", 2) !== -1) return false;
    return true;
  }
  return p.startsWith("/");
}

function sameName(a: string, b: string): boolean {
  return process.platform === "win32" || process.platform === "darwin"
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

/** `child` is strictly inside `parent` (both already real paths). */
function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return (
    rel.length > 0 &&
    !rel.startsWith("..") &&
    !path.isAbsolute(rel) &&
    !(process.platform === "win32" && /^[A-Za-z]:/.test(rel))
  );
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

export type ResolveFailure =
  | "invalid-href"
  | "invalid-name"
  | "not-local"
  | "missing"
  | "outside"
  | "not-file";

export type ResolveResult =
  | { ok: true; absolutePath: string; leaf: string; size: number }
  | { ok: false; reason: ResolveFailure; leaf?: string };

/**
 * Resolve a link from a note to the real attachment file, or say why not.
 * Checks, in order: href shape (core), note path is a local drive path, the
 * path is built here from the note path, `lstat` says regular file (not a
 * symlink, junction, directory or device), and the real path sits exactly in
 * `<real note dir>/<folder>/files/`. The sidecar folder and `files` folder
 * themselves must not be links, even to somewhere else inside the note dir.
 * Comparison is case-insensitive on Windows and macOS.
 *
 * A swap between this check and a later use cannot be closed from Node.
 */
export async function resolveAttachmentTarget(
  notePath: unknown,
  href: unknown,
): Promise<ResolveResult> {
  if (!isLocalAbsolutePath(notePath)) return { ok: false, reason: "not-local" };
  const folder = imagesDirName(notePath);
  const parsed = parseAttachmentHref(href, folder);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const { leaf } = parsed;

  const noteDir = path.dirname(notePath);
  const sidecar = path.join(noteDir, folder);
  const filesDir = path.join(sidecar, ATTACHMENTS_SUBFOLDER);
  const linkedPath = path.join(filesDir, leaf);
  if (!isLocalAbsolutePath(linkedPath)) {
    return { ok: false, reason: "not-local", leaf };
  }

  let st: Stats;
  try {
    st = await fs.lstat(linkedPath);
  } catch (err) {
    return { ok: false, reason: isMissing(err) ? "missing" : "outside", leaf };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return { ok: false, reason: "outside", leaf };
  }

  // The name the file really has on disk. A link may spell it in another
  // case; the guard accepts that, and the path handed on uses the real name.
  let diskName: string | undefined;
  try {
    const realNoteDir = await fs.realpath(noteDir);
    if (!isLocalAbsolutePath(realNoteDir)) {
      return { ok: false, reason: "not-local", leaf };
    }
    const realSidecar = await fs.realpath(sidecar);
    const realFiles = await fs.realpath(filesDir);
    const realLeaf = await fs.realpath(linkedPath);
    if (!isLocalAbsolutePath(realLeaf)) {
      return { ok: false, reason: "not-local", leaf };
    }
    const okSidecar =
      sameName(path.dirname(realSidecar), realNoteDir) &&
      sameName(path.basename(realSidecar), folder);
    const okFiles =
      sameName(path.dirname(realFiles), realSidecar) &&
      sameName(path.basename(realFiles), ATTACHMENTS_SUBFOLDER);
    const okLeaf =
      isInside(realFiles, realLeaf) &&
      sameName(path.dirname(realLeaf), realFiles) &&
      sameName(path.basename(realLeaf), leaf);
    if (!okSidecar || !okFiles || !okLeaf) {
      return { ok: false, reason: "outside", leaf };
    }
    diskName = path.basename(realLeaf);
  } catch (err) {
    return { ok: false, reason: isMissing(err) ? "missing" : "outside", leaf };
  }

  return {
    ok: true,
    absolutePath: path.join(filesDir, diskName ?? leaf),
    leaf,
    size: st.size,
  };
}

/** Sum of file sizes under a folder; does not follow links. Missing = 0. */
async function folderBytes(dir: string): Promise<number> {
  const summary = await summarizeFolder(dir);
  return summary.totalBytes;
}

/**
 * Count regular files (recursively) and add up their sizes. Links are
 * counted by their own size and never followed. Bounded, so a hostile
 * folder cannot run it forever.
 */
export async function summarizeFolder(
  dir: string,
): Promise<{ fileCount: number; totalBytes: number }> {
  let fileCount = 0;
  let totalBytes = 0;
  let seen = 0;
  const stack: string[] = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++seen > MAX_SCAN_ENTRIES) return { fileCount, totalBytes };
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      fileCount++;
      try {
        totalBytes += (await fs.lstat(full)).size;
      } catch {
        // vanished mid-scan
      }
    }
  }
  return { fileCount, totalBytes };
}

function refuse(
  reason: AttachmentRefusalReason,
  info: AttachRefusalInfo = {},
): AttachResult {
  return { ok: false, reason, ...info };
}

/** Make `dir` if needed, refusing a link (symlink or junction) in its place. */
async function ensureRealDir(dir: string): Promise<boolean> {
  try {
    const st = await fs.lstat(dir);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch (err) {
    if (!isMissing(err)) return false;
  }
  try {
    await fs.mkdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") return false;
  }
  try {
    const st = await fs.lstat(dir);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

interface CheckedSource {
  noteDir: string;
  folder: string;
  sidecar: string;
  filesDir: string;
  requestedName: string;
  size: number;
  info: AttachRefusalInfo;
  maxFileBytes: number;
}

/**
 * Every check that can refuse an attachment before anything is written: the
 * paths, the source being a regular local file, the name, the type allowlist,
 * the per-file size and the per-note total. Writes nothing and asks nobody, so
 * the caller can run it before showing a confirm and never ask about a file
 * that would be refused anyway.
 */
export async function checkAttachmentSource(
  notePath: unknown,
  sourcePath: unknown,
  limits: { maxFileBytes?: number; maxNoteBytes?: number } = {},
): Promise<
  { ok: true; checked: CheckedSource } | { ok: false; result: AttachResult }
> {
  const maxFileBytes = limits.maxFileBytes ?? MAX_ATTACHMENT_BYTES;
  const maxNoteBytes = limits.maxNoteBytes ?? MAX_NOTE_ATTACHMENT_BYTES;
  const no = (result: AttachResult) => ({ ok: false, result }) as const;
  if (!isLocalAbsolutePath(notePath)) return no(refuse("invalid-note-path"));
  if (!isLocalAbsolutePath(sourcePath)) return no(refuse("not-local"));

  const noteDir = path.dirname(notePath);
  try {
    if (!(await fs.stat(noteDir)).isDirectory()) {
      return no(refuse("invalid-note-path"));
    }
  } catch {
    return no(refuse("invalid-note-path"));
  }

  let srcStat: Stats;
  try {
    srcStat = await fs.lstat(sourcePath);
  } catch (err) {
    return no(refuse(isMissing(err) ? "source-missing" : "source-not-file"));
  }
  if (srcStat.isSymbolicLink() || !srcStat.isFile()) {
    return no(refuse("source-not-file"));
  }
  try {
    // A mapped network drive resolves to a UNC path here.
    if (!isLocalAbsolutePath(await fs.realpath(sourcePath))) {
      return no(refuse("not-local"));
    }
  } catch {
    return no(refuse("source-missing"));
  }

  const clean = sanitizeAttachmentName(path.basename(sourcePath));
  if (!clean.ok) return no(refuse("invalid-name"));
  const requestedName = clean.name;
  // Facts for the refusal toast: a clean file name and sizes, never a path.
  const info: AttachRefusalInfo = { name: requestedName, size: srcStat.size };
  if (!isAllowedAttachmentName(requestedName)) {
    return no(refuse("type-not-allowed", info));
  }

  if (srcStat.size > maxFileBytes) return no(refuse("file-too-large", info));

  const folder = imagesDirName(notePath);
  const sidecar = path.join(noteDir, folder);
  const filesDir = path.join(sidecar, ATTACHMENTS_SUBFOLDER);

  const existingBytes = await folderBytes(filesDir);
  if (existingBytes + srcStat.size > maxNoteBytes) {
    return no(
      refuse("note-total-exceeded", { ...info, noteBytes: existingBytes }),
    );
  }
  return {
    ok: true,
    checked: {
      noteDir,
      folder,
      sidecar,
      filesDir,
      requestedName,
      size: srcStat.size,
      info,
      maxFileBytes,
    },
  };
}

/**
 * Copy `sourcePath` into the note's `files/` folder. The source must be a
 * regular file on a local drive. Refused (nothing written): a type off the
 * allowlist, over 100 MB, over 500 MB for the note in total, a bad name, a
 * missing or non-regular source, a UNC or non-local path, a link in the
 * destination folders. A taken name gets ` 2`, ` 3` (case-insensitive) and
 * the copy is exclusive, so nothing is ever overwritten. Copied by path with
 * `copyFile`, so an existing Zone.Identifier stream goes along (checked by a
 * Windows-only test). `limits` exists so tests can use small caps.
 *
 * This does not ask the person anything. A source path that came from the
 * renderer must be confirmed by the caller first (see main.ts).
 */
export async function copyAttachmentIn(
  notePath: unknown,
  sourcePath: unknown,
  limits: { maxFileBytes?: number; maxNoteBytes?: number } = {},
): Promise<AttachResult> {
  const check = await checkAttachmentSource(notePath, sourcePath, limits);
  if (!check.ok) return check.result;
  const {
    noteDir,
    folder,
    sidecar,
    filesDir,
    requestedName,
    size: srcSize,
    info,
    maxFileBytes,
  } = check.checked;
  const src = sourcePath as string;

  if (!(await ensureRealDir(sidecar)) || !(await ensureRealDir(filesDir))) {
    return refuse("unsafe-destination");
  }
  try {
    const realNoteDir = await fs.realpath(noteDir);
    const realFiles = await fs.realpath(filesDir);
    const expected = path.join(realNoteDir, folder, ATTACHMENTS_SUBFOLDER);
    if (!sameName(realFiles, expected)) return refuse("unsafe-destination");
  } catch {
    return refuse("unsafe-destination");
  }

  let taken: Set<string>;
  try {
    taken = new Set((await fs.readdir(filesDir)).map((n) => n.toLowerCase()));
  } catch {
    return refuse("unsafe-destination");
  }

  for (let n = 1; n <= MAX_COLLISION_TRIES; n++) {
    const candidate = attachmentNameWithSuffix(requestedName, n);
    if (taken.has(candidate.toLowerCase())) continue;
    const dest = path.join(filesDir, candidate);
    try {
      await fs.copyFile(src, dest, fsConstants.COPYFILE_EXCL);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        taken.add(candidate.toLowerCase());
        continue;
      }
      return refuse("copy-failed", info);
    }
    let size = srcSize;
    try {
      size = (await fs.lstat(dest)).size;
    } catch {
      // keep the source size
    }
    if (size > maxFileBytes) {
      // The source grew between the check and the copy. We created `dest`.
      await fs.unlink(dest).catch(() => undefined);
      return refuse("file-too-large", { ...info, size });
    }
    return {
      ok: true,
      attachment: {
        displayName: candidate,
        href: buildAttachmentHref(folder, candidate),
        size,
        kind: attachmentKindLabel(candidate),
        renamed: candidate !== requestedName,
        requestedName,
      },
    };
  }
  return refuse("too-many-copies");
}

/** Regular files directly inside a note's `files/` folder, with their sizes. */
export async function listNoteAttachmentFiles(
  notePath: unknown,
): Promise<{ names: string[]; totalBytes: number }> {
  const empty = { names: [] as string[], totalBytes: 0 };
  if (!isLocalAbsolutePath(notePath)) return empty;
  const filesDir = path.join(
    path.dirname(notePath),
    imagesDirName(notePath),
    ATTACHMENTS_SUBFOLDER,
  );
  try {
    const sidecarSt = await fs.lstat(path.dirname(filesDir));
    const filesSt = await fs.lstat(filesDir);
    if (
      sidecarSt.isSymbolicLink() ||
      !sidecarSt.isDirectory() ||
      filesSt.isSymbolicLink() ||
      !filesSt.isDirectory()
    ) {
      return empty;
    }
    const names: string[] = [];
    let totalBytes = 0;
    for (const entry of await fs.readdir(filesDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const st = await fs.lstat(path.join(filesDir, entry.name));
      if (st.isSymbolicLink() || !st.isFile()) continue;
      names.push(entry.name);
      totalBytes += st.size;
    }
    return { names, totalBytes };
  } catch {
    return empty;
  }
}

/**
 * Image files directly inside a note's images folder (`<note>-md-images/`),
 * with their sizes. Only regular files with an image extension count; links,
 * junctions, folders (including `files/`) and everything else are skipped.
 */
export async function listNoteImageFiles(
  notePath: unknown,
): Promise<{ names: string[]; totalBytes: number }> {
  const empty = { names: [] as string[], totalBytes: 0 };
  if (!isLocalAbsolutePath(notePath)) return empty;
  const sidecar = path.join(path.dirname(notePath), imagesDirName(notePath));
  try {
    const sidecarSt = await fs.lstat(sidecar);
    if (sidecarSt.isSymbolicLink() || !sidecarSt.isDirectory()) return empty;
    const names: string[] = [];
    let totalBytes = 0;
    for (const entry of await fs.readdir(sidecar, { withFileTypes: true })) {
      if (!entry.isFile() || !hasImageExtension(entry.name)) continue;
      const st = await fs.lstat(path.join(sidecar, entry.name));
      if (st.isSymbolicLink() || !st.isFile()) continue;
      names.push(entry.name);
      totalBytes += st.size;
    }
    return { names, totalBytes };
  } catch {
    return empty;
  }
}

export type CopyForSaveAsResult =
  | {
      ok: true;
      /** Attached files that had to be renamed: old name to new name. */
      renamed: Record<string, string>;
      /** Every image copied: old name to new name (often the same). */
      images: Record<string, string>;
      copied: number;
    }
  | { ok: false };

/**
 * Copy the files of `fromNote` that Save As carries over into the folder of
 * `toNote`: images into `<new>-md-images/` and attached files into its
 * `files/` folder. The original is only read. A name already taken in the new
 * folder gets ` 2`, ` 3` and is reported, so links can follow. If anything
 * fails, every file this call created is removed again (and the folders it
 * made, when empty) and `{ ok: false }` comes back: no half copy.
 */
export async function copyAssetsForSaveAs(
  fromNote: unknown,
  toNote: unknown,
  files: {
    images: readonly string[];
    attachments: readonly string[];
  },
): Promise<CopyForSaveAsResult> {
  if (!isLocalAbsolutePath(fromNote) || !isLocalAbsolutePath(toNote)) {
    return { ok: false };
  }
  const { images, attachments } = files;
  // Names come from a listing of the folder; refuse anything with a separator.
  for (const name of [...images, ...attachments]) {
    if (
      name.length === 0 ||
      path.basename(name) !== name ||
      /[\\/]/.test(name)
    ) {
      return { ok: false };
    }
  }
  const fromSidecar = path.join(
    path.dirname(fromNote),
    imagesDirName(fromNote),
  );
  const fromFiles = path.join(fromSidecar, ATTACHMENTS_SUBFOLDER);
  const toSidecar = path.join(path.dirname(toNote), imagesDirName(toNote));
  const toFiles = path.join(toSidecar, ATTACHMENTS_SUBFOLDER);
  const createdFiles: string[] = [];
  const createdDirs: string[] = [];

  const ensureOwned = async (dir: string): Promise<boolean> => {
    let existed = true;
    try {
      await fs.lstat(dir);
    } catch (err) {
      if (!isMissing(err)) return false;
      existed = false;
    }
    if (!(await ensureRealDir(dir))) return false;
    if (!existed) createdDirs.push(dir);
    return true;
  };

  const rollback = async (): Promise<CopyForSaveAsResult> => {
    for (const f of createdFiles.reverse()) {
      await fs.unlink(f).catch(() => undefined);
    }
    for (const d of createdDirs.reverse()) {
      await fs.rmdir(d).catch(() => undefined);
    }
    return { ok: false };
  };

  /** Copy `names` from `srcDir` into `destDir`; null when something failed. */
  const copyAll = async (
    srcDir: string,
    destDir: string,
    names: readonly string[],
  ): Promise<Record<string, string> | null> => {
    const taken = new Set(
      (await fs.readdir(destDir)).map((n) => n.toLowerCase()),
    );
    const result: Record<string, string> = {};
    for (const name of names) {
      const src = path.join(srcDir, name);
      const st = await fs.lstat(src);
      if (st.isSymbolicLink() || !st.isFile()) return null;
      let done = false;
      for (let n = 1; n <= MAX_COLLISION_TRIES && !done; n++) {
        const candidate = attachmentNameWithSuffix(name, n);
        if (taken.has(candidate.toLowerCase())) continue;
        const dest = path.join(destDir, candidate);
        try {
          await fs.copyFile(src, dest, fsConstants.COPYFILE_EXCL);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "EEXIST") {
            taken.add(candidate.toLowerCase());
            continue;
          }
          return null;
        }
        createdFiles.push(dest);
        taken.add(candidate.toLowerCase());
        result[name] = candidate;
        done = true;
      }
      if (!done) return null;
    }
    return result;
  };

  try {
    if (!(await ensureOwned(toSidecar))) return await rollback();
    if (attachments.length > 0 && !(await ensureOwned(toFiles))) {
      return await rollback();
    }
    const realSidecar = await fs.realpath(toSidecar);
    const expectedSidecar = path.join(
      await fs.realpath(path.dirname(toNote)),
      imagesDirName(toNote),
    );
    if (!sameName(realSidecar, expectedSidecar)) return await rollback();
    if (attachments.length > 0) {
      const realTo = await fs.realpath(toFiles);
      if (
        !sameName(realTo, path.join(expectedSidecar, ATTACHMENTS_SUBFOLDER))
      ) {
        return await rollback();
      }
    }

    const imageResult =
      images.length > 0 ? await copyAll(fromSidecar, toSidecar, images) : {};
    if (imageResult === null) return await rollback();
    const attachmentResult =
      attachments.length > 0
        ? await copyAll(fromFiles, toFiles, attachments)
        : {};
    if (attachmentResult === null) return await rollback();

    const renamed: Record<string, string> = {};
    for (const [from, to] of Object.entries(attachmentResult)) {
      if (from !== to) renamed[from] = to;
    }
    return {
      ok: true,
      renamed,
      images: imageResult,
      copied: createdFiles.length,
    };
  } catch {
    return await rollback();
  }
}

/** Attached files only; see `copyAssetsForSaveAs`. */
export async function copyAttachmentsForSaveAs(
  fromNote: unknown,
  toNote: unknown,
  names: readonly string[],
): Promise<CopyForSaveAsResult> {
  return copyAssetsForSaveAs(fromNote, toNote, {
    images: [],
    attachments: names,
  });
}
