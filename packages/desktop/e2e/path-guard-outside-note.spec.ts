// Phase 0b: a note outside every workspace keeps working when the person
// reached it the normal way. Covers the round trip (open through a dialog,
// edit, save, insert an image, Save As elsewhere, save again), a recent file
// after a restart, a file passed on the command line, a second-instance
// launch, and the one confirm for a dragged-in file nobody granted.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");

// 1x1 PNG.
const PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication | undefined;
let window: Page;
const temps: string[] = [];

async function temp(prefix: string): Promise<string> {
  const d = await mkdtemp(path.join(tmpdir(), `pennivo-e2e-${prefix}-`));
  temps.push(d);
  return d;
}

async function launch(
  userDataDir: string,
  extraArgs: string[] = [],
): Promise<void> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k !== "ELECTRON_RUN_AS_NODE" && typeof v === "string") env[k] = v;
  }
  app = await electron.launch({
    args: [REPO_PACKAGE_DIR, `--user-data-dir=${userDataDir}`, ...extraArgs],
    env,
    timeout: 30_000,
  });
  // Record every confirm prompt and answer Cancel until a test says otherwise.
  // The first evaluate can race the app's own startup ("Execution context was
  // destroyed"), so it is retried.
  for (let attempt = 1; ; attempt++) {
    try {
      await app.evaluate(({ dialog }) => {
        (globalThis as any).__prompts = [];
        (globalThis as any).__answer = 0;
        (dialog as any).showMessageBox = async (...a: unknown[]) => {
          (globalThis as any).__prompts.push(a[a.length - 1]);
          return {
            response: (globalThis as any).__answer,
            checkboxChecked: false,
          };
        };
      });
      break;
    } catch (err) {
      if (attempt >= 5) throw err;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  window = await app.firstWindow();
  await window.waitForSelector(".app-shell, .app-root, [data-app-ready]", {
    timeout: 20_000,
  });
}

async function closeApp(): Promise<void> {
  if (!app) return;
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
  app = undefined;
}

const prompts = (): Promise<any[]> =>
  app!.evaluate(() => (globalThis as any).__prompts);

async function stubDialog(
  kind: "showOpenDialog" | "showSaveDialog",
  filePath: string,
): Promise<void> {
  await app!.evaluate(
    ({ dialog }, [k, p]) => {
      (dialog as any)[k as string] = async () =>
        k === "showOpenDialog"
          ? { canceled: false, filePaths: [p] }
          : { canceled: false, filePath: p };
    },
    [kind, filePath] as const,
  );
}

async function sendMenu(channel: string): Promise<void> {
  await app!.evaluate(({ BrowserWindow }, c) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send(c);
  }, channel);
}

test.afterEach(async () => {
  await closeApp();
  while (temps.length) {
    await rm(temps.pop()!, { recursive: true, force: true }).catch(() => {});
  }
});

test("open from a dialog, edit, save, insert an image, Save As elsewhere, save again", async () => {
  test.setTimeout(120_000);
  const ws = await temp("pg-ws");
  const docs = await temp("pg-docs");
  const elsewhere = await temp("pg-else");
  const imgSrc = await temp("pg-img");
  const ud = await temp("pg-ud");
  await writeFile(path.join(ws, "inside.md"), "# Inside\n");
  await writeFile(path.join(docs, "outside.md"), "# Outside\n\nbody\n");
  await writeFile(path.join(imgSrc, "pic.png"), PNG_BUFFER);
  await writeFile(
    path.join(ud, "sidebar-folder.json"),
    JSON.stringify(ws),
    "utf-8",
  );
  await launch(ud);
  await window.waitForSelector(".sidebar", { timeout: 20_000 });

  const outside = path.join(docs, "outside.md");
  await stubDialog("showOpenDialog", outside);
  await sendMenu("menu:open");
  await expect(window.locator(".ProseMirror")).toContainText("body", {
    timeout: 10_000,
  });

  // Edit and save.
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type(" first edit");
  await window.keyboard.press("Control+s");
  await expect.poll(() => readFile(outside, "utf-8")).toContain("first edit");
  await expect(window.locator(".toast")).toHaveCount(0);

  // Insert an image: it lands in the note's own sidecar folder.
  await stubDialog("showOpenDialog", path.join(imgSrc, "pic.png"));
  await window.locator('button[aria-label="Image"]').click();
  await expect(
    window.locator(".ProseMirror img:not(.ProseMirror-separator)"),
  ).toHaveCount(1, { timeout: 10_000 });
  const sidecar = path.join(docs, "outside-md-images");
  await expect
    .poll(
      async () =>
        (await readdir(sidecar)).filter((n) => /^image-.*\.png$/.test(n))
          .length,
    )
    .toBe(1);
  await window.keyboard.press("Control+s");
  await expect
    .poll(() => readFile(outside, "utf-8"))
    .toMatch(/!\[\]\(\.\/outside-md-images\/image-.*\.png\)/);

  // Save As somewhere else, keep typing, save again.
  const copy = path.join(elsewhere, "copy.md");
  await stubDialog("showSaveDialog", copy);
  await sendMenu("menu:save-as");
  await expect
    .poll(() => readFile(copy, "utf-8").catch(() => ""))
    .toContain("first edit");
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type(" second edit");
  await window.keyboard.press("Control+s");
  await expect.poll(() => readFile(copy, "utf-8")).toContain("second edit");

  // The note has an image, so Save As asked once whether to copy it (the stub
  // answers Copy files). The copy is already in the new sidecar folder.
  const askedAtSaveAs = await prompts();
  expect(askedAtSaveAs).toHaveLength(1);
  expect(askedAtSaveAs[0].message).toBe(
    "Copy this note's images to the new note?",
  );
  expect(await readdir(path.join(elsewhere, "copy-md-images"))).toHaveLength(1);

  // The new location has its own sidecar grant: a new image goes in beside it.
  await stubDialog("showOpenDialog", path.join(imgSrc, "pic.png"));
  await window.locator('button[aria-label="Image"]').click();
  await expect
    .poll(async () => {
      try {
        return (await readdir(path.join(elsewhere, "copy-md-images"))).length;
      } catch {
        return 0;
      }
    })
    .toBe(2);

  // The original was never touched by the second save.
  expect(await readFile(outside, "utf-8")).not.toContain("second edit");
  expect(await prompts()).toHaveLength(1);
  await expect(window.locator(".toast", { hasText: "can't" })).toHaveCount(0);
});

test("a recent file reopens and saves after a restart, with no prompt", async () => {
  test.setTimeout(120_000);
  const ws = await temp("pg-ws");
  const docs = await temp("pg-docs");
  const ud = await temp("pg-ud");
  await writeFile(path.join(docs, "recent.md"), "# Recent\n\nrecent body\n");
  await writeFile(path.join(docs, "other.md"), "# Other\n");
  await writeFile(
    path.join(ud, "sidebar-folder.json"),
    JSON.stringify(ws),
    "utf-8",
  );
  const recent = path.join(docs, "recent.md");

  // Run 1: open it through the dialog so it lands in the recent list.
  await launch(ud);
  await stubDialog("showOpenDialog", recent);
  await sendMenu("menu:open");
  await expect(window.locator(".ProseMirror")).toContainText("recent body", {
    timeout: 10_000,
  });
  await closeApp();

  // Run 2: a fresh process. Reopen from Recent and save.
  await launch(ud);
  const recents = await window.evaluate(() =>
    (globalThis as any).pennivo.getRecentFiles(),
  );
  expect(recents).toContain(recent);
  const opened = await window.evaluate(
    (p) => (globalThis as any).pennivo.openFilePath(p),
    recent,
  );
  expect(opened).toMatchObject({ filePath: recent });
  expect(
    await window.evaluate(
      (p) =>
        (globalThis as any).pennivo.saveFile(
          p,
          "# Recent\n\nsaved after restart\n",
        ),
      recent,
    ),
  ).toBe(true);
  expect(await readFile(recent, "utf-8")).toContain("saved after restart");
  expect(await prompts()).toHaveLength(0);

  // A file that is not in Recent still has to be confirmed.
  const other = await window.evaluate(
    (p) => (globalThis as any).pennivo.openFilePath(p),
    path.join(docs, "other.md"),
  );
  expect(other).toBeNull();
  expect(await prompts()).toHaveLength(1);
});

test("a file passed on the command line opens and saves, with no prompt", async () => {
  test.setTimeout(120_000);
  const ws = await temp("pg-ws");
  const docs = await temp("pg-docs");
  const ud = await temp("pg-ud");
  await writeFile(
    path.join(docs, "argv.md"),
    "# Argv\n\nfrom the command line\n",
  );
  await writeFile(
    path.join(ud, "sidebar-folder.json"),
    JSON.stringify(ws),
    "utf-8",
  );
  const file = path.join(docs, "argv.md");
  await launch(ud, [file]);
  await expect(window.locator(".ProseMirror")).toContainText(
    "from the command line",
    { timeout: 15_000 },
  );
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type(" typed");
  await window.keyboard.press("Control+s");
  await expect.poll(() => readFile(file, "utf-8")).toContain("typed");
  expect(await prompts()).toHaveLength(0);
});

test("a second-instance launch grants the file it passes", async () => {
  test.setTimeout(120_000);
  const ws = await temp("pg-ws");
  const docs = await temp("pg-docs");
  const ud = await temp("pg-ud");
  await writeFile(
    path.join(docs, "second.md"),
    "# Second\n\nfrom a second launch\n",
  );
  await writeFile(
    path.join(ud, "sidebar-folder.json"),
    JSON.stringify(ws),
    "utf-8",
  );
  const file = path.join(docs, "second.md");
  await launch(ud);
  await window.waitForSelector(".sidebar", { timeout: 20_000 });
  // What Electron does when a second copy is started with a file argument.
  await app!.evaluate(({ app: electronApp }, f) => {
    electronApp.emit("second-instance", {}, ["pennivo.exe", f], "");
  }, file);
  await expect(window.locator(".ProseMirror")).toContainText(
    "from a second launch",
    { timeout: 10_000 },
  );
  await window.locator(".ProseMirror").click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type(" more");
  await window.keyboard.press("Control+s");
  await expect.poll(() => readFile(file, "utf-8")).toContain("more");
  expect(await prompts()).toHaveLength(0);
});

test("a dragged-in file nobody granted asks once; Open grants it", async () => {
  test.setTimeout(120_000);
  const ws = await temp("pg-ws");
  const docs = await temp("pg-docs");
  const ud = await temp("pg-ud");
  await writeFile(path.join(ws, "inside.md"), "# Inside\n");
  await writeFile(path.join(docs, "dropped.md"), "# Dropped\n\ndropped body\n");
  await writeFile(path.join(docs, "plain.txt"), "plain text");
  await writeFile(path.join(docs, "data.json"), "{}");
  await mkdir(path.join(docs, "sub"));
  await writeFile(
    path.join(ud, "sidebar-folder.json"),
    JSON.stringify(ws),
    "utf-8",
  );
  await launch(ud);
  await window.waitForSelector(".sidebar", { timeout: 20_000 });
  const open = (p: string) =>
    window.evaluate((x) => (globalThis as any).pennivo.openFilePath(x), p);

  // Inside the workspace: no question.
  expect(await open(path.join(ws, "inside.md"))).toMatchObject({
    content: "# Inside\n",
  });
  expect(await prompts()).toHaveLength(0);

  // Not a markdown or text file: refused, no question.
  expect(await open(path.join(docs, "data.json"))).toBeNull();
  expect(await prompts()).toHaveLength(0);

  // Markdown outside: asks. Cancel is the default and returns nothing.
  const dropped = path.join(docs, "dropped.md");
  expect(await open(dropped)).toBeNull();
  let seen = await prompts();
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({
    type: "question",
    buttons: ["Cancel", "Open"],
    defaultId: 0,
    cancelId: 0,
    message: `Open dropped.md from ${docs}?`,
  });
  // Declining adds nothing to Recent (the workspace note opened above is there).
  expect(
    await window.evaluate(() => (globalThis as any).pennivo.getRecentFiles()),
  ).not.toContain(dropped);

  // Open: opens, grants, and asks no more.
  await app!.evaluate(() => {
    (globalThis as any).__answer = 1;
  });
  expect(await open(dropped)).toMatchObject({
    filePath: dropped,
    content: "# Dropped\n\ndropped body\n",
  });
  expect(await prompts()).toHaveLength(2);
  expect(await open(dropped)).toMatchObject({ filePath: dropped });
  expect(
    await window.evaluate(
      (p) => (globalThis as any).pennivo.saveFile(p, "# Dropped\n\nedited\n"),
      dropped,
    ),
  ).toBe(true);
  expect(await readFile(dropped, "utf-8")).toContain("edited");
  expect(await prompts()).toHaveLength(2);

  // .txt asks too; its neighbour in the same folder is still separate.
  expect(await open(path.join(docs, "plain.txt"))).toMatchObject({
    content: "plain text",
  });
  expect(await prompts()).toHaveLength(3);
  expect(
    await window
      .evaluate(
        (p) => (globalThis as any).pennivo.saveFile(p, "x"),
        path.join(docs, "data.json"),
      )
      .catch(() => "rejected"),
  ).toBe("rejected");
  expect(await readFile(path.join(docs, "data.json"), "utf-8")).toBe("{}");
});
