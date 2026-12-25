import { useRef, useState, useCallback } from "react";
import { Milkdown, useEditor } from "@milkdown/react";
import {
  Editor as MilkdownEditorCore,
  defaultValueCtx,
  rootCtx,
} from "@milkdown/core";
import { commonmark } from "@milkdown/preset-commonmark";
import { gfm } from "@milkdown/preset-gfm";
import { listener, listenerCtx } from "@milkdown/plugin-listener";
import { history } from "@milkdown/plugin-history";
import { tabFocusGuardPlugin } from "./tabFocusGuardPlugin";
import { $prose } from "@milkdown/utils";
import { Plugin, Selection } from "@milkdown/prose/state";
import { InputRule, inputRules } from "@milkdown/prose/inputrules";
import { dropCursor } from "@milkdown/prose/dropcursor";
import type { EditorView } from "@milkdown/prose/view";
import { countWords, countCharacters } from "../../utils/textStats";
import {
  syntaxHighlightPlugin,
  highlightRefreshPlugin,
  highlightViewTrackerPlugin,
} from "./syntaxHighlight";
import { mermaidPlugin } from "./mermaidPlugin";
import { collapsibleListPlugin } from "./collapsibleListPlugin";
import {
  bulletZoomPlugin,
  setBulletZoomClickEnabled,
} from "./bulletZoomPlugin";
import { taskMetaChipsPlugin } from "./taskMetaChipsPlugin";
import { applyTaskToggle } from "./doneField";
import { formatLocalIsoDate } from "../../utils/localDate";
import {
  dueDatePickerPlugin,
  dueDatePickerKey,
  insertDueToken,
} from "./dueDatePickerPlugin";
import { DueDatePicker, type DueDatePickerAnchor } from "./DueDatePicker";
import { tablePlugin } from "./tablePlugin";
import { imageViewerPlugin } from "./imageViewerPlugin";
import { attachmentChipPlugin, isAttachmentHref } from "./attachmentChipPlugin";
import {
  attachmentHoverText,
  classifyLinkTarget,
  localLinkHoverText,
  localLinkNoticeText,
} from "@pennivo/core";
import { planDrop } from "../../utils/attachmentDrop";
import { createFindReplacePlugin } from "../FindReplace/FindReplace.plugin";
import { getPlatform } from "../../platform";
import "./Editor.css";

interface EditorProps {
  initialContent?: string;
  onWordCountChange?: (count: number) => void;
  onCharCountChange?: (count: number) => void;
  onMarkdownChange?: (markdown: string) => void;
  onViewUpdate?: (view: EditorView) => void;
  onImagePaste?: (file: File) => Promise<string | null>;
  /** Path of the open note (null when untitled). Read when a link is drawn
   *  or clicked, so it is a getter and never causes a re-render. */
  getNotePath?: () => string | null;
  /** A short message for the user (shown as a toast by the app). */
  onNotice?: (message: string) => void;
  /** Files dropped on the editor that should be attached to the note. `pos`
   *  is the document position of the drop. */
  onAttachFiles?: (files: File[], pos: number | undefined) => void;
  /** Mobile has no breadcrumb bar, no Esc key, and no command palette to
   *  zoom back out — pass false there so a tap can't trap the user in a
   *  zoomed subtree. Default true (desktop behavior is unchanged). */
  enableBulletZoom?: boolean;
  /** "Record completion dates" setting: checking a task appends
   *  `[done:: YYYY-MM-DD]` (local date), unchecking removes it. Default false. */
  recordCompletionDates?: boolean;
}

export function Editor({
  initialContent = "",
  onWordCountChange,
  onCharCountChange,
  onMarkdownChange,
  onViewUpdate,
  onImagePaste,
  getNotePath,
  onNotice,
  onAttachFiles,
  enableBulletZoom = true,
  recordCompletionDates = false,
}: EditorProps) {
  // Ref so the paste plugin always sees the latest callback without re-creating the editor
  const onImagePasteRef = useRef(onImagePaste);
  onImagePasteRef.current = onImagePaste;
  const getNotePathRef = useRef(getNotePath);
  getNotePathRef.current = getNotePath;
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const onAttachFilesRef = useRef(onAttachFiles);
  onAttachFilesRef.current = onAttachFiles;
  // Same pattern: the checkbox plugin reads the latest setting at click time.
  const recordCompletionDatesRef = useRef(recordCompletionDates);
  recordCompletionDatesRef.current = recordCompletionDates;

  // --- Due-date picker (type `[due::` for a popover) ---
  // Mirrors dueDatePickerKey's plugin state (dueDatePickerPlugin.ts) into
  // local React state, via the same view().update() lifecycle toolbarSync
  // uses to reach outward — but kept entirely local to THIS component
  // (never bubbled through the onViewUpdate prop App.tsx owns) since the
  // popover renders right here, next to <Milkdown/>.
  const [duePicker, setDuePicker] = useState<{
    from: number;
    to: number;
    anchor: DueDatePickerAnchor;
  } | null>(null);
  const dueViewRef = useRef<EditorView | null>(null);
  // A trigger the user explicitly dismissed (Esc / outside click) stays
  // dismissed while they keep typing the SAME `[due::` field — only a new
  // trigger (a different `from`) or the trigger disappearing entirely
  // clears this, so one Esc press can't be immediately undone by the very
  // next keystroke.
  const dueDismissedFromRef = useRef<number | null>(null);

  const handleDuePick = useCallback(
    (iso: string) => {
      const view = dueViewRef.current;
      if (!view || !duePicker) return;
      insertDueToken(view, duePicker.from, duePicker.to, iso);
      dueDismissedFromRef.current = null;
      setDuePicker(null);
    },
    [duePicker],
  );

  const handleDueClose = useCallback(() => {
    if (duePicker) dueDismissedFromRef.current = duePicker.from;
    setDuePicker(null);
  }, [duePicker]);

  // Module-level flag on bulletZoomPlugin — set it before useEditor's
  // factory builds the plugin list below, so the zoom plugin's view()
  // lifecycle picks up the correct value the moment the ProseMirror view
  // is created.
  setBulletZoomClickEnabled(enableBulletZoom);

  useEditor((root) => {
    // ProseMirror plugin that fires on every state update — most reliable timing
    const toolbarSync = $prose(
      () =>
        new Plugin({
          view: () => ({
            update: (view) => {
              onViewUpdate?.(view);
            },
          }),
        }),
    );

    // Extract an image File from a DataTransfer (clipboard or drag), if any
    function getImageFile(dt: DataTransfer | null): File | null {
      if (!dt) return null;
      for (let i = 0; i < dt.items.length; i++) {
        const item = dt.items[i];
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) return file;
        }
      }
      for (let i = 0; i < dt.files.length; i++) {
        const file = dt.files[i];
        if (file.type.startsWith("image/")) return file;
      }
      return null;
    }

    // Save an image file via the callback and insert it into the editor.
    // If dropPos is provided (external drop), insert at that position.
    function handleImageFile(file: File, view: EditorView, dropPos?: number) {
      const handler = onImagePasteRef.current;
      if (!handler) return;

      handler(file).then((src) => {
        if (!src) return;
        const { schema } = view.state;
        const imageNode = schema.nodes["image"].create({ src, alt: "" });
        if (dropPos != null) {
          view.dispatch(view.state.tr.insert(dropPos, imageNode));
        } else {
          view.dispatch(view.state.tr.replaceSelectionWith(imageNode));
        }
      });
    }

    // Auto-convert typed URLs into links when followed by a space
    const autolinkPlugin = $prose(() => {
      const urlRegex = /(?:https?:\/\/)[^\s<]+[^\s<.,;:!?"')}\]]/;
      return inputRules({
        rules: [
          new InputRule(
            new RegExp(`(^|\\s)(${urlRegex.source})\\s$`),
            (state, match, start, end) => {
              const linkMark = state.schema.marks["link"];
              if (!linkMark) return null;

              const prefix = match[1] || "";
              const url = match[2]!;
              const linkStart = start + prefix.length;
              const linkEnd = linkStart + url.length;

              const mark = linkMark.create({ href: url });
              return state.tr
                .addMark(linkStart, linkEnd, mark)
                .insertText(" ", end - 1, end);
            },
          ),
        ],
      });
    });

    // Allow escaping code blocks: ArrowDown at end of last code block,
    // or Enter at end of code block followed by another code block,
    // creates a paragraph so the user isn't trapped.
    const codeBlockEscape = $prose(
      () =>
        new Plugin({
          props: {
            handleKeyDown: (view, event) => {
              if (event.key !== "ArrowDown" && event.key !== "Enter")
                return false;

              const { state } = view;
              const { $from, empty } = state.selection;
              if (!empty) return false;

              const parent = $from.parent;
              if (parent.type.name !== "code_block") return false;

              // Only act when cursor is at the end of the code block content
              const atEnd = $from.parentOffset === parent.content.size;
              if (!atEnd) return false;

              const codeBlockPos = $from.before($from.depth);
              const afterPos = codeBlockPos + parent.nodeSize;
              const docSize = state.doc.content.size;

              // Check if this is the last node, or next sibling is also a code block
              const isLastNode = afterPos >= docSize;
              const nextNode = isLastNode ? null : state.doc.nodeAt(afterPos);
              const nextIsCodeBlock = nextNode?.type.name === "code_block";
              const nextIsTable = nextNode?.type.name === "table";

              if (
                event.key === "ArrowDown" &&
                (isLastNode || nextIsCodeBlock || nextIsTable)
              ) {
                // Insert paragraph after this code block and move cursor there
                const paragraph = state.schema.nodes["paragraph"].create();
                const tr = state.tr.insert(afterPos, paragraph);
                tr.setSelection(Selection.near(tr.doc.resolve(afterPos + 1)));
                view.dispatch(tr);
                return true;
              }

              if (event.key === "Enter") {
                // If on the last line AND it's empty, exit the code block
                const textBeforeCursor = parent.textContent;
                const lastNewline = textBeforeCursor.lastIndexOf("\n");
                const lastLine =
                  lastNewline === -1
                    ? textBeforeCursor
                    : textBeforeCursor.slice(lastNewline + 1);

                if (
                  lastLine === "" &&
                  (isLastNode || nextIsCodeBlock || nextIsTable)
                ) {
                  // Remove the trailing newline and insert a paragraph after
                  const paragraph = state.schema.nodes["paragraph"].create();
                  const tr = state.tr
                    .delete($from.pos - 1, $from.pos)
                    .insert(afterPos - 1, paragraph);
                  tr.setSelection(Selection.near(tr.doc.resolve(afterPos)));
                  view.dispatch(tr);
                  return true;
                }
              }

              return false;
            },
          },
        }),
    );

    // Allow escaping tables: ArrowDown or Enter in the last cell of the
    // last row when the table is the last element creates a paragraph below.
    // Without this, a trailing table traps the cursor — Enter inside a GFM
    // table cell has no useful default behavior (cells can't contain line
    // breaks in the markdown serialization), so we hijack it.
    //
    // We listen on BOTH `handleKeyDown` (the normal path: hardware keyboard,
    // and Android soft keyboards that are not in IME composition) AND
    // `beforeinput` with `inputType: "insertParagraph"`/`"insertLineBreak"`
    // (the path Android Gboard uses while composing/predicting — it fires
    // beforeinput but skips keydown for Enter).
    const tryEscapeTrailingTable = (view: EditorView): boolean => {
      const { state } = view;
      const { $from, empty } = state.selection;
      if (!empty) return false;

      // Walk up to find a table_cell or table_header
      let cellDepth = -1;
      for (let d = $from.depth; d >= 0; d--) {
        const name = $from.node(d).type.name;
        if (name === "table_cell" || name === "table_header") {
          cellDepth = d;
          break;
        }
      }
      if (cellDepth < 0) return false;

      // Find the table node (parent of table_row which is parent of cell)
      let tableDepth = -1;
      for (let d = cellDepth - 1; d >= 0; d--) {
        if ($from.node(d).type.name === "table") {
          tableDepth = d;
          break;
        }
      }
      if (tableDepth < 0) return false;

      const tableNode = $from.node(tableDepth);
      const tablePos = $from.before(tableDepth);
      const afterTablePos = tablePos + tableNode.nodeSize;

      // Cursor must be in the last row
      const rowDepth = cellDepth - 1;
      const rowNode = $from.node(rowDepth);
      const rowIndex = $from.index(tableDepth);
      if (rowIndex !== tableNode.childCount - 1) return false;

      // Cursor must be in the last cell of the row
      const cellIndex = $from.index(rowDepth);
      if (cellIndex !== rowNode.childCount - 1) return false;

      // Cursor must be at the end of the cell content
      const cell = $from.parent;
      if ($from.parentOffset < cell.content.size) return false;

      // Table must be the last node in the document
      if (afterTablePos < state.doc.content.size) return false;

      const paragraph = state.schema.nodes["paragraph"].create();
      const tr = state.tr.insert(afterTablePos, paragraph);
      tr.setSelection(Selection.near(tr.doc.resolve(afterTablePos + 1)));
      view.dispatch(tr);
      return true;
    };

    const tableEscape = $prose(
      () =>
        new Plugin({
          props: {
            handleKeyDown: (view, event) => {
              if (event.key !== "ArrowDown" && event.key !== "Enter")
                return false;
              return tryEscapeTrailingTable(view);
            },
            handleDOMEvents: {
              // Android Gboard fires `beforeinput` with insertParagraph/
              // insertLineBreak instead of a keydown for Enter while the IME
              // is composing. Catch that path too so mobile users aren't
              // trapped by a trailing table when their keyboard predicts.
              beforeinput: (view, event: Event) => {
                const ie = event as InputEvent;
                if (
                  ie.inputType !== "insertParagraph" &&
                  ie.inputType !== "insertLineBreak"
                ) {
                  return false;
                }
                if (tryEscapeTrailingTable(view)) {
                  ie.preventDefault();
                  return true;
                }
                return false;
              },
            },
          },
        }),
    );

    // Click on task list checkboxes to toggle checked state.
    // Uses mousedown to save scroll position before focus-induced scroll,
    // then handleClick restores it after toggling.
    let savedCheckboxScroll: number | null = null;
    const taskListClick = $prose(
      () =>
        new Plugin({
          props: {
            handleDOMEvents: {
              mousedown(view, event) {
                const target = event.target as HTMLElement;
                const li = target.closest(
                  "li[data-checked]",
                ) as HTMLElement | null;
                if (!li) return false;
                // Only the task's own checkbox band counts: a click that
                // targets a nested child li (e.g. its magnifier) is not ours.
                const ownLi = target.closest("li");
                if (ownLi && ownLi !== li) return false;

                const rect = li.getBoundingClientRect();
                if (event.clientX >= rect.left + 28) return false;

                // Save scroll position before focus can change it
                const area = view.dom.closest(
                  ".app-editor-area",
                ) as HTMLElement | null;
                savedCheckboxScroll = area?.scrollTop ?? null;
                return false;
              },
            },
            handleClick: (view, pos, event) => {
              const { state } = view;
              const $pos = state.doc.resolve(pos);

              // Walk up to find the list_item with a checked attribute
              for (let d = $pos.depth; d >= 0; d--) {
                const node = $pos.node(d);
                if (
                  node.type.name === "list_item" &&
                  node.attrs["checked"] != null
                ) {
                  // Check if the click was on the checkbox area (left side of the li)
                  const domNode = view.nodeDOM(
                    view.state.doc.resolve($pos.before(d)).pos,
                  ) as HTMLElement | null;
                  if (!domNode) break;

                  // A click targeting a different li (a nested child's
                  // magnifier lands inside this task's 0..28 strip) is not a
                  // checkbox click.
                  const targetLi = (event.target as Element | null)?.closest?.(
                    "li",
                  );
                  if (targetLi && targetLi !== domNode) break;

                  const rect = domNode.getBoundingClientRect();
                  // Checkbox is rendered via CSS ::before at the left edge.
                  // Lower-bounded at rect.left so a click in the zoom
                  // magnifier band (left of the li, -46..-32px) falls
                  // through to bulletZoomPlugin instead of toggling.
                  const clickInCheckboxArea =
                    event.clientX >= rect.left &&
                    event.clientX < rect.left + 28;
                  if (!clickInCheckboxArea) break;

                  const nodePos = $pos.before(d);
                  // One transaction: checkbox flip + (optional) done-field
                  // edit, so a single undo reverts both.
                  view.dispatch(
                    applyTaskToggle(
                      state,
                      nodePos,
                      !node.attrs["checked"],
                      recordCompletionDatesRef.current,
                      formatLocalIsoDate(new Date()),
                    ),
                  );

                  // Restore scroll position saved during mousedown
                  // (prevents focus-induced jump to top on first click)
                  if (savedCheckboxScroll != null) {
                    const area = view.dom.closest(
                      ".app-editor-area",
                    ) as HTMLElement | null;
                    if (area) {
                      area.scrollTop = savedCheckboxScroll;
                      const s = savedCheckboxScroll;
                      requestAnimationFrame(() => {
                        area.scrollTop = s;
                      });
                    }
                    savedCheckboxScroll = null;
                  }
                  return true;
                }
              }
              savedCheckboxScroll = null;
              return false;
            },
          },
        }),
    );

    // Ctrl+Click to follow links (desktop), hover to show URL preview.
    // On mobile (Capacitor), a single tap on a link emits a custom event
    // so the mobile shell can show an action sheet (Open / Edit / Copy / Remove).
    const isMobileRuntime = getPlatform().platformName === "capacitor";

    // Find the [from, to] range of the link mark that contains `pos`, if any.
    function findLinkRange(
      doc: import("@milkdown/prose/model").Node,
      pos: number,
    ): { from: number; to: number; href: string } | null {
      const $pos = doc.resolve(pos);
      const linkMark = $pos.marks().find((m) => m.type.name === "link");
      if (!linkMark) return null;
      const parent = $pos.parent;
      const parentStart = $pos.start();

      let from = pos;
      let to = pos;
      let found = false;
      parent.forEach((child, offset) => {
        const childStart = parentStart + offset;
        const childEnd = childStart + child.nodeSize;
        if (childStart <= pos && pos <= childEnd) {
          const hasLink = child.marks.some(
            (m) =>
              m.type.name === "link" &&
              m.attrs["href"] === linkMark.attrs["href"],
          );
          if (hasLink) {
            from = childStart;
            to = childEnd;
            found = true;
          }
        }
      });

      // Extend left/right across adjacent text nodes that share the same link mark
      if (found) {
        let i = from;
        while (i > parentStart) {
          const prev = doc.resolve(i - 1);
          const sameLink = prev
            .marks()
            .some(
              (m) =>
                m.type.name === "link" &&
                m.attrs["href"] === linkMark.attrs["href"],
            );
          if (!sameLink) break;
          i -= 1;
        }
        from = i;

        let j = to;
        const parentEnd = parentStart + parent.content.size;
        while (j < parentEnd) {
          const next = doc.resolve(j);
          const sameLink = next
            .marks()
            .some(
              (m) =>
                m.type.name === "link" &&
                m.attrs["href"] === linkMark.attrs["href"],
            );
          if (!sameLink) break;
          j += 1;
        }
        to = j;
      }

      return {
        from,
        to,
        href: linkMark.attrs["href"] as string,
      };
    }

    // Ctrl+Click on an attached file (the name, the icon or the size text).
    // On desktop the main process decides whether to open it in the default
    // app or to show its own "File not opened" window; the editor only asks.
    // Anywhere else this does nothing, and the file is never sent to the
    // browser.
    const openAttachmentFile = (notePath: string, href: string) => {
      if (getPlatform().platformName === "electron") {
        void getPlatform().openAttachment(notePath, href);
      }
    };

    const linkClick = $prose(
      () =>
        new Plugin({
          view: () => ({
            update: (view, prev) => {
              // A different note, or the linked text changed or was deleted
              // under the pointer: the hover bar no longer describes what is
              // there.
              if (view.state.doc !== prev.doc) {
                view.dom
                  .closest(".editor-wrapper")
                  ?.querySelector(".link-url-preview")
                  ?.remove();
              }
            },
          }),
          props: {
            handleClick: (view, pos, event) => {
              // Mobile: plain tap on a link opens the action sheet.
              if (isMobileRuntime) {
                const range = findLinkRange(view.state.doc, pos);
                if (!range || !range.href) return false;
                const coords = view.coordsAtPos(pos);
                const detail = {
                  href: range.href,
                  from: range.from,
                  to: range.to,
                  anchorRect: {
                    top: coords.bottom,
                    left: coords.left,
                  },
                };
                window.dispatchEvent(
                  new CustomEvent("pennivo-mobile-link-tap", { detail }),
                );
                event.preventDefault();
                return true;
              }

              if (!(event.ctrlKey || event.metaKey)) return false;
              const { doc } = view.state;
              const $pos = doc.resolve(pos);
              const marks = $pos.marks();
              const linkMark = marks.find((m) => m.type.name === "link");
              const notePath = getNotePathRef.current?.() ?? null;
              // At the very edge of a chip's text the position does not carry
              // the link mark; the <a> under the pointer still names the file.
              const anchorHref =
                (event.target as Element | null)
                  ?.closest?.("a")
                  ?.getAttribute("href") ?? "";
              if (!linkMark && !isAttachmentHref(anchorHref, notePath)) {
                return false;
              }
              const href = linkMark
                ? (linkMark.attrs["href"] as string)
                : anchorHref;
              // An attached file is never sent to the browser.
              if (isAttachmentHref(href, notePath)) {
                if (notePath) openAttachmentFile(notePath, href);
                return true;
              }
              // A link to a file on this computer is shown in its folder,
              // never opened. The desktop side refuses network locations.
              if (
                getPlatform().platformName === "electron" &&
                classifyLinkTarget(href).kind !== "not-file"
              ) {
                void getPlatform()
                  .revealLocalLink(notePath, href)
                  .then((result) => {
                    const notice = localLinkNoticeText(result);
                    if (notice) onNoticeRef.current?.(notice);
                  });
                return true;
              }
              if (href) {
                getPlatform().openExternal(href);
              }
              return true;
            },
            handleDOMEvents: {
              mousemove: (view, event) => {
                // Hover preview is desktop-only — on mobile, taps surface the
                // action sheet instead.
                if (isMobileRuntime) return false;
                const pos = view.posAtCoords({
                  left: event.clientX,
                  top: event.clientY,
                });
                const editorEl = view.dom.closest(".editor-wrapper");
                if (!pos || !editorEl) return false;

                // Remove existing preview
                const existing = editorEl.querySelector(".link-url-preview");

                const $pos = view.state.doc.resolve(pos.pos);
                const linkMark = $pos
                  .marks()
                  .find((m) => m.type.name === "link");
                // The chip's icon and tail (size text, folder button) are
                // widgets inside the link's <a>, and the very edge of its text
                // may not carry the link mark either, so read the <a> itself
                // there. Only an attached file is taken from the <a>.
                const anchorHref =
                  (event.target as Element | null)
                    ?.closest?.("a")
                    ?.getAttribute("href") ?? "";
                const href = linkMark
                  ? (linkMark.attrs["href"] as string)
                  : isAttachmentHref(
                        anchorHref,
                        getNotePathRef.current?.() ?? null,
                      )
                    ? anchorHref
                    : "";
                if (!href) {
                  existing?.remove();
                  return false;
                }

                // An attached file shows the real target (the label can be
                // edited) with the keys that apply to its type.
                const text = isAttachmentHref(
                  href,
                  getNotePathRef.current?.() ?? null,
                )
                  ? attachmentHoverText(href)
                  : linkMark
                    ? ((getPlatform().platformName === "electron"
                        ? localLinkHoverText(href)
                        : null) ?? `${href}  —  Ctrl+Click to open`)
                    : null;
                if (text === null) {
                  existing?.remove();
                  return false;
                }

                if (existing) {
                  existing.textContent = text;
                  return false;
                }

                const preview = document.createElement("div");
                preview.className = "link-url-preview";
                preview.textContent = text;
                editorEl.appendChild(preview);
                return false;
              },
              mouseleave: (view) => {
                const editorEl = view.dom.closest(".editor-wrapper");
                editorEl?.querySelector(".link-url-preview")?.remove();
                return false;
              },
            },
          },
        }),
    );

    // Intercept clipboard paste and drag-drop for images
    const imagePaste = $prose(
      () =>
        new Plugin({
          props: {
            handlePaste: (view, event) => {
              const file = getImageFile(event.clipboardData);
              if (!file) return false;
              event.preventDefault();
              handleImageFile(file, view);
              return true;
            },
            handleDrop: (view, event) => {
              // Internal drag (e.g. moving an image within the editor) —
              // let ProseMirror handle the move natively so the original is deleted.
              if (view.dragging) return false;

              const file = getImageFile(event.dataTransfer);
              // Everything else that is not an image or a note to open is an
              // attachment (the desktop side applies the allowlist).
              const plan = planDrop(
                Array.from(event.dataTransfer?.files ?? []),
              );
              const attach =
                plan.leaveToOpen || !onAttachFilesRef.current
                  ? []
                  : plan.attach;
              if (!file && attach.length === 0) return false;
              event.preventDefault();
              // Resolve drop position from mouse coordinates
              const dropCoords = view.posAtCoords({
                left: event.clientX,
                top: event.clientY,
              });
              if (file) handleImageFile(file, view, dropCoords?.pos);
              if (attach.length > 0) {
                onAttachFilesRef.current?.(attach, dropCoords?.pos);
              }
              return true;
            },
          },
        }),
    );

    // A line at the point where a dragged file or picture will land. The
    // colour comes from the stylesheet.
    const dropLine = $prose(() =>
      dropCursor({ color: false, width: 2, class: "editor-drop-line" }),
    );

    const findReplacePlugin = $prose(() => createFindReplacePlugin());

    // Mirrors dueDatePickerKey's derived trigger state into this
    // component's own React state so the popover can render right next to
    // <Milkdown/> without bubbling through onViewUpdate. A second plugin
    // instance on the same view().update() lifecycle toolbarSync already
    // uses — registration order relative to dueDatePickerPlugin doesn't
    // matter, since every plugin's view() update fires only after the
    // transaction's state (and thus dueDatePickerKey's value) is fully
    // resolved.
    const dueDatePickerSync = $prose(
      () =>
        new Plugin({
          view: () => ({
            update: (view) => {
              dueViewRef.current = view;
              const match = dueDatePickerKey.getState(view.state);
              if (!match) {
                dueDismissedFromRef.current = null;
                setDuePicker(null);
                return;
              }
              if (dueDismissedFromRef.current === match.from) return;
              const coords = view.coordsAtPos(match.to);
              setDuePicker({
                from: match.from,
                to: match.to,
                anchor: {
                  top: coords.top,
                  bottom: coords.bottom,
                  left: coords.left,
                },
              });
            },
          }),
        }),
    );

    return MilkdownEditorCore.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, initialContent);
      })
      .use(commonmark)
      .use(gfm)
      .use(listener)
      .use(history)
      .use(toolbarSync)
      .use(autolinkPlugin)
      .use(taskListClick)
      .use(linkClick)
      .use(imagePaste)
      .use(dropLine)
      .use(codeBlockEscape)
      .use(tableEscape)
      .use(syntaxHighlightPlugin)
      .use(highlightRefreshPlugin)
      .use(highlightViewTrackerPlugin)
      .use(mermaidPlugin)
      .use(collapsibleListPlugin)
      .use(bulletZoomPlugin)
      .use(tabFocusGuardPlugin)
      .use(taskMetaChipsPlugin)
      .use(dueDatePickerPlugin)
      .use(dueDatePickerSync)
      .use(tablePlugin)
      .use(findReplacePlugin)
      .use(imageViewerPlugin(() => !isMobileRuntime))
      .use(
        attachmentChipPlugin({
          getNotePath: () => getNotePathRef.current?.() ?? null,
          inspect: (notePath, href) =>
            getPlatform().inspectAttachment(notePath, href),
          reveal: (notePath, href) =>
            getPlatform().revealAttachment(notePath, href),
          open: openAttachmentFile,
          isEnabled: () => getPlatform().platformName === "electron",
        }),
      )
      .config((ctx) => {
        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown) => {
          onWordCountChange?.(countWords(markdown));
          onCharCountChange?.(countCharacters(markdown));
          onMarkdownChange?.(markdown);
        });
      });
  });

  return (
    <div className="editor-wrapper" spellCheck>
      <Milkdown />
      {duePicker && (
        <DueDatePicker
          anchor={duePicker.anchor}
          onPick={handleDuePick}
          onClose={handleDueClose}
        />
      )}
    </div>
  );
}
