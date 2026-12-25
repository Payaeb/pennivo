import { describe, it, expect } from "vitest";
import {
  ATTACH_TOOLBAR_MIGRATION_KEY as KEY,
  insertAttachFileInLayout,
  migrateAttachFileToolbar,
} from "../toolbarMigration";

// The custom layout v1.7.1 wrote: no attachFile.
const V171 = ["bold", "italic", "link", "image", "code", "table"];

describe("insertAttachFileInLayout", () => {
  it("goes right after image", () => {
    expect(insertAttachFileInLayout(V171)).toEqual([
      "bold",
      "italic",
      "link",
      "image",
      "attachFile",
      "code",
      "table",
    ]);
  });
  it("goes at the end when there is no image", () => {
    expect(insertAttachFileInLayout(["bold", "h1"])).toEqual([
      "bold",
      "h1",
      "attachFile",
    ]);
  });
  it("never duplicates and does not mutate", () => {
    const withIt = ["image", "attachFile"];
    expect(insertAttachFileInLayout(withIt)).toEqual(withIt);
    const input = ["image"];
    insertAttachFileInLayout(input);
    expect(input).toEqual(["image"]);
  });
  it("handles an empty layout", () => {
    expect(insertAttachFileInLayout([])).toEqual(["attachFile"]);
  });
});

describe("migrateAttachFileToolbar", () => {
  it("adds the button once to a saved layout and records the marker", () => {
    const r = migrateAttachFileToolbar(V171, { editorFontSize: 20 });
    expect(r.layoutChanged).toBe(true);
    expect(r.layout).toContain("attachFile");
    expect(r.settingsChanged).toBe(true);
    expect(r.settings).toEqual({ editorFontSize: 20, [KEY]: true });
  });

  it("marker present: never touches a layout without the button", () => {
    const settings = { [KEY]: true };
    const r = migrateAttachFileToolbar(V171, settings);
    expect(r.layoutChanged).toBe(false);
    expect(r.settingsChanged).toBe(false);
    expect(r.layout).toEqual(V171);
    expect(r.settings).toBe(settings);
  });

  it("is idempotent: a second pass over its own output changes nothing", () => {
    const first = migrateAttachFileToolbar(V171, {});
    const second = migrateAttachFileToolbar(first.layout, first.settings);
    expect(second.layoutChanged).toBe(false);
    expect(second.settingsChanged).toBe(false);
  });

  it("no saved layout: only the marker is recorded", () => {
    const r = migrateAttachFileToolbar(null, {});
    expect(r.layout).toBeNull();
    expect(r.layoutChanged).toBe(false);
    expect(r.settings).toEqual({ [KEY]: true });
    expect(r.settingsChanged).toBe(true);
  });

  it("a layout that already has the button is kept, marker still recorded", () => {
    const layout = ["image", "attachFile"];
    const r = migrateAttachFileToolbar(layout, {});
    expect(r.layoutChanged).toBe(false);
    expect(r.settingsChanged).toBe(true);
  });

  it("ignores a layout that is not a list of strings", () => {
    const r = migrateAttachFileToolbar({ a: 1 }, {});
    expect(r.layout).toBeNull();
    expect(r.layoutChanged).toBe(false);
  });

  it("only the boolean true counts as a marker", () => {
    for (const bad of ["true", 1, null, "yes"]) {
      const r = migrateAttachFileToolbar(V171, { [KEY]: bad });
      expect(r.layoutChanged).toBe(true);
    }
  });

  it("settings that are not an object start from empty", () => {
    const r = migrateAttachFileToolbar(V171, null);
    expect(r.settings).toEqual({ [KEY]: true });
  });
});
