// Ctrl+Click on a link to a file that is not one of the note's attachments:
// show the file in the file manager. The file is never opened.
//
// A network location is refused before anything touches the disk, because
// even a "does it exist" check on \\server\share makes Windows sign in to
// that server.

import path from "node:path";
import { classifyLinkTarget } from "@pennivo/core";
import type { LocalLinkRevealResult } from "@pennivo/core";

export interface LocalLinkRevealDeps {
  exists: (absPath: string) => Promise<boolean>;
  show: (absPath: string) => void;
}

function isNetworkPath(p: string): boolean {
  return p.startsWith("\\\\") || p.startsWith("//");
}

export async function revealLocalLink(
  deps: LocalLinkRevealDeps,
  notePath: unknown,
  href: unknown,
): Promise<LocalLinkRevealResult> {
  const target = classifyLinkTarget(href);
  if (target.kind === "not-file") return "refused";
  if (target.kind === "network") return "network";

  let abs: string;
  if (target.absolute) {
    abs = path.resolve(target.path);
  } else {
    // A relative link needs a saved note to be relative to.
    if (typeof notePath !== "string" || !path.isAbsolute(notePath)) {
      return "missing";
    }
    if (isNetworkPath(notePath)) return "network";
    abs = path.resolve(path.dirname(notePath), target.path);
  }
  if (isNetworkPath(abs)) return "network";

  if (!(await deps.exists(abs))) return "missing";
  deps.show(abs);
  return "shown";
}
