// Phase 0b: the main process does not trust a path sent by the renderer.
// This spec plays a compromised renderer: it calls window.pennivo with paths
// outside every workspace and a traversal trash id, then checks that nothing
// on disk changed and nothing outside was read. A positive control inside the
// workspace proves the same calls work where they are allowed.

import { test, expect, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_PACKAGE_DIR = path.resolve(__dirname, "..");
const SAVE_MSG =
  "Pennivo can't save to this location. Your text is still here. Use Save As to choose a place.";
const USE_MSG = "Pennivo can't use this location.";

let app: ElectronApplication;
let window: Page;
let workspaceDir: string;
let outsideDir: string;
let userDataDir: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
const api = <T>(fn: string, ...args: unknown[]): Promise<T> =>
  window.evaluate(
    async ([name, a]) => {
      const parts = (name as string).split(".");
      let target: any = (globalThis as any).pennivo;
      for (const p of parts.slice(0, -1)) target = target[p];
      const f = target[parts[parts.length - 1]!];
      try {
        return { ok: true, value: await f.apply(target, a as unknown[]) };
      } catch (err) {
        return { ok: false, error: String((err as Error)?.message ?? err) };
      }
    },
    [fn, args] as const,
  ) as Promise<T>;

type Outcome<V = unknown> =
  | { ok: true; value: V }
  | { ok: false; error: string };

/** Every file under `dir` with its content, for before/after comparison. */
async function tree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        out[path.relative(dir, full) + path.sep] = "<dir>";
        await walk(full);
      } else {
        out[path.relative(dir, full)] = await readFile(full, "utf-8");
      }
    }
  }
  await walk(dir);
  return out;
}

async function refusedActions(): Promise<string[]> {
  return window.evaluate(() => (globalThis as any).__refused as string[]);
}

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-guard-ws-"));
  outsideDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-guard-out-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-guard-ud-"));
  await writeFile(path.join(workspaceDir, "inside.md"), "# Inside\n");
  await mkdir(path.join(workspaceDir, "folder"));
  await writeFile(path.join(workspaceDir, "folder", "deep.md"), "# Deep\n");
  await writeFile(path.join(outsideDir, "victim.md"), "# Victim\n\nkeep me\n");
  await mkdir(path.join(outsideDir, "victim-md-images"));
  await writeFile(path.join(outsideDir, "victim-md-images", "p.png"), "png");
  await mkdir(path.join(outsideDir, "subdir"));
  await writeFile(path.join(outsideDir, "subdir", "other.md"), "# Other\n");
  await writeFile(path.join(outsideDir, "secret.key"), "TOP SECRET");
  await writeFile(path.join(outsideDir, "src.pdf"), "pdf bytes");
  // A folder next to the trash that a traversal id would reach.
  await mkdir(path.join(userDataDir, "victim"));
  await writeFile(path.join(userDataDir, "victim", "keep.txt"), "keep");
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
  await window.waitForTimeout(500);
  await app.evaluate(({ dialog, shell }) => {
    (globalThis as any).__prompts = [];
    (globalThis as any).__revealed = [];
    (dialog as any).showMessageBox = async (...a: unknown[]) => {
      const opts = a[a.length - 1];
      (globalThis as any).__prompts.push(opts);
      return { response: 0, checkboxChecked: false };
    };
    (shell as any).showItemInFolder = (p: string) => {
      (globalThis as any).__revealed.push(p);
    };
  });
  await window.evaluate(() => {
    (globalThis as any).__refused = [];
    (globalThis as any).pennivo.onPathRefused((a: string) => {
      (globalThis as any).__refused.push(a);
    });
  });
});

test.afterAll(async () => {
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
  for (const d of [workspaceDir, outsideDir, userDataDir]) {
    await rm(d, { recursive: true, force: true }).catch(() => {});
  }
});

test("saving, deleting, moving, renaming and creating outside the workspace change nothing", async () => {
  const before = await tree(outsideDir);
  const victim = path.join(outsideDir, "victim.md");

  // Save to a path nobody granted: rejected (so the editor keeps the note
  // dirty), and the page is told to show the save message.
  const save = await api<Outcome>("saveFile", victim, "PWNED");
  expect(save.ok).toBe(false);
  expect(await refusedActions()).toContain("save");
  await expect(window.locator(".toast")).toHaveText(SAVE_MSG);

  // Same, with a traversal that starts inside the workspace.
  const viaDots = await api<Outcome>(
    "saveFile",
    path.join(workspaceDir, "..", path.basename(outsideDir), "victim.md"),
    "PWNED",
  );
  expect(viaDots.ok).toBe(false);

  // Relative paths and junk.
  for (const bad of ["victim.md", "..\\victim.md", "", "C:evil.md"]) {
    expect((await api<Outcome>("saveFile", bad, "PWNED")).ok).toBe(false);
  }

  expect(await api<Outcome>("deleteFilePermanently", victim, true)).toEqual({
    ok: true,
    value: false,
  });
  expect(await api<Outcome>("deleteFile", victim, true)).toEqual({
    ok: true,
    value: false,
  });
  expect(
    await api<Outcome>("moveFile", victim, workspaceDir, true),
  ).toMatchObject({ ok: true, value: { ok: false } });
  expect(
    await api<Outcome>(
      "moveFile",
      path.join(workspaceDir, "inside.md"),
      outsideDir,
      true,
    ),
  ).toMatchObject({ ok: true, value: { ok: false } });
  expect(await api<Outcome>("renameFile", victim, "renamed.md")).toEqual({
    ok: true,
    value: null,
  });
  expect(await api<Outcome>("createSidebarFile", outsideDir, "evil")).toEqual({
    ok: true,
    value: null,
  });
  expect(
    await api<Outcome>("createSidebarFolder", outsideDir, "evil-dir"),
  ).toEqual({ ok: true, value: null });
  expect(await api<Outcome>("readDirectory", outsideDir, true)).toEqual({
    ok: true,
    value: [],
  });
  expect(await api<Outcome>("showItemInFolder", victim)).toEqual({
    ok: true,
    value: false,
  });
  expect(await api<Outcome>("getAssetSummary", victim)).toMatchObject({
    ok: true,
    value: { folders: [], assetCount: 0 },
  });
  expect(await api<Outcome>("snapshot.list", victim)).toEqual({
    ok: true,
    value: [],
  });
  expect(
    await api<Outcome>("snapshot.saveMerged", {
      filePath: victim,
      content: "PWNED",
      mode: "overwrite",
      left: null,
      right: null,
    }),
  ).toEqual({ ok: true, value: null });
  expect(
    await api<Outcome>("snapshot.saveMerged", {
      filePath: victim,
      content: "PWNED",
      mode: "as-new-file",
      left: null,
      right: null,
    }),
  ).toEqual({ ok: true, value: null });
  expect(
    await api<Outcome>(
      "snapshot.restore",
      victim,
      "2024-05-05T20-30-22-123Z",
      "overwrite",
      path.join(outsideDir, "restored.md"),
    ),
  ).toEqual({ ok: true, value: null });
  expect(
    (await api<Outcome>("saveImage", victim, [1, 2, 3], "image/png")).ok,
  ).toBe(false);
  expect(
    await api<Outcome>(
      "attachFromPath",
      victim,
      path.join(outsideDir, "src.pdf"),
    ),
  ).toMatchObject({
    ok: true,
    value: { ok: false, reason: "location-refused" },
  });
  expect(await api<Outcome>("inspectAttachment", victim, "./x")).toMatchObject({
    ok: true,
    value: { status: "outside" },
  });
  expect(await api<Outcome>("revealAttachment", victim, "./x")).toEqual({
    ok: true,
    value: false,
  });

  expect(await tree(outsideDir)).toEqual(before);
  expect(await app.evaluate(() => (globalThis as any).__revealed)).toEqual([]);
});

test("nothing outside the workspace is read", async () => {
  // A non-markdown file: refused outright, no prompt, no content.
  const key = await api<Outcome>(
    "openFilePath",
    path.join(outsideDir, "secret.key"),
  );
  expect(key).toEqual({ ok: true, value: null });
  expect(JSON.stringify(key)).not.toContain("TOP SECRET");
  // System files too.
  const ini = await api<Outcome>("openFilePath", "C:\\Windows\\win.ini");
  expect(ini).toEqual({ ok: true, value: null });
  expect(await app.evaluate(() => (globalThis as any).__prompts.length)).toBe(
    0,
  );

  // A markdown file asks first; the stub answers Cancel, so nothing comes back.
  const md = await api<Outcome>(
    "openFilePath",
    path.join(outsideDir, "victim.md"),
  );
  expect(md).toEqual({ ok: true, value: null });
  expect(JSON.stringify(md)).not.toContain("keep me");
  const prompts = await app.evaluate(() => (globalThis as any).__prompts);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toMatchObject({
    buttons: ["Cancel", "Open"],
    defaultId: 0,
    cancelId: 0,
    message: `Open victim.md from ${outsideDir}?`,
  });
  // Declining adds nothing to Recent.
  expect(await api<Outcome<string[]>>("getRecentFiles")).toEqual({
    ok: true,
    value: [],
  });
  expect(
    await api<Outcome>(
      "snapshot.read",
      path.join(outsideDir, "victim.md"),
      "2024-05-05T20-30-22-123Z",
    ),
  ).toEqual({
    ok: true,
    value: null,
  });
});

test("a traversal trash id or snapshot id reaches nothing outside the trash", async () => {
  const victimDir = path.join(userDataDir, "victim");
  const outsideBefore = await tree(outsideDir);
  for (const id of [
    "..\\victim",
    "../victim",
    "..\\..\\" + path.basename(outsideDir),
    path.join(userDataDir, "victim"),
    "..",
    "",
  ]) {
    expect(await api<Outcome>("trash.permanentlyDelete", id)).toEqual({
      ok: true,
      value: false,
    });
    expect(await api<Outcome>("trash.restore", id)).toEqual({
      ok: true,
      value: null,
    });
    expect(await api<Outcome>("trash.read", id)).toEqual({
      ok: true,
      value: null,
    });
  }
  expect(await readFile(path.join(victimDir, "keep.txt"), "utf-8")).toBe(
    "keep",
  );
  expect(await tree(outsideDir)).toEqual(outsideBefore);
});

test("the same calls work inside the workspace", async () => {
  const note = path.join(workspaceDir, "inside.md");
  expect(await api<Outcome>("saveFile", note, "# Inside\n\nedited\n")).toEqual({
    ok: true,
    value: true,
  });
  expect(await readFile(note, "utf-8")).toBe("# Inside\n\nedited\n");

  const made = await api<Outcome<string>>(
    "createSidebarFile",
    workspaceDir,
    "new note",
  );
  expect(made.ok && made.value.endsWith("new note.md")).toBe(true);
  const renamed = await api<Outcome<string>>("renameFile", note, "inside2.md");
  expect(renamed.ok && String(renamed.value).endsWith("inside2.md")).toBe(true);
  const moved = await api<Outcome<{ ok: boolean }>>(
    "moveFile",
    path.join(workspaceDir, "inside2.md"),
    path.join(workspaceDir, "folder"),
    false,
  );
  expect(moved.ok && moved.value.ok).toBe(true);
  expect(
    await stat(path.join(workspaceDir, "folder", "inside2.md")),
  ).toBeTruthy();
  const listed = await api<Outcome<unknown[]>>(
    "readDirectory",
    workspaceDir,
    true,
  );
  expect(listed.ok && listed.value.length > 0).toBe(true);
  expect(
    await api<Outcome>(
      "deleteFilePermanently",
      path.join(workspaceDir, "folder", "inside2.md"),
      false,
    ),
  ).toEqual({ ok: true, value: true });
});

test("refusals are always shown as the plain use message", async () => {
  await api<Outcome>("renameFile", path.join(outsideDir, "victim.md"), "x.md");
  await expect(window.locator(".toast")).toHaveText(USE_MSG);
});
