// Whether an attachment may be opened in the system's default app, decided
// from its name and (for Office files) from the names inside the zip. Pure:
// no Node, DOM, React or Electron imports. The desktop main process reads the
// zip directory and calls these.
//
// This is a cheap screen, not a virus scan. It looks at entry names and at
// the content-types text only; see `macroVerdictFromEntries`.

import {
  ATTACHMENT_EXTENSIONS,
  attachmentExtension,
  decodeOnce,
} from "./attachments";

export type AttachmentOpenKind = "open" | "check-macros" | "refuse";
export type MacroVerdict = "no-macros" | "macros" | "unchecked";

const OOXML_EXTENSIONS: ReadonlySet<string> = new Set(["docx", "xlsx", "pptx"]);
const ODF_EXTENSIONS: ReadonlySet<string> = new Set(["odt", "ods", "odp"]);

/** Name of the OOXML content-types entry, as written by Office. */
export const CONTENT_TYPES_ENTRY = "[Content_Types].xml";

function isMacroCheckExtension(ext: string): boolean {
  return OOXML_EXTENSIONS.has(ext) || ODF_EXTENSIONS.has(ext);
}

/**
 * What to do before opening a file of this name: `open` (allowed type, no
 * check needed), `check-macros` (docx, xlsx, pptx, odt, ods, odp), or
 * `refuse` (anything else, including no extension, a trailing dot or space,
 * and a name with a colon). Only the final extension counts, so
 * `report.pdf.exe` is refused.
 */
export function attachmentOpenKind(name: string): AttachmentOpenKind {
  if (typeof name !== "string" || name.length === 0) return "refuse";
  if (/[. ]$/.test(name) || name.includes(":")) return "refuse";
  const ext = attachmentExtension(name);
  if (!ATTACHMENT_EXTENSIONS.has(ext)) return "refuse";
  return isMacroCheckExtension(ext) ? "check-macros" : "open";
}

/**
 * A zip entry name made comparable: Unicode compatibility form, lowercase,
 * backslashes as slashes, NUL characters dropped, and every path part cleaned
 * of empty parts, `.` parts and trailing spaces or dots. So `/word/./vbaProject.bin`,
 * `WORD\VBAPROJECT.BIN` and `word/vbaProject.bin ` all read the same.
 */
export function normalizeZipEntryName(name: string): string {
  const folded = name
    .normalize("NFKC")
    .toLowerCase()
    .split(String.fromCharCode(0))
    .join("")
    .replace(/[\\]/g, "/");
  const parts: string[] = [];
  for (const part of folded.split("/")) {
    const clean = part.replace(/[ .]+$/, "");
    if (clean !== "") parts.push(clean);
  }
  return parts.join("/");
}

/** True when an entry name is the OOXML content-types file. */
export function isContentTypesEntryName(name: string): boolean {
  return normalizeZipEntryName(name) === CONTENT_TYPES_ENTRY.toLowerCase();
}

function ooxmlEntryHasMacro(n: string): boolean {
  return (
    n.endsWith("vbaproject.bin") ||
    n.endsWith("vbadata.xml") ||
    n.split("/").some((p) => p === "macrosheets" || p === "dialogsheets")
  );
}

function odfEntryHasMacro(n: string): boolean {
  return n.split("/").some((p) => p === "basic" || p === "scripts");
}

const XML_NAMED_REFS: Readonly<Record<string, string>> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

/** Replace XML character references (`&#69;`, `&#x45;`, `&amp;`) with their text. */
function decodeXmlReferences(text: string): string {
  let out = text;
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(
      /&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|(lt|gt|amp|quot|apos));/gi,
      (whole, hex?: string, dec?: string, named?: string) => {
        if (named) return XML_NAMED_REFS[named.toLowerCase()] ?? whole;
        const cp = hex ? parseInt(hex, 16) : parseInt(dec ?? "", 10);
        return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
          ? String.fromCodePoint(cp)
          : whole;
      },
    );
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Decide from a zip's entry names (and, for OOXML, the text of
 * `[Content_Types].xml`) whether the file carries macros.
 *
 * - OOXML (docx, xlsx, pptx): `macros` when an entry ends with `vbaproject.bin`
 *   or `vbadata.xml`, or sits under `xl/macrosheets/` or `xl/dialogsheets/`, or
 *   the content types text mentions `macroEnabled` or `vnd.ms-office.vbaProject`.
 *   `unchecked` when there is no `[Content_Types].xml` entry (not a real
 *   OOXML file) or its text was not supplied.
 * - ODF (odt, ods, odp): `macros` when an entry is under `Basic/` or
 *   `Scripts/` (at the top or inside an embedded object folder).
 *   `unchecked` when there is neither a `mimetype` entry nor
 *   `META-INF/manifest.xml`.
 * - Any other extension: `unchecked`.
 *
 * Names are compared as `normalizeZipEntryName` makes them (case, slashes,
 * `./`, trailing spaces and NULs ignored). The content-types text has NUL
 * characters dropped and XML character references decoded first, so
 * `macro&#69;nabled` still matches. A DOCTYPE or ENTITY declaration in it
 * gives `unchecked`.
 *
 * Not covered (by design, this is names and content types only): OLE
 * embeddings and ActiveX controls, remote template links, DDE fields,
 * macro actions on slide buttons (`ppaction://macro`), ODF event listeners
 * and `vnd.sun.star.script:` links inside the document body.
 */
export function macroVerdictFromEntries(
  ext: string,
  entryNames: readonly string[],
  contentTypesXml?: string,
): MacroVerdict {
  const e = typeof ext === "string" ? ext.toLowerCase() : "";
  if (!Array.isArray(entryNames)) return "unchecked";
  const names = entryNames.map(normalizeZipEntryName);

  if (OOXML_EXTENSIONS.has(e)) {
    if (names.some(ooxmlEntryHasMacro)) return "macros";
    if (!names.includes(CONTENT_TYPES_ENTRY.toLowerCase())) return "unchecked";
    if (typeof contentTypesXml !== "string") return "unchecked";
    const raw = contentTypesXml.split(String.fromCharCode(0)).join("");
    // Entity declarations could spell the marker out of pieces: not checkable.
    if (/<!(?:entity|doctype)/i.test(raw)) return "unchecked";
    const text = decodeXmlReferences(raw).toLowerCase();
    if (
      text.includes("macroenabled") ||
      text.includes("vnd.ms-office.vbaproject") ||
      text.includes("vbadata") ||
      text.includes("macrosheet")
    ) {
      return "macros";
    }
    return "no-macros";
  }

  if (ODF_EXTENSIONS.has(e)) {
    if (names.some(odfEntryHasMacro)) return "macros";
    const hasMarker = names.some(
      (n) => n === "mimetype" || n === "meta-inf/manifest.xml",
    );
    return hasMarker ? "no-macros" : "unchecked";
  }

  return "unchecked";
}

/**
 * Hover text for an attachment chip: the real path from the link target, made
 * readable (percent-decoded, no leading `./`), then the keyboard hints. The
 * label can be edited, so this shows what the link really points to. A target
 * that cannot be decoded is shown as written. "Ctrl+Click to open" is offered
 * only for a type Pennivo may open (decided from the file name alone, no file
 * is read); any other type shows just the way to reveal it.
 */
export function attachmentHoverText(href: string): string {
  const path = (decodeOnce(href) ?? href).replace(/^\.\//, "");
  const name = path.split(/[\\/]/).pop() ?? "";
  const hint =
    attachmentOpenKind(name) === "refuse"
      ? "Alt+Enter to show in folder"
      : "Ctrl+Click to open  ·  Alt+Enter to show in folder";
  return `${path}  ·  ${hint}`;
}

/** Why Pennivo did not open an attachment. */
export type AttachmentNotOpenedReason =
  | "macros"
  | "unchecked"
  | "refuse"
  | "open-failed";

export interface AttachmentNotOpenedText {
  title: string;
  message: string;
  detail: string;
  /** Button labels in order: the first is the default, the second cancels. */
  buttons: [string, string];
}

/**
 * The window shown when an attachment was not opened. `name` is the real file
 * name on disk, never the link label. There is no "open anyway", and the
 * texts never call a file safe.
 */
export function attachmentNotOpenedText(
  reason: AttachmentNotOpenedReason,
  name: string,
): AttachmentNotOpenedText {
  const base = {
    title: "File not opened",
    buttons: ["Show in folder", "Cancel"] as [string, string],
  };
  switch (reason) {
    case "macros":
      return {
        ...base,
        message: `${name} contains macros.`,
        detail:
          "Macros are small programs inside a document. Pennivo does not open files that contain them. You can open the file yourself from its folder.",
      };
    case "unchecked":
      return {
        ...base,
        message: `Pennivo could not check ${name} for macros.`,
        detail:
          "The file may be damaged, or in a form Pennivo cannot read. It was not opened. You can open the file yourself from its folder.",
      };
    case "refuse":
      return {
        ...base,
        message: "Pennivo does not open this type of file.",
        detail: `${name} is not a document, image, audio or video file. You can open it yourself from its folder.`,
      };
    case "open-failed":
      return {
        ...base,
        message: `${name} could not be opened.`,
        detail:
          "The system did not open the file. You can open it yourself from its folder.",
      };
  }
}
