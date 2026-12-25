import { describe, it, expect } from "vitest";
import {
  ZIP_MAX_DIRECTORY_BYTES,
  ZIP_MAX_ENTRIES,
  decodeZipName,
  findZipEnd,
  parseZipCentralDirectory,
  zipLocalHeaderLength,
} from "../zipDirectory";
import { buildZip, concat, setU16, setU32, utf8 } from "./zipTestHelper";

function read(bytes: Uint8Array) {
  const end = findZipEnd(bytes, bytes.length);
  if (!end.ok) return end;
  const dir = bytes.subarray(
    end.directoryOffset,
    end.directoryOffset + end.directorySize,
  );
  return parseZipCentralDirectory(dir, end.entryCount);
}

const sample = () =>
  buildZip([
    { name: "[Content_Types].xml", data: utf8("<Types/>") },
    { name: "word/document.xml", data: utf8("<doc/>") },
  ]);

describe("findZipEnd and parseZipCentralDirectory", () => {
  it("reads a normal archive", () => {
    const z = sample();
    const end = findZipEnd(z.bytes, z.bytes.length);
    expect(end).toEqual({
      ok: true,
      directoryOffset: z.directoryOffset,
      directorySize: z.directorySize,
      entryCount: 2,
    });
    const r = read(z.bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries.map((e) => e.name)).toEqual([
      "[Content_Types].xml",
      "word/document.xml",
    ]);
    expect(r.entries[0].compressedSize).toBe(8);
    expect(r.entries[0].uncompressedSize).toBe(8);
    expect(r.entries[0].method).toBe(0);
    expect(r.entries[0].localHeaderOffset).toBe(0);
    expect(r.entries[1].localHeaderOffset).toBeGreaterThan(0);
  });

  it("reads an empty archive", () => {
    const z = buildZip([]);
    const r = read(z.bytes);
    expect(r).toEqual({ ok: true, entries: [] });
  });

  it("works from a tail buffer with the real file size", () => {
    const z = sample();
    const tail = z.bytes.subarray(z.endOffset - 10);
    const end = findZipEnd(tail, z.bytes.length);
    expect(end.ok).toBe(true);
    // A tail that is shorter than the real file but claims a smaller file.
    expect(findZipEnd(tail, tail.length)).toEqual({
      ok: false,
      reason: "out-of-bounds",
    });
  });

  it("accepts a trailing comment", () => {
    const z = buildZip([{ name: "a.txt", data: utf8("x") }], {
      comment: utf8("made by a test"),
    });
    expect(read(z.bytes).ok).toBe(true);
  });

  it("accepts the largest comment, 65535 bytes", () => {
    const z = buildZip([{ name: "a.txt" }], {
      comment: new Uint8Array(65535).fill(0x41),
    });
    expect(read(z.bytes).ok).toBe(true);
    // Only the last 65557 bytes are needed.
    const tail = z.bytes.subarray(z.bytes.length - 65557);
    expect(findZipEnd(tail, z.bytes.length).ok).toBe(true);
  });

  it("does not take a signature inside a comment whose length does not match", () => {
    const fake = Uint8Array.from([0x50, 0x4b, 0x05, 0x06, 1, 2, 3, 4, 5, 6]);
    const z = buildZip([{ name: "a.txt" }], {
      comment: concat(utf8("pre"), fake, utf8("post")),
    });
    const r = read(z.bytes);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.entries.length).toBe(1);
  });

  it("refuses when a fake end record inside the comment also fits", () => {
    // A complete fake record with comment length 0 as the last 22 bytes.
    const fake = new Uint8Array(22);
    setU32(fake, 0, 0x06054b50);
    const z = buildZip([{ name: "a.txt" }], { comment: fake });
    expect(findZipEnd(z.bytes, z.bytes.length)).toEqual({
      ok: false,
      reason: "ambiguous-end-record",
    });
  });

  it("refuses trailing bytes after the end record", () => {
    const z = sample();
    const padded = concat(z.bytes, utf8("junk"));
    expect(findZipEnd(padded, padded.length)).toEqual({
      ok: false,
      reason: "no-end-record",
    });
  });

  it("fails for non-zips and tiny buffers without throwing", () => {
    for (const b of [
      new Uint8Array(0),
      new Uint8Array(1),
      new Uint8Array(21),
      new Uint8Array(22),
      utf8("just some text, not a zip file at all"),
    ]) {
      expect(findZipEnd(b, b.length)).toEqual({
        ok: false,
        reason: "no-end-record",
      });
    }
    expect(findZipEnd(null as unknown as Uint8Array, 0).ok).toBe(false);
    expect(findZipEnd(new Uint8Array(30), 5).ok).toBe(false);
    expect(findZipEnd(new Uint8Array(30), 1.5).ok).toBe(false);
  });

  it("never throws or succeeds on a truncation at any byte", () => {
    const z = buildZip(
      [
        { name: "[Content_Types].xml", data: utf8("<Types/>") },
        { name: "word/vbaProject.bin", data: utf8("zzzz") },
      ],
      { comment: utf8("hello") },
    );
    let okCount = 0;
    for (let n = 0; n < z.bytes.length; n++) {
      const cut = z.bytes.subarray(0, n);
      const r = read(cut);
      if (r.ok) okCount++;
    }
    expect(okCount).toBe(0);
    // Truncating inside the central directory, with the end record kept.
    const end = z.bytes.subarray(z.endOffset);
    for (let n = 1; n < z.directorySize; n++) {
      const dir = z.bytes.subarray(z.directoryOffset, z.directoryOffset + n);
      expect(parseZipCentralDirectory(dir, 2).ok).toBe(false);
    }
    expect(end.length).toBeGreaterThan(21);
  });

  it("refuses zip64 markers in each end record field", () => {
    for (const [offset, width] of [
      [8, 2],
      [10, 2],
      [12, 4],
      [16, 4],
    ] as const) {
      const z = sample();
      const b = z.bytes.slice();
      if (width === 2) setU16(b, z.endOffset + offset, 0xffff);
      else setU32(b, z.endOffset + offset, 0xffffffff);
      expect(findZipEnd(b, b.length)).toEqual({ ok: false, reason: "zip64" });
    }
  });

  it("refuses a zip64 locator before the end record", () => {
    const locator = new Uint8Array(20);
    setU32(locator, 0, 0x07064b50);
    const z = buildZip([{ name: "a.txt" }], { gap: locator });
    expect(findZipEnd(z.bytes, z.bytes.length)).toEqual({
      ok: false,
      reason: "zip64",
    });
  });

  it("refuses zip64 markers in an entry", () => {
    for (const offset of [20, 24, 42]) {
      const z = sample();
      const b = z.bytes.slice();
      setU32(b, z.directoryOffset + offset, 0xffffffff);
      expect(read(b)).toEqual({ ok: false, reason: "zip64" });
    }
  });

  it("refuses multi-disk archives", () => {
    for (const offset of [4, 6]) {
      const z = sample();
      const b = z.bytes.slice();
      setU16(b, z.endOffset + offset, 1);
      expect(findZipEnd(b, b.length)).toEqual({
        ok: false,
        reason: "multi-disk",
      });
    }
    const z = sample();
    const b = z.bytes.slice();
    setU16(b, z.endOffset + 8, 1); // entries on this disk differ from total
    expect(findZipEnd(b, b.length).ok).toBe(false);
    const c = z.bytes.slice();
    setU16(c, z.directoryOffset + 34, 1); // entry starts on another disk
    expect(read(c)).toEqual({ ok: false, reason: "multi-disk" });
  });

  it("refuses a central directory over 4 MB", () => {
    const z = sample();
    const b = z.bytes.slice();
    setU32(b, z.endOffset + 12, ZIP_MAX_DIRECTORY_BYTES + 1);
    expect(findZipEnd(b, b.length)).toEqual({
      ok: false,
      reason: "directory-too-large",
    });
    // Exactly 4 MB is still allowed by the size rule (then fails on bounds).
    setU32(b, z.endOffset + 12, ZIP_MAX_DIRECTORY_BYTES);
    expect(findZipEnd(b, b.length)).toEqual({
      ok: false,
      reason: "out-of-bounds",
    });
    expect(
      parseZipCentralDirectory(new Uint8Array(ZIP_MAX_DIRECTORY_BYTES + 1), 0),
    ).toEqual({ ok: false, reason: "directory-too-large" });
  });

  it("refuses more than 20,000 entries", () => {
    const z = sample();
    const b = z.bytes.slice();
    setU16(b, z.endOffset + 8, ZIP_MAX_ENTRIES + 1);
    setU16(b, z.endOffset + 10, ZIP_MAX_ENTRIES + 1);
    expect(findZipEnd(b, b.length)).toEqual({
      ok: false,
      reason: "too-many-entries",
    });
    expect(parseZipCentralDirectory(new Uint8Array(0), 20001)).toEqual({
      ok: false,
      reason: "too-many-entries",
    });
  });

  it("accepts exactly 20,000 entries", () => {
    const entries = Array.from({ length: ZIP_MAX_ENTRIES }, (_, i) => ({
      name: `f${i}`,
    }));
    const r = read(buildZip(entries).bytes);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.entries.length).toBe(ZIP_MAX_ENTRIES);
  });

  it("refuses offsets that run outside the file", () => {
    const z = sample();
    const b = z.bytes.slice();
    setU32(b, z.endOffset + 16, z.endOffset); // directory starts at the end record
    expect(findZipEnd(b, b.length)).toEqual({
      ok: false,
      reason: "out-of-bounds",
    });
    const c = z.bytes.slice();
    setU32(c, z.endOffset + 16, 0xfffffff0);
    expect(findZipEnd(c, c.length)).toEqual({
      ok: false,
      reason: "out-of-bounds",
    });
  });

  it("reads 32-bit fields with the high bit set as large positive numbers", () => {
    const z = sample();
    const b = z.bytes.slice();
    // First central header: local offset, compressed and uncompressed sizes.
    setU32(b, z.directoryOffset + 42, 0xfffffff0);
    setU32(b, z.directoryOffset + 20, 0x80000000);
    setU32(b, z.directoryOffset + 24, 0xfffffffe);
    const r = read(b);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.entries[0].localHeaderOffset).toBe(0xfffffff0);
      expect(r.entries[0].compressedSize).toBe(0x80000000);
      expect(r.entries[0].uncompressedSize).toBe(0xfffffffe);
    }
  });

  it("refuses a directory size that wraps past the end of a 32-bit value", () => {
    const z = sample();
    const b = z.bytes.slice();
    setU32(b, z.endOffset + 12, 0xfffffffe);
    expect(findZipEnd(b, b.length).ok).toBe(false);
    const c = z.bytes.slice();
    setU32(c, z.endOffset + 16, 0x80000000);
    setU32(c, z.endOffset + 12, 0x80000000);
    expect(findZipEnd(c, c.length).ok).toBe(false);
  });

  it("refuses an entry whose name or extra field runs past the directory", () => {
    const z = sample();
    const b = z.bytes.slice();
    setU16(b, z.directoryOffset + 28, 5000);
    expect(read(b)).toEqual({ ok: false, reason: "out-of-bounds" });
    const c = z.bytes.slice();
    setU16(c, z.directoryOffset + 30, 5000);
    expect(read(c)).toEqual({ ok: false, reason: "out-of-bounds" });
    const d = z.bytes.slice();
    setU16(d, z.directoryOffset + 32, 5000);
    expect(read(d)).toEqual({ ok: false, reason: "out-of-bounds" });
  });

  it("refuses a bad central header signature", () => {
    const z = sample();
    const b = z.bytes.slice();
    b[z.directoryOffset] = 0;
    expect(read(b)).toEqual({ ok: false, reason: "bad-entry" });
  });

  it("refuses when the count disagrees with the entries", () => {
    const z = sample();
    // Claims 3, holds 2.
    const more = z.bytes.slice();
    setU16(more, z.endOffset + 8, 3);
    setU16(more, z.endOffset + 10, 3);
    expect(read(more)).toEqual({ ok: false, reason: "count-mismatch" });
    // Claims 1, holds 2.
    const fewer = z.bytes.slice();
    setU16(fewer, z.endOffset + 8, 1);
    setU16(fewer, z.endOffset + 10, 1);
    expect(read(fewer)).toEqual({ ok: false, reason: "count-mismatch" });
    // Claims far more than the directory could hold.
    const huge = z.bytes.slice();
    setU16(huge, z.endOffset + 8, 9000);
    setU16(huge, z.endOffset + 10, 9000);
    expect(read(huge)).toEqual({ ok: false, reason: "count-mismatch" });
  });

  it("refuses leftover bytes in the directory buffer", () => {
    const z = sample();
    const dir = concat(
      z.bytes.subarray(z.directoryOffset, z.directoryOffset + z.directorySize),
      new Uint8Array(10),
    );
    expect(parseZipCentralDirectory(dir, 2).ok).toBe(false);
  });

  it("rejects bad parse arguments without throwing", () => {
    expect(parseZipCentralDirectory(null as unknown as Uint8Array, 0).ok).toBe(
      false,
    );
    expect(parseZipCentralDirectory(new Uint8Array(0), -1).ok).toBe(false);
    expect(parseZipCentralDirectory(new Uint8Array(0), 1.5).ok).toBe(false);
  });
});

describe("zip names", () => {
  it("decodes UTF-8 names", () => {
    const z = buildZip([{ name: "docs/café 中文 \u{1F600}.txt" }]);
    const r = read(z.bytes);
    expect(r.ok && r.entries[0].name).toBe("docs/café 中文 \u{1F600}.txt");
  });

  it("falls back to one character per byte for non-UTF-8 names", () => {
    const name = Uint8Array.from([0x61, 0xe9, 0x62]); // a, e-acute in latin1, b
    const z = buildZip([{ name, flags: 0 }]);
    const r = read(z.bytes);
    expect(r.ok && r.entries[0].name).toBe("aéb");
    expect(decodeZipName(Uint8Array.from([0xff, 0xfe]))).toBe("ÿþ");
  });

  it("falls back on truncated, overlong and surrogate sequences", () => {
    expect(decodeZipName(Uint8Array.from([0x61, 0xe2, 0x82]))).toBe("aâ\u0082");
    expect(decodeZipName(Uint8Array.from([0xc0, 0x80]))).toBe("À\u0080");
    expect(decodeZipName(Uint8Array.from([0xed, 0xa0, 0x80]))).toBe("í \u0080");
    expect(
      decodeZipName(Uint8Array.from([0xf5, 0x80, 0x80, 0x80])),
    ).toHaveLength(4);
    expect(decodeZipName(new Uint8Array(0))).toBe("");
  });

  it("keeps ASCII exact even when other bytes are not UTF-8", () => {
    const z = buildZip([{ name: utf8("word/vbaProject.bin") }]);
    const r = read(z.bytes);
    expect(r.ok && r.entries[0].name).toBe("word/vbaProject.bin");
  });
});

describe("zipLocalHeaderLength", () => {
  it("returns 30 plus name and extra lengths", () => {
    const z = buildZip([{ name: "abc.txt", data: utf8("hi") }]);
    expect(zipLocalHeaderLength(z.bytes.subarray(0, 30))).toBe(30 + 7);
    const b = z.bytes.slice();
    setU16(b, 28, 12);
    expect(zipLocalHeaderLength(b)).toBe(30 + 7 + 12);
  });

  it("returns null for short or wrong input", () => {
    expect(zipLocalHeaderLength(new Uint8Array(29))).toBeNull();
    expect(zipLocalHeaderLength(new Uint8Array(40))).toBeNull();
    expect(zipLocalHeaderLength(null as unknown as Uint8Array)).toBeNull();
  });
});
