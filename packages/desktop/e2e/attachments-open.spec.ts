// Ctrl+Click on an attachment chip, driven through the real app. The system
// calls are replaced in the main process (shell.openPath, shell.showItemInFolder,
// dialog.showMessageBox), so no file or app is ever really opened and no
// native window appears.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { mkdtemp, mkdir, writeFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
const NOTE = "open.md";
const FOLDER = "open-md-images";

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let userDataDir: string;
let filesDir: string;

/** A stored (uncompressed) zip with the given entries. */
function zip(entries: { name: string; data: string }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const body = Buffer.from(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const TYPES =
  '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';

const link = (name: string) =>
  `[${name}](./${FOLDER}/files/${encodeURIComponent(name)})`;

const chipFor = (name: string) =>
  window.locator(".ProseMirror a", { hasText: name }).first();

const opened = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as any).__opened as string[]);
const revealed = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as any).__revealed as string[]);
const prompts = (): Promise<any[]> =>
  app.evaluate(() => (globalThis as any).__prompts as any[]);
const reset = () =>
  app.evaluate(() => {
    (globalThis as any).__opened = [];
    (globalThis as any).__revealed = [];
    (globalThis as any).__prompts = [];
    (globalThis as any).__answer = 1;
    (globalThis as any).__delay = 0;
  });
const answer = (response: number) =>
  app.evaluate((_e, r) => {
    (globalThis as any).__answer = r;
  }, response);

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-open-ws-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-open-ud-"));
  await writeFile(
    path.join(userDataDir, "sidebar-folder.json"),
    JSON.stringify(workspaceDir),
    "utf-8",
  );
  filesDir = path.join(workspaceDir, FOLDER, "files");
  await mkdir(filesDir, { recursive: true });
  await writeFile(path.join(filesDir, "Plan.pdf"), Buffer.alloc(2048, 1));
  await writeFile(
    path.join(filesDir, "Clean.docx"),
    zip([
      { name: "[Content_Types].xml", data: TYPES },
      { name: "word/document.xml", data: "<w:document/>" },
    ]),
  );
  await writeFile(
    path.join(filesDir, "Macro.docx"),
    zip([
      { name: "[Content_Types].xml", data: TYPES },
      { name: "word/vbaProject.bin", data: "x" },
    ]),
  );
  await writeFile(path.join(filesDir, "Broken.docx"), "just some text");
  await writeFile(path.join(filesDir, "Case.docx"), "just some text");
  await writeFile(path.join(filesDir, "setup.exe"), "MZ");
  await mkdir(path.join(filesDir, "Folder.pdf"));
  await writeFile(
    path.join(workspaceDir, NOTE),
    [
      "# open",
      "",
      `one ${link("Plan.pdf")} end`,
      "",
      `two ${link("Clean.docx")} end`,
      "",
      `three ${link("Macro.docx")} end`,
      "",
      `four ${link("Broken.docx")} end`,
      "",
      `five ${link("setup.exe")} end`,
      "",
      `six ${link("Gone.pdf")} end`,
      "",
      `seven ${link("Folder.pdf")} end`,
      "",
      `eight [Totally different words](./${FOLDER}/files/Plan.pdf) end`,
      "",
      `nine [shouting](./${FOLDER}/files/CASE.docx) end`,
      "",
      "Last line plain.",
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
  await app.evaluate(({ dialog, shell }) => {
    (globalThis as any).__opened = [];
    (globalThis as any).__revealed = [];
    (globalThis as any).__prompts = [];
    (globalThis as any).__answer = 1;
    (globalThis as any).__openError = "";
    (globalThis as any).__delay = 0;
    (dialog as any).showMessageBox = async (...a: unknown[]) => {
      (globalThis as any).__prompts.push(a[a.length - 1]);
      await new Promise((r) => setTimeout(r, (globalThis as any).__delay));
      return { response: (globalThis as any).__answer, checkboxChecked: false };
    };
    (shell as any).showItemInFolder = (p: string) => {
      (globalThis as any).__revealed.push(p);
    };
    (shell as any).openExternal = async (u: string) => {
      (globalThis as any).__opened.push(`external:${u}`);
    };
    (shell as any).openPath = async (p: string) => {
      (globalThis as any).__opened.push(p);
      return (globalThis as any).__openError as string;
    };
  });
  const p = path.join(workspaceDir, NOTE).replace(/\\/g, "/");
  await window.locator(`[data-path="${p}"]`).click();
  await expect(window.locator(".ProseMirror h1")).toHaveText("open", {
    timeout: 15_000,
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
  try {
    await rmdir(path.join(filesDir, "Folder.pdf"));
  } catch {
    // ignore
  }
  for (const d of [workspaceDir, userDataDir]) {
    if (d) await rm(d, { recursive: true, force: true });
  }
});

test.beforeEach(async () => {
  await reset();
  await app.evaluate(() => {
    (globalThis as any).__openError = "";
  });
});

const MACRO_DETAIL =
  "Macros are small programs inside a document. Pennivo does not open files that contain them. You can open the file yourself from its folder.";

test.describe("Ctrl+Click on an attachment", () => {
  test("a pdf opens once with the absolute path, no window", async () => {
    await chipFor("Plan.pdf")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(opened).toEqual([path.join(filesDir, "Plan.pdf")]);
    expect(await prompts()).toEqual([]);
    expect(await revealed()).toEqual([]);
  });

  test("a clean docx opens, no window", async () => {
    await chipFor("Clean.docx")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(opened).toEqual([path.join(filesDir, "Clean.docx")]);
    expect(await prompts()).toEqual([]);
  });

  test("a docx with macros is not opened; Show in folder reveals it", async () => {
    await answer(0);
    await chipFor("Macro.docx")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    const [w] = await prompts();
    expect(w).toMatchObject({
      buttons: ["Show in folder", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      title: "File not opened",
      message: "Macro.docx contains macros.",
      detail: MACRO_DETAIL,
    });
    await expect.poll(revealed).toEqual([path.join(filesDir, "Macro.docx")]);
    expect(await opened()).toEqual([]);
  });

  test("a docx with macros: Cancel reveals nothing", async () => {
    await answer(1);
    await chipFor("Macro.docx")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    expect(await revealed()).toEqual([]);
    expect(await opened()).toEqual([]);
  });

  test("a docx that is just text gets the could-not-check window", async () => {
    await chipFor("Broken.docx")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    const [w] = await prompts();
    expect(w).toMatchObject({
      buttons: ["Show in folder", "Cancel"],
      title: "File not opened",
      message: "Pennivo could not check Broken.docx for macros.",
      detail:
        "The file may be damaged, or in a form Pennivo cannot read. It was not opened. You can open the file yourself from its folder.",
    });
    expect(await opened()).toEqual([]);
  });

  test("a hand-written link to an exe gets the wrong-type window", async () => {
    await chipFor("setup.exe")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    const [w] = await prompts();
    expect(w).toMatchObject({
      buttons: ["Show in folder", "Cancel"],
      title: "File not opened",
      message: "Pennivo does not open this type of file.",
      detail:
        "setup.exe is not a document, image, audio or video file. You can open it yourself from its folder.",
    });
    expect(await opened()).toEqual([]);
  });

  test("a chip whose file was deleted does nothing", async () => {
    await chipFor("Gone.pdf")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await window.waitForTimeout(500);
    expect(await opened()).toEqual([]);
    expect(await prompts()).toEqual([]);
    expect(await revealed()).toEqual([]);
  });

  test("a folder named like a pdf is never opened", async () => {
    await chipFor("Folder.pdf")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await window.waitForTimeout(500);
    expect(await opened()).toEqual([]);
    expect(await prompts()).toEqual([]);
  });

  test("a system error from openPath shows the could-not-open window", async () => {
    await app.evaluate(() => {
      (globalThis as any).__openError = "No application is associated";
    });
    await answer(0);
    await chipFor("Plan.pdf")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    const [w] = await prompts();
    expect(w).toMatchObject({
      title: "File not opened",
      message: "Plan.pdf could not be opened.",
    });
    await expect.poll(revealed).toEqual([path.join(filesDir, "Plan.pdf")]);
  });

  test("Ctrl+Click on the icon opens the file", async () => {
    await chipFor("Plan.pdf")
      .locator(".attach-chip__icon")
      .click({ modifiers: ["Control"] });
    await expect.poll(opened).toEqual([path.join(filesDir, "Plan.pdf")]);
    expect(await prompts()).toEqual([]);
    expect(await revealed()).toEqual([]);
  });

  test("Ctrl+Click on the size text opens the file", async () => {
    await chipFor("Plan.pdf")
      .locator(".attach-chip__meta")
      .click({ modifiers: ["Control"] });
    await expect.poll(opened).toEqual([path.join(filesDir, "Plan.pdf")]);
    expect(await prompts()).toEqual([]);
    expect(await revealed()).toEqual([]);
  });

  test("Ctrl+Click on the icon of a docx with macros shows the window", async () => {
    await chipFor("Macro.docx")
      .locator(".attach-chip__icon")
      .click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    expect(await opened()).toEqual([]);
  });

  test("Ctrl+Click on the folder button still shows the file in its folder", async () => {
    await chipFor("Plan.pdf")
      .locator(".attach-chip__go")
      .click({ modifiers: ["Control"] });
    await expect.poll(revealed).toEqual([path.join(filesDir, "Plan.pdf")]);
    expect(await opened()).toEqual([]);
    expect(await prompts()).toEqual([]);
  });

  test("a plain click on the icon or the size text opens nothing", async () => {
    await chipFor("Plan.pdf").locator(".attach-chip__icon").click();
    await chipFor("Plan.pdf").locator(".attach-chip__meta").click();
    await window.waitForTimeout(500);
    expect(await opened()).toEqual([]);
    expect(await prompts()).toEqual([]);
    expect(await revealed()).toEqual([]);
  });

  test("Ctrl+Click on the first and last pixel of the name opens the file", async () => {
    const name = chipFor("Plan.pdf").locator(".attach-chip__name");
    const box = (await name.boundingBox())!;
    await name.click({
      modifiers: ["Control"],
      position: { x: 0.5, y: box.height / 2 },
    });
    await expect.poll(opened).toHaveLength(1);
    await name.click({
      modifiers: ["Control"],
      position: { x: box.width - 0.5, y: box.height / 2 },
    });
    await expect.poll(opened).toHaveLength(2);
  });

  test("a chip whose label was edited still opens the real file", async () => {
    await chipFor("Totally different words")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(opened).toEqual([path.join(filesDir, "Plan.pdf")]);
  });

  test("the window names the file as it is on disk, not as the link spells it", async () => {
    await chipFor("shouting")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    const [w] = await prompts();
    expect(w.message).toBe("Pennivo could not check Case.docx for macros.");
  });

  test("Ctrl+Click with text selected elsewhere still opens the file", async () => {
    await window.locator(".ProseMirror h1").click({ clickCount: 3 });
    await chipFor("Plan.pdf")
      .locator(".attach-chip__name")
      .click({ modifiers: ["Control"] });
    await expect.poll(opened).toEqual([path.join(filesDir, "Plan.pdf")]);
  });

  test("two fast Ctrl+Clicks show one window and open once", async () => {
    await app.evaluate(() => {
      (globalThis as any).__delay = 800;
    });
    const name = chipFor("Macro.docx").locator(".attach-chip__name");
    await name.click({ modifiers: ["Control"] });
    await name.click({ modifiers: ["Control"] });
    await expect.poll(prompts).toHaveLength(1);
    await window.waitForTimeout(1200);
    expect(await prompts()).toHaveLength(1);
    expect(await opened()).toEqual([]);
  });

  test("a plain click opens nothing", async () => {
    await chipFor("Plan.pdf").locator(".attach-chip__name").click();
    await window.waitForTimeout(500);
    expect(await opened()).toEqual([]);
    expect(await prompts()).toEqual([]);
  });
});

test.describe("hover text", () => {
  test("a pdf offers Ctrl+Click, an exe does not", async () => {
    const bar = window.locator(".link-url-preview");
    await chipFor("Plan.pdf").locator(".attach-chip__name").hover();
    await expect(bar).toHaveText(
      `${FOLDER}/files/Plan.pdf  ·  Ctrl+Click to open  ·  Alt+Enter to show in folder`,
    );
    await window.mouse.move(2, 2);
    await chipFor("setup.exe").locator(".attach-chip__name").hover();
    await expect(bar).toHaveText(
      `${FOLDER}/files/setup.exe  ·  Alt+Enter to show in folder`,
    );
    await window.mouse.move(2, 2);
  });
});
