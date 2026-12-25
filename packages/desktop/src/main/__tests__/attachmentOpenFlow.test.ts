import path from "node:path";
import { describe, it, expect, vi, type Mock } from "vitest";
import type { AttachmentNotOpenedText } from "@pennivo/core";
import {
  openAttachmentFlow,
  type AttachmentOpenDeps,
} from "../attachmentOpenFlow";

const ABS = path.join("/notes", "n-md-images", "files", "Plan.docx");

function makeDeps(over: Partial<AttachmentOpenDeps> = {}) {
  const deps = {
    resolve: vi.fn(async () => ({
      ok: true as const,
      absolutePath: ABS,
      leaf: "Plan.docx",
      size: 10,
    })),
    inspect: vi.fn(async () => ({ kind: "open" as const })),
    openPath: vi.fn(async () => ""),
    showWindow: vi.fn(async () => 1),
    reveal: vi.fn(),
    ...over,
  } satisfies AttachmentOpenDeps;
  return deps;
}

/** The text the first window was shown with. */
function firstWindow(d: { showWindow: unknown }): AttachmentNotOpenedText {
  return (d.showWindow as Mock).mock.calls[0][0] as AttachmentNotOpenedText;
}

describe("openAttachmentFlow", () => {
  it("opens an allowed file with no window", async () => {
    const d = makeDeps();
    expect(await openAttachmentFlow(d, "/notes/n.md", "./x")).toBe("opened");
    expect(d.openPath).toHaveBeenCalledOnce();
    expect(d.openPath).toHaveBeenCalledWith(ABS);
    expect(d.showWindow).not.toHaveBeenCalled();
    expect(d.reveal).not.toHaveBeenCalled();
  });

  it("inspects the path the guard approved, not the href", async () => {
    const d = makeDeps();
    await openAttachmentFlow(d, "/notes/n.md", "./x");
    expect(d.inspect).toHaveBeenCalledWith(ABS);
  });

  it("macros: window with the file name, Show in folder reveals", async () => {
    const d = makeDeps({
      inspect: vi.fn(async () => ({ kind: "macros" as const })),
      showWindow: vi.fn(async () => 0),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("blocked");
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showWindow).toHaveBeenCalledOnce();
    const text = firstWindow(d);
    expect(text.title).toBe("File not opened");
    expect(text.message).toBe("Plan.docx contains macros.");
    expect(text.buttons).toEqual(["Show in folder", "Cancel"]);
    expect(d.reveal).toHaveBeenCalledWith(ABS);
  });

  it("macros: Cancel reveals nothing", async () => {
    const d = makeDeps({
      inspect: vi.fn(async () => ({ kind: "macros" as const })),
      showWindow: vi.fn(async () => 1),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("blocked");
    expect(d.reveal).not.toHaveBeenCalled();
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it("unchecked: could-not-check window, nothing opened", async () => {
    const d = makeDeps({
      inspect: vi.fn(async () => ({
        kind: "unchecked" as const,
        reason: "x",
      })),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("blocked");
    expect(firstWindow(d).message).toBe(
      "Pennivo could not check Plan.docx for macros.",
    );
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it("refuse: wrong-type window using the real file name", async () => {
    const d = makeDeps({
      resolve: vi.fn(async () => ({
        ok: true as const,
        absolutePath: path.join("/notes", "n-md-images", "files", "setup.exe"),
        leaf: "setup.exe",
        size: 1,
      })),
      inspect: vi.fn(async () => ({ kind: "refuse" as const })),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("blocked");
    const text = firstWindow(d);
    expect(text.message).toBe("Pennivo does not open this type of file.");
    expect(text.detail).toContain("setup.exe is not a document");
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it("missing file: nothing happens, nothing is shown", async () => {
    const d = makeDeps({
      resolve: vi.fn(async () => ({
        ok: false as const,
        reason: "missing" as const,
      })),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("missing");
    expect(d.inspect).not.toHaveBeenCalled();
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showWindow).not.toHaveBeenCalled();
  });

  it("guard rejection: nothing inspected, opened or shown", async () => {
    for (const reason of ["outside", "invalid-href", "not-file"] as const) {
      const d = makeDeps({
        resolve: vi.fn(async () => ({ ok: false as const, reason })),
      });
      expect(await openAttachmentFlow(d, "n", "h")).toBe("blocked");
      expect(d.inspect).not.toHaveBeenCalled();
      expect(d.openPath).not.toHaveBeenCalled();
      expect(d.showWindow).not.toHaveBeenCalled();
    }
  });

  it("openPath error string: no throw, window, Show in folder reveals", async () => {
    const d = makeDeps({
      openPath: vi.fn(async () => "No application is associated"),
      showWindow: vi.fn(async () => 0),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("failed");
    expect(firstWindow(d).message).toBe("Plan.docx could not be opened.");
    expect(d.reveal).toHaveBeenCalledWith(ABS);
  });

  it("openPath that throws is reported as failed", async () => {
    const d = makeDeps({
      openPath: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("failed");
    expect(d.showWindow).toHaveBeenCalledOnce();
  });

  it("a window that throws does not reveal or throw", async () => {
    const d = makeDeps({
      inspect: vi.fn(async () => ({ kind: "macros" as const })),
      showWindow: vi.fn(async () => {
        throw new Error("gone");
      }),
    });
    expect(await openAttachmentFlow(d, "n", "h")).toBe("blocked");
    expect(d.reveal).not.toHaveBeenCalled();
  });
});
