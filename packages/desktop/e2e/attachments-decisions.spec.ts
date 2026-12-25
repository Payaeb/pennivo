// Two owner decisions about attachments, driven through the real app:
//
//  1. Save As of a note with attached files asks what to do with them
//     (Copy files / Do not copy / Cancel).
//  2. A file attached by path (a drag) is confirmed by the MAIN process, once
//     per source file per session. The renderer cannot skip it: the
//     "compromised renderer" tests call the preload API directly and check
//     that nothing is copied without the native confirm.
//
// dialog.showMessageBox / showSaveDialog / showOpenDialog are replaced with
// recorders so no native dialog opens.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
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
let sourceDir: string;
let destDir: string;
let userDataDir: string;

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

const attachPath = (notePath: string, sourcePath: string) =>
  window.evaluate(
    ([n, s]) => (globalThis as any).pennivo.attachFromPath(n, s),
    [notePath, sourcePath] as const,
  );
const attachPaths = (notePath: string, sourcePaths: string[]) =>
  window.evaluate(
    ([n, s]) => (globalThis as any).pennivo.attachFromPaths(n, s),
    [notePath, sourcePaths] as const,
  );

type Prompt = {
  type?: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  title: string;
  message: string;
  detail?: string;
};
const prompts = (): Promise<Prompt[]> =>
  app.evaluate(() => (globalThis as any).__prompts as Prompt[]);
const resetPrompts = () =>
  app.evaluate(() => {
    (globalThis as any).__prompts = [];
  });
/** The index every following message box "clicks", and how long it stays up. */
const answer = (response: number, delayMs = 0) =>
  app.evaluate(
    (_e, [r, d]) => {
      (globalThis as any).__answer = r;
      (globalThis as any).__delay = d;
    },
    [response, delayMs] as const,
  );
const stubSaveDialog = (filePath: string | null) =>
  app.evaluate(({ dialog }, p) => {
    (dialog as any).showSaveDialog = async () =>
      p ? { canceled: false, filePath: p } : { canceled: true };
  }, filePath);
const stubOpenDialog = (filePath: string) =>
  app.evaluate(({ dialog }, p) => {
    (dialog as any).showOpenDialog = async () => ({
      canceled: false,
      filePaths: [p],
    });
  }, filePath);

async function sendMenu(channel: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, c) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send(c);
  }, channel);
}

async function openNote(name: string) {
  const p = path.join(workspaceDir, name).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  // Wait for THIS note (an earlier one may still be showing).
  await expect(window.locator(".ProseMirror h1")).toHaveText(
    name.replace(/\.md$/, ""),
    { timeout: 15_000 },
  );
}

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-dec-ws-"));
  sourceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-dec-src-"));
  destDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-dec-dest-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-dec-ud-"));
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
    (globalThis as any).__delay = 0;
    (dialog as any).showMessageBox = async (...a: unknown[]) => {
      (globalThis as any).__prompts.push(a[a.length - 1]);
      const d = (globalThis as any).__delay as number;
      if (d > 0) await new Promise((r) => setTimeout(r, d));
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
  for (const d of [workspaceDir, sourceDir, destDir, userDataDir]) {
    if (d) await rm(d, { recursive: true, force: true });
  }
});

test.beforeEach(async () => {
  await resetPrompts();
  await answer(0);
});

// ---------------------------------------------------------------------------
// Decision 3: confirm before copying from a path the renderer supplied
// ---------------------------------------------------------------------------

test.describe("attach by path asks first", () => {
  test("Cancel copies nothing and returns the canceled refusal", async () => {
    const note = path.join(workspaceDir, "c1.md");
    await writeFile(note, "# c1\n");
    const pdf = path.join(sourceDir, "cancel-me.pdf");
    await writeFile(pdf, "pdf");
    await answer(1);
    expect(await attachPath(note, pdf)).toEqual({
      ok: false,
      reason: "canceled",
    });
    expect(await exists(path.join(workspaceDir, "c1-md-images"))).toBe(false);
    const asked = await prompts();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      buttons: ["Attach", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      message: "Attach cancel-me.pdf to this note?",
      detail: `From ${sourceDir}. A copy is saved with the note.`,
    });
  });

  test("Attach copies; the same source is not asked about again this session", async () => {
    const note = path.join(workspaceDir, "c2.md");
    await writeFile(note, "# c2\n");
    const pdf = path.join(sourceDir, "once.pdf");
    await writeFile(pdf, "one");
    const first = (await attachPath(note, pdf)) as any;
    expect(first.ok).toBe(true);
    expect(await prompts()).toHaveLength(1);
    // Even if the dialog would now say Cancel, a remembered file is not asked.
    await answer(1);
    const second = (await attachPath(note, pdf)) as any;
    expect(second.ok).toBe(true);
    expect(second.attachment.displayName).toBe("once 2.pdf");
    expect(await prompts()).toHaveLength(1);
    // Another file still asks (and Cancel is honoured).
    const other = path.join(sourceDir, "another.pdf");
    await writeFile(other, "two");
    expect(await attachPath(note, other)).toEqual({
      ok: false,
      reason: "canceled",
    });
    expect(await prompts()).toHaveLength(2);
  });

  test("a canceled file is asked again next time", async () => {
    const note = path.join(workspaceDir, "c3.md");
    await writeFile(note, "# c3\n");
    const pdf = path.join(sourceDir, "retry.pdf");
    await writeFile(pdf, "r");
    await answer(1);
    expect(await attachPath(note, pdf)).toMatchObject({ reason: "canceled" });
    await answer(0);
    expect(((await attachPath(note, pdf)) as any).ok).toBe(true);
    expect(await prompts()).toHaveLength(2);
  });

  test("files that would be refused are refused without a prompt", async () => {
    const note = path.join(workspaceDir, "c4.md");
    await writeFile(note, "# c4\n");
    const exe = path.join(sourceDir, "setup.exe");
    await writeFile(exe, "MZ");
    expect(await attachPath(note, exe)).toMatchObject({
      ok: false,
      reason: "type-not-allowed",
      name: "setup.exe",
    });
    expect(
      await attachPath(note, path.join(sourceDir, "nope.pdf")),
    ).toMatchObject({ ok: false, reason: "source-missing" });
    expect(await attachPath(note, "relative\\x.pdf")).toMatchObject({
      ok: false,
      reason: "not-local",
    });
    expect(await attachPath(note, "\\\\server\\share\\x.pdf")).toMatchObject({
      ok: false,
      reason: "not-local",
    });
    expect(await prompts()).toHaveLength(0);
    expect(await exists(path.join(workspaceDir, "c4-md-images"))).toBe(false);
  });

  test("the picker route needs no extra confirm: main chose the file", async () => {
    const note = path.join(workspaceDir, "c5.md");
    await writeFile(note, "# c5\n");
    const pdf = path.join(sourceDir, "picked.pdf");
    await writeFile(pdf, "p");
    await stubOpenDialog(pdf);
    const r = (await window.evaluate(
      (n) => (globalThis as any).pennivo.pickAttachment(n),
      note,
    )) as any;
    expect(r.ok).toBe(true);
    expect(await prompts()).toHaveLength(0);
  });

  test("a drop of several files asks once and lists the names", async () => {
    const note = path.join(workspaceDir, "c6.md");
    await writeFile(note, "# c6\n");
    const names = ["a1.pdf", "a2.pdf", "a3.txt"];
    const sources: string[] = [];
    for (const n of names) {
      const p = path.join(sourceDir, `batch-${n}`);
      await writeFile(p, n);
      sources.push(p);
    }
    const exe = path.join(sourceDir, "batch-bad.exe");
    await writeFile(exe, "MZ");
    const results = (await attachPaths(note, [
      sources[0],
      exe,
      sources[1],
      sources[2],
    ])) as any[];
    expect(
      results.map((r) => (r.ok ? r.attachment.displayName : r.reason)),
    ).toEqual([
      "batch-a1.pdf",
      "type-not-allowed",
      "batch-a2.pdf",
      "batch-a3.txt",
    ]);
    const asked = await prompts();
    expect(asked).toHaveLength(1);
    expect(asked[0].message).toBe("Attach 3 files to this note?");
    expect(asked[0].detail).toBe(
      `batch-a1.pdf\nbatch-a2.pdf\nbatch-a3.txt\n\nFrom ${sourceDir}. A copy of each is saved with the note.`,
    );
    expect(asked[0].detail).not.toContain("bad.exe");
    expect(
      (await readdir(path.join(workspaceDir, "c6-md-images", "files"))).sort(),
    ).toEqual(["batch-a1.pdf", "batch-a2.pdf", "batch-a3.txt"]);
  });

  test("a large drop lists at most eight names then 'and N more'", async () => {
    const note = path.join(workspaceDir, "c7.md");
    await writeFile(note, "# c7\n");
    const sources: string[] = [];
    for (let i = 1; i <= 11; i++) {
      const p = path.join(sourceDir, `many-${String(i).padStart(2, "0")}.pdf`);
      await writeFile(p, "x");
      sources.push(p);
    }
    await answer(1);
    const results = (await attachPaths(note, sources)) as any[];
    expect(results.every((r) => r.reason === "canceled")).toBe(true);
    const asked = await prompts();
    expect(asked).toHaveLength(1);
    expect(asked[0].message).toBe("Attach 11 files to this note?");
    const lines = (asked[0].detail ?? "").split("\n");
    expect(lines.slice(0, 8)).toHaveLength(8);
    expect(lines[8]).toBe("and 3 more");
    expect(await exists(path.join(workspaceDir, "c7-md-images"))).toBe(false);
  });

  test("compromised renderer: no route copies without the native confirm", async () => {
    const note = path.join(workspaceDir, "c8.md");
    await writeFile(note, "# c8\n");
    const secret = path.join(sourceDir, "secret.pdf");
    await writeFile(secret, "TOP SECRET");
    // The person says Cancel. Every renderer call must leave no copy behind.
    await answer(1);
    expect(await attachPath(note, secret)).toMatchObject({
      reason: "canceled",
    });
    expect(await attachPaths(note, [secret, secret])).toEqual([
      { ok: false, reason: "canceled" },
      { ok: false, reason: "canceled" },
    ]);
    // Wrong shapes are refused too, never copied.
    expect(
      await window.evaluate(
        (n) => (globalThis as any).pennivo.attachFromPaths(n, "not-a-list"),
        note,
      ),
    ).toHaveLength(1);
    expect(await exists(path.join(workspaceDir, "c8-md-images"))).toBe(false);
    expect(JSON.stringify(await prompts())).not.toContain("TOP SECRET");
    // The same file listed twice in one request is asked about once.
    const asked = await prompts();
    expect(asked.filter((p) => p.message.startsWith("Attach"))).toHaveLength(2);
  });

  test("compromised renderer: a second request while the confirm is up cannot slip through", async () => {
    const note = path.join(workspaceDir, "c9.md");
    await writeFile(note, "# c9\n");
    const a = path.join(sourceDir, "race-a.pdf");
    const b = path.join(sourceDir, "race-b.pdf");
    await writeFile(a, "a");
    await writeFile(b, "b");
    // The first confirm stays up for a while and is then declined.
    await answer(1, 600);
    const [ra, rb] = (await window.evaluate(
      ([n, x, y]) =>
        Promise.all([
          (globalThis as any).pennivo.attachFromPath(n, x),
          (globalThis as any).pennivo.attachFromPath(n, y),
        ]),
      [note, a, b] as const,
    )) as any[];
    expect(ra).toEqual({ ok: false, reason: "canceled" });
    expect(rb).toEqual({ ok: false, reason: "canceled" });
    expect(await prompts()).toHaveLength(1);
    expect(await exists(path.join(workspaceDir, "c9-md-images"))).toBe(false);
  });

  test("a refused location is still refused first, with no prompt", async () => {
    const outsideNote = path.join(sourceDir, "outside.md");
    await writeFile(outsideNote, "# o\n");
    const pdf = path.join(sourceDir, "x.pdf");
    await writeFile(pdf, "x");
    expect(await attachPath(outsideNote, pdf)).toMatchObject({
      ok: false,
      reason: "location-refused",
    });
    expect(await prompts()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Decision 1: Save As with attached files
// ---------------------------------------------------------------------------

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function seedNoteWithAttachments(
  stem: string,
  withImage = false,
): Promise<{ note: string; folder: string; content: string }> {
  const note = path.join(workspaceDir, `${stem}.md`);
  const folder = path.join(workspaceDir, `${stem}-md-images`);
  await mkdir(path.join(folder, "files"), { recursive: true });
  await writeFile(
    path.join(folder, "files", "Q1 report.pdf"),
    Buffer.alloc(2048, 1),
  );
  await writeFile(path.join(folder, "files", "notes.txt"), "hello");
  let content =
    `# ${stem}\n\nSee [Q1 report.pdf](./${stem}-md-images/files/Q1%20report.pdf) and ` +
    `[notes.txt](./${stem}-md-images/files/notes.txt).\n`;
  if (withImage) {
    await writeFile(path.join(folder, "image-1.png"), PNG);
    content += `\n![pic](./${stem}-md-images/image-1.png)\n`;
  }
  await writeFile(note, content, "utf-8");
  return { note, folder, content };
}

const chips = () =>
  window.locator(".ProseMirror a", {
    has: window.locator(".attach-chip__icon"),
  });

async function saveAs(target: string): Promise<void> {
  await stubSaveDialog(target);
  await sendMenu("menu:save-as");
}

test.describe("Save As with attached files", () => {
  test("Copy files: files copied, links rewritten, editor shows working chips, original untouched", async () => {
    test.setTimeout(90_000);
    const { note, folder, content } = await seedNoteWithAttachments("sa1");
    await openNote("sa1.md");
    await expect(chips()).toHaveCount(2);
    await expect(chips().first().locator(".attach-chip__meta")).toHaveText(
      "PDF, 2 KB",
    );

    const target = path.join(destDir, "sa1-copy.md");
    await answer(0);
    await saveAs(target);
    await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);

    const asked = await prompts();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      buttons: ["Copy files", "Do not copy", "Cancel"],
      defaultId: 0,
      cancelId: 2,
      message: "Copy attached files to the new note?",
      detail:
        "This note has 2 attached files, 2 KB in total. Copying puts them in a folder next to the new note. Without copying, the new note's attachment links will not work.",
    });

    // New note: links point at the new folder; files copied byte for byte.
    const saved = await readFile(target, "utf-8");
    expect(saved).toContain("(./sa1-copy-md-images/files/Q1%20report.pdf)");
    expect(saved).toContain("(./sa1-copy-md-images/files/notes.txt)");
    expect(saved).not.toContain("sa1-md-images");
    const newFiles = path.join(destDir, "sa1-copy-md-images", "files");
    expect((await readdir(newFiles)).sort()).toEqual([
      "Q1 report.pdf",
      "notes.txt",
    ]);
    expect(await readFile(path.join(newFiles, "notes.txt"), "utf-8")).toBe(
      "hello",
    );

    // Original note and its files are exactly as they were.
    expect(await readFile(note, "utf-8")).toBe(content);
    expect((await readdir(path.join(folder, "files"))).sort()).toEqual([
      "Q1 report.pdf",
      "notes.txt",
    ]);

    // The open editor now shows the rewritten links with chips that resolve.
    await expect(window.locator(".app-shell, .app-root").first()).toBeVisible();
    await expect(chips()).toHaveCount(2);
    await expect(chips().first().locator(".attach-chip__meta")).toHaveText(
      "PDF, 2 KB",
      { timeout: 10_000 },
    );
    await expect(
      window.locator(".attach-chip--missing, [data-state='missing']"),
    ).toHaveCount(0);
    // Saved and clean: switching notes raises no "Unsaved Changes" question.
    await resetPrompts();
    await writeFile(path.join(workspaceDir, "after.md"), "# after\n");
    await openNote("after.md");
    expect(await prompts()).toHaveLength(0);
    // Back on the copy by hand, a further save changes nothing.
    await stubOpenDialog(target);
    await sendMenu("menu:open");
    await expect(window.locator(".ProseMirror h1")).toHaveText("sa1");
    await expect(chips()).toHaveCount(2);
    await window.locator(".ProseMirror").click();
    await window.keyboard.press("Control+s");
    await window.waitForTimeout(500);
    const resaved = await readFile(target, "utf-8");
    expect(resaved).toContain("(./sa1-copy-md-images/files/Q1%20report.pdf)");
    expect(resaved).not.toContain("sa1-md-images");
  });

  test("Do not copy: new note written as is, no files copied", async () => {
    test.setTimeout(90_000);
    const { content } = await seedNoteWithAttachments("sa2");
    await openNote("sa2.md");
    await expect(chips()).toHaveCount(2);
    const target = path.join(destDir, "sa2-copy.md");
    await answer(1);
    await saveAs(target);
    await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);
    expect(await prompts()).toHaveLength(1);
    expect(await exists(path.join(destDir, "sa2-copy-md-images"))).toBe(false);
    // Links still point at the original folder (the pre-existing behaviour).
    expect(await readFile(target, "utf-8")).toContain("sa2-md-images/files/");
    expect(await readFile(path.join(workspaceDir, "sa2.md"), "utf-8")).toBe(
      content,
    );
  });

  test("Cancel: Save As is abandoned, nothing is written", async () => {
    test.setTimeout(90_000);
    await seedNoteWithAttachments("sa3");
    await openNote("sa3.md");
    const target = path.join(destDir, "sa3-copy.md");
    await answer(2);
    await saveAs(target);
    await expect.poll(async () => (await prompts()).length).toBe(1);
    await window.waitForTimeout(800);
    expect(await exists(target)).toBe(false);
    expect(await exists(path.join(destDir, "sa3-copy-md-images"))).toBe(false);
    // Still on the original note: Ctrl+S saves it in place.
    await window.locator(".ProseMirror").click();
    await window.keyboard.press("End");
    await window.keyboard.type(" edited");
    await window.keyboard.press("Control+s");
    await expect
      .poll(() => readFile(path.join(workspaceDir, "sa3.md"), "utf-8"))
      .toContain("edited");
  });

  test("copy failure: the person is told, nothing half-written is left", async () => {
    test.setTimeout(90_000);
    await seedNoteWithAttachments("sa4");
    await openNote("sa4.md");
    const target = path.join(destDir, "sa4-copy.md");
    // A plain file where the new attachments folder must go.
    await writeFile(path.join(destDir, "sa4-copy-md-images"), "in the way");
    await answer(0);
    await saveAs(target);
    await expect.poll(async () => (await prompts()).length).toBe(2);
    const asked = await prompts();
    expect(asked[1]).toMatchObject({
      type: "error",
      message: "Could not copy the attached files.",
      detail:
        "The new note was not saved and nothing was changed. Try again, or choose Do not copy.",
    });
    expect(await exists(target)).toBe(false);
    expect(
      await readFile(path.join(destDir, "sa4-copy-md-images"), "utf-8"),
    ).toBe("in the way");
  });

  test("a clash in the new folder renames the copy and the link follows", async () => {
    test.setTimeout(90_000);
    await seedNoteWithAttachments("sa5");
    await openNote("sa5.md");
    const target = path.join(destDir, "sa5-copy.md");
    const newFiles = path.join(destDir, "sa5-copy-md-images", "files");
    await mkdir(newFiles, { recursive: true });
    await writeFile(path.join(newFiles, "notes.txt"), "KEEP ME");
    await answer(0);
    await saveAs(target);
    await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);
    expect(await readFile(path.join(newFiles, "notes.txt"), "utf-8")).toBe(
      "KEEP ME",
    );
    expect(await readFile(path.join(newFiles, "notes 2.txt"), "utf-8")).toBe(
      "hello",
    );
    expect(await readFile(target, "utf-8")).toContain(
      "(./sa5-copy-md-images/files/notes%202.txt)",
    );
  });

  test("a note with no attachments saves as before, with no question", async () => {
    test.setTimeout(90_000);
    const note = path.join(workspaceDir, "sa6.md");
    await writeFile(note, "# sa6\n\nplain\n");
    await openNote("sa6.md");
    const target = path.join(destDir, "sa6-copy.md");
    await saveAs(target);
    await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);
    expect(await prompts()).toHaveLength(0);
  });

  test("images only: the question covers them, Copy copies and rewrites", async () => {
    test.setTimeout(90_000);
    const note = path.join(workspaceDir, "sa7.md");
    const folder = path.join(workspaceDir, "sa7-md-images");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "image-1.png"), PNG);
    await writeFile(note, "# sa7\n\n![pic](./sa7-md-images/image-1.png)\n");
    await openNote("sa7.md");
    const target = path.join(destDir, "sa7-copy.md");
    await answer(0);
    await saveAs(target);
    await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);
    const asked = await prompts();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      buttons: ["Copy files", "Do not copy", "Cancel"],
      defaultId: 0,
      cancelId: 2,
      message: "Copy this note's images to the new note?",
      detail:
        "This note has 1 image, 68 B in total. Copying puts them in a folder next to the new note. Without copying, the new note's images will not show.",
    });
    expect(
      (await readFile(path.join(destDir, "sa7-copy-md-images", "image-1.png")))
        .length,
    ).toBe(PNG.length);
    expect(await readFile(target, "utf-8")).toContain(
      "(./sa7-copy-md-images/image-1.png)",
    );
    expect(await readFile(target, "utf-8")).not.toContain("sa7-md-images");
  });

  test("images only, Do not copy: markdown only, as before", async () => {
    test.setTimeout(90_000);
    const note = path.join(workspaceDir, "sa7b.md");
    const folder = path.join(workspaceDir, "sa7b-md-images");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "image-1.png"), PNG);
    await writeFile(note, "# sa7b\n\n![pic](./sa7b-md-images/image-1.png)\n");
    await openNote("sa7b.md");
    const target = path.join(destDir, "sa7b-copy.md");
    await answer(1);
    await saveAs(target);
    await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);
    expect(await prompts()).toHaveLength(1);
    expect(await exists(path.join(destDir, "sa7b-copy-md-images"))).toBe(false);
    expect(await readFile(target, "utf-8")).toContain(
      "./sa7b-md-images/image-1.png",
    );
  });

  test("images and attachments: one question, both copied, both kinds of link rewritten", async () => {
    test.setTimeout(90_000);
    await seedNoteWithAttachments("sa8", true);
    await openNote("sa8.md");
    const target = path.join(destDir, "sa8-copy.md");
    await answer(0);
    await saveAs(target);
    await expect.poll(() => exists(target), { timeout: 15_000 }).toBe(true);
    const asked = await prompts();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      buttons: ["Copy files", "Do not copy", "Cancel"],
      message: "Copy this note's images and attached files to the new note?",
      detail:
        "This note has 1 image and 2 attached files, 2.1 KB in total. Copying puts them in a folder next to the new note. Without copying, the new note's images and attachment links will not work.",
    });
    const saved = await readFile(target, "utf-8");
    expect(saved).toContain("(./sa8-copy-md-images/files/notes.txt)");
    expect(saved).toContain("(./sa8-copy-md-images/image-1.png)");
    expect(saved).not.toContain("sa8-md-images");
    expect(
      await exists(path.join(destDir, "sa8-copy-md-images", "image-1.png")),
    ).toBe(true);
  });
});
