// Path guard: the main process does not trust a file path sent by the
// renderer. A path is accepted only when its real location is
//   - inside (or equal to) a granted ROOT: a workspace folder, or
//   - a granted FILE: opened through a dialog, saved with Save As, passed in by
//     the OS, or in the recent-files list; plus that file's own sidecar folder
//     (`<note>-md-images`), nothing else in the file's folder.
// Anything else is refused before any file call.
//
// ROOTS ARE RENDERER-SETTABLE BY OWNER DECISION. `workspaces:add`,
// `sidebar:set-folder`, `settings:set` (archive folder) and `recent-files:add`
// still take a path from the renderer, and this guard reads the stored
// workspace roots as granted roots. A compromised renderer can therefore widen
// its own reach by adding a root. The guard stops everything else; it does not
// stop that. See docs/plans/phase-0b-path-guard-plan.md step 6 (not built).
//
// This file imports no Electron API so it can be unit tested with temp folders.
// Pure string comparison (case folding, `..`, prefix tricks) lives in
// @pennivo/core `pathContainment`.

import fs from "node:fs/promises";
import path from "node:path";
import {
  attachmentFolderNameForNote,
  isAcceptableAbsolutePath,
  isInsidePath,
  isSameOrInsidePath,
  normalizePathForCompare,
  type PathCompareOptions,
} from "@pennivo/core";

/**
 * - `read`: look at or list a path.
 * - `write`: overwrite an existing file (or recreate a granted one).
 * - `create`: make something new; the target may not exist yet, so the nearest
 *   existing ancestor decides.
 * - `delete`: remove or move away. Needs a workspace root, not just a file
 *   grant; the root itself and symbolic links are refused.
 */
export type GuardMode = "read" | "write" | "create" | "delete";

export type RefusalReason = "invalid-path" | "not-granted" | "is-root" | "link";

/** Thrown for a refused path. The message never contains the path. */
export class PathRefused extends Error {
  readonly code = "PATH_REFUSED";
  constructor(
    readonly reason: RefusalReason,
    readonly mode: GuardMode,
  ) {
    super(`path refused (${reason}, ${mode})`);
    this.name = "PathRefused";
  }
}

export function isPathRefused(err: unknown): err is PathRefused {
  return err instanceof PathRefused;
}

export interface PathGuardOptions {
  /** Workspace roots, read fresh on every call (settings.json + legacy folder). */
  getRoots: () => Promise<readonly string[]>;
  platform?: NodeJS.Platform;
  /** Test hook. Defaults to `fs.promises.realpath`. */
  realpath?: (p: string) => Promise<string>;
  /** Test hook. Defaults to `fs.promises.lstat`. */
  lstat?: (p: string) => Promise<{ isSymbolicLink(): boolean }>;
  /** How long a grant or a check waits on a slow (network) realpath. */
  settleTimeoutMs?: number;
}

export interface PathGuard {
  /**
   * Resolve `p` and return the absolute path to use for the file call, or
   * throw `PathRefused`. Refuses before touching the file itself.
   */
  assertAllowed(p: unknown, opts: { mode: GuardMode }): Promise<string>;
  /**
   * Record a file the person chose (dialog, Save As, OS open, recents) and its
   * sidecar folder. Returns false for a path that is not an acceptable
   * absolute path. Safe to call without awaiting: the file is granted at once
   * by its typed path; the real path is filled in afterwards.
   */
  grantFile(p: unknown): Promise<boolean>;
}

interface FileGrant {
  /** Normalized path as given. */
  lex: string;
  /** Normalized real path once known. */
  real: string | null;
  /** Normalized sidecar folder forms (as given, and real). */
  sidecars: string[];
}

interface RealResult {
  path: string;
  /** True when `realpath` resolved the whole path. */
  exact: boolean;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    p.then(
      () => {
        clearTimeout(t);
        resolve();
      },
      () => {
        clearTimeout(t);
        resolve();
      },
    );
  });
}

export function createPathGuard(options: PathGuardOptions): PathGuard {
  const platform = options.platform ?? process.platform;
  const pathPlatform = platform === "win32" ? "win32" : "posix";
  const cmp: PathCompareOptions = {
    caseInsensitive: platform === "win32" || platform === "darwin",
  };
  const realpath = options.realpath ?? ((p: string) => fs.realpath(p));
  const lstat = options.lstat ?? ((p: string) => fs.lstat(p));
  const settleMs = options.settleTimeoutMs ?? 1500;

  const files = new Map<string, FileGrant>();
  const pending = new Set<Promise<void>>();

  const norm = (p: string): string => normalizePathForCompare(p, cmp);

  /**
   * Real path of `abs`, or of its nearest existing ancestor plus the rest.
   * When nothing resolves (offline share, no permission) the typed path is
   * used as is (lexical fallback, so a granted network or OneDrive path keeps
   * working).
   */
  async function realOrLexical(abs: string): Promise<RealResult> {
    try {
      return { path: await realpath(abs), exact: true };
    } catch {
      // fall through to the ancestor walk
    }
    let cur = abs;
    const tail: string[] = [];
    for (;;) {
      const parent = path.dirname(cur);
      if (parent === cur) return { path: abs, exact: false };
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        const r = await realpath(cur);
        return { path: path.join(r, ...tail), exact: false };
      } catch {
        // keep climbing
      }
    }
  }

  const rootCache = new Map<string, { forms: string[]; at: number }>();
  const ROOT_CACHE_MS = 5000;

  async function rootForms(): Promise<string[][]> {
    let roots: readonly string[];
    try {
      roots = await options.getRoots();
    } catch {
      return [];
    }
    const out: string[][] = [];
    for (const r of roots) {
      if (!isAcceptableAbsolutePath(r, pathPlatform)) continue;
      const cached = rootCache.get(r);
      if (cached && Date.now() - cached.at < ROOT_CACHE_MS) {
        out.push(cached.forms);
        continue;
      }
      const abs = path.resolve(r);
      const real = await realOrLexical(abs);
      const forms = [...new Set([norm(abs), norm(real.path)])];
      rootCache.set(r, { forms, at: Date.now() });
      out.push(forms);
    }
    return out;
  }

  async function settleGrants(): Promise<void> {
    if (pending.size === 0) return;
    await withTimeout(Promise.all([...pending]), settleMs);
  }

  async function grantFile(p: unknown): Promise<boolean> {
    if (!isAcceptableAbsolutePath(p, pathPlatform)) return false;
    const abs = path.resolve(p);
    const lex = norm(abs);
    const folder = attachmentFolderNameForNote(abs);
    const existing = files.get(lex);
    if (existing) return true;
    const entry: FileGrant = {
      lex,
      real: null,
      sidecars: [norm(path.join(path.dirname(abs), folder))],
    };
    files.set(lex, entry);
    const settled: Promise<void> = (async () => {
      const real = await realOrLexical(abs);
      entry.real = norm(real.path);
      const dir = await realOrLexical(path.dirname(abs));
      const sidecar = norm(path.join(dir.path, folder));
      if (!entry.sidecars.includes(sidecar)) entry.sidecars.push(sidecar);
    })()
      .catch(() => undefined)
      .finally(() => {
        pending.delete(settled);
      });
    pending.add(settled);
    await withTimeout(settled, settleMs);
    return true;
  }

  async function assertAllowed(
    p: unknown,
    opts: { mode: GuardMode },
  ): Promise<string> {
    const { mode } = opts;
    if (!isAcceptableAbsolutePath(p, pathPlatform)) {
      throw new PathRefused("invalid-path", mode);
    }
    await settleGrants();
    const abs = path.resolve(p);
    const cand = await realOrLexical(abs);
    const cn = norm(cand.path);

    if (mode !== "read") {
      // A symbolic link we cannot resolve (dangling, or a target that does not
      // answer) would let a write land somewhere we never checked.
      let isLink = false;
      try {
        isLink = (await lstat(abs)).isSymbolicLink();
      } catch {
        // not there: nothing to follow
      }
      if (isLink && (!cand.exact || mode === "delete")) {
        throw new PathRefused("link", mode);
      }
    }

    const roots = await rootForms();
    const inRoot = (allowEqual: boolean): boolean =>
      roots.some((forms) =>
        forms.some((f) =>
          allowEqual
            ? isSameOrInsidePath(f, cn, cmp)
            : isInsidePath(f, cn, cmp),
        ),
      );

    if (mode === "delete") {
      if (inRoot(false)) return abs;
      if (inRoot(true)) throw new PathRefused("is-root", mode);
      throw new PathRefused("not-granted", mode);
    }

    if (inRoot(true)) return abs;
    for (const g of files.values()) {
      if (cn === g.lex || cn === g.real) return abs;
      if (g.sidecars.some((s) => isSameOrInsidePath(s, cn, cmp))) return abs;
    }
    throw new PathRefused("not-granted", mode);
  }

  return { assertAllowed, grantFile };
}
