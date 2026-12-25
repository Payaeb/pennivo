import { describe, it, expect } from "vitest";
import {
  isAcceptableAbsolutePath,
  isInsidePath,
  isSameOrInsidePath,
  isSamePath,
  normalizePathForCompare,
} from "../pathContainment";

const WIN = { caseInsensitive: true } as const;
const POSIX = { caseInsensitive: false } as const;

describe("isAcceptableAbsolutePath", () => {
  it("accepts absolute Windows, UNC and POSIX paths", () => {
    expect(isAcceptableAbsolutePath("C:\\work\\a.md", "win32")).toBe(true);
    expect(isAcceptableAbsolutePath("c:/work/a.md", "win32")).toBe(true);
    expect(isAcceptableAbsolutePath("\\\\srv\\share\\a.md", "win32")).toBe(
      true,
    );
    expect(isAcceptableAbsolutePath("/home/me/a.md", "posix")).toBe(true);
  });

  it("refuses non-strings, empty, NUL and control characters", () => {
    for (const bad of [
      undefined,
      null,
      5,
      {},
      [],
      "",
      "C:\\a\0b",
      "C:\\a\nb",
    ]) {
      expect(isAcceptableAbsolutePath(bad, "win32")).toBe(false);
    }
    expect(isAcceptableAbsolutePath("/a\0b", "posix")).toBe(false);
    expect(isAcceptableAbsolutePath("x".repeat(40_000), "posix")).toBe(false);
  });

  it("refuses relative and drive-relative paths", () => {
    for (const bad of [
      "a.md",
      ".\\a.md",
      "..\\a.md",
      "C:a.md",
      "\\a.md",
      "/a.md",
    ]) {
      expect(isAcceptableAbsolutePath(bad, "win32")).toBe(false);
    }
    expect(isAcceptableAbsolutePath("a/b.md", "posix")).toBe(false);
    expect(isAcceptableAbsolutePath("//host/share/a", "posix")).toBe(false);
  });

  it("refuses Windows device paths and streams", () => {
    expect(isAcceptableAbsolutePath("\\\\?\\C:\\a.md", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("\\\\.\\C:\\a.md", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("C:\\a.md:stream", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("C:\\a.md::$DATA", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("\\\\srv\\share\\a:b", "win32")).toBe(
      false,
    );
  });

  it("refuses names Windows would silently rewrite", () => {
    expect(isAcceptableAbsolutePath("C:\\work\\a.md.", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("C:\\work.\\a.md", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("C:\\work \\a.md", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("C:\\work\\a?.md", "win32")).toBe(false);
    expect(isAcceptableAbsolutePath("C:\\work\\*.md", "win32")).toBe(false);
  });

  it("allows dot segments (they are resolved before any comparison)", () => {
    expect(isAcceptableAbsolutePath("C:\\work\\..\\x.md", "win32")).toBe(true);
  });
});

describe("normalizePathForCompare", () => {
  it("uses forward slashes, drops dot segments and trailing slashes", () => {
    expect(normalizePathForCompare("C:\\Work\\.\\a\\..\\b\\", WIN)).toBe(
      "c:/work/b",
    );
    expect(normalizePathForCompare("C:\\\\Work\\\\a.md", WIN)).toBe(
      "c:/work/a.md",
    );
  });

  it("keeps drive and POSIX roots", () => {
    expect(normalizePathForCompare("C:\\", WIN)).toBe("c:/");
    expect(normalizePathForCompare("C:", WIN)).toBe("c:/");
    expect(normalizePathForCompare("/", POSIX)).toBe("/");
  });

  it("cannot climb above the root", () => {
    expect(normalizePathForCompare("C:\\..\\..\\x", WIN)).toBe("c:/x");
    expect(normalizePathForCompare("/../../x", POSIX)).toBe("/x");
  });

  it("folds case only when asked", () => {
    expect(normalizePathForCompare("/Home/Me", POSIX)).toBe("/Home/Me");
    expect(normalizePathForCompare("/Home/Me", WIN)).toBe("/home/me");
  });

  it("handles UNC and the extended-length prefixes realpath can return", () => {
    expect(normalizePathForCompare("\\\\Srv\\Share\\a\\b", WIN)).toBe(
      "//srv/share/a/b",
    );
    expect(normalizePathForCompare("\\\\?\\C:\\Work\\a", WIN)).toBe(
      "c:/work/a",
    );
    expect(normalizePathForCompare("\\\\?\\UNC\\Srv\\Share\\a", WIN)).toBe(
      "//srv/share/a",
    );
  });
});

describe("containment", () => {
  it("inside, same and outside", () => {
    expect(isInsidePath("C:\\work", "C:\\work\\a\\b.md", WIN)).toBe(true);
    expect(isInsidePath("C:\\work", "C:\\work", WIN)).toBe(false);
    expect(isSameOrInsidePath("C:\\work", "C:\\work", WIN)).toBe(true);
    expect(isSamePath("C:\\work\\", "c:/WORK", WIN)).toBe(true);
    expect(isInsidePath("C:\\work", "C:\\other\\a.md", WIN)).toBe(false);
  });

  it("does not treat a prefix as containment (work vs work2)", () => {
    expect(isInsidePath("C:\\work", "C:\\work2\\a.md", WIN)).toBe(false);
    expect(isSameOrInsidePath("/srv/work", "/srv/work2", POSIX)).toBe(false);
  });

  it("does not let .. segments escape", () => {
    expect(isInsidePath("C:\\work", "C:\\work\\..\\x\\a.md", WIN)).toBe(false);
    expect(isInsidePath("C:\\work", "C:\\work\\a\\..\\b.md", WIN)).toBe(true);
    expect(isInsidePath("/srv/work", "/srv/work/../etc/passwd", POSIX)).toBe(
      false,
    );
  });

  it("folds case on Windows but not on POSIX", () => {
    expect(isInsidePath("C:\\Work", "c:\\WORK\\A.md", WIN)).toBe(true);
    expect(isInsidePath("/srv/Work", "/srv/work/a.md", POSIX)).toBe(false);
  });

  it("different drives are never inside each other", () => {
    expect(isInsidePath("C:\\work", "D:\\work\\a.md", WIN)).toBe(false);
  });

  it("a drive root contains everything on that drive", () => {
    expect(isInsidePath("C:\\", "C:\\a\\b.md", WIN)).toBe(true);
    expect(isInsidePath("/", "/a/b", POSIX)).toBe(true);
  });

  it("UNC shares", () => {
    expect(isInsidePath("\\\\srv\\share", "\\\\srv\\share\\a.md", WIN)).toBe(
      true,
    );
    expect(isInsidePath("\\\\srv\\share", "\\\\srv\\share2\\a.md", WIN)).toBe(
      false,
    );
    expect(isInsidePath("\\\\srv\\share\\x", "\\\\srv\\share\\y\\a", WIN)).toBe(
      false,
    );
  });
});
