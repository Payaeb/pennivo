import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  lazy,
  Suspense,
} from "react";
import { MilkdownProvider, useInstance } from "@milkdown/react";
import { editorViewCtx, parserCtx, serializerCtx } from "@milkdown/core";
import { applyStreamingUpdate } from "./components/Editor/streamingUpdate";
import { shouldStream } from "./components/Editor/streamingGate";
import DOMPurify from "dompurify";
import { sanitizeEditorHtmlForExport } from "./utils/exportSanitize";
import { callCommand, replaceAll } from "@milkdown/utils";
import { lift } from "@milkdown/prose/commands";
import type { EditorView } from "@milkdown/prose/view";
import { applyListConversion } from "./components/Editor/listConversion";
import { insertAttachmentLinks } from "./components/Editor/attachmentChipPlugin";
import { AttachmentToast } from "./components/AttachmentToast/AttachmentToast";
import {
  attachmentNoticeForResult,
  summarizeNotices,
  type AttachmentNotice,
} from "./utils/attachmentNotice";
import {
  bulletZoomKey,
  computeZoomPath,
  exitBulletZoom,
  isPosInsideSubtree,
  zoomIntoListItemAtCursor,
  zoomOutOneLevel,
  zoomToPosition,
  type BulletZoomInfo,
} from "./components/Editor/bulletZoomPlugin";
import { revealPosition } from "./components/Editor/collapsibleListPlugin";
import {
  OPEN_IMAGE_VIEWER_EVENT,
  type ImageViewerRequest,
} from "./components/Editor/imageViewerPlugin";
import { ImageViewer } from "./components/ImageViewer";
import { TextSelection } from "@milkdown/prose/state";
import { applyEditorWidth, migrateEditorWidth } from "./utils/editorWidth";
import { findListItemByText } from "./utils/findListItemByText";
import { ZoomBreadcrumb } from "./components/Editor/ZoomBreadcrumb";
import {
  toggleStrongCommand,
  toggleEmphasisCommand,
  wrapInHeadingCommand,
  wrapInBlockquoteCommand,
  createCodeBlockCommand,
  toggleInlineCodeCommand,
  turnIntoTextCommand,
} from "@milkdown/preset-commonmark";
import {
  toggleStrikethroughCommand,
  insertTableCommand,
  setAlignCommand,
  addRowBeforeCommand,
  addRowAfterCommand,
} from "@milkdown/preset-gfm";
import "./styles/tokens.css";
import "./styles/base.css";
import { AppShell } from "./components/AppShell/AppShell";
import { Editor } from "./components/Editor/Editor";
import { Toolbar } from "./components/Toolbar/Toolbar";
import {
  type ToolbarAction,
  type ConfigurableAction,
  DEFAULT_TOOLBAR_CONFIG,
} from "./components/Toolbar/Toolbar.constants";
import { LinkPopover } from "./components/LinkPopover/LinkPopover";
import { FindReplace } from "./components/FindReplace/FindReplace";
import {
  findReplacePluginKey,
  findFirstPmMatch,
  scrollToPmMatch,
} from "./components/FindReplace/FindReplace.plugin";
import { scrollToCmMatch } from "./components/FindReplace/cmFindReplace";
import type { SaveStatus } from "./components/Statusbar/Statusbar";
import { Sidebar } from "./components/Sidebar/Sidebar";
import type { SidebarRailMode } from "./components/Sidebar/Sidebar";
import { GlobalSearchPanel } from "./components/GlobalSearch/GlobalSearchPanel";
import type { GlobalSearchJumpTarget } from "./components/GlobalSearch/GlobalSearchPanel";
import { TasksPanel } from "./components/TasksPanel/TasksPanel";
import {
  RecoveryModal,
  HistoryView,
  TrashView,
  CapExceededBanner,
  CapExceededToast,
  CompareMergeView,
  ExternalChangeToast,
  RecoveryModalWidthMeasurer,
  type RecoveryModalMode,
  type CapWarning,
  type CompareMergeSelection,
} from "./components/RecoveryModal";
import {
  type SidebarSortKey,
  DEFAULT_SORT,
  isSidebarSortKey,
  sortTree,
} from "./utils/sortTree";
import type {
  MenuAction,
  RecentFileEntry,
} from "./components/Titlebar/TitlebarMenu";
import {
  CommandPalette,
  type CommandItem,
} from "./components/CommandPalette/CommandPalette";
import {
  OutlinePanel,
  type HeadingEntry,
} from "./components/OutlinePanel/OutlinePanel";
import { TableToolbar } from "./components/TableToolbar/TableToolbar";
import { TableSizePicker } from "./components/TableSizePicker/TableSizePicker";
import {
  executeTableAction,
  type TableAction,
} from "./components/Editor/tablePlugin";
import {
  parseMermaidGantt,
  ganttDataToMermaid,
  createDefaultGanttData,
  type GanttData,
  parseKanbanMarkdown,
  kanbanDataToMarkdown,
  createDefaultKanbanData,
  type KanbanData,
  suggestFilenameFromContent,
  shouldShowCapBanner,
  defaultWorkspacePrefs,
  trashEntryInWorkspace,
  type Workspace,
  type WorkspacesState,
  type WorkspacePrefs,
  type TrashEntry,
  type SearchOptions,
  type SnapshotAuthor,
  splitStableDeferred,
  type AttachResult,
  rewriteSaveAsLinks,
  pathRefusalMessage,
} from "@pennivo/core";
import { useTheme } from "./hooks/useTheme";
import { ErrorBoundary } from "./components/ErrorBoundary/ErrorBoundary";
import {
  resolveImagePaths,
  relativizeImagePaths,
  localImageUrlsToFileUrls,
  remapImageUrlsForMove,
} from "./utils/imagePaths";
import { pathAfterMove } from "./utils/movedPath";
import { remapEditorImagesForMove } from "./components/Editor/remapImages";
import { extractFilename } from "./utils/paths";
import { formatLocalIsoDate } from "./utils/localDate";
import {
  saveDraft,
  loadDraft,
  clearDraft,
  type DraftData,
} from "./utils/draftStorage";
import { getPlatform } from "./platform";

// Lazy-loaded components â€” deferred until first use to reduce startup bundle
const LazySourceEditor = lazy(() =>
  import("./components/SourceEditor/SourceEditor").then((m) => ({
    default: m.SourceEditor,
  })),
);
const LazyGanttEditorPanel = lazy(() =>
  import("./components/GanttEditor/GanttEditorPanel").then((m) => ({
    default: m.GanttEditorPanel,
  })),
);
const LazyKanbanEditorPanel = lazy(() =>
  import("./components/KanbanEditor/KanbanEditorPanel").then((m) => ({
    default: m.KanbanEditorPanel,
  })),
);
const LazyToolbarCustomizer = lazy(() =>
  import("./components/ToolbarCustomizer/ToolbarCustomizer").then((m) => ({
    default: m.ToolbarCustomizer,
  })),
);
const LazyAboutDialog = lazy(() =>
  import("./components/AboutDialog/AboutDialog").then((m) => ({
    default: m.AboutDialog,
  })),
);
const LazyShortcutsSheet = lazy(() =>
  import("./components/ShortcutsSheet/ShortcutsSheet").then((m) => ({
    default: m.ShortcutsSheet,
  })),
);
const LazySettingsPanel = lazy(() =>
  import("./components/SettingsPanel/SettingsPanel").then((m) => ({
    default: m.SettingsPanel,
  })),
);

const AUTO_SAVE_DELAY = 3000;
// How long after moving the open note a late editor change report may still
// carry the old folder's image URLs (the editor reports changes 200 ms late).
const MOVE_REMAP_WINDOW_MS = 1500;
const DRAFT_SAVE_INTERVAL = 30_000;

const FILE_SIZE_WARN = 500_000; // 500 KB â€” warn, user chooses mode
const FILE_SIZE_SOURCE_DEFAULT = 1_000_000; // 1 MB â€” auto source mode, can switch back with warning
const FILE_SIZE_SOURCE_LOCKED = 1_500_000; // 1.5 MB â€” locked to source mode

function getActiveFormats(view: EditorView): Set<ToolbarAction> {
  const active = new Set<ToolbarAction>();
  const state = view.state;
  const { from, to, empty } = state.selection;
  const { doc } = state;

  if (empty) {
    const marks = state.storedMarks ?? state.selection.$from.marks();
    for (const mark of marks) {
      if (mark.type.name === "strong") active.add("bold");
      if (mark.type.name === "emphasis") active.add("italic");
      if (mark.type.name === "strike_through") active.add("strikethrough");
    }
  } else {
    const schema = state.schema;
    if (
      schema.marks["strong"] &&
      doc.rangeHasMark(from, to, schema.marks["strong"])
    )
      active.add("bold");
    if (
      schema.marks["emphasis"] &&
      doc.rangeHasMark(from, to, schema.marks["emphasis"])
    )
      active.add("italic");
    if (
      schema.marks["strike_through"] &&
      doc.rangeHasMark(from, to, schema.marks["strike_through"])
    )
      active.add("strikethrough");
  }

  const { $from } = state.selection;
  const parent = $from.parent;
  if (parent.type.name === "heading") {
    if (parent.attrs["level"] === 1) active.add("h1");
    if (parent.attrs["level"] === 2) active.add("h2");
  }
  if (parent.type.name === "code_block") active.add("code");

  for (let d = $from.depth; d >= 0; d--) {
    const node = $from.node(d);
    if (node.type.name === "bullet_list") {
      // Check if this is a task list (list items have checked attr)
      const listItem = d + 1 <= $from.depth ? $from.node(d + 1) : null;
      if (listItem && listItem.attrs["checked"] != null) {
        active.add("taskList");
      } else {
        active.add("bulletList");
      }
      break;
    }
    if (node.type.name === "ordered_list") {
      active.add("orderedList");
      break;
    }
    if (node.type.name === "blockquote") {
      active.add("blockquote");
      break;
    }
  }

  return active;
}

const DROPPABLE_EXTENSIONS = new Set(["md", "markdown", "txt"]);

function AppContent() {
  const platform = getPlatform();
  const { toggleTheme, colorScheme, cycleColorScheme, setColorScheme } =
    useTheme();
  const [loading, getInstance] = useInstance();
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [activeFormats, setActiveFormats] = useState<Set<ToolbarAction>>(
    new Set(),
  );
  const [focusMode, setFocusMode] = useState(false);
  // Image viewer (lightbox): request comes from imageViewerPlugin's
  // CustomEvent (double-click or hover badge). The ref lets window-level
  // handlers that must stand down while it is open skip re-subscribing.
  const [imageViewer, setImageViewer] = useState<ImageViewerRequest | null>(
    null,
  );
  const imageViewerOpenRef = useRef(false);
  imageViewerOpenRef.current = imageViewer != null;
  // --- Bullet zoom (Phase 18a) ---
  // Session-only, per-editor-instance view state mirrored from
  // bulletZoomKey's plugin state (read in handleViewUpdate on every view
  // update, including the one that fires synchronously from our own
  // dispatch when zooming). Never persisted; reset on file switch.
  const [bulletZoomInfo, setBulletZoomInfo] = useState<BulletZoomInfo | null>(
    null,
  );
  const bulletZoomActiveRef = useRef(false);
  const bulletZoomScrollRef = useRef<number | null>(null);
  const [findReplaceOpen, setFindReplaceOpen] = useState(false);
  const [sourceMode, setSourceModeRaw] = useState(false);
  const [sourceEverActivated, setSourceEverActivated] = useState(false); // defer CodeMirror mount until first use
  const setSourceMode = useCallback(
    (v: boolean | ((prev: boolean) => boolean)) => {
      setSourceModeRaw((prev) => {
        const next = typeof v === "function" ? v(prev) : v;
        if (next) setSourceEverActivated(true);
        return next;
      });
    },
    [],
  );
  const [sourceContent, setSourceContent] = useState("");
  const sourceModeRef = useRef(false);
  const cmViewRef = useRef<import("@codemirror/view").EditorView | null>(null);
  // Monotonic token for result jumps (search AND tasks share this). Each
  // handleOpenJumpTarget call bumps it; the runPendingJump rAF loop captures
  // the value for its invocation and bails the moment a newer click
  // supersedes it, so overlapping clicks can't leave an older loop yanking
  // scroll/selection to a stale target. Mirrors the requestIdRef
  // last-write-wins pattern in GlobalSearchPanel.
  const jumpTokenRef = useRef(0);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [typewriterMode, setTypewriterMode] = useState(false);
  const typewriterModeRef = useRef(false);
  const [outlineVisible, setOutlineVisible] = useState(false);
  const [outlineMarkdown, setOutlineMarkdown] = useState("");

  // --- File state ---
  const [filePath, setFilePathState] = useState<string | null>(null);
  const [isDirty, setIsDirtyState] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");

  // Refs for stable access in callbacks (avoids stale closures)
  const filePathRef = useRef<string | null>(null);
  const isDirtyRef = useRef(false);
  const markdownRef = useRef("");
  const savedMarkdownRef = useRef("");
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const draftTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(
    undefined,
  );
  const fileSizeRef = useRef(0);
  const [draftRecovery, setDraftRecovery] = useState<DraftData | null>(null);

  // --- Phase 12d streaming render ---
  // The markdown the WYSIWYG editor was last incrementally rendered from. This
  // is the `prev` baseline the next incremental apply diffs against, and it must
  // always equal what is currently in the editor. In the streaming path only the
  // `stable` prefix is rendered (the incomplete trailing fragment is held back),
  // so this can lag `savedMarkdownRef` by one deferred tail mid-stream. It is
  // kept SEPARATE from savedMarkdownRef on purpose so the unsaved-changes
  // detection (which compares the live editor markdown against savedMarkdownRef)
  // is never corrupted. See the clean reload branch for the full rationale.
  const streamingBaselineRef = useRef("");
  // Per-document user override for the streaming animation, keyed by absolute
  // path. `undefined` (absent) means "use the agent-attribution default";
  // true/false force it on/off for that doc. Resets implicitly on file switch
  // because each path has its own entry, and the visible toggle state is reset
  // via streamingOverrideForDoc below.
  const streamingOverrideRef = useRef<Map<string, boolean>>(new Map());
  // Mirror of the override for the CURRENTLY open doc, so the Statusbar toggle
  // re-renders when the user flips it or switches files. `undefined` = no
  // override set for this doc yet.
  const [streamingOverrideForDoc, setStreamingOverrideForDoc] = useState<
    boolean | undefined
  >(undefined);

  // --- Auto-update banner state (set when main fires update:available) ---
  const [updateAvailable, setUpdateAvailable] = useState<string | null>(null);

  // --- Recovery modal state (Phase 13a â€” first UI slice) ---
  // `recoveryModalOpen` toggles visibility; `recoveryModalMode` swaps between
  // History / Trash / Compare-merge bodies inside the same shell. Trash body
  // and Compare-merge body land in subsequent slices; this slice only wires
  // the History body for real.
  const [recoveryModalOpen, setRecoveryModalOpen] = useState(false);
  const [recoveryModalMode, setRecoveryModalMode] =
    useState<RecoveryModalMode>("history");
  // Compare & merge selection â€” the two snapshot IDs picked in History.
  // Cleared when the modal closes; preserved when the user temporarily
  // backs out to History (so re-clicking Compare & merge re-uses the pair).
  const [compareMergeSelection, setCompareMergeSelection] =
    useState<CompareMergeSelection | null>(null);
  // Persisted layout settings for the History modal panes. Defaults match
  // `defaultRecoverySettings()` from @pennivo/core.
  const [recoveryHistoryLayout, setRecoveryHistoryLayout] = useState<{
    timelineWidth: number;
    timelineCollapsed: boolean;
    previewCollapsed: boolean;
  }>({
    timelineWidth: 340,
    timelineCollapsed: false,
    previewCollapsed: false,
  });
  // Live modal width (re-measured via ResizeObserver) so HistoryView can
  // auto-collapse the timeline below 800px without persisting the change.
  const [recoveryModalWidth, setRecoveryModalWidth] = useState(0);
  // Compare-merge body publishes its discard-confirm guard here so the
  // shell's Ã— / overlay-click can route through it. Null when not in
  // compare-merge mode (or no progress yet); a callable when an interactive
  // close attempt should trigger the discard-confirm.
  const compareMergeCloseGuardRef = useRef<(() => void) | null>(null);

  // --- Cap-exceeded notification state (Phase 13a Â§2.6) ---
  // `capWarning` mirrors the most-recent `recovery:cap-exceeded` event payload
  // (or `null` when none has fired this session / cap is honored). The toast
  // is one-time-per-session; the banner inside the recovery modal persists
  // across opens until the user dismisses it for the current overage.
  const [capWarning, setCapWarning] = useState<CapWarning | null>(null);
  const [capToastVisible, setCapToastVisible] = useState(false);
  const capToastShownRef = useRef(false);
  const [capBannerDismissedAt, setCapBannerDismissedAt] = useState<
    number | null
  >(null);
  const [lastCapWarningOverageBytes, setLastCapWarningOverageBytes] = useState<
    number | null
  >(null);

  // --- Trash count state (drives sidebar Trash entry visibility) ---
  const [trashCount, setTrashCount] = useState(0);

  // --- External-change toast state (Phase 13a Â§2.7) ---
  // Renders bottom-right when `recovery:external-change-detected` fires. We
  // dedupe per-file with a 1s window so a single open doesn't spawn two
  // toasts (e.g. file:open + file:open-path firing back-to-back).
  const [externalChangeToast, setExternalChangeToast] = useState<{
    absolutePath: string;
    // `"external"` = informational (non-open file, or already in sync).
    // `"conflict"` = the OPEN file changed while it had unsaved edits.
    variant: "external" | "conflict";
    // Snapshot of the new on-disk content â€” used as the merge "right" side.
    snapshotId?: string;
  } | null>(null);
  // Last external-change snapshotId handled per file path. Dedupes duplicate
  // emits (e.g. the file:open + file:open-path race) by identity rather than a
  // time window â€” distinct real changes carry distinct snapshotIds, so a second
  // genuine change is never dropped (which a time window would do).
  const externalChangeLastSnapshotRef = useRef<Record<string, string>>({});
  // Forward-ref to the external-change handler. The subscription effect (which
  // runs before loadContent is declared) calls through this ref; it's populated
  // by an effect later, once loadContent + the reload funnel exist.
  const handleExternalChangeRef = useRef<
    ((payload: { absolutePath: string; snapshotId: string }) => void) | null
  >(null);
  // Timer that reverts the transient "Updated from disk" status back to "saved".
  const externalReloadStatusTimerRef = useRef<
    ReturnType<typeof setTimeout> | undefined
  >(undefined);

  // --- Archive-status state (Phase 13a Â§2.7) ---
  // The titlebar chip renders only when this is non-null and indicates a
  // problem (`unavailable` or queued > 0). `'ok'` clears the chip.
  const [archiveStatus, setArchiveStatus] = useState<{
    status: "ok" | "unavailable" | "queued";
    count: number;
  } | null>(null);

  // --- Settings panel deep-link state ---
  const [settingsScrollSection, setSettingsScrollSection] = useState<
    "recovery" | null
  >(null);
  const [highlightRecoveryRetention, setHighlightRecoveryRetention] =
    useState(false);

  // --- Sidebar state ---
  const [sidebarVisible, setSidebarVisible] = useState(false);
  const [sidebarFolder, setSidebarFolder] = useState<string | null>(null);
  const [sidebarTree, setSidebarTree] = useState<FileTreeEntry[]>([]);
  // Most-recently-requested folder for refreshSidebarTree. Used as a last-write-
  // wins token so an out-of-order async readDirectory result never clobbers a
  // newer tree (matters when a startup folder load races an early user switch).
  const sidebarTreeRequestRef = useRef<string | null>(null);
  const [sidebarSort, setSidebarSort] = useState<SidebarSortKey>(DEFAULT_SORT);
  // Global display pref: show folders that have no markdown descendants (so
  // newly created / empty folders are visible). Default true; seeded from
  // settings on mount, persisted on toggle. Read via a ref inside
  // refreshSidebarTree so the (stable) callback always sees the current value.
  const [showEmptyFolders, setShowEmptyFolders] = useState(true);
  const showEmptyFoldersRef = useRef(true);
  // Map of normalized file path â†’ millisecond timestamp of last open in Pennivo.
  // Powers the "Recently opened" sort. Persisted per active workspace (Phase 3).
  const [fileOpenTimestamps, setFileOpenTimestamps] = useState<
    Record<string, number>
  >({});
  // Persisted sidebar width (CSS px) for the active workspace, or null when the
  // user has never resized it (Sidebar falls back to its built-in default).
  // Phase 3 lifts this out of the Sidebar component so it can round-trip
  // through workspace prefs.
  const [sidebarWidth, setSidebarWidth] = useState<number | null>(null);

  // --- Sidebar rail mode (Phase 3 search; Phase 18c cross-file tasks) ---
  // Which content fills the sidebar rail body: the file tree, the
  // GlobalSearchPanel, or the TasksPanel. Generalizes what was a single
  // `searchActive` boolean so a third mode doesn't need its own flag.
  const [railMode, setRailMode] = useState<SidebarRailMode>("tree");
  // Bumped to trigger a TasksPanel reload from outside the panel itself (see
  // the save-completion effect below). TasksPanel reloads on mount already;
  // this covers "refresh after the app's own save completes while open".
  const [tasksReloadSignal, setTasksReloadSignal] = useState(0);
  // Tasks-panel scope lives here so it survives the rail closing (session only).
  const [tasksScope, setTasksScope] = useState<"all" | "file">("all");
  // Refresh Tasks automatically after a save completes while the panel is
  // open. Watching the `saveStatus` state transition is the cheapest
  // reliable signal â€” it fires exactly once per save regardless of which of
  // the many save code paths produced it, with no per-call-site wiring.
  const prevSaveStatusForTasksRef = useRef(saveStatus);
  useEffect(() => {
    if (
      saveStatus === "saved" &&
      prevSaveStatusForTasksRef.current !== "saved" &&
      railMode === "tasks"
    ) {
      setTasksReloadSignal((v) => v + 1);
    }
    prevSaveStatusForTasksRef.current = saveStatus;
  }, [saveStatus, railMode]);

  // --- Active workspace (Phase 3 per-workspace prefs) ---
  // The id of the workspace whose prefs (sort key, sidebar width,
  // fileOpenTimestamps, lastOpenFile) the above state mirrors. Null on a
  // no-workspace install â€” in that case we keep reading/writing the legacy
  // global settings keys so behavior is identical to before workspaces existed.
  //
  // Held in a ref (not React state) because nothing in Phase 3 renders off the
  // active id; the prefs writers and the save/load helpers just read it. Phase
  // 4's switcher can promote this to state when it needs a reactive highlight.
  const activeWorkspaceIdRef = useRef<string | null>(null);
  // Phase 4: the switcher renders off React state. We mirror the active id and
  // the workspace list here so the header reflects switches/adds/removes. The
  // ref above stays the source of truth for the prefs writers (synchronous,
  // not subject to render timing); these two follow it.
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(
    null,
  );
  const [workspaceList, setWorkspaceList] = useState<Workspace[]>([]);
  // True once a user-initiated workspace mutation (switch / add / remove) has
  // run. The mount-time settings load reads this to avoid reseeding the active
  // id or the workspace list from the stale startup snapshot after the user has
  // already acted in the sub-300ms launch window (a launch-only race).
  const userTouchedWorkspacesRef = useRef(false);
  // Mirror refs for the prefs values, so saveActiveWorkspacePrefs can gather a
  // current snapshot without depending on (and being recreated by) each value.
  const sidebarSortRef = useRef<SidebarSortKey>(DEFAULT_SORT);
  const sidebarWidthRef = useRef<number | null>(null);
  const fileOpenTimestampsRef = useRef<Record<string, number>>({});

  // Merge a partial prefs patch into the active workspace via the platform.
  // No-op when there is no active workspace (no-workspace install) so the
  // legacy-settings fallback in the writers stays the single source of truth.
  const writeActiveWorkspacePrefs = useCallback(
    (patch: Partial<WorkspacePrefs>) => {
      const id = activeWorkspaceIdRef.current;
      if (!id) return;
      void platform.workspaces.setPrefs(id, patch);
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Read-modify-write a shallow patch into the global settings object. Fetches
  // the current settings, spreads the patch over them, and writes back. The
  // main process strips the `workspaces` slice on settings:set (it is owned by
  // the workspaces:* handlers), so shipping the full object here is safe.
  // Use this only for the mechanical "merge these keys" case; blocks that read
  // a value off the fetched settings (e.g. the nested `recovery` object) keep
  // their own getSettings() so the read stays explicit.
  const patchSettings = useCallback(
    async (partial: Record<string, unknown>) => {
      const current = await platform.getSettings();
      await platform.setSettings({ ...current, ...partial });
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Keep the mirror refs in sync with the prefs state so the save helper can
  // read a current snapshot without re-subscribing to each value.
  useEffect(() => {
    sidebarSortRef.current = sidebarSort;
  }, [sidebarSort]);
  useEffect(() => {
    sidebarWidthRef.current = sidebarWidth;
  }, [sidebarWidth]);
  useEffect(() => {
    fileOpenTimestampsRef.current = fileOpenTimestamps;
  }, [fileOpenTimestamps]);
  useEffect(() => {
    showEmptyFoldersRef.current = showEmptyFolders;
  }, [showEmptyFolders]);

  const normalizeFilePath = useCallback(
    (p: string) => p.replace(/\\/g, "/").toLowerCase(),
    [],
  );

  const hydrateOpenTimestamps = useCallback(
    (entries: FileTreeEntry[]): FileTreeEntry[] =>
      entries.map((e) => {
        const next: FileTreeEntry = { ...e };
        if (e.type === "file") {
          const ts = fileOpenTimestamps[normalizeFilePath(e.path)];
          if (ts !== undefined) next.lastOpenedMs = ts;
        }
        if (e.children) next.children = hydrateOpenTimestamps(e.children);
        return next;
      }),
    [fileOpenTimestamps, normalizeFilePath],
  );

  const sortedSidebarTree = useMemo(
    () => sortTree(hydrateOpenTimestamps(sidebarTree), sidebarSort),
    [sidebarTree, sidebarSort, hydrateOpenTimestamps],
  );

  const handleSidebarSortChange = useCallback(
    (key: SidebarSortKey) => {
      setSidebarSort(key);
      // Phase 3: persist into the active workspace's prefs. Fall back to the
      // legacy global settings key only when there is no active workspace, so a
      // no-workspace install behaves exactly like before.
      if (activeWorkspaceIdRef.current) {
        writeActiveWorkspacePrefs({ sortKey: key });
      } else {
        void patchSettings({ sidebarSort: key });
      }
    },
    [writeActiveWorkspacePrefs, patchSettings],
  );

  // Persist a drag-resized sidebar width. Phase 3: per workspace. The Sidebar
  // only calls this on drag-release, so this is already one write per resize
  // (no extra debounce needed). No legacy global key existed for width.
  const handleSidebarWidthChange = useCallback(
    (width: number) => {
      setSidebarWidth(width);
      writeActiveWorkspacePrefs({ sidebarWidth: width });
    },
    [writeActiveWorkspacePrefs],
  );

  // Sidebar context-menu handlers â€” wired directly to platform.
  // Toast feedback is surfaced via the existing showToast helper (defined later
  // in this component) â€” accessed via ref to avoid a forward dependency.
  const handleSidebarShowInExplorer = useCallback((absPath: string) => {
    platform.showItemInFolder(absPath).catch((err) => {
      console.error("[showItemInFolder] failed:", err);
    });
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recordFileOpen = useCallback(
    (filePath: string) => {
      const key = normalizeFilePath(filePath);
      const now = Date.now();
      setFileOpenTimestamps((prev) => {
        const next = { ...prev, [key]: now };
        // Phase 3: persist the open-timestamps map AND the lastOpenFile into the
        // active workspace's prefs in one patch. Fall back to the legacy global
        // settings key only when there is no active workspace.
        if (activeWorkspaceIdRef.current) {
          writeActiveWorkspacePrefs({
            fileOpenTimestamps: next,
            lastOpenFile: filePath,
          });
        } else {
          void patchSettings({ fileOpenTimestamps: next });
        }
        return next;
      });
    },
    [normalizeFilePath, writeActiveWorkspacePrefs, patchSettings],
  );

  // --- Toolbar config ---
  const [toolbarConfig, setToolbarConfig] = useState<ConfigurableAction[]>(
    DEFAULT_TOOLBAR_CONFIG,
  );
  const [toolbarCustomizerOpen, setToolbarCustomizerOpen] = useState(false);

  // --- Dialog state ---
  const [aboutOpen, setAboutOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // --- Settings-backed UI state ---
  const [showWordCount, setShowWordCount] = useState(true);
  const [recordCompletionDates, setRecordCompletionDates] = useState(false);

  // Track whether the sidebar visibility has been hydrated from storage â€”
  // gates the persistence effect to skip the initial render.
  const sidebarVisibilityHydratedRef = useRef(false);

  // Apply a `WorkspacePrefs` object to the relevant React state (sort key,
  // sidebar width, fileOpenTimestamps). Used both on startup and by
  // loadWorkspacePrefs when Phase 4's switcher activates a workspace.
  const applyWorkspacePrefsToState = useCallback((prefs: WorkspacePrefs) => {
    if (isSidebarSortKey(prefs.sortKey)) {
      setSidebarSort(prefs.sortKey);
    } else {
      setSidebarSort(DEFAULT_SORT);
    }
    setSidebarWidth(
      typeof prefs.sidebarWidth === "number" ? prefs.sidebarWidth : null,
    );
    const cleaned: Record<string, number> = {};
    if (
      prefs.fileOpenTimestamps &&
      typeof prefs.fileOpenTimestamps === "object"
    ) {
      for (const [k, v] of Object.entries(prefs.fileOpenTimestamps)) {
        if (typeof v === "number" && Number.isFinite(v)) cleaned[k] = v;
      }
    }
    setFileOpenTimestamps(cleaned);
  }, []);

  // Load persisted settings on mount. Phase 3: sort key, sidebar width, and
  // fileOpenTimestamps now come from the ACTIVE workspace's prefs. The legacy
  // global keys (`sidebarSort`, `fileOpenTimestamps`) are read ONLY as a
  // fallback when there is no active workspace, so a no-workspace install
  // behaves exactly like before workspaces existed.
  useEffect(() => {
    Promise.all([platform.getSettings(), platform.getWorkspaces()]).then(
      ([saved, rawWorkspaces]) => {
        if (saved && typeof saved.showWordCount === "boolean") {
          setShowWordCount(saved.showWordCount);
        }
        if (saved && typeof saved.recordCompletionDates === "boolean") {
          setRecordCompletionDates(saved.recordCompletionDates);
        }
        if (saved && typeof saved.sidebarVisible === "boolean") {
          setSidebarVisible(saved.sidebarVisible);
        }
        // Global "Show empty folders" pref (default true). A user with no
        // stored value gets true, so empty folders show out of the box.
        if (saved && typeof saved.showEmptyFolders === "boolean") {
          setShowEmptyFolders(saved.showEmptyFolders);
          showEmptyFoldersRef.current = saved.showEmptyFolders;
        }

        const workspaces = rawWorkspaces as WorkspacesState | null | undefined;
        const activeId = workspaces?.activeWorkspaceId ?? null;
        const activePrefs =
          activeId && workspaces ? workspaces.prefs[activeId] : undefined;

        // Startup race guard: if the user already switched / added / removed a
        // workspace during this load's sub-300ms window, the switcher handlers
        // have written the authoritative active id and list to React state (and
        // to activeWorkspaceIdRef synchronously). Reseeding from this stale
        // startup snapshot would revert their choice (e.g. flip the active id
        // back, or re-add a just-removed workspace), so bail out entirely and
        // leave the live user-driven state untouched.
        if (userTouchedWorkspacesRef.current) {
          return;
        }

        // Phase 4: seed the switcher's React state from the persisted list.
        setWorkspaceList(workspaces?.workspaces ?? []);
        setActiveWorkspaceId(activeId);

        if (activeId && activePrefs) {
          // Active workspace: drive sort / width / timestamps from its prefs.
          activeWorkspaceIdRef.current = activeId;
          applyWorkspacePrefsToState(activePrefs);
          return;
        }
        if (activeId) {
          // Active id present but prefs missing (shouldn't happen post-migration);
          // seed from defaults rather than the legacy global keys.
          activeWorkspaceIdRef.current = activeId;
          applyWorkspacePrefsToState(defaultWorkspacePrefs());
          return;
        }

        // No active workspace: legacy global-settings fallback (unchanged).
        if (saved && isSidebarSortKey(saved.sidebarSort)) {
          setSidebarSort(saved.sidebarSort);
        }
        if (
          saved &&
          saved.fileOpenTimestamps &&
          typeof saved.fileOpenTimestamps === "object"
        ) {
          const raw = saved.fileOpenTimestamps as Record<string, unknown>;
          const cleaned: Record<string, number> = {};
          for (const [k, v] of Object.entries(raw)) {
            if (typeof v === "number" && Number.isFinite(v)) cleaned[k] = v;
          }
          setFileOpenTimestamps(cleaned);
        }
      },
    );
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyWorkspacePrefsToState]);

  // Persist sidebar visibility on every toggle. Skip the very first render
  // so we don't overwrite settings before they've had a chance to hydrate.
  useEffect(() => {
    if (!sidebarVisibilityHydratedRef.current) {
      sidebarVisibilityHydratedRef.current = true;
      return;
    }
    void patchSettings({ sidebarVisible });
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarVisible]);

  const handleSettingsChange = useCallback(
    (settings: Record<string, unknown>) => {
      if (typeof settings.showWordCount === "boolean") {
        setShowWordCount(settings.showWordCount);
      }
      if (typeof settings.recordCompletionDates === "boolean") {
        setRecordCompletionDates(settings.recordCompletionDates);
      }
      if ("editorWidth" in settings) {
        applyEditorWidth(migrateEditorWidth(settings.editorWidth));
      }
    },
    [],
  );

  // --- Recovery layout settings (Phase 13a, first UI slice) ---
  // One-shot load on mount. Defaults are already in state; we just merge
  // anything the user has previously persisted.
  const recoveryLayoutHydratedRef = useRef(false);
  useEffect(() => {
    platform.getSettings().then((saved) => {
      const recovery = (saved?.recovery ?? {}) as Record<string, unknown>;
      setRecoveryHistoryLayout((prev) => ({
        timelineWidth:
          typeof recovery.historyTimelineWidth === "number" &&
          recovery.historyTimelineWidth >= 200
            ? (recovery.historyTimelineWidth as number)
            : prev.timelineWidth,
        timelineCollapsed:
          typeof recovery.historyTimelineCollapsed === "boolean"
            ? (recovery.historyTimelineCollapsed as boolean)
            : prev.timelineCollapsed,
        previewCollapsed:
          typeof recovery.historyPreviewCollapsed === "boolean"
            ? (recovery.historyPreviewCollapsed as boolean)
            : prev.previewCollapsed,
      }));
      recoveryLayoutHydratedRef.current = true;
    });
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist recovery layout on change (skip the initial hydration tick).
  useEffect(() => {
    if (!recoveryLayoutHydratedRef.current) return;
    platform.getSettings().then((saved) => {
      const prevRecovery = (saved?.recovery ?? {}) as Record<string, unknown>;
      platform.setSettings({
        ...saved,
        recovery: {
          ...prevRecovery,
          historyTimelineWidth: recoveryHistoryLayout.timelineWidth,
          historyTimelineCollapsed: recoveryHistoryLayout.timelineCollapsed,
          historyPreviewCollapsed: recoveryHistoryLayout.previewCollapsed,
        },
      });
    });
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoveryHistoryLayout]);

  // Hydrate cap-banner dismissal state from persisted settings.
  // platform is a stable singleton â€” same convention as every other settings
  // load in this file. Suppress the dep-array nag on the array line itself.
  useEffect(() => {
    platform.getSettings().then((saved) => {
      const recovery = (saved?.recovery ?? {}) as Record<string, unknown>;
      if (typeof recovery.capBannerDismissedAt === "number") {
        setCapBannerDismissedAt(recovery.capBannerDismissedAt as number);
      }
      if (typeof recovery.lastCapWarningOverageBytes === "number") {
        setLastCapWarningOverageBytes(
          recovery.lastCapWarningOverageBytes as number,
        );
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to cap-exceeded events. The toast fires once per session;
  // the in-modal banner re-appears whenever the overage grows past the
  // previously-dismissed value.
  useEffect(() => {
    // Pre-populate the warning if the engine has one cached from before the
    // renderer mounted (e.g. a save fired during hot reload).
    platform.snapshot.getCapStatus().then((status) => {
      if (status && typeof status === "object") {
        setCapWarning(status as CapWarning);
      }
    });
    const unsub = platform.snapshot.onCapExceeded((w) => {
      const warning = w as CapWarning;
      setCapWarning(warning);
      if (!capToastShownRef.current) {
        capToastShownRef.current = true;
        setCapToastVisible(true);
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to external-change-detected events. Dedupe per-file by snapshotId
  // so duplicate emits (the file:open + file:open-path race) collapse while two
  // genuinely distinct changes both get handled. The actual handling lives
  // behind `handleExternalChangeRef` (populated after loadContent is declared)
  // so this subscription stays stable while the handler closes over the latest
  // reload helpers.
  useEffect(() => {
    const unsub = platform.snapshot.onExternalChangeDetected((payload) => {
      if (
        externalChangeLastSnapshotRef.current[payload.absolutePath] ===
        payload.snapshotId
      ) {
        return;
      }
      externalChangeLastSnapshotRef.current[payload.absolutePath] =
        payload.snapshotId;
      handleExternalChangeRef.current?.(payload);
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to archive-status events. The titlebar chip renders based on
  // this state. We seed `null` and only show the chip when the engine has
  // told us something is wrong.
  useEffect(() => {
    const unsub = platform.snapshot.onArchiveStatus((status) => {
      if (status && typeof status === "object") {
        const s = status as { status?: string; count?: number };
        if (s.status === "ok") {
          setArchiveStatus({ status: "ok", count: 0 });
        } else if (s.status === "unavailable") {
          setArchiveStatus({
            status: "unavailable",
            count: typeof s.count === "number" ? s.count : 0,
          });
        } else if (s.status === "queued") {
          setArchiveStatus({
            status: "queued",
            count: typeof s.count === "number" ? s.count : 0,
          });
        }
      }
    });
    // Pull current state right after subscribing â€” the engine emits a
    // boot-time status before the renderer is wired up, so we'd otherwise
    // miss it until the next save. The probe re-emits the current state.
    platform.snapshot.probeArchiveStatus().catch(() => {});
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to trash-count changes (drives sidebar Trash entry visibility).
  //
  // Phase 5: the badge mirrors the TrashView default (per-workspace) filter, so
  // the count matches what the user sees when they open trash. The on-disk
  // store stays global; we only filter the render-side count. When there is no
  // active workspace we keep the legacy behavior (global count).
  //
  // The count-changed IPC carries only a number, so we re-list on every change
  // and recompute the filtered count. We also recompute when the active
  // workspace or the workspace list changes (switching roots reframes the
  // badge without any trash mutation).
  useEffect(() => {
    let cancelled = false;
    const recompute = async () => {
      try {
        const rows = (await platform.trash.list()) as TrashEntry[];
        if (cancelled) return;
        const activeId = activeWorkspaceIdRef.current;
        if (!activeId) {
          setTrashCount(rows.length);
          return;
        }
        const inWorkspace = rows.filter((r) =>
          trashEntryInWorkspace(workspaceList, activeId, r.absolutePath),
        );
        setTrashCount(inWorkspace.length);
      } catch {
        /* leave the previous count in place on a transient list failure */
      }
    };
    void recompute();
    const unsub = platform.trash.onCountChanged?.(() => {
      void recompute();
    });
    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
    // platform is the project-wide stable singleton; activeWorkspaceIdRef is a
    // ref so it is read fresh inside recompute. Re-run when the active id or the
    // workspace list changes so a switch reframes the badge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceId, workspaceList]);

  // Persist cap-banner dismissal â€” caller passes the overage at dismissal
  // time so future warnings can decide whether to re-surface (overage grew â†’
  // banner returns; same overage â†’ stays hidden).
  const persistCapBannerDismissal = useCallback(
    async (overageBytes: number) => {
      const dismissedAt = Date.now();
      setCapBannerDismissedAt(dismissedAt);
      setLastCapWarningOverageBytes(overageBytes);
      const saved = await platform.getSettings();
      const prevRecovery = (saved?.recovery ?? {}) as Record<string, unknown>;
      await platform.setSettings({
        ...saved,
        recovery: {
          ...prevRecovery,
          capBannerDismissedAt: dismissedAt,
          lastCapWarningOverageBytes: overageBytes,
        },
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // --- Recent files ---
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);

  const loadRecentFiles = useCallback(async () => {
    const files = await platform.getRecentFiles();
    if (!files) return;
    setRecentFiles(
      files.map((fp: string) => {
        const parts = fp.replace(/\\/g, "/").split("/");
        const filename = parts.pop() || fp;
        const dir =
          parts.length > 2
            ? ".../" + parts.slice(-2).join("/")
            : parts.join("/");
        return { filePath: fp, filename, truncatedPath: dir };
      }),
    );
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load recent files on mount
  useEffect(() => {
    loadRecentFiles();
  }, [loadRecentFiles]);

  // --- Sidebar helpers ---
  const refreshSidebarTree = useCallback(async (folder: string | null) => {
    // Last-write-wins guard. Concurrent refreshes for different folders (e.g. a
    // late startup folder load racing an early user workspace switch) must not
    // land out of order and show a stale tree. Record the folder this call is
    // for and drop the result if a newer refresh has since superseded it.
    sidebarTreeRequestRef.current = folder;
    if (!folder) {
      if (sidebarTreeRequestRef.current === folder) setSidebarTree([]);
      return;
    }
    const tree = await platform.readDirectory(
      folder,
      showEmptyFoldersRef.current,
    );
    if (sidebarTreeRequestRef.current !== folder) return;
    if (tree) setSidebarTree(tree);
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle the global "Show empty folders" display pref. Updates React state +
  // the ref (so the immediate tree refresh sees the new value), persists to the
  // global settings, then rebuilds the tree so the change is visible at once.
  const handleToggleShowEmptyFolders = useCallback(
    (next: boolean) => {
      setShowEmptyFolders(next);
      showEmptyFoldersRef.current = next;
      void patchSettings({ showEmptyFolders: next });
      refreshSidebarTree(sidebarFolder);
    },
    [refreshSidebarTree, sidebarFolder, patchSettings],
  );

  // Pick a folder and adopt it as a workspace. Phase 4 folds the legacy
  // "Set Folder" path into the workspace model: choosing a folder here adds it
  // as a workspace (or re-activates an existing one with the same root) and
  // makes it active. This is the empty-state "Open Folder" entry point AND the
  // header folder button; the switcher's "+ Add workspace..." reuses the same
  // add+activate logic via handleAddWorkspace below.
  const handleChooseFolder = useCallback(async () => {
    const folder = await platform.chooseSidebarFolder();
    if (!folder) return;

    // User committed to adding a workspace: protect the resulting state from a
    // late mount-time reseed (defensive; the folder dialog already serializes
    // after the launch-race window).
    userTouchedWorkspacesRef.current = true;

    const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const rawState = await platform.workspaces.add(folder);
    const state = rawState as WorkspacesState | null | undefined;
    if (state?.workspaces) setWorkspaceList(state.workspaces);

    const target = state?.workspaces.find(
      (w) => norm(w.rootPath) === norm(folder),
    );

    setSidebarVisible(true);

    if (target) {
      // Activate via the platform so prefs persist + the active id is recorded.
      const activeRaw = await platform.workspaces.setActive(target.id);
      const activeState = activeRaw as WorkspacesState | null | undefined;
      activeWorkspaceIdRef.current = target.id;
      setActiveWorkspaceId(target.id);
      if (activeState?.workspaces) setWorkspaceList(activeState.workspaces);
      applyWorkspacePrefsToState(
        activeState?.prefs[target.id] ?? defaultWorkspacePrefs(),
      );
    }

    setSidebarFolder(folder);
    await refreshSidebarTree(folder);
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSidebarTree, applyWorkspacePrefsToState]);

  // Forward-ref to the post-rename reload routine. Populated by an effect
  // later in the component (after loadContent + showToast are declared) â€”
  // lets handleSidebarRenameFile remain in this cluster of sidebar handlers
  // without TDZ errors against the later-declared deps.
  const reloadOpenFileRef = useRef<((newPath: string) => Promise<void>) | null>(
    null,
  );
  // Shows content in the open editor without marking it changed. Filled in
  // once `loadContent` exists; used by Save As after it rewrote attachment links.
  const showSavedContentRef = useRef<((content: string) => void) | null>(null);
  // The last move of the open note (see handleSidebarMoveFile).
  const lastMoveRemapRef = useRef<{
    oldPath: string;
    newPath: string;
    at: number;
  } | null>(null);

  // The open note sits inside a folder that was moved or renamed. Follow it
  // to its new place without reloading, so unsaved typing is kept, images
  // still show, and the next save goes to where the note now is.
  const followOpenNote = useCallback(
    (oldPath: string, newPath: string) => {
      setFilePath(newPath);
      lastMoveRemapRef.current = { oldPath, newPath, at: Date.now() };
      // The note's images folders moved with it. Keep the editor (and any
      // unsaved typing) as it is and point its image URLs at the new
      // folder, so images show and the next save writes ./<name>-md-images/
      // links. The saved copy is remapped too, so the move alone neither
      // marks the note changed nor clears a change.
      markdownRef.current = remapImageUrlsForMove(
        markdownRef.current,
        oldPath,
        newPath,
      );
      savedMarkdownRef.current = remapImageUrlsForMove(
        savedMarkdownRef.current,
        oldPath,
        newPath,
      );
      if (!sourceModeRef.current) {
        try {
          getInstance()?.action((ctx) => {
            remapEditorImagesForMove(ctx.get(editorViewCtx), oldPath, newPath);
          });
        } catch (err) {
          console.error("[move] image remap failed:", err);
        }
      }
    },
    // setFilePath is an in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getInstance],
  );

  const handleSidebarRenameFile = useCallback(
    async (oldPath: string, newName: string): Promise<string | null> => {
      const wasOpen =
        !!filePath &&
        filePath.replace(/\\/g, "/").toLowerCase() ===
          oldPath.replace(/\\/g, "/").toLowerCase();
      const newPath = await platform.renameFile(oldPath, newName);
      if (newPath) {
        if (wasOpen) {
          setFilePath(newPath);
          // Main process may have normalized the on-disk content (consolidating
          // multiple *-md-images folders into the new convention name and
          // rewriting references). Re-read so the editor sees the canonical
          // version. Any unsaved changes at the moment of rename are lost â€”
          // this is the trade-off for keeping the file's asset state coherent.
          try {
            await reloadOpenFileRef.current?.(newPath);
          } catch (err) {
            console.error("[rename] reload after rename failed:", err);
          }
        } else if (filePath) {
          // A renamed folder that holds the open note.
          const moved = pathAfterMove(filePath, oldPath, newPath);
          if (moved) followOpenNote(filePath, moved);
        }
        refreshSidebarTree(sidebarFolder);
      }
      return newPath;
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filePath, sidebarFolder, refreshSidebarTree, followOpenNote],
  );

  const handleSidebarDeleteFile = useCallback(
    async (path: string, includeAssets: boolean): Promise<boolean> => {
      const ok = await platform.deleteFile(path, includeAssets);
      if (ok) {
        // If the deleted file is currently open, detach it from the path â€”
        // user's content stays in the editor as unsaved (so they can save-as elsewhere).
        if (
          filePath &&
          filePath.replace(/\\/g, "/").toLowerCase() ===
            path.replace(/\\/g, "/").toLowerCase()
        ) {
          setFilePath(null);
          setIsDirty(true);
        }
        refreshSidebarTree(sidebarFolder);
      }
      return ok;
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filePath, sidebarFolder, refreshSidebarTree],
  );

  const handleSidebarMoveFile = useCallback(
    async (
      srcPath: string,
      destDir: string,
      overwrite = false,
    ): Promise<{
      ok: boolean;
      newPath?: string;
      reason?: "collision" | "error";
    }> => {
      const result = await platform.moveFile(srcPath, destDir, overwrite);
      if (result.ok) {
        // If the moved file is the open note, or a moved folder holds it,
        // follow it to the new path so saves keep landing in the right place.
        const moved =
          result.newPath && filePath
            ? pathAfterMove(filePath, srcPath, result.newPath)
            : null;
        if (moved && filePath) followOpenNote(filePath, moved);
        refreshSidebarTree(sidebarFolder);
      }
      return result;
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filePath, sidebarFolder, refreshSidebarTree, followOpenNote],
  );

  // Load persisted sidebar folder on mount.
  // If a folder is configured but the user has never explicitly toggled
  // sidebar visibility (no `sidebarVisible` in settings), default to visible â€”
  // otherwise the sort dropdown and right-click menu live on a hidden surface
  // and the user thinks the features are missing.
  useEffect(() => {
    // Phase 2: resolve the initial folder from the active workspace's root
    // path. This is the exact same single-folder code path as before â€” only
    // the source of the folder string changed. When workspaces is empty (no
    // active workspace) we fall back to the legacy `getSidebarFolder()`, so a
    // failed/empty migration behaves identically to today (user picks a folder).
    Promise.all([
      platform.getWorkspaces(),
      platform.getSidebarFolder(),
      platform.getSettings(),
    ]).then(([rawWorkspaces, legacyFolder, saved]) => {
      // Startup race guard: if the user already switched / added / removed a
      // workspace during this load's launch window, the switcher handlers have
      // already pointed the sidebar at the chosen workspace's root and refreshed
      // its tree. Reseeding the persisted active workspace's folder here would
      // clobber that tree back to the startup workspace, so bail out.
      if (userTouchedWorkspacesRef.current) return;

      const workspaces = rawWorkspaces as WorkspacesState | null | undefined;
      const active = workspaces?.workspaces.find(
        (w) => w.id === workspaces.activeWorkspaceId,
      );
      const folder = active?.rootPath ?? legacyFolder;
      if (folder) {
        setSidebarFolder(folder);
        refreshSidebarTree(folder);
        const explicitVisibility =
          saved && typeof saved.sidebarVisible === "boolean";
        if (!explicitVisibility) setSidebarVisible(true);
      }
    });
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSidebarTree]);

  // Load persisted toolbar config on mount
  useEffect(() => {
    platform.getToolbarConfig().then((saved) => {
      if (saved) setToolbarConfig(saved as ConfigurableAction[]);
    });
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToolbarConfigUpdate = useCallback(
    (config: ConfigurableAction[]) => {
      setToolbarConfig(config);
      platform.setToolbarConfig(config);
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Listen for folder changes (file watcher)
  useEffect(() => {
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const cleanup = platform.onSidebarFolderChanged(() => {
      clearTimeout(debounce);
      debounce = setTimeout(() => refreshSidebarTree(sidebarFolder), 300);
    });
    return () => {
      clearTimeout(debounce);
      cleanup();
    };
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarFolder, refreshSidebarTree]);

  const setFilePath = (p: string | null) => {
    filePathRef.current = p;
    setFilePathState(p);
    // Streaming state is per-document: surface this doc's saved override (if any)
    // for the Statusbar toggle, and clear the rendered-stable baseline so the
    // first stream on the new doc diffs from its freshly-loaded content rather
    // than the previous file's. The baseline is re-seeded by the load that
    // follows; the streaming branch also falls back to savedMarkdownRef.
    setStreamingOverrideForDoc(
      p ? streamingOverrideRef.current.get(p) : undefined,
    );
    streamingBaselineRef.current = "";
    // Report the open path so the main-process watcher can live-reload this
    // file on external change (Phase 12d-pre). No-op on hosts without a watcher.
    void platform.setOpenFile(p);
  };

  const setIsDirty = (dirty: boolean) => {
    isDirtyRef.current = dirty;
    setIsDirtyState(dirty);
    platform.setDirty(dirty);
  };

  const filename = filePath ? extractFilename(filePath) : "untitled.md";

  // --- Toast state ---
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const showToast = useCallback((message: string, deferred = false) => {
    const show = () => {
      setToast(message);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToast(null), 5000);
    };
    if (deferred) {
      // Wait until the browser has painted so the toast starts after loading finishes
      requestAnimationFrame(() => requestAnimationFrame(show));
    } else {
      show();
    }
  }, []);

  // --- Save operations ---
  const doSave = useCallback(async (): Promise<boolean> => {
    const currentPath = filePathRef.current;
    const content = markdownRef.current;

    if (!currentPath) {
      return doSaveAs();
    }

    setSaveStatus("saving");
    try {
      // Relativize image paths before writing to disk
      const saveContent = relativizeImagePaths(content, currentPath);
      await platform.saveFile(currentPath, saveContent);
      savedMarkdownRef.current = content;
      setIsDirty(false);
      setSaveStatus("saved");
      clearDraft();
      return true;
    } catch {
      setSaveStatus("unsaved");
      return false;
    }
    // doSaveAs is intentionally not a dep â€” invoked through a stable wrapper; platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doSaveAs = useCallback(async (): Promise<boolean> => {
    const content = markdownRef.current;
    setSaveStatus("saving");
    try {
      // Build a default name:
      //   - If a file is already open: suggest "name (copy).md" alongside it.
      //   - If brand-new: derive from the doc's first line (heading or plain
      //     text), falling back to "Untitled" when the doc is empty.
      let defaultSavePath: string | undefined;
      const currentPath = filePathRef.current;
      if (currentPath) {
        const lastSep = Math.max(
          currentPath.lastIndexOf("/"),
          currentPath.lastIndexOf("\\"),
        );
        const dir = currentPath.slice(0, lastSep + 1);
        const base = currentPath.slice(lastSep + 1).replace(/\.md$/i, "");
        defaultSavePath = `${dir}${base} (copy).md`;
      } else {
        defaultSavePath = `${suggestFilenameFromContent(content)}.md`;
      }
      // Relativize image paths before writing to disk
      // (A note with no path yet has no folder to be relative to: local image
      // URLs become file:/// URLs for the first write, then are made relative
      // to the new note below.)
      const saveContent = currentPath
        ? relativizeImagePaths(content, currentPath)
        : localImageUrlsToFileUrls(content);
      const saved = await platform.saveFileAs(
        saveContent,
        defaultSavePath,
        currentPath ?? undefined,
      );
      if (saved) {
        const newPath = saved.filePath;
        setFilePath(newPath);
        let writtenContent = saveContent;
        if (!currentPath && saveContent !== content) {
          writtenContent = relativizeImagePaths(content, newPath);
          if (writtenContent !== saveContent) {
            await platform.saveFile(newPath, writtenContent);
          }
        }
        if (saved.attachmentRewrite) {
          writtenContent = rewriteSaveAsLinks(
            writtenContent,
            saved.attachmentRewrite,
          );
        }
        // Show the note as it would look if freshly opened from disk: what was
        // written, with image links resolved against the NEW path. With Copy
        // the images load from the new folder and chips work; without it the
        // links that no longer resolve show as missing, and later saves keep
        // writing the same relative links. When nothing changes (same folder,
        // no images) the editor is left alone so the caret stays put.
        const savedContent = resolveImagePaths(writtenContent, newPath);
        if (saved.attachmentRewrite || savedContent !== content) {
          showSavedContentRef.current?.(savedContent);
        }
        savedMarkdownRef.current = savedContent;
        setIsDirty(false);
        setSaveStatus("saved");
        clearDraft();
        loadRecentFiles();
        // Phase 3: the saved-as file is now the open document â€” record it as the
        // active workspace's last open file so a future switch back reopens it.
        if (activeWorkspaceIdRef.current) {
          writeActiveWorkspacePrefs({ lastOpenFile: newPath });
        }
        return true;
      }
      setSaveStatus(isDirtyRef.current ? "unsaved" : "saved");
      return false;
    } catch {
      setSaveStatus("unsaved");
      return false;
    }
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRecentFiles, writeActiveWorkspacePrefs]);

  // --- Load content into the active editor ---
  // Both editors stay mounted; update the visible one directly.
  //
  // Cold-start race: when Pennivo is launched by double-clicking a .md
  // in Explorer, the file IPC chain may resolve before Milkdown finishes
  // initializing. We always update markdownRef first so the deferred
  // effect below can drain it once the editor is ready, and we attempt
  // a direct apply if the editor is already ready by the time we get
  // here. We do NOT check `loading` â€” the deps would freeze its value
  // in the closure and the late callers from the cold-start effect
  // would always see loading=true and silently skip.
  const loadContent = useCallback(
    (content: string) => {
      markdownRef.current = content;
      setOutlineMarkdown(content);
      if (sourceModeRef.current) {
        // Source mode shows relative paths; content has resolved pennivo-file:// URLs
        const sourceMarkdown = filePathRef.current
          ? relativizeImagePaths(content, filePathRef.current)
          : content;
        setSourceContent(sourceMarkdown);
        return;
      }
      const editor = getInstance();
      if (!editor) {
        // Milkdown still initializing â€” content stays in markdownRef and
        // the effect below drains it once the editor is ready.
        return;
      }
      try {
        editor.action(replaceAll(content));
      } catch (err) {
        console.error(
          "[loadContent] Markdown parse failed, falling back to source mode:",
          err,
        );
        // Switch to source mode so the user can see and fix the raw content
        setSourceMode(true);
        sourceModeRef.current = true;
        const sourceMarkdown = filePathRef.current
          ? relativizeImagePaths(content, filePathRef.current)
          : content;
        setSourceContent(sourceMarkdown);
        showToast(
          "This file couldn\u2019t be parsed as markdown. Showing raw content.",
        );
      }
    },
    // setSourceMode is a useCallback with [] deps â€” its identity is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getInstance, showToast],
  );

  // Populate the forward-ref used by handleSidebarRenameFile to reload the
  // editor after a rename. We can only define this AFTER loadContent +
  // showToast are declared above. Updated whenever those refs change so the
  // closure stays current.
  useEffect(() => {
    reloadOpenFileRef.current = async (newPath: string) => {
      const result = await platform.openFilePath(newPath);
      if (!result) return;
      const displayContent = resolveImagePaths(result.content, result.filePath);
      markdownRef.current = displayContent;
      savedMarkdownRef.current = displayContent;
      loadContent(displayContent);
      setOutlineMarkdown(displayContent);
      setIsDirty(false);
      setSaveStatus("saved");
      if (result.healed) {
        showToast("Asset folders cleaned up for this file");
      }
    };
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadContent, showToast]);

  useEffect(() => {
    showSavedContentRef.current = (content: string) => {
      markdownRef.current = content;
      loadContent(content);
      setOutlineMarkdown(content);
    };
  }, [loadContent]);

  // Populate the external-change handler used by the subscription effect above.
  // Defined here (after loadContent) so it can run the smooth reload funnel.
  // Phase 12d-pre: live-reload the open document when it changes on disk.
  useEffect(() => {
    handleExternalChangeRef.current = (payload) => {
      const open = filePathRef.current;
      const isOpenFile =
        !!open &&
        open.replace(/\\/g, "/").toLowerCase() ===
          payload.absolutePath.replace(/\\/g, "/").toLowerCase();

      // Not the open document â†’ informational toast only (legacy behavior).
      if (!isOpenFile) {
        setExternalChangeToast({
          absolutePath: payload.absolutePath,
          variant: "external",
        });
        return;
      }

      // The open file changed on disk. The external snapshot's content IS the
      // new disk content, so read it back and decide reload vs. merge.
      void (async () => {
        const snap = await platform.snapshot.read(
          payload.absolutePath,
          payload.snapshotId,
        );
        if (!snap) {
          setExternalChangeToast({
            absolutePath: payload.absolutePath,
            variant: "external",
          });
          return;
        }
        const display = resolveImagePaths(snap.content, payload.absolutePath);

        // Already in sync (detection fired on open and the editor already shows
        // disk content) â†’ nothing to do, no toast.
        if (display === savedMarkdownRef.current) return;

        // Unsaved edits â†’ never clobber. Offer Compare & merge; the external
        // snapshot is already captured so nothing is lost.
        if (isDirtyRef.current) {
          setExternalChangeToast({
            absolutePath: payload.absolutePath,
            variant: "conflict",
            snapshotId: payload.snapshotId,
          });
          return;
        }

        // Clean â†’ smooth silent reload, preserving scroll position. A single
        // funnel (shared with the rename routine's shape). Phase 12d can now
        // make this INCREMENTAL when the change is agent-written (streaming).
        // `snap.meta` carries author/agentName which drives the streaming
        // default.
        const area =
          document.querySelector<HTMLElement>(".app-editor-area") ?? null;
        const cmScroller = cmViewRef.current?.scrollDOM ?? null;
        const prevScrollTop = sourceModeRef.current
          ? (cmScroller?.scrollTop ?? 0)
          : (area?.scrollTop ?? 0);

        // Same large-file guard as open: if the file grew past the WYSIWYG
        // limit on disk, force source mode before loading so we never push a
        // multi-MB doc into Milkdown (which would crash). loadContent then
        // renders the raw content into the source editor instead. This runs
        // BEFORE the streaming decision so sourceMode is current for the gate.
        const sizeBytes = new TextEncoder().encode(snap.content).length;
        fileSizeRef.current = sizeBytes;
        const sizeOver = sizeBytes > FILE_SIZE_SOURCE_DEFAULT;
        if (sizeOver && !sourceModeRef.current) {
          setSourceMode(true);
          sourceModeRef.current = true;
        }

        // Phase 12d gate: use the incremental streaming path only when the
        // change is clean (this branch already is), WYSIWYG, under the size
        // limit, AND streaming is enabled for this doc (agent-attribution
        // default, beaten by a per-doc user override). Anything else falls
        // through to the shipped full reload below. No regression.
        // The platform types snapshot meta as `unknown`; the desktop store
        // writes a SnapshotMetaFile (extends Snapshot) so author/agentName are
        // present at runtime. Narrow defensively with a fallback to `user`
        // (no agent attribution -> full reload) when the shape is unexpected.
        const meta = (snap.meta ?? {}) as {
          author?: SnapshotAuthor;
          agentName?: string;
        };
        const useStreaming = shouldStream({
          author: meta.author ?? "user",
          agentName: meta.agentName,
          dirty: false,
          sourceMode: sourceModeRef.current,
          sizeOver,
          userOverride: streamingOverrideRef.current.get(payload.absolutePath),
        });

        // Transient ambient signal â€” no per-write toast, so this stays smooth
        // under rapid (streaming-style) writes. Reverts to "saved" if the user
        // hasn't started editing in the meantime. Shared by both paths.
        const signalExternalReload = () => {
          setSaveStatus("external-reload");
          clearTimeout(externalReloadStatusTimerRef.current);
          externalReloadStatusTimerRef.current = setTimeout(() => {
            if (!isDirtyRef.current) setSaveStatus("saved");
          }, 1500);
        };

        if (useStreaming) {
          // Hold back any incomplete trailing fragment so a half-written
          // construct does not pop/reflow; only the settled prefix renders now.
          const { stable } = splitStableDeferred(display);

          // Build a parseMarkdown bound to the LIVE editor's parserCtx so the
          // trailing fragment is parsed with the real schema, and grab the live
          // view, in one editor.action so we read both from the current ctx
          // (avoids any stale-closure on the memoized getEditorView). parserCtx
          // returns a full doc Node; applyStreamingUpdate's toReplacementContent
          // splices in its `.content` (the top-level block Fragment).
          const editor = getInstance();
          let view: import("@milkdown/prose/view").EditorView | null = null;
          let parse:
            | ((md: string) => import("@milkdown/prose/model").Node)
            | null = null;
          let serialize:
            | ((doc: import("@milkdown/prose/model").Node) => string)
            | null = null;
          if (editor) {
            editor.action((ctx) => {
              view = ctx.get(editorViewCtx);
              const parser = ctx.get(parserCtx);
              parse = (md: string) => parser(md);
              // Re-serialize gate: applyStreamingUpdate verifies its result by
              // serializing the post-apply doc and comparing to `stable`, so any
              // block-mapping skew degrades to a full reload instead of
              // corruption.
              const serializer = ctx.get(serializerCtx);
              serialize = (doc) => serializer(doc);
            });
          }

          if (view && parse) {
            // prev MUST equal what is currently in the editor. The editor holds
            // the previously-rendered stable prefix, tracked in
            // streamingBaselineRef (NOT savedMarkdownRef, which is the file-
            // content dirty baseline). On first stream after a full load they
            // are equal, but after a deferred tail they diverge by that tail.
            const prev =
              streamingBaselineRef.current || savedMarkdownRef.current;
            const { applied } = applyStreamingUpdate(
              view,
              prev,
              stable,
              parse,
              serialize ?? undefined,
            );

            if (applied) {
              // The editor now renders `stable`. Two baselines move together:
              //  - streamingBaselineRef = stable: the prev for the NEXT
              //    incremental diff; must match the editor's current content.
              //  - savedMarkdownRef = stable: the unsaved-changes baseline. The
              //    listener re-fires markdownUpdated with the re-serialized
              //    `stable`, so dirty-detection (live === saved) stays clean
              //    only if saved == stable. Setting it to `display` here would
              //    falsely mark the doc dirty by exactly the held-back tail.
              //    When the stream settles, splitStableDeferred returns an empty
              //    deferred, so stable === display and saved == file content
              //    again, so dirty detection is correct at rest.
              streamingBaselineRef.current = stable;
              savedMarkdownRef.current = stable;
              markdownRef.current = stable;
              setOutlineMarkdown(stable);
              setIsDirty(false);
              // No scroll restore: the incremental apply does not reflow the
              // kept prefix, so the viewport stays put. Selection is preserved
              // inside applyStreamingUpdate; do not reset it here.
              signalExternalReload();
              return;
            }
            // applied === false: fall through to the full reload below. Never
            // leave the document partial. This is the safety valve.
          }
          // No view/parser available (editor not ready) or apply bailed: fall
          // through to the full reload.
        }

        // --- Full reload (shipped 12d-pre behavior) ---
        // Used for normal user saves, any bail-out, source mode, and large
        // files. savedMarkdownRef holds the full file content; the streaming
        // baseline is reset to the same so a later stream diffs from the truth.
        savedMarkdownRef.current = display;
        streamingBaselineRef.current = display;
        loadContent(display);
        setIsDirty(false);

        // Restore scroll after the editor applies the new content.
        requestAnimationFrame(() => {
          if (sourceModeRef.current) {
            if (cmScroller) cmScroller.scrollTop = prevScrollTop;
          } else if (area) {
            area.scrollTop = prevScrollTop;
          }
        });

        signalExternalReload();
      })();
    };
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadContent]);

  // --- Drain pending markdown when Milkdown finishes initializing ---
  // Pairs with loadContent above for the cold-start race: if a .md was
  // opened from Explorer before the editor was ready, markdownRef holds
  // the file content; flush it as soon as `loading` flips false. This
  // effect runs at most once (Milkdown only transitions out of loading
  // once per session), so there's no need for a guard ref.
  useEffect(() => {
    if (loading) return;
    if (sourceModeRef.current) return;
    const editor = getInstance();
    if (!editor) return;
    const pending = markdownRef.current;
    if (!pending) return;
    try {
      editor.action(replaceAll(pending));
    } catch (err) {
      console.error("[deferred-load] Failed to apply pending markdown:", err);
    }
  }, [loading, getInstance]);

  // --- Open file ---
  const doOpen = useCallback(async () => {
    // Guard unsaved changes
    if (isDirtyRef.current) {
      const response = await platform.confirmDiscard();
      if (response === 2) return; // Cancel
      if (response === 0) {
        const saved = await doSave();
        if (!saved) return;
      }
      // response === 1: discard, proceed
    }

    let result;
    try {
      result = await platform.openFile();
    } catch (err) {
      console.error("[doOpen] Failed to read file:", err);
      showToast(
        "Could not open this file â€” it may be corrupted or unreadable",
      );
      return;
    }
    if (!result) return;

    const size = result.fileSize ?? 0;
    fileSizeRef.current = size;

    // Set file path first so loadContent can resolve/relativize against it
    setFilePath(result.filePath);
    recordFileOpen(result.filePath);

    // Resolve relative image paths to pennivo-file:// for display
    const displayContent = resolveImagePaths(result.content, result.filePath);

    if (size > FILE_SIZE_SOURCE_LOCKED) {
      // 1.5 MB+ â€” locked to source mode
      if (!sourceModeRef.current) {
        setSourceMode(true);
        sourceModeRef.current = true;
      }
      setSourceContent(result.content); // Show raw disk content (relative paths)
      markdownRef.current = displayContent;
      setOutlineMarkdown(displayContent);
      showToast(
        "Very large file â€” opened in source mode only to prevent crashes",
        true,
      );
    } else if (size > FILE_SIZE_SOURCE_DEFAULT) {
      // 1 MBâ€“1.5 MB â€” default to source mode
      if (!sourceModeRef.current) {
        setSourceMode(true);
        sourceModeRef.current = true;
      }
      setSourceContent(result.content); // Show raw disk content (relative paths)
      markdownRef.current = displayContent;
      setOutlineMarkdown(displayContent);
      showToast("Large file â€” opened in source mode for performance", true);
    } else if (size > FILE_SIZE_WARN) {
      // 500 KBâ€“1 MB â€” warn, let user choose
      showToast("Large file â€” may be slow in WYSIWYG mode", true);
      loadContent(displayContent);
    } else {
      loadContent(displayContent);
    }
    savedMarkdownRef.current = displayContent;
    setIsDirty(false);
    setSaveStatus("saved");
    loadRecentFiles();
    if (result.healed) {
      showToast("Asset folders cleaned up for this file");
    }
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters; setSourceMode is a useCallback with [] deps â€” its identity is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doSave, loadRecentFiles, loadContent, showToast, recordFileOpen]);

  // --- Open recent file by path ---
  const openRecentFile = useCallback(
    async (recentPath: string) => {
      // Guard unsaved changes
      if (isDirtyRef.current) {
        const response = await platform.confirmDiscard();
        if (response === 2) return;
        if (response === 0) {
          const saved = await doSave();
          if (!saved) return;
        }
      }

      let result;
      try {
        result = await platform.openFilePath(recentPath);
      } catch (err) {
        console.error("[openRecentFile] Failed to read file:", err);
        showToast(
          "Could not open this file â€” it may be missing or unreadable",
        );
        return;
      }
      if (!result) return;

      const size = result.fileSize ?? 0;
      fileSizeRef.current = size;

      setFilePath(result.filePath);
      recordFileOpen(result.filePath);
      const displayContent = resolveImagePaths(result.content, result.filePath);

      if (size > FILE_SIZE_SOURCE_LOCKED) {
        if (!sourceModeRef.current) {
          setSourceMode(true);
          sourceModeRef.current = true;
        }
        setSourceContent(result.content);
        markdownRef.current = displayContent;
        setOutlineMarkdown(displayContent);
        showToast(
          "Very large file â€” opened in source mode only to prevent crashes",
          true,
        );
      } else if (size > FILE_SIZE_SOURCE_DEFAULT) {
        if (!sourceModeRef.current) {
          setSourceMode(true);
          sourceModeRef.current = true;
        }
        setSourceContent(result.content);
        markdownRef.current = displayContent;
        setOutlineMarkdown(displayContent);
        showToast("Large file â€” opened in source mode for performance", true);
      } else if (size > FILE_SIZE_WARN) {
        showToast("Large file â€” may be slow in WYSIWYG mode", true);
        loadContent(displayContent);
      } else {
        loadContent(displayContent);
      }
      savedMarkdownRef.current = displayContent;
      setIsDirty(false);
      setSaveStatus("saved");
      loadRecentFiles();
      if (result.healed) {
        showToast("Asset folders cleaned up for this file");
      }
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters; setSourceMode is a useCallback with [] deps â€” its identity is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doSave, loadRecentFiles, loadContent, showToast, recordFileOpen],
  );

  // --- Sidebar file click ---
  const handleSidebarFileClick = useCallback(
    async (clickedPath: string) => {
      // Clicking the file you're already on is a no-op. Without this guard
      // we'd reload from disk and silently drop any in-flight changes that
      // hadn't been autosaved yet (e.g. an image you just pasted), since
      // autosave is debounced 3s. The image file would still be on disk,
      // but the markdown reference to it would vanish from the editor.
      const current = filePathRef.current;
      if (
        current &&
        current.replace(/\\/g, "/").toLowerCase() ===
          clickedPath.replace(/\\/g, "/").toLowerCase()
      ) {
        return;
      }

      if (isDirtyRef.current) {
        const response = await platform.confirmDiscard();
        if (response === 2) return;
        if (response === 0) {
          const saved = await doSave();
          if (!saved) return;
        }
      }

      let result;
      try {
        result = await platform.openFilePath(clickedPath);
      } catch (err) {
        console.error("[handleSidebarFileClick] Failed to read file:", err);
        showToast(
          "Could not open this file â€” it may be missing or unreadable",
        );
        return;
      }
      if (!result) return;

      const size = result.fileSize ?? 0;
      fileSizeRef.current = size;

      setFilePath(result.filePath);
      recordFileOpen(result.filePath);
      const displayContent = resolveImagePaths(result.content, result.filePath);

      if (size > FILE_SIZE_SOURCE_LOCKED) {
        if (!sourceModeRef.current) {
          setSourceMode(true);
          sourceModeRef.current = true;
        }
        setSourceContent(result.content);
        markdownRef.current = displayContent;
        setOutlineMarkdown(displayContent);
        showToast(
          "Very large file â€” opened in source mode only to prevent crashes",
          true,
        );
      } else if (size > FILE_SIZE_SOURCE_DEFAULT) {
        if (!sourceModeRef.current) {
          setSourceMode(true);
          sourceModeRef.current = true;
        }
        setSourceContent(result.content);
        markdownRef.current = displayContent;
        setOutlineMarkdown(displayContent);
        showToast("Large file â€” opened in source mode for performance", true);
      } else if (size > FILE_SIZE_WARN) {
        showToast("Large file â€” may be slow in WYSIWYG mode", true);
        loadContent(displayContent);
      } else {
        loadContent(displayContent);
      }
      savedMarkdownRef.current = displayContent;
      setIsDirty(false);
      setSaveStatus("saved");
      loadRecentFiles();
      if (result.healed) {
        showToast("Asset folders cleaned up for this file");
      }
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters; setSourceMode is a useCallback with [] deps â€” its identity is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doSave, loadRecentFiles, loadContent, showToast, recordFileOpen],
  );

  // --- New File / New Folder from the sidebar (Phase 11f) ---

  // Create an empty `.md` inside `parentDir`, refresh the tree, then open the
  // new file in the editor (which drops the cursor in via the normal open
  // flow). Returns the created path so the Sidebar can clear its inline input.
  const handleSidebarCreateFile = useCallback(
    async (parentDir: string, name: string): Promise<string | null> => {
      const created = await platform.createSidebarFile(parentDir, name);
      if (created) {
        await refreshSidebarTree(sidebarFolder);
        // Open + focus the new file through the same path as a sidebar click,
        // which loads content (empty) and focuses the editor.
        await handleSidebarFileClick(created);
      }
      return created;
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sidebarFolder, refreshSidebarTree, handleSidebarFileClick],
  );

  // Create a folder inside `parentDir` and refresh the tree. The sidebar tree
  // is a markdown browser that prunes empty folders, so a brand-new empty
  // folder is created on disk and the tree refreshes, but it only renders as a
  // row once it contains a markdown file. The parent stays expanded during the
  // create flow so the inline input is visible.
  const handleSidebarCreateFolder = useCallback(
    async (parentDir: string, name: string): Promise<string | null> => {
      const created = await platform.createSidebarFolder(parentDir, name);
      if (created) {
        await refreshSidebarTree(sidebarFolder);
      }
      return created;
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sidebarFolder, refreshSidebarTree],
  );

  // --- Workspace prefs save / load (Phase 3) ---
  // These exist so Phase 4's workspace switcher can do save-then-load on a
  // switch. No UI calls them yet; they are wired and typecheck-clean now.

  // Gather the current sort key, sidebar width, fileOpenTimestamps, and the
  // currently-open file path, then persist them into the ACTIVE workspace's
  // prefs. No-op when there is no active workspace.
  const saveActiveWorkspacePrefs = useCallback(async () => {
    const id = activeWorkspaceIdRef.current;
    if (!id) return;
    const patch: Partial<WorkspacePrefs> = {
      sortKey: sidebarSortRef.current,
      fileOpenTimestamps: fileOpenTimestampsRef.current,
      lastOpenFile: filePathRef.current,
    };
    if (typeof sidebarWidthRef.current === "number") {
      patch.sidebarWidth = sidebarWidthRef.current;
    }
    // Returns the platform promise so callers that must order a subsequent
    // settings read (e.g. loadWorkspacePrefs -> setActive) can await the write.
    await platform.workspaces.setPrefs(id, patch);
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Activate workspace `id`: persist the outgoing workspace's prefs first
  // (save-then-load), make `id` active in the platform, apply its prefs to
  // React state, refresh the sidebar tree for its root, and open its
  // lastOpenFile if it still exists. Safe to call now even though no UI
  // triggers it yet.
  const loadWorkspacePrefs = useCallback(
    async (id: string) => {
      // Mark workspace state as user-touched BEFORE any await so a late-
      // resolving mount-time load won't reseed over this switch (launch-race).
      userTouchedWorkspacesRef.current = true;

      // Save the workspace we're leaving before switching away from it. AWAIT
      // the write: setActive below reads + rewrites the same settings.json, and
      // an un-awaited save would race that read. A reader catching the settings
      // file mid-write parses nothing, falls back to migrating the legacy
      // single folder, and would drop every other workspace from the persisted
      // state. Serializing the two operations from here closes that window.
      const previousActiveId = activeWorkspaceIdRef.current;
      if (previousActiveId && previousActiveId !== id) {
        await saveActiveWorkspacePrefs();
      }

      // Claim the active id synchronously, BEFORE the awaits below. This makes a
      // user-initiated switch visible to any in-flight async load (notably the
      // mount-time settings load), so a late-resolving startup load can detect
      // the switch and avoid reverting the user's choice.
      activeWorkspaceIdRef.current = id;

      const rawState = await platform.workspaces.setActive(id);
      const state = rawState as WorkspacesState | null | undefined;

      // Phase 4: reflect the switch in the React state the header renders off.
      setActiveWorkspaceId(id);
      if (state?.workspaces) setWorkspaceList(state.workspaces);

      // A workspace switch invalidates any open search or tasks results
      // (they belong to the previous root). Drop back to tree mode so stale
      // hits don't linger.
      setRailMode("tree");

      const prefs = state?.prefs[id] ?? defaultWorkspacePrefs();
      applyWorkspacePrefsToState(prefs);

      // Resolve and refresh the sidebar tree for the newly active root.
      const workspace = state?.workspaces.find((w) => w.id === id);
      if (workspace?.rootPath) {
        setSidebarFolder(workspace.rootPath);
        await refreshSidebarTree(workspace.rootPath);
      }

      // Open the workspace's last open file if it still opens cleanly. We reuse
      // openRecentFile, which guards unsaved changes and tolerates a missing
      // file (it shows a toast and returns without changing the editor).
      if (prefs.lastOpenFile) {
        await openRecentFile(prefs.lastOpenFile);
      }
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      saveActiveWorkspacePrefs,
      applyWorkspacePrefsToState,
      refreshSidebarTree,
      openRecentFile,
    ],
  );

  // --- Phase 4: workspace switcher handlers ---

  // Switch to a workspace from the header dropdown. Thin wrapper over the
  // Phase 3 save-then-load helper so the switcher stays presentational.
  const handleSwitchWorkspace = useCallback(
    (id: string) => {
      void loadWorkspacePrefs(id);
    },
    [loadWorkspacePrefs],
  );

  // "+ Add workspace...": identical to the folder button â€” pick a folder, add
  // it as a workspace (or re-activate an existing one), and switch to it. Also
  // covers adding the FIRST workspace from a no-workspace install. Delegates to
  // handleChooseFolder so there is a single add+activate code path.
  const handleAddWorkspace = useCallback(() => {
    void handleChooseFolder();
  }, [handleChooseFolder]);

  // Remove (forget) a workspace. Never touches files on disk. If the removed
  // one was active, switch to whatever the platform reports as the new active
  // workspace, or clear to the no-workspace state when none remain.
  const handleRemoveWorkspace = useCallback(
    async (id: string) => {
      // Mark workspace state as user-touched BEFORE the await so a late-
      // resolving mount-time load won't reseed the stale list (re-adding the
      // workspace we are about to remove) during the launch-race window.
      userTouchedWorkspacesRef.current = true;

      const wasActive = activeWorkspaceIdRef.current === id;
      const rawState = await platform.workspaces.remove(id);
      const state = rawState as WorkspacesState | null | undefined;
      const nextWorkspaces = state?.workspaces ?? [];
      setWorkspaceList(nextWorkspaces);

      if (!wasActive) {
        // The removed workspace was not active, so the active workspace's prefs
        // and tree are unchanged. Still sync the active id from the platform's
        // post-remove state into React state + the ref: because we set
        // userTouchedWorkspacesRef above, the mount-time load will skip its
        // reseed, so this handler is now responsible for reflecting the active
        // id (covers the launch-race where the user removes a workspace before
        // the startup load has applied the persisted active id).
        const stillActiveId = state?.activeWorkspaceId ?? null;
        if (stillActiveId) {
          activeWorkspaceIdRef.current = stillActiveId;
          setActiveWorkspaceId(stillActiveId);
        }
        return;
      }

      const nextActiveId = state?.activeWorkspaceId ?? null;
      if (nextActiveId) {
        // Platform picked a new active workspace; load its prefs + tree.
        await loadWorkspacePrefs(nextActiveId);
        return;
      }

      // No workspaces left: clear to the graceful no-workspace state. We drop
      // the sidebar folder + tree and reset the ref so the prefs writers fall
      // back to the legacy global-settings path (matches a fresh install).
      activeWorkspaceIdRef.current = null;
      setActiveWorkspaceId(null);
      setSidebarFolder(null);
      setSidebarTree([]);
      applyWorkspacePrefsToState(defaultWorkspacePrefs());
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loadWorkspacePrefs, applyWorkspacePrefsToState],
  );

  // --- New file ---
  const doNewFile = useCallback(async () => {
    if (isDirtyRef.current) {
      const response = await platform.confirmDiscard();
      if (response === 2) return;
      if (response === 0) {
        const saved = await doSave();
        if (!saved) return;
      }
    }

    loadContent("");
    setFilePath(null);
    fileSizeRef.current = 0;
    savedMarkdownRef.current = "";
    setIsDirty(false);
    setSaveStatus("saved");
    // Phase 3: a new untitled document means no last open file for this
    // workspace. Clear it so a future switch back doesn't reopen a stale doc.
    if (activeWorkspaceIdRef.current) {
      writeActiveWorkspacePrefs({ lastOpenFile: null });
    }
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doSave, loadContent, writeActiveWorkspacePrefs]);

  // --- Auto-save ---
  const scheduleAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    if (!filePathRef.current) return;

    autoSaveTimerRef.current = setTimeout(async () => {
      if (!isDirtyRef.current || !filePathRef.current) return;
      setSaveStatus("saving");
      try {
        const saveContent = relativizeImagePaths(
          markdownRef.current,
          filePathRef.current,
        );
        await platform.saveFile(filePathRef.current, saveContent);
        savedMarkdownRef.current = markdownRef.current;
        setIsDirty(false);
        setSaveStatus("saved");
        clearDraft();
      } catch {
        setSaveStatus("unsaved");
      }
    }, AUTO_SAVE_DELAY);
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Periodic draft save to localStorage ---
  useEffect(() => {
    draftTimerRef.current = setInterval(() => {
      if (isDirtyRef.current && markdownRef.current) {
        const draftContent = filePathRef.current
          ? relativizeImagePaths(markdownRef.current, filePathRef.current)
          : markdownRef.current;
        saveDraft(draftContent, filePathRef.current);
      }
    }, DRAFT_SAVE_INTERVAL);
    return () => {
      if (draftTimerRef.current) clearInterval(draftTimerRef.current);
    };
  }, []);

  // --- Check for draft recovery on mount ---
  useEffect(() => {
    const draft = loadDraft();
    if (draft && draft.content && draft.content.length > 0) {
      // Only offer recovery if the draft is recent (within 24 hours)
      const age = Date.now() - draft.timestamp;
      if (age < 24 * 60 * 60 * 1000) {
        setDraftRecovery(draft);
      } else {
        clearDraft();
      }
    }
  }, []);

  const handleRecoverDraft = useCallback(() => {
    if (!draftRecovery) return;
    const displayContent = draftRecovery.filePath
      ? resolveImagePaths(draftRecovery.content, draftRecovery.filePath)
      : draftRecovery.content;
    loadContent(displayContent);
    if (draftRecovery.filePath) {
      setFilePath(draftRecovery.filePath);
    }
    markdownRef.current = displayContent;
    setIsDirty(true);
    setSaveStatus("unsaved");
    setDraftRecovery(null);
    clearDraft();
    showToast("Draft recovered");
    // setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftRecovery, loadContent, showToast]);

  const handleDiscardDraft = useCallback(() => {
    setDraftRecovery(null);
    clearDraft();
  }, []);

  // --- Streaming-animation per-doc override toggle ---
  // Sets (or clears) the user's explicit on/off choice for the open document.
  // The choice is keyed by path so it resets on file switch, and it wins over
  // the agent-attribution default in the streaming gate. Toggling never reloads
  // the editor; it only affects how the NEXT external change is applied.
  const handleStreamingToggle = useCallback((enabled: boolean) => {
    const path = filePathRef.current;
    if (!path) return;
    streamingOverrideRef.current.set(path, enabled);
    setStreamingOverrideForDoc(enabled);
  }, []);

  // --- Markdown change handler ---
  const outlineTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const handleMarkdownChange = useCallback(
    (markdown: string) => {
      // Source mode emits relative image paths; resolve them so markdownRef
      // always holds the same form (pennivo-file:// URLs) for dirty comparison.
      let normalized =
        sourceModeRef.current && filePathRef.current
          ? resolveImagePaths(markdown, filePathRef.current)
          : markdown;
      // The editor reports changes 200 ms late, from the document as it was
      // when the change was made. One reported just after the open note was
      // moved still carries the old folder's image URLs; map them like the
      // move did, or the note would read as changed and save links back to
      // the old folder.
      const move = lastMoveRemapRef.current;
      if (move && Date.now() - move.at < MOVE_REMAP_WINDOW_MS) {
        normalized = remapImageUrlsForMove(
          normalized,
          move.oldPath,
          move.newPath,
        );
      }
      markdownRef.current = normalized;
      const dirty = normalized !== savedMarkdownRef.current;

      if (dirty !== isDirtyRef.current) {
        setIsDirty(dirty);
      }

      if (dirty) {
        setSaveStatus("unsaved");
        scheduleAutoSave();
      } else {
        setSaveStatus("saved");
      }

      // Debounced update for outline panel
      if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current);
      outlineTimerRef.current = setTimeout(
        () => setOutlineMarkdown(markdown),
        300,
      );
    },
    // setIsDirty is a stable in-component helper that only touches refs + stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduleAutoSave],
  );

  // --- Image viewer ---
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<ImageViewerRequest>).detail;
      if (detail?.src) setImageViewer(detail);
    };
    window.addEventListener(OPEN_IMAGE_VIEWER_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_IMAGE_VIEWER_EVENT, onOpen);
  }, []);

  // A viewer left open over a different document would show a stale image.
  useEffect(() => {
    setImageViewer(null);
  }, [filePath]);

  const closeImageViewer = useCallback(() => {
    setImageViewer(null);
    // The viewer restores focus to the element that had it; if that was the
    // body (e.g. the image was clicked), hand focus back to the editor
    // without scrolling.
    queueMicrotask(() => {
      if (document.activeElement && document.activeElement !== document.body)
        return;
      const editor = getInstance();
      editor?.action((ctx) => {
        ctx.get(editorViewCtx).dom.focus({ preventScroll: true });
      });
    });
  }, [getInstance]);

  // --- Focus mode toggle ---
  const toggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      const next = !prev;
      platform.setFullScreen(next);
      return next;
    });
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Typewriter mode toggle ---
  const toggleTypewriterMode = useCallback(() => {
    setTypewriterMode((prev) => {
      const next = !prev;
      typewriterModeRef.current = next;
      return next;
    });
  }, []);

  // --- Export helpers ---
  const getEditorHtml = useCallback(
    (forPdf: boolean = false): string => {
      if (loading) return "";
      const editor = getInstance();
      if (!editor) return "";
      let html = "";
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        // Drop editor-only chrome (collapse handles, badges, decoration classes)
        // from a detached copy; the live DOM is never touched.
        html = sanitizeEditorHtmlForExport(view.dom.innerHTML);
      });
      // Sanitize before sending to main process for export. DOMPurify drops
      // unknown URI schemes, which would strip every local image (its src is a
      // pennivo-file:/// URL that the export step rewrites to file:///). PDF
      // export keeps that one scheme on <img src> only, for this call. HTML
      // export never carries a local path, so it keeps DOMPurify's stripping.
      const keepLocalImageSrc = (
        node: Element,
        data: { attrName: string; attrValue: string; forceKeepAttr?: boolean },
      ) => {
        if (
          node.nodeName === "IMG" &&
          data.attrName === "src" &&
          /^pennivo-file:\/\/\//i.test(data.attrValue)
        ) {
          data.forceKeepAttr = true;
        }
      };
      if (forPdf) DOMPurify.addHook("uponSanitizeAttribute", keepLocalImageSrc);
      try {
        return DOMPurify.sanitize(html, {
          USE_PROFILES: { html: true, svg: true, svgFilters: true },
          ADD_TAGS: ["foreignObject", "style"],
          ADD_ATTR: [
            "class",
            "data-type",
            "colspan",
            "rowspan",
            "dominant-baseline",
            "text-anchor",
            "transform",
            "marker-end",
            "marker-start",
            "clip-path",
          ],
        });
      } finally {
        if (forPdf) {
          DOMPurify.removeHook("uponSanitizeAttribute", keepLocalImageSrc);
        }
      }
    },
    [loading, getInstance],
  );

  const doExportHtml = useCallback(async () => {
    const html = getEditorHtml();
    if (!html) return;
    const result = await platform.exportHtml(html, filename);
    if (result) showToast("Exported as HTML");
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getEditorHtml, filename, showToast]);

  const doExportPdf = useCallback(async () => {
    const html = getEditorHtml(true);
    if (!html) return;
    const result = await platform.exportPdf(html, filename);
    if (result) showToast("Exported as PDF");
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getEditorHtml, filename, showToast]);

  // --- Link popover state ---
  const [linkPopover, setLinkPopover] = useState<{
    hasSelection: boolean;
    selectedText: string;
    anchorRect: { top: number; left: number };
  } | null>(null);

  // --- Table toolbar state ---
  const [tableToolbarVisible, setTableToolbarVisible] = useState(false);

  const [tableSizePicker, setTableSizePicker] = useState<{
    top: number;
    left: number;
    bottom: number;
  } | null>(null);

  // Listen for table-toolbar-update events from the table plugin
  useEffect(() => {
    const handler = (e: Event) => {
      const { visible } = (e as CustomEvent).detail;
      setTableToolbarVisible(visible);
    };
    document.addEventListener("table-toolbar-update", handler);
    return () => document.removeEventListener("table-toolbar-update", handler);
  }, []);

  const handleTableAction = useCallback(
    (action: TableAction) => {
      if (loading) return;
      const editor = getInstance();
      if (!editor) return;

      // Row operations use Milkdown commands (schema-safe)
      switch (action) {
        case "addRowAbove":
          editor.action(callCommand(addRowBeforeCommand.key));
          return;
        case "addRowBelow":
          editor.action(callCommand(addRowAfterCommand.key));
          return;
        case "alignLeft":
          editor.action(callCommand(setAlignCommand.key, "left"));
          return;
        case "alignCenter":
          editor.action(callCommand(setAlignCommand.key, "center"));
          return;
        case "alignRight":
          editor.action(callCommand(setAlignCommand.key, "right"));
          return;
      }

      // Column + delete operations use custom ProseMirror impl
      // (prosemirror-tables commands don't work with Milkdown's table_header_row)
      editor.action((ctx) => {
        executeTableAction(ctx.get(editorViewCtx), action);
      });
    },
    [loading, getInstance],
  );

  // --- Gantt editor state ---
  const [ganttEditor, setGanttEditor] = useState<{
    data: GanttData;
    /** The last mermaid code we wrote, used to find the right code block */
    lastCode: string;
    anchorRect: { top: number; left: number; width: number };
  } | null>(null);

  // Listen for gantt-edit-request events from the mermaid plugin
  useEffect(() => {
    const handleGanttEditRequest = (e: Event) => {
      const { code, rect } = (e as CustomEvent).detail;
      const parsed = parseMermaidGantt(code);
      if (parsed) {
        setGanttEditor({ data: parsed, lastCode: code, anchorRect: rect });
      }
    };
    document.addEventListener("gantt-edit-request", handleGanttEditRequest);
    return () =>
      document.removeEventListener(
        "gantt-edit-request",
        handleGanttEditRequest,
      );
  }, []);

  // Handle gantt data updates â†’ write back to ProseMirror code block
  const ganttEditorRef = useRef(ganttEditor);
  ganttEditorRef.current = ganttEditor;

  const handleGanttUpdate = useCallback(
    (data: GanttData) => {
      const ge = ganttEditorRef.current;
      if (!ge) return;
      const newCode = ganttDataToMermaid(data);

      if (!loading) {
        const editor = getInstance();
        if (editor) {
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const { state } = view;

            // Find the gantt code block by scanning for mermaid blocks with gantt content
            let foundPos = -1;
            let foundNode: import("@milkdown/prose/model").Node | null = null;

            state.doc.descendants((node, pos) => {
              if (foundNode) return false;
              if (
                node.type.name === "code_block" &&
                node.attrs["language"] === "mermaid"
              ) {
                const text = node.textContent;
                if (text === ge.lastCode || text.trim().startsWith("gantt")) {
                  foundPos = pos;
                  foundNode = node;
                  return false;
                }
              }
            });

            if (foundNode && foundPos >= 0) {
              // Replace the entire code block with a new one containing the updated code
              const newBlock = state.schema.nodes["code_block"].create(
                { language: "mermaid" },
                state.schema.text(newCode),
              );
              const tr = state.tr.replaceWith(
                foundPos,
                foundPos +
                  (foundNode as import("@milkdown/prose/model").Node).nodeSize,
                newBlock,
              );
              view.dispatch(tr);
            }
          });
        }
      }

      setGanttEditor((prev) =>
        prev ? { ...prev, data, lastCode: newCode } : null,
      );
    },
    [loading, getInstance],
  );

  const handleGanttClose = useCallback(() => {
    setGanttEditor(null);
    // Re-focus editor
    if (!loading) {
      const editor = getInstance();
      if (editor) {
        editor.action((ctx) => {
          ctx.get(editorViewCtx).focus();
        });
      }
    }
  }, [loading, getInstance]);

  // --- Kanban editor state ---
  const [kanbanEditor, setKanbanEditor] = useState<{
    data: KanbanData;
    lastCode: string;
    anchorRect: { top: number; left: number; width: number };
  } | null>(null);

  // Listen for kanban-edit-request events from the mermaid plugin
  useEffect(() => {
    const handleKanbanEditRequest = (e: Event) => {
      const { code, rect } = (e as CustomEvent).detail;
      const parsed = parseKanbanMarkdown(code);
      if (parsed) {
        setKanbanEditor({ data: parsed, lastCode: code, anchorRect: rect });
      }
    };
    document.addEventListener("kanban-edit-request", handleKanbanEditRequest);
    return () =>
      document.removeEventListener(
        "kanban-edit-request",
        handleKanbanEditRequest,
      );
  }, []);

  // Handle kanban data updates â†’ write back to ProseMirror code block
  const kanbanEditorRef = useRef(kanbanEditor);
  kanbanEditorRef.current = kanbanEditor;

  const handleKanbanUpdate = useCallback(
    (data: KanbanData) => {
      const ke = kanbanEditorRef.current;
      if (!ke) return;
      const newCode = kanbanDataToMarkdown(data);

      if (!loading) {
        const editor = getInstance();
        if (editor) {
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const { state } = view;

            let foundPos = -1;
            let foundNode: import("@milkdown/prose/model").Node | null = null;

            state.doc.descendants((node, pos) => {
              if (foundNode) return false;
              if (
                node.type.name === "code_block" &&
                node.attrs["language"] === "kanban"
              ) {
                const text = node.textContent;
                if (text === ke.lastCode || text.trim().startsWith("title:")) {
                  foundPos = pos;
                  foundNode = node;
                  return false;
                }
              }
            });

            if (foundNode && foundPos >= 0) {
              const newBlock = state.schema.nodes["code_block"].create(
                { language: "kanban" },
                state.schema.text(newCode),
              );
              const tr = state.tr.replaceWith(
                foundPos,
                foundPos +
                  (foundNode as import("@milkdown/prose/model").Node).nodeSize,
                newBlock,
              );
              view.dispatch(tr);
            }
          });
        }
      }

      setKanbanEditor((prev) =>
        prev ? { ...prev, data, lastCode: newCode } : null,
      );
    },
    [loading, getInstance],
  );

  const handleKanbanClose = useCallback(() => {
    setKanbanEditor(null);
    if (!loading) {
      const editor = getInstance();
      if (editor) {
        editor.action((ctx) => {
          ctx.get(editorViewCtx).focus();
        });
      }
    }
  }, [loading, getInstance]);

  // Escape exits zoom (Phase 18a) or focus mode â€” but not if a popover,
  // menu, or find bar is open. Zoom-exit takes precedence over
  // focus-mode-exit: a single Esc only ever does ONE of the two, and zoom
  // wins when both happen to be active, consistent with the existing
  // Esc-stack behavior (a second Esc is needed for the next thing).
  const bulletZoomActive = bulletZoomInfo != null;
  useEffect(() => {
    if (!focusMode && !bulletZoomActive) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The image viewer owns Esc while open (closes only itself).
      if (imageViewerOpenRef.current) return;
      // Let the link popover, titlebar menu, find bar, or command palette handle Escape first
      if (linkPopover) return;
      if (ganttEditor) return;
      if (kanbanEditor) return;
      if (findReplaceOpen) return;
      if (commandPaletteOpen) return;
      if (toolbarCustomizerOpen) return;
      if (aboutOpen) return;
      if (shortcutsOpen) return;
      if (settingsOpen) return;
      if (document.querySelector(".titlebar-menu-dropdown")) return;
      if (bulletZoomActive) {
        exitZoomFully();
        return;
      }
      setFocusMode(false);
      platform.setFullScreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // platform is the project-wide stable singleton; reference identity never changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    focusMode,
    bulletZoomActive,
    linkPopover,
    ganttEditor,
    findReplaceOpen,
    commandPaletteOpen,
    kanbanEditor,
    toolbarCustomizerOpen,
    aboutOpen,
    shortcutsOpen,
    settingsOpen,
  ]);

  const openLinkPopover = useCallback(() => {
    if (loading) return;
    const editor = getInstance();
    if (!editor) return;

    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const { state } = view;
      const { from, to, empty } = state.selection;

      // Get position for popover anchor
      const coords = view.coordsAtPos(from);
      const selectedText = empty ? "" : state.doc.textBetween(from, to, " ");

      setLinkPopover({
        hasSelection: !empty,
        selectedText,
        anchorRect: { top: coords.bottom, left: coords.left },
      });
    });
  }, [loading, getInstance]);

  const handleLinkConfirm = useCallback(
    (url: string, text: string) => {
      setLinkPopover(null);
      if (loading) return;
      const editor = getInstance();
      if (!editor) return;

      // Normalize URL â€” add https:// if no protocol
      let href = url;
      if (href && !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(href)) {
        href = "https://" + href;
      }

      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const { state } = view;
        const { from, to, empty } = state.selection;

        if (empty) {
          // No selection â€” insert [text](url) as a text node with link mark
          const linkMark = state.schema.marks["link"].create({ href });
          const textNode = state.schema.text(text, [linkMark]);
          view.dispatch(state.tr.replaceSelectionWith(textNode, false));
        } else {
          // Has selection â€” wrap it with the link mark
          const linkMark = state.schema.marks["link"].create({ href });
          view.dispatch(state.tr.addMark(from, to, linkMark));
        }
        view.focus();
      });
    },
    [loading, getInstance],
  );

  const handleLinkCancel = useCallback(() => {
    setLinkPopover(null);
    // Re-focus editor
    if (loading) return;
    const editor = getInstance();
    if (!editor) return;
    editor.action((ctx) => {
      ctx.get(editorViewCtx).focus();
    });
  }, [loading, getInstance]);

  // Ctrl+K shortcut for link insert (WYSIWYG only)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        if (sourceModeRef.current) return;
        e.preventDefault();
        openLinkPopover();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openLinkPopover]);

  // Zoom shortcuts: Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0 / Ctrl+wheel.
  // Electron's default zoom role accelerators don't fire reliably with a
  // frameless window on Windows, so we wire them up explicitly in the renderer.
  useEffect(() => {
    if (platform.platformName !== "electron") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      // The image viewer zooms the image, not the app.
      if (imageViewerOpenRef.current) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        platform.zoomIn();
      } else if (e.key === "-") {
        e.preventDefault();
        platform.zoomOut();
      } else if (e.key === "0") {
        e.preventDefault();
        platform.resetZoom();
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (imageViewerOpenRef.current) return;
      e.preventDefault();
      if (e.deltaY < 0) platform.zoomIn();
      else if (e.deltaY > 0) platform.zoomOut();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("wheel", handleWheel);
    };
  }, [platform]);

  // --- Image paste handler ---
  // Returns the src to use for the image node (file:// URL for display).
  // The markdown serializer will write this as the image src.
  const handleImagePaste = useCallback(
    async (file: File): Promise<string | null> => {
      let currentPath = filePathRef.current;

      if (!currentPath) {
        const saved = await doSaveAs();
        if (!saved) return null;
        currentPath = filePathRef.current;
        if (!currentPath) return null;
      }

      try {
        const arrayBuffer = await file.arrayBuffer();
        const buffer = Array.from(new Uint8Array(arrayBuffer));
        const mimeType = file.type || "image/png";
        const result = await platform.saveImage(currentPath, buffer, mimeType);
        if (result) {
          showToast("Image saved");
          // Use custom protocol so the image displays in the editor.
          // Encode spaces so the URL is valid in markdown syntax.
          return `pennivo-file:///${result.absolutePath.replace(/ /g, "%20")}`;
        }
        return null;
      } catch {
        showToast("Failed to save image");
        return null;
      }
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showToast, doSaveAs],
  );

  // Insert a saved image into the editor
  const insertImage = useCallback(
    (src: string) => {
      if (loading) return;
      const editor = getInstance();
      if (!editor) return;
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const imageNode = view.state.schema.nodes["image"].create({
          src,
          alt: "",
        });
        view.dispatch(view.state.tr.replaceSelectionWith(imageNode));
      });
    },
    [loading, getInstance],
  );

  // --- Attach a file to the note ---
  // The note must be saved first (the files live in a folder next to it). Each
  // file is copied by the desktop side; here we only insert the links and
  // tell the user about anything refused or renamed.
  const [attachmentNotice, setAttachmentNotice] =
    useState<AttachmentNotice | null>(null);
  const [attachAnnouncement, setAttachAnnouncement] = useState("");
  const dismissAttachmentNotice = useCallback(
    () => setAttachmentNotice(null),
    [],
  );
  const getNotePath = useCallback(() => filePathRef.current, []);

  const ensureNotePath = useCallback(async (): Promise<string | null> => {
    if (!filePathRef.current) {
      const saved = await doSaveAs();
      if (!saved) return null;
    }
    return filePathRef.current;
  }, [doSaveAs]);

  const finishAttach = useCallback(
    (
      entries: { result: AttachResult; fallbackName?: string }[],
      pos?: number,
    ) => {
      const records = entries.flatMap((e) =>
        e.result.ok ? [e.result.attachment] : [],
      );
      if (records.length > 0) {
        const editor = getInstance();
        editor?.action((ctx) => {
          insertAttachmentLinks(ctx.get(editorViewCtx), records, pos);
        });
        setAttachAnnouncement(
          records.length === 1
            ? `${records[0].displayName} attached`
            : `${records.length} files attached`,
        );
        setTimeout(() => setAttachAnnouncement(""), 1500);
      }
      const notices = entries
        .map((e) => attachmentNoticeForResult(e.result, e.fallbackName))
        .filter((n): n is AttachmentNotice => n !== null);
      setAttachmentNotice(summarizeNotices(notices));
    },
    [getInstance],
  );

  const attachFromPicker = useCallback(async () => {
    if (platform.platformName !== "electron") {
      showToast("Attaching files is not available here yet.");
      return;
    }
    if (loading || sourceModeRef.current) return;
    const notePath = await ensureNotePath();
    if (!notePath) return;
    finishAttach([{ result: await platform.pickAttachment(notePath) }]);
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, ensureNotePath, finishAttach, showToast]);

  const attachDroppedFiles = useCallback(
    async (files: File[], pos: number | undefined) => {
      if (platform.platformName !== "electron") {
        showToast("Attaching files is not available here yet.");
        return;
      }
      // Read the source paths now, while the dropped files are in hand.
      const dropped = files.map((file) => ({
        name: file.name,
        sourcePath: platform.getPathForFile(file),
      }));
      const notePath = await ensureNotePath();
      if (!notePath) return;
      // One request for the whole drop: the desktop side asks the person once.
      const withPath = dropped.filter(
        (d): d is { name: string; sourcePath: string } => !!d.sourcePath,
      );
      const batch =
        withPath.length > 0
          ? await platform.attachFromPaths(
              notePath,
              withPath.map((d) => d.sourcePath),
            )
          : [];
      let next = 0;
      const entries: { result: AttachResult; fallbackName?: string }[] =
        dropped.map(({ name, sourcePath }) => ({
          result: sourcePath
            ? (batch[next++] ?? { ok: false, reason: "canceled" })
            : { ok: false, reason: "not-local" },
          fallbackName: name,
        }));
      finishAttach(entries, pos);
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureNotePath, finishAttach, showToast],
  );

  // Image-aware paste: checks clipboard for images before falling back to text.
  // Used by both the Electron menu paste (Ctrl+V) and the hamburger menu paste.
  const doSmartPaste = useCallback(async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const file = new File([blob], "clipboard.png", { type: imageType });
          const result = await handleImagePaste(file);
          if (result) {
            insertImage(result);
            return;
          }
        }
      }
    } catch {
      // Clipboard API not available or no image â€” fall through to text paste
    }
    platform.paste();
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleImagePaste, insertImage]);

  // --- Menu event listeners ---
  useEffect(() => {
    const cleanups = [
      platform.onMenuPaste(() => doSmartPaste()),
      platform.onMenuOpen(() => doOpen()),
      platform.onMenuSave(() => doSave()),
      platform.onMenuSaveAs(() => doSaveAs()),
      platform.onMenuSaveAndClose(async () => {
        const saved = await doSave();
        if (saved) {
          platform.closeAfterSave();
        }
      }),
      platform.onMenuToggleFocusMode(() => toggleFocusMode()),
      platform.onMenuNewFile(() => doNewFile()),
      platform.onMenuExportHtml(() => doExportHtml()),
      platform.onMenuExportPdf(() => doExportPdf()),
      platform.onMenuOpenHistory(() => {
        setRecoveryModalMode("history");
        setRecoveryModalOpen(true);
      }),
    ];
    return () => cleanups.forEach((cleanup) => cleanup());
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    doOpen,
    doSave,
    doSaveAs,
    toggleFocusMode,
    doSmartPaste,
    doNewFile,
    doExportHtml,
    doExportPdf,
  ]);

  // --- Open .md file passed by the OS (double-click in Explorer) ---
  // One-shot pull on mount picks up files from the launching argv;
  // the persistent listener handles second-instance launches.
  const pendingFileCheckedRef = useRef(false);
  useEffect(() => {
    if (!pendingFileCheckedRef.current) {
      pendingFileCheckedRef.current = true;
      platform.getPendingFilePath().then((filePath) => {
        if (filePath) openRecentFile(filePath);
      });
    }
    return platform.onFileOpenFromOS((filePath) => openRecentFile(filePath));
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRecentFile]);

  // --- The host refused a file path ---
  // Plain message in the existing toast. The text is still in the editor and
  // the dirty flag is untouched (a refused save rejects, so doSave keeps the
  // note marked unsaved).
  useEffect(() => {
    return platform.onPathRefused((action) =>
      showToast(pathRefusalMessage(action)),
    );
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showToast]);

  // --- Auto-update available banner ---
  // Main process only fires this in production after a release has been
  // fully downloaded, so dev runs never see the banner.
  useEffect(() => {
    return platform.onUpdateAvailable((version) => setUpdateAvailable(version));
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Drag-and-drop .md files to open ---
  const [showDropZone, setShowDropZone] = useState(false);
  const dragCounterRef = useRef(0);

  useEffect(() => {
    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current++;
      if (
        dragCounterRef.current === 1 &&
        e.dataTransfer?.types.includes("Files")
      ) {
        setShowDropZone(true);
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current--;
      if (dragCounterRef.current === 0) {
        setShowDropZone(false);
      }
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      setShowDropZone(false);

      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;

      // Check for .md / .markdown / .txt files â€” open the first match
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = file.name.split(".").pop()?.toLowerCase() || "";
        if (DROPPABLE_EXTENSIONS.has(ext)) {
          // Use Electron's webUtils.getPathForFile (File.path is empty with contextIsolation)
          const filePath = platform.getPathForFile(file);
          if (filePath) {
            openRecentFile(filePath);
            return;
          }
        }
      }
    };

    document.addEventListener("dragenter", handleDragEnter);
    document.addEventListener("dragleave", handleDragLeave);
    document.addEventListener("dragover", handleDragOver);
    document.addEventListener("drop", handleDrop);
    return () => {
      document.removeEventListener("dragenter", handleDragEnter);
      document.removeEventListener("dragleave", handleDragLeave);
      document.removeEventListener("dragover", handleDragOver);
      document.removeEventListener("drop", handleDrop);
    };
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRecentFile]);

  // Set window title (taskbar) when filename changes
  useEffect(() => {
    const title = filePath
      ? `${extractFilename(filePath)} \u2014 Pennivo`
      : "untitled \u2014 Pennivo";
    platform.setTitle(title);
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current);
      if (externalReloadStatusTimerRef.current)
        clearTimeout(externalReloadStatusTimerRef.current);
    };
  }, []);

  // --- Editor view update (toolbar sync) ---
  const handleViewUpdate = useCallback((view: EditorView) => {
    setActiveFormats(getActiveFormats(view));

    // Bullet zoom (Phase 18a): mirror the plugin's zoom-root position into
    // React state for the breadcrumb bar. Capture the editor area's scroll
    // position the moment zoom activates (from fully unzoomed), and restore
    // it the moment zoom fully exits â€” never on a partial zoom-out to an
    // ancestor, per the locked design.
    const zoomState = bulletZoomKey.getState(view.state);
    const zoomRootPos = zoomState?.zoomRootPos ?? null;
    const isZoomed = zoomRootPos != null;
    if (isZoomed && !bulletZoomActiveRef.current) {
      const area = document.querySelector(
        ".app-editor-area",
      ) as HTMLElement | null;
      bulletZoomScrollRef.current = area?.scrollTop ?? null;
    } else if (!isZoomed && bulletZoomActiveRef.current) {
      const restore = bulletZoomScrollRef.current;
      if (restore != null) {
        const area = document.querySelector(
          ".app-editor-area",
        ) as HTMLElement | null;
        if (area) {
          requestAnimationFrame(() => {
            area.scrollTop = restore;
          });
        }
      }
      bulletZoomScrollRef.current = null;
    }
    bulletZoomActiveRef.current = isZoomed;
    setBulletZoomInfo(
      isZoomed ? computeZoomPath(view.state.doc, zoomRootPos) : null,
    );

    // Typewriter mode: scroll cursor to vertical center of the editor area
    if (typewriterModeRef.current) {
      const area = document.querySelector(".app-editor-area");
      if (!area) return;
      const coords = view.coordsAtPos(view.state.selection.head);
      const areaRect = area.getBoundingClientRect();
      const cursorRelative = coords.top - areaRect.top + area.scrollTop;
      const targetScroll = cursorRelative - areaRect.height / 2;
      area.scrollTop = targetScroll;
    }
  }, []);

  // --- Toolbar actions ---
  const handleAction = useCallback(
    (action: ToolbarAction) => {
      if (action === "toggleTheme") {
        toggleTheme();
        return;
      }
      if (action === "focusMode") {
        toggleFocusMode();
        return;
      }
      if (action === "typewriterMode") {
        toggleTypewriterMode();
        return;
      }
      if (action === "sourceMode") {
        // Guard switching to WYSIWYG based on file size tiers
        if (sourceModeRef.current) {
          const size = fileSizeRef.current;
          if (size > FILE_SIZE_SOURCE_LOCKED) {
            showToast(
              "This file is too large for WYSIWYG mode â€” it would crash the editor",
            );
            return;
          }
          if (size > FILE_SIZE_SOURCE_DEFAULT) {
            showToast(
              "Warning â€” WYSIWYG may be slow with this file size",
              true,
            );
          }
        }

        setSourceMode((prev) => {
          const next = !prev;
          sourceModeRef.current = next;

          // Capture scroll percentage from the outgoing editor
          let scrollFraction = 0;
          if (next) {
            // WYSIWYG â†’ source: get scroll from .app-editor-area
            const area = document.querySelector(".app-editor-area");
            if (area) {
              const maxScroll = area.scrollHeight - area.clientHeight;
              scrollFraction = maxScroll > 0 ? area.scrollTop / maxScroll : 0;
            }
            // Show relative paths in source mode for clean markdown
            const sourceMarkdown = filePathRef.current
              ? relativizeImagePaths(markdownRef.current, filePathRef.current)
              : markdownRef.current;
            setSourceContent(sourceMarkdown);
          } else {
            // Source â†’ WYSIWYG: get scroll from CodeMirror scroller
            const cmScroller = cmViewRef.current?.scrollDOM;
            if (cmScroller) {
              const maxScroll =
                cmScroller.scrollHeight - cmScroller.clientHeight;
              scrollFraction =
                maxScroll > 0 ? cmScroller.scrollTop / maxScroll : 0;
            }
            // Resolve relative paths back to pennivo-file:// for WYSIWYG rendering
            const displayMarkdown = filePathRef.current
              ? resolveImagePaths(markdownRef.current, filePathRef.current)
              : markdownRef.current;
            markdownRef.current = displayMarkdown;
            const ed = getInstance();
            if (ed && !loading) {
              ed.action(replaceAll(displayMarkdown));
            }
          }

          // Restore scroll in the incoming editor after DOM updates.
          // Double-rAF ensures we run after React effects (focus) and
          // editor-internal scroll adjustments have settled.
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (next) {
                // Apply to CodeMirror scroller
                const cmScroller = cmViewRef.current?.scrollDOM;
                if (cmScroller) {
                  const maxScroll =
                    cmScroller.scrollHeight - cmScroller.clientHeight;
                  cmScroller.scrollTop = scrollFraction * maxScroll;
                }
              } else {
                // Apply to .app-editor-area
                const area = document.querySelector(".app-editor-area");
                if (area) {
                  const maxScroll = area.scrollHeight - area.clientHeight;
                  area.scrollTop = scrollFraction * maxScroll;
                }
              }
            });
          });

          return next;
        });
        return;
      }
      if (action === "link") {
        openLinkPopover();
        return;
      }
      if (action === "mermaid") {
        if (loading) return;
        const editor = getInstance();
        if (!editor) return;
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const { state } = view;
          const codeBlock = state.schema.nodes["code_block"].create(
            { language: "mermaid" },
            state.schema.text("graph TD\n    A[Start] --> B[End]"),
          );
          view.dispatch(state.tr.replaceSelectionWith(codeBlock));
          view.focus();
        });
        return;
      }
      if (action === "gantt") {
        if (loading) return;
        const editor = getInstance();
        if (!editor) return;
        const defaultData = createDefaultGanttData();
        const code = ganttDataToMermaid(defaultData);
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const { state } = view;
          const codeBlock = state.schema.nodes["code_block"].create(
            { language: "mermaid" },
            state.schema.text(code),
          );
          const tr = state.tr.replaceSelectionWith(codeBlock);
          view.dispatch(tr);
          view.focus();

          // Open the gantt editor after the mermaid plugin renders the preview
          queueMicrotask(() => {
            const previewEl = document.querySelector(
              ".mermaid-preview-widget:last-of-type",
            ) as HTMLElement;
            const rect = previewEl
              ? previewEl.getBoundingClientRect()
              : { bottom: 200, left: 100, width: 400 };
            setGanttEditor({
              data: defaultData,
              lastCode: code,
              anchorRect: {
                top: rect.bottom ?? 200,
                left: rect.left ?? 100,
                width: rect.width ?? 400,
              },
            });
          });
        });
        return;
      }
      if (action === "kanban") {
        if (loading) return;
        const editor = getInstance();
        if (!editor) return;
        const defaultData = createDefaultKanbanData();
        const code = kanbanDataToMarkdown(defaultData);
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const { state } = view;
          const codeBlock = state.schema.nodes["code_block"].create(
            { language: "kanban" },
            state.schema.text(code),
          );
          const tr = state.tr.replaceSelectionWith(codeBlock);
          view.dispatch(tr);
          view.focus();

          // Open the kanban editor after the plugin renders the preview
          queueMicrotask(() => {
            const previewEl = document.querySelector(
              ".kanban-preview-widget:last-of-type",
            ) as HTMLElement;
            const rect = previewEl
              ? previewEl.getBoundingClientRect()
              : { bottom: 200, left: 100, width: 800 };
            setKanbanEditor({
              data: defaultData,
              lastCode: code,
              anchorRect: {
                top: rect.bottom ?? 200,
                left: rect.left ?? 100,
                width: rect.width ?? 800,
              },
            });
          });
        });
        return;
      }
      if (action === "image") {
        (async () => {
          let currentPath = filePathRef.current;
          if (!currentPath) {
            const saved = await doSaveAs();
            if (!saved) return;
            currentPath = filePathRef.current;
            if (!currentPath) return;
          }
          const result = await platform.pickImage(currentPath);
          if (!result) return;
          const src = `pennivo-file:///${result.absolutePath.replace(/ /g, "%20")}`;
          insertImage(src);
          showToast("Image inserted");
        })();
        return;
      }
      if (action === "attachFile") {
        void attachFromPicker();
        return;
      }
      if (loading) return;

      const editor = getInstance();
      if (!editor) return;

      switch (action) {
        case "bold":
          editor.action(callCommand(toggleStrongCommand.key));
          break;
        case "italic":
          editor.action(callCommand(toggleEmphasisCommand.key));
          break;
        case "strikethrough":
          editor.action(callCommand(toggleStrikethroughCommand.key));
          break;

        case "h1":
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const isH1 = getActiveFormats(view).has("h1");
            if (isH1) callCommand(turnIntoTextCommand.key)(ctx);
            else callCommand(wrapInHeadingCommand.key, 1)(ctx);
          });
          break;
        case "h2":
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const isH2 = getActiveFormats(view).has("h2");
            if (isH2) callCommand(turnIntoTextCommand.key)(ctx);
            else callCommand(wrapInHeadingCommand.key, 2)(ctx);
          });
          break;

        case "bulletList":
          editor.action((ctx) => {
            applyListConversion(ctx.get(editorViewCtx), "bulletList");
          });
          break;
        case "orderedList":
          editor.action((ctx) => {
            applyListConversion(ctx.get(editorViewCtx), "orderedList");
          });
          break;

        case "taskList":
          editor.action((ctx) => {
            applyListConversion(ctx.get(editorViewCtx), "taskList");
          });
          break;

        case "blockquote":
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const inBq = getActiveFormats(view).has("blockquote");
            if (inBq) lift(view.state, view.dispatch);
            else callCommand(wrapInBlockquoteCommand.key)(ctx);
          });
          break;

        case "table": {
          const btn = document.querySelector('button[aria-label="Table"]');
          if (btn) {
            const r = btn.getBoundingClientRect();
            setTableSizePicker({ top: r.top, left: r.left, bottom: r.bottom });
          } else {
            // Fallback (e.g. command palette) â€” insert 3Ã—3 directly
            editor.action(
              callCommand(insertTableCommand.key, { row: 3, col: 3 }),
            );
          }
          break;
        }

        case "code":
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const { state } = view;
            const inCodeBlock =
              state.selection.$from.parent.type.name === "code_block";

            if (inCodeBlock) {
              // Exit code block â†’ paragraph
              callCommand(turnIntoTextCommand.key)(ctx);
            } else if (state.selection.empty) {
              // No selection â†’ create code block
              callCommand(createCodeBlockCommand.key)(ctx);
            } else {
              // Has selection â†’ toggle inline code
              callCommand(toggleInlineCodeCommand.key)(ctx);
            }
          });
          break;
      }
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance); setSourceMode is a useCallback with [] deps â€” its identity is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      loading,
      getInstance,
      toggleTheme,
      toggleFocusMode,
      toggleTypewriterMode,
      showToast,
      insertImage,
      doSaveAs,
      attachFromPicker,
      openLinkPopover,
      setTableSizePicker,
    ],
  );

  // --- Table size picker selection ---
  const handleTableSizeSelect = useCallback(
    (rows: number, cols: number) => {
      setTableSizePicker(null);
      if (loading) return;
      const editor = getInstance();
      if (!editor) return;
      editor.action(
        callCommand(insertTableCommand.key, { row: rows, col: cols }),
      );
    },
    [loading, getInstance],
  );

  // --- Get ProseMirror view (for Find & Replace) ---
  const getCmView = useCallback(():
    | import("@codemirror/view").EditorView
    | null => {
    return cmViewRef.current;
  }, []);

  const getEditorView = useCallback(():
    | import("@milkdown/prose/view").EditorView
    | null => {
    if (loading) return null;
    const editor = getInstance();
    if (!editor) return null;
    let view: import("@milkdown/prose/view").EditorView | null = null;
    editor.action((ctx) => {
      view = ctx.get(editorViewCtx);
    });
    return view;
  }, [loading, getInstance]);

  // --- Bullet zoom (Phase 18a) entry/exit points ---
  const exitZoomFully = useCallback(() => {
    const view = getEditorView();
    if (!view) return;
    exitBulletZoom(view);
  }, [getEditorView]);

  const bulletZoomIn = useCallback(() => {
    const view = getEditorView();
    if (!view) return;
    zoomIntoListItemAtCursor(view);
  }, [getEditorView]);

  const bulletZoomOut = useCallback(() => {
    const view = getEditorView();
    if (!view) return;
    zoomOutOneLevel(view);
  }, [getEditorView]);

  const handleZoomAncestorClick = useCallback(
    (pos: number) => {
      const view = getEditorView();
      if (!view) return;
      zoomToPosition(view, pos);
      view.focus();
    },
    [getEditorView],
  );

  // Switching to source mode exits zoom â€” source mode always shows the full
  // file, and the zoom decorations are a WYSIWYG-only rendering concept.
  useEffect(() => {
    if (!sourceMode) return;
    exitZoomFully();
  }, [sourceMode, exitZoomFully]);

  // Opening a different file resets zoom (session-only, per-editor-instance
  // â€” never persisted, never carried from one file to the next).
  useEffect(() => {
    exitZoomFully();
    bulletZoomActiveRef.current = false;
    bulletZoomScrollRef.current = null;
    // exitZoomFully is stable aside from getEditorView's own deps, already
    // covered by its own effect re-run; filePath is the signal we care about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // --- Global-search jump-to-match ---
  //
  // After a search result opens a file we land the cursor on the exact match.
  // The open is async and the editor view applies the new document on a later
  // tick (CodeMirror via a React state -> effect, Milkdown via editor.action),
  // so we cannot jump synchronously. Instead we poll across a few animation
  // frames until the relevant view holds the new content, then jump. We bound
  // the retries so a term that never appears (e.g. only in transformed content)
  // can never spin forever; on exhaustion we simply leave the file open.
  const applySourceJump = useCallback(
    (target: GlobalSearchJumpTarget): boolean => {
      const view = cmViewRef.current;
      if (!view) return false;
      const docLen = view.state.doc.length;
      // The view still shows the previous file until the new content lands.
      // fileOffset is an absolute char offset into the raw file, which equals
      // the CodeMirror doc offset in source mode. Require the doc to be long
      // enough to contain it before trusting the offset.
      if (docLen < target.fileOffset) return false;
      const from = Math.min(Math.max(target.fileOffset, 0), docLen);
      // Select the matched term when it is a plain (non-regex) string we can
      // verify at the offset; otherwise just place the cursor at the start.
      // Search is multi-term AND, so the whole raw query is not a single literal
      // substring at the offset. Locate using the FIRST term only (the matcher
      // is case-insensitive); single-term queries are unaffected.
      let to = from;
      const term = target.query.split(/\s+/).filter(Boolean)[0] ?? target.query;
      if (term) {
        const slice = view.state.doc.sliceString(
          from,
          Math.min(from + term.length, docLen),
        );
        if (slice.toLowerCase() === term.toLowerCase()) {
          to = Math.min(from + term.length, docLen);
        }
      }
      scrollToCmMatch(view, { from, to });
      view.focus();
      return true;
    },
    [],
  );

  const applyWysiwygJump = useCallback(
    (target: GlobalSearchJumpTarget, token: number): boolean => {
      const view = getEditorView();
      if (!view) return false;
      // Tasks-panel rows identify one exact list item: locate it by text,
      // kind and occurrence rather than searching for the first word.
      const itemLoc = target.listItem
        ? findListItemByText(view.state.doc, target.listItem)
        : null;
      let match: { from: number; to: number } | null;
      let term = "";
      if (itemLoc) {
        match = { from: itemLoc.from, to: itemLoc.to };
      } else {
        // Search is multi-term AND; passing the whole raw query as one literal
        // substring would never match the rendered doc. Locate using the FIRST
        // term only (findFirstPmMatch is case-insensitive by default). Single-term
        // queries are unaffected.
        term = target.query.split(/\s+/).filter(Boolean)[0] ?? target.query;
        if (!term) return true; // nothing to locate; opening the file is enough
        // Raw file offsets do not map 1:1 to ProseMirror positions, so re-find
        // the first occurrence of the term in the rendered document and drive
        // the same find decoration FindReplace uses, then scroll it into view.
        match = findFirstPmMatch(view.state.doc, term);
        if (!match) return true; // term not present in rendered content; no jump
      }
      const found = match;
      // Make the target visible: leave bullet zoom if the match lies outside
      // the zoomed subtree, and expand collapsed ancestors. Neither changes
      // the doc, so match positions stay valid.
      let deferScroll = false;
      const zoomRootPos = bulletZoomKey.getState(view.state)?.zoomRootPos;
      if (
        zoomRootPos != null &&
        !isPosInsideSubtree(view.state.doc, zoomRootPos, found.from)
      ) {
        exitZoomFully();
        // handleViewUpdate restores the pre-zoom scroll in a rAF; scroll
        // after it so we are not overwritten.
        deferScroll = true;
      }
      revealPosition(view, found.from);
      if (itemLoc) {
        // Caret on the item's paragraph; no find decoration (it would paint
        // every occurrence of a word elsewhere in the document).
        view.dispatch(
          view.state.tr
            .setMeta(findReplacePluginKey, { query: "", useRegex: false })
            .setSelection(TextSelection.create(view.state.doc, itemLoc.from)),
        );
        view.focus();
      } else {
        view.dispatch(
          view.state.tr.setMeta(findReplacePluginKey, {
            query: term,
            useRegex: false,
            currentIndex: 0,
          }),
        );
      }
      if (deferScroll) {
        // Bail if a newer jump started or the doc changed in the meantime.
        const stillValid = () =>
          token === jumpTokenRef.current &&
          found.to <= view.state.doc.content.size;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (stillValid()) scrollToPmMatch(view, found);
          }),
        );
      } else {
        scrollToPmMatch(view, found);
      }
      return true;
    },
    [getEditorView, exitZoomFully],
  );

  const runPendingJump = useCallback(
    (target: GlobalSearchJumpTarget, attempt: number, token: number) => {
      // A newer result click has started its own jump â€” abandon this loop so it
      // can't yank scroll/selection back to the older target.
      if (token !== jumpTokenRef.current) return;
      const MAX_ATTEMPTS = 30; // ~0.5s at 60fps; well past editor settle time
      const applied = sourceModeRef.current
        ? applySourceJump(target)
        : applyWysiwygJump(target, token);
      if (applied || attempt >= MAX_ATTEMPTS) return;
      requestAnimationFrame(() => runPendingJump(target, attempt + 1, token));
    },
    [applySourceJump, applyWysiwygJump],
  );

  // Shared open+jump handler for both GlobalSearchPanel's onOpenResult and
  // TasksPanel's onOpenTask â€” both hand it the same { line, fileOffset,
  // query } shape, so one implementation serves both features (Phase 18c
  // reuses this exact function rather than duplicating it).
  const handleOpenJumpTarget = useCallback(
    (absPath: string, target: GlobalSearchJumpTarget) => {
      // Each click supersedes any in-flight jump: bump the token and capture it
      // so the rAF loop below bails the instant a later click takes over.
      const token = ++jumpTokenRef.current;
      // Open (or no-op if already open), then poll until the editor view holds
      // the new document and apply the jump. handleSidebarFileClick resolves
      // once content is pushed; the view applies it on a later frame, so we
      // start the rAF poll after the open settles.
      void handleSidebarFileClick(absPath).then(() => {
        requestAnimationFrame(() => runPendingJump(target, 0, token));
      });
    },
    [handleSidebarFileClick, runPendingJump],
  );

  // --- Outline heading click ---
  const handleOutlineHeadingClick = useCallback((heading: HeadingEntry) => {
    if (sourceModeRef.current) {
      // Source mode: find the heading line in the CodeMirror doc and scroll to it
      const view = cmViewRef.current;
      if (!view) return;
      const doc = view.state.doc.toString();
      const lines = doc.split("\n");
      let headingCount = 0;
      let inCodeBlock = false;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^```/.test(line.trimStart())) {
          inCodeBlock = !inCodeBlock;
          continue;
        }
        if (inCodeBlock) continue;
        if (/^#{1,6}\s+/.test(line)) {
          if (headingCount === heading.index) {
            // Scroll CodeMirror to this line
            const lineInfo = view.state.doc.line(i + 1);
            view.dispatch({
              selection: { anchor: lineInfo.from },
              scrollIntoView: true,
            });
            view.focus();
            return;
          }
          headingCount++;
        }
      }
    } else {
      // WYSIWYG mode: find the heading DOM element and scroll to it
      const editorEl = document.querySelector(".editor-wrapper .milkdown");
      if (!editorEl) return;
      const headingEls = editorEl.querySelectorAll("h1, h2, h3, h4, h5, h6");
      const el = headingEls[heading.index] as HTMLElement | undefined;
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }, []);

  // Global keyboard shortcuts â€” single listener instead of 4 separate ones
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.shiftKey) {
        if (e.key === "P") {
          e.preventDefault();
          setCommandPaletteOpen(true);
        } else if (e.key === "O") {
          e.preventDefault();
          setOutlineVisible((v) => !v);
        } else if (e.key === "B") {
          e.preventDefault();
          setSidebarVisible((v) => !v);
        } else if (e.key === "F") {
          // Global search: reveal the sidebar if hidden, then switch the rail
          // into search mode. The panel focuses its input on mount.
          e.preventDefault();
          setSidebarVisible(true);
          setRailMode("search");
        } else if (e.key === "T") {
          // Cross-file Tasks panel (Phase 18c): reveal the sidebar if hidden,
          // then switch the rail into tasks mode. Mirrors the search
          // shortcut above exactly. No collision: verified against this
          // listener, ShortcutsSheet.tsx, TitlebarMenu.tsx, and the Electron
          // menu accelerators in main.ts â€” Ctrl+Shift+T is unused by all.
          e.preventDefault();
          setSidebarVisible(true);
          setRailMode("tasks");
        } else if (e.key === ">") {
          // Ctrl+Shift+. â€” on a US layout, Shift turns "." into ">", so this
          // (not "Shift-.") is the key that actually arrives here.
          e.preventDefault();
          bulletZoomOut();
        }
      } else {
        if (e.key === "f") {
          e.preventDefault();
          setFindReplaceOpen(true);
        } else if (e.key === "/") {
          e.preventDefault();
          setShortcutsOpen((v) => !v);
        } else if (e.key === ",") {
          e.preventDefault();
          setSettingsOpen((v) => !v);
        } else if (e.key === ".") {
          // Ctrl+. â€” zoom into the list item at the cursor. No-op if the
          // cursor isn't inside a list item (bulletZoomIn handles that).
          e.preventDefault();
          bulletZoomIn();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [bulletZoomIn, bulletZoomOut]);

  // --- Command palette commands ---
  const paletteCommands = useMemo<CommandItem[]>(
    () => [
      // Format
      {
        id: "bold",
        label: "Bold",
        shortcut: "Ctrl+B",
        category: "Format",
        keywords: "strong",
      },
      {
        id: "italic",
        label: "Italic",
        shortcut: "Ctrl+I",
        category: "Format",
        keywords: "emphasis",
      },
      { id: "strikethrough", label: "Strikethrough", category: "Format" },
      {
        id: "h1",
        label: "Heading 1",
        category: "Format",
        keywords: "title header",
      },
      {
        id: "h2",
        label: "Heading 2",
        category: "Format",
        keywords: "subtitle header",
      },
      {
        id: "bulletList",
        label: "Bullet List",
        category: "Format",
        keywords: "unordered",
      },
      {
        id: "orderedList",
        label: "Ordered List",
        category: "Format",
        keywords: "numbered",
      },
      {
        id: "taskList",
        label: "Task List",
        category: "Format",
        keywords: "checkbox todo",
      },
      {
        id: "blockquote",
        label: "Blockquote",
        category: "Format",
        keywords: "quote",
      },
      {
        id: "code",
        label: "Code",
        category: "Format",
        keywords: "inline block",
      },
      { id: "table", label: "Table", category: "Format" },
      {
        id: "link",
        label: "Insert Link",
        shortcut: "Ctrl+K",
        category: "Format",
        keywords: "url href",
      },
      { id: "image", label: "Insert Image", category: "Format" },
      {
        id: "attachFile",
        label: "Attach file",
        category: "Format",
        keywords: "attachment document pdf paperclip",
      },
      {
        id: "mermaid",
        label: "Insert Mermaid Diagram",
        category: "Format",
        keywords: "diagram chart flowchart sequence",
      },
      {
        id: "gantt",
        label: "Insert Gantt Chart",
        category: "Format",
        keywords: "gantt chart timeline project schedule task",
      },
      {
        id: "kanban",
        label: "Insert Kanban Board",
        category: "Format",
        keywords: "kanban board column card task",
      },
      // File
      {
        id: "newFile",
        label: "New File",
        shortcut: "Ctrl+N",
        category: "File",
      },
      { id: "open", label: "Open File", shortcut: "Ctrl+O", category: "File" },
      { id: "save", label: "Save", shortcut: "Ctrl+S", category: "File" },
      {
        id: "saveAs",
        label: "Save As",
        shortcut: "Ctrl+Shift+S",
        category: "File",
      },
      {
        id: "exportHtml",
        label: "Export as HTML",
        shortcut: "Ctrl+Shift+E",
        category: "File",
      },
      { id: "exportPdf", label: "Export as PDF", category: "File" },
      // View
      {
        id: "sourceMode",
        label: "Toggle Source Mode",
        category: "View",
        keywords: "markdown code raw",
      },
      {
        id: "focusMode",
        label: "Toggle Focus Mode",
        shortcut: "Ctrl+Shift+F",
        category: "View",
        keywords: "zen distraction free fullscreen",
      },
      {
        id: "typewriterMode",
        label: "Toggle Typewriter Mode",
        category: "View",
        keywords: "center scroll focus writing",
      },
      {
        id: "toggleTheme",
        label: "Toggle Theme",
        category: "View",
        keywords: "dark light mode",
      },
      {
        id: "toggleSidebar",
        label: "Toggle Sidebar",
        shortcut: "Ctrl+Shift+B",
        category: "View",
        keywords: "file tree panel",
      },
      {
        id: "findReplace",
        label: "Find & Replace",
        shortcut: "Ctrl+F",
        category: "View",
        keywords: "search",
      },
      {
        id: "toggleOutline",
        label: "Toggle Outline",
        shortcut: "Ctrl+Shift+O",
        category: "View",
        keywords: "toc table of contents headings",
      },
      {
        id: "toggleTasks",
        label: "Show Tasks",
        shortcut: "Ctrl+Shift+T",
        category: "View",
        keywords: "checklist checkbox todo agenda due label",
      },
      { id: "zoomIn", label: "Zoom In", category: "View" },
      { id: "zoomOut", label: "Zoom Out", category: "View" },
      { id: "resetZoom", label: "Reset Zoom", category: "View" },
      {
        id: "bulletZoomIn",
        label: "Zoom Into Bullet",
        shortcut: "Ctrl+.",
        category: "View",
        keywords: "hoist focus narrow outliner",
      },
      {
        id: "bulletZoomOut",
        label: "Zoom Out One Level",
        shortcut: "Ctrl+Shift+.",
        category: "View",
        keywords: "hoist unfocus outliner",
      },
      // Themes
      {
        id: "cycleTheme",
        label: "Cycle Color Scheme",
        category: "Theme",
        keywords: "theme color style",
      },
      {
        id: "themeDefault",
        label: "Theme: Default",
        category: "Theme",
        keywords: "color scheme original green",
      },
      {
        id: "themeSepia",
        label: "Theme: Sepia",
        category: "Theme",
        keywords: "color scheme warm parchment brown",
      },
      {
        id: "themeNord",
        label: "Theme: Nord",
        category: "Theme",
        keywords: "color scheme arctic ice blue",
      },
      {
        id: "themeRosepine",
        label: "Theme: Rose Pine",
        category: "Theme",
        keywords: "color scheme rose pink purple",
      },
      // Settings
      {
        id: "customizeToolbar",
        label: "Customize Toolbar",
        category: "Settings",
        keywords: "toolbar buttons customize configure",
      },
      {
        id: "spellcheckSettings",
        label: "Spellcheck Languages",
        category: "Settings",
        keywords: "spell check language dictionary",
      },
      {
        id: "openSettings",
        label: "Open Settings",
        shortcut: "Ctrl+,",
        category: "Settings",
        keywords: "preferences options config",
      },
      // Help
      {
        id: "showShortcuts",
        label: "Keyboard Shortcuts",
        shortcut: "Ctrl+/",
        category: "Help",
        keywords: "keys hotkeys bindings",
      },
      {
        id: "showAbout",
        label: "About Pennivo",
        category: "Help",
        keywords: "version info",
      },
    ],
    [],
  );

  // --- Hamburger menu actions ---
  const focusEditor = useCallback(() => {
    if (sourceModeRef.current) {
      // Focus the CodeMirror editor
      const cmEl = document.querySelector(
        ".source-editor-wrapper .cm-content",
      ) as HTMLElement | null;
      cmEl?.focus();
      return;
    }
    if (loading) return;
    const editor = getInstance();
    if (!editor) return;
    editor.action((ctx) => {
      ctx.get(editorViewCtx).focus();
    });
  }, [loading, getInstance]);

  const handleMenuAction = useCallback(
    (action: MenuAction) => {
      switch (action) {
        case "open":
          doOpen();
          break;
        case "save":
          doSave();
          break;
        case "saveAs":
          doSaveAs();
          break;
        case "openHistory":
          setRecoveryModalMode("history");
          setRecoveryModalOpen(true);
          break;
        case "quit":
          platform.close();
          break;
        case "undo":
        case "redo":
        case "cut":
        case "copy":
        case "paste":
        case "selectAll": {
          // Refocus editor first â€” menu click steals focus
          focusEditor();
          queueMicrotask(() => {
            if (action === "paste") {
              doSmartPaste();
            } else {
              document.execCommand(action);
            }
          });
          break;
        }
        case "focusMode":
          toggleFocusMode();
          break;
        case "sourceMode":
          handleAction("sourceMode");
          break;
        case "toggleTheme":
          toggleTheme();
          break;
        case "toggleSidebar":
          setSidebarVisible((v) => !v);
          break;
        case "toggleOutline":
          setOutlineVisible((v) => !v);
          break;
        case "toggleTasks":
          // Mirrors the header icon's toggle semantics, plus forcing the
          // sidebar visible so the command can be invoked even when the
          // sidebar is currently hidden (same as the Ctrl+Shift+T shortcut).
          setSidebarVisible(true);
          setRailMode((m) => (m === "tasks" ? "tree" : "tasks"));
          break;
        case "setFolder":
          handleChooseFolder();
          break;
        case "findReplace":
          setFindReplaceOpen(true);
          break;
        case "newFile":
          doNewFile();
          break;
        case "exportHtml":
          doExportHtml();
          break;
        case "exportPdf":
          doExportPdf();
          break;
        case "clearRecentFiles":
          platform.clearRecentFiles().then(() => loadRecentFiles());
          break;
        case "zoomIn":
          platform.zoomIn();
          break;
        case "zoomOut":
          platform.zoomOut();
          break;
        case "resetZoom":
          platform.resetZoom();
          break;
        case "cycleTheme":
          cycleColorScheme();
          showToast(
            `Theme: ${colorScheme === "default" ? "Sepia" : colorScheme === "sepia" ? "Nord" : colorScheme === "nord" ? "Rose Pine" : "Default"}`,
          );
          break;
        case "themeDefault":
          setColorScheme("default");
          showToast("Theme: Default");
          break;
        case "themeSepia":
          setColorScheme("sepia");
          showToast("Theme: Sepia");
          break;
        case "themeNord":
          setColorScheme("nord");
          showToast("Theme: Nord");
          break;
        case "themeRosepine":
          setColorScheme("rosepine");
          showToast("Theme: Rose Pine");
          break;
        case "customizeToolbar":
          setToolbarCustomizerOpen(true);
          break;
        case "openSettings":
          setSettingsOpen(true);
          break;
        case "showShortcuts":
          setShortcutsOpen(true);
          break;
        case "showAbout":
          setAboutOpen(true);
          break;
        case "spellcheckSettings": {
          // Cycle through common language presets
          (async () => {
            const current = (await platform.getSpellCheckLanguages()) ?? [];
            const presets = [
              ["en-US"],
              ["en-US", "en-GB"],
              ["en-US", "fr"],
              ["en-US", "es"],
              ["en-US", "de"],
            ];
            const currentKey = current.join(",");
            const currentIdx = presets.findIndex(
              (p) => p.join(",") === currentKey,
            );
            const next = presets[(currentIdx + 1) % presets.length];
            await platform.setSpellCheckLanguages(next);
            showToast(`Spellcheck: ${next.join(", ")}`);
          })();
          break;
        }
      }
    },
    // platform is the project-wide stable singleton (getPlatform() returns the same instance)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      doOpen,
      doSave,
      doSaveAs,
      toggleFocusMode,
      toggleTheme,
      focusEditor,
      doSmartPaste,
      loadRecentFiles,
      doNewFile,
      doExportHtml,
      doExportPdf,
      handleChooseFolder,
      handleAction,
      cycleColorScheme,
      setColorScheme,
      colorScheme,
      showToast,
    ],
  );

  // --- Command palette handler ---
  const handleCommandSelect = useCallback(
    (id: string) => {
      setCommandPaletteOpen(false);

      // Table from command palette â†’ insert 3Ã—3 directly (no size picker)
      if (id === "table") {
        if (!loading) {
          const editor = getInstance();
          if (editor)
            editor.action(
              callCommand(insertTableCommand.key, { row: 3, col: 3 }),
            );
        }
        return;
      }

      // Bullet zoom (Phase 18a) â€” distinct from the OS display-zoom ids
      // ("zoomIn"/"zoomOut"/"resetZoom") handled via handleMenuAction below.
      if (id === "bulletZoomIn") {
        bulletZoomIn();
        return;
      }
      if (id === "bulletZoomOut") {
        bulletZoomOut();
        return;
      }

      const toolbarActions: Set<string> = new Set([
        "bold",
        "italic",
        "strikethrough",
        "h1",
        "h2",
        "bulletList",
        "orderedList",
        "taskList",
        "blockquote",
        "link",
        "image",
        "attachFile",
        "mermaid",
        "gantt",
        "kanban",
        "code",
        "focusMode",
        "toggleTheme",
        "sourceMode",
        "typewriterMode",
      ]);

      if (toolbarActions.has(id)) {
        handleAction(id as ToolbarAction);
      } else {
        handleMenuAction(id as MenuAction);
      }
    },
    [
      handleAction,
      handleMenuAction,
      loading,
      getInstance,
      bulletZoomIn,
      bulletZoomOut,
    ],
  );

  const toolbarFormats = (() => {
    const formats = new Set(activeFormats);
    if (focusMode) formats.add("focusMode");
    if (sourceMode) formats.add("sourceMode");
    if (typewriterMode) formats.add("typewriterMode");
    return formats;
  })();

  return (
    <AppShell
      filename={filename}
      isDirty={isDirty}
      wordCount={wordCount}
      charCount={charCount}
      saveStatus={saveStatus}
      showWordCount={showWordCount}
      showStreamingToggle={!!filePath && !sourceMode}
      streamingEnabled={streamingOverrideForDoc ?? false}
      onStreamingToggle={handleStreamingToggle}
      focusMode={focusMode}
      sourceMode={sourceMode}
      typewriterMode={typewriterMode}
      bulletZoomActive={bulletZoomActive}
      onMenuAction={handleMenuAction}
      recentFiles={recentFiles}
      onOpenRecentFile={openRecentFile}
      archiveStatus={archiveStatus}
      onArchiveStatusClick={() => {
        // Open Settings â†’ Recovery â†’ "Where snapshots are stored". Reuses
        // the slice 2 deep-link plumbing.
        setSettingsScrollSection("recovery");
        setHighlightRecoveryRetention(false);
        setSettingsOpen(true);
      }}
      toolbar={
        <Toolbar
          activeFormats={toolbarFormats}
          onAction={handleAction}
          sourceMode={sourceMode}
          visibleActions={toolbarConfig}
          onCustomize={() => setToolbarCustomizerOpen(true)}
        />
      }
      sidebar={
        <Sidebar
          visible={sidebarVisible}
          folderPath={sidebarFolder}
          tree={sortedSidebarTree}
          currentFilePath={filePath}
          onFileClick={handleSidebarFileClick}
          onChooseFolder={handleChooseFolder}
          sortKey={sidebarSort}
          onSortChange={handleSidebarSortChange}
          showEmptyFolders={showEmptyFolders}
          onToggleShowEmptyFolders={handleToggleShowEmptyFolders}
          initialWidth={sidebarWidth ?? undefined}
          onWidthChange={handleSidebarWidthChange}
          onShowInExplorer={handleSidebarShowInExplorer}
          onShowHistory={(_p) => {
            setRecoveryModalMode("history");
            setRecoveryModalOpen(true);
          }}
          onShowTrash={() => {
            setRecoveryModalMode("trash");
            setRecoveryModalOpen(true);
          }}
          trashCount={trashCount}
          onRenameFile={handleSidebarRenameFile}
          onDeleteFile={handleSidebarDeleteFile}
          onGetAssetSummary={(p) => platform.getAssetSummary(p)}
          onMoveFile={handleSidebarMoveFile}
          onCreateFile={handleSidebarCreateFile}
          onCreateFolder={handleSidebarCreateFolder}
          onShowToast={(msg) => showToast(msg)}
          workspaces={workspaceList}
          activeWorkspaceId={activeWorkspaceId}
          onSwitchWorkspace={handleSwitchWorkspace}
          onAddWorkspace={handleAddWorkspace}
          onRemoveWorkspace={handleRemoveWorkspace}
          railMode={railMode}
          onToggleSearch={() =>
            setRailMode((m) => (m === "search" ? "tree" : "search"))
          }
          searchPanel={
            <GlobalSearchPanel
              rootPath={sidebarFolder}
              onSearch={(query: string, options?: SearchOptions) =>
                platform.searchWorkspace(query, options)
              }
              onOpenResult={handleOpenJumpTarget}
              onClose={() => setRailMode("tree")}
            />
          }
          onToggleTasks={() =>
            setRailMode((m) => (m === "tasks" ? "tree" : "tasks"))
          }
          tasksPanel={
            <TasksPanel
              rootPath={sidebarFolder}
              onLoad={() => platform.getWorkspaceTasks()}
              onOpenTask={handleOpenJumpTarget}
              onClose={() => setRailMode("tree")}
              todayIso={formatLocalIsoDate(new Date())}
              reloadSignal={tasksReloadSignal}
              currentFilePath={filePath}
              scope={tasksScope}
              onScopeChange={setTasksScope}
            />
          }
        />
      }
      outline={
        <OutlinePanel
          visible={outlineVisible}
          markdown={outlineMarkdown}
          sourceMode={sourceMode}
          onHeadingClick={handleOutlineHeadingClick}
        />
      }
      findReplace={
        <FindReplace
          visible={findReplaceOpen}
          getView={getEditorView}
          getCmView={getCmView}
          sourceMode={sourceMode}
          onClose={() => setFindReplaceOpen(false)}
        />
      }
    >
      {bulletZoomInfo && !sourceMode && (
        <ZoomBreadcrumb
          ancestors={bulletZoomInfo.ancestors}
          current={bulletZoomInfo.current.text}
          onHome={exitZoomFully}
          onAncestorClick={handleZoomAncestorClick}
        />
      )}
      <div
        className={
          sourceMode ? "editor-pane editor-pane--hidden" : "editor-pane"
        }
      >
        <Editor
          onWordCountChange={setWordCount}
          onCharCountChange={setCharCount}
          onMarkdownChange={handleMarkdownChange}
          onViewUpdate={handleViewUpdate}
          onImagePaste={handleImagePaste}
          getNotePath={getNotePath}
          onNotice={showToast}
          onAttachFiles={attachDroppedFiles}
          recordCompletionDates={recordCompletionDates}
        />
      </div>
      {sourceEverActivated && (
        <div
          className={
            sourceMode
              ? "editor-pane editor-pane--source"
              : "editor-pane editor-pane--hidden"
          }
        >
          <Suspense fallback={null}>
            <LazySourceEditor
              content={sourceContent}
              active={sourceMode}
              typewriterMode={typewriterMode}
              onMarkdownChange={handleMarkdownChange}
              onWordCountChange={setWordCount}
              onCharCountChange={setCharCount}
              onViewReady={(view) => {
                cmViewRef.current = view;
              }}
              onViewDestroy={() => {
                cmViewRef.current = null;
              }}
            />
          </Suspense>
        </div>
      )}
      {showDropZone && (
        <div className="drop-zone-overlay">
          <div className="drop-zone-content">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="12" y1="18" x2="12" y2="12" />
              <polyline points="9 15 12 12 15 15" />
            </svg>
            <span>
              Drop a file onto the note to add it. A Markdown or text file opens
              instead.
            </span>
          </div>
        </div>
      )}
      {imageViewer && (
        <ImageViewer
          key={imageViewer.src}
          src={imageViewer.src}
          alt={imageViewer.alt}
          onClose={closeImageViewer}
          fullScreen={
            platform.platformName === "electron"
              ? {
                  ownedByApp: focusMode,
                  set: platform.setFullScreen,
                  isActive: platform.isFullScreen,
                }
              : undefined
          }
        />
      )}
      <CommandPalette
        visible={commandPaletteOpen}
        commands={paletteCommands}
        onSelect={handleCommandSelect}
        onClose={() => setCommandPaletteOpen(false)}
      />
      <RecoveryModal
        open={recoveryModalOpen}
        mode={recoveryModalMode}
        title={
          recoveryModalMode === "history" && filePath
            ? `History â€” ${extractFilename(filePath)}`
            : recoveryModalMode === "compare-merge" && filePath
              ? `Compare & merge â€” ${extractFilename(filePath)}`
              : undefined
        }
        onModeChange={(m) => setRecoveryModalMode(m)}
        onClose={() => {
          setRecoveryModalOpen(false);
          setCompareMergeSelection(null);
        }}
        onCloseRequest={
          recoveryModalMode === "compare-merge"
            ? () => {
                // Compare-merge mode: route Ã— / overlay-click through the
                // body's discard-confirm guard when one is published. With
                // no published guard (selection unset, etc.) fall through
                // to a plain close.
                const guard = compareMergeCloseGuardRef.current;
                if (guard) guard();
                else {
                  setRecoveryModalOpen(false);
                  setCompareMergeSelection(null);
                }
              }
            : undefined
        }
        onBack={
          recoveryModalMode === "compare-merge"
            ? () => {
                // Esc / back-button: drop back to History but preserve the
                // selection so re-entering Compare reuses the same pair.
                setRecoveryModalMode("history");
              }
            : undefined
        }
      >
        {shouldShowCapBanner(capWarning, {
          capBannerDismissedAt,
          lastCapWarningOverageBytes,
        }) &&
          capWarning &&
          recoveryModalMode !== "compare-merge" && (
            <CapExceededBanner
              warning={capWarning}
              onOpenSettings={() => {
                setRecoveryModalOpen(false);
                setSettingsScrollSection("recovery");
                setHighlightRecoveryRetention(false);
                setSettingsOpen(true);
              }}
              onChangeRules={() => {
                setRecoveryModalOpen(false);
                setSettingsScrollSection("recovery");
                setHighlightRecoveryRetention(true);
                setSettingsOpen(true);
              }}
              onManageManually={() => {
                if (capWarning)
                  void persistCapBannerDismissal(capWarning.overageBytes);
                showToast("We'll wait â€” delete snapshots from the timeline.");
              }}
              onDismiss={() => {
                if (capWarning)
                  void persistCapBannerDismissal(capWarning.overageBytes);
              }}
            />
          )}
        {recoveryModalMode === "history" ? (
          <RecoveryModalWidthMeasurer onWidth={setRecoveryModalWidth}>
            <HistoryView
              filePath={filePath}
              filename={filePath ? extractFilename(filePath) : null}
              currentContent={markdownRef.current ?? ""}
              onOpenFilePath={(p) => openRecentFile(p)}
              onShowToast={(msg, isError) =>
                isError ? showToast(msg) : showToast(msg)
              }
              timelineWidth={recoveryHistoryLayout.timelineWidth}
              timelineCollapsed={recoveryHistoryLayout.timelineCollapsed}
              previewCollapsed={recoveryHistoryLayout.previewCollapsed}
              onLayoutChange={(next) =>
                setRecoveryHistoryLayout((prev) => ({ ...prev, ...next }))
              }
              modalWidth={recoveryModalWidth}
              onEnterCompareMerge={(sel) => {
                setCompareMergeSelection(sel);
                setRecoveryModalMode("compare-merge");
              }}
            />
          </RecoveryModalWidthMeasurer>
        ) : recoveryModalMode === "trash" ? (
          <RecoveryModalWidthMeasurer onWidth={setRecoveryModalWidth}>
            <TrashView
              onShowToast={(msg, isError) =>
                isError ? showToast(msg) : showToast(msg)
              }
              timelineWidth={recoveryHistoryLayout.timelineWidth}
              timelineCollapsed={recoveryHistoryLayout.timelineCollapsed}
              previewCollapsed={recoveryHistoryLayout.previewCollapsed}
              onLayoutChange={(next) =>
                setRecoveryHistoryLayout((prev) => ({ ...prev, ...next }))
              }
              modalWidth={recoveryModalWidth}
              workspaces={workspaceList}
              activeWorkspaceId={activeWorkspaceId}
            />
          </RecoveryModalWidthMeasurer>
        ) : compareMergeSelection && filePath ? (
          <CompareMergeView
            filePath={filePath}
            filename={extractFilename(filePath)}
            selection={compareMergeSelection}
            currentContent={markdownRef.current ?? ""}
            onShowToast={(msg) => showToast(msg)}
            onOpenFilePath={(p) => openRecentFile(p)}
            onClose={() => {
              setRecoveryModalOpen(false);
              setCompareMergeSelection(null);
            }}
            onBack={() => setRecoveryModalMode("history")}
            onAfterReplace={() => {
              if (filePath) void openRecentFile(filePath);
            }}
            closeGuardRef={compareMergeCloseGuardRef}
          />
        ) : (
          <div className="recovery-modal-placeholder">
            <span className="recovery-modal-placeholder-title">
              No comparison selected
            </span>
            <span className="recovery-modal-placeholder-sub">
              Pick two snapshots in History and click Compare &amp; merge to
              open the merge view.
            </span>
          </div>
        )}
      </RecoveryModal>
      {capToastVisible && capWarning && (
        <CapExceededToast
          warning={capWarning}
          onOpenSettings={() => {
            setCapToastVisible(false);
            setSettingsScrollSection("recovery");
            setHighlightRecoveryRetention(false);
            setSettingsOpen(true);
          }}
          onDismiss={() => setCapToastVisible(false)}
        />
      )}
      {attachmentNotice && (
        <AttachmentToast
          notice={attachmentNotice}
          onDismiss={dismissAttachmentNotice}
        />
      )}
      <div className="sr-only" role="status" aria-live="polite">
        {attachAnnouncement}
      </div>
      {externalChangeToast && (
        <ExternalChangeToast
          absolutePath={externalChangeToast.absolutePath}
          variant={externalChangeToast.variant}
          onViewHistory={() => {
            // Open the recovery modal in History mode for the affected
            // file. Note: we don't auto-switch the editor's open file â€”
            // the user might be looking at a different document right now.
            // The History view's `filePath` prop comes from the editor's
            // current path, so the user gets the timeline of whichever file
            // they're presently editing. If they want to inspect the
            // externally-changed file specifically, they open it in the
            // sidebar first.
            setExternalChangeToast(null);
            setRecoveryModalMode("history");
            setRecoveryModalOpen(true);
          }}
          onCompareMerge={() => {
            // Dirty conflict: reconcile the editor's unsaved version (the
            // merge "current"/left side) against the new on-disk version
            // (right = the external snapshot just captured) rather than
            // clobbering. Opens the existing Phase 13a Compare & merge view.
            const snapshotId = externalChangeToast.snapshotId;
            setExternalChangeToast(null);
            if (!snapshotId) return;
            setCompareMergeSelection({ left: "current", right: snapshotId });
            setRecoveryModalMode("compare-merge");
            setRecoveryModalOpen(true);
          }}
          onDismiss={() => setExternalChangeToast(null)}
        />
      )}
      {draftRecovery && (
        <div className="draft-recovery-banner">
          <span>
            Unsaved draft found
            {draftRecovery.filePath
              ? ` for ${extractFilename(draftRecovery.filePath)}`
              : ""}
            . Recover it?
          </span>
          <div className="draft-recovery-actions">
            <button
              className="draft-recovery-btn draft-recovery-btn--primary"
              onClick={handleRecoverDraft}
            >
              Recover
            </button>
            <button className="draft-recovery-btn" onClick={handleDiscardDraft}>
              Discard
            </button>
          </div>
        </div>
      )}
      {updateAvailable && (
        <div className="draft-recovery-banner" role="status" aria-live="polite">
          <span>A new version of Pennivo is ready. Restart to update.</span>
          <div className="draft-recovery-actions">
            <button
              className="draft-recovery-btn draft-recovery-btn--primary"
              onClick={() => platform.installUpdate()}
            >
              Restart Now
            </button>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
      {linkPopover && (
        <LinkPopover
          hasSelection={linkPopover.hasSelection}
          initialText={linkPopover.selectedText}
          anchorRect={linkPopover.anchorRect}
          onConfirm={handleLinkConfirm}
          onCancel={handleLinkCancel}
        />
      )}
      {ganttEditor && (
        <Suspense fallback={null}>
          <LazyGanttEditorPanel
            data={ganttEditor.data}
            anchorRect={ganttEditor.anchorRect}
            onUpdate={handleGanttUpdate}
            onClose={handleGanttClose}
          />
        </Suspense>
      )}
      {kanbanEditor && (
        <Suspense fallback={null}>
          <LazyKanbanEditorPanel
            data={kanbanEditor.data}
            anchorRect={kanbanEditor.anchorRect}
            onUpdate={handleKanbanUpdate}
            onClose={handleKanbanClose}
          />
        </Suspense>
      )}
      {tableToolbarVisible && !sourceMode && (
        <TableToolbar onAction={handleTableAction} />
      )}
      {tableSizePicker && (
        <TableSizePicker
          anchorRect={tableSizePicker}
          onSelect={handleTableSizeSelect}
          onClose={() => setTableSizePicker(null)}
        />
      )}
      {toolbarCustomizerOpen && (
        <Suspense fallback={null}>
          <LazyToolbarCustomizer
            config={toolbarConfig}
            onUpdate={handleToolbarConfigUpdate}
            onClose={() => setToolbarCustomizerOpen(false)}
          />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <LazyAboutDialog
          visible={aboutOpen}
          onClose={() => setAboutOpen(false)}
        />
      </Suspense>
      <Suspense fallback={null}>
        <LazyShortcutsSheet
          visible={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
        />
      </Suspense>
      <Suspense fallback={null}>
        <LazySettingsPanel
          visible={settingsOpen}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsScrollSection(null);
            setHighlightRecoveryRetention(false);
          }}
          typewriterMode={typewriterMode}
          onTypewriterModeChange={(v) => {
            setTypewriterMode(v);
            typewriterModeRef.current = v;
          }}
          onChange={handleSettingsChange}
          scrollToSection={settingsScrollSection}
          highlightRecoveryRetention={highlightRecoveryRetention}
          onShowToast={(msg) => showToast(msg)}
        />
      </Suspense>
    </AppShell>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <MilkdownProvider>
        <AppContent />
      </MilkdownProvider>
    </ErrorBoundary>
  );
}
