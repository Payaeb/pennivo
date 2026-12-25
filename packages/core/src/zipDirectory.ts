// Read-only zip directory parsing, over plain bytes. No Node, DOM, React or
// Electron imports. It only understands what is needed to list the entry
// names of a zip and to find one entry's data: the end record, the central
// directory and a local header's length. It never inflates anything and it
// never throws: any input it does not trust comes back as `{ ok: false }`.
//
// Anything unusual is "cannot read": zip64, several disks, a directory over
// 4 MB, more than 20,000 entries, a count that does not match, any offset or
// length that leaves the buffer, an end record that is ambiguous.

export const ZIP_EOCD_SIGNATURE = 0x06054b50;
export const ZIP_CENTRAL_SIGNATURE = 0x02014b50;
export const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;

const EOCD_FIXED_BYTES = 22;
const CENTRAL_FIXED_BYTES = 46;
const LOCAL_FIXED_BYTES = 30;
const ZIP64_LOCATOR_BYTES = 20;

/** An end record is at most 22 bytes plus a comment of at most 65,535. */
export const ZIP_MAX_TAIL_BYTES = EOCD_FIXED_BYTES + 0xffff;
/** Largest central directory this reader will accept: 4 MB. */
export const ZIP_MAX_DIRECTORY_BYTES = 4 * 1024 * 1024;
/** Most entries this reader will accept. */
export const ZIP_MAX_ENTRIES = 20_000;

export type ZipFailureReason =
  | "bad-input"
  | "no-end-record"
  | "ambiguous-end-record"
  | "zip64"
  | "multi-disk"
  | "directory-too-large"
  | "too-many-entries"
  | "out-of-bounds"
  | "count-mismatch"
  | "bad-entry";

export interface ZipFailure {
  ok: false;
  reason: ZipFailureReason;
}

export interface ZipEnd {
  ok: true;
  /** Where the central directory starts, from the start of the file. */
  directoryOffset: number;
  directorySize: number;
  entryCount: number;
}

export interface ZipEntry {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  /** 0 = stored, 8 = deflate. */
  method: number;
  localHeaderOffset: number;
  flags: number;
}

export type ZipEndResult = ZipEnd | ZipFailure;
export type ZipEntriesResult = { ok: true; entries: ZipEntry[] } | ZipFailure;

function fail(reason: ZipFailureReason): ZipFailure {
  return { ok: false, reason };
}

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

/**
 * Decode a name as strict UTF-8. Bytes that are not valid UTF-8 (old tools
 * write the local code page) fall back to one character per byte, so the
 * result is always a string and ASCII names are always exact.
 */
export function decodeZipName(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    const b = bytes[i];
    if (b < 0x80) {
      out += String.fromCharCode(b);
      i++;
      continue;
    }
    let need: number;
    let cp: number;
    let min: number;
    if (b >= 0xc2 && b <= 0xdf) {
      need = 1;
      cp = b & 0x1f;
      min = 0x80;
    } else if (b >= 0xe0 && b <= 0xef) {
      need = 2;
      cp = b & 0x0f;
      min = 0x800;
    } else if (b >= 0xf0 && b <= 0xf4) {
      need = 3;
      cp = b & 0x07;
      min = 0x10000;
    } else {
      return latin1(bytes);
    }
    if (i + need >= n) return latin1(bytes);
    for (let k = 1; k <= need; k++) {
      const c = bytes[i + k];
      if ((c & 0xc0) !== 0x80) return latin1(bytes);
      cp = (cp << 6) | (c & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      return latin1(bytes);
    }
    out += String.fromCodePoint(cp);
    i += need + 1;
  }
  return out;
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/**
 * Find the end record in `tail`, the last bytes of a file that is `fileSize`
 * bytes long (at most `ZIP_MAX_TAIL_BYTES` are needed; the whole file is fine).
 *
 * The search runs backwards. A candidate counts only when its comment length
 * runs exactly to the end of the buffer, so a signature inside a comment is
 * not taken. If two candidates both fit (a crafted comment that holds a fake
 * record), the file is ambiguous and is refused: different readers could pick
 * different ones.
 */
export function findZipEnd(tail: Uint8Array, fileSize: number): ZipEndResult {
  if (!(tail instanceof Uint8Array)) return fail("bad-input");
  if (!Number.isSafeInteger(fileSize) || fileSize < tail.length) {
    return fail("bad-input");
  }
  if (tail.length < EOCD_FIXED_BYTES) return fail("no-end-record");

  const tailStart = fileSize - tail.length;
  let found = -1;
  const lowest = Math.max(0, tail.length - ZIP_MAX_TAIL_BYTES);
  for (let i = tail.length - EOCD_FIXED_BYTES; i >= lowest; i--) {
    if (tail[i] !== 0x50 || u32(tail, i) !== ZIP_EOCD_SIGNATURE) continue;
    if (i + EOCD_FIXED_BYTES + u16(tail, i + 20) !== tail.length) continue;
    if (found !== -1) return fail("ambiguous-end-record");
    found = i;
  }
  if (found === -1) return fail("no-end-record");
  const e = found;

  if (
    e >= ZIP64_LOCATOR_BYTES &&
    u32(tail, e - ZIP64_LOCATOR_BYTES) === ZIP64_LOCATOR_SIGNATURE
  ) {
    return fail("zip64");
  }

  const diskNumber = u16(tail, e + 4);
  const directoryDisk = u16(tail, e + 6);
  const entriesOnDisk = u16(tail, e + 8);
  const entriesTotal = u16(tail, e + 10);
  const directorySize = u32(tail, e + 12);
  const directoryOffset = u32(tail, e + 16);

  if (
    entriesOnDisk === 0xffff ||
    entriesTotal === 0xffff ||
    directorySize === 0xffffffff ||
    directoryOffset === 0xffffffff
  ) {
    return fail("zip64");
  }
  if (
    diskNumber !== 0 ||
    directoryDisk !== 0 ||
    entriesOnDisk !== entriesTotal
  ) {
    return fail("multi-disk");
  }
  if (directorySize > ZIP_MAX_DIRECTORY_BYTES) {
    return fail("directory-too-large");
  }
  if (entriesTotal > ZIP_MAX_ENTRIES) return fail("too-many-entries");

  const endRecordOffset = tailStart + e;
  if (directoryOffset + directorySize > endRecordOffset) {
    return fail("out-of-bounds");
  }
  // Every entry needs at least a fixed central header.
  if (entriesTotal * CENTRAL_FIXED_BYTES > directorySize) {
    return fail("count-mismatch");
  }
  return {
    ok: true,
    directoryOffset,
    directorySize,
    entryCount: entriesTotal,
  };
}

/**
 * Parse a central directory buffer (exactly `directorySize` bytes) into
 * entries. `expectedCount` is the count from the end record; the number of
 * entries found must equal it and must use the buffer exactly.
 */
export function parseZipCentralDirectory(
  buf: Uint8Array,
  expectedCount: number,
): ZipEntriesResult {
  if (!(buf instanceof Uint8Array)) return fail("bad-input");
  if (!Number.isInteger(expectedCount) || expectedCount < 0) {
    return fail("bad-input");
  }
  if (buf.length > ZIP_MAX_DIRECTORY_BYTES) {
    return fail("directory-too-large");
  }
  if (expectedCount > ZIP_MAX_ENTRIES) return fail("too-many-entries");

  const entries: ZipEntry[] = [];
  let o = 0;
  while (o < buf.length) {
    if (entries.length >= expectedCount) return fail("count-mismatch");
    if (o + CENTRAL_FIXED_BYTES > buf.length) return fail("out-of-bounds");
    if (u32(buf, o) !== ZIP_CENTRAL_SIGNATURE) return fail("bad-entry");

    const flags = u16(buf, o + 8);
    const method = u16(buf, o + 10);
    const compressedSize = u32(buf, o + 20);
    const uncompressedSize = u32(buf, o + 24);
    const nameLength = u16(buf, o + 28);
    const extraLength = u16(buf, o + 30);
    const commentLength = u16(buf, o + 32);
    const diskStart = u16(buf, o + 34);
    const localHeaderOffset = u32(buf, o + 42);

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      diskStart === 0xffff
    ) {
      return fail("zip64");
    }
    if (diskStart !== 0) return fail("multi-disk");

    const next =
      o + CENTRAL_FIXED_BYTES + nameLength + extraLength + commentLength;
    if (next > buf.length) return fail("out-of-bounds");

    const nameStart = o + CENTRAL_FIXED_BYTES;
    entries.push({
      name: decodeZipName(buf.subarray(nameStart, nameStart + nameLength)),
      compressedSize,
      uncompressedSize,
      method,
      localHeaderOffset,
      flags,
    });
    o = next;
  }
  if (entries.length !== expectedCount) return fail("count-mismatch");
  return { ok: true, entries };
}

/**
 * Length of a local file header (fixed part, name and extra field), so the
 * entry's data starts at `localHeaderOffset + length`. `header` must hold at
 * least the first 30 bytes of the header, and the name and extra lengths it
 * announces are only read from those bytes. Null when it is not a header.
 */
export function zipLocalHeaderLength(header: Uint8Array): number | null {
  if (!(header instanceof Uint8Array)) return null;
  if (header.length < LOCAL_FIXED_BYTES) return null;
  if (u32(header, 0) !== ZIP_LOCAL_SIGNATURE) return null;
  return LOCAL_FIXED_BYTES + u16(header, 26) + u16(header, 28);
}

/** Size of the fixed part of a local file header, for callers that read it. */
export const ZIP_LOCAL_FIXED_BYTES = LOCAL_FIXED_BYTES;
