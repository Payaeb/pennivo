// Where a path ends up after a file or folder was moved or renamed in the
// sidebar. The open note may be the thing that moved, or it may sit anywhere
// inside a folder that moved.

function comparable(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * The new location of `path` after `from` became `to`, or null when `path`
 * is neither `from` nor inside it. The part below the moved folder keeps its
 * spelling; its separators follow `to`.
 */
export function pathAfterMove(
  path: string,
  from: string,
  to: string,
): string | null {
  const p = comparable(path);
  const f = comparable(from);
  if (f.length === 0) return null;
  if (p === f) return to;
  if (!p.startsWith(f + "/")) return null;
  const trimmedPath = path.replace(/[\\/]+$/, "");
  const rest = trimmedPath.slice(f.length + 1);
  const sep = to.includes("\\") && !to.includes("/") ? "\\" : "/";
  const base = to.replace(/[\\/]+$/, "");
  return base + sep + rest.replace(/[\\/]/g, sep);
}
