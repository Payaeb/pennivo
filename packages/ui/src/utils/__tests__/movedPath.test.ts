import { describe, it, expect } from "vitest";
import { pathAfterMove } from "../movedPath";

describe("pathAfterMove", () => {
  it("returns the new path when the path itself moved", () => {
    expect(
      pathAfterMove("C:/ws/a/note.md", "C:/ws/a/note.md", "C:/ws/b/note.md"),
    ).toBe("C:/ws/b/note.md");
    expect(
      pathAfterMove("C:\\ws\\a\\note.md", "c:/WS/a/note.md", "C:/ws/b/note.md"),
    ).toBe("C:/ws/b/note.md");
  });

  it("follows a note inside a folder that moved", () => {
    expect(
      pathAfterMove(
        "C:/ws/proj/sub/My Note.md",
        "C:/ws/proj",
        "C:/ws/archive/proj",
      ),
    ).toBe("C:/ws/archive/proj/sub/My Note.md");
  });

  it("follows a note inside a folder that was renamed", () => {
    expect(pathAfterMove("C:/ws/old/note.md", "C:/ws/old/", "C:/ws/new")).toBe(
      "C:/ws/new/note.md",
    );
  });

  it("keeps the separator style of the new location", () => {
    expect(
      pathAfterMove(
        "C:\\ws\\proj\\sub\\note.md",
        "C:\\ws\\proj",
        "C:\\ws\\done\\proj",
      ),
    ).toBe("C:\\ws\\done\\proj\\sub\\note.md");
    expect(
      pathAfterMove(
        "C:\\ws\\proj\\sub\\note.md",
        "C:/ws/proj",
        "C:/ws/done/proj",
      ),
    ).toBe("C:/ws/done/proj/sub/note.md");
  });

  it("ignores case when matching, keeps the note's own spelling", () => {
    expect(pathAfterMove("c:/WS/Proj/Note.MD", "C:/ws/proj", "C:/ws/x")).toBe(
      "C:/ws/x/Note.MD",
    );
  });

  it("returns null for anything outside the moved item", () => {
    expect(
      pathAfterMove("C:/ws/project2/note.md", "C:/ws/project", "C:/ws/x"),
    ).toBeNull();
    expect(
      pathAfterMove("C:/ws/other/note.md", "C:/ws/proj", "C:/ws/x"),
    ).toBeNull();
    expect(pathAfterMove("C:/ws/note.md", "", "C:/ws/x")).toBeNull();
  });
});
