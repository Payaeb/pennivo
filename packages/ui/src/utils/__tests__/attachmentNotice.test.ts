import { describe, it, expect } from "vitest";
import type { AttachResult } from "@pennivo/core";
import {
  attachmentNoticeForResult,
  summarizeNotices,
} from "../attachmentNotice";

const MB = 1024 * 1024;

const ok = (renamed: boolean): AttachResult => ({
  ok: true,
  attachment: {
    displayName: renamed ? "report 2.pdf" : "report.pdf",
    href: "./n-md-images/files/report.pdf",
    size: 10,
    kind: "PDF",
    renamed,
    requestedName: "report.pdf",
  },
});

describe("attachmentNoticeForResult", () => {
  it("shows nothing for a plain success", () => {
    expect(attachmentNoticeForResult(ok(false))).toBeNull();
  });
  it("shows nothing when the picker was canceled", () => {
    expect(
      attachmentNoticeForResult({ ok: false, reason: "canceled" }),
    ).toBeNull();
  });
  it("tells the user about a rename on a name clash", () => {
    expect(attachmentNoticeForResult(ok(true))).toEqual({
      title: "Attached as report 2.pdf",
      message: "A file named report.pdf was already attached to this note.",
    });
  });
  it("refuses a type that is not allowed", () => {
    expect(
      attachmentNoticeForResult({
        ok: false,
        reason: "type-not-allowed",
        name: "report.exe",
      }),
    ).toEqual({
      title: "Not attached",
      message:
        "report.exe was not attached. Pennivo attaches documents, images, audio and video only.",
    });
  });
  it("uses the dropped file's name when the result has none", () => {
    expect(
      attachmentNoticeForResult(
        { ok: false, reason: "type-not-allowed" },
        "setup.exe",
      )?.message,
    ).toContain("setup.exe was not attached.");
  });
  it("says That file when no name is known", () => {
    expect(
      attachmentNoticeForResult({ ok: false, reason: "type-not-allowed" })
        ?.message,
    ).toMatch(/^That file was not attached\./);
  });
  it("states the size and the per-file limit", () => {
    expect(
      attachmentNoticeForResult({
        ok: false,
        reason: "file-too-large",
        name: "clip.mov",
        size: 212 * MB,
      }),
    ).toEqual({
      title: "Not attached",
      message: "clip.mov is 212 MB. The limit is 100 MB per file.",
    });
  });
  it("states the note total and the 500 MB limit", () => {
    expect(
      attachmentNoticeForResult({
        ok: false,
        reason: "note-total-exceeded",
        name: "budget.xlsx",
        size: 40 * MB,
        noteBytes: 463 * MB,
      })?.message,
    ).toBe(
      "This note has 463 MB of attachments. Adding budget.xlsx would pass the 500 MB limit.",
    );
  });
  it("falls back when the note total is not known", () => {
    expect(
      attachmentNoticeForResult({
        ok: false,
        reason: "note-total-exceeded",
        name: "budget.xlsx",
      })?.message,
    ).toBe("Adding budget.xlsx would pass the 500 MB limit for this note.");
  });
  it.each([
    ["copy-failed", "The copy did not finish."],
    ["source-missing", "The file was not found."],
    ["source-not-file", "Only files can be attached, not folders."],
    ["not-local", "The file is not on a local drive."],
    ["invalid-name", "Its name cannot be used."],
    ["invalid-note-path", "The note has to be saved first."],
    ["location-refused", "Pennivo can't use this location."],
    [
      "unsafe-destination",
      "The attachments folder next to the note cannot be used.",
    ],
    ["too-many-copies", "Too many attached files share that name."],
    ["untrusted-sender", "Pennivo could not complete the request."],
  ] as const)("explains %s in one short sentence", (reason, text) => {
    expect(
      attachmentNoticeForResult({ ok: false, reason, name: "a.pdf" }),
    ).toEqual({
      title: "Not attached",
      message: `a.pdf could not be attached. ${text}`,
    });
  });
  it("never uses an em dash", () => {
    const reasons = [
      "type-not-allowed",
      "file-too-large",
      "note-total-exceeded",
      "copy-failed",
      "source-missing",
      "not-local",
    ] as const;
    for (const reason of reasons) {
      const n = attachmentNoticeForResult({ ok: false, reason, name: "a.pdf" });
      expect(`${n?.title} ${n?.message}`).not.toContain("—");
    }
  });
});

describe("summarizeNotices", () => {
  const n = (message: string, title = "Not attached") => ({ title, message });
  it("returns null for nothing and the notice itself for one", () => {
    expect(summarizeNotices([])).toBeNull();
    expect(summarizeNotices([n("a")])).toEqual(n("a"));
  });
  it("folds several refusals into one toast", () => {
    expect(summarizeNotices([n("A."), n("B.")])).toEqual({
      title: "2 files not attached",
      message: "A. B.",
    });
  });
  it("counts the ones it does not list", () => {
    expect(
      summarizeNotices([n("A."), n("B."), n("C."), n("D."), n("E.")])?.message,
    ).toBe("A. B. C. 2 more need attention.");
  });
  it("names the mixed case plainly", () => {
    expect(
      summarizeNotices([n("A."), n("B.", "Attached as b 2.pdf")])?.title,
    ).toBe("Some files need attention");
  });
});
