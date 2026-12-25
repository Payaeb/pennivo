import { describe, it, expect } from "vitest";
import { isPermissionAllowed } from "../permissions";

describe("isPermissionAllowed", () => {
  it("allows the clipboard permissions the editor uses", () => {
    expect(isPermissionAllowed("clipboard-read")).toBe(true);
    expect(isPermissionAllowed("clipboard-sanitized-write")).toBe(true);
  });
  it("refuses everything else", () => {
    for (const p of [
      "media",
      "geolocation",
      "notifications",
      "fullscreen",
      "midi",
      "midiSysex",
      "openExternal",
      "pointerLock",
      "display-capture",
      "mediaKeySystem",
      "clipboard-write",
      "idle-detection",
      "unknown-future-permission",
      "",
    ]) {
      expect(isPermissionAllowed(p)).toBe(false);
    }
  });
  it("refuses non-strings", () => {
    expect(isPermissionAllowed(undefined)).toBe(false);
    expect(isPermissionAllowed(null)).toBe(false);
    expect(isPermissionAllowed(42)).toBe(false);
  });
});
