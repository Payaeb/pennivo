// One-time addition of the Attach file button to a saved custom toolbar
// layout (written by v1.7.1 and earlier, which had no such button). The
// button is added once, right after Image, and a person who removes it in the
// customizer keeps it removed across restarts. Always uses an isolated user
// data directory.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
const MARKER = "attachFileToolbarAdded";

let ud: string;
let app: ElectronApplication | null = null;

function buildEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k !== "ELECTRON_RUN_AS_NODE" && typeof v === "string") env[k] = v;
  }
  return env;
}

async function launch(): Promise<Page> {
  app = await electron.launch({
    args: [REPO_PACKAGE_DIR, `--user-data-dir=${ud}`],
    env: buildEnv(),
    timeout: 30_000,
  });
  const window = await app.firstWindow();
  await window.waitForSelector(".ProseMirror", { timeout: 20_000 });
  await window.waitForSelector(".toolbar-left button", { timeout: 20_000 });
  return window;
}

async function close(): Promise<void> {
  if (!app) return;
  try {
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) w.destroy();
    });
  } catch {
    // ignore
  }
  await app.close().catch(() => {});
  app = null;
}

/** aria-labels of the toolbar buttons that are configurable actions, in order. */
async function toolbarLabels(window: Page): Promise<string[]> {
  return window.$$eval(".toolbar-left button", (els) =>
    els.map((e) => e.getAttribute("aria-label") ?? ""),
  );
}

const readSettings = async (): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(path.join(ud, "settings.json"), "utf-8"));
const readLayout = async (): Promise<string[]> =>
  JSON.parse(await readFile(path.join(ud, "toolbar-config.json"), "utf-8"));

test.beforeEach(async () => {
  ud = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-tbm-"));
});

test.afterEach(async () => {
  await close();
  await rm(ud, { recursive: true, force: true }).catch(() => {});
});

test("a v1.7.1 custom layout gets Attach file after Image once; removing it sticks", async () => {
  test.setTimeout(120_000);
  // Exactly what v1.7.1 wrote: a custom layout without attachFile, and a
  // settings file with no marker.
  await writeFile(
    path.join(ud, "toolbar-config.json"),
    JSON.stringify(["bold", "italic", "link", "image", "code", "table"]),
  );
  await writeFile(
    path.join(ud, "settings.json"),
    JSON.stringify({
      editorFontSize: 17,
      fontSizeDefaultMigrated: true,
      autoSave: true,
    }),
  );

  // (a) First launch after updating: the button is there, right after Image.
  let window = await launch();
  const labels = await toolbarLabels(window);
  const image = labels.indexOf("Image");
  expect(image).toBeGreaterThan(-1);
  expect(labels[image + 1]).toBe("Attach file");
  expect(labels.filter((l) => l === "Attach file")).toHaveLength(1);
  expect(await readLayout()).toEqual([
    "bold",
    "italic",
    "link",
    "image",
    "attachFile",
    "code",
    "table",
  ]);
  const settings = await readSettings();
  expect(settings[MARKER]).toBe(true);
  // Existing settings are untouched.
  expect(settings.editorFontSize).toBe(17);
  expect(settings.autoSave).toBe(true);

  // (b) Remove it in the customizer: it is removable like any other button.
  await window.locator(".toolbar").click({ button: "right" });
  const row = window.locator(".toolbar-customizer-item--toolbar", {
    hasText: "Attach file",
  });
  await expect(row).toHaveCount(1);
  await row.locator(".toolbar-customizer-item-remove").click();
  await expect(row).toHaveCount(0);
  await expect.poll(readLayout).not.toContain("attachFile");
  await window.keyboard.press("Escape");
  await expect(
    window.locator('.toolbar button[aria-label="Attach file"]'),
  ).toHaveCount(0);

  // (c) Restart: it stays removed, and the marker is still there.
  await close();
  window = await launch();
  expect(await toolbarLabels(window)).not.toContain("Attach file");
  expect(await readLayout()).not.toContain("attachFile");
  expect((await readSettings())[MARKER]).toBe(true);
});

test("a layout without Image gets the button at the end", async () => {
  test.setTimeout(120_000);
  await writeFile(
    path.join(ud, "toolbar-config.json"),
    JSON.stringify(["bold", "h1", "table"]),
  );
  await writeFile(
    path.join(ud, "settings.json"),
    JSON.stringify({ autoSave: true }),
  );
  const window = await launch();
  const labels = await toolbarLabels(window);
  expect(labels[labels.length - 1]).toBe("Attach file");
  expect(await readLayout()).toEqual(["bold", "h1", "table", "attachFile"]);
});

test("no saved layout: default layout has the button, marker recorded, later removal sticks", async () => {
  test.setTimeout(120_000);
  // Fresh install: no settings.json, no toolbar-config.json.
  let window = await launch();
  expect(await toolbarLabels(window)).toContain("Attach file");
  expect((await readSettings())[MARKER]).toBe(true);

  await window.locator(".toolbar").click({ button: "right" });
  const row = window.locator(".toolbar-customizer-item--toolbar", {
    hasText: "Attach file",
  });
  await row.locator(".toolbar-customizer-item-remove").click();
  await expect.poll(readLayout).not.toContain("attachFile");
  await window.keyboard.press("Escape");

  await close();
  window = await launch();
  expect(await toolbarLabels(window)).not.toContain("Attach file");
});

test("a layout already holding the button is not duplicated", async () => {
  test.setTimeout(120_000);
  await writeFile(
    path.join(ud, "toolbar-config.json"),
    JSON.stringify(["image", "attachFile", "bold"]),
  );
  await writeFile(
    path.join(ud, "settings.json"),
    JSON.stringify({ autoSave: true }),
  );
  const window = await launch();
  const labels = await toolbarLabels(window);
  expect(labels.filter((l) => l === "Attach file")).toHaveLength(1);
  expect(await readLayout()).toEqual(["image", "attachFile", "bold"]);
});
