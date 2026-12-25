import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPathGuard, PathRefused, type PathGuard } from "../pathGuard";

let base: string;
let ws: string;
let outside: string;
let roots: string[];
let guard: PathGuard;

function makeGuard(over: Partial<Parameters<typeof createPathGuard>[0]> = {}) {
  return createPathGuard({ getRoots: async () => roots, ...over });
}

/** Directory link: a junction on Windows, a symlink elsewhere. */
function linkDir(target: string, at: string): boolean {
  try {
    symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch {
    return false;
  }
}

async function refusal(
  p: unknown,
  mode: "read" | "write" | "create" | "delete",
  g: PathGuard = guard,
): Promise<string> {
  try {
    await g.assertAllowed(p, { mode });
  } catch (err) {
    expect(err).toBeInstanceOf(PathRefused);
    return (err as PathRefused).reason;
  }
  return "allowed";
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), "pennivo-guard-")));
  ws = path.join(base, "work");
  outside = path.join(base, "elsewhere");
  mkdirSync(path.join(ws, "sub"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(ws, "a.md"), "a");
  writeFileSync(path.join(ws, "sub", "b.md"), "b");
  writeFileSync(path.join(outside, "x.md"), "x");
  roots = [ws];
  guard = makeGuard();
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("roots", () => {
  it("allows the root and anything inside it", async () => {
    for (const p of [ws, path.join(ws, "a.md"), path.join(ws, "sub", "b.md")]) {
      expect(await guard.assertAllowed(p, { mode: "read" })).toBe(
        path.resolve(p),
      );
    }
  });

  it("refuses a path outside every root", async () => {
    expect(await refusal(path.join(outside, "x.md"), "read")).toBe(
      "not-granted",
    );
    expect(await refusal(path.join(outside, "x.md"), "write")).toBe(
      "not-granted",
    );
    expect(await refusal(base, "read")).toBe("not-granted");
  });

  it.runIf(process.platform === "win32")(
    "refuses .. that climbs out, allows .. that stays in",
    async () => {
      expect(
        await refusal(path.join(ws, "..", "elsewhere", "x.md"), "read"),
      ).toBe("not-granted");
      expect(await refusal(`${ws}\\..\\elsewhere\\x.md`, "write")).toBe(
        process.platform === "win32" ? "not-granted" : "invalid-path",
      );
      expect(
        await guard.assertAllowed(path.join(ws, "sub", "..", "a.md"), {
          mode: "read",
        }),
      ).toBe(path.join(ws, "a.md"));
    },
  );

  it("does not treat a sibling that shares a prefix as inside (work vs work2)", async () => {
    const work2 = ws + "2";
    mkdirSync(work2);
    writeFileSync(path.join(work2, "n.md"), "n");
    expect(await refusal(path.join(work2, "n.md"), "read")).toBe("not-granted");
    expect(await refusal(work2, "read")).toBe("not-granted");
  });

  it.runIf(process.platform === "win32")(
    "folds case and accepts forward slashes on Windows",
    async () => {
      const mixed = path.join(ws, "a.md").toUpperCase().replace(/\\/g, "/");
      expect(await refusal(mixed, "read")).toBe("allowed");
      expect(await refusal(ws.toLowerCase(), "read")).toBe("allowed");
    },
  );

  it("follows a root that is itself a junction or link", async () => {
    const target = path.join(base, "real-target");
    mkdirSync(target);
    writeFileSync(path.join(target, "t.md"), "t");
    const link = path.join(base, "link-root");
    if (!linkDir(target, link)) return; // no privilege to link here
    roots = [link];
    guard = makeGuard();
    // Reached through the link and through the real location.
    expect(await refusal(path.join(link, "t.md"), "read")).toBe("allowed");
    expect(await refusal(path.join(target, "t.md"), "read")).toBe("allowed");
    expect(await refusal(path.join(outside, "x.md"), "read")).toBe(
      "not-granted",
    );
  });

  it("refuses a link inside a root that points outside", async () => {
    const link = path.join(ws, "escape");
    if (!linkDir(outside, link)) return;
    expect(await refusal(path.join(link, "x.md"), "read")).toBe("not-granted");
    expect(await refusal(path.join(link, "x.md"), "write")).toBe("not-granted");
    // A new file below the link: the nearest existing ancestor decides.
    expect(await refusal(path.join(link, "new.md"), "create")).toBe(
      "not-granted",
    );
  });

  it("not-yet-existing targets are judged by the nearest existing ancestor", async () => {
    expect(await refusal(path.join(ws, "new.md"), "create")).toBe("allowed");
    expect(
      await refusal(path.join(ws, "a", "b", "c", "new.md"), "create"),
    ).toBe("allowed");
    expect(await refusal(path.join(outside, "new.md"), "create")).toBe(
      "not-granted",
    );
    expect(await refusal(path.join(base, "nope", "new.md"), "create")).toBe(
      "not-granted",
    );
  });

  it("reads the roots fresh on each call", async () => {
    expect(await refusal(path.join(outside, "x.md"), "read")).toBe(
      "not-granted",
    );
    roots = [ws, outside];
    expect(await refusal(path.join(outside, "x.md"), "read")).toBe("allowed");
    roots = [];
    expect(await refusal(path.join(ws, "a.md"), "read")).toBe("not-granted");
  });

  it("ignores junk entries in the roots list", async () => {
    roots = ["", "relative/dir", "C:foo", "\0", ws] as string[];
    guard = makeGuard();
    expect(await refusal(path.join(ws, "a.md"), "read")).toBe("allowed");
    expect(await refusal("relative/dir/a.md", "read")).toBe("invalid-path");
  });

  it("a failing roots reader means no roots, not a crash", async () => {
    guard = createPathGuard({
      getRoots: async () => {
        throw new Error("settings unreadable");
      },
    });
    expect(await refusal(path.join(ws, "a.md"), "read")).toBe("not-granted");
  });
});

describe("invalid input", () => {
  it("refuses empty, NUL, relative and non-string paths", async () => {
    for (const bad of [
      "",
      "a.md",
      "./a.md",
      "..\\a.md",
      "\0",
      `${path.join(ws, "a.md")}\0.png`,
      undefined,
      null,
      5,
      {},
    ]) {
      expect(await refusal(bad, "read")).toBe("invalid-path");
      expect(await refusal(bad, "write")).toBe("invalid-path");
      expect(await refusal(bad, "delete")).toBe("invalid-path");
    }
  });

  it.runIf(process.platform === "win32")(
    "refuses Windows device and stream forms",
    async () => {
      for (const bad of [
        "\\\\?\\C:\\Windows\\win.ini",
        "\\\\.\\PhysicalDrive0",
        `${path.join(ws, "a.md")}:evil`,
        "C:evil.md",
      ]) {
        expect(await refusal(bad, "read")).toBe("invalid-path");
      }
    },
  );

  it("the error never contains the path", async () => {
    const secret = path.join(outside, "x.md");
    try {
      await guard.assertAllowed(secret, { mode: "read" });
      throw new Error("should have refused");
    } catch (err) {
      expect(String((err as Error).message)).not.toContain("elsewhere");
    }
  });
});

describe("file grants", () => {
  it("a granted file outside the roots can be read and written, nothing next to it", async () => {
    const f = path.join(outside, "x.md");
    expect(await refusal(f, "write")).toBe("not-granted");
    expect(await guard.grantFile(f)).toBe(true);
    expect(await refusal(f, "read")).toBe("allowed");
    expect(await refusal(f, "write")).toBe("allowed");
    // Its sibling files and its folder stay off limits.
    expect(await refusal(path.join(outside, "y.md"), "read")).toBe(
      "not-granted",
    );
    expect(await refusal(outside, "read")).toBe("not-granted");
    expect(await refusal(path.join(outside, "x.md.bak"), "write")).toBe(
      "not-granted",
    );
  });

  it("a granted file's sidecar folder is allowed, other folders are not", async () => {
    const f = path.join(outside, "x.md");
    await guard.grantFile(f);
    const sidecar = path.join(outside, "x-md-images");
    expect(await refusal(sidecar, "create")).toBe("allowed");
    expect(await refusal(path.join(sidecar, "paste-1.png"), "create")).toBe(
      "allowed",
    );
    expect(
      await refusal(path.join(sidecar, "files", "doc.pdf"), "create"),
    ).toBe("allowed");
    expect(await refusal(path.join(outside, "y-md-images"), "create")).toBe(
      "not-granted",
    );
  });

  it("a granted file can be saved again after it was deleted", async () => {
    const f = path.join(outside, "gone.md");
    await guard.grantFile(f);
    expect(await refusal(f, "write")).toBe("allowed");
  });

  it("grants are case-folded on Windows and exact elsewhere", async () => {
    const f = path.join(outside, "x.md");
    await guard.grantFile(f);
    const upper = path.join(outside, "X.MD");
    expect(await refusal(upper, "read")).toBe(
      process.platform === "win32" || process.platform === "darwin"
        ? "allowed"
        : "not-granted",
    );
  });

  it("a granted file does not allow delete", async () => {
    const f = path.join(outside, "x.md");
    await guard.grantFile(f);
    expect(await refusal(f, "delete")).toBe("not-granted");
    expect(await refusal(path.join(outside, "x-md-images"), "delete")).toBe(
      "not-granted",
    );
  });

  it("refuses to grant a bad path", async () => {
    expect(await guard.grantFile("relative.md")).toBe(false);
    expect(await guard.grantFile("")).toBe(false);
    expect(await guard.grantFile("a\0b")).toBe(false);
    expect(await guard.grantFile(undefined)).toBe(false);
    expect(await refusal(path.join(outside, "x.md"), "read")).toBe(
      "not-granted",
    );
  });

  it("a file granted through a junction is reachable by both names", async () => {
    const link = path.join(base, "junction");
    if (!linkDir(outside, link)) return;
    await guard.grantFile(path.join(link, "x.md"));
    expect(await refusal(path.join(link, "x.md"), "read")).toBe("allowed");
    expect(await refusal(path.join(outside, "x.md"), "read")).toBe("allowed");
    expect(await refusal(path.join(link, "other.md"), "read")).toBe(
      "not-granted",
    );
  });
});

describe("delete mode", () => {
  it("needs a root, refuses the root itself", async () => {
    expect(await refusal(path.join(ws, "a.md"), "delete")).toBe("allowed");
    expect(await refusal(path.join(ws, "sub"), "delete")).toBe("allowed");
    expect(await refusal(ws, "delete")).toBe("is-root");
    expect(await refusal(path.join(outside, "x.md"), "delete")).toBe(
      "not-granted",
    );
  });

  it("refuses a link as the last component", async () => {
    const link = path.join(ws, "escape");
    if (!linkDir(outside, link)) return;
    expect(await refusal(link, "delete")).toBe("link");
  });

  it("a link to somewhere inside the same root is still refused for delete", async () => {
    const link = path.join(ws, "alias");
    if (!linkDir(path.join(ws, "sub"), link)) return;
    expect(await refusal(link, "delete")).toBe("link");
    // But reading through it is fine, it stays inside.
    expect(await refusal(path.join(link, "b.md"), "read")).toBe("allowed");
  });
});

describe("realpath failures (network share, offline OneDrive)", () => {
  const dead = async (): Promise<string> => {
    throw Object.assign(new Error("offline"), { code: "ENETUNREACH" });
  };

  it("a granted UNC path keeps working on the lexical path", async () => {
    const unc = "\\\\srv\\share\\notes\\n.md";
    const g = createPathGuard({
      getRoots: async () => [],
      platform: "win32",
      realpath: dead,
      lstat: async () => {
        throw new Error("offline");
      },
    });
    // path.resolve on a non-Windows host keeps the string as is only for
    // Windows paths, so this case is only meaningful there.
    if (process.platform !== "win32") return;
    expect(await refusal(unc, "write", g)).toBe("not-granted");
    expect(await g.grantFile(unc)).toBe(true);
    expect(await refusal(unc, "write", g)).toBe("allowed");
    expect(await refusal("\\\\srv\\share\\notes\\other.md", "write", g)).toBe(
      "not-granted",
    );
    expect(
      await refusal("\\\\srv\\share\\notes\\n-md-images\\p.png", "create", g),
    ).toBe("allowed");
  });

  it("a root on a share that cannot be resolved still matches lexically", async () => {
    if (process.platform !== "win32") return;
    const g = createPathGuard({
      getRoots: async () => ["\\\\srv\\share\\ws"],
      platform: "win32",
      realpath: dead,
      lstat: async () => {
        throw new Error("offline");
      },
    });
    expect(await refusal("\\\\srv\\share\\ws\\a\\b.md", "write", g)).toBe(
      "allowed",
    );
    expect(await refusal("\\\\srv\\share\\ws2\\a.md", "write", g)).toBe(
      "not-granted",
    );
    expect(await refusal("\\\\srv\\share\\ws", "delete", g)).toBe("is-root");
  });

  it("a symbolic link that cannot be resolved is refused for writes", async () => {
    const g = createPathGuard({
      getRoots: async () => roots,
      realpath: async (p: string) => {
        if (p === path.join(ws, "dangling.md")) throw new Error("ENOENT");
        return realpathSync(p);
      },
      lstat: async (p: string) => ({
        isSymbolicLink: () => p === path.join(ws, "dangling.md"),
      }),
    });
    expect(await refusal(path.join(ws, "dangling.md"), "write", g)).toBe(
      "link",
    );
    expect(await refusal(path.join(ws, "dangling.md"), "create", g)).toBe(
      "link",
    );
    // Reading it is harmless: the read fails.
    expect(await refusal(path.join(ws, "dangling.md"), "read", g)).toBe(
      "allowed",
    );
  });
});
