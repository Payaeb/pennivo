// The decision flow behind Ctrl+Click on an attachment chip. No Electron
// imports: the system calls are passed in, so every branch is unit-tested.
//
// Order: resolve the target with the containment guard, look at the file
// (`inspectAttachmentForOpen`), then either hand it to the system's default
// app or show one "File not opened" window. The window offers "Show in
// folder" and "Cancel" only. There is no "open anyway".

import path from "node:path";
import {
  attachmentNotOpenedText,
  type AttachmentNotOpenedReason,
  type AttachmentNotOpenedText,
} from "@pennivo/core";
import type { AttachmentOpenInspection } from "./attachmentInspect";
import type { ResolveResult } from "./attachments";

export type AttachmentOpenOutcome = "opened" | "blocked" | "missing" | "failed";

export interface AttachmentOpenDeps {
  /** `resolveAttachmentTarget`: the containment guard. */
  resolve: (notePath: unknown, href: unknown) => Promise<ResolveResult>;
  /** `inspectAttachmentForOpen`. Takes an absolute path the guard approved. */
  inspect: (absPath: string) => Promise<AttachmentOpenInspection>;
  /** `shell.openPath`: resolves to "" on success, else an error string. */
  openPath: (absPath: string) => Promise<string>;
  /** Shows the window; resolves to the index of the button chosen. */
  showWindow: (text: AttachmentNotOpenedText) => Promise<number>;
  /** The same reveal code Alt+Enter uses (`shell.showItemInFolder`). */
  reveal: (absPath: string) => void;
}

/**
 * Open an attachment, or say why not. `missing` is a file that is gone or a
 * target the guard rejected as absent; `blocked` is a guard rejection or a
 * file that was deliberately not opened (a window was shown); `failed` is a
 * system error from `openPath`.
 */
export async function openAttachmentFlow(
  deps: AttachmentOpenDeps,
  notePath: unknown,
  href: unknown,
): Promise<AttachmentOpenOutcome> {
  const target = await deps.resolve(notePath, href);
  if (!target.ok) return target.reason === "missing" ? "missing" : "blocked";

  const abs = target.absolutePath;
  // The real file name on disk, never the link label.
  const name = path.basename(abs);

  const verdict = await deps.inspect(abs);
  if (verdict.kind === "open") {
    let error: string;
    try {
      error = await deps.openPath(abs);
    } catch {
      error = "failed";
    }
    if (error === "") return "opened";
    await showAndMaybeReveal(deps, "open-failed", name, abs);
    return "failed";
  }

  const reason: AttachmentNotOpenedReason =
    verdict.kind === "macros"
      ? "macros"
      : verdict.kind === "unchecked"
        ? "unchecked"
        : "refuse";
  await showAndMaybeReveal(deps, reason, name, abs);
  return "blocked";
}

async function showAndMaybeReveal(
  deps: AttachmentOpenDeps,
  reason: AttachmentNotOpenedReason,
  name: string,
  abs: string,
): Promise<void> {
  let choice: number;
  try {
    choice = await deps.showWindow(attachmentNotOpenedText(reason, name));
  } catch {
    return;
  }
  if (choice === 0) deps.reveal(abs);
}
