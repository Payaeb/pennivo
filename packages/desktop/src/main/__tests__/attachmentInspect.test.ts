import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { inspectAttachmentForOpen } from "../attachmentInspect";

interface Entry {
  name: string;
  data: Buffer;
  deflate?: boolean;
  /** Written into the headers instead of the real sizes. */
  declaredSize?: number;
}

function zip(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const body = e.deflate ? deflateRawSync(e.data) : e.data;
    const method = e.deflate ? 8 : 0;
    const usize = e.declaredSize ?? e.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(usize, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(usize, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const CLEAN_TYPES =
  '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const MACRO_TYPES = CLEAN_TYPES.replace(
  "officedocument.wordprocessingml.document.main",
  "ms-word.document.macroEnabled.main",
);

function docx(extra: Entry[] = [], types = CLEAN_TYPES): Buffer {
  return zip([
    { name: "[Content_Types].xml", data: Buffer.from(types), deflate: true },
    { name: "word/document.xml", data: Buffer.from("<w:document/>") },
    ...extra,
  ]);
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pennivo-inspect-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function put(name: string, bytes: Buffer | string): string {
  const p = path.join(dir, name);
  writeFileSync(p, bytes);
  return p;
}

describe("inspectAttachmentForOpen", () => {
  it("opens a clean docx with a deflated [Content_Types].xml", async () => {
    expect(await inspectAttachmentForOpen(put("a.docx", docx()))).toEqual({
      kind: "open",
    });
  });

  it("opens a clean docx with a stored [Content_Types].xml", async () => {
    const b = zip([
      { name: "[Content_Types].xml", data: Buffer.from(CLEAN_TYPES) },
    ]);
    expect(await inspectAttachmentForOpen(put("a.docx", b))).toEqual({
      kind: "open",
    });
  });

  it("finds word/vbaProject.bin", async () => {
    const b = docx([{ name: "word/vbaProject.bin", data: Buffer.from("x") }]);
    expect(await inspectAttachmentForOpen(put("a.docx", b))).toEqual({
      kind: "macros",
    });
  });

  it("finds macroEnabled in the content types", async () => {
    const b = docx([], MACRO_TYPES);
    expect(await inspectAttachmentForOpen(put("a.docx", b))).toEqual({
      kind: "macros",
    });
  });

  it("checks odt files by entry names", async () => {
    const clean = zip([
      {
        name: "mimetype",
        data: Buffer.from("application/vnd.oasis.opendocument.text"),
      },
      { name: "content.xml", data: Buffer.from("<x/>") },
    ]);
    expect(await inspectAttachmentForOpen(put("a.odt", clean))).toEqual({
      kind: "open",
    });
    const macro = zip([
      { name: "mimetype", data: Buffer.from("x") },
      { name: "Basic/Standard/Module1.xml", data: Buffer.from("x") },
    ]);
    expect(await inspectAttachmentForOpen(put("b.odt", macro))).toEqual({
      kind: "macros",
    });
    const odd = zip([{ name: "content.xml", data: Buffer.from("x") }]);
    expect((await inspectAttachmentForOpen(put("c.odt", odd))).kind).toBe(
      "unchecked",
    );
  });

  it("is unchecked for a text file renamed .docx", async () => {
    const r = await inspectAttachmentForOpen(
      put("a.docx", "this is plain text, not a zip file at all, really"),
    );
    expect(r.kind).toBe("unchecked");
  });

  it("is unchecked for an empty file and a 1-byte file", async () => {
    expect((await inspectAttachmentForOpen(put("e.docx", ""))).kind).toBe(
      "unchecked",
    );
    expect((await inspectAttachmentForOpen(put("o.xlsx", "x"))).kind).toBe(
      "unchecked",
    );
  });

  it("is unchecked for a missing file and a folder", async () => {
    const missing = await inspectAttachmentForOpen(path.join(dir, "no.docx"));
    expect(missing.kind).toBe("unchecked");
    expect(missing).toMatchObject({
      reason: expect.stringContaining("ENOENT"),
    });
    const folder = path.join(dir, "d.docx");
    mkdirSync(folder);
    expect((await inspectAttachmentForOpen(folder)).kind).toBe("unchecked");
  });

  it("is unchecked for a docx without [Content_Types].xml", async () => {
    const b = zip([{ name: "word/document.xml", data: Buffer.from("x") }]);
    expect((await inspectAttachmentForOpen(put("a.docx", b))).kind).toBe(
      "unchecked",
    );
  });

  it("is unchecked when [Content_Types].xml inflates past the cap", async () => {
    // 200 MB of zeros packs to about 200 KB, under the packed cap.
    const bomb = Buffer.alloc(200 * 1024 * 1024);
    const b = zip([
      {
        name: "[Content_Types].xml",
        data: bomb,
        deflate: true,
        declaredSize: 100, // the header lies about the size
      },
    ]);
    const p = put("bomb.docx", b);
    const before = process.memoryUsage().rss;
    const r = await inspectAttachmentForOpen(p);
    expect(r.kind).toBe("unchecked");
    // Measured around the call only. Inflating 200 MB would add far more.
    expect(process.memoryUsage().rss - before).toBeLessThan(50 * 1024 * 1024);
  });

  it("is unchecked when the declared size is over the cap", async () => {
    const b = zip([
      {
        name: "[Content_Types].xml",
        data: Buffer.from(CLEAN_TYPES),
        declaredSize: 5 * 1024 * 1024,
      },
    ]);
    const r = await inspectAttachmentForOpen(put("big.docx", b));
    expect(r).toMatchObject({ kind: "unchecked" });
  });

  it("is unchecked for two [Content_Types].xml entries and a bad deflate stream", async () => {
    const two = zip([
      { name: "[Content_Types].xml", data: Buffer.from(CLEAN_TYPES) },
      { name: "[content_types].xml", data: Buffer.from(MACRO_TYPES) },
    ]);
    expect((await inspectAttachmentForOpen(put("two.docx", two))).kind).toBe(
      "unchecked",
    );
    const bad = zip([
      { name: "[Content_Types].xml", data: Buffer.from("not deflate data!!") },
    ]);
    // Flip the method to deflate: the data is not a deflate stream.
    const idx = bad.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    bad.writeUInt16LE(8, idx + 10);
    bad.writeUInt16LE(8, 8);
    expect((await inspectAttachmentForOpen(put("bad.docx", bad))).kind).toBe(
      "unchecked",
    );
  });

  it("is unchecked for a truncated docx", async () => {
    const full = docx();
    for (const n of [full.length - 1, full.length - 30, 40, 22]) {
      const r = await inspectAttachmentForOpen(
        put("cut.docx", full.subarray(0, n)),
      );
      expect(r.kind).toBe("unchecked");
    }
  });

  it("opens a pdf and refuses an exe, without reading the file", async () => {
    expect(
      await inspectAttachmentForOpen(path.join(dir, "missing.pdf")),
    ).toEqual({ kind: "open" });
    expect(await inspectAttachmentForOpen(put("a.pdf", "%PDF-1.4"))).toEqual({
      kind: "open",
    });
    expect(await inspectAttachmentForOpen(put("a.exe", "MZ"))).toEqual({
      kind: "refuse",
    });
    expect(await inspectAttachmentForOpen(put("a.docm", docx()))).toEqual({
      kind: "refuse",
    });
    expect(await inspectAttachmentForOpen("")).toEqual({ kind: "refuse" });
  });

  it("is unchecked when [Content_Types].xml is UTF-16 with a byte order mark", async () => {
    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(MACRO_TYPES, "utf16le"),
    ]);
    const b = zip([
      { name: "[Content_Types].xml", data: utf16, deflate: true },
    ]);
    expect(await inspectAttachmentForOpen(put("a.docx", b))).toEqual({
      kind: "unchecked",
      reason: "[Content_Types].xml is not UTF-8 text",
    });
  });

  it("is unchecked when [Content_Types].xml is not valid UTF-8", async () => {
    const bad = Buffer.concat([Buffer.from(CLEAN_TYPES), Buffer.from([0xc3])]);
    const b = zip([{ name: "[Content_Types].xml", data: bad }]);
    expect((await inspectAttachmentForOpen(put("a.docx", b))).kind).toBe(
      "unchecked",
    );
  });

  it("finds a macro marker split by an XML reference", async () => {
    const b = docx(
      [],
      CLEAN_TYPES.replace(
        "wordprocessingml.document.main",
        "ms-word.document.macro&#69;nabled.main",
      ),
    );
    expect(await inspectAttachmentForOpen(put("a.docx", b))).toEqual({
      kind: "macros",
    });
  });

  it("finds a vba part hidden under a different spelling", async () => {
    for (const name of [
      "WORD\\VBAPROJECT.BIN",
      "word/./vbaProject.bin",
      "word/vbaProject.bin ",
    ]) {
      const b = docx([{ name, data: Buffer.from("x") }]);
      expect(await inspectAttachmentForOpen(put("h.docx", b))).toEqual({
        kind: "macros",
      });
    }
  });

  it("is unchecked for two content-types entries that differ only in spelling", async () => {
    const b = docx([
      { name: "/[CONTENT_TYPES].XML", data: Buffer.from(MACRO_TYPES) },
    ]);
    expect((await inspectAttachmentForOpen(put("t.docx", b))).kind).toBe(
      "unchecked",
    );
  });

  it("is unchecked for an archive with no entries", async () => {
    const empty = Buffer.alloc(22);
    empty.writeUInt32LE(0x06054b50, 0);
    expect((await inspectAttachmentForOpen(put("e.docx", empty))).kind).toBe(
      "unchecked",
    );
    expect((await inspectAttachmentForOpen(put("e.odt", empty))).kind).toBe(
      "unchecked",
    );
  });

  it("is unchecked for a directory named like a docx", async () => {
    mkdirSync(path.join(dir, "d.docx"));
    expect(
      (await inspectAttachmentForOpen(path.join(dir, "d.docx"))).kind,
    ).toBe("unchecked");
  });

  it("never throws on odd input", async () => {
    const r = await inspectAttachmentForOpen(undefined as unknown as string);
    expect(r).toEqual({ kind: "refuse" });
  });
});
