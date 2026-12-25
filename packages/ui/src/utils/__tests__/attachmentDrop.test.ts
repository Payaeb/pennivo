import { describe, it, expect } from "vitest";
import { classifyDroppedFile, planDrop } from "../attachmentDrop";

const file = (name: string, type = ""): File => new File(["x"], name, { type });

describe("classifyDroppedFile", () => {
  it("sends images to the existing image drop", () => {
    expect(classifyDroppedFile(file("photo.png", "image/png"))).toBe("image");
    expect(classifyDroppedFile(file("logo.svg", "image/svg+xml"))).toBe(
      "image",
    );
  });
  it("leaves notes and text files to open as notes", () => {
    expect(classifyDroppedFile(file("a.md"))).toBe("open");
    expect(classifyDroppedFile(file("a.MARKDOWN"))).toBe("open");
    expect(classifyDroppedFile(file("a.txt", "text/plain"))).toBe("open");
  });
  it("attaches documents, audio and video", () => {
    expect(classifyDroppedFile(file("r.pdf", "application/pdf"))).toBe(
      "attach",
    );
    expect(classifyDroppedFile(file("b.xlsx"))).toBe("attach");
    expect(classifyDroppedFile(file("t.m4a", "audio/mp4"))).toBe("attach");
  });
  it("passes other types on so the desktop side can refuse them with a message", () => {
    expect(classifyDroppedFile(file("setup.exe"))).toBe("attach");
    expect(classifyDroppedFile(file("noextension"))).toBe("attach");
  });
});

describe("planDrop", () => {
  it("attaches every file in drop order", () => {
    const a = file("a.pdf");
    const b = file("b.docx");
    expect(planDrop([a, b])).toEqual({
      image: null,
      attach: [a, b],
      leaveToOpen: false,
    });
  });
  it("embeds the first image and still attaches the rest", () => {
    const img = file("p.png", "image/png");
    const img2 = file("q.png", "image/png");
    const pdf = file("r.pdf");
    const plan = planDrop([img, pdf, img2]);
    expect(plan.image).toBe(img);
    expect(plan.attach).toEqual([pdf]);
  });
  it("leaves the whole drop alone when it holds a note to open", () => {
    const plan = planDrop([file("a.md"), file("b.pdf")]);
    expect(plan.leaveToOpen).toBe(true);
    expect(plan.attach).toEqual([]);
  });
  it("plans nothing for an empty drop", () => {
    expect(planDrop([])).toEqual({
      image: null,
      attach: [],
      leaveToOpen: false,
    });
  });
});
