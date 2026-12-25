// Shows a link to an attached file as a small chip (file icon, name, then
// "PDF, 2.4 MB") with a "Show in folder" button.
//
// The chip is drawn with ProseMirror decorations only: an inline decoration on
// the link text, plus two widgets (icon before, size and button after) that
// are rendered inside the link mark's <a>. The document is never changed, so
// the note stays a plain markdown link, `[name](./<folder>/files/<name>)`,
// through typing, save, reload and source mode. The <a> itself is styled as the
// chip by CSS (`a:has(> .attach-chip__icon)`).
//
// A link counts as an attachment only when `parseAttachmentHref` accepts its
// href against THIS note's images folder. The folder button calls
// `revealAttachment` (Show in folder) and nothing else. Opening a file is a
// separate action (Ctrl+Click, in Editor.tsx) decided in the main process.

import { $prose } from "@milkdown/utils";
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
} from "@milkdown/prose/state";
import type { EditorState } from "@milkdown/prose/state";
import { Decoration, DecorationSet } from "@milkdown/prose/view";
import type { EditorView } from "@milkdown/prose/view";
import { Fragment, Slice } from "@milkdown/prose/model";
import type { Mark, Node as PMNode } from "@milkdown/prose/model";
import {
  attachmentFolderNameForNote,
  attachmentKindLabel,
  formatAttachmentSize,
  parseAttachmentHref,
  type AttachmentInspection,
  type AttachmentRecord,
} from "@pennivo/core";

/** Names longer than this get the truncating box (see Editor.css). */
const LONG_NAME_CHARS = 20;

export const attachmentChipKey = new PluginKey("pennivo-attachment-chip");

/** A run of text that carries one attachment link. */
export interface AttachmentRun {
  from: number;
  to: number;
  href: string;
  /** File name taken from the href (full, untruncated). */
  leaf: string;
  /** The link mark, so widgets can be rendered inside it. */
  mark: Mark;
}

/** What the chip shows for one run, before it is turned into DOM. */
export interface ChipView {
  state: "pending" | "ok" | "missing";
  /** Muted text after the name: "PDF, 2.4 MB", "PDF", "File not found". */
  meta: string;
}

/** The images folder name for a note, or null when the note has no path yet. */
export function folderForNote(notePath: string | null): string | null {
  return notePath ? attachmentFolderNameForNote(notePath) : null;
}

/** True when `href` is an attachment link of the note at `notePath`. */
export function isAttachmentHref(
  href: string | null | undefined,
  notePath: string | null,
): boolean {
  const folder = folderForNote(notePath);
  if (!folder || typeof href !== "string") return false;
  return parseAttachmentHref(href, folder).ok;
}

/** Contiguous runs of text inside one textblock that share an attachment href. */
export function findAttachmentRuns(
  doc: PMNode,
  folder: string | null,
): AttachmentRun[] {
  const runs: AttachmentRun[] = [];
  if (!folder) return runs;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let current: AttachmentRun | null = null;
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      const mark = child.isText
        ? child.marks.find((m) => m.type.name === "link")
        : undefined;
      const href = mark ? (mark.attrs["href"] as unknown) : undefined;
      const parsed =
        typeof href === "string" ? parseAttachmentHref(href, folder) : null;
      if (mark && typeof href === "string" && parsed?.ok) {
        if (current && current.href === href && current.to === start) {
          current.to = start + child.nodeSize;
        } else {
          current = {
            from: start,
            to: start + child.nodeSize,
            href,
            leaf: parsed.leaf,
            mark,
          };
          runs.push(current);
        }
      } else {
        current = null;
      }
    });
    return false;
  });
  return runs;
}

/** The muted text and state for a chip, from what `inspectAttachment` said. */
export function chipViewFor(
  leaf: string,
  inspection: AttachmentInspection | undefined,
): ChipView {
  if (!inspection) {
    return { state: "pending", meta: attachmentKindLabel(leaf) };
  }
  if (inspection.status === "missing") {
    return { state: "missing", meta: "File not found" };
  }
  const kind = inspection.kind || attachmentKindLabel(leaf);
  const size =
    inspection.size !== null && inspection.size !== undefined
      ? formatAttachmentSize(inspection.size)
      : "";
  return { state: "ok", meta: size ? `${kind}, ${size}` : kind };
}

const FILE_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 1.75h5L12.25 5v8.5a.75.75 0 0 1-.75.75H4a.75.75 0 0 1-.75-.75v-11a.75.75 0 0 1 .75-.75z"/><path d="M9 1.75V5h3.25"/></svg>';
const FILE_MISSING_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 1.75h5L12.25 5v8.5a.75.75 0 0 1-.75.75H4a.75.75 0 0 1-.75-.75v-11a.75.75 0 0 1 .75-.75z"/><path d="M6 8.5l4 4M10 8.5l-4 4"/></svg>';
const FOLDER_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/></svg>';

function iconClass(
  view: ChipView,
  flags: { active: boolean; selected: boolean },
) {
  return [
    "attach-chip__icon",
    view.state === "missing" ? "attach-chip__icon--missing" : "",
    flags.active ? "attach-chip__icon--active" : "",
    flags.selected ? "attach-chip__icon--selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Ctrl or Cmd plus click on a chip widget opens the file, the same as on the
 * name. The widgets stop events from reaching ProseMirror, so they ask here.
 * A plain click is left alone.
 */
function openOnModifiedClick(el: HTMLElement, onOpen: () => void): void {
  el.addEventListener("click", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    onOpen();
  });
}

function createIcon(
  view: ChipView,
  flags: { active: boolean; selected: boolean },
  onOpen: () => void,
): HTMLElement {
  const el = document.createElement("span");
  el.className = iconClass(view, flags);
  el.contentEditable = "false";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = view.state === "missing" ? FILE_MISSING_ICON : FILE_ICON;
  openOnModifiedClick(el, onOpen);
  return el;
}

function createTail(
  chip: ChipView,
  leaf: string,
  onReveal: () => void,
  onOpen: () => void,
): HTMLElement {
  const tail = document.createElement("span");
  tail.className = "attach-chip__tail";
  tail.contentEditable = "false";

  const meta = document.createElement("span");
  meta.className = "attach-chip__meta";
  meta.textContent = chip.meta;
  tail.appendChild(meta);

  // A missing file has nothing to show, so it gets no folder button.
  if (chip.state !== "missing") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "attach-chip__go";
    btn.tabIndex = -1;
    btn.setAttribute("aria-label", `Show ${leaf} in folder`);
    btn.title = "Show in folder (Alt+Enter)";
    btn.innerHTML = FOLDER_ICON;
    // Keep the caret where it is; the click only reveals the file.
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onReveal();
    });
    tail.appendChild(btn);
  }
  // The folder button stops its own clicks, so only the size text lands here.
  openOnModifiedClick(tail, onOpen);
  return tail;
}

export interface AttachmentChipOptions {
  /** Path of the note being edited, or null for an untitled note. */
  getNotePath: () => string | null;
  inspect: (notePath: string, href: string) => Promise<AttachmentInspection>;
  reveal: (notePath: string, href: string) => Promise<boolean>;
  /** Ctrl or Cmd plus click on the icon or the size text: open the file. */
  open?: (notePath: string, href: string) => void;
  /** Off on platforms that cannot attach (web, Android for now). */
  isEnabled?: () => boolean;
}

interface ChipPluginState {
  folder: string | null;
  runs: AttachmentRun[];
}

function buildDecorations(
  state: EditorState,
  runs: AttachmentRun[],
  cache: Map<string, AttachmentInspection>,
  notePath: string | null,
  reveal: (notePath: string, href: string) => Promise<boolean>,
  open: ((notePath: string, href: string) => void) | undefined,
  getNotePath: () => string | null,
): DecorationSet {
  if (runs.length === 0) return DecorationSet.empty;
  const { from: selFrom, to: selTo, empty } = state.selection;
  const decorations: Decoration[] = [];
  for (const run of runs) {
    const key = `${notePath}\n${run.href}`;
    const chip = chipViewFor(run.leaf, cache.get(key));
    const covered = !empty && selFrom <= run.from && selTo >= run.to;
    // Caret strictly inside the text; at an edge it is outside the chip.
    const active = empty && selFrom > run.from && selFrom < run.to;
    const flags = { active, selected: covered };
    // Widget elements can be reused by ProseMirror, so the note path is read
    // when the click happens, not when the chip was drawn.
    const onOpen = () => {
      const current = getNotePath();
      if (current) open?.(current, run.href);
    };

    decorations.push(
      Decoration.inline(run.from, run.to, {
        class:
          run.leaf.length > LONG_NAME_CHARS
            ? "attach-chip__name attach-chip__name--long"
            : "attach-chip__name",
        title: run.leaf,
      }),
    );
    // Widgets sit on the outer side of the cursor positions at the run's
    // edges, so typing next to a chip never lands inside it.
    decorations.push(
      Decoration.widget(run.from, () => createIcon(chip, flags, onOpen), {
        side: 1,
        marks: [run.mark],
        key: `attach-icon:${run.href}:${chip.state}:${active}:${covered}`,
        stopEvent: () => true,
        ignoreSelection: true,
      }),
    );
    decorations.push(
      Decoration.widget(
        run.to,
        () =>
          createTail(
            chip,
            run.leaf,
            () => {
              const current = getNotePath();
              if (current) void reveal(current, run.href);
            },
            onOpen,
          ),
        {
          side: -1,
          marks: [run.mark],
          key: `attach-tail:${run.href}:${chip.state}:${chip.meta}`,
          stopEvent: () => true,
          ignoreSelection: true,
        },
      ),
    );
  }
  return DecorationSet.create(state.doc, decorations);
}

export function createAttachmentChipPlugin(
  options: AttachmentChipOptions,
): Plugin {
  const enabled = () => options.isEnabled?.() ?? true;
  const cache = new Map<string, AttachmentInspection>();
  const inFlight = new Set<string>();

  const currentFolder = () =>
    enabled() ? folderForNote(options.getNotePath()) : null;

  function refresh(view: EditorView) {
    if (view.isDestroyed) return;
    view.dispatch(view.state.tr.setMeta(attachmentChipKey, { refresh: true }));
  }

  // Ask the main process about each linked file once; results arrive later
  // and redraw the chips. `force` re-checks files already known (window focus).
  function inspectRuns(view: EditorView, force: boolean) {
    const notePath = options.getNotePath();
    if (!notePath || !enabled()) return;
    const pluginState = attachmentChipKey.getState(view.state) as
      | ChipPluginState
      | undefined;
    for (const run of pluginState?.runs ?? []) {
      const key = `${notePath}\n${run.href}`;
      if (inFlight.has(key)) continue;
      if (cache.has(key) && !force) continue;
      inFlight.add(key);
      options
        .inspect(notePath, run.href)
        .then((result) => {
          const before = cache.get(key);
          cache.set(key, result);
          if (
            !before ||
            before.status !== result.status ||
            before.size !== result.size
          ) {
            refresh(view);
          }
        })
        .catch(() => {
          // Leave the chip in its "checking" look; nothing to show.
        })
        .finally(() => inFlight.delete(key));
    }
  }

  return new Plugin<ChipPluginState>({
    key: attachmentChipKey,
    state: {
      init(_, state) {
        const folder = currentFolder();
        return { folder, runs: findAttachmentRuns(state.doc, folder) };
      },
      apply(tr, prev, _old, newState) {
        const folder = currentFolder();
        if (
          tr.docChanged ||
          tr.getMeta(attachmentChipKey) ||
          folder !== prev.folder
        ) {
          return { folder, runs: findAttachmentRuns(newState.doc, folder) };
        }
        return prev;
      },
    },
    props: {
      decorations(state) {
        const pluginState = attachmentChipKey.getState(state) as
          | ChipPluginState
          | undefined;
        if (!pluginState || pluginState.runs.length === 0) return null;
        return buildDecorations(
          state,
          pluginState.runs,
          cache,
          options.getNotePath(),
          options.reveal,
          options.open,
          options.getNotePath,
        );
      },
      // Typing at either edge of a chip must stay outside it. The browser puts
      // text typed at the end of an <a> inside the <a>, which would extend the
      // link (and the file name) with whatever the person types next.
      handleTextInput(view, from, to, text) {
        return insertTextOutsideChip(view, from, to, text);
      },
      // Alt+Enter with the caret in a chip: Show in folder (keyboard route to
      // the button, which is not in the Tab order).
      handleKeyDown(view, event) {
        if (
          (event.key === "Home" || event.key === "End") &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          return moveToLineEdgeFromTruncatedChip(
            view,
            event.key,
            event.shiftKey,
          );
        }
        if (!event.altKey || event.key !== "Enter") return false;
        if (event.ctrlKey || event.metaKey || event.shiftKey) return false;
        const notePath = options.getNotePath();
        const pluginState = attachmentChipKey.getState(view.state) as
          | ChipPluginState
          | undefined;
        if (!notePath || !pluginState) return false;
        const head = view.state.selection.from;
        const run = pluginState.runs.find(
          (r) => head >= r.from && head <= r.to,
        );
        if (!run) return false;
        const chip = chipViewFor(
          run.leaf,
          cache.get(`${notePath}\n${run.href}`),
        );
        if (chip.state === "missing") return true;
        void options.reveal(notePath, run.href);
        return true;
      },
    },
    view(view) {
      let lastFolder = currentFolder();
      const onFocus = () => inspectRuns(view, true);
      window.addEventListener("focus", onFocus);
      inspectRuns(view, false);
      return {
        update(v) {
          const folder = currentFolder();
          if (folder !== lastFolder) {
            // The note was saved under a new name or opened: redraw the chips.
            lastFolder = folder;
            cache.clear();
            queueMicrotask(() => refresh(v));
            return;
          }
          inspectRuns(v, false);
        },
        destroy() {
          window.removeEventListener("focus", onFocus);
        },
      };
    },
  });
}

/**
 * Home and End with the caret in a truncated (long-named) chip. That name is a
 * box of its own, so the browser stops at its edges; go to the edge of the
 * visual line instead, the way the browser does everywhere else. Returns false
 * (leaving the key to the browser) for any other caret.
 */
export function moveToLineEdgeFromTruncatedChip(
  view: EditorView,
  key: "Home" | "End",
  extend: boolean,
): boolean {
  const pluginState = attachmentChipKey.getState(view.state) as
    | ChipPluginState
    | undefined;
  const { selection, doc } = view.state;
  if (!pluginState || !(selection instanceof TextSelection)) return false;
  const head = selection.head;
  const run = pluginState.runs.find(
    (r) => r.leaf.length > LONG_NAME_CHARS && head >= r.from && head <= r.to,
  );
  if (!run) return false;
  const $head = doc.resolve(head);
  const blockDom = view.nodeDOM($head.before());
  if (!(blockDom instanceof HTMLElement)) return false;
  const caret = view.coordsAtPos(head);
  const box = blockDom.getBoundingClientRect();
  const hit = view.posAtCoords({
    left: key === "Home" ? box.left + 1 : box.right - 1,
    top: (caret.top + caret.bottom) / 2,
  });
  if (!hit) return false;
  const $hit = doc.resolve(hit.pos);
  if ($hit.parent !== $head.parent) return false;
  view.dispatch(
    view.state.tr
      .setSelection(
        TextSelection.create(doc, extend ? selection.anchor : hit.pos, hit.pos),
      )
      .scrollIntoView(),
  );
  return true;
}

/**
 * Insert typed text at a chip's edge without the chip's link mark. Returns
 * true when it handled the input; false leaves it to the editor.
 */
export function insertTextOutsideChip(
  view: EditorView,
  from: number,
  to: number,
  text: string,
): boolean {
  if (from !== to || text === "") return false;
  const pluginState = attachmentChipKey.getState(view.state) as
    | ChipPluginState
    | undefined;
  const run = pluginState?.runs.find((r) => r.from === from || r.to === from);
  if (!run) return false;
  const { state } = view;
  const linkType = run.mark.type;
  const marks = (state.storedMarks ?? state.doc.resolve(from).marks()).filter(
    (m) => m.type !== linkType,
  );
  view.dispatch(
    state.tr
      .replaceWith(from, to, state.schema.text(text, marks))
      .scrollIntoView(),
  );
  return true;
}

/** Milkdown registration. */
export const attachmentChipPlugin = (options: AttachmentChipOptions) =>
  $prose(() => createAttachmentChipPlugin(options));

/**
 * Put attachment links into the document: at the caret (replacing a
 * selection), or at `pos` for a drop. Several files go in as links separated
 * by a space. The document only gets ordinary link text; nothing else.
 * Returns false when the link mark is missing from the schema.
 */
export function insertAttachmentLinks(
  view: EditorView,
  records: readonly AttachmentRecord[],
  pos?: number,
): boolean {
  if (records.length === 0) return false;
  const { schema } = view.state;
  const linkType = schema.marks["link"];
  if (!linkType) return false;

  const nodes: PMNode[] = [];
  records.forEach((record, i) => {
    if (i > 0) nodes.push(schema.text(" "));
    nodes.push(
      schema.text(record.displayName, [linkType.create({ href: record.href })]),
    );
  });
  // A space on each side that touches a word, so the plain-text export reads
  // "Files: Q1 report.pdf" and not "Files:Q1 report.pdf".
  {
    const sel = view.state.selection;
    const $a = view.state.doc.resolve(
      pos === undefined
        ? sel.from
        : Math.max(0, Math.min(pos, view.state.doc.content.size)),
    );
    const $b = pos === undefined ? view.state.doc.resolve(sel.to) : $a;
    if (!$a.parent.type.spec.code) {
      const before =
        $a.parentOffset > 0
          ? $a.parent.textBetween($a.parentOffset - 1, $a.parentOffset)
          : "";
      const after =
        $b.parentOffset < $b.parent.content.size
          ? $b.parent.textBetween($b.parentOffset, $b.parentOffset + 1)
          : "";
      if (before !== "" && /\S/.test(before)) nodes.unshift(schema.text(" "));
      if (after !== "" && /\S/.test(after)) nodes.push(schema.text(" "));
    }
  }
  const fragment = Fragment.from(nodes);

  let tr = view.state.tr;
  let at: number;
  // Links cannot live inside a code block: they go in a new paragraph after it.
  const afterCodeBlock = (afterPos: number) => {
    const paragraph = schema.nodes["paragraph"].create(null, fragment);
    tr = tr.insert(afterPos, paragraph);
    return afterPos + 1;
  };
  if (pos === undefined) {
    const { from, $from } = view.state.selection;
    if ($from.parent.type.spec.code) {
      at = afterCodeBlock($from.after());
    } else {
      at = from;
      tr = tr.replaceSelection(new Slice(fragment, 0, 0));
    }
  } else {
    const clamped = Math.max(0, Math.min(pos, view.state.doc.content.size));
    const $at = view.state.doc.resolve(clamped);
    if ($at.parent.type.spec.code) {
      at = afterCodeBlock($at.after());
    } else {
      at = Selection.near($at, 1).from;
      tr = tr.insert(at, fragment);
    }
  }
  const end = Math.min(at + fragment.size, tr.doc.content.size);
  try {
    tr = tr.setSelection(TextSelection.create(tr.doc, end));
  } catch {
    // keep the default selection
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}
