import { describe, it, expect, afterEach, vi } from "vitest";
import {
  Editor,
  rootCtx,
  defaultValueCtx,
  editorViewCtx,
  serializerCtx,
} from "@milkdown/core";
import { commonmark } from "@milkdown/preset-commonmark";
import { gfm } from "@milkdown/preset-gfm";
import type { EditorView } from "@milkdown/prose/view";
import type { AttachmentInspection } from "@pennivo/core";
import {
  attachmentChipPlugin,
  chipViewFor,
  findAttachmentRuns,
  insertAttachmentLinks,
  insertTextOutsideChip,
  isAttachmentHref,
} from "../attachmentChipPlugin";

const NOTE = "C:\\notes\\a.md";
const REPORT = "[report.pdf](./a-md-images/files/report.pdf)";

const editors: Editor[] = [];

const ok = (size: number | null, kind = "PDF"): AttachmentInspection => ({
  status: "ok",
  leaf: "x",
  size,
  kind,
  allowed: true,
});

async function makeEditor(
  markdown: string,
  inspect: (n: string, h: string) => Promise<AttachmentInspection>,
  notePath: string | null = NOTE,
  reveal: (n: string, h: string) => Promise<boolean> = async () => true,
  open?: (n: string, h: string) => void,
) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(gfm)
    .use(
      attachmentChipPlugin({
        getNotePath: () => notePath,
        inspect,
        reveal,
        open,
      }),
    )
    .create();
  editors.push(editor);
  const view = editor.action((ctx) => ctx.get(editorViewCtx));
  return { editor, view, root };
}

function markdownOf(editor: Editor): string {
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    return ctx.get(serializerCtx)(view.state.doc);
  });
}

async function settle() {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

afterEach(async () => {
  while (editors.length) await editors.pop()!.destroy();
  document.body.innerHTML = "";
});

describe("isAttachmentHref", () => {
  it("accepts only this note's attachment shape", () => {
    expect(isAttachmentHref("./a-md-images/files/report.pdf", NOTE)).toBe(true);
    expect(isAttachmentHref("./a-md-images/files/Q1%20report.pdf", NOTE)).toBe(
      true,
    );
    expect(isAttachmentHref("./b-md-images/files/report.pdf", NOTE)).toBe(
      false,
    );
    expect(isAttachmentHref("https://example.com/files/a.pdf", NOTE)).toBe(
      false,
    );
    expect(isAttachmentHref("./a-md-images/files/../x.pdf", NOTE)).toBe(false);
    expect(isAttachmentHref("./a-md-images/files/report.pdf", null)).toBe(
      false,
    );
  });
});

describe("chipViewFor", () => {
  it("shows the type while the file is still being checked", () => {
    expect(chipViewFor("report.pdf", undefined)).toEqual({
      state: "pending",
      meta: "PDF",
    });
  });
  it("shows type and size for a file that is there", () => {
    expect(chipViewFor("report.pdf", ok(2_516_582))).toEqual({
      state: "ok",
      meta: "PDF, 2.4 MB",
    });
  });
  it("keeps the type label for a type that is not on the attach list", () => {
    expect(chipViewFor("tool.exe", ok(2048, "EXE"))).toEqual({
      state: "ok",
      meta: "EXE, 2 KB",
    });
  });
  it("says File not found for a missing file", () => {
    expect(
      chipViewFor("old.pdf", {
        status: "missing",
        leaf: "old.pdf",
        size: null,
        kind: "PDF",
        allowed: true,
      }),
    ).toEqual({ state: "missing", meta: "File not found" });
  });
});

describe("findAttachmentRuns", () => {
  it("finds attachment links and skips ordinary ones", async () => {
    const md = `${REPORT} and [site](https://example.com) and [other](./a-md-images/files/../x.pdf)\n`;
    const { view } = await makeEditor(md, async () => ok(1));
    const runs = findAttachmentRuns(view.state.doc, "a-md-images");
    expect(runs).toHaveLength(1);
    expect(runs[0].leaf).toBe("report.pdf");
    expect(view.state.doc.textBetween(runs[0].from, runs[0].to)).toBe(
      "report.pdf",
    );
  });
  it("finds nothing for an untitled note", async () => {
    const { view } = await makeEditor(`${REPORT}\n`, async () => ok(1));
    expect(findAttachmentRuns(view.state.doc, null)).toEqual([]);
  });
});

describe("chip rendering", () => {
  it("draws the chip with icon, name and size, and leaves the markdown alone", async () => {
    const md = `See ${REPORT} now.\n`;
    const { editor, root } = await makeEditor(md, async () => ok(2_516_582));
    await settle();
    const a = root.querySelector("a")!;
    expect(a.querySelector(".attach-chip__icon")).not.toBeNull();
    expect(a.querySelector(".attach-chip__name")?.textContent).toBe(
      "report.pdf",
    );
    expect(a.querySelector(".attach-chip__name")?.getAttribute("title")).toBe(
      "report.pdf",
    );
    expect(a.querySelector(".attach-chip__meta")?.textContent).toBe(
      "PDF, 2.4 MB",
    );
    expect(
      a.querySelector(".attach-chip__go")?.getAttribute("aria-label"),
    ).toBe("Show report.pdf in folder");
    expect(markdownOf(editor).trim()).toBe(`See ${REPORT} now.`);
  });

  it("gives an ordinary link no chip", async () => {
    const { root } = await makeEditor(
      "[site](https://example.com)\n",
      async () => ok(1),
    );
    await settle();
    expect(root.querySelector(".attach-chip__icon")).toBeNull();
    expect(root.querySelector(".attach-chip__go")).toBeNull();
  });

  it("does not ask about links that are not attachments", async () => {
    const inspect = vi.fn(async () => ok(1));
    await makeEditor("[site](https://example.com)\n", inspect);
    await settle();
    expect(inspect).not.toHaveBeenCalled();
  });

  it("shows the missing state with no folder button", async () => {
    const { root } = await makeEditor(`${REPORT}\n`, async () => ({
      status: "missing",
      leaf: "report.pdf",
      size: null,
      kind: "PDF",
      allowed: true,
    }));
    await settle();
    expect(root.querySelector(".attach-chip__icon--missing")).not.toBeNull();
    expect(root.querySelector(".attach-chip__meta")?.textContent).toBe(
      "File not found",
    );
    expect(root.querySelector(".attach-chip__go")).toBeNull();
  });

  it("keeps the markdown unchanged whatever the file check says", async () => {
    const { root, editor } = await makeEditor(`${REPORT}\n`, async () => ({
      status: "outside",
      leaf: "",
      size: null,
      kind: "File",
      allowed: false,
    }));
    await settle();
    expect(markdownOf(editor).trim()).toBe(REPORT);
    expect(root.querySelector("a")).not.toBeNull();
  });

  it("keeps the chip with its type label when the type is not allowed", async () => {
    const { root } = await makeEditor(
      "[tool.exe](./a-md-images/files/tool.exe)\n",
      async () => ({
        status: "ok",
        leaf: "tool.exe",
        size: 4096,
        kind: "EXE",
        allowed: false,
      }),
    );
    await settle();
    expect(root.querySelector(".attach-chip__meta")?.textContent).toBe(
      "EXE, 4 KB",
    );
    expect(root.querySelector(".attach-chip__go")).not.toBeNull();
  });

  it("the folder button reveals the file and nothing else", async () => {
    const reveal = vi.fn(async () => true);
    const { root } = await makeEditor(
      `${REPORT}\n`,
      async () => ok(10),
      NOTE,
      reveal,
    );
    await settle();
    (root.querySelector(".attach-chip__go") as HTMLButtonElement).click();
    expect(reveal).toHaveBeenCalledWith(NOTE, "./a-md-images/files/report.pdf");
  });

  it("Ctrl or Cmd plus click on the icon or the size text opens the file; a plain click does not", async () => {
    const open = vi.fn();
    const reveal = vi.fn(async () => true);
    const { root } = await makeEditor(
      `${REPORT}
`,
      async () => ok(10),
      NOTE,
      reveal,
      open,
    );
    await settle();
    const icon = root.querySelector(".attach-chip__icon") as HTMLElement;
    const meta = root.querySelector(".attach-chip__meta") as HTMLElement;
    const go = root.querySelector(".attach-chip__go") as HTMLElement;
    const click = (el: HTMLElement, init: MouseEventInit) =>
      el.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, ...init }),
      );
    click(icon, {});
    click(meta, {});
    expect(open).not.toHaveBeenCalled();
    click(icon, { ctrlKey: true });
    click(meta, { metaKey: true });
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith(NOTE, "./a-md-images/files/report.pdf");
    // The folder button keeps doing Show in folder, even with Ctrl held.
    click(go, { ctrlKey: true });
    expect(open).toHaveBeenCalledTimes(2);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("draws no chips for an untitled note", async () => {
    const { root } = await makeEditor(`${REPORT}\n`, async () => ok(1), null);
    await settle();
    expect(root.querySelector(".attach-chip__icon")).toBeNull();
  });
});

describe("insertTextOutsideChip", () => {
  it("text typed at the end or start of a chip is not part of the link", async () => {
    const { editor, view } = await makeEditor(`See ${REPORT}\n`, async () =>
      ok(1),
    );
    const v = view as EditorView;
    const [run] = findAttachmentRuns(v.state.doc, "a-md-images");
    expect(insertTextOutsideChip(v, run!.to, run!.to, " after")).toBe(true);
    expect(markdownOf(editor).trim()).toBe(`See ${REPORT} after`);
    expect(insertTextOutsideChip(v, run!.from, run!.from, "X")).toBe(true);
    expect(markdownOf(editor).trim()).toBe(`See X${REPORT} after`);
  });

  it("leaves typing inside the name, and typing elsewhere, to the editor", async () => {
    const { view } = await makeEditor(`See ${REPORT}\n`, async () => ok(1));
    const v = view as EditorView;
    const [run] = findAttachmentRuns(v.state.doc, "a-md-images");
    expect(insertTextOutsideChip(v, run!.from + 2, run!.from + 2, "x")).toBe(
      false,
    );
    expect(insertTextOutsideChip(v, 2, 2, "x")).toBe(false);
  });
});

describe("insertAttachmentLinks", () => {
  const record = (name: string, href: string) => ({
    displayName: name,
    href,
    size: 1,
    kind: "PDF",
    renamed: false,
    requestedName: name,
  });

  it("writes exactly [name](./folder/files/name) at the caret", async () => {
    const { editor, view } = await makeEditor("Hello\n", async () => ok(1));
    insertAttachmentLinks(view as EditorView, [
      record("Q1 report.pdf", "./a-md-images/files/Q1%20report.pdf"),
    ]);
    expect(markdownOf(editor).trim()).toContain(
      "[Q1 report.pdf](./a-md-images/files/Q1%20report.pdf)",
    );
  });

  it("puts several links in one go, separated by a space, at a drop position", async () => {
    const { editor, view } = await makeEditor("Hello world\n", async () =>
      ok(1),
    );
    insertAttachmentLinks(
      view as EditorView,
      [
        record("a.pdf", "./a-md-images/files/a.pdf"),
        record("b.pdf", "./a-md-images/files/b.pdf"),
      ],
      7,
    );
    expect(markdownOf(editor).trim()).toBe(
      "Hello [a.pdf](./a-md-images/files/a.pdf) [b.pdf](./a-md-images/files/b.pdf) world",
    );
  });

  it("adds a space where the link would touch a word, so the plain-text export reads cleanly", async () => {
    const { editor, view } = await makeEditor(
      "Files for this project:\n",
      async () => ok(1),
    );
    const end = (view as EditorView).state.doc.content.size - 1;
    insertAttachmentLinks(
      view as EditorView,
      [record("a.pdf", "./a-md-images/files/a.pdf")],
      end,
    );
    expect(markdownOf(editor).trim()).toBe(
      "Files for this project: [a.pdf](./a-md-images/files/a.pdf)",
    );
  });

  it("does not add a space at the start of an empty line or after a space", async () => {
    const { editor, view } = await makeEditor("Hello and\n", async () => ok(1));
    insertAttachmentLinks(
      view as EditorView,
      [record("a.pdf", "./a-md-images/files/a.pdf")],
      7,
    );
    // Position 7 is just after "Hello ": no leading space; "and" follows.
    expect(markdownOf(editor).trim()).toBe(
      "Hello [a.pdf](./a-md-images/files/a.pdf) and",
    );
  });

  it("never writes a link inside a code block", async () => {
    const { editor, view } = await makeEditor("```\ncode\n```\n", async () =>
      ok(1),
    );
    insertAttachmentLinks(
      view as EditorView,
      [record("a.pdf", "./a-md-images/files/a.pdf")],
      3,
    );
    const md = markdownOf(editor);
    expect(md).toContain("```\ncode\n```");
    expect(md).toContain("[a.pdf](./a-md-images/files/a.pdf)");
  });
});
