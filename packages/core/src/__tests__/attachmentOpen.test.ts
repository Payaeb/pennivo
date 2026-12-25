import { describe, it, expect } from "vitest";
import { ATTACHMENT_EXTENSIONS } from "../attachments";
import {
  attachmentHoverText,
  attachmentNotOpenedText,
  attachmentOpenKind,
  isContentTypesEntryName,
  macroVerdictFromEntries,
} from "../attachmentOpen";

describe("attachmentOpenKind", () => {
  const CHECK = ["docx", "xlsx", "pptx", "odt", "ods", "odp"];

  it("covers every allowlisted extension", () => {
    for (const ext of ATTACHMENT_EXTENSIONS) {
      const want = CHECK.includes(ext) ? "check-macros" : "open";
      expect(attachmentOpenKind(`file.${ext}`), ext).toBe(want);
    }
    expect(ATTACHMENT_EXTENSIONS.size).toBe(21);
  });

  it("ignores the case of the extension", () => {
    expect(attachmentOpenKind("A.PDF")).toBe("open");
    expect(attachmentOpenKind("A.DocX")).toBe("check-macros");
    expect(attachmentOpenKind("A.ODT")).toBe("check-macros");
    expect(attachmentOpenKind("photo.JPG")).toBe("open");
  });

  it("refuses everything else", () => {
    for (const name of [
      "run.exe",
      "macro.docm",
      "macro.xlsm",
      "macro.pptm",
      "old.doc",
      "old.xls",
      "page.html",
      "pic.svg",
      "link.lnk",
      "script.ps1",
      "bundle.zip",
      "noextension",
      ".pdf",
      "",
      "trailing.",
      "trailing.pdf.",
      "trailing.pdf ",
      "report.pdf.exe",
      "report.docx.exe",
      "stream.pdf:Zone.Identifier",
    ]) {
      expect(attachmentOpenKind(name), name).toBe("refuse");
    }
  });

  it("only the final extension counts", () => {
    expect(attachmentOpenKind("report.exe.pdf")).toBe("open");
    expect(attachmentOpenKind("a.pdf.docx")).toBe("check-macros");
    expect(attachmentOpenKind(undefined as unknown as string)).toBe("refuse");
  });
});

describe("macroVerdictFromEntries, OOXML", () => {
  const CT = "[Content_Types].xml";
  const clean = ["[Content_Types].xml", "_rels/.rels", "word/document.xml"];
  const cleanXml =
    '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';

  it("passes clean docx, xlsx and pptx", () => {
    expect(macroVerdictFromEntries("docx", clean, cleanXml)).toBe("no-macros");
    expect(
      macroVerdictFromEntries("xlsx", [CT, "xl/workbook.xml"], cleanXml),
    ).toBe("no-macros");
    expect(
      macroVerdictFromEntries("pptx", [CT, "ppt/presentation.xml"], cleanXml),
    ).toBe("no-macros");
    expect(macroVerdictFromEntries("DOCX", clean, cleanXml)).toBe("no-macros");
  });

  it.each([
    "word/vbaProject.bin",
    "WORD/VBAPROJECT.BIN",
    "word\\vbaProject.bin",
    "ppt/vbaProject.bin",
    "xl/vbaProject.bin",
    "vbaProject.bin",
    "word/vbaData.xml",
    "word\\VBADATA.XML",
    "xl/macrosheets/sheet1.xml",
    "XL/MacroSheets/sheet1.xml",
    "xl\\macrosheets\\sheet1.xml",
    "xl/dialogsheets/sheet1.xml",
    "XL\\DialogSheets\\sheet1.xml",
    "/xl/macrosheets/sheet1.xml",
  ])("flags the entry %s", (name) => {
    expect(macroVerdictFromEntries("xlsx", [...clean, name], cleanXml)).toBe(
      "macros",
    );
    expect(macroVerdictFromEntries("docx", [...clean, name], cleanXml)).toBe(
      "macros",
    );
  });

  it("flags an entry signal even without content types text", () => {
    expect(macroVerdictFromEntries("docx", ["word/vbaProject.bin"])).toBe(
      "macros",
    );
  });

  it.each([
    "application/vnd.ms-word.document.macroEnabled.main+xml",
    "application/VND.MS-WORD.DOCUMENT.MACROENABLED.MAIN+XML",
    "application/vnd.ms-office.vbaProject",
    "application/vnd.MS-Office.VbaProject",
    "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
  ])("flags content types text %s", (mime) => {
    const xml = `<Types><Override ContentType="${mime}"/></Types>`;
    expect(macroVerdictFromEntries("docx", clean, xml)).toBe("macros");
  });

  it("matches UTF-16 content types read as bytes", () => {
    const xml = "<Types macroEnabled/>";
    const spaced = xml
      .split("")
      .map((c) => `${c}\u0000`)
      .join("");
    expect(macroVerdictFromEntries("docx", clean, spaced)).toBe("macros");
  });

  it("is unchecked without a [Content_Types].xml entry", () => {
    expect(
      macroVerdictFromEntries("docx", ["word/document.xml"], cleanXml),
    ).toBe("unchecked");
    expect(macroVerdictFromEntries("docx", [], cleanXml)).toBe("unchecked");
  });

  it("is unchecked when the content types text was not supplied", () => {
    expect(macroVerdictFromEntries("docx", clean)).toBe("unchecked");
  });

  it("finds the content types entry in any case or slash form", () => {
    expect(
      macroVerdictFromEntries("docx", ["[content_types].XML"], cleanXml),
    ).toBe("no-macros");
    expect(isContentTypesEntryName("[CONTENT_TYPES].xml")).toBe(true);
    expect(isContentTypesEntryName("/[Content_Types].xml")).toBe(true);
    expect(isContentTypesEntryName("word/[Content_Types].xml")).toBe(false);
  });
});

describe("macroVerdictFromEntries, ODF", () => {
  const clean = ["mimetype", "content.xml", "META-INF/manifest.xml"];

  it("passes clean odt, ods and odp", () => {
    for (const ext of ["odt", "ods", "odp", "ODT"]) {
      expect(macroVerdictFromEntries(ext, clean), ext).toBe("no-macros");
    }
  });

  it("accepts either marker alone", () => {
    expect(macroVerdictFromEntries("odt", ["mimetype", "content.xml"])).toBe(
      "no-macros",
    );
    expect(
      macroVerdictFromEntries("odt", ["META-INF/manifest.xml", "content.xml"]),
    ).toBe("no-macros");
    expect(macroVerdictFromEntries("odt", ["META-INF\\MANIFEST.XML"])).toBe(
      "no-macros",
    );
  });

  it.each([
    "Basic/script-lc.xml",
    "BASIC/Standard/Module1.xml",
    "basic\\Standard\\Module1.xml",
    "Scripts/python/x.py",
    "SCRIPTS/python/x.py",
    "scripts\\python\\x.py",
    "Object 1/Basic/script-lc.xml",
  ])("flags the entry %s", (name) => {
    expect(macroVerdictFromEntries("odt", [...clean, name])).toBe("macros");
  });

  it("flags macros even when the markers are missing", () => {
    expect(macroVerdictFromEntries("odt", ["Basic/x.xml"])).toBe("macros");
  });

  it("is unchecked with neither mimetype nor manifest", () => {
    expect(macroVerdictFromEntries("odt", ["content.xml"])).toBe("unchecked");
    expect(macroVerdictFromEntries("odt", [])).toBe("unchecked");
  });

  it("does not treat a file merely named like a folder as one", () => {
    expect(
      macroVerdictFromEntries("odt", [...clean, "basics.xml", "scriptsx/a"]),
    ).toBe("no-macros");
  });
});

describe("macroVerdictFromEntries, other input", () => {
  it("is unchecked for other extensions and bad input", () => {
    expect(macroVerdictFromEntries("pdf", ["a"])).toBe("unchecked");
    expect(macroVerdictFromEntries("", [])).toBe("unchecked");
    expect(macroVerdictFromEntries("docx", null as unknown as string[])).toBe(
      "unchecked",
    );
  });
});

describe("attachmentHoverText", () => {
  const BOTH = "  ·  Ctrl+Click to open  ·  Alt+Enter to show in folder";
  const REVEAL = "  ·  Alt+Enter to show in folder";
  it("offers Ctrl+Click for a type that may be opened", () => {
    expect(attachmentHoverText("./n-md-images/files/a.pdf")).toBe(
      `n-md-images/files/a.pdf${BOTH}`,
    );
    expect(attachmentHoverText("./n-md-images/files/a.DOCX")).toBe(
      `n-md-images/files/a.DOCX${BOTH}`,
    );
  });
  it("decodes the path", () => {
    expect(attachmentHoverText("./note-md-images/files/Q1%20report.pdf")).toBe(
      `note-md-images/files/Q1 report.pdf${BOTH}`,
    );
    expect(
      attachmentHoverText("./n-md-images/files/caf%C3%A9%20%E6%97%A5.pdf"),
    ).toBe(`n-md-images/files/café 日.pdf${BOTH}`);
  });
  it("shows the raw href when decoding fails", () => {
    expect(attachmentHoverText("./n-md-images/files/100%.pdf")).toBe(
      `n-md-images/files/100%.pdf${BOTH}`,
    );
  });
  it("removes only a leading ./", () => {
    expect(attachmentHoverText("n-md-images/files/a.b.pdf")).toBe(
      `n-md-images/files/a.b.pdf${BOTH}`,
    );
  });
  it("offers only Show in folder for any other type", () => {
    expect(attachmentHoverText("./n-md-images/files/setup.exe")).toBe(
      `n-md-images/files/setup.exe${REVEAL}`,
    );
    expect(attachmentHoverText("./n-md-images/files/a.pdf.exe")).toBe(
      `n-md-images/files/a.pdf.exe${REVEAL}`,
    );
    expect(attachmentHoverText("./n-md-images/files/noext")).toBe(
      `n-md-images/files/noext${REVEAL}`,
    );
    expect(attachmentHoverText("./n-md-images/files/a.pdf.")).toBe(
      `n-md-images/files/a.pdf.${REVEAL}`,
    );
  });
  it("contains no em dash", () => {
    expect(attachmentHoverText("./x/files/y.pdf")).not.toContain("—");
  });
});

describe("attachmentNotOpenedText", () => {
  it("macros", () => {
    expect(attachmentNotOpenedText("macros", "Budget.xlsx")).toEqual({
      title: "File not opened",
      message: "Budget.xlsx contains macros.",
      detail:
        "Macros are small programs inside a document. Pennivo does not open files that contain them. You can open the file yourself from its folder.",
      buttons: ["Show in folder", "Cancel"],
    });
  });
  it("unchecked", () => {
    expect(attachmentNotOpenedText("unchecked", "a.docx")).toEqual({
      title: "File not opened",
      message: "Pennivo could not check a.docx for macros.",
      detail:
        "The file may be damaged, or in a form Pennivo cannot read. It was not opened. You can open the file yourself from its folder.",
      buttons: ["Show in folder", "Cancel"],
    });
  });
  it("refuse", () => {
    expect(attachmentNotOpenedText("refuse", "setup.exe")).toEqual({
      title: "File not opened",
      message: "Pennivo does not open this type of file.",
      detail:
        "setup.exe is not a document, image, audio or video file. You can open it yourself from its folder.",
      buttons: ["Show in folder", "Cancel"],
    });
  });
  it("open-failed", () => {
    expect(attachmentNotOpenedText("open-failed", "a.pdf")).toEqual({
      title: "File not opened",
      message: "a.pdf could not be opened.",
      detail:
        "The system did not open the file. You can open it yourself from its folder.",
      buttons: ["Show in folder", "Cancel"],
    });
  });
  it("uses no em dash and never says safe", () => {
    for (const r of ["macros", "unchecked", "refuse", "open-failed"] as const) {
      const t = attachmentNotOpenedText(r, "x.pdf");
      const all = `${t.title}${t.message}${t.detail}`;
      expect(all).not.toContain("—");
      expect(all.toLowerCase()).not.toContain("safe");
    }
  });
});

describe("macroVerdictFromEntries, hidden macros", () => {
  const clean = ["[Content_Types].xml", "_rels/.rels", "word/document.xml"];
  const cleanXml =
    '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';

  it.each([
    "WORD\\VBAPROJECT.BIN",
    "word/./vbaProject.bin",
    "/word/vbaProject.bin",
    "./word/vbaProject.bin",
    "word//vbaProject.bin",
    "word/vbaProject.bin ",
    "word/vbaProject.bin\0",
    "word/vbaProject.bin.",
    "word/ｖbaProject.bin",
    "xl/./macrosheets/sheet1.xml",
    "xl\\macrosheets\\sheet1.xml",
    "xl/x/../dialogsheets/d.xml",
  ])("finds the macro part named %j", (name) => {
    expect(macroVerdictFromEntries("xlsx", [...clean, name], cleanXml)).toBe(
      "macros",
    );
  });

  it("sees a content-types twin written with a different spelling", () => {
    expect(isContentTypesEntryName("[Content_Types].xml ")).toBe(true);
    expect(isContentTypesEntryName("/[CONTENT_TYPES].XML")).toBe(true);
    expect(isContentTypesEntryName("./[Content_Types].xml\0")).toBe(true);
  });

  it.each([
    "macro&#69;nabled",
    "macro&#x45;nabled",
    "m&#97;croEnabled",
    "macroEnabled".replace("E", "&#69;"),
    "macro&amp;#69;nabled",
  ])("decodes XML references: %s", (marker) => {
    const xml = `<Types><Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.${marker}.main+xml"/></Types>`;
    expect(macroVerdictFromEntries("docx", clean, xml)).toBe("macros");
  });

  it("finds the marker in single quotes and in capitals", () => {
    const xml =
      "<Types><Override ContentType='APPLICATION/VND.MS-WORD.DOCUMENT.MACROENABLED.MAIN+XML'/></Types>";
    expect(macroVerdictFromEntries("docx", clean, xml)).toBe("macros");
  });

  it("finds a vba project typed on a renamed part", () => {
    const xml =
      '<Types><Override PartName="/word/data.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>';
    expect(
      macroVerdictFromEntries("docx", [...clean, "word/data.bin"], xml),
    ).toBe("macros");
  });

  it("finds a vba project typed by extension", () => {
    const xml =
      '<Types><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>';
    expect(macroVerdictFromEntries("docx", clean, xml)).toBe("macros");
  });

  it("finds a macro sheet or vba data typed on a renamed part", () => {
    for (const type of [
      "application/vnd.ms-excel.macrosheet+xml",
      "application/vnd.ms-word.vbaData+xml",
    ]) {
      const xml = `<Types><Override PartName="/x/y.xml" ContentType="${type}"/></Types>`;
      expect(macroVerdictFromEntries("xlsx", clean, xml)).toBe("macros");
    }
  });

  it("is unchecked when the text declares entities or a doctype", () => {
    expect(
      macroVerdictFromEntries(
        "docx",
        clean,
        '<!DOCTYPE Types [<!ENTITY a "macro">]><Types/>',
      ),
    ).toBe("unchecked");
  });

  it("still passes a clean file with ordinary references", () => {
    const xml = cleanXml.replace("Override", "Override Note='a &amp; b'");
    expect(macroVerdictFromEntries("docx", clean, xml)).toBe("no-macros");
  });

  it("finds odt macro folders under odd spellings", () => {
    const base = ["mimetype", "content.xml"];
    for (const name of [
      "BASIC\\x.xml",
      "./Scripts/a.py",
      "Object 1/./Basic/a",
    ]) {
      expect(macroVerdictFromEntries("odt", [...base, name])).toBe("macros");
    }
  });
});
