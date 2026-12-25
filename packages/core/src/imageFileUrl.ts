// Gate for the desktop `pennivo-file://` protocol: it may only serve image
// files. The check is on the file name, decided once here so the handler
// serves exactly the path that was checked.
//
// Extensions the app already writes or accepts: png, jpg, jpeg, gif, webp, svg
// (the "Insert image" dialog filter), plus bmp, avif, ico and apng, which the
// dialog's "All Files" option can copy into a note's images folder.

export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "avif",
  "ico",
  "apng",
]);

const SCHEME_PREFIX = /^pennivo-file:\/\/\//i;

/**
 * True when `fileName` (a decoded file name or path) ends in an image
 * extension. Only the final extension counts: `a.exe.png` is allowed and
 * `a.png.exe` is not. A trailing dot or space is refused because Windows
 * drops it when opening the file (`a.exe.` would open `a.exe`).
 */
export function hasImageExtension(fileName: string): boolean {
  const base = fileName.slice(
    Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1,
  );
  if (base.length === 0) return false;
  if (/[. ]$/.test(base)) return false;
  // A colon in the name is an NTFS alternate data stream (`a.exe:.png`).
  if (base.includes(":")) return false;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return false; // no extension, or a bare dotfile like ".png"
  return IMAGE_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

/**
 * Turn a `pennivo-file:///<absolute path>` request URL into the decoded file
 * path to serve, or null when the request must be refused (not this scheme,
 * malformed encoding, control characters, or not an image file name). A query
 * string or fragment is dropped before the check and is not part of the path.
 */
export function imagePathFromPennivoFileUrl(url: string): string | null {
  if (!SCHEME_PREFIX.test(url)) return null;
  let rest = url.replace(SCHEME_PREFIX, "");
  const cut = rest.search(/[?#]/);
  if (cut !== -1) rest = rest.slice(0, cut);
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(decoded)) return null;
  return hasImageExtension(decoded) ? decoded : null;
}
