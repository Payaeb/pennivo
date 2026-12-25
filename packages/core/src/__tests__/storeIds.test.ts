import { describe, it, expect } from "vitest";
import { isValidSnapshotId, isValidTrashId } from "../storeIds";
import { trashEntryDirName } from "../trash/path";
import { snapshotFileBasename } from "../snapshots/path";

const BAD = [
  "",
  " ",
  "..",
  ".",
  "..\\..\\x",
  "../../x",
  "..\\x",
  "C:\\Windows",
  "C:/Windows",
  "/etc/passwd",
  "\\\\srv\\share\\x",
  "a/b",
  "a\\b",
  "a\0b",
  "a\nb",
  "x".repeat(300),
];

describe("isValidTrashId", () => {
  it("accepts what trashEntryDirName produces", () => {
    expect(
      isValidTrashId(trashEntryDirName("C:\\ws\\a.md", 1_700_000_000_000)),
    ).toBe(true);
    expect(isValidTrashId(trashEntryDirName("/home/me/a.md", 0))).toBe(true);
  });

  it("refuses traversal, absolute paths, separators, empty and NUL", () => {
    for (const bad of BAD) expect(isValidTrashId(bad)).toBe(false);
    const good = trashEntryDirName("/a.md", 5);
    expect(isValidTrashId(`${good}\0`)).toBe(false);
    expect(isValidTrashId(`${good}/..`)).toBe(false);
    expect(isValidTrashId(`..\\${good}`)).toBe(false);
    expect(isValidTrashId(`${good}\\x`)).toBe(false);
    expect(isValidTrashId(good.toUpperCase())).toBe(false);
    expect(isValidTrashId(good.replace("-", ""))).toBe(false);
  });

  it("refuses non-strings", () => {
    for (const bad of [undefined, null, 5, {}, [], true]) {
      expect(isValidTrashId(bad)).toBe(false);
    }
  });
});

describe("isValidSnapshotId", () => {
  it("accepts what the snapshot writer produces", () => {
    const id = snapshotFileBasename(1_714_941_022_123).replace(/\.md$/, "");
    expect(id).toBe("2024-05-05T20-30-22-123Z");
    expect(isValidSnapshotId(id)).toBe(true);
    expect(isValidSnapshotId("1970-01-01T00-00-00-000Z")).toBe(true);
  });

  it("refuses traversal, absolute paths, separators, empty and NUL", () => {
    for (const bad of BAD) expect(isValidSnapshotId(bad)).toBe(false);
    const good = "2024-05-05T20-30-22-123Z";
    expect(isValidSnapshotId(`${good}\0`)).toBe(false);
    expect(isValidSnapshotId(`${good}.md`)).toBe(false);
    expect(isValidSnapshotId(`${good}\\..\\x`)).toBe(false);
    expect(isValidSnapshotId(`..\\${good}`)).toBe(false);
    expect(isValidSnapshotId(`${good}/x`)).toBe(false);
  });

  it("refuses non-strings", () => {
    for (const bad of [undefined, null, 5, {}, []]) {
      expect(isValidSnapshotId(bad)).toBe(false);
    }
  });
});
