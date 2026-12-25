// Attachments (non-visual half): the attachment:* IPC through the preload API,
// and the lifecycle of a note's <note>-md-images/files/ folder through rename,
// move, trash, restore and permanent delete. shell.showItemInFolder is
// replaced with a recorder so no Explorer window opens.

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

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let sourceDir: string;
let userDataDir: string;

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/* eslint-disable @typescript-eslint/ban-ts-comment */
const attachPath = (notePath: string, sourcePath: string) =>
  window.evaluate(
    ([n, s]) => (globalThis as any).pennivo.attachFromPath(n, s),
    [notePath, sourcePath] as const,
  );
const inspect = (notePath: string, href: string) =>
  window.evaluate(
    ([n, h]) => (globalThis as any).pennivo.inspectAttachment(n, h),
    [notePath, href] as const,
  );
const reveal = (notePath: string, href: string) =>
  window.evaluate(
    ([n, h]) => (globalThis as any).pennivo.revealAttachment(n, h),
    [notePath, href] as const,
  );
const revealedPaths = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as any).__revealed as string[]);

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-att-ws-"));
  sourceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-att-src-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-att-ud-"));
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
  await app.evaluate(({ shell, dialog }) => {
    // A file attached by path is confirmed by the main process (see
    // attachments-decisions.spec.ts). Here the stub clicks "Attach" and
    // records what was asked.
    (globalThis as any).__prompts = [];
    (dialog as any).showMessageBox = async (...a: unknown[]) => {
      (globalThis as any).__prompts.push(a[a.length - 1]);
      return { response: 0, checkboxChecked: false };
    };
    (globalThis as any).__revealed = [];
    shell.showItemInFolder = (p: string) => {
      (globalThis as any).__revealed.push(p);
    };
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
  for (const d of [workspaceDir, sourceDir, userDataDir]) {
    if (d) await rm(d, { recursive: true, force: true });
  }
});

test("attach by path, collision suffix, refusals, inspect and reveal", async () => {
  const note = path.join(workspaceDir, "att.md");
  await writeFile(note, "# att\n", "utf-8");
  const pdf = path.join(sourceDir, "Q1 report.PDF");
  await writeFile(pdf, "pdf bytes");

  const first = (await attachPath(note, pdf)) as any;
  expect(first).toEqual({
    ok: true,
    attachment: {
      displayName: "Q1 report.pdf",
      href: "./att-md-images/files/Q1%20report.pdf",
      size: 9,
      kind: "PDF",
      renamed: false,
      requestedName: "Q1 report.pdf",
    },
  });
  expect(JSON.stringify(first)).not.toContain(sourceDir);
  const dest = path.join(
    workspaceDir,
    "att-md-images",
    "files",
    "Q1 report.pdf",
  );
  expect(await readFile(dest, "utf-8")).toBe("pdf bytes");

  // Same name again: " 2" suffix, existing file untouched, rename reported.
  await writeFile(pdf, "second");
  const second = (await attachPath(note, pdf)) as any;
  expect(second.ok).toBe(true);
  expect(second.attachment.displayName).toBe("Q1 report 2.pdf");
  expect(second.attachment.renamed).toBe(true);
  expect(second.attachment.requestedName).toBe("Q1 report.pdf");
  expect(await readFile(dest, "utf-8")).toBe("pdf bytes");

  // A png chosen through Attach is an attachment in files/, not an image.
  const png = path.join(sourceDir, "pic.png");
  await writeFile(png, "png");
  const pngRes = (await attachPath(note, png)) as any;
  expect(pngRes.attachment.href).toBe("./att-md-images/files/pic.png");

  // Refused types write nothing new.
  const before = await readdir(
    path.join(workspaceDir, "att-md-images", "files"),
  );
  for (const name of [
    "tool.exe",
    "run.bat",
    "s.lnk",
    "page.html",
    "x.svg",
    "noext",
  ]) {
    const p = path.join(sourceDir, name);
    await writeFile(p, "x");
    expect(await attachPath(note, p)).toMatchObject({
      ok: false,
      reason: "type-not-allowed",
    });
  }
  expect(await attachPath(note, "\\\\server\\share\\a.pdf")).toEqual({
    ok: false,
    reason: "not-local",
  });
  expect(await attachPath(note, path.join(sourceDir, "gone.pdf"))).toEqual({
    ok: false,
    reason: "source-missing",
  });
  expect(
    await readdir(path.join(workspaceDir, "att-md-images", "files")),
  ).toEqual(before);

  // Inspect: ok, missing, outside. Nothing is opened.
  expect(await inspect(note, first.attachment.href)).toEqual({
    status: "ok",
    leaf: "Q1 report.pdf",
    size: 9,
    kind: "PDF",
    allowed: true,
  });
  expect(
    ((await inspect(note, "./att-md-images/files/nope.pdf")) as any).status,
  ).toBe("missing");
  for (const bad of [
    "../x.pdf",
    "./att-md-images/files/../../x.pdf",
    "C:\\Windows\\System32\\calc.exe",
    "\\\\server\\share\\a.pdf",
    "file:///C:/x.exe",
    "./other-md-images/files/a.pdf",
    "./att-md-images/files/a.txt:evil.exe",
  ]) {
    expect(((await inspect(note, bad)) as any).status).toBe("outside");
  }

  // Reveal: only after the full resolve passes; shell gets the real path.
  expect(await reveal(note, first.attachment.href)).toBe(true);
  expect(await reveal(note, "./att-md-images/files/nope.pdf")).toBe(false);
  expect(await reveal(note, "..\\evil.exe")).toBe(false);
  expect(await revealedPaths()).toEqual([dest]);
});

test("files/ survives rename (including a merge), move, trash, restore and permanent delete", async () => {
  // Rename promotes the folder whole.
  const life = path.join(workspaceDir, "life.md");
  await mkdir(path.join(workspaceDir, "life-md-images", "files"), {
    recursive: true,
  });
  await writeFile(
    path.join(workspaceDir, "life-md-images", "files", "a.pdf"),
    "A",
  );
  await writeFile(
    path.join(workspaceDir, "life-md-images", "image-1.png"),
    "I",
  );
  await writeFile(
    life,
    "# life\n\n[a.pdf](./life-md-images/files/a.pdf)\n",
    "utf-8",
  );

  const summary = (await window.evaluate(
    (p) => (globalThis as any).pennivo.getAssetSummary(p),
    life,
  )) as { folders: string[]; assetCount: number; totalBytes: number };
  expect(summary.folders).toEqual(["life-md-images"]);
  expect(summary.assetCount).toBe(2); // recursive: image-1.png + files/a.pdf
  expect(summary.totalBytes).toBe(2);

  const renamed = (await window.evaluate(
    (p) => (globalThis as any).pennivo.renameFile(p, "renamed.md"),
    life,
  )) as string;
  const renamedPath = path.join(workspaceDir, "renamed.md");
  expect(path.normalize(renamed)).toBe(renamedPath);
  expect(
    await readFile(
      path.join(workspaceDir, "renamed-md-images", "files", "a.pdf"),
      "utf-8",
    ),
  ).toBe("A");
  expect(await exists(path.join(workspaceDir, "life-md-images"))).toBe(false);
  expect(await readFile(renamedPath, "utf-8")).toContain(
    "[a.pdf](./renamed-md-images/files/a.pdf)",
  );

  // Move into a subfolder: sidecar travels with the note.
  const sub = path.join(workspaceDir, "sub");
  await mkdir(sub);
  const moved = (await window.evaluate(
    ([s, d]) => (globalThis as any).pennivo.moveFile(s, d, false),
    [renamedPath, sub] as const,
  )) as { ok: boolean; newPath?: string };
  expect(moved.ok).toBe(true);
  const movedNote = path.join(sub, "renamed.md");
  expect(
    await readFile(
      path.join(sub, "renamed-md-images", "files", "a.pdf"),
      "utf-8",
    ),
  ).toBe("A");
  expect(await exists(path.join(workspaceDir, "renamed-md-images"))).toBe(
    false,
  );

  // Trash with assets, then restore.
  expect(
    await window.evaluate(
      (p) => (globalThis as any).pennivo.deleteFile(p, true),
      movedNote,
    ),
  ).toBe(true);
  expect(await exists(path.join(sub, "renamed-md-images"))).toBe(false);
  const trashed = (await window.evaluate(() =>
    (globalThis as any).pennivo.trash.list(),
  )) as Array<{ id: string; absolutePath: string }>;
  const entry = trashed.find(
    (t) => path.normalize(t.absolutePath) === movedNote,
  )!;
  expect(entry).toBeTruthy();
  const trashAsset = path.join(
    userDataDir,
    "trash",
    entry.id,
    "assets",
    "renamed-md-images",
    "files",
    "a.pdf",
  );
  expect(await readFile(trashAsset, "utf-8")).toBe("A");
  const restored = (await window.evaluate(
    (id) => (globalThis as any).pennivo.trash.restore(id),
    entry.id,
  )) as { restoredPath: string };
  expect(path.normalize(restored.restoredPath)).toBe(movedNote);
  expect(
    await readFile(
      path.join(sub, "renamed-md-images", "files", "a.pdf"),
      "utf-8",
    ),
  ).toBe("A");

  // Permanent delete with assets removes the folder.
  expect(
    await window.evaluate(
      (p) => (globalThis as any).pennivo.deleteFilePermanently(p, true),
      movedNote,
    ),
  ).toBe(true);
  expect(await exists(path.join(sub, "renamed-md-images"))).toBe(false);
  expect(await exists(movedNote)).toBe(false);

  // Rename where the canonical folder already exists AND the old folder also
  // has a files/ folder: contents merge instead of being stranded.
  const m = path.join(workspaceDir, "m.md");
  await mkdir(path.join(workspaceDir, "m-md-images", "files"), {
    recursive: true,
  });
  await writeFile(
    path.join(workspaceDir, "m-md-images", "files", "keep.pdf"),
    "K",
  );
  await mkdir(path.join(workspaceDir, "stale-md-images", "files"), {
    recursive: true,
  });
  await writeFile(
    path.join(workspaceDir, "stale-md-images", "files", "x.pdf"),
    "X",
  );
  await writeFile(
    m,
    "# m\n\n[k](./m-md-images/files/keep.pdf)\n[x](./stale-md-images/files/x.pdf)\n",
    "utf-8",
  );
  await window.evaluate(
    (p) => (globalThis as any).pennivo.renameFile(p, "n.md"),
    m,
  );
  const nFiles = path.join(workspaceDir, "n-md-images", "files");
  expect((await readdir(nFiles)).sort()).toEqual(["keep.pdf", "x.pdf"]);
  expect(await exists(path.join(workspaceDir, "stale-md-images"))).toBe(false);
  const nContent = await readFile(path.join(workspaceDir, "n.md"), "utf-8");
  expect(nContent).toContain("./n-md-images/files/keep.pdf");
  expect(nContent).toContain("./n-md-images/files/x.pdf");
});

test("an attached .md or .txt is not listed in the sidebar tree", async () => {
  const note = path.join(workspaceDir, "tree.md");
  await writeFile(note, "# tree\n", "utf-8");
  const src = path.join(sourceDir, "meeting.md");
  await writeFile(src, "# meeting\n");
  expect(((await attachPath(note, src)) as any).ok).toBe(true);
  const tree = (await window.evaluate(
    (d) => (globalThis as any).pennivo.readDirectory(d),
    workspaceDir,
  )) as Array<{ name: string; children?: unknown[] }>;
  const json = JSON.stringify(tree);
  expect(json).toContain("tree.md");
  expect(json).not.toContain("meeting.md");
});
