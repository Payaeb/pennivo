import { describe, it, expect } from "vitest";
import {
  attachConfirmText,
  buildAttachmentMarkdown,
  copyAttachmentsPromptText,
  rewriteAttachmentLinks,
} from "../attachments";

describe("rewriteAttachmentLinks", () => {
  const rewrite = { fromFolder: "old-md-images", toFolder: "new-md-images" };

  it("points this note's attachment links at the new folder", () => {
    const md = `See ${buildAttachmentMarkdown("old-md-images", "Q1 report.pdf")} and more.`;
    expect(rewriteAttachmentLinks(md, rewrite)).toBe(
      "See [Q1 report.pdf](./new-md-images/files/Q1%20report.pdf) and more.",
    );
  });

  it("leaves images, web links and other notes' attachments alone", () => {
    const md = [
      "![pic](./old-md-images/image-1.png)",
      "[site](https://example.com/old-md-images/files/a.pdf)",
      "[other](./other-md-images/files/a.pdf)",
      "[up](../old-md-images/files/a.pdf)",
      "[deep](./old-md-images/files/sub/a.pdf)",
    ].join("\n");
    expect(rewriteAttachmentLinks(md, rewrite)).toBe(md);
  });

  it("follows a file that was renamed on copy", () => {
    const md =
      "[a](./old-md-images/files/a.pdf) [b](./old-md-images/files/b.pdf)";
    expect(
      rewriteAttachmentLinks(md, {
        ...rewrite,
        renamed: { "a.pdf": "a 2.pdf" },
      }),
    ).toBe(
      "[a](./new-md-images/files/a%202.pdf) [b](./new-md-images/files/b.pdf)",
    );
  });

  it("matches the folder case-insensitively like the parser", () => {
    expect(
      rewriteAttachmentLinks("[a](./OLD-md-images/Files/a.pdf)", rewrite),
    ).toBe("[a](./new-md-images/files/a.pdf)");
  });

  it("keeps a link title", () => {
    expect(
      rewriteAttachmentLinks('[a](./old-md-images/files/a.pdf "Doc")', rewrite),
    ).toBe('[a](./new-md-images/files/a.pdf "Doc")');
  });

  it("is a no-op when there is nothing to rewrite", () => {
    expect(rewriteAttachmentLinks("plain text", rewrite)).toBe("plain text");
  });
});

describe("copyAttachmentsPromptText", () => {
  it("uses the shipped wording, plural", () => {
    expect(copyAttachmentsPromptText(3, 2.4 * 1024 * 1024)).toEqual({
      message: "Copy attached files to the new note?",
      detail:
        "This note has 3 attached files, 2.4 MB in total. Copying puts them in a folder next to the new note. Without copying, the new note's attachment links will not work.",
    });
  });
  it("uses the singular for one file", () => {
    expect(copyAttachmentsPromptText(1, 512).detail).toMatch(
      /^This note has 1 attached file, 512 B in total\./,
    );
  });
});

describe("attachConfirmText", () => {
  it("one file: name and folder", () => {
    expect(
      attachConfirmText([{ name: "plan.pdf", folder: "C:\\Users\\me\\Docs" }]),
    ).toEqual({
      message: "Attach plan.pdf to this note?",
      detail: "From C:\\Users\\me\\Docs. A copy is saved with the note.",
    });
  });
  it("several files: count and names", () => {
    const t = attachConfirmText([
      { name: "a.pdf", folder: "C:\\d" },
      { name: "b.pdf", folder: "C:\\d" },
    ]);
    expect(t.message).toBe("Attach 2 files to this note?");
    expect(t.detail).toBe(
      "a.pdf\nb.pdf\n\nFrom C:\\d. A copy of each is saved with the note.",
    );
  });
  it("caps the list at eight names then says how many more", () => {
    const files = Array.from({ length: 11 }, (_, i) => ({
      name: `f${i + 1}.pdf`,
      folder: "C:\\d",
    }));
    const lines = attachConfirmText(files).detail.split("\n");
    expect(lines.slice(0, 8)).toEqual(files.slice(0, 8).map((f) => f.name));
    expect(lines[8]).toBe("and 3 more");
  });
  it("omits the folder when the files come from different folders", () => {
    const t = attachConfirmText([
      { name: "a.pdf", folder: "C:\\x" },
      { name: "b.pdf", folder: "C:\\y" },
    ]);
    expect(t.detail).toBe(
      "a.pdf\nb.pdf\n\nA copy of each is saved with the note.",
    );
  });
});
