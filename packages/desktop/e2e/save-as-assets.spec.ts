// Save As and the asset folder (`<note>-md-images/`), through the real app:
//
//  - Save As to another folder with Copy: images and attached files are
//    copied, both kinds of link are rewritten, and the open editor shows the
//    images from the NEW folder.
//  - Save As into the SAME folder, then opening the new note, must never take
//    the original note's folder (the self-heal used to rename it). Covered for
//    Copy, Do not copy, and a note with images only.
//  - The self-heal still repairs a note renamed outside the app.
//
// dialog.showMessageBox and dialog.showSaveDialog are replaced with recorders.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rename,
  rm,
  access,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let destDir: string;
let userDataDir: string;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

type Prompt = { message: string; detail?: string };
const prompts = (): Promise<Prompt[]> =>
  app.evaluate(() => (globalThis as any).__prompts as Prompt[]);
const resetPrompts = () =>
  app.evaluate(() => {
    (globalThis as any).__prompts = [];
  });
const answer = (response: number) =>
  app.evaluate((_e, r) => {
    (globalThis as any).__answer = r;
  }, response);
const stubSaveDialog = (filePath: string) =>
  app.evaluate(({ dialog }, p) => {
    (dialog as any).showSaveDialog = async () => ({
      canceled: false,
      filePath: p,
    });
  }, filePath);

async function saveAs(target: string): Promise<void> {
  await stubSaveDialog(target);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send("menu:save-as");
  });
  await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);
}

async function openNote(dir: string, name: string, heading?: string) {
  const p = path.join(dir, name).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toHaveText(
    heading ?? name.replace(/\.md$/, ""),
    { timeout: 15_000 },
  );
}

/** A note with an image and (optionally) attached files. */
async function seed(
  stem: string,
  opts: { attachments: boolean; dir?: string },
): Promise<{ note: string; folder: string; content: string }> {
  const dir = opts.dir ?? workspaceDir;
  const note = path.join(dir, `${stem}.md`);
  const folder = path.join(dir, `${stem}-md-images`);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "image-1.png"), PNG);
  await writeFile(path.join(folder, "my pic.png"), PNG);
  let content =
    `# ${stem}\n\n![pic](./${stem}-md-images/image-1.png)\n\n` +
    `![spaced](./${stem}-md-images/my%20pic.png)\n`;
  if (opts.attachments) {
    await mkdir(path.join(folder, "files"), { recursive: true });
    await writeFile(
      path.join(folder, "files", "doc.pdf"),
      Buffer.alloc(300, 1),
    );
    content += `\nSee [doc.pdf](./${stem}-md-images/files/doc.pdf).\n`;
  }
  await writeFile(note, content, "utf-8");
  return { note, folder, content };
}

async function listing(folder: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(folder, { withFileTypes: true })) {
    if (e.isDirectory()) {
      for (const c of await readdir(path.join(folder, e.name))) {
        out.push(`${e.name}/${c}`);
      }
    } else {
      out.push(e.name);
    }
  }
  return out.sort();
}

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-sai-ws-"));
  destDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-sai-dest-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-sai-ud-"));
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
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
  await app.evaluate(({ dialog, shell }) => {
    (globalThis as any).__prompts = [];
    (globalThis as any).__answer = 0;
    (dialog as any).showMessageBox = async (...a: unknown[]) => {
      (globalThis as any).__prompts.push(a[a.length - 1]);
      return { response: (globalThis as any).__answer, checkboxChecked: false };
    };
    (shell as any).showItemInFolder = () => undefined;
  });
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
  for (const d of [workspaceDir, destDir, userDataDir]) {
    if (d) await rm(d, { recursive: true, force: true });
  }
});

test.beforeEach(async () => {
  await resetPrompts();
  await answer(0);
});

const chips = () =>
  window.locator(".ProseMirror a", {
    has: window.locator(".attach-chip__icon"),
  });

test.describe("Save As to another folder copies the images", () => {
  test("Copy: images and files copied, links rewritten, editor shows the new folder's images, original untouched", async () => {
    test.setTimeout(90_000);
    const { note, folder, content } = await seed("dest1", {
      attachments: true,
    });
    await openNote(workspaceDir, "dest1.md");
    await expect(
      window.locator('.ProseMirror img[src*="-md-images"]'),
    ).toHaveCount(2);
    const target = path.join(destDir, "dest1-copy.md");
    await saveAs(target);

    const asked = await prompts();
    expect(asked).toHaveLength(1);
    expect(asked[0].message).toBe(
      "Copy this note's images and attached files to the new note?",
    );

    const saved = await readFile(target, "utf-8");
    expect(saved).toContain("(./dest1-copy-md-images/image-1.png)");
    expect(saved).toContain("(./dest1-copy-md-images/my%20pic.png)");
    expect(saved).toContain("(./dest1-copy-md-images/files/doc.pdf)");
    expect(saved).not.toContain("dest1-md-images");
    expect(await listing(path.join(destDir, "dest1-copy-md-images"))).toEqual([
      "files/doc.pdf",
      "image-1.png",
      "my pic.png",
    ]);
    // Original: note and folder byte-for-byte.
    expect(await readFile(note, "utf-8")).toBe(content);
    expect(await listing(folder)).toEqual([
      "files/doc.pdf",
      "image-1.png",
      "my pic.png",
    ]);

    // The editor shows the images from the NEW folder, and they load.
    const imgs = window.locator('.ProseMirror img[src*="-md-images"]');
    await expect(imgs).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      const src = decodeURIComponent(
        (await imgs.nth(i).getAttribute("src")) ?? "",
      );
      expect(src).toContain("dest1-copy-md-images");
      expect(src).not.toContain("dest1-md-images");
      await expect
        .poll(() =>
          imgs.nth(i).evaluate((el: HTMLImageElement) => el.naturalWidth),
        )
        .toBeGreaterThan(0);
    }
    await expect(chips()).toHaveCount(1);
    await expect(chips().first().locator(".attach-chip__meta")).toContainText(
      "PDF",
    );
    // Clean: no unsaved changes after the Save As.
    await resetPrompts();
    await writeFile(path.join(workspaceDir, "after-dest.md"), "# after-dest\n");
    await openNote(workspaceDir, "after-dest.md");
    expect(await prompts()).toHaveLength(0);
  });

  test("Do not copy: markdown only", async () => {
    test.setTimeout(90_000);
    await seed("dest2", { attachments: false });
    await openNote(workspaceDir, "dest2.md");
    await answer(1);
    const target = path.join(destDir, "dest2-copy.md");
    await saveAs(target);
    expect((await prompts())[0].message).toBe(
      "Copy this note's images to the new note?",
    );
    expect(await exists(path.join(destDir, "dest2-copy-md-images"))).toBe(
      false,
    );
    expect(await readFile(target, "utf-8")).toContain(
      "(./dest2-md-images/image-1.png)",
    );
  });

  test("Cancel: nothing written", async () => {
    test.setTimeout(90_000);
    await seed("dest3", { attachments: false });
    await openNote(workspaceDir, "dest3.md");
    await answer(2);
    const target = path.join(destDir, "dest3-copy.md");
    await stubSaveDialog(target);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.send("menu:save-as");
    });
    await expect.poll(async () => (await prompts()).length).toBe(1);
    await window.waitForTimeout(600);
    expect(await exists(target)).toBe(false);
    expect(await exists(path.join(destDir, "dest3-copy-md-images"))).toBe(
      false,
    );
  });

  test("a note without images or attachments saves with no question", async () => {
    test.setTimeout(90_000);
    await writeFile(path.join(workspaceDir, "dest4.md"), "# dest4\n\nplain\n");
    await openNote(workspaceDir, "dest4.md");
    await saveAs(path.join(destDir, "dest4-copy.md"));
    expect(await prompts()).toHaveLength(0);
  });

  test("an image link to another folder or the web is not touched", async () => {
    test.setTimeout(90_000);
    const { folder } = await seed("dest5", { attachments: false });
    await mkdir(path.join(workspaceDir, "pics"), { recursive: true });
    await writeFile(path.join(workspaceDir, "pics", "x.png"), PNG);
    const note = path.join(workspaceDir, "dest5.md");
    await writeFile(
      note,
      `# dest5\n\n![a](./dest5-md-images/image-1.png)\n\n![b](./pics/x.png)\n\n![c](https://example.com/dest5-md-images/image-1.png)\n`,
    );
    void folder;
    await openNote(workspaceDir, "dest5.md");
    const target = path.join(destDir, "dest5-copy.md");
    await saveAs(target);
    const saved = await readFile(target, "utf-8");
    expect(saved).toContain("(./dest5-copy-md-images/image-1.png)");
    expect(saved).toContain("(./pics/x.png)");
    expect(saved).toContain(
      "(https://example.com/dest5-md-images/image-1.png)",
    );
  });
});

test.describe("Save As into the same folder never takes the original's folder", () => {
  for (const [label, response, attachments] of [
    ["Copy", 0, true],
    ["Do not copy", 1, true],
    ["images only, Do not copy", 1, false],
    ["images only, Copy", 0, false],
  ] as const) {
    test(`${label}: both notes keep their images and attached files after reopening`, async () => {
      test.setTimeout(120_000);
      const stem = `same-${label.replace(/[^a-z]+/gi, "-").toLowerCase()}`;
      const { note, folder, content } = await seed(stem, { attachments });
      const before = await listing(folder);
      await openNote(workspaceDir, `${stem}.md`);
      await answer(response);
      const target = path.join(workspaceDir, `${stem}-copy.md`);
      await saveAs(target);

      // The copy is the open note now. Open the original, then the copy from
      // the sidebar (that is what runs the self-heal), then the original again.
      await openNote(workspaceDir, `${stem}.md`);
      await openNote(workspaceDir, `${stem}-copy.md`, stem);
      await window.waitForTimeout(500);
      await openNote(workspaceDir, `${stem}.md`);
      await window.waitForTimeout(500);

      // The original is exactly as it was, folder included.
      expect(await readFile(note, "utf-8")).toBe(content);
      expect(await listing(folder)).toEqual(before);
      await expect(
        window.locator('.ProseMirror img[src*="-md-images"]'),
      ).toHaveCount(2);
      const imgs = window.locator('.ProseMirror img[src*="-md-images"]');
      for (let i = 0; i < 2; i++) {
        await expect
          .poll(() =>
            imgs.nth(i).evaluate((el: HTMLImageElement) => el.naturalWidth),
          )
          .toBeGreaterThan(0);
      }
      if (attachments) {
        await expect(chips()).toHaveCount(1);
        await expect(
          chips().first().locator(".attach-chip__meta"),
        ).toContainText("PDF", { timeout: 10_000 });
      }

      const copyFolder = path.join(workspaceDir, `${stem}-copy-md-images`);
      const copyContent = await readFile(target, "utf-8");
      if (response === 0) {
        // Copy: the new note has its own folder, with its own copies.
        expect(await listing(copyFolder)).toEqual(before);
        expect(copyContent).toContain(`(./${stem}-copy-md-images/image-1.png)`);
        expect(copyContent).not.toContain(`(./${stem}-md-images/`);
      } else {
        // Do not copy: markdown only. It still points at the original's
        // folder, and nothing was moved to a folder of its own.
        expect(await exists(copyFolder)).toBe(false);
        expect(copyContent).toContain(`(./${stem}-md-images/image-1.png)`);
      }
      // The new note still shows its images when reopened.
      await openNote(workspaceDir, `${stem}-copy.md`, stem);
      await expect(
        window.locator('.ProseMirror img[src*="-md-images"]'),
      ).toHaveCount(2);
      for (let i = 0; i < 2; i++) {
        await expect
          .poll(() =>
            imgs.nth(i).evaluate((el: HTMLImageElement) => el.naturalWidth),
          )
          .toBeGreaterThan(0);
      }
    });
  }
});

test.describe("the self-heal still repairs a renamed note", () => {
  test("a note renamed outside the app gets its orphaned folder back", async () => {
    test.setTimeout(90_000);
    const { folder } = await seed("heal-old", { attachments: true });
    // Rename the note outside the app: the old-named folder is now an orphan.
    await rename(
      path.join(workspaceDir, "heal-old.md"),
      path.join(workspaceDir, "heal-new.md"),
    );
    await expect(
      window.locator(
        `[data-path="${path.join(workspaceDir, "heal-new.md").replace(/\\/g, "/")}"]`,
      ),
    ).toBeVisible({ timeout: 10_000 });
    await window
      .locator(
        `[data-path="${path.join(workspaceDir, "heal-new.md").replace(/\\/g, "/")}"]`,
      )
      .click();
    await expect(window.locator(".ProseMirror")).toContainText("heal-old", {
      timeout: 15_000,
    });
    const newFolder = path.join(workspaceDir, "heal-new-md-images");
    await expect.poll(() => exists(newFolder), { timeout: 10_000 }).toBe(true);
    expect(await exists(folder)).toBe(false);
    expect(await listing(newFolder)).toEqual([
      "files/doc.pdf",
      "image-1.png",
      "my pic.png",
    ]);
    const healed = await readFile(
      path.join(workspaceDir, "heal-new.md"),
      "utf-8",
    );
    expect(healed).toContain("(./heal-new-md-images/image-1.png)");
    expect(healed).toContain("(./heal-new-md-images/files/doc.pdf)");
    expect(healed).not.toContain("heal-old-md-images");
  });

  test("the files/ folder merges when the new name already has a folder", async () => {
    test.setTimeout(90_000);
    await seed("merge-old", { attachments: true });
    await mkdir(path.join(workspaceDir, "merge-new-md-images", "files"), {
      recursive: true,
    });
    await writeFile(
      path.join(workspaceDir, "merge-new-md-images", "files", "kept.pdf"),
      "kept",
    );
    await rename(
      path.join(workspaceDir, "merge-old.md"),
      path.join(workspaceDir, "merge-new.md"),
    );
    const sel = `[data-path="${path.join(workspaceDir, "merge-new.md").replace(/\\/g, "/")}"]`;
    await expect(window.locator(sel)).toBeVisible({ timeout: 10_000 });
    await window.locator(sel).click();
    await expect(window.locator(".ProseMirror")).toContainText("merge-old", {
      timeout: 15_000,
    });
    await expect
      .poll(() => listing(path.join(workspaceDir, "merge-new-md-images")), {
        timeout: 10_000,
      })
      .toEqual([
        "files/doc.pdf",
        "files/kept.pdf",
        "image-1.png",
        "my pic.png",
      ]);
    expect(await exists(path.join(workspaceDir, "merge-old-md-images"))).toBe(
      false,
    );
  });
});

test.describe("Save As without copying leaves the editor matching the new note", () => {
  const dirtyDot = () => window.locator(".titlebar-dirty");

  async function expectImages(
    stem: string,
    where: "missing" | "loading",
    folder?: string,
  ) {
    const imgs = window.locator(`.ProseMirror img[src*="${stem}-md-images"]`);
    await expect(imgs).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      if (folder) {
        const src = decodeURIComponent(
          (await imgs.nth(i).getAttribute("src")) ?? "",
        );
        expect(src.replace(/\\/g, "/")).toContain(folder.replace(/\\/g, "/"));
      }
      await expect
        .poll(() =>
          imgs
            .nth(i)
            .evaluate((el: HTMLImageElement) =>
              el.complete ? el.naturalWidth : -1,
            ),
        )
        [where === "missing" ? "toBe" : "toBeGreaterThan"](0);
    }
  }

  async function editHeading() {
    await window.locator(".ProseMirror h1").click();
    await window.keyboard.press("End");
    await window.keyboard.type(" more");
  }

  test("different folder, Do not copy: image shows as missing, not dirty, Ctrl+S keeps the link relative", async () => {
    test.setTimeout(90_000);
    await seed("nc1", { attachments: false });
    await openNote(workspaceDir, "nc1.md");
    await answer(1);
    const target = path.join(destDir, "nc1-copy.md");
    await saveAs(target);
    expect(await readFile(target, "utf-8")).toContain(
      "(./nc1-md-images/image-1.png)",
    );
    // The editor shows the new note as a fresh open would: the links no longer
    // resolve, so the images are missing, and nothing is unsaved.
    await expectImages("nc1", "missing", destDir);
    await window.waitForTimeout(500);
    await expect(dirtyDot()).toHaveCount(0);

    await editHeading();
    await window.keyboard.press("Control+s");
    await expect.poll(() => readFile(target, "utf-8")).toContain("# nc1 more");
    const saved = await readFile(target, "utf-8");
    expect(saved).not.toContain("pennivo-file");
    expect(saved).toContain("(./nc1-md-images/image-1.png)");
    expect(saved).toContain("(./nc1-md-images/my%20pic.png)");
    expect(saved).not.toContain(workspaceDir.replace(/\\/g, "/"));
  });

  test("different folder, Do not copy: autosave keeps the link relative", async () => {
    test.setTimeout(90_000);
    await seed("nc2", { attachments: false });
    await openNote(workspaceDir, "nc2.md");
    await answer(1);
    const target = path.join(destDir, "nc2-copy.md");
    await saveAs(target);
    await expectImages("nc2", "missing", destDir);
    await editHeading();
    // No Ctrl+S: the autosave timer writes it.
    await expect
      .poll(() => readFile(target, "utf-8"), { timeout: 20_000 })
      .toContain("more");
    const saved = await readFile(target, "utf-8");
    expect(saved).not.toContain("pennivo-file");
    expect(saved).toContain("(./nc2-md-images/image-1.png)");
    expect(saved).toContain("(./nc2-md-images/my%20pic.png)");
  });

  test("same folder, Do not copy: the images still show and the links stay relative", async () => {
    test.setTimeout(90_000);
    await seed("nc3", { attachments: false });
    await openNote(workspaceDir, "nc3.md");
    await answer(1);
    const target = path.join(workspaceDir, "nc3-copy.md");
    await saveAs(target);
    await expectImages("nc3", "loading", workspaceDir);
    await expect(dirtyDot()).toHaveCount(0);
    await editHeading();
    await window.keyboard.press("Control+s");
    await expect.poll(() => readFile(target, "utf-8")).toContain("more");
    const saved = await readFile(target, "utf-8");
    expect(saved).not.toContain("pennivo-file");
    expect(saved).toContain("(./nc3-md-images/image-1.png)");
    await expectImages("nc3", "loading");
  });

  test("a note with no images or attachments: Save As elsewhere, edit, save", async () => {
    test.setTimeout(90_000);
    await writeFile(path.join(workspaceDir, "nc4.md"), "# nc4\n\nplain\n");
    await openNote(workspaceDir, "nc4.md");
    const target = path.join(destDir, "nc4-copy.md");
    await saveAs(target);
    expect(await prompts()).toHaveLength(0);
    await window.waitForTimeout(500);
    await expect(dirtyDot()).toHaveCount(0);
    await editHeading();
    await window.keyboard.press("Control+s");
    await expect.poll(() => readFile(target, "utf-8")).toContain("# nc4 more");
    expect(await readFile(target, "utf-8")).not.toContain("pennivo-file");
  });

  test("images and attached files, Do not copy: nothing written but relative links", async () => {
    test.setTimeout(90_000);
    await seed("nc5", { attachments: true });
    await openNote(workspaceDir, "nc5.md");
    await answer(1);
    const target = path.join(destDir, "nc5-copy.md");
    await saveAs(target);
    expect((await prompts())[0].message).toBe(
      "Copy this note's images and attached files to the new note?",
    );
    await expectImages("nc5", "missing", destDir);
    await window.waitForTimeout(500);
    await expect(dirtyDot()).toHaveCount(0);
    await editHeading();
    await window.keyboard.press("Control+s");
    await expect.poll(() => readFile(target, "utf-8")).toContain("more");
    const saved = await readFile(target, "utf-8");
    expect(saved).not.toContain("pennivo-file");
    expect(saved).toContain("(./nc5-md-images/image-1.png)");
    expect(saved).toContain("(./nc5-md-images/my%20pic.png)");
    expect(saved).toContain("(./nc5-md-images/files/doc.pdf)");
    expect(await exists(path.join(destDir, "nc5-md-images"))).toBe(false);
    expect(await exists(path.join(destDir, "nc5-copy-md-images"))).toBe(false);
  });
});
