// Attach a file to a note, as a user does it: toolbar button, chip in the
// editor, rename and refusal toasts, Show in folder, the missing state after
// the file is deleted, and exports that print the file name as plain text.
// dialog.showOpenDialog, shell.showItemInFolder and shell.openExternal are
// replaced with recorders so no dialog or Explorer window opens.
//
// Screenshots of the chip go to PENNIVO_CHIP_SHOTS (when set) for review.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
const SHOTS = process.env.PENNIVO_CHIP_SHOTS ?? "";

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let sourceDir: string;
let userDataDir: string;

const NOTE = "note.md";
const FOLDER = "note-md-images";
const PDF_NAME = "Q1 report.pdf";
const PDF_BYTES = 2_516_582; // shows as "2.4 MB"

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-attui-ws-"));
  sourceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-attui-src-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-attui-ud-"));
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
  await writeFile(
    path.join(workspaceDir, NOTE),
    "# Interview notes\n\nThe numbers are in the file below, check before the edit.\n",
    "utf-8",
  );
  await writeFile(
    path.join(workspaceDir, "other.md"),
    "# Other\n\nNothing attached here.\n",
    "utf-8",
  );
  await writeFile(path.join(sourceDir, PDF_NAME), Buffer.alloc(PDF_BYTES, 1));
  await writeFile(path.join(sourceDir, "setup.exe"), "MZ");
  if (SHOTS) await mkdir(SHOTS, { recursive: true });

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
  await app.evaluate(({ shell }) => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    (globalThis as any).__revealed = [];
    (globalThis as any).__opened = [];
    shell.showItemInFolder = (p: string) => {
      (globalThis as any).__revealed.push(p);
    };
    shell.openExternal = async (u: string) => {
      (globalThis as any).__opened.push(u);
    };
    shell.openPath = async (p: string) => {
      (globalThis as any).__opened.push(p);
      return "";
    };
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
  for (const d of [workspaceDir, sourceDir, userDataDir]) {
    if (d) await rm(d, { recursive: true, force: true });
  }
});

/** The next file dialog "picks" this file. */
async function stubPick(filePath: string) {
  await app.evaluate(({ dialog }, p) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (dialog as any).showOpenDialog = async () => ({
      canceled: false,
      filePaths: [p],
    });
  }, filePath);
}

async function openNote(name: string) {
  const p = path.join(workspaceDir, name).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toBeVisible();
}

async function setTheme(theme: "light" | "dark") {
  const current = () =>
    window.evaluate(() => document.documentElement.getAttribute("data-theme"));
  if ((await current()) !== theme) {
    await window.locator('button[aria-label="Toggle theme"]').click();
    await expect.poll(current).toBe(theme);
  }
}

async function shot(name: string) {
  if (!SHOTS) return;
  const para = window.locator(".ProseMirror p", { has: window.locator("a") });
  // Capture from the main process: a Playwright screenshot drops :hover.
  const box = await para.first().boundingBox();
  if (!box) return;
  const rect = {
    x: Math.round(Math.max(0, box.x - 8)),
    y: Math.round(Math.max(0, box.y - 8)),
    width: Math.round(box.width + 16),
    height: Math.round(box.height + 56),
  };
  const b64 = await app.evaluate(async ({ BrowserWindow }, r) => {
    const img =
      await BrowserWindow.getAllWindows()[0]!.webContents.capturePage(r);
    return img.toPNG().toString("base64");
  }, rect);
  await writeFile(path.join(SHOTS, name), Buffer.from(b64, "base64"));
}

test("toolbar attach, chip, toasts, folder button, exports, missing file", async () => {
  test.setTimeout(180_000);
  const notePath = path.join(workspaceDir, NOTE);
  const filesDir = path.join(workspaceDir, FOLDER, "files");
  await openNote(NOTE);
  await setTheme("light");

  // --- Attach with the toolbar button ---
  await stubPick(path.join(sourceDir, PDF_NAME));
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.locator('button[aria-label="Attach file"]').click();

  const chip = window.locator(".ProseMirror a", {
    has: window.locator(".attach-chip__icon"),
  });
  await expect(chip).toHaveCount(1);
  await expect(chip.locator(".attach-chip__name")).toHaveText(PDF_NAME);
  await expect(chip.locator(".attach-chip__meta")).toHaveText("PDF, 2.4 MB");
  await expect(chip.locator(".attach-chip__go")).toHaveAttribute(
    "aria-label",
    `Show ${PDF_NAME} in folder`,
  );
  // No toast for a plain success; the polite live region announces it.
  await expect(window.locator(".attachment-toast")).toHaveCount(0);
  await expect(window.locator(".sr-only[role='status']")).toHaveText(
    `${PDF_NAME} attached`,
  );

  // Caret out of the chip, pointer away from it: the resting look.
  await window.locator(".ProseMirror h1").click();
  await window.mouse.move(0, 0);
  await shot("light-rest.png");
  await chip.hover();
  await window.waitForTimeout(250);
  await shot("light-hover.png");

  // --- Save: the markdown on disk is exactly the plain link ---
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+s");
  const expectedLink = `[${PDF_NAME}](./${FOLDER}/files/Q1%20report.pdf)`;
  await expect
    .poll(async () => readFile(notePath, "utf-8"), { timeout: 15_000 })
    .toContain(expectedLink);
  const saved = await readFile(notePath, "utf-8");
  expect(saved).not.toContain(sourceDir);
  expect(saved).not.toContain(sourceDir.replace(/\\/g, "/"));
  expect(saved).not.toContain("pennivo-file:");
  expect(saved).not.toMatch(/(?<![A-Za-z])[A-Za-z]:[\\/]/);
  expect((await readdir(filesDir)).sort()).toEqual([PDF_NAME]);
  expect((await stat(path.join(filesDir, PDF_NAME))).size).toBe(PDF_BYTES);

  // --- Same file again: renamed, and the user is told ---
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.locator('button[aria-label="Attach file"]').click();
  const toast = window.locator(".attachment-toast");
  await expect(toast).toHaveCount(1);
  await expect(toast).toHaveAttribute("role", "status");
  await expect(toast.locator(".attachment-toast-title")).toHaveText(
    "Attached as Q1 report 2.pdf",
  );
  await expect(toast.locator(".attachment-toast-message")).toHaveText(
    "A file named Q1 report.pdf was already attached to this note.",
  );
  expect((await readdir(filesDir)).sort()).toEqual([
    "Q1 report 2.pdf",
    PDF_NAME,
  ]);
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);

  // --- A type that is not allowed: refusal toast, nothing copied ---
  await stubPick(path.join(sourceDir, "setup.exe"));
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.locator('button[aria-label="Attach file"]').click();
  await expect(toast.locator(".attachment-toast-title")).toHaveText(
    "Not attached",
  );
  await expect(toast.locator(".attachment-toast-message")).toHaveText(
    "setup.exe was not attached. Pennivo attaches documents, images, audio and video only.",
  );
  expect((await readdir(filesDir)).sort()).toEqual([
    "Q1 report 2.pdf",
    PDF_NAME,
  ]);
  if (SHOTS) {
    await window.screenshot({ path: path.join(SHOTS, "light-toast.png") });
  }
  await toast.getByRole("button", { name: "Dismiss" }).click();

  // --- Ctrl+click opens a pdf once; the folder button reveals the file ---
  const firstChip = chip.first();
  await firstChip
    .locator(".attach-chip__name")
    .click({ modifiers: ["Control"] });
  await expect
    .poll(() => app.evaluate(() => (globalThis as any).__opened as string[]))
    .toEqual([path.join(filesDir, PDF_NAME)]);

  await firstChip.hover();
  await firstChip.locator(".attach-chip__go").click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as any).__revealed as string[]))
    .toHaveLength(1);
  const revealed = await app.evaluate(
    () => (globalThis as any).__revealed as string[],
  );
  expect(revealed[0]).toBe(path.join(filesDir, PDF_NAME));
  // Show in folder does not open the file: still the one open from above.
  expect(
    await app.evaluate(() => (globalThis as any).__opened as string[]),
  ).toEqual([path.join(filesDir, PDF_NAME)]);

  // --- Exports print the file name as plain text ---
  const outDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-attui-out-"));
  try {
    for (const kind of ["html", "pdf"] as const) {
      const target = path.join(outDir, `note.${kind}`);
      await app.evaluate(
        async ({ dialog, BrowserWindow }, { k, t }) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (dialog as any).showSaveDialog = async () => ({
            canceled: false,
            filePath: t,
          });
          BrowserWindow.getAllWindows()[0]!.webContents.send(
            k === "html" ? "menu:export-html" : "menu:export-pdf",
          );
        },
        { k: kind, t: target },
      );
      await expect
        .poll(
          async () => {
            try {
              return (await stat(target)).size;
            } catch {
              return 0;
            }
          },
          { timeout: 30_000 },
        )
        .toBeGreaterThan(0);
      await window.waitForTimeout(300);
    }
    const html = await readFile(path.join(outDir, "note.html"), "utf-8");
    expect(html).toContain(PDF_NAME);
    expect(html).toContain("Q1 report 2.pdf");
    expect(html).not.toContain("attach-chip");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("md-images");
    expect(html).not.toContain("files/");
    expect(html).not.toContain("Q1%20report");
    expect(html).not.toContain(workspaceDir);
    expect(html).not.toContain(workspaceDir.replace(/\\/g, "/"));
    expect(html).not.toMatch(/<a[\s>][^>]*Q1/);
    expect(html).not.toContain("PDF, 2.4 MB");
    const pdf = (await readFile(path.join(outDir, "note.pdf"))).toString(
      "latin1",
    );
    expect(pdf).not.toContain("md-images");
    expect(pdf).not.toMatch(/\/Subtype\s*\/Link/);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }

  // --- Dark theme look ---
  await setTheme("dark");
  await window.locator(".ProseMirror h1").click();
  await window.mouse.move(0, 0);
  await shot("dark-rest.png");
  await chip.first().hover();
  await window.waitForTimeout(250);
  await shot("dark-hover.png");

  // --- Delete the file, reopen the note: missing state, no folder button ---
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+s");
  await expect
    .poll(async () => readFile(notePath, "utf-8"))
    .toContain("Q1%20report%202.pdf");
  await rm(path.join(filesDir, PDF_NAME));
  await openNote("other.md");
  await openNote(NOTE);
  const missing = window.locator(".ProseMirror a", {
    has: window.locator(".attach-chip__icon--missing"),
  });
  await expect(missing).toHaveCount(1);
  await expect(missing.locator(".attach-chip__meta")).toHaveText(
    "File not found",
  );
  await expect(missing.locator(".attach-chip__go")).toHaveCount(0);
  // The other attachment is still there.
  await expect(
    window.locator(".ProseMirror a .attach-chip__meta", {
      hasText: "PDF, 2.4 MB",
    }),
  ).toHaveCount(1);
  await window.mouse.move(0, 0);
  await shot("dark-missing.png");
  await setTheme("light");
  await window.mouse.move(0, 0);
  await shot("light-missing.png");

  // The note on disk was not touched by drawing the chips.
  expect(await readFile(notePath, "utf-8")).toContain(
    `[Q1 report 2.pdf](./${FOLDER}/files/Q1%20report%202.pdf)`,
  );
});

test("source mode keeps the link as plain markdown", async () => {
  await openNote(NOTE);
  await window.locator('button[aria-label="Source mode"]').click();
  const cm = window.locator(".cm-content");
  await expect(cm).toContainText(
    `[Q1 report.pdf](./${FOLDER}/files/Q1%20report.pdf)`,
  );
  await expect(cm.locator(".attach-chip__icon")).toHaveCount(0);
  await window.locator('button[aria-label="Source mode"]').click();
  await expect(
    window.locator(".ProseMirror a .attach-chip__icon").first(),
  ).toBeVisible();
});
