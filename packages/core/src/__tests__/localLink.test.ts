import { describe, it, expect } from "vitest";
import {
  classifyLinkTarget,
  localLinkHoverText,
  localLinkNoticeText,
} from "../localLink";

describe("classifyLinkTarget", () => {
  it("takes drive paths as local and absolute", () => {
    expect(classifyLinkTarget("C:/Windows/System32/drivers/etc/hosts")).toEqual(
      {
        kind: "local",
        path: "C:/Windows/System32/drivers/etc/hosts",
        absolute: true,
      },
    );
    expect(classifyLinkTarget("d:\\Docs\\a b.pdf")).toEqual({
      kind: "local",
      path: "d:/Docs/a b.pdf",
      absolute: true,
    });
  });

  it("takes relative paths as local, decoded, without the tail", () => {
    expect(classifyLinkTarget("./other-md-images/files/thing.pdf")).toEqual({
      kind: "local",
      path: "./other-md-images/files/thing.pdf",
      absolute: false,
    });
    expect(classifyLinkTarget("../notes/My%20note.md#part-2")).toEqual({
      kind: "local",
      path: "../notes/My note.md",
      absolute: false,
    });
    expect(classifyLinkTarget("plain.md?x=1")).toEqual({
      kind: "local",
      path: "plain.md",
      absolute: false,
    });
    expect(classifyLinkTarget("/usr/share/doc/readme.txt")).toEqual({
      kind: "local",
      path: "/usr/share/doc/readme.txt",
      absolute: true,
    });
  });

  it("reads file: URLs without a host as local", () => {
    expect(classifyLinkTarget("file:///C:/Users/me/a%20b.pdf")).toEqual({
      kind: "local",
      path: "C:/Users/me/a b.pdf",
      absolute: true,
    });
    expect(classifyLinkTarget("file://localhost/C:/x/y.txt")).toEqual({
      kind: "local",
      path: "C:/x/y.txt",
      absolute: true,
    });
    expect(classifyLinkTarget("file:///home/me/notes.md")).toEqual({
      kind: "local",
      path: "/home/me/notes.md",
      absolute: true,
    });
  });

  it("marks every network form as network", () => {
    for (const href of [
      "\\\\server\\share\\file.pdf",
      "//server/share/file.pdf",
      "\\\\?\\C:\\file.pdf",
      "\\\\.\\pipe\\x",
      "/\\server\\share",
      "\\/server/share",
      "file://server/share/file.pdf",
      "file:////server/share/file.pdf",
      "file:///%5C%5Cserver/share/x",
      "%5C%5Cserver%5Cshare%5Cx.pdf",
      "%2F%2Fserver/share/x.pdf",
    ]) {
      expect(classifyLinkTarget(href), href).toEqual({ kind: "network" });
    }
  });

  it("leaves everything else alone", () => {
    for (const href of [
      "https://pennivo.app",
      "http://example.com/a.pdf",
      "mailto:someone@example.com",
      "javascript:alert(1)",
      "ms-settings:privacy",
      "search-ms:query=x",
      "#heading",
      "",
      " C:/x",
      "C:relative.txt",
      "file:///C:relative.txt",
      "file:///",
      "bad%zzescape",
      "a\u0000b",
      "line\nbreak",
      "x".repeat(9000),
      null,
      42,
      undefined,
    ]) {
      expect(classifyLinkTarget(href), String(href)).toEqual({
        kind: "not-file",
      });
    }
  });
});

describe("texts", () => {
  it("hover text names what Ctrl+Click does", () => {
    expect(localLinkHoverText("C:/a/b.txt")).toBe(
      "C:/a/b.txt  ·  Ctrl+Click to show in folder",
    );
    expect(localLinkHoverText("\\\\server\\share")).toBe("\\\\server\\share");
    expect(localLinkHoverText("https://pennivo.app")).toBeNull();
  });

  it("notice text", () => {
    expect(localLinkNoticeText("shown")).toBeNull();
    expect(localLinkNoticeText("refused")).toBeNull();
    expect(localLinkNoticeText("missing")).toBe("File not found");
    expect(localLinkNoticeText("network")).toBe(
      "Pennivo does not follow links to network locations.",
    );
  });
});
