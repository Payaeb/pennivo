// While a file is dragged over the window, the note stays readable: nothing
// dims or blurs it, a small hint sits at the bottom, and a line in the editor
// shows where the file will land.
//
// The drag is simulated with synthetic drag events. A screenshot goes to
// PENNIVO_DRAG_SHOTS (when set) for review.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
const SHOTS = process.env.PENNIVO_DRAG_SHOTS ?? "";

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let userDataDir: string;

const NOTE = "note.md";

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-drag-ws-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-drag-ud-"));
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
  await writeFile(
    path.join(workspaceDir, NOTE),
    "# Drag target\n\nFirst paragraph of the note.\n\nSecond paragraph, the file goes here.\n\nThird paragraph.\n",
    "utf-8",
  );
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

/** Fires one synthetic file-drag event at a point over the editor. */
async function fireDrag(type: string, x: number, y: number) {
  await window.evaluate(
    ({ type, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File(["a,b\n1,2\n"], "budget.csv", { type: "" }));
      const target = document.elementFromPoint(x, y) ?? document.body;
      target.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          dataTransfer: dt,
        }),
      );
    },
    { type, x, y },
  );
}

test("dragging a file over the note keeps it readable and shows where it lands", async () => {
  const p = path.join(workspaceDir, NOTE).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toBeVisible();

  const para = window.locator(".ProseMirror p", {
    hasText: "Second paragraph",
  });
  const box = await para.boundingBox();
  if (!box) throw new Error("paragraph not laid out");
  const x = box.x + 60;
  const y = box.y + box.height / 2;

  await fireDrag("dragenter", x, y);
  await fireDrag("dragover", x, y);

  // The hint is a small bar, not a cover over the note.
  const hint = window.locator(".drop-zone-overlay");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("Drop a file onto the note to add it.");
  const look = await hint.evaluate((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      backdrop: cs.backdropFilter,
      background: cs.backgroundColor,
      top: r.top,
      height: r.height,
      viewport: innerHeight,
    };
  });
  expect(look.backdrop).toBe("none");
  expect(look.background).toBe("rgba(0, 0, 0, 0)");
  expect(look.height).toBeLessThan(80);
  expect(look.top).toBeGreaterThan(look.viewport / 2);
  // It does not sit on top of the paragraph being dropped onto.
  expect(look.top).toBeGreaterThan(box.y + box.height);

  // The line in the editor is on the paragraph under the pointer.
  const line = window.locator(".editor-drop-line");
  await expect(line).toBeVisible();
  const lineBox = await line.boundingBox();
  if (!lineBox) throw new Error("drop line not laid out");
  expect(lineBox.y).toBeGreaterThanOrEqual(box.y - 2);
  expect(lineBox.y + lineBox.height).toBeLessThanOrEqual(
    box.y + box.height + 2,
  );
  expect(lineBox.width).toBeLessThanOrEqual(3);

  if (SHOTS) {
    await window.screenshot({ path: path.join(SHOTS, "drag-over-note.png") });
  }

  // Leaving the window removes the hint.
  await fireDrag("dragleave", x, y);
  await expect(hint).toHaveCount(0);
});
