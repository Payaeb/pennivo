import {
  escapeMdDestParens,
  inlineUrlRegex,
  unescapeMdDest,
} from "@pennivo/core";

// Markdown image pattern: ![alt](src) or ![alt](src "title")
// Group 1: prefix `![alt](`  Group 2: URL  Group 3: optional title + `)`
//
// The URL may hold backslash escapes and balanced parentheses (Milkdown writes
// a note named `a (b).md` as `./a%20\(b\)-md-images/x.png`); the pattern is
// shared with the other link code in `@pennivo/core`. A URL read from here is
// still escaped: run `unescapeMdDest` before using it as a path.
//
// CommonMark says image URLs can't contain literal spaces (must be %20 or
// wrapped in <>). But Pennivo was historically writing relative paths with
// literal spaces — for files in folders like "my notes-md-images/" — and
// older files on disk still have them. To keep those readable, we permit
// any non-`)`/non-`"` chars in the URL group; the resolve/relativize
// helpers normalize both forms (literal-space and %20) back to %20 so
// downstream Milkdown can parse them.
const MD_IMAGE_REGEX = inlineUrlRegex(true);

function encodeSpaces(s: string): string {
  return s.replace(/ /g, "%20");
}

/**
 * Convert relative image paths (e.g. `./images/foo.png`) to absolute
 * `pennivo-file:///` URLs for display in the editor. Literal spaces in the
 * URL are %20-encoded so CommonMark parsers (Milkdown) can handle them.
 */
export function resolveImagePaths(markdown: string, filePath: string): string {
  const fileDir = filePath.replace(/\\/g, "/").replace(/\/[^/]+$/, "");
  return markdown.replace(MD_IMAGE_REGEX, (_match, prefix, src, suffix) => {
    // Already absolute — leave as-is (caller is responsible for encoding).
    if (
      src.startsWith("pennivo-file://") ||
      src.startsWith("http://") ||
      src.startsWith("https://") ||
      src.startsWith("data:")
    ) {
      return `${prefix}${src}${suffix}`;
    }
    // The note's own folder is plain text (parentheses get escaped so the URL
    // stays one destination); `src` is already as written in the markdown.
    const resolved = encodeSpaces(
      `${escapeMdDestParens(fileDir)}/${src.replace(/^\.\//, "")}`,
    );
    return `${prefix}pennivo-file:///${resolved}${suffix}`;
  });
}

const LOCAL_SCHEME = /^pennivo-file:\/\/\/?/i;
const DRIVE_SEGMENT = /^[a-z]:$/i;

/** Drop `.` and resolve `..` in a list of path segments. */
function normalizeSegments(segments: string[]): string[] {
  const out: string[] = [];
  for (const s of segments) {
    if (s === "" || s === ".") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return out;
}

/**
 * The on-disk form of a local image URL that is not under the note's own
 * folder (or that differs only in letter case): a relative path from the note
 * to the image, e.g. `../other/x.png`. When no relative path exists (a
 * different drive) it is a plain `file:///` URL. Never `pennivo-file://`.
 */
function localUrlToDiskForm(src: string, fileDir: string): string {
  const imageSegs = normalizeSegments(
    encodeSpaces(src.replace(LOCAL_SCHEME, "").replace(/\\/g, "/")).split("/"),
  );
  const dirSegs = normalizeSegments(encodeSpaces(fileDir).split("/"));
  const windowsLike =
    DRIVE_SEGMENT.test(imageSegs[0] ?? "") ||
    DRIVE_SEGMENT.test(dirSegs[0] ?? "");
  const same = (a: string, b: string) =>
    windowsLike ? a.toLowerCase() === b.toLowerCase() : a === b;

  if (
    windowsLike &&
    !(
      DRIVE_SEGMENT.test(imageSegs[0] ?? "") &&
      DRIVE_SEGMENT.test(dirSegs[0] ?? "") &&
      same(imageSegs[0], dirSegs[0])
    )
  ) {
    return `file:///${imageSegs.join("/")}`;
  }

  let common = 0;
  while (
    common < dirSegs.length &&
    common < imageSegs.length &&
    same(dirSegs[common], imageSegs[common])
  ) {
    common++;
  }
  const ups = dirSegs.length - common;
  const rest = imageSegs.slice(common).join("/");
  return ups === 0 ? `./${rest}` : `${"../".repeat(ups)}${rest}`;
}

/**
 * Convert absolute `pennivo-file:///` image URLs back to relative paths for
 * portable markdown storage. Spaces stay %20-encoded so the saved markdown
 * remains valid CommonMark and round-trips through Pennivo (and other
 * tools) without breakage.
 *
 * A `pennivo-file://` URL never reaches disk: one that is not under the
 * note's folder becomes a relative path from the note (`../other/x.png`), or a
 * `file:///` URL when there is no relative path (another drive).
 */
export function relativizeImagePaths(
  markdown: string,
  filePath: string,
): string {
  const fileDir = filePath.replace(/\\/g, "/").replace(/\/[^/]+$/, "");
  const prefix = `pennivo-file:///${fileDir}/`;
  const encodedPrefix = encodeSpaces(prefix);
  return markdown.replace(
    MD_IMAGE_REGEX,
    (_match, mdPrefix, rawSrc, suffix) => {
      // Compare and build paths on the real text; escape parentheses again for
      // what is written. A link that does not change keeps its exact bytes.
      const src = unescapeMdDest(rawSrc);
      if (src.startsWith(prefix)) {
        const relative = `./${encodeSpaces(src.slice(prefix.length))}`;
        return `${mdPrefix}${escapeMdDestParens(relative)}${suffix}`;
      }
      if (src.startsWith(encodedPrefix)) {
        // Already %20-encoded — preserve as-is (no decode).
        const relative = `./${src.slice(encodedPrefix.length)}`;
        return `${mdPrefix}${escapeMdDestParens(relative)}${suffix}`;
      }
      if (/^pennivo-file:\/\//i.test(src)) {
        return `${mdPrefix}${escapeMdDestParens(localUrlToDiskForm(src, fileDir))}${suffix}`;
      }
      return `${mdPrefix}${rawSrc}${suffix}`;
    },
  );
}

/**
 * For a note that has no path yet: there is no folder to be relative to, so
 * local image URLs become plain `file:///` URLs. Used only until the note has
 * a path, then `relativizeImagePaths` runs against it.
 */
export function localImageUrlsToFileUrls(markdown: string): string {
  return markdown.replace(MD_IMAGE_REGEX, (_match, mdPrefix, src, suffix) =>
    /^pennivo-file:\/\//i.test(src)
      ? `${mdPrefix}file:///${src.replace(LOCAL_SCHEME, "")}${suffix}`
      : `${mdPrefix}${src}${suffix}`,
  );
}

/**
 * Per-URL half of `remapImageUrlsForMove`: the editor URL of one image after
 * the note moved from `oldNotePath` to `newNotePath`. Only a URL inside one of
 * the note's old `<name>-md-images/` folders changes, because only those
 * folders travel with the note. Anything else (an image elsewhere in the old
 * folder, another folder, http, data) is returned as it was. The folder match
 * ignores letter case on Windows-style paths and treats a space and `%20` as
 * the same. The result is `%20`-encoded.
 */
export function remapImageUrlForMove(
  src: string,
  oldNotePath: string,
  newNotePath: string,
): string {
  if (!LOCAL_SCHEME.test(src)) return src;
  const oldDir = oldNotePath.replace(/\\/g, "/").replace(/\/[^/]+$/, "");
  const newDir = newNotePath.replace(/\\/g, "/").replace(/\/[^/]+$/, "");
  const url = encodeSpaces(src.replace(LOCAL_SCHEME, "").replace(/\\/g, "/"));
  const dirPrefix = `${encodeSpaces(oldDir).replace(/\/+$/, "")}/`;
  const windowsLike = DRIVE_SEGMENT.test(dirPrefix.split("/")[0] ?? "");
  const head = url.slice(0, dirPrefix.length);
  const sameDir = windowsLike
    ? head.toLowerCase() === dirPrefix.toLowerCase()
    : head === dirPrefix;
  if (!sameDir) return src;
  const rest = url.slice(dirPrefix.length);
  if (!/^[^/]+-md-images\//i.test(rest)) return src;
  return `pennivo-file:///${encodeSpaces(newDir).replace(/\/+$/, "")}/${rest}`;
}

/**
 * After the open note was moved to another folder (its images folders moved
 * with it), point the editor's image URLs at the new folder so the images
 * keep showing and the next save writes the usual `./<name>-md-images/...`.
 */
export function remapImageUrlsForMove(
  markdown: string,
  oldNotePath: string,
  newNotePath: string,
): string {
  return markdown.replace(MD_IMAGE_REGEX, (_m, mdPrefix, rawSrc, suffix) => {
    const src = unescapeMdDest(rawSrc);
    const next = remapImageUrlForMove(src, oldNotePath, newNotePath);
    // Unchanged: the URL stays exactly as written.
    const written = next === src ? rawSrc : escapeMdDestParens(next);
    return `${mdPrefix}${written}${suffix}`;
  });
}
