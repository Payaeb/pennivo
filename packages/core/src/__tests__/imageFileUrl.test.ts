import { describe, it, expect } from "vitest";
import {
  hasImageExtension,
  imagePathFromPennivoFileUrl,
  IMAGE_EXTENSIONS,
} from "../imageFileUrl";

describe("hasImageExtension", () => {
  it.each(["png", "jpg", "jpeg", "gif", "webp", "svg"])(
    "allows .%s (insert-image dialog set)",
    (ext) => {
      expect(hasImageExtension(`C:/n/a.${ext}`)).toBe(true);
      expect(IMAGE_EXTENSIONS.has(ext)).toBe(true);
    },
  );
  it("is case-insensitive", () => {
    expect(hasImageExtension("C:/n/A.PNG")).toBe(true);
    expect(hasImageExtension("C:/n/a.JpEg")).toBe(true);
  });
  it("uses only the final extension", () => {
    expect(hasImageExtension("C:/n/a.png.exe")).toBe(false);
    expect(hasImageExtension("C:/n/a.exe.png")).toBe(true);
  });
  it("refuses non-images", () => {
    for (const n of ["a.txt", "a.md", "a.exe", "a.html", "a.pdf", "a.lnk"]) {
      expect(hasImageExtension(`C:/n/${n}`)).toBe(false);
    }
  });
  it("refuses no extension and bare dotfiles", () => {
    expect(hasImageExtension("C:/n/png")).toBe(false);
    expect(hasImageExtension("C:/n/.png")).toBe(false);
    expect(hasImageExtension("C:/n/")).toBe(false);
    expect(hasImageExtension("")).toBe(false);
  });
  it("refuses trailing dot or space", () => {
    expect(hasImageExtension("C:/n/a.png.")).toBe(false);
    expect(hasImageExtension("C:/n/a.png ")).toBe(false);
    expect(hasImageExtension("C:/n/a.exe.")).toBe(false);
  });
  it("refuses alternate data streams", () => {
    expect(hasImageExtension("C:/n/a.exe:.png")).toBe(false);
    expect(hasImageExtension("C:/n/a.png:evil")).toBe(false);
  });
  it("looks only at the last path segment", () => {
    expect(hasImageExtension("C:/n.png/readme")).toBe(false);
    expect(hasImageExtension(["C:", "n", "a.png"].join("\\"))).toBe(true);
  });
});

describe("imagePathFromPennivoFileUrl", () => {
  const P = "pennivo-file:///";
  it("returns the decoded path for an image", () => {
    expect(imagePathFromPennivoFileUrl(`${P}C:/notes/a.png`)).toBe(
      "C:/notes/a.png",
    );
    expect(imagePathFromPennivoFileUrl(`${P}C:/my%20notes/pic%201.JPG`)).toBe(
      "C:/my notes/pic 1.JPG",
    );
  });
  it("accepts an upper-case scheme", () => {
    expect(imagePathFromPennivoFileUrl("PENNIVO-FILE:///C:/a.png")).toBe(
      "C:/a.png",
    );
  });
  it("refuses other schemes and non-images", () => {
    expect(imagePathFromPennivoFileUrl("file:///C:/a.png")).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.txt`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png.exe`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.exe.png`)).toBe(
      "C:/a.exe.png",
    );
    expect(imagePathFromPennivoFileUrl(`${P}C:/noext`)).toBeNull();
  });
  it("refuses a trailing dot or space, raw or encoded", () => {
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png.`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png%20`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png%2E`)).toBeNull();
  });
  it("drops a query string or fragment before the check", () => {
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png?x=1`)).toBe("C:/a.png");
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png#frag`)).toBe("C:/a.png");
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.exe?.png`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.exe#.png`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png?.exe`)).toBe("C:/a.png");
  });
  it("checks the decoded name", () => {
    expect(imagePathFromPennivoFileUrl(`${P}C:/a%2Eexe`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.exe%2Epng`)).toBe(
      "C:/a.exe.png",
    );
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png%2Eexe`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.exe%3A.png`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a.png%3F.exe`)).toBeNull();
  });
  it("refuses malformed encoding and control characters", () => {
    expect(imagePathFromPennivoFileUrl(`${P}C:/a%ZZ.png`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a%00.png`)).toBeNull();
    expect(imagePathFromPennivoFileUrl(`${P}C:/a%0A.png`)).toBeNull();
  });
});
