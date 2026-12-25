// Ctrl+Click on a link to a file on this computer (not an attachment of the
// note) shows the file in its folder. It never opens the file, says "File not
// found" when it is missing, and does not follow a network location.
// shell.showItemInFolder, shell.openExternal and shell.openPath are replaced
// with recorders so no Explorer window or app opens.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let userDataDir: string;

const NOTE = "note.md";

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-loclink-ws-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-loclink-ud-"));
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
  await mkdir(path.join(workspaceDir, "docs"), { recursive: true });
  await writeFile(path.join(workspaceDir, "docs", "plan one.pdf"), "pdf");
  await writeFile(
    path.join(workspaceDir, NOTE),
    [
      "# Links",
      "",
      "Here: [the plan](./docs/plan%20one.pdf)",
      "",
      "Gone: [old file](./docs/gone.pdf)",
      "",
      "Share: [team share](//fileserver.invalid/share/a.pdf)",
      "",
      "Web: [site](https://example.com/page)",
      "",
    ].join("\n"),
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
    /* eslint-enable @typescript-eslint/no-explicit-any */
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
  for (const d of [workspaceDir, userDataDir]) {
    if (d) await rm(d, { recursive: true, force: true });
  }
});

const revealed = () =>
  app.evaluate(() => (globalThis as any).__revealed as string[]); // eslint-disable-line @typescript-eslint/no-explicit-any
const opened = () =>
  app.evaluate(() => (globalThis as any).__opened as string[]); // eslint-disable-line @typescript-eslint/no-explicit-any

const link = (text: string) =>
  window.locator(".ProseMirror a", { hasText: text });

test("Ctrl+Click on a link to a local file shows it in its folder and opens nothing", async () => {
  const p = path.join(workspaceDir, NOTE).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toBeVisible();
  const bar = window.locator(".link-url-preview");
  const toast = window.locator(".toast");

  // An existing file: the hover bar says what will happen, the click shows
  // the file in its folder, and nothing is opened.
  await link("the plan").hover();
  await expect(bar).toHaveText(
    "./docs/plan%20one.pdf  ·  Ctrl+Click to show in folder",
  );
  await link("the plan").click({ modifiers: ["Control"] });
  await expect
    .poll(revealed)
    .toEqual([path.join(workspaceDir, "docs", "plan one.pdf")]);
  await expect(toast).toHaveCount(0);

  // A file that is not there.
  await link("old file").click({ modifiers: ["Control"] });
  await expect(toast).toHaveText("File not found");

  // A network location: not followed, and the bar offers nothing.
  await link("team share").hover();
  await expect(bar).toHaveText("//fileserver.invalid/share/a.pdf");
  await link("team share").click({ modifiers: ["Control"] });
  await expect(toast).toHaveText(
    "Pennivo does not follow links to network locations.",
  );

  // A web link still goes to the browser.
  await link("site").click({ modifiers: ["Control"] });
  await expect.poll(opened).toEqual(["https://example.com/page"]);

  // Only the one existing file was ever shown; no file was opened.
  expect(await revealed()).toEqual([
    path.join(workspaceDir, "docs", "plan one.pdf"),
  ]);
});
