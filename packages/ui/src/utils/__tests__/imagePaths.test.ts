import { describe, it, expect } from "vitest";
import {
  resolveImagePaths,
  relativizeImagePaths,
  localImageUrlsToFileUrls,
  remapImageUrlsForMove,
} from "../imagePaths";

// --- resolveImagePaths ---

describe("resolveImagePaths", () => {
  it("relative path becomes pennivo-file:/// URL", () => {
    const md = "![photo](./images/photo.png)";
    const result = resolveImagePaths(md, "C:/docs/note.md");
    expect(result).toBe("![photo](pennivo-file:///C:/docs/images/photo.png)");
  });

  it("already-absolute https URL left unchanged", () => {
    const md = "![img](https://example.com/img.png)";
    expect(resolveImagePaths(md, "C:/docs/note.md")).toBe(md);
  });

  it("already-resolved pennivo-file:/// left unchanged", () => {
    const md = "![img](pennivo-file:///C:/docs/img.png)";
    expect(resolveImagePaths(md, "C:/docs/note.md")).toBe(md);
  });

  it("data: URLs left unchanged", () => {
    const md = "![img](data:image/png;base64,abc123)";
    expect(resolveImagePaths(md, "C:/docs/note.md")).toBe(md);
  });

  it("literal spaces in relative paths are accepted and %20-encoded in the resolved URL", () => {
    // Files saved by older versions of Pennivo (or hand-edited) may have
    // literal spaces in the URL. CommonMark forbids them, but Pennivo has
    // to read them back without dropping the image — encode the spaces so
    // Milkdown can render the image.
    const md = "![photo](./my images/photo.png)";
    const result = resolveImagePaths(md, "C:/docs/note.md");
    expect(result).toBe(
      "![photo](pennivo-file:///C:/docs/my%20images/photo.png)",
    );
  });

  it("works for the production folder pattern with multiple spaces", () => {
    const md =
      "![](./how I feel about what pro war people say-md-images/paste.png)";
    const result = resolveImagePaths(md, "C:/notes/note.md");
    expect(result).toContain(
      "pennivo-file:///C:/notes/how%20I%20feel%20about%20what%20pro%20war%20people%20say-md-images/paste.png",
    );
  });

  it("percent-encoded spaces in paths are resolved correctly", () => {
    const md = "![photo](./my%20images/photo.png)";
    const result = resolveImagePaths(md, "C:/docs/note.md");
    expect(result).toBe(
      "![photo](pennivo-file:///C:/docs/my%20images/photo.png)",
    );
  });

  it("multiple images in one markdown string all resolved", () => {
    const md = "![a](./a.png) text ![b](./b.png)";
    const result = resolveImagePaths(md, "C:/docs/note.md");
    expect(result).toContain("pennivo-file:///C:/docs/a.png");
    expect(result).toContain("pennivo-file:///C:/docs/b.png");
  });

  it("non-image markdown content unchanged", () => {
    const md = "# Hello\n\nSome text [link](url)";
    expect(resolveImagePaths(md, "C:/docs/note.md")).toBe(md);
  });

  it("image with title handled correctly", () => {
    const md = '![alt](./img.png "My Title")';
    const result = resolveImagePaths(md, "C:/docs/note.md");
    expect(result).toContain("pennivo-file:///C:/docs/img.png");
    expect(result).toContain('"My Title"');
  });

  it("http:// URLs left unchanged", () => {
    const md = "![img](http://example.com/img.png)";
    expect(resolveImagePaths(md, "C:/docs/note.md")).toBe(md);
  });

  it("resolves path without ./ prefix", () => {
    const md = "![photo](images/photo.png)";
    const result = resolveImagePaths(md, "C:/docs/note.md");
    expect(result).toBe("![photo](pennivo-file:///C:/docs/images/photo.png)");
  });
});

// --- relativizeImagePaths ---

describe("relativizeImagePaths", () => {
  it("absolute pennivo-file:/// becomes relative path", () => {
    const md = "![photo](pennivo-file:///C:/docs/images/photo.png)";
    const result = relativizeImagePaths(md, "C:/docs/note.md");
    expect(result).toBe("![photo](./images/photo.png)");
  });

  it("a URL on another drive becomes a file:/// URL, never pennivo-file", () => {
    const md = "![photo](pennivo-file:///D:/other/photo.png)";
    const result = relativizeImagePaths(md, "C:/docs/note.md");
    expect(result).toBe("![photo](file:///D:/other/photo.png)");
  });

  it("a URL elsewhere on the same drive becomes a relative path", () => {
    expect(
      relativizeImagePaths(
        "![p](pennivo-file:///C:/other/img/p.png)",
        "C:/docs/note.md",
      ),
    ).toBe("![p](../other/img/p.png)");
    expect(
      relativizeImagePaths(
        "![p](pennivo-file:///C:/docs/sub/deep/p.png)",
        "C:/docs/sub/note.md",
      ),
    ).toBe("![p](./deep/p.png)");
    expect(
      relativizeImagePaths(
        "![p](pennivo-file:///C:/a/old-md-images/x.png)",
        "C:/b/c/note.md",
      ),
    ).toBe("![p](../../a/old-md-images/x.png)");
  });

  it("Save As leftover: the old folder's URL written from the new folder", () => {
    // The in-memory URL still points at folder A after the note moved to B.
    const md = "![pic](pennivo-file:///C:/A/scen-md-images/x.png)";
    expect(relativizeImagePaths(md, "C:/B/scen.md")).toBe(
      "![pic](../A/scen-md-images/x.png)",
    );
  });

  it("keeps %20 and encodes literal spaces in the relative path", () => {
    expect(
      relativizeImagePaths(
        "![p](pennivo-file:///C:/my%20pics/a%20b.png)",
        "C:/my docs/note.md",
      ),
    ).toBe("![p](../my%20pics/a%20b.png)");
  });

  it("matches the drive letter and folders without regard to case", () => {
    expect(
      relativizeImagePaths(
        "![p](pennivo-file:///c:/docs/Img/p.png)",
        "C:/Docs/note.md",
      ),
    ).toBe("![p](./Img/p.png)");
  });

  it("resolves .. inside the URL before comparing", () => {
    expect(
      relativizeImagePaths(
        "![p](pennivo-file:///C:/A/../B/p.png)",
        "C:/B/note.md",
      ),
    ).toBe("![p](./p.png)");
  });

  it("works for posix-style paths", () => {
    expect(
      relativizeImagePaths(
        "![p](pennivo-file:////home/u/other/p.png)",
        "/home/u/notes/n.md",
      ),
    ).toBe("![p](../other/p.png)");
  });

  it("keeps a title and handles several images", () => {
    expect(
      relativizeImagePaths(
        '![a](pennivo-file:///C:/x/a.png "T") ![b](pennivo-file:///C:/docs/b.png)',
        "C:/docs/note.md",
      ),
    ).toBe('![a](../x/a.png "T") ![b](./b.png)');
  });

  it("never leaves pennivo-file:// in the output", () => {
    const cases = [
      "pennivo-file:///C:/docs/a.png",
      "pennivo-file:///c:/DOCS/a.png",
      "pennivo-file:///D:/z/a.png",
      "pennivo-file:///C:/elsewhere/a b.png",
      "pennivo-file:///C:/docs/../up/a.png",
      "pennivo-file://C:/docs/a.png",
      "PENNIVO-FILE:///C:/docs/a.png",
    ];
    for (const src of cases) {
      const out = relativizeImagePaths(`![x](${src})`, "C:/docs/note.md");
      expect(out.toLowerCase()).not.toContain("pennivo-file");
    }
  });

  it("already-relative paths left unchanged", () => {
    const md = "![photo](./images/photo.png)";
    const result = relativizeImagePaths(md, "C:/docs/note.md");
    expect(result).toBe(md);
  });

  it("%20 preserved in relative path when fileDir has no spaces", () => {
    // When fileDir has no spaces, the non-encoded prefix matches, and %20 stays as-is
    const md = "![photo](pennivo-file:///C:/docs/my%20images/photo.png)";
    const result = relativizeImagePaths(md, "C:/docs/note.md");
    expect(result).toBe("![photo](./my%20images/photo.png)");
  });

  it("multiple images all relativized", () => {
    const md =
      "![a](pennivo-file:///C:/docs/a.png) ![b](pennivo-file:///C:/docs/b.png)";
    const result = relativizeImagePaths(md, "C:/docs/note.md");
    expect(result).toContain("./a.png");
    expect(result).toContain("./b.png");
  });

  it("leaves other forms exactly as they were", () => {
    const md =
      "![a](https://x.test/a.png) ![b](data:image/png;base64,AAAA) ![c](../up/c.png) ![d](C:/abs/d.png) ![e](file:///C:/e.png)";
    expect(relativizeImagePaths(md, "C:/docs/note.md")).toBe(md);
  });
});

describe("localImageUrlsToFileUrls", () => {
  it("turns local image URLs into file:/// URLs", () => {
    expect(
      localImageUrlsToFileUrls(
        "![a](pennivo-file:///C:/x/a%20b.png) ![b](https://x.test/b.png)",
      ),
    ).toBe("![a](file:///C:/x/a%20b.png) ![b](https://x.test/b.png)");
  });
});

describe("what a save writes for each form found in a file", () => {
  const note = "C:/docs/note.md";
  const loadAndSave = (src: string) =>
    relativizeImagePaths(resolveImagePaths(`![x](${src})`, note), note);

  it("a link in the note's own folder round-trips", () => {
    expect(loadAndSave("./a/x.png")).toBe("![x](./a/x.png)");
    expect(loadAndSave("a/x.png")).toBe("![x](./a/x.png)");
    expect(loadAndSave("./my%20pics/x.png")).toBe("![x](./my%20pics/x.png)");
  });

  it("a ../ link keeps working and never becomes pennivo-file", () => {
    expect(loadAndSave("../other/x.png")).toBe("![x](./../other/x.png)");
  });

  it("an absolute path or file URL is not turned into pennivo-file", () => {
    for (const src of ["C:/pics/x.png", "file:///C:/pics/x.png"]) {
      expect(loadAndSave(src)).not.toContain("pennivo-file");
    }
  });

  it("a pennivo-file link already in a file becomes relative on save", () => {
    expect(loadAndSave("pennivo-file:///C:/docs/a/x.png")).toBe(
      "![x](./a/x.png)",
    );
    expect(loadAndSave("pennivo-file:///C:/elsewhere/x.png")).toBe(
      "![x](../elsewhere/x.png)",
    );
  });
});

// --- Roundtrip ---

describe("Roundtrip: resolve → relativize", () => {
  it("resolve then relativize returns original relative paths", () => {
    const original = "![photo](./images/photo.png)";
    const filePath = "C:/docs/note.md";
    const resolved = resolveImagePaths(original, filePath);
    const roundtripped = relativizeImagePaths(resolved, filePath);
    expect(roundtripped).toBe(original);
  });

  it("works with nested subdirectories", () => {
    const original = "![photo](./deep/nested/dir/photo.png)";
    const filePath = "C:/projects/my-app/docs/note.md";
    const resolved = resolveImagePaths(original, filePath);
    const roundtripped = relativizeImagePaths(resolved, filePath);
    expect(roundtripped).toBe(original);
  });

  it("%20-encoded paths roundtrip exactly", () => {
    const original = "![photo](./my%20images/photo.png)";
    const filePath = "C:/docs/note.md";
    const resolved = resolveImagePaths(original, filePath);
    const roundtripped = relativizeImagePaths(resolved, filePath);
    expect(roundtripped).toBe(original);
  });

  it("literal-space paths heal to %20-encoded form on roundtrip", () => {
    // Inbound: literal space (legacy / hand-edited).
    // Outbound: %20-encoded (valid CommonMark, parseable by Milkdown).
    const original = "![photo](./my images/photo.png)";
    const filePath = "C:/docs/note.md";
    const resolved = resolveImagePaths(original, filePath);
    const roundtripped = relativizeImagePaths(resolved, filePath);
    expect(roundtripped).toBe("![photo](./my%20images/photo.png)");
  });

  it("production-shape path with multiple spaces roundtrips cleanly", () => {
    const original =
      "![](./how I feel about what pro war people say-md-images/paste.png)";
    const filePath = "C:/notes/note.md";
    const resolved = resolveImagePaths(original, filePath);
    const roundtripped = relativizeImagePaths(resolved, filePath);
    expect(roundtripped).toBe(
      "![](./how%20I%20feel%20about%20what%20pro%20war%20people%20say-md-images/paste.png)",
    );
  });
});

describe("remapImageUrlsForMove", () => {
  const oldPath = "C:/Users/me/Notes/note.md";
  const newPath = "C:/Users/me/Notes/Archive/note.md";

  it("moves URLs in the note's images folder to the new folder", () => {
    const md = "![a](pennivo-file:///C:/Users/me/Notes/note-md-images/a.png)";
    expect(remapImageUrlsForMove(md, oldPath, newPath)).toBe(
      "![a](pennivo-file:///C:/Users/me/Notes/Archive/note-md-images/a.png)",
    );
  });

  it("matches the old folder ignoring drive and path letter case", () => {
    const md = "![a](pennivo-file:///c:/users/ME/notes/note-md-images/a.png)";
    expect(remapImageUrlsForMove(md, oldPath, newPath)).toBe(
      "![a](pennivo-file:///C:/Users/me/Notes/Archive/note-md-images/a.png)",
    );
  });

  it("treats a space and %20 in the folder alike and writes %20", () => {
    const o = "C:\\My Notes\\note.md";
    const n = "C:\\My Notes\\Old stuff\\note.md";
    const a = "![a](pennivo-file:///C:/My%20Notes/note-md-images/a%20b.png)";
    const b = "![a](pennivo-file:///C:/My Notes/note-md-images/a b.png)";
    const want =
      "![a](pennivo-file:///C:/My%20Notes/Old%20stuff/note-md-images/a%20b.png)";
    expect(remapImageUrlsForMove(a, o, n)).toBe(want);
    expect(remapImageUrlsForMove(b, o, n)).toBe(want);
  });

  it("keeps an optional title", () => {
    const md =
      '![a](pennivo-file:///C:/Users/me/Notes/note-md-images/a.png "t")';
    expect(remapImageUrlsForMove(md, oldPath, newPath)).toBe(
      '![a](pennivo-file:///C:/Users/me/Notes/Archive/note-md-images/a.png "t")',
    );
  });

  it("leaves every other URL alone", () => {
    const md = [
      "![x](pennivo-file:///C:/Users/me/Notes/pics/x.png)", // old folder, not an images folder
      "![y](pennivo-file:///C:/Users/me/Other/note-md-images/y.png)", // another folder
      "![z](pennivo-file:///C:/Users/me/Notes2/note-md-images/z.png)", // sibling with same prefix
      "![w](https://example.com/w.png)",
      "![v](./note-md-images/v.png)",
    ].join("\n");
    expect(remapImageUrlsForMove(md, oldPath, newPath)).toBe(md);
  });

  it("is case sensitive on a POSIX path", () => {
    const md = "![a](pennivo-file:////home/me/Notes/note-md-images/a.png)";
    expect(
      remapImageUrlsForMove(md, "/home/me/notes/note.md", "/home/me/x/note.md"),
    ).toBe(md);
  });

  it("a remapped note relativizes back to the usual link", () => {
    const md = "![a](pennivo-file:///C:/Users/me/Notes/note-md-images/a.png)";
    const moved = remapImageUrlsForMove(md, oldPath, newPath);
    expect(relativizeImagePaths(moved, newPath)).toBe(
      "![a](./note-md-images/a.png)",
    );
  });
});
