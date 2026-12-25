// Notes whose name has parentheses (`uat (copy).md`, which Save As and Duplicate
// both suggest). Milkdown writes their links with escaped parentheses, e.g.
// `![a](./uat%20\(copy\)-md-images/large.png)`; the whole URL must be read:
//
//  - open: the pictures load and the attachment shows as a chip;
//  - Save As to another folder, Do not copy: the links are written as they were
//    (as for any note), with no pennivo-file: URL and no absolute path;
//  - Save As to another folder, Copy files: the links point at the new note's
//    folder with parentheses escaped, and the files are copied.
//
// dialog.showMessageBox and dialog.showSaveDialog are replaced with recorders.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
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

async function openNote(dir: string, name: string) {
  const p = path.join(dir, name).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toHaveText(
    name.replace(/\.md$/, ""),
    { timeout: 15_000 },
  );
}

/** The link form Milkdown writes for a note folder with parentheses. */
const esc = (s: string) => s.replace(/ /g, "%20").replace(/[()]/g, "\\$&");

/**
 * A note with two pictures (one with parentheses in its file name) and an
 * attachment with parentheses in its file name, written the way Milkdown does.
 */
async function seed(stem: string): Promise<{ note: string; folder: string }> {
  const note = path.join(workspaceDir, `${stem}.md`);
  const folder = path.join(
    workspaceDir,
    `${stem.replace(/\./g, "-")}-md-images`,
  );
  const url = esc(path.basename(folder));
  await mkdir(path.join(folder, "files"), { recursive: true });
  await writeFile(path.join(folder, "large.png"), PNG);
  await writeFile(path.join(folder, "photo (1).png"), PNG);
  await writeFile(
    path.join(folder, "files", "report (final).pdf"),
    Buffer.alloc(300, 1),
  );
  await writeFile(
    note,
    `# ${stem}\n\n![Large grid](./${url}/large.png)\n\n` +
      `![Photo](./${url}/photo%20\\(1\\).png)\n\n` +
      `See [report (final).pdf](./${url}/files/report%20\\(final\\).pdf).\n`,
    "utf-8",
  );
  return { note, folder };
}

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-paren-ws-"));
  destDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-paren-dest-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-paren-ud-"));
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

async function expectPicturesLoad(folderName: string) {
  const imgs = window.locator(`.ProseMirror img[src*="${folderName}"]`);
  await expect(imgs).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    await expect
      .poll(() =>
        imgs.nth(i).evaluate((el: HTMLImageElement) => el.naturalWidth),
      )
      .toBeGreaterThan(0);
  }
}

test.describe("a note named with parentheses", () => {
  test("opens with pictures and an attachment chip; Save As, Do not copy, then Copy files", async () => {
    test.setTimeout(120_000);
    const { note } = await seed("uat (copy)");
    await openNote(workspaceDir, "uat (copy).md");
    await expectPicturesLoad("uat%20(copy)-md-images");
    await expect(chips()).toHaveCount(1);
    await expect(chips().first().locator(".attach-chip__meta")).toContainText(
      "PDF",
    );

    // Do not copy, another folder: the links are written as they were.
    await answer(1);
    const plain = path.join(destDir, "plain (copy).md");
    await saveAs(plain);
    expect((await prompts())[0].message).toBe(
      "Copy this note's images and attached files to the new note?",
    );
    const kept = await readFile(plain, "utf-8");
    expect(kept).toContain("(./uat%20\\(copy\\)-md-images/large.png)");
    expect(kept).toContain(
      "(./uat%20\\(copy\\)-md-images/photo%20\\(1\\).png)",
    );
    expect(kept).toContain(
      "(./uat%20\\(copy\\)-md-images/files/report%20\\(final\\).pdf)",
    );
    expect(kept).not.toContain("pennivo-file");
    expect(kept).not.toContain(workspaceDir.replace(/\\/g, "/"));
    expect(await exists(path.join(destDir, "plain (copy)-md-images"))).toBe(
      false,
    );

    // Copy files, another folder: links point at the new note's folder.
    await openNote(workspaceDir, "uat (copy).md");
    await resetPrompts();
    await answer(0);
    const copied = path.join(destDir, "copied (copy).md");
    await saveAs(copied);
    const text = await readFile(copied, "utf-8");
    expect(text).toContain("(./copied%20\\(copy\\)-md-images/large.png)");
    expect(text).toContain(
      "(./copied%20\\(copy\\)-md-images/photo%20\\(1\\).png)",
    );
    expect(text).toContain(
      "./copied%20%28copy%29-md-images/files/report%20%28final%29.pdf",
    );
    expect(text).not.toContain("uat%20");
    const newFolder = path.join(destDir, "copied (copy)-md-images");
    expect(await exists(path.join(newFolder, "large.png"))).toBe(true);
    expect(await exists(path.join(newFolder, "photo (1).png"))).toBe(true);
    expect(
      await exists(path.join(newFolder, "files", "report (final).pdf")),
    ).toBe(true);
    // The original note is untouched.
    expect(await readFile(note, "utf-8")).toContain(
      "(./uat%20\\(copy\\)-md-images/large.png)",
    );

    // The open note is the copy: its pictures load from the new folder.
    await expectPicturesLoad("copied%20(copy)-md-images");
    await expect(chips()).toHaveCount(1);
  });
});
