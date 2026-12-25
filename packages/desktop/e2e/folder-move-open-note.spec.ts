// The open note sits inside a folder that is dragged to another folder in the
// sidebar. The editor must follow the note: unsaved typing is kept, the image
// and the attachment chip still show, and Ctrl+S writes to the note's new
// place instead of failing or recreating the old folder.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Moving the note that is open (sidebar drag) carries its `<note>-md-images/`
// folder to the new folder. The editor must follow: images keep showing, the
// attachment chip still resolves, unsaved typing is kept, and the next save
// (Ctrl+S or autosave) writes the normal `./<note>-md-images/...` links.

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
// 1x1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const NOTE_MD = [
  "# Move me",
  "",
  "![pic](./note-md-images/pic.png)",
  "",
  "[report.pdf](./note-md-images/files/report.pdf)",
  "",
  "End.",
  "",
].join("\n");

const PAREN_MD = [
  "# Paren note",
  "",
  "![pic](./uat%20\\(copy\\)-md-images/pic.png)",
  "",
  "![gone](./uat-md-images/does-not-exist.png)",
  "",
  "Tail.",
  "",
].join("\n");

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let userDataDir: string;

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

test.beforeEach(async () => {
  workspaceDir = await mkdtemp(
    path.join(tmpdir(), "pennivo-e2e-foldermove-ws-"),
  );
  userDataDir = await mkdtemp(
    path.join(tmpdir(), "pennivo-e2e-foldermove-ud-"),
  );
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
  await mkdir(path.join(workspaceDir, "dest"));
  await mkdir(path.join(workspaceDir, "proj", "note-md-images", "files"), {
    recursive: true,
  });
  await writeFile(
    path.join(workspaceDir, "proj", "note-md-images", "pic.png"),
    PNG,
  );
  await writeFile(
    path.join(workspaceDir, "proj", "note-md-images", "files", "report.pdf"),
    "%PDF-1.4 fake",
  );
  await writeFile(path.join(workspaceDir, "proj", "note.md"), NOTE_MD, "utf-8");
  await writeFile(path.join(workspaceDir, "other.md"), "# Other\n", "utf-8");
  // A note whose name has a space and parentheses, as Save As suggests.
  await mkdir(path.join(workspaceDir, "G Open attachments"));
  await mkdir(
    path.join(workspaceDir, "E Editor width", "uat (copy)-md-images"),
    { recursive: true },
  );
  await writeFile(
    path.join(
      workspaceDir,
      "E Editor width",
      "uat (copy)-md-images",
      "pic.png",
    ),
    PNG,
  );
  await writeFile(
    path.join(workspaceDir, "E Editor width", "uat (copy).md"),
    PAREN_MD,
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
});

test.afterEach(async () => {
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
  if (workspaceDir) await rm(workspaceDir, { recursive: true, force: true });
  if (userDataDir) await rm(userDataDir, { recursive: true, force: true });
});

// Same drag/drop event sequence the sidebar wires up (see folder-move.spec.ts).
async function dragRowOntoRow(srcPath: string, destPath: string) {
  await window.evaluate(
    ({ srcPath, destPath }) => {
      const find = (p: string) =>
        document.querySelector<HTMLElement>(`[data-path="${p}"]`);
      const src = find(srcPath);
      const dest = find(destPath);
      if (!src || !dest) throw new Error("row not found");
      const dt = new DataTransfer();
      for (const [el, type] of [
        [src, "dragstart"],
        [dest, "dragover"],
        [dest, "drop"],
      ] as const) {
        el.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: dt,
          }),
        );
      }
    },
    { srcPath, destPath },
  );
}

const fwd = (p: string) => p.replace(/\\/g, "/");
const rowOf = (name: string) =>
  window.locator(`[data-path="${fwd(path.join(workspaceDir, name))}"]`);

async function openNote() {
  const row = rowOf(path.join("proj", "note.md"));
  if ((await row.count()) === 0) await rowOf("proj").click();
  await row.click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("Move me");
  await expect
    .poll(() =>
      window.evaluate(
        () =>
          Array.from(
            document.querySelectorAll<HTMLImageElement>(
              ".ProseMirror img:not(.ProseMirror-separator)",
            ),
          ).filter((i) => i.naturalWidth > 0).length,
      ),
    )
    .toBe(1);
  await expect(window.locator(".attach-chip__icon")).toHaveCount(1);
  await expect(window.locator(".attach-chip__icon--missing")).toHaveCount(0);
}

test("MOVE FOLDER holding the open note: typing is kept and Ctrl+S saves to the new place", async () => {
  test.setTimeout(120_000);
  await openNote();
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type("Z");

  await dragRowOntoRow(
    fwd(path.join(workspaceDir, "proj")),
    fwd(path.join(workspaceDir, "dest")),
  );
  const moved = path.join(workspaceDir, "dest", "proj", "note.md");
  await expect.poll(() => exists(moved)).toBe(true);
  await expect
    .poll(() =>
      exists(
        path.join(workspaceDir, "dest", "proj", "note-md-images", "pic.png"),
      ),
    )
    .toBe(true);
  await window.waitForTimeout(500);

  // The typing is still in the editor, and the image and chip follow.
  await expect(window.locator(".ProseMirror")).toContainText("End.Z");
  await expect
    .poll(async () => {
      const src = await window.evaluate(() => {
        const i = document.querySelector<HTMLImageElement>(
          ".ProseMirror img:not(.ProseMirror-separator)",
        );
        return i && i.complete && i.naturalWidth > 0 ? i.src : "none";
      });
      return src;
    })
    .toMatch(/^pennivo-file:\/\/\/.*\/dest\/proj\/note-md-images\/pic\.png$/i);
  await expect(window.locator(".attach-chip__icon")).toHaveCount(1);
  await expect(window.locator(".attach-chip__icon--missing")).toHaveCount(0);

  await window.keyboard.press("Control+s");
  await expect
    .poll(async () => (await readFile(moved, "utf-8")).includes("End.Z"), {
      timeout: 15_000,
    })
    .toBe(true);
  const saved = await readFile(moved, "utf-8");
  expect(saved).toContain("![pic](./note-md-images/pic.png)");
  expect(saved).toContain("[report.pdf](./note-md-images/files/report.pdf)");
  expect(saved).not.toContain("pennivo-file:");
  expect(saved).not.toContain("../");
  await expect(window.locator(".status-save")).toHaveText("Saved");
  // Nothing was written back to the old place.
  expect(await exists(path.join(workspaceDir, "proj"))).toBe(false);
});

test("MOVE the open note named with a space and parentheses, with unsaved typing: autosave keeps ./ links", async () => {
  test.setTimeout(120_000);
  const srcDir = path.join(workspaceDir, "E Editor width");
  const destDir = path.join(workspaceDir, "G Open attachments");
  const row = rowOf(path.join("E Editor width", "uat (copy).md"));
  if ((await row.count()) === 0) await rowOf("E Editor width").click();
  await row.click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("Paren note");
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type("Q");

  // Move at once, before autosave has run.
  await dragRowOntoRow(fwd(path.join(srcDir, "uat (copy).md")), fwd(destDir));
  const moved = path.join(destDir, "uat (copy).md");
  await expect.poll(() => exists(moved)).toBe(true);
  await expect
    .poll(async () => (await readFile(moved, "utf-8")).includes("Tail.Q"), {
      timeout: 15_000,
    })
    .toBe(true);
  await window.waitForTimeout(1500);
  const saved = await readFile(moved, "utf-8");
  expect(saved).toContain("![pic](./uat%20\\(copy\\)-md-images/pic.png)");
  expect(saved).not.toContain("../");
  expect(
    await exists(path.join(destDir, "uat (copy)-md-images", "pic.png")),
  ).toBe(true);
  expect(await exists(path.join(srcDir, "uat (copy).md"))).toBe(false);

  // Switch away and back: the picture still shows.
  await rowOf("other.md").click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("Other");
  await window.locator(`[data-path="${fwd(moved)}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("Paren note");
  await expect
    .poll(() =>
      window.evaluate(
        () =>
          Array.from(
            document.querySelectorAll<HTMLImageElement>(
              ".ProseMirror img:not(.ProseMirror-separator)",
            ),
          ).filter((i) => i.naturalWidth > 0).length,
      ),
    )
    .toBe(1);
});

test("MOVE the open note named with a space and parentheses, nothing unsaved: links on disk still point at its own images folder", async () => {
  test.setTimeout(120_000);
  const srcDir = path.join(workspaceDir, "E Editor width");
  const destDir = path.join(workspaceDir, "G Open attachments");
  const row = rowOf(path.join("E Editor width", "uat (copy).md"));
  if ((await row.count()) === 0) await rowOf("E Editor width").click();
  await row.click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("Paren note");

  await dragRowOntoRow(fwd(path.join(srcDir, "uat (copy).md")), fwd(destDir));
  const moved = path.join(destDir, "uat (copy).md");
  await expect.poll(() => exists(moved)).toBe(true);
  await expect
    .poll(() => exists(path.join(destDir, "uat (copy)-md-images", "pic.png")))
    .toBe(true);
  // Past the autosave delay: the note is unchanged, so only the move itself
  // may have written the file.
  await window.waitForTimeout(4500);
  const onDisk = await readFile(moved, "utf-8");
  expect(onDisk).toContain("![pic](./uat%20\\(copy\\)-md-images/pic.png)");
  expect(onDisk).not.toContain("E%20Editor%20width/uat%20\\(copy\\)");

  // Switch away and back: the note is read from disk and the picture shows.
  await rowOf("other.md").click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("Other");
  await window.locator(`[data-path="${fwd(moved)}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("Paren note");
  await expect
    .poll(() =>
      window.evaluate(
        () =>
          Array.from(
            document.querySelectorAll<HTMLImageElement>(
              ".ProseMirror img:not(.ProseMirror-separator)",
            ),
          ).filter((i) => i.naturalWidth > 0).length,
      ),
    )
    .toBe(1);
});
