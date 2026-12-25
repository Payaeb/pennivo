// Pure, lexical path checks for the desktop path guard. No Node imports: this
// file only looks at strings, so it runs the same everywhere and can be unit
// tested without touching a disk. Resolving symlinks and junctions (realpath)
// is the caller's job; these helpers compare the strings it gets back.
//
// Comparison form: forward slashes, no `.` or `..` segments, no repeated or
// trailing slashes, and (when `caseInsensitive`) lower case. A drive root is
// `c:/`, a UNC root is `//host/share`, a POSIX root is `/`.

export interface PathCompareOptions {
  /** Fold case (Windows and macOS file systems). */
  readonly caseInsensitive: boolean;
}

export type PathPlatform = "win32" | "posix";

const MAX_PATH_LENGTH = 32_000;
const WIN_DRIVE_ABS = /^[A-Za-z]:[\\/]/;
const WIN_UNC_ABS = /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/;
const WIN_DEVICE_PREFIX = /^[\\/]{2}[?.][\\/]/;
// Characters Windows never allows in a name. A colon is handled separately.
const WIN_BAD_NAME_CHARS = /[<>"|?*]/;

/**
 * True when `p` is a path a renderer may be allowed to name: a non-empty
 * string, no NUL or other control characters, and fully absolute for the
 * platform. On Windows that means `X:\...` or `\\host\share\...`; the device
 * forms (`\\?\`, `\\.\`), drive-relative `C:foo`, a bare `\foo`, an NTFS
 * stream (`file.md:stream`), and names ending in a dot or space (which the OS
 * silently trims) are refused. Relative paths are refused everywhere.
 */
export function isAcceptableAbsolutePath(
  p: unknown,
  platform: PathPlatform,
): p is string {
  if (typeof p !== "string") return false;
  if (p.length === 0 || p.length > MAX_PATH_LENGTH) return false;
  for (let i = 0; i < p.length; i++) {
    if (p.charCodeAt(i) < 0x20) return false;
  }
  if (platform === "posix") {
    return p.startsWith("/") && !p.startsWith("//");
  }
  if (WIN_DEVICE_PREFIX.test(p)) return false;
  const drive = WIN_DRIVE_ABS.test(p);
  if (!drive && !WIN_UNC_ABS.test(p)) return false;
  if (drive && p.indexOf(":", 2) !== -1) return false;
  if (!drive && p.includes(":")) return false;
  const segments = p.split(/[\\/]+/);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg === "" || seg === "." || seg === "..") continue;
    if (/[. ]$/.test(seg)) return false;
    if (WIN_BAD_NAME_CHARS.test(seg)) return false;
  }
  return true;
}

/**
 * Lexical normal form used for every comparison below. Does not touch the
 * disk. `\\?\C:\x` and `\\?\UNC\h\s\x` (what `realpath` can return) are
 * folded to `c:/x` and `//h/s/x`.
 */
export function normalizePathForCompare(
  p: string,
  opts: PathCompareOptions,
): string {
  let s = p;
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(s)) {
    s = "//" + s.slice(8);
  } else if (/^[\\/]{2}\?[\\/]/.test(s)) {
    s = s.slice(4);
  }
  s = s.replace(/\\/g, "/");

  let prefix: string;
  let rest: string;
  const drive = /^([A-Za-z]:)(\/|$)/.exec(s);
  const unc = /^\/\/([^/]+)\/+([^/]+)(.*)$/.exec(s);
  if (drive) {
    prefix = drive[1]!;
    rest = s.slice(2);
  } else if (unc) {
    prefix = `//${unc[1]}/${unc[2]}`;
    rest = unc[3]!;
  } else {
    prefix = "";
    rest = s;
  }

  const out: string[] = [];
  for (const seg of rest.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      out.pop();
      continue;
    }
    out.push(seg);
  }
  const body = out.join("/");
  let result: string;
  if (prefix === "") {
    result = "/" + body;
  } else if (prefix.startsWith("//")) {
    result = body ? `${prefix}/${body}` : prefix;
  } else {
    result = `${prefix}/${body}`;
  }
  if (
    result.length > 1 &&
    result.endsWith("/") &&
    !/^[a-z]:\/$/i.test(result)
  ) {
    result = result.slice(0, -1);
  }
  return opts.caseInsensitive ? result.toLowerCase() : result;
}

/** Same location, compared lexically. */
export function isSamePath(
  a: string,
  b: string,
  opts: PathCompareOptions,
): boolean {
  return normalizePathForCompare(a, opts) === normalizePathForCompare(b, opts);
}

/**
 * `candidate` is strictly below `root` on a path boundary (`C:\work` does not
 * contain `C:\work2`). Equal paths are not inside.
 */
export function isInsidePath(
  root: string,
  candidate: string,
  opts: PathCompareOptions,
): boolean {
  const r = normalizePathForCompare(root, opts);
  const c = normalizePathForCompare(candidate, opts);
  if (r === c) return false;
  const base = r.endsWith("/") ? r : r + "/";
  return c.startsWith(base);
}

/** `candidate` is `root` or below it. */
export function isSameOrInsidePath(
  root: string,
  candidate: string,
  opts: PathCompareOptions,
): boolean {
  return (
    isSamePath(root, candidate, opts) || isInsidePath(root, candidate, opts)
  );
}
