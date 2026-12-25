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
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { copyAssetsForSaveAs, listNoteImageFiles } from "../attachments";

let root: string;
let note: string;
let newNote: string;
const FOLDER = "note-md-images";
const sidecar = () => path.join(root, "ws", FOLDER);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "pennivo-saveas-img-"));
  mkdirSync(path.join(root, "ws"));
  mkdirSync(path.join(root, "dest"));
  note = path.join(root, "ws", "note.md");
  newNote = path.join(root, "dest", "copy.md");
  writeFileSync(note, "# note\n");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function seedImages(files: Record<string, string>): void {
  mkdirSync(sidecar(), { recursive: true });
  for (const [n, c] of Object.entries(files)) {
    writeFileSync(path.join(sidecar(), n), c);
  }
}

describe("Save As image copy", () => {
  it("lists only regular image files, not files/, folders or other types", async () => {
    seedImages({ "a.png": "12345", "b.JPG": "123", "notes.txt": "zz" });
    mkdirSync(path.join(sidecar(), "files"));
    writeFileSync(path.join(sidecar(), "files", "x.png"), "nope");
    mkdirSync(path.join(sidecar(), "sub.png"));
    const r = await listNoteImageFiles(note);
    expect(r.names.sort()).toEqual(["a.png", "b.JPG"]);
    expect(r.totalBytes).toBe(8);
  });

  it("does not follow a link out of the folder", async () => {
    seedImages({ "a.png": "1" });
    const outside = path.join(root, "outside.png");
    writeFileSync(outside, "secret");
    try {
      symlinkSync(outside, path.join(sidecar(), "link.png"), "file");
    } catch {
      return; // no symlink permission on this machine
    }
    expect((await listNoteImageFiles(note)).names).toEqual(["a.png"]);
  });

  it("lists nothing when the folder itself is a link", async () => {
    const real = path.join(root, "real-folder");
    mkdirSync(real);
    writeFileSync(path.join(real, "a.png"), "1");
    try {
      symlinkSync(real, sidecar(), "junction");
    } catch {
      return;
    }
    expect(await listNoteImageFiles(note)).toEqual({
      names: [],
      totalBytes: 0,
    });
  });

  it("copies images and attached files, leaving the original untouched", async () => {
    seedImages({ "a.png": "PNG", "my pic.png": "PIC" });
    mkdirSync(path.join(sidecar(), "files"));
    writeFileSync(path.join(sidecar(), "files", "doc.pdf"), "PDF");
    const r = await copyAssetsForSaveAs(note, newNote, {
      images: ["a.png", "my pic.png"],
      attachments: ["doc.pdf"],
    });
    expect(r).toEqual({
      ok: true,
      renamed: {},
      images: { "a.png": "a.png", "my pic.png": "my pic.png" },
      copied: 3,
    });
    const dest = path.join(root, "dest", "copy-md-images");
    expect(readFileSync(path.join(dest, "a.png"), "utf-8")).toBe("PNG");
    expect(readFileSync(path.join(dest, "files", "doc.pdf"), "utf-8")).toBe(
      "PDF",
    );
    expect(readdirSync(sidecar()).sort()).toEqual([
      "a.png",
      "files",
      "my pic.png",
    ]);
  });

  it("images only: no empty files/ folder is made", async () => {
    seedImages({ "a.png": "PNG" });
    const r = await copyAssetsForSaveAs(note, newNote, {
      images: ["a.png"],
      attachments: [],
    });
    expect(r.ok).toBe(true);
    expect(readdirSync(path.join(root, "dest", "copy-md-images"))).toEqual([
      "a.png",
    ]);
  });

  it("renames an image on a clash and reports the new name", async () => {
    seedImages({ "a.png": "NEW" });
    const dest = path.join(root, "dest", "copy-md-images");
    mkdirSync(dest, { recursive: true });
    writeFileSync(path.join(dest, "a.png"), "KEEP");
    const r = await copyAssetsForSaveAs(note, newNote, {
      images: ["a.png"],
      attachments: [],
    });
    expect(r).toMatchObject({ ok: true, images: { "a.png": "a 2.png" } });
    expect(readFileSync(path.join(dest, "a.png"), "utf-8")).toBe("KEEP");
  });

  it("leaves no half copy when an attached file fails after the images", async () => {
    seedImages({ "a.png": "PNG" });
    const r = await copyAssetsForSaveAs(note, newNote, {
      images: ["a.png"],
      attachments: ["vanished.pdf"],
    });
    expect(r).toEqual({ ok: false });
    expect(existsSync(path.join(root, "dest", "copy-md-images"))).toBe(false);
  });

  it("refuses a name that is a path", async () => {
    seedImages({ "a.png": "PNG" });
    const r = await copyAssetsForSaveAs(note, newNote, {
      images: ["../ws/note.md"],
      attachments: [],
    });
    expect(r).toEqual({ ok: false });
  });
});
