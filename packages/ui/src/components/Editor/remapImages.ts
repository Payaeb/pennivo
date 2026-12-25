import type { EditorView } from "@milkdown/prose/view";
import { remapImageUrlForMove } from "../../utils/imagePaths";
import { attachmentChipKey } from "./attachmentChipPlugin";

/**
 * The open note moved to another folder: rewrite the `src` of every image
 * that lives in one of its moved `*-md-images/` folders, in one transaction.
 * Selection, scroll and the rest of the document are untouched (no reload),
 * and the step is kept out of the undo history. The same transaction asks the
 * attachment chips to look their files up again under the new path.
 */
export function remapEditorImagesForMove(
  view: EditorView,
  oldNotePath: string,
  newNotePath: string,
): number {
  let tr = view.state.tr;
  let changed = 0;
  view.state.doc.descendants((node, pos) => {
    const src = node.attrs["src"];
    if (typeof src !== "string" || !node.type.name.includes("image")) {
      return true;
    }
    const next = remapImageUrlForMove(src, oldNotePath, newNotePath);
    if (next !== src) {
      tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: next });
      changed++;
    }
    return false;
  });
  tr = tr
    .setMeta("addToHistory", false)
    .setMeta(attachmentChipKey, { refresh: true });
  view.dispatch(tr);
  return changed;
}
