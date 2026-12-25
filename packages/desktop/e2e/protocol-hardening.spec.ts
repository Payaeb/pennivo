// Security: pennivo-file:// serves images only, the renderer cannot open new
// windows, and web permissions the app does not use are denied.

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

// 1x1 transparent PNG.
const PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const toUrl = (p: string): string =>
  `pennivo-file:///${p.split(path.sep).join("/").replace(/ /g, "%20")}`;

test.beforeAll(async () => {
  workspaceDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-ph-ws-"));
  userDataDir = await mkdtemp(path.join(tmpdir(), "pennivo-e2e-ph-ud-"));
  await mkdir(path.join(workspaceDir, "note-md-images"), { recursive: true });
  await writeFile(
    path.join(workspaceDir, "note-md-images", "pic.png"),
    PNG_BUFFER,
  );
  await writeFile(path.join(workspaceDir, "secret.txt"), "top secret", "utf-8");
  await writeFile(path.join(workspaceDir, "decoy.png.txt"), "decoy", "utf-8");
  await writeFile(
    path.join(workspaceDir, "note.md"),
    "# Note\n\n![pic](./note-md-images/pic.png)\n",
    "utf-8",
  );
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
  await window
    .locator(
      `[data-path="${path.join(workspaceDir, "note.md").split(path.sep).join("/")}"]`,
    )
    .click();
  await window.waitForSelector(".ProseMirror img", { timeout: 10_000 });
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
  await rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
});

async function fetchStatus(
  url: string,
): Promise<{ status: number; body: string }> {
  return window.evaluate(async (u) => {
    try {
      const r = await fetch(u);
      return { status: r.status, body: await r.text() };
    } catch {
      return { status: -1, body: "" };
    }
  }, url);
}

test("the note's image renders through pennivo-file", async () => {
  await expect
    .poll(() =>
      window.evaluate(() => {
        const img =
          document.querySelector<HTMLImageElement>(".ProseMirror img");
        return !!img && img.complete && img.naturalWidth > 0;
      }),
    )
    .toBe(true);
  const r = await fetchStatus(
    toUrl(path.join(workspaceDir, "note-md-images", "pic.png")),
  );
  expect(r.status).toBe(200);
});

test("a non-image file is refused and its content is not returned", async () => {
  const r = await fetchStatus(toUrl(path.join(workspaceDir, "secret.txt")));
  expect(r.status).toBe(403);
  expect(r.body).not.toContain("top secret");
  expect(r.body).not.toContain("secret.txt");
});

test("double extensions, trailing dots and no extension are refused", async () => {
  for (const name of [
    "decoy.png.txt",
    "secret.txt.",
    "secret.txt%20",
    "secret",
  ]) {
    const r = await fetchStatus(
      `pennivo-file:///${workspaceDir.split(path.sep).join("/").replace(/ /g, "%20")}/${name}`,
    );
    expect([403, 404, -1]).toContain(r.status);
    expect(r.body).not.toContain("top secret");
    expect(r.body).not.toContain("decoy");
  }
  // A query string cannot smuggle a non-image past the check.
  const q = await fetchStatus(
    `${toUrl(path.join(workspaceDir, "secret.txt"))}?x=.png`,
  );
  expect(q.status).toBe(403);
});

test("window.open from the renderer opens no window", async () => {
  const before = await app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
  );
  const opened = await window.evaluate(() => {
    const w = window.open("https://example.com/", "_blank");
    const w2 = window.open("about:blank");
    return { first: w !== null, second: w2 !== null };
  });
  expect(opened).toEqual({ first: false, second: false });
  await window.waitForTimeout(500);
  const after = await app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
  );
  expect(after).toBe(before);
});

test("permissions the app does not use are denied", async () => {
  const result = await window.evaluate(async () => {
    const perm = await Notification.requestPermission();
    return perm;
  });
  expect(result).toBe("denied");
});
