import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

let userData = "";

vi.mock("electron", () => ({
  app: { getPath: () => userData },
  BrowserWindow: class {},
}));

import {
  permanentlyDelete,
  readTrashContent,
  restoreFromTrash,
  trashEntryDir,
  getTrashEntry,
} from "../trashStore";
import {
  readSnapshot,
  restoreSnapshot,
  setSnapshotEnvironment,
} from "../snapshotStore";
import { defaultRecoverySettings, snapshotPathSegments } from "@pennivo/core";

const GOOD_TRASH = "0123456789abcdef0123456789abcdef01234567-1700000000000";
const GOOD_SNAP = "2024-05-05T20-30-22-123Z";

const BAD_IDS = [
  "",
  "..",
  ".",
  "..\\..\\x",
  "../../x",
  "..\\..\\victim",
  "C:\\Windows",
  "/etc",
  "a/b",
  "a\\b",
  `${GOOD_TRASH}\0`,
  `${GOOD_TRASH}\\..\\..`,
  `${GOOD_TRASH}/..`,
  "x".repeat(300),
];

beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), "pennivo-ids-"));
});
afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

describe("trash ids", () => {
  it("trashEntryDir is a direct child of the trash root", () => {
    const dir = trashEntryDir(GOOD_TRASH);
    expect(path.dirname(dir)).toBe(path.resolve(userData, "trash"));
    expect(path.basename(dir)).toBe(GOOD_TRASH);
  });

  it("trashEntryDir throws for every bad id", () => {
    for (const bad of BAD_IDS) {
      expect(() => trashEntryDir(bad)).toThrow(/invalid trash id/);
    }
    expect(() => trashEntryDir(undefined as unknown as string)).toThrow();
  });

  it("permanentlyDelete with a traversal id deletes nothing outside the trash", async () => {
    const victim = path.join(userData, "victim");
    mkdirSync(victim);
    writeFileSync(path.join(victim, "keep.txt"), "keep");
    mkdirSync(path.join(userData, "trash"));
    for (const bad of [
      "..\\victim",
      "../victim",
      "..",
      path.join(userData, "victim"),
      `${GOOD_TRASH}\\..\\..\\victim`,
    ]) {
      await expect(permanentlyDelete(bad)).rejects.toThrow(/invalid trash id/);
    }
    expect(readFileSync(path.join(victim, "keep.txt"), "utf-8")).toBe("keep");
    expect(existsSync(path.join(userData, "trash"))).toBe(true);
  });

  it("permanentlyDelete still removes a real entry", async () => {
    const dir = path.join(userData, "trash", GOOD_TRASH);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "content.md"), "x");
    await permanentlyDelete(GOOD_TRASH);
    expect(existsSync(dir)).toBe(false);
  });

  it("read, meta lookup and restore refuse bad ids without touching disk", async () => {
    const victim = path.join(userData, "victim");
    mkdirSync(victim);
    writeFileSync(path.join(victim, "content.md"), "secret");
    for (const bad of ["..\\victim", "../victim", "..", ""]) {
      expect(await readTrashContent(bad)).toBeNull();
      expect(await getTrashEntry(bad)).toBeNull();
      await expect(restoreFromTrash(bad)).rejects.toThrow();
    }
    expect(existsSync(path.join(victim, "content.md"))).toBe(true);
  });
});

describe("snapshot ids", () => {
  const note = path.join(tmpdir(), "somewhere", "n.md");

  function seed(id: string, content: string): void {
    const seg = snapshotPathSegments(note);
    const dir = path.join(userData, "snapshots", seg.dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${id}.md`), content);
    writeFileSync(
      path.join(dir, `${id}.json`),
      JSON.stringify({ id, ts: 1, absolutePath: note }),
    );
  }

  it("reads a snapshot with a well-formed id", async () => {
    seed(GOOD_SNAP, "hello");
    const r = await readSnapshot(note, GOOD_SNAP);
    expect(r?.content).toBe("hello");
  });

  it("refuses bad ids and never reads a file outside the snapshot folder", async () => {
    seed(GOOD_SNAP, "hello");
    // A real file the traversal would reach: <snapshots>/<hash>/../outside.md
    const seg = snapshotPathSegments(note);
    writeFileSync(path.join(userData, "snapshots", "outside.md"), "outside");
    writeFileSync(
      path.join(userData, "snapshots", "outside.json"),
      JSON.stringify({ id: "outside" }),
    );
    for (const bad of [
      "..\\outside",
      "../outside",
      `..${path.sep}outside`,
      "",
      "..",
      `${GOOD_SNAP}\0`,
      `${GOOD_SNAP}\\..\\..\\outside`,
      path.join(userData, "snapshots", "outside"),
    ]) {
      expect(await readSnapshot(note, bad)).toBeNull();
    }
    expect(seg.dir).toHaveLength(40);
  });

  it("restore with a bad id writes nothing", async () => {
    setSnapshotEnvironment(defaultRecoverySettings(), "dev");
    const target = path.join(userData, "target.md");
    writeFileSync(path.join(userData, "snapshots-outside.md"), "o");
    const r = await restoreSnapshot(note, {
      snapshotId: "..\\..\\snapshots-outside",
      mode: "overwrite",
      targetPath: target,
    });
    expect(r).toBeNull();
    expect(existsSync(target)).toBe(false);
  });
});
