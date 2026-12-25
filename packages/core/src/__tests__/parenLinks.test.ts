import { describe, it, expect } from "vitest";
import {
  INLINE_URL_RE,
  inlineUrlRegex,
  unescapeMdDest,
  escapeMdDestParens,
  findInboundLinks,
  planLinkRewrite,
  planNormalize,
  extractReferencedFolders,
  decodeImageUrlSpaces,
  encodeImageUrlSpaces,
  rewriteSaveAsLinks,
  rewriteAttachmentLinks,
  rewriteImageLinks,
  parseAttachmentHref,
  type SaveAsAttachmentRewrite,
} from "../index";

// A note named `uat (copy).md`: Milkdown writes its links with `\(` and `\)`.
const FOLDER = "uat (copy)-md-images";
const ESC = "./uat%20\\(copy\\)-md-images";

function matches(
  md: string,
  re: RegExp = new RegExp(INLINE_URL_RE.source, "g"),
) {
  return [...md.matchAll(re)].map((m) => m[2]);
}

describe("destination pattern", () => {
  it("captures a destination with escaped parentheses whole", () => {
    expect(matches(`![Large grid](${ESC}/large.png)`)).toEqual([
      `${ESC}/large.png`,
    ]);
  });

  it("captures balanced unescaped parentheses", () => {
    expect(matches("![p](./note-md-images/photo (1).png)")).toEqual([
      "./note-md-images/photo (1).png",
    ]);
    expect(matches("[r](./n-md-images/files/report (final).pdf)")).toEqual([
      "./n-md-images/files/report (final).pdf",
    ]);
  });

  it("keeps the optional title out of the destination", () => {
    expect(matches(`![a](${ESC}/x.png "A title")`)).toEqual([`${ESC}/x.png`]);
  });

  it("still ends at the first `)` for plain links", () => {
    expect(matches("[a](./a.md) and [b](./b.md)")).toEqual([
      "./a.md",
      "./b.md",
    ]);
    expect(matches("see (![a](./a.png)) now")).toEqual(["./a.png"]);
  });

  it("still takes a lone `(` and a trailing backslash as before", () => {
    expect(matches("![a](./x(1.png)")).toEqual(["./x(1.png"]);
    expect(matches("![a](C:\\dir\\)")).toEqual(["C:\\dir\\"]);
  });

  it("imagesOnly skips plain links", () => {
    const re = inlineUrlRegex(true);
    expect(matches("[a](./a.md) ![b](./b.png)", re)).toEqual(["./b.png"]);
  });
});

describe("unescapeMdDest / escapeMdDestParens", () => {
  it("undoes backslash escapes of ASCII punctuation only", () => {
    expect(unescapeMdDest("./a%20\\(b\\)/c\\_d.png")).toBe("./a%20(b)/c_d.png");
    expect(unescapeMdDest("C:\\dir\\file")).toBe("C:\\dir\\file");
    expect(unescapeMdDest("./plain.png")).toBe("./plain.png");
  });

  it("escapes parentheses once", () => {
    expect(escapeMdDestParens("./a%20(b)/c.png")).toBe("./a%20\\(b\\)/c.png");
    expect(escapeMdDestParens("./a%20\\(b\\)/c.png")).toBe(
      "./a%20\\(b\\)/c.png",
    );
    expect(escapeMdDestParens("./plain.png")).toBe("./plain.png");
  });
});

describe("attachment hrefs", () => {
  const rewrite: SaveAsAttachmentRewrite = {
    fromFolder: FOLDER,
    toFolder: "copy 2-md-images",
    images: { "large.png": "large.png", "photo (1).png": "photo (1).png" },
  };

  it("parses the unescaped form of the link", () => {
    expect(
      parseAttachmentHref(unescapeMdDest(`${ESC}/files/r.pdf`), FOLDER).ok,
    ).toBe(true);
  });

  it("rewrites attachment links of a paren-named note", () => {
    const md = `See [report (final).pdf](${ESC}/files/report%20(final).pdf).\n`;
    const out = rewriteAttachmentLinks(md, {
      ...rewrite,
      toFolder: "other-md-images",
    });
    expect(out).toBe(
      "See [report (final).pdf](./other-md-images/files/report%20%28final%29.pdf).\n",
    );
    // and the written link is read back whole
    expect(matches(out)).toEqual([
      "./other-md-images/files/report%20%28final%29.pdf",
    ]);
  });

  it("rewrites image links, escaping parentheses in what it writes", () => {
    const md = `![a](${ESC}/large.png)\n![b](${ESC}/photo%20\\(1\\).png)\n`;
    const out = rewriteImageLinks(md, rewrite);
    expect(out).toBe(
      "![a](./copy%202-md-images/large.png)\n![b](./copy%202-md-images/photo%20\\(1\\).png)\n",
    );
  });

  it("writes escaped parentheses for a destination folder with parentheses", () => {
    const out = rewriteImageLinks(`![a](${ESC}/large.png)`, {
      ...rewrite,
      toFolder: "uat (copy) 2-md-images",
    });
    expect(out).toBe("![a](./uat%20\\(copy\\)%202-md-images/large.png)");
  });

  it("leaves unrelated links byte for byte", () => {
    const md = `![x](./other\\(1\\)-md-images/a.png) [w](https://e.com/a_(b)) ![y](${ESC}/missing.png)\n`;
    expect(rewriteSaveAsLinks(md, rewrite)).toBe(md);
  });

  it("does not touch an html img src", () => {
    const md = `<img src="./uat%20(copy)-md-images/large.png">`;
    expect(rewriteImageLinks(md, rewrite)).toBe(
      `<img src="./copy%202-md-images/large.png">`,
    );
  });
});

describe("asset folder normalizer", () => {
  it("decode and encode keep escapes and leave an untouched note as it was", () => {
    const md = `![a](${ESC}/large.png)\n[f](${ESC}/files/r.pdf)\n`;
    expect(encodeImageUrlSpaces(decodeImageUrlSpaces(md))).toBe(md);
    expect(decodeImageUrlSpaces(md)).toContain("./uat \\(copy\\)-md-images/");
  });

  it("extractReferencedFolders returns the real folder name", () => {
    const md = decodeImageUrlSpaces(`![a](${ESC}/large.png)`);
    expect([...extractReferencedFolders(md)]).toEqual([FOLDER]);
  });

  it("a note whose folder is already right is not changed", () => {
    const plan = planNormalize({
      content: decodeImageUrlSpaces(`![a](${ESC}/large.png)`),
      onDiskFolders: [FOLDER],
      desiredFolder: FOLDER,
    });
    expect(plan.changed).toBe(false);
  });

  it("rename: promotes the old folder and writes the new name with escapes", () => {
    const content = decodeImageUrlSpaces(
      `![a](${ESC}/large.png)\n[f](${ESC}/files/r.pdf)\n`,
    );
    const plan = planNormalize({
      content,
      onDiskFolders: [FOLDER],
      desiredFolder: "uat (copy) 2-md-images",
    });
    expect(plan.promote).toEqual({
      from: FOLDER,
      to: "uat (copy) 2-md-images",
    });
    expect(encodeImageUrlSpaces(plan.newContent)).toBe(
      "![a](./uat%20\\(copy\\)%202-md-images/large.png)\n[f](./uat%20\\(copy\\)%202-md-images/files/r.pdf)\n",
    );
  });

  it("rename to a name without parentheses", () => {
    const plan = planNormalize({
      content: decodeImageUrlSpaces(`![a](${ESC}/large.png)`),
      onDiskFolders: [FOLDER],
      desiredFolder: "plain-md-images",
    });
    expect(encodeImageUrlSpaces(plan.newContent)).toBe(
      "![a](./plain-md-images/large.png)",
    );
  });
});

describe("link move planner", () => {
  it("moving the note leaves its own escaped sidecar links untouched", () => {
    const content = `![a](${ESC}/large.png)\n[f](${ESC}/files/r.pdf)\n`;
    const res = planLinkRewrite({
      files: [{ path: "uat (copy).md", content }],
      oldPath: "uat (copy).md",
      newPath: "sub/uat (copy).md",
      isDirectory: false,
    });
    expect(res.changed).toBe(false);
  });

  it("a link to the moved note is rewritten and keeps parsing", () => {
    const res = planLinkRewrite({
      files: [
        { path: "uat (copy).md", content: "# n\n" },
        { path: "index.md", content: "[n](./uat%20\\(copy\\).md)\n" },
      ],
      oldPath: "uat (copy).md",
      newPath: "sub/uat (copy).md",
      isDirectory: false,
    });
    expect(res.updates).toEqual([
      { path: "index.md", newContent: "[n](./sub/uat%20\\(copy\\).md)\n" },
    ]);
  });

  it("a link without parentheses in a note that moves is still rewritten", () => {
    const res = planLinkRewrite({
      files: [{ path: "a.md", content: "[x](./other.md)\n" }],
      oldPath: "a.md",
      newPath: "sub/a.md",
      isDirectory: false,
    });
    expect(res.updates[0].newContent).toBe("[x](../other.md)\n");
  });
});

describe("backlink scan", () => {
  it("finds a link written with escaped parentheses", () => {
    const links = findInboundLinks("uat (copy).md", [
      { path: "index.md", content: "see [n](./uat%20\\(copy\\).md) here\n" },
    ]);
    // `%20` is only decoded by callers (decodeImageUrlSpaces); both work.
    const decoded = findInboundLinks("uat (copy).md", [
      {
        path: "index.md",
        content: decodeImageUrlSpaces("see [n](./uat%20\\(copy\\).md) here\n"),
      },
    ]);
    expect(links).toEqual([]);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].url).toBe("./uat \\(copy\\).md");
  });
});
