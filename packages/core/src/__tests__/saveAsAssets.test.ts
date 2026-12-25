import { describe, it, expect } from "vitest";
import {
  copyAssetsPromptText,
  copyAttachmentsPromptText,
  rewriteImageLinks,
  rewriteSaveAsLinks,
} from "../attachments";
import { planNormalize, withoutOtherNotesFolders } from "../assetNormalizer";

describe("copyAssetsPromptText", () => {
  it("images and attached files", () => {
    expect(copyAssetsPromptText(3, 1024 * 1024, 2, 1024 * 1024)).toEqual({
      message: "Copy this note's images and attached files to the new note?",
      detail:
        "This note has 3 images and 2 attached files, 2 MB in total. Copying puts them in a folder next to the new note. Without copying, the new note's images and attachment links will not work.",
    });
    expect(copyAssetsPromptText(1, 512, 1, 512).detail).toMatch(
      /^This note has 1 image and 1 attached file, 1 KB in total\./,
    );
  });

  it("images only", () => {
    expect(copyAssetsPromptText(2, 2.4 * 1024 * 1024, 0, 0)).toEqual({
      message: "Copy this note's images to the new note?",
      detail:
        "This note has 2 images, 2.4 MB in total. Copying puts them in a folder next to the new note. Without copying, the new note's images will not show.",
    });
    expect(copyAssetsPromptText(1, 512, 0, 0).detail).toMatch(
      /^This note has 1 image, 512 B in total\./,
    );
  });

  it("attached files only keeps today's text exactly", () => {
    expect(copyAssetsPromptText(0, 0, 3, 2.4 * 1024 * 1024)).toEqual(
      copyAttachmentsPromptText(3, 2.4 * 1024 * 1024),
    );
  });
});

describe("rewriteImageLinks", () => {
  const rewrite = {
    fromFolder: "my note-md-images",
    toFolder: "new note-md-images",
    images: {
      "a.png": "a.png",
      "my pic.png": "my pic 2.png",
      "b.jpg": "b.jpg",
    },
  };

  it("rewrites markdown images (%20 or literal spaces) and follows renames", () => {
    const md = [
      "![a](./my%20note-md-images/a.png)",
      "![b](./my note-md-images/my pic.png)",
      '![c](./my%20note-md-images/b.jpg "Title")',
      "![d](my%20note-md-images/a.png)",
      "![e](./my%20note-md-images/my%20pic.png)",
    ].join("\n");
    expect(rewriteImageLinks(md, rewrite)).toBe(
      [
        "![a](./new%20note-md-images/a.png)",
        "![b](./new%20note-md-images/my%20pic%202.png)",
        '![c](./new%20note-md-images/b.jpg "Title")',
        "![d](./new%20note-md-images/a.png)",
        "![e](./new%20note-md-images/my%20pic%202.png)",
      ].join("\n"),
    );
  });

  it("rewrites HTML img tags", () => {
    const before =
      '<img src="./my%20note-md-images/a.png" width="40"> and <img alt=x src=\'./my%20note-md-images/b.jpg\'>';
    const after =
      '<img src="./new%20note-md-images/a.png" width="40"> and <img alt=x src=\'./new%20note-md-images/b.jpg\'>';
    expect(rewriteImageLinks(before, rewrite)).toBe(after);
  });

  it("leaves everything else exactly as written", () => {
    const md = [
      "![web](https://example.com/my%20note-md-images/a.png)",
      "![abs](pennivo-file:///C:/x/my%20note-md-images/a.png)",
      "![other](./other-md-images/a.png)",
      "![up](../my%20note-md-images/a.png)",
      "![nested](./my%20note-md-images/files/a.png)",
      "![gone](./my%20note-md-images/never-copied.png)",
      "[link](./my%20note-md-images/a.png)",
      "![elsewhere](./pics/a.png)",
    ].join("\n");
    expect(rewriteImageLinks(md, rewrite)).toBe(md);
  });

  it("does nothing when no images were copied", () => {
    const md = "![a](./my%20note-md-images/a.png)";
    expect(
      rewriteImageLinks(md, { fromFolder: "my note-md-images", toFolder: "x" }),
    ).toBe(md);
  });

  it("rewriteSaveAsLinks handles attachments and images together", () => {
    const md = "![a](./old-md-images/a.png) [f](./old-md-images/files/f.pdf)";
    expect(
      rewriteSaveAsLinks(md, {
        fromFolder: "old-md-images",
        toFolder: "new-md-images",
        images: { "a.png": "a.png" },
      }),
    ).toBe("![a](./new-md-images/a.png) [f](./new-md-images/files/f.pdf)");
  });
});

describe("withoutOtherNotesFolders", () => {
  const folders = ["note-md-images", "copy-md-images", "gone-md-images"];

  it("drops the folders of other notes that still exist", () => {
    expect(
      withoutOtherNotesFolders(
        folders,
        ["note.md", "copy.md"],
        "copy.md",
        "copy-md-images",
      ),
    ).toEqual(["copy-md-images", "gone-md-images"]);
  });

  it("keeps the folder of a note that is gone (renamed outside the app)", () => {
    expect(
      withoutOtherNotesFolders(
        ["old-md-images"],
        ["new.md"],
        "new.md",
        "new-md-images",
      ),
    ).toEqual(["old-md-images"]);
  });

  it("knows .markdown and .txt notes and ignores other files", () => {
    expect(
      withoutOtherNotesFolders(
        ["a-markdown-images", "b-txt-images", "c-md-images"],
        ["a.markdown", "b.txt", "c.png", "me.md"],
        "me.md",
        "me-md-images",
      ),
    ).toEqual(["c-md-images"]);
  });

  it("compares ignoring case", () => {
    expect(
      withoutOtherNotesFolders(
        ["note-md-images"],
        ["Note.MD", "me.md"],
        "me.md",
        "me-md-images",
      ),
    ).toEqual([]);
  });

  it("never drops the note's own canonical folder", () => {
    expect(
      withoutOtherNotesFolders(
        ["a-b-md-images"],
        ["a-b.md", "a.b.md"],
        "a.b.md",
        "a-b-md-images",
      ),
    ).toEqual(["a-b-md-images"]);
  });

  it("the planner then leaves another note's folder alone (Save As, no copy)", () => {
    const onDisk = withoutOtherNotesFolders(
      ["note-md-images"],
      ["note.md", "copy.md"],
      "copy.md",
      "copy-md-images",
    );
    const plan = planNormalize({
      content: "![a](./note-md-images/a.png)",
      onDiskFolders: onDisk,
      desiredFolder: "copy-md-images",
    });
    expect(plan.changed).toBe(false);
    expect(plan.promote).toBeNull();
  });

  it("the planner still promotes an orphaned folder", () => {
    const onDisk = withoutOtherNotesFolders(
      ["old-md-images"],
      ["new.md"],
      "new.md",
      "new-md-images",
    );
    const plan = planNormalize({
      content: "![a](./old-md-images/a.png)",
      onDiskFolders: onDisk,
      desiredFolder: "new-md-images",
    });
    expect(plan.promote).toEqual({
      from: "old-md-images",
      to: "new-md-images",
    });
    expect(plan.newContent).toBe("![a](./new-md-images/a.png)");
  });
});
