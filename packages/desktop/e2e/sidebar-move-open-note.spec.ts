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
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-openmove-ws-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-openmove-ud-"));
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
  await mkdir(path.join(workspaceDir, "dest"));
  await mkdir(path.join(workspaceDir, "note-md-images", "files"), {
    recursive: true,
  });
  await writeFile(path.join(workspaceDir, "note-md-images", "pic.png"), PNG);
  await writeFile(
    path.join(workspaceDir, "note-md-images", "files", "report.pdf"),
    "%PDF-1.4 fake",
  );
  await writeFile(path.join(workspaceDir, "note.md"), NOTE_MD, "utf-8");
  await writeFile(path.join(workspaceDir, "other.md"), "# Other\n", "utf-8");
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
  await rowOf("note.md").click();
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

async function moveNote(): Promise<string> {
  await dragRowOntoRow(
    fwd(path.join(workspaceDir, "note.md")),
    fwd(path.join(workspaceDir, "dest")),
  );
  const moved = path.join(workspaceDir, "dest", "note.md");
  await expect.poll(() => exists(moved)).toBe(true);
  await expect
    .poll(() =>
      exists(path.join(workspaceDir, "dest", "note-md-images", "pic.png")),
    )
    .toBe(true);
  await window.waitForTimeout(500);
  return moved;
}

async function editorState() {
  return window.evaluate(async () => ({
    imgs: await Promise.all(
      Array.from(
        document.querySelectorAll<HTMLImageElement>(
          ".ProseMirror img:not(.ProseMirror-separator)",
        ),
      ).map(
        async (i) =>
          // A cached bitmap can still show after its file is gone, so also
          // ask for the file itself.
          [
            i.src,
            i.complete &&
              i.naturalWidth > 0 &&
              (await fetch(i.src, { cache: "reload" })
                .then((r) => r.ok)
                .catch(() => false)),
          ] as const,
      ),
    ),
    chips: document.querySelectorAll(".attach-chip__icon").length,
    chipsMissing: document.querySelectorAll(".attach-chip__icon--missing")
      .length,
    status: document.querySelector(".status-save")?.textContent ?? "",
  }));
}

async function expectEditorFollowsMove() {
  await expect
    .poll(async () => {
      const s = await editorState();
      const img = s.imgs[0];
      return img ? `${img[1]}|${img[0]}` : "none";
    })
    .toMatch(/^true\|pennivo-file:\/\/\/.*\/dest\/note-md-images\/pic\.png$/i);
  await expect(window.locator(".attach-chip__icon")).toHaveCount(1);
  await expect(window.locator(".attach-chip__icon--missing")).toHaveCount(0);
  // looked up again under the new path: the size shows
  await expect(window.locator(".attach-chip__meta")).toHaveText("PDF, 13 B");
}

function expectNormalLinks(saved: string) {
  expect(saved).toContain("![pic](./note-md-images/pic.png)");
  expect(saved).toContain("[report.pdf](./note-md-images/files/report.pdf)");
  expect(saved).not.toContain("pennivo-file:");
  expect(saved).not.toContain("../");
}

test("MOVE OPEN NOTE: a move alone keeps the note saved; Ctrl+S then writes normal links", async () => {
  test.setTimeout(120_000);
  await openNote();
  const moved = await moveNote();
  console.log("AFTER-MOVE-FILE:\n" + (await readFile(moved, "utf-8")));
  const afterMove = await editorState();
  console.log("AFTER-MOVE-EDITOR:" + JSON.stringify(afterMove));
  expect(afterMove.status).toBe("Saved");

  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type("Z");
  await window.keyboard.press("Control+s");
  await expect
    .poll(async () => (await readFile(moved, "utf-8")).includes("End.Z"), {
      timeout: 15_000,
    })
    .toBe(true);
  const saved = await readFile(moved, "utf-8");
  console.log("AFTER-CTRL-S-FILE:\n" + saved);
  expectNormalLinks(saved);
  await expectEditorFollowsMove();
});

test("MOVE OPEN NOTE: typing made before the move is kept, and autosave writes normal links", async () => {
  test.setTimeout(120_000);
  await openNote();
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type("Q");
  // Move at once: the editor reports typing 200 ms late, so that report still
  // describes the document from before the move.
  const moved = await moveNote();
  await expect(window.locator(".status-save")).toHaveText("Unsaved");
  // not saved by the move itself, and the typed character is still there
  await expect(window.locator(".ProseMirror")).toContainText("End.Q");
  // autosave (3 s debounce) writes it to the NEW path with normal links
  await expect
    .poll(async () => (await readFile(moved, "utf-8")).includes("End.Q"), {
      timeout: 20_000,
    })
    .toBe(true);
  const saved = await readFile(moved, "utf-8");
  console.log("AFTER-AUTOSAVE-FILE:\n" + saved);
  expectNormalLinks(saved);
  await expectEditorFollowsMove();
});

test("MOVE OPEN NOTE: the caret stays where it was", async () => {
  test.setTimeout(120_000);
  await openNote();
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type("Q");
  const before = await window.evaluate(
    () => window.getSelection()?.anchorNode?.textContent ?? "",
  );
  expect(before).toContain("End.Q");
  await moveNote();
  const after = await window.evaluate(() => {
    const s = window.getSelection();
    return {
      text: s?.anchorNode?.textContent ?? "",
      off: s?.anchorOffset ?? -1,
    };
  });
  expect(after.text).toContain("End.Q");
  expect(after.off).toBe(5);
});

test("MOVE OTHER NOTE: moving a note that is not open leaves the open editor alone", async () => {
  test.setTimeout(120_000);
  await openNote();
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type("Q");
  const before = await window.evaluate(
    () => document.querySelector(".ProseMirror")!.innerHTML,
  );
  await dragRowOntoRow(
    fwd(path.join(workspaceDir, "other.md")),
    fwd(path.join(workspaceDir, "dest")),
  );
  await expect
    .poll(() => exists(path.join(workspaceDir, "dest", "other.md")))
    .toBe(true);
  await window.waitForTimeout(500);
  expect(
    await window.evaluate(
      () => document.querySelector(".ProseMirror")!.innerHTML,
    ),
  ).toBe(before);
  await expect(window.locator(".ProseMirror")).toContainText("End.Q");
});

test("MOVE OPEN NOTE onto an existing note: Cancel changes nothing; Replace follows the move", async () => {
  test.setTimeout(120_000);
  await mkdir(path.join(workspaceDir, "dest", "note-md-images"));
  await writeFile(path.join(workspaceDir, "dest", "note.md"), "# Old one\n");
  await openNote();
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type("Q");
  const before = await window.evaluate(
    () => document.querySelector(".ProseMirror")!.innerHTML,
  );
  await dragRowOntoRow(
    fwd(path.join(workspaceDir, "note.md")),
    fwd(path.join(workspaceDir, "dest")),
  );
  const dialog = window.locator("[role=alertdialog]", {
    hasText: "Replace existing file?",
  });
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await exists(path.join(workspaceDir, "note.md"))).toBe(true);
  expect(
    await window.evaluate(
      () => document.querySelector(".ProseMirror")!.innerHTML,
    ),
  ).toBe(before);

  await dragRowOntoRow(
    fwd(path.join(workspaceDir, "note.md")),
    fwd(path.join(workspaceDir, "dest")),
  );
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.locator(".confirm-dialog-btn--danger").click();
  const moved = path.join(workspaceDir, "dest", "note.md");
  await expect
    .poll(async () => (await readFile(moved, "utf-8")).includes("# Move me"))
    .toBe(true);
  await expect(window.locator(".ProseMirror")).toContainText("End.Q");
  await expect
    .poll(async () => (await readFile(moved, "utf-8")).includes("End.Q"), {
      timeout: 20_000,
    })
    .toBe(true);
  expectNormalLinks(await readFile(moved, "utf-8"));
  await expectEditorFollowsMove();
});
