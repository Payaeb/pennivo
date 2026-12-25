import { describe, it, expect, vi } from "vitest";
import path from "node:path";
import { revealLocalLink } from "../localLinkReveal";

const NOTE = path.resolve("/work/notes/note.md");

function deps(existing: string[] = []) {
  const set = new Set(existing.map((p) => path.resolve(p)));
  return {
    exists: vi.fn(async (p: string) => set.has(p)),
    show: vi.fn(),
  };
}

describe("revealLocalLink", () => {
  it("shows an existing file linked by a relative path", async () => {
    const target = path.resolve("/work/notes/other/thing.pdf");
    const d = deps([target]);
    expect(await revealLocalLink(d, NOTE, "./other/thing.pdf")).toBe("shown");
    expect(d.show).toHaveBeenCalledWith(target);
  });

  it("shows an existing file linked by an absolute path, without a note", async () => {
    const target = path.resolve("/data/report.pdf");
    const d = deps([target]);
    expect(await revealLocalLink(d, null, "/data/report.pdf")).toBe("shown");
    expect(d.show).toHaveBeenCalledWith(target);
  });

  it("reports a missing file and shows nothing", async () => {
    const d = deps();
    expect(await revealLocalLink(d, NOTE, "./nope.pdf")).toBe("missing");
    expect(d.show).not.toHaveBeenCalled();
  });

  it("a relative link in an unsaved note is missing, with no disk check", async () => {
    const d = deps();
    expect(await revealLocalLink(d, null, "./a.pdf")).toBe("missing");
    expect(d.exists).not.toHaveBeenCalled();
  });

  it("never touches the disk for a network location", async () => {
    for (const href of [
      "\\\\server\\share\\a.pdf",
      "//server/share/a.pdf",
      "file://server/share/a.pdf",
      "%5C%5Cserver%5Cshare%5Ca.pdf",
    ]) {
      const d = deps();
      expect(await revealLocalLink(d, NOTE, href), href).toBe("network");
      expect(d.exists).not.toHaveBeenCalled();
      expect(d.show).not.toHaveBeenCalled();
    }
  });

  it.runIf(process.platform === "win32")(
    "a relative link from a note on a network path is not followed",
    async () => {
      const d = deps();
      expect(
        await revealLocalLink(d, "\\\\server\\share\\note.md", "./a.pdf"),
      ).toBe("network");
      expect(d.exists).not.toHaveBeenCalled();
    },
  );

  it("refuses web links and bad input", async () => {
    const d = deps();
    for (const href of ["https://pennivo.app", "mailto:a@b.c", "#x", 7, null]) {
      expect(await revealLocalLink(d, NOTE, href)).toBe("refused");
    }
    expect(d.exists).not.toHaveBeenCalled();
  });
});
