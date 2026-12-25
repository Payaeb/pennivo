// Pure rules for "attach a file to a note". No Node, DOM, React or Electron
// imports: the desktop main process does the file work and calls these to
// decide what is allowed.
//
// An attachment is COPIED to `<note dir>/<note images folder>/files/<name>`
// and linked from the note as `./<note images folder>/files/<name>`. The
// actions on one are "Show in folder" and, for document, image, audio and
// video types only, Ctrl+Click to open it in the system's default app (see
// `attachmentOpen.ts`: Office files with macros are never opened).

import {
  escapeMdDestParens,
  inlineUrlRegex,
  unescapeMdDest,
} from "./linkSyntax";

/** Fixed subfolder inside the note's images folder. */
export const ATTACHMENTS_SUBFOLDER = "files";

/** Largest single attachment: 100 MB. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

/** Largest total of everything in one note's `files/` folder: 500 MB. */
export const MAX_NOTE_ATTACHMENT_BYTES = 500 * 1024 * 1024;

/**
 * The only file types that can be attached, by final extension. Everything
 * else (executables, scripts, shortcuts, archives, html, svg, macro Office
 * files, unknown and extensionless files) is refused.
 */
export const ATTACHMENT_EXTENSIONS: ReadonlySet<string> = new Set([
  "pdf",
  "txt",
  "md",
  "csv",
  "rtf",
  "docx",
  "xlsx",
  "pptx",
  "odt",
  "ods",
  "odp",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "mp3",
  "wav",
  "m4a",
  "mp4",
  "mov",
]);

const MAX_STEM_CHARS = 80;
const MAX_LEAF_CHARS = 120;
const MAX_EXT_CHARS = 16;
const MAX_HREF_CHARS = 2048;

/** Why an attach, inspect or reveal request was refused. */
export type AttachmentRefusalReason =
  | "type-not-allowed"
  | "file-too-large"
  | "note-total-exceeded"
  | "invalid-name"
  | "invalid-href"
  | "invalid-note-path"
  | "source-missing"
  | "source-not-file"
  | "not-local"
  | "unsafe-destination"
  | "too-many-copies"
  | "copy-failed"
  | "untrusted-sender"
  /** The note's location is not one the path guard allows. */
  | "location-refused"
  | "canceled";

/** What the UI needs to show about a stored attachment. Never a source path. */
export interface AttachmentRecord {
  /** Final file name on disk (after sanitizing and any " 2" suffix). */
  displayName: string;
  /** Relative link target: `./<folder>/files/<name>` with spaces as %20. */
  href: string;
  size: number;
  /** Type label such as "PDF". */
  kind: string;
  /** True when the name was already taken and a numeric suffix was added. */
  renamed: boolean;
  /** The sanitized name that was asked for, before any suffix. */
  requestedName: string;
}

/**
 * Display facts a refusal can carry so the UI can say which file and why.
 * `name` is the sanitized file name (never a path), `size` the file's bytes,
 * `noteBytes` what the note's `files/` folder already holds.
 */
export interface AttachRefusalInfo {
  name?: string;
  size?: number;
  noteBytes?: number;
}

export type AttachResult =
  | { ok: true; attachment: AttachmentRecord }
  | ({ ok: false; reason: AttachmentRefusalReason } & AttachRefusalInfo);

export type AttachmentStatus = "ok" | "missing" | "outside";

export interface AttachmentInspection {
  status: AttachmentStatus;
  /** File name; empty when the href is not an attachment of this note. */
  leaf: string;
  size: number | null;
  /** Type label such as "PDF"; "File" when unknown. */
  kind: string;
  /** Whether the type is on the attach allowlist. */
  allowed: boolean;
}

export type SanitizeResult =
  | { ok: true; name: string }
  | { ok: false; reason: "invalid-name" };

// Control characters, bidirectional controls, and invisible/zero-width marks.
// U+202E (right-to-left override) can make `report-fdp.exe` read as
// `report-exe.pdf`, so all of them go.
const INVISIBLE_RE = new RegExp(
  // eslint-disable-next-line no-control-regex
  "[\u0000-\u001f\u007f-\u009f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]",
  "g",
);

const FORBIDDEN_CHARS_RE = /[<>:"/\\|?*]/g;

// A literal "%" followed by two hex digits would decode to something else
// when the link is read back, so it cannot be part of a stored name.
const PERCENT_ESCAPE_RE = /%(?=[0-9A-Fa-f]{2})/g;

const RESERVED_DEVICE_RE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

function isReservedDeviceName(name: string): boolean {
  // Windows treats `CON.anything` and `CON .txt` as the device too.
  const head = name.split(".")[0].replace(/[ ]+$/, "");
  return RESERVED_DEVICE_RE.test(head);
}

function trimDotsAndSpaces(s: string): string {
  return s.replace(/^[. ]+/, "").replace(/[. ]+$/, "");
}

function truncateChars(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max).join("");
}

/**
 * Turn a source file name into a name that is safe to create on Windows,
 * macOS and Linux. Rules: NFC; strip control, bidi and zero-width
 * characters; replace `< > : " / \ | ? *` (and a `%` that would read as a
 * URL escape) with `_`; trim leading and trailing dots and spaces; refuse
 * Windows device names with or without an extension; refuse names with no
 * stem; cap the stem at 80 and the whole name at 120 characters; lowercase
 * the extension. It never throws.
 */
export function sanitizeAttachmentName(input: string): SanitizeResult {
  const fail: SanitizeResult = { ok: false, reason: "invalid-name" };
  if (typeof input !== "string" || input.length === 0) return fail;
  if (input.length > 4096) return fail;

  let name = input.normalize("NFC").replace(INVISIBLE_RE, "");
  name = name.replace(FORBIDDEN_CHARS_RE, "_").replace(PERCENT_ESCAPE_RE, "_");

  // ".pdf" or "..pdf": a dotfile, no stem.
  if (/^ *\.[. ]*[^.]*$/.test(name)) return fail;

  name = trimDotsAndSpaces(name);
  if (name.length === 0) return fail;

  const dot = name.lastIndexOf(".");
  let stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (ext.length > MAX_EXT_CHARS) return fail;

  stem = trimDotsAndSpaces(stem);
  if (stem.length === 0) return fail;

  stem = truncateChars(stem, MAX_STEM_CHARS);
  const extPart = ext ? `.${ext}` : "";
  stem = truncateChars(stem, MAX_LEAF_CHARS - extPart.length);
  stem = trimDotsAndSpaces(stem);
  if (stem.length === 0) return fail;

  const leaf = `${stem}${extPart}`;
  if (isReservedDeviceName(leaf)) return fail;
  return { ok: true, name: leaf };
}

/** Final extension, lowercased, or "" when there is none. */
export function attachmentExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

/**
 * True when the final extension of `name` is on the allowlist. Only the last
 * extension counts (`a.exe.pdf` is allowed, `a.pdf.exe` is not). A trailing
 * dot or space, or a colon (NTFS alternate data stream), is refused outright.
 */
export function isAllowedAttachmentName(name: string): boolean {
  if (typeof name !== "string" || name.length === 0) return false;
  if (/[. ]$/.test(name)) return false;
  if (name.includes(":")) return false;
  return ATTACHMENT_EXTENSIONS.has(attachmentExtension(name));
}

/**
 * The name to try when `leaf` is already taken: `name 2.ext`, `name 3.ext`.
 * The stem is shortened if needed so the whole name stays within the cap.
 */
export function attachmentNameWithSuffix(leaf: string, n: number): string {
  if (n <= 1) return leaf;
  const dot = leaf.lastIndexOf(".");
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
  const extPart = dot > 0 ? leaf.slice(dot) : "";
  const suffix = ` ${n}`;
  const room = MAX_LEAF_CHARS - extPart.length - suffix.length;
  return `${truncateChars(stem, room).replace(/[. ]+$/, "")}${suffix}${extPart}`;
}

function encodeHrefSegment(s: string): string {
  return s.replace(/[ %()<>#?[\]]/g, (c) =>
    c === " " ? "%20" : `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `./<folder>/files/<leaf>`, with spaces as %20 like image links. */
export function buildAttachmentHref(folderName: string, leaf: string): string {
  return `./${encodeHrefSegment(folderName)}/${ATTACHMENTS_SUBFOLDER}/${encodeHrefSegment(leaf)}`;
}

/** The markdown to insert: `[report.pdf](./notes-md-images/files/report.pdf)`. */
export function buildAttachmentMarkdown(
  folderName: string,
  leaf: string,
): string {
  const text = leaf.replace(/[\\[\]]/g, "\\$&");
  return `[${text}](${buildAttachmentHref(folderName, leaf)})`;
}

export type ParseHrefResult =
  | { ok: true; folder: string; leaf: string }
  | { ok: false; reason: "invalid-href" | "invalid-name" };

const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const PERCENT_HEX_RE = /%[0-9A-Fa-f]{2}/;

export function decodeOnce(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Check a link target from a note against the one shape Pennivo writes:
 * `./<expectedFolderName>/files/<leaf>`. `%xx` is decoded exactly once and a
 * result that still looks percent-encoded is refused (double encoding). No
 * scheme, no `//` or `\` prefix, no `..`, no backslash, no extra segments,
 * and the leaf must already be a clean name (unchanged by
 * `sanitizeAttachmentName`, no `:`).
 *
 * Case: the folder and `files` segments are compared case-insensitively,
 * because Windows folders are; the returned `folder` is always the expected
 * spelling, and callers build the path from it, never from the href. The
 * leaf is returned exactly as written.
 *
 * Whether the type is allowed is NOT decided here: a link to a file that
 * cannot be attached can still be revealed.
 */
export function parseAttachmentHref(
  href: unknown,
  expectedFolderName: string,
): ParseHrefResult {
  const bad = { ok: false, reason: "invalid-href" } as const;
  if (typeof href !== "string" || typeof expectedFolderName !== "string") {
    return bad;
  }
  if (href.length === 0 || href.length > MAX_HREF_CHARS) return bad;
  if (href.includes("\0")) return bad;
  if (href.includes("\\")) return bad;
  if (SCHEME_RE.test(href)) return bad;
  if (href.startsWith("/") || href.startsWith("//")) return bad;
  if (!href.startsWith("./")) return bad;

  const parts = href.split("/");
  if (parts.length !== 4 || parts[0] !== ".") return bad;

  const decoded: string[] = [];
  for (const part of parts.slice(1)) {
    if (part === "" || part === "." || part === "..") return bad;
    const d = decodeOnce(part);
    if (d === null) return bad;
    if (d.includes("\0") || d.includes("/") || d.includes("\\")) return bad;
    if (PERCENT_HEX_RE.test(d)) return bad;
    if (d === "." || d === "..") return bad;
    decoded.push(d);
  }
  const [folder, sub, leaf] = decoded;

  if (folder.toLowerCase() !== expectedFolderName.toLowerCase()) return bad;
  if (sub.toLowerCase() !== ATTACHMENTS_SUBFOLDER) return bad;

  if (leaf.includes(":")) return { ok: false, reason: "invalid-name" };
  const clean = sanitizeAttachmentName(leaf);
  if (!clean.ok || clean.name !== leaf) {
    return { ok: false, reason: "invalid-name" };
  }
  return { ok: true, folder: expectedFolderName, leaf };
}

/**
 * The images folder name for a note path or file name, using the same rule as
 * the desktop main process: `my.notes.md` becomes `my-notes-md-images`.
 */
export function attachmentFolderNameForNote(notePath: string): string {
  const base = notePath.replace(/^.*[\\/]/, "");
  return `${base.replace(/\./g, "-")}-images`;
}

/** Type label for display: "PDF", "DOCX", or "File" when there is none. */
export function attachmentKindLabel(name: string): string {
  const ext = attachmentExtension(name);
  return ext ? ext.toUpperCase() : "File";
}

/** Size for display: "512 B", "48 KB", "2.4 MB", "1.2 GB". */
export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  const text = value < 10 ? value.toFixed(1) : String(Math.round(value));
  return `${text.replace(/\.0$/, "")} ${units[i]}`;
}

/** What a Save As does with the note's `files/` attachments, as shown to the user. */
export interface SaveAsAttachmentRewrite {
  /** The note's attachment folder name before Save As (`old-md-images`). */
  fromFolder: string;
  /** The new note's attachment folder name (`new-md-images`). */
  toFolder: string;
  /** Old leaf to new leaf, only for files that had to be renamed on copy. */
  renamed?: Record<string, string>;
  /**
   * Image files copied from the note's images folder, old name to new name
   * (the same name when it was not changed). Image links are rewritten only
   * for the names listed here.
   */
  images?: Record<string, string>;
}

/** What a Save As reports back: the new path and any link rewrite it did. */
export interface SaveAsResult {
  filePath: string;
  /** Set when attached files were copied and the links were rewritten. */
  attachmentRewrite?: SaveAsAttachmentRewrite;
}

// The target may carry backslash escapes and balanced parentheses (a note named
// `a (b).md` is linked as `./a%20\(b\)-md-images/files/x.pdf`), like
// `MD_DEST_PATTERN`, but never spans whitespace or `<` `>`.
const MD_LINK_TARGET_RE =
  /(\]\()(<?)(\.\/(?:\\[^\s<>]|\([^()\s<>]*\)|[^)\s<>])+)(>?)((?:\s+"[^"]*")?\))/g;

/**
 * Point this note's attachment links at a new folder after a Save As copied
 * the files. Only links that parse as attachments of `fromFolder` change
 * (`./<fromFolder>/files/<leaf>`); images, web links and anything else are
 * left exactly as written. A leaf listed in `renamed` gets its new name.
 */
export function rewriteAttachmentLinks(
  markdown: string,
  rewrite: SaveAsAttachmentRewrite,
): string {
  const { fromFolder, toFolder, renamed } = rewrite;
  return markdown.replace(
    MD_LINK_TARGET_RE,
    (
      match,
      open: string,
      lt: string,
      href: string,
      gt: string,
      tail: string,
    ) => {
      const parsed = parseAttachmentHref(unescapeMdDest(href), fromFolder);
      if (!parsed.ok) return match;
      const leaf =
        renamed && Object.prototype.hasOwnProperty.call(renamed, parsed.leaf)
          ? renamed[parsed.leaf]
          : parsed.leaf;
      return `${open}${lt}${buildAttachmentHref(toFolder, leaf)}${gt}${tail}`;
    },
  );
}

function decodeHrefPart(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s.replace(/%20/g, " ");
  }
}

/**
 * `./<fromFolder>/<image>` for an image copied by Save As, as the new href, or
 * null when `href` is anything else (another folder, a web or absolute path, a
 * file that was not copied, something nested). Folder and file names may be
 * written with `%20` or with literal spaces.
 */
function newImageHref(
  rawHref: string,
  rewrite: SaveAsAttachmentRewrite,
  markdownDest: boolean,
): string | null {
  const { images, fromFolder, toFolder } = rewrite;
  if (!images) return null;
  // A markdown destination may carry backslash escapes; an HTML attribute not.
  const href = markdownDest ? unescapeMdDest(rawHref) : rawHref;
  const m = /^(?:\.\/)?([^/\\]+)\/([^/\\]+)$/.exec(href.trim());
  if (!m) return null;
  const folder = decodeHrefPart(m[1]);
  if (folder.toLowerCase() !== fromFolder.toLowerCase()) return null;
  const leaf = decodeHrefPart(m[2]);
  if (!Object.prototype.hasOwnProperty.call(images, leaf)) return null;
  const newLeaf = images[leaf];
  const leafText = newLeaf === leaf ? m[2] : encodeSpacesOnly(newLeaf);
  const next = `./${encodeSpacesOnly(toFolder)}/${leafText}`;
  // Written back into markdown, so parentheses are escaped the way Milkdown
  // writes them and the link still parses as one destination.
  return markdownDest ? escapeMdDestParens(next) : next;
}

function encodeSpacesOnly(s: string): string {
  return s.replace(/ /g, "%20");
}

const mdImageRe = (): RegExp => inlineUrlRegex(true);
const HTML_IMG_SRC_RE = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi;

/**
 * Point this note's image links at the new folder after a Save As copied the
 * images. Handles `![alt](./folder/pic.png)` (with `%20` or literal spaces)
 * and `<img src="./folder/pic.png">`. Only files listed in `rewrite.images`
 * change; images from another folder, an absolute path or the web stay as
 * written.
 */
export function rewriteImageLinks(
  markdown: string,
  rewrite: SaveAsAttachmentRewrite,
): string {
  if (!rewrite.images) return markdown;
  return markdown
    .replace(mdImageRe(), (match, open: string, src: string, tail: string) => {
      const next = newImageHref(src, rewrite, true);
      return next === null ? match : `${open}${next}${tail}`;
    })
    .replace(
      HTML_IMG_SRC_RE,
      (match, open: string, quote: string, src: string) => {
        const next = newImageHref(src, rewrite, false);
        return next === null ? match : `${open}${quote}${next}${quote}`;
      },
    );
}

/** Attachment links and image links, after a Save As that copied files. */
export function rewriteSaveAsLinks(
  markdown: string,
  rewrite: SaveAsAttachmentRewrite,
): string {
  return rewriteImageLinks(rewriteAttachmentLinks(markdown, rewrite), rewrite);
}

export interface ConfirmText {
  message: string;
  detail: string;
}

/** The Save As question when the note has attached files. */
export function copyAttachmentsPromptText(
  fileCount: number,
  totalBytes: number,
): ConfirmText {
  const noun = fileCount === 1 ? "file" : "files";
  return {
    message: "Copy attached files to the new note?",
    detail: `This note has ${fileCount} attached ${noun}, ${formatAttachmentSize(totalBytes)} in total. Copying puts them in a folder next to the new note. Without copying, the new note's attachment links will not work.`,
  };
}

/**
 * The Save As question when the note has images, attached files, or both.
 * With attached files only it is exactly `copyAttachmentsPromptText`.
 */
export function copyAssetsPromptText(
  imageCount: number,
  imageBytes: number,
  attachmentCount: number,
  attachmentBytes: number,
): ConfirmText {
  if (imageCount === 0) {
    return copyAttachmentsPromptText(attachmentCount, attachmentBytes);
  }
  const images = `${imageCount} ${imageCount === 1 ? "image" : "images"}`;
  if (attachmentCount === 0) {
    return {
      message: "Copy this note's images to the new note?",
      detail: `This note has ${images}, ${formatAttachmentSize(imageBytes)} in total. Copying puts them in a folder next to the new note. Without copying, the new note's images will not show.`,
    };
  }
  const files = `${attachmentCount} attached ${attachmentCount === 1 ? "file" : "files"}`;
  return {
    message: "Copy this note's images and attached files to the new note?",
    detail: `This note has ${images} and ${files}, ${formatAttachmentSize(imageBytes + attachmentBytes)} in total. Copying puts them in a folder next to the new note. Without copying, the new note's images and attachment links will not work.`,
  };
}

const MAX_LISTED_NAMES = 8;

/**
 * The confirm shown before a file the renderer named is copied into a note.
 * One file: its name and folder. Several: a count, the names (at most eight,
 * then "and N more") and, when they share one, the folder.
 */
export function attachConfirmText(
  files: readonly { name: string; folder: string }[],
): ConfirmText {
  if (files.length === 1) {
    return {
      message: `Attach ${files[0].name} to this note?`,
      detail: `From ${files[0].folder}. A copy is saved with the note.`,
    };
  }
  const listed = files.slice(0, MAX_LISTED_NAMES).map((f) => f.name);
  const more = files.length - listed.length;
  if (more > 0) listed.push(`and ${more} more`);
  const sameFolder = files.every((f) => f.folder === files[0].folder);
  const tail = sameFolder
    ? `From ${files[0].folder}. A copy of each is saved with the note.`
    : "A copy of each is saved with the note.";
  return {
    message: `Attach ${files.length} files to this note?`,
    detail: `${listed.join("\n")}\n\n${tail}`,
  };
}
