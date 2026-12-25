// Home, End and caret movement around an attachment chip. The chip is drawn
// with decorations inside the link's <a>; the browser must still treat the line
// as an ordinary line. Covers: Home inside the file name, Home right after
// attaching a file, End, Shift+Home/End, Ctrl+Home/End, arrows across the chip,
// chips at line start/end, two chips, nested bullet, task item, wrapped lines.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
const NOTE = "note.md";
const FOLDER = "note-md-images";

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let sourceDir: string;
let userDataDir: string;

const link = (name: string) =>
  `[${name}](./${FOLDER}/files/${encodeURIComponent(name)})`;

const LONGNAME =
  "A very long attachment file name for the quarterly report 2026.pdf";
const LONG =
  "This is a long paragraph of ordinary words that keeps going for quite a while so that it wraps onto several visual lines in the editor and then " +
  link("Q1 report.pdf") +
  " ends with more words after the chip which also wrap around the edge again and again until the paragraph is done for good.";

const NOTE_BODY = [
  "# Home key",
  "",
  `Files: ${link("Q1 report.pdf")} tail`,
  "",
  `${link("Q1 report.pdf")} starts the line`,
  "",
  `ends the line ${link("Q1 report.pdf")}`,
  "",
  `two ${link("Q1 report.pdf")} and ${link("Q2 plan.pdf")} here`,
  "",
  "- top",
  `  - nested ${link("Q1 report.pdf")} item`,
  "- [ ] task with " + link("Q1 report.pdf") + " inside",
  "",
  LONG,
  "",
  `before ${link(LONGNAME)} after`,
  "",
  "Last line plain.",
  "",
].join("\n");

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-home-ws-"));
  sourceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-home-src-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-home-ud-"));
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
  await writeFile(path.join(workspaceDir, NOTE), NOTE_BODY, "utf-8");
  await writeFile(
    path.join(workspaceDir, "fresh.md"),
    "# Fresh\n\nSome words before the new file\n",
    "utf-8",
  );
  await writeFile(
    path.join(sourceDir, "Fresh file.pdf"),
    Buffer.alloc(2048, 1),
  );
  const files = path.join(workspaceDir, FOLDER, "files");
  await mkdir(files, { recursive: true });
  await writeFile(path.join(files, "Q1 report.pdf"), Buffer.alloc(4096, 1));
  await writeFile(path.join(files, "Q2 plan.pdf"), Buffer.alloc(4096, 1));
  await writeFile(path.join(files, LONGNAME), Buffer.alloc(4096, 1));

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k !== "ELECTRON_RUN_AS_NODE" && typeof v === "string") env[k] = v;
  }
  app = await electron.launch({
    args: [REPO_PACKAGE_DIR, `--user-data-dir=${userDataDir}`],
    env,
    timeout: 30_000,
  });
  window = await app.firstWindow();
  await window.waitForSelector(".sidebar", { timeout: 20_000 });
  await window.waitForTimeout(700);
});

test.afterAll(async () => {
  try {
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) {
        try {
          w.destroy();
        } catch {
          // ignore
        }
      }
    });
  } catch {
    // ignore
  }
  try {
    if (app) await app.close();
  } catch {
    // ignore
  }
  for (const d of [workspaceDir, sourceDir, userDataDir]) {
    if (d) await rm(d, { recursive: true, force: true });
  }
});

async function openNote(name: string) {
  const p = path.join(workspaceDir, name).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toBeVisible();
}

type Where =
  | { inName: number; chip?: number }
  | { afterChip: number }
  | { beforeChip: number }
  | { textOffset: number }
  | { end: true }
  | { start: true };

/** Put the DOM caret in the block matched by `selector` (first match). */
async function placeCaret(selector: string, where: Where) {
  await window.evaluate(
    ({ selector, where }) => {
      const [css, text] = selector.split("||");
      const block = Array.from(document.querySelectorAll(css!)).find((e) =>
        text ? (e.textContent ?? "").includes(text) : true,
      ) as HTMLElement;
      const sel = window.getSelection()!;
      const range = document.createRange();
      const names = Array.from(
        block.querySelectorAll(".attach-chip__name"),
      ) as HTMLElement[];
      const isWidget = (n: Node) =>
        !!n.parentElement?.closest("[contenteditable='false']");
      const texts = (root: Node): Text[] => {
        const out: Text[] = [];
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let n: Node | null;
        while ((n = w.nextNode())) {
          if (!isWidget(n) && (n as Text).data.length > 0) out.push(n as Text);
        }
        return out;
      };
      if ("inName" in where) {
        range.setStart(texts(names[where.chip ?? 0]!)[0]!, where.inName);
      } else if ("afterChip" in where) {
        const t = texts(names[where.afterChip]!)[0]!;
        range.setStart(t, t.data.length);
      } else if ("beforeChip" in where) {
        range.setStart(texts(names[where.beforeChip]!)[0]!, 0);
      } else if ("textOffset" in where) {
        let left = where.textOffset;
        for (const t of texts(block)) {
          if (left <= t.data.length) {
            range.setStart(t, left);
            break;
          }
          left -= t.data.length;
        }
      } else if ("end" in where) {
        const all = texts(block);
        const t = all[all.length - 1]!;
        range.setStart(t, t.data.length);
      } else {
        range.setStart(texts(block)[0]!, 0);
      }
      range.collapse(true);
      (document.querySelector(".ProseMirror") as HTMLElement).focus();
      sel.removeAllRanges();
      sel.addRange(range);
    },
    { selector, where },
  );
  await window.waitForTimeout(100);
}

interface CaretInfo {
  block: string;
  /** Visible text of the block before the caret (widgets excluded). */
  before: string;
  /** Visible text of the selection (widgets excluded). */
  selected: string;
  /** Row of the character before the caret. */
  prevTop: number | null;
  top: number | null;
  left: number | null;
  blockLeft: number | null;
}

async function caret(): Promise<CaretInfo> {
  return window.evaluate(() => {
    const sel = window.getSelection()!;
    const node = sel.anchorNode;
    const el =
      node && node.nodeType === 3
        ? node.parentElement
        : (node as HTMLElement | null);
    const block = el?.closest("p, h1, h2, li, pre") as HTMLElement | null;
    const visible = (frag: DocumentFragment) => {
      frag
        .querySelectorAll("[contenteditable='false']")
        .forEach((e) => e.remove());
      return frag.textContent ?? "";
    };
    let before = "";
    if (block && node) {
      const r = document.createRange();
      r.setStart(block, 0);
      r.setEnd(node, sel.anchorOffset);
      before = visible(r.cloneContents());
    }
    let selected = "";
    if (sel.rangeCount && !sel.isCollapsed) {
      selected = visible(sel.getRangeAt(0).cloneContents());
    }
    // Rectangle of the character after the caret (the one before it at the
    // end of a text node): a caret at a soft wrap reports the row above.
    let rect: DOMRect | null = null;
    const fn = sel.focusNode;
    if (fn && fn.nodeType === 3) {
      const t = fn as Text;
      const f = document.createRange();
      if (sel.focusOffset < t.data.length) {
        f.setStart(t, sel.focusOffset);
        f.setEnd(t, sel.focusOffset + 1);
      } else {
        f.setStart(t, Math.max(0, sel.focusOffset - 1));
        f.setEnd(t, sel.focusOffset);
      }
      rect = f.getBoundingClientRect();
    }
    let prevTop: number | null = null;
    if (fn && fn.nodeType === 3 && sel.focusOffset > 0) {
      const g = document.createRange();
      g.setStart(fn, sel.focusOffset - 1);
      g.setEnd(fn, sel.focusOffset);
      prevTop = Math.round(g.getBoundingClientRect().top);
    }
    return {
      prevTop,
      block: block?.textContent ?? "",
      before,
      selected,
      top: rect ? Math.round(rect.top) : null,
      left: rect ? Math.round(rect.left) : null,
      blockLeft: block ? Math.round(block.getBoundingClientRect().left) : null,
    };
  });
}

test.describe("note with chips", () => {
  test.beforeAll(async () => {
    await openNote(NOTE);
    await expect(window.locator(".attach-chip__icon").first()).toBeVisible({
      timeout: 10_000,
    });
    // Let every chip finish inspecting (meta text arrives).
    await expect(window.locator(".attach-chip__meta").first()).toContainText(
      "PDF, ",
      { timeout: 10_000 },
    );
  });

  test("a) Home inside the file name goes to the line start, twice", async () => {
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 3 });
    const start = await caret();
    expect(start.before).toBe("Files: Q1 ");
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
  });

  test("End goes to the line end from inside the name and before the chip", async () => {
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 3 });
    await window.keyboard.press("End");
    let c = await caret();
    expect(c.before).toBe("Files: Q1 report.pdf tail");
    await placeCaret(".ProseMirror p:nth-of-type(1)", { start: true });
    await window.keyboard.press("End");
    c = await caret();
    expect(c.before).toBe("Files: Q1 report.pdf tail");
  });

  test("Home from the end of a line with a chip goes to the line start", async () => {
    await placeCaret(".ProseMirror p:nth-of-type(1)", { end: true });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    // caret just after the chip (before " tail")
    await placeCaret(".ProseMirror p:nth-of-type(1)", { afterChip: 0 });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
  });

  test("Shift+Home and Shift+End select to the line edges", async () => {
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 3 });
    await window.keyboard.press("Shift+Home");
    let c = await caret();
    expect(c.selected).toBe("Files: Q1 ");
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 3 });
    await window.keyboard.press("Shift+End");
    c = await caret();
    expect(c.selected).toBe("report.pdf tail");
  });

  test("Ctrl+Home and Ctrl+End still go to the document edges", async () => {
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 3 });
    await window.keyboard.press("Control+Home");
    expect((await caret()).block).toBe("Home key");
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 3 });
    await window.keyboard.press("Control+End");
    const c = await caret();
    expect(c.block).toBe("Last line plain.");
    expect(c.before).toBe("Last line plain.");
  });

  test("arrow keys step across the chip", async () => {
    await placeCaret(".ProseMirror p:nth-of-type(1)", { beforeChip: 0 });
    await window.keyboard.press("ArrowRight");
    expect((await caret()).before).toBe("Files: Q");
    await placeCaret(".ProseMirror p:nth-of-type(1)", { afterChip: 0 });
    await window.keyboard.press("ArrowLeft");
    expect((await caret()).before).toBe("Files: Q1 report.pd");
    await window.keyboard.press("ArrowRight");
    await window.keyboard.press("ArrowRight");
    expect((await caret()).before).toBe("Files: Q1 report.pdf ");
  });

  test("Up and Down move through a line with a chip", async () => {
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 2 });
    await window.keyboard.press("ArrowDown");
    expect((await caret()).block).toContain("starts the line");
    await window.keyboard.press("ArrowUp");
    expect((await caret()).block).toContain("Files: ");
  });

  test("chip at the very start of a line", async () => {
    const p = ".ProseMirror p:nth-of-type(2)";
    await placeCaret(p, { inName: 4 });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    await window.keyboard.press("End");
    expect((await caret()).before).toBe("Q1 report.pdf starts the line");
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
  });

  test("chip at the very end of a line", async () => {
    const p = ".ProseMirror p:nth-of-type(3)";
    await placeCaret(p, { inName: 4 });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    await placeCaret(p, { inName: 4 });
    await window.keyboard.press("End");
    expect((await caret()).before).toBe("ends the line Q1 report.pdf");
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
  });

  test("two chips on one line", async () => {
    const p = ".ProseMirror p:nth-of-type(4)";
    await placeCaret(p, { inName: 3, chip: 1 });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    await placeCaret(p, { inName: 3, chip: 0 });
    await window.keyboard.press("End");
    expect((await caret()).before).toBe(
      "two Q1 report.pdf and Q2 plan.pdf here",
    );
  });

  test("chip inside a nested bullet and a task item", async () => {
    const nested = ".ProseMirror li p||nested ";
    await placeCaret(nested, { inName: 3 });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    await window.keyboard.press("End");
    expect((await caret()).before).toBe("nested Q1 report.pdf item");
    const task = ".ProseMirror li p||task with";
    await placeCaret(task, { inName: 3 });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    await window.keyboard.press("End");
    expect((await caret()).before).toBe("task with Q1 report.pdf inside");
  });

  test("long file name (truncated chip): Home and End go to the line edges", async () => {
    const p = ".ProseMirror p||before A very";
    await placeCaret(p, { inName: 10 });
    await window.keyboard.press("Home");
    expect((await caret()).before).toBe("");
    await placeCaret(p, { inName: 10 });
    await window.keyboard.press("End");
    expect((await caret()).before).toBe(
      "before A very long attachment file name for the quarterly report 2026.pdf after",
    );
    await placeCaret(p, { inName: 10 });
    await window.keyboard.press("Shift+Home");
    expect((await caret()).selected).toBe("before A very lon");
    await placeCaret(p, { inName: 10 });
    await window.keyboard.press("Shift+End");
    expect((await caret()).selected).toBe(
      "g attachment file name for the quarterly report 2026.pdf after",
    );
    await window.keyboard.press("Control+Home");
    expect((await caret()).block).toBe("Home key");
  });

  test("long file name chip looks like a normal chip: same baseline, gap and height", async () => {
    const measure = () =>
      window.evaluate(() => {
        const ps = Array.from(document.querySelectorAll(".ProseMirror p"));
        const one = (text: string) => {
          const p = ps.find((e) =>
            (e.textContent ?? "").includes(text),
          ) as HTMLElement;
          const a = p.querySelector("a") as HTMLElement;
          const name = p.querySelector(".attach-chip__name") as HTMLElement;
          const meta = p.querySelector(".attach-chip__meta") as HTMLElement;
          const svg = p.querySelector(".attach-chip__icon svg") as Element;
          const range = document.createRange();
          range.selectNodeContents(name);
          const chip = a.getClientRects()[0]!;
          return {
            // Glyph line box of the name and of the size text, from the chip top.
            nameBottom: range.getBoundingClientRect().bottom - chip.top,
            metaBottom: meta.getBoundingClientRect().bottom - chip.top,
            iconTop: svg.getBoundingClientRect().top - chip.top,
            gap:
              meta.getBoundingClientRect().left -
              name.getBoundingClientRect().right,
            chipHeight: chip.height,
            paragraphHeight: p.getBoundingClientRect().height,
          };
        };
        return { normal: one("Files:"), long: one("before A very") };
      });
    const m = await measure();
    for (const k of Object.keys(m.normal) as (keyof typeof m.normal)[]) {
      expect(
        Math.abs(m.long[k] - m.normal[k]),
        `${k}: ${JSON.stringify(m)}`,
      ).toBeLessThanOrEqual(1);
    }
    // Hovering shows the folder button; the long chip must not move or grow taller.
    await window.locator(".ProseMirror p a", { hasText: "very long" }).hover();
    await window.waitForTimeout(400);
    const h = await measure();
    for (const k of Object.keys(h.normal) as (keyof typeof h.normal)[]) {
      expect(
        Math.abs(h.long[k] - h.normal[k]),
        `hover ${k}: ${JSON.stringify(h)}`,
      ).toBeLessThanOrEqual(1);
    }
    await window.mouse.move(2, 2);
  });

  test("wrapped paragraph: Home goes to the start of the visual line", async () => {
    const p = ".ProseMirror p||This is a long paragraph";
    const chipTop = await window.evaluate(() => {
      const block = Array.from(
        document.querySelectorAll(".ProseMirror p"),
      ).find((e) =>
        (e.textContent ?? "").includes("This is a long paragraph"),
      )!;
      const r = block.getBoundingClientRect();
      const c = block
        .querySelector(".attach-chip__name")!
        .getBoundingClientRect();
      return { top: r.top, chip: c.top, height: r.height };
    });
    expect(chipTop.chip - chipTop.top).toBeGreaterThan(20);

    // Native behaviour reference: a plain wrapped paragraph with no chip is
    // approximated by checking that Home lands on the same visual row (same
    // caret top) as the left edge of the chip's line.
    await placeCaret(p, { inName: 5 });
    const here = await caret();
    await window.keyboard.press("Home");
    const home = await caret();
    expect(home.before.length).toBeGreaterThan(0);
    expect(home.before.length).toBeLessThan(here.before.length);
    // Same visual row as before the key press (line start, not paragraph start).
    expect(Math.abs((home.top ?? 0) - (here.top ?? 0))).toBeLessThan(6);
    // ...and at the left edge of the paragraph.
    expect(Math.abs((home.left ?? 0) - (home.blockLeft ?? 0))).toBeLessThan(3);
    // And pressing End stays on that row too, ending after the visual line.
    await window.keyboard.press("End");
    const end = await caret();
    expect(Math.abs((end.prevTop ?? 0) - (here.top ?? 0))).toBeLessThan(6);
    expect(end.before.length).toBeGreaterThan(here.before.length - 1);
  });

  test("hovering a chip shows the real file path, even after the label is edited", async () => {
    const bar = window.locator(".link-url-preview");
    const chip = window.locator(".ProseMirror p:nth-of-type(1) a").first();
    const real = "note-md-images/files/Q1 report.pdf";
    const hint = "Ctrl+Click to open  ·  Alt+Enter to show in folder";

    await chip.locator(".attach-chip__name").hover();
    await expect(bar).toHaveText(`${real}  ·  ${hint}`);

    // Over the size text and the folder button the bar stays.
    await chip.locator(".attach-chip__meta").hover();
    await expect(bar).toContainText(real);

    // Plain text: the bar goes away.
    await window.locator(".ProseMirror p", { hasText: "Last line" }).hover();
    await expect(bar).toHaveCount(0);

    // Edit the label so it no longer matches the file.
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 3 });
    await window.keyboard.type("ZZ");
    await expect(chip).toContainText("Q1 ZZreport.pdf");
    await window.mouse.move(2, 2);
    await chip.locator(".attach-chip__name").hover();
    await expect(bar).toContainText(real);
    await expect(bar).toContainText(hint);
    await expect(bar).not.toContainText("ZZ");

    // Put the label back so the note is as it was for the tests after this.
    await placeCaret(".ProseMirror p:nth-of-type(1)", { inName: 5 });
    await window.keyboard.press("Backspace");
    await window.keyboard.press("Backspace");
    await expect(chip).toContainText("Q1 report.pdf");
    // Save so switching notes does not stop to ask about unsaved changes.
    await window.keyboard.press("Control+s");
    await expect(window.locator(".titlebar-dirty")).toHaveCount(0);

    await window.mouse.move(2, 2);
  });
});

test.describe("fresh attach", () => {
  test("b) Home right after attaching goes to the line start", async () => {
    await openNote("fresh.md");
    await window.locator(".ProseMirror p").last().click();
    await window.keyboard.press("End");
    await app.evaluate(
      ({ dialog }, p) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (dialog as any).showOpenDialog = async () => ({
          canceled: false,
          filePaths: [p],
        });
      },
      path.join(sourceDir, "Fresh file.pdf"),
    );
    await window.locator('button[aria-label="Attach file"]').click();
    await expect(window.locator(".attach-chip__name")).toHaveText(
      "Fresh file.pdf",
    );
    await window.keyboard.press("Home");
    const after = await caret();
    expect(after.block).toContain("Some words");
    expect(after.before).toBe("");
  });
});
