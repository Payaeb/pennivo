// Phase 0b: when the main process refuses a path, the person sees a plain
// message, the text stays in the editor, and the note stays unsaved. The
// refusal is produced the way it can happen to a real person: the workspace a
// note lives in is removed from the settings while the note is open.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
const SAVE_MSG =
  "Pennivo can't save to this location. Your text is still here. Use Save As to choose a place.";

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication;
let window: Page;
let ws: string;
let elsewhere: string;
let ud: string;

test.beforeAll(async () => {
  ws = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-refuse-ws-"));
  elsewhere = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-refuse-else-"));
  ud = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-refuse-ud-"));
  await writeFile(path.join(ws, "note.md"), "# Note\n\noriginal body\n");
  await writeFile(
    path.join(ud, "settings.json"),
    JSON.stringify({
      workspaces: {
        workspaces: [{ id: "w1", name: "ws", rootPath: ws }],
        activeWorkspaceId: "w1",
        prefs: {},
      },
    }),
    "utf-8",
  );
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k !== "ELECTRON_RUN_AS_NODE" && typeof v === "string") env[k] = v;
  }
  app = await electron.launch({
    args: [REPO_PACKAGE_DIR, `--user-data-dir=${ud}`],
    env,
    timeout: 30_000,
  });
  window = await app.firstWindow();
  await window.waitForSelector(".sidebar", { timeout: 20_000 });
});

test.afterAll(async () => {
  try {
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) w.destroy();
    });
  } catch {
    // ignore
  }
  try {
    await app.close();
  } catch {
    // ignore
  }
  for (const d of [ws, elsewhere, ud]) {
    await rm(d, { recursive: true, force: true }).catch(() => {});
  }
});

test("a refused save keeps the text, keeps the note unsaved and says why; Save As recovers", async () => {
  test.setTimeout(120_000);
  const note = path.join(ws, "note.md");
  await window.locator(`[data-path="${note.replace(/\\/g, "/")}"]`).click();
  await expect(window.locator(".ProseMirror")).toContainText("original body");

  // The workspace is removed while the note is open.
  await writeFile(
    path.join(ud, "settings.json"),
    JSON.stringify({
      workspaces: { workspaces: [], activeWorkspaceId: null, prefs: {} },
    }),
    "utf-8",
  );

  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type(" typed after removal");
  await window.keyboard.press("Control+s");

  await expect(window.locator(".toast")).toHaveText(SAVE_MSG, {
    timeout: 10_000,
  });
  // Text still in the editor, flag still unsaved, file on disk unchanged.
  await expect(window.locator(".ProseMirror")).toContainText(
    "typed after removal",
  );
  await expect(window.locator(".status-save")).toContainText("Unsaved");
  expect(await readFile(note, "utf-8")).toBe("# Note\n\noriginal body\n");

  // Save As to a place of the person's choosing works.
  const copy = path.join(elsewhere, "recovered.md");
  await app.evaluate(({ dialog }, p) => {
    (dialog as any).showSaveDialog = async () => ({
      canceled: false,
      filePath: p,
    });
  }, copy);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send("menu:save-as");
  });
  await expect
    .poll(() => readFile(copy, "utf-8").catch(() => ""))
    .toContain("typed after removal");
  await expect(window.locator(".status-save")).not.toContainText("Unsaved");
});
