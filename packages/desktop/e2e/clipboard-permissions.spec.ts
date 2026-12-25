// Clipboard keeps working under the permission handler in main.ts, which
// allows only `clipboard-read` and `clipboard-sanitized-write`:
//   (a) an image on the clipboard pastes into a saved note (the renderer reads
//       it with navigator.clipboard.read()) and lands in the -md-images folder;
//   (b) sidebar "Copy Path" writes the file path (navigator.clipboard.writeText).
//
// This spec overwrites the real system clipboard. It saves the text and the
// image that were there and puts them back in afterAll.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { mkdtemp, mkdir, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");

// 1x1 PNG.
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let userDataDir: string;
let savedText = "";
let savedImagePng: string | null = null;

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-clip-ws-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-clip-ud-"));
  await mkdir(workspaceDir, { recursive: true });
  await writeFile(path.join(workspaceDir, "clip.md"), "# Clip\n\nbody\n");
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
  // Remember what the person using this machine had on the clipboard. Done
  // after the window is up: an evaluate during startup can fail with
  // "Execution context was destroyed".
  const prior = await app.evaluate(({ clipboard }) => {
    const img = clipboard.readImage();
    return {
      text: clipboard.readText(),
      png: img.isEmpty() ? null : img.toPNG().toString("base64"),
    };
  });
  savedText = prior.text;
  savedImagePng = prior.png;
});

test.afterAll(async () => {
  try {
    await app.evaluate(
      ({ clipboard, nativeImage }, prior) => {
        clipboard.clear();
        if (prior.png) {
          clipboard.writeImage(
            nativeImage.createFromBuffer(Buffer.from(prior.png, "base64")),
          );
        }
        if (prior.text) clipboard.writeText(prior.text);
      },
      { text: savedText, png: savedImagePng },
    );
  } catch {
    // ignore
  }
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
  await rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
});

test("pasting an image from the clipboard saves a paste-*.png and inserts it", async () => {
  const note = path.join(workspaceDir, "clip.md").split(path.sep).join("/");
  await window.locator(`[data-path="${note}"]`).click();
  await window.waitForSelector(".ProseMirror", { timeout: 10_000 });
  await window.locator(".ProseMirror").click();

  await app.evaluate(({ clipboard, nativeImage }, b64) => {
    clipboard.clear();
    clipboard.writeImage(
      nativeImage.createFromBuffer(Buffer.from(b64, "base64")),
    );
  }, PNG_B64);

  await window.keyboard.press("Control+V");

  // ProseMirror adds its own empty <img class="ProseMirror-separator">.
  await expect(
    window.locator(".ProseMirror img:not(.ProseMirror-separator)"),
  ).toHaveCount(1, { timeout: 10_000 });
  const folder = path.join(workspaceDir, "clip-md-images");
  await expect
    .poll(async () => {
      try {
        return (await readdir(folder)).filter((n) => /^paste-.*\.png$/.test(n))
          .length;
      } catch {
        return 0;
      }
    })
    .toBe(1);
});

test("sidebar Copy Path puts the file path on the clipboard", async () => {
  await app.evaluate(({ clipboard }) => clipboard.writeText("before"));
  const note = path.join(workspaceDir, "clip.md");
  const row = window.locator(`[data-path="${note.split(path.sep).join("/")}"]`);
  await row.click({ button: "right" });
  await window
    .locator(".context-menu-item-label", { hasText: "Copy Path" })
    .click();
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toMatch(/clip\.md$/);
  const text = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(text.replace(/\\/g, "/").toLowerCase()).toBe(
    note.replace(/\\/g, "/").toLowerCase(),
  );
});
