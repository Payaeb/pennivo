import { describe, it, expect } from "vitest";
import {
  resolveImagePaths,
  relativizeImagePaths,
  remapImageUrlsForMove,
} from "../imagePaths";

// A note named `uat (copy).md`: Milkdown writes its image links with `\(` `\)`.
const NOTE = "C:/Notes/A Scope tests/uat (copy).md";
const ESC = "./uat%20\\(copy\\)-md-images";

describe("image links with parentheses in the URL", () => {
  it("resolve: the whole URL becomes one pennivo-file URL", () => {
    expect(resolveImagePaths(`![Large grid](${ESC}/large.png)`, NOTE)).toBe(
      "![Large grid](pennivo-file:///C:/Notes/A%20Scope%20tests/uat%20\\(copy\\)-md-images/large.png)",
    );
  });

  it("resolve: a note folder with parentheses stays one destination", () => {
    expect(resolveImagePaths("![a](./x.png)", "C:/Notes/A (b)/n.md")).toBe(
      "![a](pennivo-file:///C:/Notes/A%20\\(b\\)/x.png)",
    );
  });

  it("resolve then relativize returns the link as Milkdown wrote it", () => {
    const md = `![Large grid](${ESC}/large.png)\n![p](${ESC}/photo%20\\(1\\).png)\n`;
    const shown = resolveImagePaths(md, NOTE);
    expect(relativizeImagePaths(shown, NOTE)).toBe(md);
  });

  it("relativize: the editor's escaped URL (as Milkdown serializes it)", () => {
    const md =
      "![a](pennivo-file:///C:/Notes/A%20Scope%20tests/uat%20\\(copy\\)-md-images/photo%20\\(1\\).png)";
    expect(relativizeImagePaths(md, NOTE)).toBe(
      `![a](${ESC}/photo%20\\(1\\).png)`,
    );
  });

  it("relativize: an image outside the note folder becomes a relative path, escaped", () => {
    const md = "![a](pennivo-file:///C:/Notes/Other/pic%20\\(2\\).png)";
    expect(relativizeImagePaths(md, NOTE)).toBe(
      "![a](../Other/pic%20\\(2\\).png)",
    );
  });

  it("relativize: relative links and web links are not touched", () => {
    const md = `![a](${ESC}/large.png) ![b](https://e.com/a_\\(1\\).png "t")`;
    expect(relativizeImagePaths(md, NOTE)).toBe(md);
  });

  it("move: the URL follows the note and keeps its escapes", () => {
    const shown = `![a](pennivo-file:///C:/Notes/A%20Scope%20tests/uat%20\\(copy\\)-md-images/large.png)`;
    expect(remapImageUrlsForMove(shown, NOTE, "C:/Notes/B/uat (copy).md")).toBe(
      "![a](pennivo-file:///C:/Notes/B/uat%20\\(copy\\)-md-images/large.png)",
    );
  });

  it("move: an image that does not travel is left exactly as written", () => {
    const shown =
      "![a](pennivo-file:///C:/Notes/A%20Scope%20tests/x%20\\(1\\).png)";
    expect(remapImageUrlsForMove(shown, NOTE, "C:/Notes/B/uat (copy).md")).toBe(
      shown,
    );
  });
});
