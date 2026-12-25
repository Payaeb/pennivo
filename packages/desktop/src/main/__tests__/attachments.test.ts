import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
  symlinkSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  checkAttachmentSource,
  copyAttachmentIn,
  copyAttachmentsForSaveAs,
  imagesDirName,
  listNoteAttachmentFiles,
  isLocalAbsolutePath,
  resolveAttachmentTarget,
  summarizeFolder,
} from "../attachments";

let root: string;
let srcDir: string;
let note: string;
const FOLDER = "note-md-images";

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "pennivo-att-"));
  srcDir = path.join(root, "src");
  mkdirSync(srcDir);
  mkdirSync(path.join(root, "ws"));
  note = path.join(root, "ws", "note.md");
  writeFileSync(note, "# note\n");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function src(name: string, content: string | Buffer = "data"): string {
  const p = path.join(srcDir, name);
  writeFileSync(p, content);
  return p;
}
const filesDir = () => path.join(root, "ws", FOLDER, "files");

/** Make a link; returns false if the OS refuses (symlinks need privilege). */
function tryLink(target: string, link: string, type: "file" | "junction") {
  try {
    symlinkSync(target, link, type);
    return true;
  } catch {
    return false;
  }
}

describe("imagesDirName", () => {
  // Windows path rules (drive letters, UNC): the app ships on Windows only.
  it.runIf(process.platform === "win32")(
    "matches the sidecar convention",
    () => {
      expect(imagesDirName("C:\\x\\notes.md")).toBe("notes-md-images");
      expect(imagesDirName("/x/my.notes.md")).toBe("my-notes-md-images");
    },
  );
});

describe("isLocalAbsolutePath", () => {
  it.each([
    "\\\\server\\share\\n.md",
    "//server/share/n.md",
    "\\\\?\\UNC\\server\\share\\n.md",
    "\\\\?\\C:\\n.md",
    "\\\\.\\C:\\n.md",
    "C:\\a\\n.md:stream",
    "relative\\n.md",
    "C:n.md",
    "",
  ])("refuses %s on Windows", (p) => {
    expect(isLocalAbsolutePath(p, "win32")).toBe(false);
  });
  it("accepts a drive path on Windows and refuses non-strings", () => {
    expect(isLocalAbsolutePath("C:\\a\\n.md", "win32")).toBe(true);
    expect(isLocalAbsolutePath("c:/a/n.md", "win32")).toBe(true);
    expect(isLocalAbsolutePath(undefined, "win32")).toBe(false);
    expect(isLocalAbsolutePath("C:\\a\0b", "win32")).toBe(false);
  });
});

describe("copyAttachmentIn", () => {
  it("copies into <folder>/files and returns display info only", async () => {
    const r = await copyAttachmentIn(note, src("report.PDF", "pdfbytes"));
    expect(r).toEqual({
      ok: true,
      attachment: {
        displayName: "report.pdf",
        href: `./${FOLDER}/files/report.pdf`,
        size: 8,
        kind: "PDF",
        renamed: false,
        requestedName: "report.pdf",
      },
    });
    expect(readFileSync(path.join(filesDir(), "report.pdf"), "utf-8")).toBe(
      "pdfbytes",
    );
    expect(JSON.stringify(r)).not.toContain(srcDir);
  });

  it("encodes spaces in the href", async () => {
    const r = await copyAttachmentIn(note, src("Q1 report.pdf"));
    expect(r).toMatchObject({
      ok: true,
      attachment: { href: `./${FOLDER}/files/Q1%20report.pdf` },
    });
  });

  it("stores png/jpg chosen through Attach in files/ as attachments", async () => {
    const r = await copyAttachmentIn(note, src("pic.png"));
    expect(r.ok).toBe(true);
    expect(existsSync(path.join(filesDir(), "pic.png"))).toBe(true);
    expect(readdirSync(path.join(root, "ws", FOLDER))).toEqual(["files"]);
  });

  it.each([
    "tool.exe",
    "run.bat",
    "run.cmd",
    "s.ps1",
    "s.vbs",
    "s.js",
    "s.lnk",
    "s.scr",
    "s.msi",
    "s.hta",
    "s.jar",
    "s.url",
    "s.reg",
    "m.docm",
    "m.xlsm",
    "a.zip",
    "a.html",
    "a.svg",
    "noext",
    "a.pdf.exe",
    "a.dll",
  ])("refuses %s and writes nothing", async (name) => {
    const r = await copyAttachmentIn(note, src(name));
    expect(r).toMatchObject({ ok: false, reason: "type-not-allowed" });
    expect(existsSync(path.join(root, "ws", FOLDER))).toBe(false);
  });

  it("names the refused file and its size for the toast, never a path", async () => {
    const r = await copyAttachmentIn(note, src("setup.exe", Buffer.alloc(7)));
    expect(r).toEqual({
      ok: false,
      reason: "type-not-allowed",
      name: "setup.exe",
      size: 7,
    });
  });

  it("reports what the note already holds when the total would pass the limit", async () => {
    const limits = { maxNoteBytes: 15 };
    await copyAttachmentIn(note, src("a.pdf", Buffer.alloc(10)), limits);
    const r = await copyAttachmentIn(
      note,
      src("b.pdf", Buffer.alloc(10)),
      limits,
    );
    expect(r).toEqual({
      ok: false,
      reason: "note-total-exceeded",
      name: "b.pdf",
      size: 10,
      noteBytes: 10,
    });
  });

  it("refuses a name that sanitizes to nothing", async () => {
    const r = await copyAttachmentIn(note, src(".pdf"));
    expect(r).toEqual({ ok: false, reason: "invalid-name" });
    expect(existsSync(path.join(root, "ws", FOLDER))).toBe(false);
  });

  it("allows a.exe.pdf (judged by the final extension)", async () => {
    const r = await copyAttachmentIn(note, src("a.exe.pdf"));
    expect(r).toMatchObject({
      ok: true,
      attachment: { displayName: "a.exe.pdf" },
    });
  });

  it("refuses a file over the per-file cap and writes nothing", async () => {
    const r = await copyAttachmentIn(note, src("big.pdf", Buffer.alloc(20)), {
      maxFileBytes: 10,
    });
    expect(r).toMatchObject({ ok: false, reason: "file-too-large" });
    expect(existsSync(path.join(root, "ws", FOLDER))).toBe(false);
  });

  it("refuses a file just over the real 100 MB cap", async () => {
    const big = src("big.pdf", "x");
    truncateSync(big, 100 * 1024 * 1024 + 1);
    const r = await copyAttachmentIn(note, big);
    expect(r).toMatchObject({ ok: false, reason: "file-too-large" });
    expect(existsSync(path.join(root, "ws", FOLDER))).toBe(false);
  });

  it("enforces the per-note total across everything already in files/", async () => {
    const limits = { maxNoteBytes: 25 };
    expect(
      (await copyAttachmentIn(note, src("a.pdf", Buffer.alloc(10)), limits)).ok,
    ).toBe(true);
    expect(
      (await copyAttachmentIn(note, src("b.pdf", Buffer.alloc(10)), limits)).ok,
    ).toBe(true);
    const r = await copyAttachmentIn(
      note,
      src("c.pdf", Buffer.alloc(10)),
      limits,
    );
    expect(r).toMatchObject({ ok: false, reason: "note-total-exceeded" });
    expect(readdirSync(filesDir()).sort()).toEqual(["a.pdf", "b.pdf"]);
  });

  it("counts nested files toward the per-note total", async () => {
    mkdirSync(path.join(filesDir(), "sub"), { recursive: true });
    writeFileSync(path.join(filesDir(), "sub", "x.bin"), Buffer.alloc(20));
    const r = await copyAttachmentIn(note, src("a.pdf", Buffer.alloc(10)), {
      maxNoteBytes: 25,
    });
    expect(r).toMatchObject({ ok: false, reason: "note-total-exceeded" });
  });

  it("adds ' 2', ' 3' for a taken name and reports the rename", async () => {
    const a = await copyAttachmentIn(note, src("a.pdf", "one"));
    const b = await copyAttachmentIn(note, src("a.pdf", "two"));
    const c = await copyAttachmentIn(note, src("a.pdf", "three"));
    expect(a).toMatchObject({
      ok: true,
      attachment: { displayName: "a.pdf", renamed: false },
    });
    expect(b).toMatchObject({
      ok: true,
      attachment: {
        displayName: "a 2.pdf",
        renamed: true,
        requestedName: "a.pdf",
        href: `./${FOLDER}/files/a%202.pdf`,
      },
    });
    expect(c).toMatchObject({
      ok: true,
      attachment: { displayName: "a 3.pdf" },
    });
    expect(readFileSync(path.join(filesDir(), "a.pdf"), "utf-8")).toBe("one");
    expect(readFileSync(path.join(filesDir(), "a 2.pdf"), "utf-8")).toBe("two");
  });

  it("compares names case-insensitively and never overwrites", async () => {
    mkdirSync(filesDir(), { recursive: true });
    writeFileSync(path.join(filesDir(), "Report.pdf"), "existing");
    const r = await copyAttachmentIn(note, src("report.pdf", "new"));
    expect(r).toMatchObject({
      ok: true,
      attachment: { displayName: "report 2.pdf" },
    });
    expect(readFileSync(path.join(filesDir(), "Report.pdf"), "utf-8")).toBe(
      "existing",
    );
  });

  it("refuses a missing, directory or UNC source", async () => {
    expect(await copyAttachmentIn(note, path.join(srcDir, "nope.pdf"))).toEqual(
      {
        ok: false,
        reason: "source-missing",
      },
    );
    mkdirSync(path.join(srcDir, "dir.pdf"));
    expect(await copyAttachmentIn(note, path.join(srcDir, "dir.pdf"))).toEqual({
      ok: false,
      reason: "source-not-file",
    });
    if (process.platform === "win32") {
      for (const p of [
        "\\\\server\\share\\a.pdf",
        "\\\\?\\UNC\\server\\share\\a.pdf",
        "//server/share/a.pdf",
      ]) {
        expect(await copyAttachmentIn(note, p)).toEqual({
          ok: false,
          reason: "not-local",
        });
      }
    }
    expect(await copyAttachmentIn(note, "relative/a.pdf")).toEqual({
      ok: false,
      reason: "not-local",
    });
  });

  it("refuses a symlink source", async () => {
    const real = src("real.pdf");
    if (!tryLink(real, path.join(srcDir, "link.pdf"), "file")) return;
    expect(await copyAttachmentIn(note, path.join(srcDir, "link.pdf"))).toEqual(
      {
        ok: false,
        reason: "source-not-file",
      },
    );
  });

  it("refuses a bad note path", async () => {
    expect(await copyAttachmentIn("relative/note.md", src("a.pdf"))).toEqual({
      ok: false,
      reason: "invalid-note-path",
    });
    expect(
      await copyAttachmentIn(
        path.join(root, "missing-dir", "n.md"),
        src("b.pdf"),
      ),
    ).toEqual({ ok: false, reason: "invalid-note-path" });
    expect(await copyAttachmentIn(undefined, src("c.pdf"))).toEqual({
      ok: false,
      reason: "invalid-note-path",
    });
  });

  it("refuses when files/ is a junction to somewhere else", async () => {
    const elsewhere = path.join(root, "elsewhere");
    mkdirSync(elsewhere);
    mkdirSync(path.join(root, "ws", FOLDER));
    if (!tryLink(elsewhere, filesDir(), "junction")) return;
    const r = await copyAttachmentIn(note, src("a.pdf"));
    expect(r).toEqual({ ok: false, reason: "unsafe-destination" });
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("refuses when the sidecar folder is a junction to somewhere else", async () => {
    const elsewhere = path.join(root, "elsewhere");
    mkdirSync(elsewhere);
    if (!tryLink(elsewhere, path.join(root, "ws", FOLDER), "junction")) return;
    const r = await copyAttachmentIn(note, src("a.pdf"));
    expect(r).toEqual({ ok: false, reason: "unsafe-destination" });
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("keeps the Zone.Identifier stream when the source has one (Windows)", async () => {
    if (process.platform !== "win32") return;
    const s = src("downloaded.pdf", "pdf");
    const zone = "[ZoneTransfer]\r\nZoneId=3\r\n";
    try {
      writeFileSync(`${s}:Zone.Identifier`, zone);
    } catch {
      return; // not NTFS
    }
    const r = await copyAttachmentIn(note, s);
    expect(r.ok).toBe(true);
    const copied = readFileSync(
      `${path.join(filesDir(), "downloaded.pdf")}:Zone.Identifier`,
      "utf-8",
    );
    expect(copied).toBe(zone);
  });
});

describe("resolveAttachmentTarget", () => {
  async function attach(name = "a.pdf") {
    const r = await copyAttachmentIn(note, src(name));
    if (!r.ok) throw new Error(r.reason);
    return r.attachment.href;
  }

  it("resolves a valid link", async () => {
    const href = await attach();
    const r = await resolveAttachmentTarget(note, href);
    expect(r).toMatchObject({ ok: true, leaf: "a.pdf", size: 4 });
    if (r.ok) expect(r.absolutePath).toBe(path.join(filesDir(), "a.pdf"));
  });

  it("resolves a type that cannot be attached (reveal only), judged elsewhere", async () => {
    mkdirSync(filesDir(), { recursive: true });
    writeFileSync(path.join(filesDir(), "a.exe"), "x");
    const r = await resolveAttachmentTarget(note, `./${FOLDER}/files/a.exe`);
    expect(r.ok).toBe(true);
  });

  it("accepts a different case of the folder name", async () => {
    await attach();
    const r = await resolveAttachmentTarget(
      note,
      "./NOTE-MD-IMAGES/Files/a.pdf",
    );
    expect(r.ok).toBe(true);
  });

  it("hands back the name the file has on disk when the link spells it in another case", async () => {
    if (process.platform !== "win32" && process.platform !== "darwin") return;
    await attach("Report.pdf");
    const r = await resolveAttachmentTarget(
      note,
      `./${FOLDER}/files/REPORT.pdf`,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(path.basename(r.absolutePath)).toBe("Report.pdf");
      expect(r.absolutePath).toBe(path.join(filesDir(), "Report.pdf"));
    }
  });

  it("reports a missing file and a missing folder", async () => {
    expect(
      await resolveAttachmentTarget(note, `./${FOLDER}/files/a.pdf`),
    ).toMatchObject({
      ok: false,
      reason: "missing",
    });
    await attach();
    expect(
      await resolveAttachmentTarget(note, `./${FOLDER}/files/b.pdf`),
    ).toMatchObject({
      ok: false,
      reason: "missing",
    });
  });

  it.each([
    "..\\evil.exe",
    "./../x.pdf",
    `./${FOLDER}/files/../../x.pdf`,
    "C:\\Windows\\System32\\calc.exe",
    "/etc/passwd",
    "\\\\server\\share\\a.pdf",
    "//server/share/a.pdf",
    "\\\\?\\UNC\\server\\share\\a.pdf",
    "file:///C:/x.exe",
    "javascript:alert(1)",
    "ms-msdt:x",
    "search-ms:x",
    "data:text/html,x",
    `./${FOLDER}/files/%2e%2e/a.pdf`,
    `./${FOLDER}/files/%252e%252e`,
    `./${FOLDER}/files/a%00.pdf`,
    "./other-md-images/files/a.pdf",
    `./${FOLDER}/files/a.txt:evil.exe`,
    `./${FOLDER}/files/a.txt::$DATA`,
    `./${FOLDER}/files/CON`,
    `./${FOLDER}/files/a.exe.`,
  ])("rejects %s", async (href) => {
    await attach();
    const r = await resolveAttachmentTarget(note, href);
    expect(r.ok).toBe(false);
  });

  it.runIf(process.platform === "win32")(
    "rejects a UNC or relative note path",
    async () => {
      for (const n of [
        "\\\\server\\share\\note.md",
        "\\\\?\\UNC\\s\\h\\note.md",
        "note.md",
        "//s/h/note.md",
      ]) {
        if (process.platform !== "win32" && n.startsWith("\\")) continue;
        expect(
          await resolveAttachmentTarget(n, `./${FOLDER}/files/a.pdf`),
        ).toMatchObject({
          ok: false,
          reason: "not-local",
        });
      }
    },
  );

  it("rejects a directory in place of the file", async () => {
    mkdirSync(path.join(filesDir(), "d.pdf"), { recursive: true });
    const r = await resolveAttachmentTarget(note, `./${FOLDER}/files/d.pdf`);
    expect(r).toMatchObject({ ok: false, reason: "outside" });
  });

  it("rejects a symlink leaf pointing outside", async () => {
    const secret = src("secret.pdf", "secret");
    mkdirSync(filesDir(), { recursive: true });
    if (!tryLink(secret, path.join(filesDir(), "link.pdf"), "file")) return;
    const r = await resolveAttachmentTarget(note, `./${FOLDER}/files/link.pdf`);
    expect(r).toMatchObject({ ok: false, reason: "outside" });
  });

  it("rejects when files/ is a junction elsewhere", async () => {
    const elsewhere = path.join(root, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, "a.pdf"), "x");
    mkdirSync(path.join(root, "ws", FOLDER));
    if (!tryLink(elsewhere, filesDir(), "junction")) return;
    const r = await resolveAttachmentTarget(note, `./${FOLDER}/files/a.pdf`);
    expect(r).toMatchObject({ ok: false, reason: "outside" });
  });

  it("rejects when the sidecar folder is a junction elsewhere", async () => {
    const elsewhere = path.join(root, "elsewhere");
    mkdirSync(path.join(elsewhere, "files"), { recursive: true });
    writeFileSync(path.join(elsewhere, "files", "a.pdf"), "x");
    if (!tryLink(elsewhere, path.join(root, "ws", FOLDER), "junction")) return;
    const r = await resolveAttachmentTarget(note, `./${FOLDER}/files/a.pdf`);
    expect(r).toMatchObject({ ok: false, reason: "outside" });
  });

  it("rejects when the sidecar is a junction to another note's folder", async () => {
    const other = path.join(root, "ws", "other-md-images");
    mkdirSync(path.join(other, "files"), { recursive: true });
    writeFileSync(path.join(other, "files", "a.pdf"), "x");
    if (!tryLink(other, path.join(root, "ws", FOLDER), "junction")) return;
    const r = await resolveAttachmentTarget(note, `./${FOLDER}/files/a.pdf`);
    expect(r).toMatchObject({ ok: false, reason: "outside" });
  });
});

describe("summarizeFolder", () => {
  it("counts files recursively and sums bytes", async () => {
    mkdirSync(path.join(root, "f", "files", "deep"), { recursive: true });
    writeFileSync(path.join(root, "f", "image-1.png"), Buffer.alloc(5));
    writeFileSync(path.join(root, "f", "files", "a.pdf"), Buffer.alloc(10));
    writeFileSync(
      path.join(root, "f", "files", "deep", "b.pdf"),
      Buffer.alloc(20),
    );
    expect(await summarizeFolder(path.join(root, "f"))).toEqual({
      fileCount: 3,
      totalBytes: 35,
    });
  });
  it("returns zeros for a missing folder", async () => {
    expect(await summarizeFolder(path.join(root, "nope"))).toEqual({
      fileCount: 0,
      totalBytes: 0,
    });
  });
});

describe("checkAttachmentSource", () => {
  it("passes a good file and writes nothing", async () => {
    const r = await checkAttachmentSource(note, src("a.pdf", "12345"));
    expect(r.ok).toBe(true);
    expect(existsSync(path.join(root, "ws", FOLDER))).toBe(false);
  });
  it("refuses type, size and missing files before anything is asked", async () => {
    expect(await checkAttachmentSource(note, src("run.exe"))).toMatchObject({
      ok: false,
      result: { reason: "type-not-allowed" },
    });
    expect(
      await checkAttachmentSource(note, src("big.pdf", "123456"), {
        maxFileBytes: 3,
      }),
    ).toMatchObject({ ok: false, result: { reason: "file-too-large" } });
    expect(
      await checkAttachmentSource(note, path.join(srcDir, "gone.pdf")),
    ).toMatchObject({ ok: false, result: { reason: "source-missing" } });
    expect(await checkAttachmentSource(note, 42)).toMatchObject({
      ok: false,
      result: { reason: "not-local" },
    });
  });
  it("refuses a file that would push the note over its total", async () => {
    mkdirSync(path.join(root, "ws", FOLDER, "files"), { recursive: true });
    writeFileSync(path.join(root, "ws", FOLDER, "files", "x.pdf"), "123");
    expect(
      await checkAttachmentSource(note, src("a.pdf", "1234"), {
        maxNoteBytes: 5,
      }),
    ).toMatchObject({ ok: false, result: { reason: "note-total-exceeded" } });
  });
});

describe("Save As attachment copy", () => {
  function seed(files: Record<string, string>): void {
    const dir = path.join(root, "ws", FOLDER, "files");
    mkdirSync(dir, { recursive: true });
    for (const [n, c] of Object.entries(files)) {
      writeFileSync(path.join(dir, n), c);
    }
  }
  let newNote: string;
  beforeEach(() => {
    mkdirSync(path.join(root, "dest"));
    newNote = path.join(root, "dest", "copy.md");
  });

  it("lists the regular files of files/ with their total size", async () => {
    seed({ "a.pdf": "12345", "b.txt": "123" });
    mkdirSync(path.join(root, "ws", FOLDER, "files", "sub"));
    const r = await listNoteAttachmentFiles(note);
    expect(r.names.sort()).toEqual(["a.pdf", "b.txt"]);
    expect(r.totalBytes).toBe(8);
  });
  it("lists nothing when the note has no attachments folder", async () => {
    expect(await listNoteAttachmentFiles(note)).toEqual({
      names: [],
      totalBytes: 0,
    });
  });
  it("copies the files next to the new note and leaves the original", async () => {
    seed({ "a.pdf": "AAA", "b.txt": "BBB" });
    const r = await copyAttachmentsForSaveAs(note, newNote, ["a.pdf", "b.txt"]);
    expect(r).toEqual({ ok: true, renamed: {}, images: {}, copied: 2 });
    const dest = path.join(root, "dest", "copy-md-images", "files");
    expect(readFileSync(path.join(dest, "a.pdf"), "utf-8")).toBe("AAA");
    expect(readFileSync(path.join(dest, "b.txt"), "utf-8")).toBe("BBB");
    const orig = path.join(root, "ws", FOLDER, "files");
    expect(readdirSync(orig).sort()).toEqual(["a.pdf", "b.txt"]);
  });
  it("renames on a name clash in the new folder and reports it", async () => {
    seed({ "a.pdf": "NEW" });
    const dest = path.join(root, "dest", "copy-md-images", "files");
    mkdirSync(dest, { recursive: true });
    writeFileSync(path.join(dest, "a.pdf"), "KEEP");
    const r = await copyAttachmentsForSaveAs(note, newNote, ["a.pdf"]);
    expect(r).toEqual({
      ok: true,
      renamed: { "a.pdf": "a 2.pdf" },
      images: {},
      copied: 1,
    });
    expect(readFileSync(path.join(dest, "a.pdf"), "utf-8")).toBe("KEEP");
    expect(readFileSync(path.join(dest, "a 2.pdf"), "utf-8")).toBe("NEW");
  });
  it("leaves no half copy when a later file fails", async () => {
    seed({ "a.pdf": "AAA" });
    const r = await copyAttachmentsForSaveAs(note, newNote, [
      "a.pdf",
      "vanished.pdf",
    ]);
    expect(r).toEqual({ ok: false });
    expect(existsSync(path.join(root, "dest", "copy-md-images"))).toBe(false);
  });
  it("fails cleanly when the destination folder is blocked by a file", async () => {
    seed({ "a.pdf": "AAA" });
    writeFileSync(path.join(root, "dest", "copy-md-images"), "in the way");
    const r = await copyAttachmentsForSaveAs(note, newNote, ["a.pdf"]);
    expect(r).toEqual({ ok: false });
    expect(
      readFileSync(path.join(root, "dest", "copy-md-images"), "utf-8"),
    ).toBe("in the way");
  });
});
