import { describe, it, expect } from "vitest";
import {
  ATTACHMENT_EXTENSIONS,
  MAX_ATTACHMENT_BYTES,
  MAX_NOTE_ATTACHMENT_BYTES,
  attachmentFolderNameForNote,
  attachmentKindLabel,
  attachmentNameWithSuffix,
  buildAttachmentHref,
  buildAttachmentMarkdown,
  formatAttachmentSize,
  isAllowedAttachmentName,
  parseAttachmentHref,
  sanitizeAttachmentName,
} from "../attachments";

const F = "n-md-images";

function clean(name: string): string | null {
  const r = sanitizeAttachmentName(name);
  return r.ok ? r.name : null;
}

describe("constants", () => {
  it("has the exact allowlist", () => {
    expect([...ATTACHMENT_EXTENSIONS].sort()).toEqual(
      [
        "pdf",
        "txt",
        "md",
        "csv",
        "rtf",
        "docx",
        "xlsx",
        "pptx",
        "odt",
        "ods",
        "odp",
        "png",
        "jpg",
        "jpeg",
        "gif",
        "webp",
        "mp3",
        "wav",
        "m4a",
        "mp4",
        "mov",
      ].sort(),
    );
  });
  it("has the owner's caps", () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(100 * 1024 * 1024);
    expect(MAX_NOTE_ATTACHMENT_BYTES).toBe(500 * 1024 * 1024);
  });
});

describe("isAllowedAttachmentName", () => {
  it.each(["a.pdf", "A.PDF", "a.b.docx", "x.JpEg", "a.exe.pdf", "a b.mov"])(
    "allows %s",
    (n) => expect(isAllowedAttachmentName(n)).toBe(true),
  );
  it.each([
    "a.exe",
    "a.pdf.exe",
    "a.bat",
    "a.cmd",
    "a.ps1",
    "a.vbs",
    "a.js",
    "a.lnk",
    "a.scr",
    "a.msi",
    "a.hta",
    "a.jar",
    "a.url",
    "a.reg",
    "a.docm",
    "a.xlsm",
    "a.zip",
    "a.7z",
    "a.html",
    "a.htm",
    "a.svg",
    "a.dll",
    "a.library-ms",
    "a.search-ms",
    "noext",
    ".pdf",
    "a.",
    "a.pdf ",
    "a.pdf.",
    "a.txt:evil.exe",
    "a.txt::$DATA",
    "a.pdf:x",
    "",
  ])("refuses %s", (n) => expect(isAllowedAttachmentName(n)).toBe(false));
});

describe("sanitizeAttachmentName", () => {
  it("keeps a normal name and lowercases the extension", () => {
    expect(clean("Report Final.PDF")).toBe("Report Final.pdf");
    expect(clean("日本語.pdf")).toBe("日本語.pdf");
  });
  it("normalizes to NFC", () => {
    expect(clean("cafe\u0301.pdf")).toBe("caf\u00e9.pdf");
  });
  it("replaces forbidden characters", () => {
    expect(clean('a<b>c:d"e/f\\g|h?i*j.pdf')).toBe("a_b_c_d_e_f_g_h_i_j.pdf");
  });
  it("turns a colon (alternate data stream) into an underscore", () => {
    expect(clean("a.txt:evil.exe")).toBe("a.txt_evil.exe");
    expect(clean("a.txt::$DATA")).toBe("a.txt__$data");
  });
  it("strips the right-to-left override and other bidi characters", () => {
    // "report" + RLO + "fdp.exe" would display as "reportexe.pdf"
    expect(clean("report\u202Efdp.exe")).toBe("reportfdp.exe");
    expect(clean("a\u2066b\u2069.pdf")).toBe("ab.pdf");
    expect(clean("a\u200Bb\u200E.pdf")).toBe("ab.pdf");
  });
  it("strips control characters", () => {
    expect(clean("a\u0000b\u001F.pdf")).toBe("ab.pdf");
  });
  it("trims leading and trailing dots and spaces", () => {
    expect(clean("a.exe.")).toBe("a.exe");
    expect(clean("a.exe ")).toBe("a.exe");
    expect(clean("  a.pdf")).toBe("a.pdf");
    expect(clean("a .pdf")).toBe("a.pdf");
    expect(clean("..a.pdf")).toBe("a.pdf");
  });
  it("a trimmed dangerous name is still classified by its real extension", () => {
    expect(isAllowedAttachmentName(clean("a.exe.")!)).toBe(false);
    expect(isAllowedAttachmentName(clean("a.exe ")!)).toBe(false);
    expect(isAllowedAttachmentName(clean("a.exe\u202E.pdf")!)).toBe(true);
  });
  it.each([
    "CON",
    "con",
    "NUL.txt",
    "com1.pdf",
    "AUX",
    "PRN.pdf",
    "LPT9.txt",
    "COM\u00b9.pdf",
    "con.tar.pdf",
    "CON .pdf",
  ])("rejects the reserved device name %s", (n) => expect(clean(n)).toBeNull());
  it("accepts names that only contain a device name", () => {
    expect(clean("console.pdf")).toBe("console.pdf");
    expect(clean("com10.pdf")).toBe("com10.pdf");
    expect(clean("my con.pdf")).toBe("my con.pdf");
  });
  it.each([
    "",
    ".",
    "..",
    "...",
    ".pdf",
    "..pdf",
    " .pdf",
    "   ",
    "\u202E",
    "///",
  ])("rejects no-stem or empty name %j", (n) => {
    // "///" becomes "___" which is a valid stem with no extension.
    if (n === "///") expect(clean(n)).toBe("___");
    else expect(clean(n)).toBeNull();
  });
  it("caps a 300 character name without throwing", () => {
    const r = clean(`${"a".repeat(300)}.pdf`)!;
    expect(r).toBe(`${"a".repeat(80)}.pdf`);
    expect(r.length).toBeLessThanOrEqual(120);
  });
  it("caps by characters, not UTF-16 units", () => {
    const r = clean(`${"😀".repeat(200)}.pdf`)!;
    expect(Array.from(r).length).toBe(84);
    expect(r.endsWith(".pdf")).toBe(true);
  });
  it("rejects absurd extensions and inputs", () => {
    expect(clean(`a.${"x".repeat(40)}`)).toBeNull();
    expect(clean("a".repeat(5000))).toBeNull();
    expect(sanitizeAttachmentName(undefined as unknown as string).ok).toBe(
      false,
    );
  });
  it("replaces a percent that would read as an escape", () => {
    expect(clean("100%41.pdf")).toBe("100_41.pdf");
    expect(clean("50% off.pdf")).toBe("50% off.pdf");
  });
  it("is idempotent", () => {
    for (const n of [
      "a b.PDF",
      "x\u202Ey.pdf",
      "a:b.txt",
      `${"z".repeat(200)}.md`,
    ]) {
      const once = clean(n)!;
      expect(clean(once)).toBe(once);
    }
  });
});

describe("attachmentNameWithSuffix", () => {
  it("adds a number before the extension", () => {
    expect(attachmentNameWithSuffix("report.pdf", 1)).toBe("report.pdf");
    expect(attachmentNameWithSuffix("report.pdf", 2)).toBe("report 2.pdf");
    expect(attachmentNameWithSuffix("a.b.pdf", 12)).toBe("a.b 12.pdf");
  });
  it("keeps the whole name within 120 characters", () => {
    const long = `${"a".repeat(80)}.pdf`;
    expect(attachmentNameWithSuffix(long, 999).length).toBeLessThanOrEqual(120);
    const edge = `${"a".repeat(116)}.pdf`;
    expect(attachmentNameWithSuffix(edge, 2).length).toBeLessThanOrEqual(120);
  });
});

describe("buildAttachmentHref / markdown", () => {
  it("builds the relative link with %20 for spaces", () => {
    expect(buildAttachmentHref("notes-md-images", "report.pdf")).toBe(
      "./notes-md-images/files/report.pdf",
    );
    expect(buildAttachmentHref("my notes-md-images", "Q1 report.pdf")).toBe(
      "./my%20notes-md-images/files/Q1%20report.pdf",
    );
  });
  it("encodes characters that would break a markdown link", () => {
    expect(buildAttachmentHref(F, "a(1)#b.pdf")).toBe(
      `./${F}/files/a%281%29%23b.pdf`,
    );
    expect(buildAttachmentHref(F, "50% off.pdf")).toBe(
      `./${F}/files/50%25%20off.pdf`,
    );
  });
  it("round-trips through parseAttachmentHref", () => {
    for (const leaf of [
      "a b.pdf",
      "a(1)#b.pdf",
      "50% off.pdf",
      "日本語.pdf",
      "x[1].csv",
    ]) {
      const href = buildAttachmentHref(F, leaf);
      expect(parseAttachmentHref(href, F)).toEqual({
        ok: true,
        folder: F,
        leaf,
      });
    }
    const spaced = "my notes-md-images";
    expect(
      parseAttachmentHref(buildAttachmentHref(spaced, "a b.pdf"), spaced).ok,
    ).toBe(true);
  });
  it("builds a markdown link and escapes brackets in the text", () => {
    expect(buildAttachmentMarkdown("notes-md-images", "report.pdf")).toBe(
      "[report.pdf](./notes-md-images/files/report.pdf)",
    );
    expect(buildAttachmentMarkdown(F, "x[1].csv")).toBe(
      `[x\\[1\\].csv](./${F}/files/x%5B1%5D.csv)`,
    );
  });
});

describe("parseAttachmentHref: security matrix", () => {
  const ok = (h: string) => parseAttachmentHref(h, F);

  it("accepts the valid shape", () => {
    expect(ok(`./${F}/files/a.pdf`)).toEqual({
      ok: true,
      folder: F,
      leaf: "a.pdf",
    });
  });
  it("a.exe parses (type is decided elsewhere); a.pdf.exe and a.exe.pdf keep their full leaf", () => {
    expect(ok(`./${F}/files/a.exe`)).toMatchObject({ ok: true, leaf: "a.exe" });
    expect(isAllowedAttachmentName("a.exe")).toBe(false);
    expect(ok(`./${F}/files/a.pdf.exe`)).toMatchObject({
      ok: true,
      leaf: "a.pdf.exe",
    });
    expect(isAllowedAttachmentName("a.pdf.exe")).toBe(false);
    expect(ok(`./${F}/files/a.exe.pdf`)).toMatchObject({
      ok: true,
      leaf: "a.exe.pdf",
    });
    expect(isAllowedAttachmentName("a.exe.pdf")).toBe(true);
  });
  it.each([
    [`./${F}/files/a.txt:evil.exe`],
    [`./${F}/files/a.txt::$DATA`],
    [`./${F}/files/a.txt%3Aevil.exe`],
  ])("rejects a colon in the name: %s", (h) => {
    expect(ok(h)).toEqual({ ok: false, reason: "invalid-name" });
  });
  it("rejects a name containing the right-to-left override", () => {
    expect(ok(`./${F}/files/a%E2%80%AEfdp.exe`).ok).toBe(false);
    expect(ok(`./${F}/files/a\u202Efdp.exe`).ok).toBe(false);
  });
  it("rejects trailing dot or space and device names", () => {
    expect(ok(`./${F}/files/a.exe.`).ok).toBe(false);
    expect(ok(`./${F}/files/a.exe%20`).ok).toBe(false);
    expect(ok(`./${F}/files/CON`).ok).toBe(false);
    expect(ok(`./${F}/files/NUL.txt`).ok).toBe(false);
    expect(ok(`./${F}/files/com1.pdf`).ok).toBe(false);
    expect(ok(`./${F}/files/AUX`).ok).toBe(false);
  });
  it("rejects names that sanitize would change (long, unnormalized)", () => {
    expect(ok(`./${F}/files/${"a".repeat(300)}.pdf`).ok).toBe(false);
    expect(ok(`./${F}/files/cafe%CC%81.pdf`).ok).toBe(false);
    expect(ok(`./${F}/files/A.PDF`).ok).toBe(false);
  });
  it.each([
    "..\\evil.exe",
    "./../x.pdf",
    `./${F}/files/../../x.pdf`,
    `./${F}/files/..`,
    `./${F}/../files/a.pdf`,
    `../${F}/files/a.pdf`,
    `./${F}/files/./a.pdf`,
    `./${F}/files/sub/a.pdf`,
    `./${F}/files/`,
    `./${F}/a.pdf`,
    `./${F}/other/a.pdf`,
    `${F}/files/a.pdf`,
    `.//${F}/files/a.pdf`,
  ])("rejects traversal or wrong shape: %s", (h) => {
    expect(ok(h).ok).toBe(false);
  });
  it.each([
    "C:\\Windows\\System32\\calc.exe",
    "C:/Windows/System32/calc.exe",
    "/etc/passwd",
    "\\\\server\\share\\a.pdf",
    "//server/share/a.pdf",
    "\\\\?\\UNC\\server\\share\\a.pdf",
    "\\\\?\\C:\\a.pdf",
  ])("rejects absolute and UNC paths: %s", (h) => {
    expect(ok(h).ok).toBe(false);
  });
  it.each([
    "file:///C:/x.exe",
    "FILE:///C:/x.pdf",
    "javascript:alert(1)",
    "ms-msdt:/id PCWDiagnostic",
    "search-ms:query=x",
    "data:text/html,<b>x</b>",
    "https://example.com/a.pdf",
    "pennivo-file:///C:/a.pdf",
  ])("rejects schemes: %s", (h) => {
    expect(ok(h).ok).toBe(false);
  });
  it.each([
    `./${F}/files/%2e%2e/a.pdf`,
    `./%2e%2e/${F}/files/a.pdf`,
    `./${F}/files/%252e%252e`,
    `./${F}/files/%252e%252e%252fa.pdf`,
    `./${F}/files/a%2500.pdf`,
    `./${F}/files/a%00.pdf`,
    `./${F}/files/a%2Fb.pdf`,
    `./${F}/files/a%5Cb.pdf`,
    `./${F}%2Ffiles/a.pdf`,
    `./${F}/files/%E0%A4%A.pdf`,
  ])("rejects encoded tricks: %s", (h) => {
    expect(ok(h).ok).toBe(false);
  });
  it("rejects a NUL and a backslash anywhere", () => {
    expect(ok(`./${F}/files/a\0.pdf`).ok).toBe(false);
    expect(ok(`./${F}/files\\a.pdf`).ok).toBe(false);
  });
  it("rejects another note's folder", () => {
    expect(ok("./other-md-images/files/a.pdf").ok).toBe(false);
    expect(ok(`./${F}-x/files/a.pdf`).ok).toBe(false);
  });
  it("accepts a different case of the folder and files segments", () => {
    expect(ok("./N-MD-IMAGES/Files/a.pdf")).toEqual({
      ok: true,
      folder: F, // canonical spelling comes from the expected name
      leaf: "a.pdf",
    });
  });
  it("rejects non-strings, empty and oversized hrefs", () => {
    expect(parseAttachmentHref(undefined, F).ok).toBe(false);
    expect(parseAttachmentHref(null, F).ok).toBe(false);
    expect(parseAttachmentHref(42, F).ok).toBe(false);
    expect(ok("").ok).toBe(false);
    expect(ok(`./${F}/files/${"a".repeat(2100)}.pdf`).ok).toBe(false);
  });
  it("decodes only once", () => {
    // %2541 decodes to "%41" which would decode again to "A": refused.
    expect(ok(`./${F}/files/%2541.pdf`).ok).toBe(false);
    // A real percent sign (encoded once) is fine.
    expect(ok(`./${F}/files/50%25%20off.pdf`)).toMatchObject({
      ok: true,
      leaf: "50% off.pdf",
    });
  });
});

describe("attachmentKindLabel / formatAttachmentSize", () => {
  it("labels by extension", () => {
    expect(attachmentKindLabel("a.pdf")).toBe("PDF");
    expect(attachmentKindLabel("a.b.Docx")).toBe("DOCX");
    expect(attachmentKindLabel("noext")).toBe("File");
  });
  it("formats sizes", () => {
    expect(formatAttachmentSize(0)).toBe("0 B");
    expect(formatAttachmentSize(512)).toBe("512 B");
    expect(formatAttachmentSize(1024)).toBe("1 KB");
    expect(formatAttachmentSize(1536)).toBe("1.5 KB");
    expect(formatAttachmentSize(48 * 1024)).toBe("48 KB");
    expect(formatAttachmentSize(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(formatAttachmentSize(100 * 1024 * 1024)).toBe("100 MB");
    expect(formatAttachmentSize(1.2 * 1024 ** 3)).toBe("1.2 GB");
    expect(formatAttachmentSize(-1)).toBe("");
    expect(formatAttachmentSize(NaN)).toBe("");
  });
});

describe("attachmentFolderNameForNote", () => {
  it("matches the sidecar folder rule for Windows and POSIX paths", () => {
    expect(attachmentFolderNameForNote("C:\\notes\\a.md")).toBe("a-md-images");
    expect(attachmentFolderNameForNote("/home/u/my.notes.md")).toBe(
      "my-notes-md-images",
    );
    expect(attachmentFolderNameForNote("plain.md")).toBe("plain-md-images");
  });
});
