// Decides, from the file itself, whether an attachment may be opened in the
// system's default app. No Electron imports, so it is unit-tested with temp
// files. It does NOT open anything and does not check where the file lives:
// the caller must first resolve the path with `resolveAttachmentTarget`.
//
// For docx, xlsx, pptx, odt, ods and odp it reads only the end of the file
// (to find the zip end record), then the zip directory, and for OOXML the one
// `[Content_Types].xml` entry, capped at 1 MB packed and 1 MB unpacked. It
// never reads the whole file and never throws.

import { promises as fs } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  ZIP_LOCAL_FIXED_BYTES,
  ZIP_MAX_TAIL_BYTES,
  attachmentExtension,
  attachmentOpenKind,
  findZipEnd,
  isContentTypesEntryName,
  macroVerdictFromEntries,
  parseZipCentralDirectory,
  zipLocalHeaderLength,
} from "@pennivo/core";

/** Largest `[Content_Types].xml` read, packed or unpacked: 1 MB. */
export const MAX_CONTENT_TYPES_BYTES = 1024 * 1024;

export type AttachmentOpenInspection =
  | { kind: "open" | "refuse" }
  | { kind: "macros" }
  | { kind: "unchecked"; reason: string };

function unchecked(reason: string): AttachmentOpenInspection {
  return { kind: "unchecked", reason };
}

async function readExactly(
  fh: fs.FileHandle,
  position: number,
  length: number,
): Promise<Uint8Array | null> {
  if (length < 0) return null;
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(
      buf,
      done,
      length - done,
      position + done,
    );
    if (bytesRead === 0) return null;
    done += bytesRead;
  }
  return buf;
}

/**
 * `open`: an allowed type that needs no check. `refuse`: any other type.
 * `macros`: an Office file with macros. `unchecked`: an Office file that could
 * not be checked (not a zip, damaged, encrypted, too unusual, unreadable);
 * `reason` is a short English phrase for logs, not for the person.
 */
export async function inspectAttachmentForOpen(
  absPath: string,
): Promise<AttachmentOpenInspection> {
  let fh: fs.FileHandle | undefined;
  try {
    if (typeof absPath !== "string" || absPath.length === 0) {
      return { kind: "refuse" };
    }
    const name = path.basename(absPath);
    const kind = attachmentOpenKind(name);
    if (kind !== "check-macros") return { kind };
    const ext = attachmentExtension(name);

    fh = await fs.open(absPath, "r");
    const st = await fh.stat();
    if (!st.isFile()) return unchecked("not a regular file");
    const size = st.size;
    if (size < 22) return unchecked("too small to be a zip file");

    const tailLength = Math.min(size, ZIP_MAX_TAIL_BYTES);
    const tail = await readExactly(fh, size - tailLength, tailLength);
    if (!tail) return unchecked("could not read the end of the file");
    const end = findZipEnd(tail, size);
    if (!end.ok) return unchecked(`zip end record: ${end.reason}`);

    const dirBytes = await readExactly(
      fh,
      end.directoryOffset,
      end.directorySize,
    );
    if (!dirBytes) return unchecked("could not read the zip directory");
    const parsed = parseZipCentralDirectory(dirBytes, end.entryCount);
    if (!parsed.ok) return unchecked(`zip directory: ${parsed.reason}`);
    const entries = parsed.entries;
    const names = entries.map((e) => e.name);

    const first = macroVerdictFromEntries(ext, names);
    if (first === "macros") return { kind: "macros" };
    if (ext !== "docx" && ext !== "xlsx" && ext !== "pptx") {
      return first === "no-macros"
        ? { kind: "open" }
        : unchecked("not a recognizable OpenDocument file");
    }

    const matches = entries.filter((e) => isContentTypesEntryName(e.name));
    if (matches.length === 0) return unchecked("no [Content_Types].xml");
    if (matches.length > 1) return unchecked("two [Content_Types].xml entries");
    const ct = matches[0];
    if (ct.flags & 1) return unchecked("[Content_Types].xml is encrypted");
    if (ct.method !== 0 && ct.method !== 8) {
      return unchecked("[Content_Types].xml uses an unknown compression");
    }
    if (
      ct.compressedSize > MAX_CONTENT_TYPES_BYTES ||
      ct.uncompressedSize > MAX_CONTENT_TYPES_BYTES
    ) {
      return unchecked("[Content_Types].xml is too large");
    }
    if (ct.localHeaderOffset + ZIP_LOCAL_FIXED_BYTES > end.directoryOffset) {
      return unchecked("[Content_Types].xml header is out of range");
    }
    const head = await readExactly(
      fh,
      ct.localHeaderOffset,
      ZIP_LOCAL_FIXED_BYTES,
    );
    const headerLength = head ? zipLocalHeaderLength(head) : null;
    if (headerLength === null) return unchecked("bad local header");
    const dataStart = ct.localHeaderOffset + headerLength;
    if (dataStart + ct.compressedSize > end.directoryOffset) {
      return unchecked("[Content_Types].xml data is out of range");
    }
    const packed = await readExactly(fh, dataStart, ct.compressedSize);
    if (!packed) return unchecked("could not read [Content_Types].xml");

    let unpacked: Uint8Array = packed;
    if (ct.method === 8) {
      unpacked = inflateRawSync(packed, {
        maxOutputLength: MAX_CONTENT_TYPES_BYTES,
      });
    }
    if (unpacked.length > MAX_CONTENT_TYPES_BYTES) {
      return unchecked("[Content_Types].xml is too large");
    }
    // Strict UTF-8 only. Text in another encoding (UTF-16 with a byte order
    // mark, for one) cannot be read for the marker, so it is "could not check".
    let xml: string;
    try {
      xml = new TextDecoder("utf-8", { fatal: true }).decode(unpacked);
    } catch {
      return unchecked("[Content_Types].xml is not UTF-8 text");
    }
    const verdict = macroVerdictFromEntries(ext, names, xml);
    if (verdict === "macros") return { kind: "macros" };
    if (verdict === "no-macros") return { kind: "open" };
    return unchecked("not a recognizable Office file");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    return unchecked(
      typeof code === "string"
        ? `could not read the file (${code})`
        : "check failed",
    );
  } finally {
    if (fh) await fh.close().catch(() => undefined);
  }
}
