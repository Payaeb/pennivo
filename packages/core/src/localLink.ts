// Decides what a link in a note points at, for Ctrl+Click on desktop:
//
//  - "local":    a file on this computer (a drive path, a file: URL without a
//                host, or a path relative to the note). The app shows it in
//                the file manager. It is never opened.
//  - "network":  a network location (\\server\share, //server/share, or a
//                file: URL with a host). Not followed at all: even asking the
//                system whether such a path exists can send the user's
//                sign-in details to that server.
//  - "not-file": anything else (web links, mailto:, #heading, bad input).
//
// Pure string work. The desktop side resolves and checks the path.

export type LinkTarget =
  | { kind: "local"; path: string; absolute: boolean }
  | { kind: "network" }
  | { kind: "not-file" };

const MAX_HREF_LENGTH = 8192;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const DRIVE_ABSOLUTE = /^[a-zA-Z]:\//;
const DRIVE_ANY = /^[a-zA-Z]:/;

const NOT_FILE: LinkTarget = { kind: "not-file" };
const NETWORK: LinkTarget = { kind: "network" };

/** Slashes one way, so `\\server` and `//server` look the same. */
function forward(p: string): string {
  return p.replace(/\\/g, "/");
}

function fromPlainPath(raw: string): LinkTarget {
  const p = forward(raw);
  if (p.length === 0 || CONTROL_CHARS.test(p)) return NOT_FILE;
  if (p.startsWith("//")) return NETWORK;
  if (DRIVE_ABSOLUTE.test(p)) return { kind: "local", path: p, absolute: true };
  // "C:name" means "relative to the current folder of drive C": not a link
  // target anyone writes on purpose.
  if (DRIVE_ANY.test(p)) return NOT_FILE;
  return { kind: "local", path: p, absolute: p.startsWith("/") };
}

function fromFileUrl(href: string): LinkTarget {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return NOT_FILE;
  }
  if (url.hostname !== "" && url.hostname.toLowerCase() !== "localhost") {
    return NETWORK;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return NOT_FILE;
  }
  pathname = forward(pathname);
  if (CONTROL_CHARS.test(pathname)) return NOT_FILE;
  if (pathname.startsWith("//")) return NETWORK;
  // file:///C:/folder/name -> "/C:/folder/name"
  if (/^\/[a-zA-Z]:\//.test(pathname)) {
    return { kind: "local", path: pathname.slice(1), absolute: true };
  }
  if (/^\/[a-zA-Z]:/.test(pathname)) return NOT_FILE;
  if (pathname.length <= 1) return NOT_FILE;
  return { kind: "local", path: pathname, absolute: true };
}

export function classifyLinkTarget(href: unknown): LinkTarget {
  if (typeof href !== "string") return NOT_FILE;
  if (href.length === 0 || href.length > MAX_HREF_LENGTH) return NOT_FILE;
  if (href !== href.trim()) return NOT_FILE;
  if (CONTROL_CHARS.test(href)) return NOT_FILE;
  if (href.startsWith("#")) return NOT_FILE;

  const slashed = forward(href);
  if (slashed.startsWith("//")) return NETWORK;

  if (!DRIVE_ANY.test(slashed) && SCHEME.test(slashed)) {
    return /^file:/i.test(slashed) ? fromFileUrl(href) : NOT_FILE;
  }

  // A plain path. Drop a "#heading" or "?query" tail, then undo the percent
  // escapes markdown uses for spaces and the like.
  const cut = slashed.search(/[?#]/);
  const bare = cut >= 0 ? slashed.slice(0, cut) : slashed;
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    return NOT_FILE;
  }
  return fromPlainPath(decoded);
}

export type LocalLinkRevealResult = "shown" | "missing" | "network" | "refused";

/** Text for the toast after Ctrl+Click, or null when nothing is said. */
export function localLinkNoticeText(
  result: LocalLinkRevealResult,
): string | null {
  if (result === "missing") return "File not found";
  if (result === "network") {
    return "Pennivo does not follow links to network locations.";
  }
  return null;
}

/** Hover text for a link, or null when the link is not a file link. */
export function localLinkHoverText(href: string): string | null {
  const target = classifyLinkTarget(href);
  if (target.kind === "local") {
    return `${href}  ·  Ctrl+Click to show in folder`;
  }
  if (target.kind === "network") return href;
  return null;
}
