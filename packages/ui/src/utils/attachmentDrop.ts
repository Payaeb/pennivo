// Decides what a drop onto the editor means for each file.
//
//  - "image":  an image file, embedded by the existing image drop.
//  - "open":   .md / .markdown / .txt, which keep their "open this note"
//              meaning (handled by the window-level drop listener).
//  - "attach": everything else. It goes to the desktop attach call, which
//              applies the allowlist and size limits and refuses the rest.

export type DropKind = "image" | "open" | "attach";

export const OPEN_ON_DROP_EXTENSIONS: ReadonlySet<string> = new Set([
  "md",
  "markdown",
  "txt",
]);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function classifyDroppedFile(file: {
  name: string;
  type: string;
}): DropKind {
  if (file.type.startsWith("image/")) return "image";
  if (OPEN_ON_DROP_EXTENSIONS.has(extensionOf(file.name))) return "open";
  return "attach";
}

export interface DropPlan {
  /** The first image, embedded as today (other images are left alone). */
  image: File | null;
  /** Files to attach, in drop order. */
  attach: File[];
  /** True when the drop holds a note to open; the whole drop is then left to
   *  the existing open-a-note behaviour. */
  leaveToOpen: boolean;
}

export function planDrop(files: readonly File[]): DropPlan {
  const kinds = files.map(classifyDroppedFile);
  if (kinds.includes("open")) {
    return { image: null, attach: [], leaveToOpen: true };
  }
  const imageIndex = kinds.indexOf("image");
  return {
    image: imageIndex >= 0 ? files[imageIndex] : null,
    attach: files.filter((_, i) => kinds[i] === "attach"),
    leaveToOpen: false,
  };
}
