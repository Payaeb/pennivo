import type { PennivoPlatform } from "./platform";
import {
  defaultWorkspacePrefs,
  migrateWorkspaces,
  workspaceNameFromPath,
  type Workspace,
  type WorkspacePrefs,
  type WorkspacesState,
} from "@pennivo/core";
import { wrapHtmlWithStyles } from "../utils/exportHtml";

/**
 * Neutral browser fallback platform used when the renderer runs in a plain
 * browser (Chrome UAT, web preview) without Electron preload or Capacitor
 * runtime. Everything degrades gracefully: no-op where possible, localStorage
 * for persistence, warn-and-return for file I/O.
 *
 * This platform is deliberately side-effect-light and never throws — the goal
 * is to make the UI boot cleanly in a browser so we can run visual QA and
 * automated integration tests.
 */

const noop = () => {};

const LS_RECENT_FILES = "pennivo.web.recentFiles";
const LS_SETTINGS = "pennivo.web.settings";
const LS_TOOLBAR_CONFIG = "pennivo.web.toolbarConfig";
const LS_SIDEBAR_FOLDER = "pennivo.web.sidebarFolder";
const LS_WORKSPACES = "pennivo.web.workspaces";
const MAX_RECENT_FILES = 10;

function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function lsSet(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn("[Pennivo:web] localStorage set failed:", err);
  }
}

function warnUnsupported(feature: string): void {
  console.warn(`[Pennivo:web] ${feature} is not available in browser preview.`);
}

/** Browser-safe id generator for new workspaces. */
function webGenerateId(): string {
  // crypto.randomUUID is available in all modern browsers we target.
  return crypto.randomUUID();
}

/**
 * Resolve the current `WorkspacesState` in the browser. Runs the SAME pure
 * `migrateWorkspaces` against the persisted settings + the legacy
 * `pennivo.web.sidebarFolder` so a returning web user gets a single workspace
 * seeded from the folder string they had open. Non-destructive: the legacy
 * `pennivo.web.sidebarFolder` key is never orphaned or deleted.
 */
function readWebWorkspaces(): WorkspacesState {
  const stored = lsGet<WorkspacesState | null>(LS_WORKSPACES, null);
  const settings = lsGet<Record<string, unknown>>(LS_SETTINGS, {});
  const legacyFolder = lsGet<string | null>(LS_SIDEBAR_FOLDER, null);
  // Feed any already-persisted state in via the settings object so the
  // idempotent migration passes it through untouched.
  const raw: Record<string, unknown> = stored
    ? { ...settings, workspaces: stored }
    : settings;
  return migrateWorkspaces(raw, legacyFolder, webGenerateId);
}

export function createWebPlatform(): PennivoPlatform {
  return {
    platformName: "web",

    // Platform info
    platform: "web",
    getPathForFile: () => "",

    // Window controls — no-op in browser
    minimize: noop,
    maximize: noop,
    close: noop,
    setFullScreen: noop,
    isFullScreen: () => Promise.resolve(false),

    // Clipboard / zoom — no-op in browser (browser handles natively)
    paste: noop,
    zoomIn: noop,
    zoomOut: noop,
    resetZoom: noop,

    // External links
    openExternal: (url) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },

    // File I/O — not supported in plain browser
    saveImage: async () => {
      warnUnsupported("saveImage");
      return { relativePath: "", absolutePath: "" };
    },
    pickImage: async () => {
      warnUnsupported("pickImage");
      return null;
    },
    pickAttachment: async () => {
      warnUnsupported("pickAttachment");
      return { ok: false, reason: "not-local" };
    },
    attachFromPath: async () => {
      warnUnsupported("attachFromPath");
      return { ok: false, reason: "not-local" };
    },
    attachFromPaths: async (_notePath, sourcePaths) => {
      warnUnsupported("attachFromPaths");
      return sourcePaths.map(
        () => ({ ok: false, reason: "not-local" }) as const,
      );
    },
    inspectAttachment: async () => {
      warnUnsupported("inspectAttachment");
      return {
        status: "outside",
        leaf: "",
        size: null,
        kind: "File",
        allowed: false,
      };
    },
    revealAttachment: async () => {
      warnUnsupported("revealAttachment");
      return false;
    },
    openAttachment: async () => {
      warnUnsupported("openAttachment");
      return "blocked";
    },
    revealLocalLink: async () => {
      warnUnsupported("revealLocalLink");
      return "refused";
    },
    openFile: async () => {
      warnUnsupported("openFile");
      return null;
    },
    saveFile: async () => {
      warnUnsupported("saveFile");
      return false;
    },
    saveFileAs: async () => {
      warnUnsupported("saveFileAs");
      return null;
    },
    confirmDiscard: async () => {
      // Default to discard so the UI doesn't hang on modal
      return 1;
    },
    setDirty: noop,
    closeAfterSave: noop,

    // Recent files — persisted in localStorage
    getRecentFiles: async () => lsGet<string[]>(LS_RECENT_FILES, []),
    addRecentFile: async (filePath) => {
      const existing = lsGet<string[]>(LS_RECENT_FILES, []);
      const filtered = existing.filter((p) => p !== filePath);
      const updated = [filePath, ...filtered].slice(0, MAX_RECENT_FILES);
      lsSet(LS_RECENT_FILES, updated);
      return updated;
    },
    clearRecentFiles: async () => {
      lsSet(LS_RECENT_FILES, []);
      return [];
    },
    openFilePath: async () => {
      warnUnsupported("openFilePath");
      return null;
    },

    // Export — best-effort via download link
    exportHtml: async (html, title) => {
      const styledHtml = wrapHtmlWithStyles(html, title);
      const fileName = title.replace(/\.md$/i, "") + ".html";
      try {
        const blob = new Blob([styledHtml], { type: "text/html" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return fileName;
      } catch (err) {
        console.error("[Pennivo:web] exportHtml failed:", err);
        return null;
      }
    },
    exportPdf: async (html, title) => {
      // No native PDF in plain browser — fall back to print dialog
      const styledHtml = wrapHtmlWithStyles(html, title, true);
      try {
        const w = window.open("", "_blank");
        if (!w) return null;
        w.document.write(styledHtml);
        w.document.close();
        w.focus();
        w.print();
        return title;
      } catch (err) {
        console.error("[Pennivo:web] exportPdf failed:", err);
        return null;
      }
    },

    // Window title — update document title in browser
    setTitle: (title) => {
      document.title = title;
    },

    // Sidebar — remember folder string in localStorage, no directory reads
    getSidebarFolder: async () => lsGet<string | null>(LS_SIDEBAR_FOLDER, null),
    setSidebarFolder: async (folderPath) => {
      lsSet(LS_SIDEBAR_FOLDER, folderPath);
    },
    chooseSidebarFolder: async () => {
      warnUnsupported("chooseSidebarFolder");
      return null;
    },
    readDirectory: async () => [],
    onSidebarFolderChanged: () => noop,
    setOpenFile: async () => {},
    showItemInFolder: async () => {
      warnUnsupported("showItemInFolder");
      return false;
    },
    moveFile: async () => {
      warnUnsupported("moveFile");
      return { ok: false, reason: "error" as const };
    },

    // Workspaces (Phase 2): persisted in localStorage, migrated on read.
    workspaces: {
      get: async () => readWebWorkspaces(),
      setActive: async (id) => {
        const state = readWebWorkspaces();
        const target = state.workspaces.find((w) => w.id === id) ?? null;
        const next: WorkspacesState = {
          ...state,
          activeWorkspaceId: target ? target.id : null,
        };
        lsSet(LS_WORKSPACES, next);
        return next;
      },
      add: async (rootPath, name) => {
        const state = readWebWorkspaces();
        const id = webGenerateId();
        const workspace: Workspace = {
          id,
          name:
            name && name.length > 0 ? name : workspaceNameFromPath(rootPath),
          rootPath,
        };
        const next: WorkspacesState = {
          workspaces: [...state.workspaces, workspace],
          activeWorkspaceId: state.activeWorkspaceId,
          prefs: { ...state.prefs, [id]: defaultWorkspacePrefs() },
        };
        lsSet(LS_WORKSPACES, next);
        return next;
      },
      remove: async (id) => {
        const state = readWebWorkspaces();
        const remaining = state.workspaces.filter((w) => w.id !== id);
        const prefs = { ...state.prefs };
        delete prefs[id];
        let activeWorkspaceId = state.activeWorkspaceId;
        if (activeWorkspaceId === id) {
          activeWorkspaceId = remaining.length > 0 ? remaining[0].id : null;
        }
        const next: WorkspacesState = {
          workspaces: remaining,
          activeWorkspaceId,
          prefs,
        };
        lsSet(LS_WORKSPACES, next);
        return next;
      },
      setPrefs: async (id, prefs) => {
        const state = readWebWorkspaces();
        const existing = state.prefs[id] ?? defaultWorkspacePrefs();
        const merged: WorkspacePrefs = {
          ...existing,
          ...(prefs as Partial<WorkspacePrefs>),
        };
        const next: WorkspacesState = {
          ...state,
          prefs: { ...state.prefs, [id]: merged },
        };
        lsSet(LS_WORKSPACES, next);
        return next;
      },
    },
    getWorkspaces: async () => readWebWorkspaces(),

    // Global search (Phase 2) — no workspace filesystem to walk in the
    // browser, so return the empty result shape.
    searchWorkspace: async (query) => ({
      query: query.trim(),
      files: [],
      totalMatches: 0,
      capped: false,
    }),

    // Cross-file Tasks panel (Phase 18c, +18c labeled view) — desktop-first
    // per the locked design; no workspace filesystem to walk in the browser.
    getWorkspaceTasks: async () => ({ items: [], labeledItems: [] }),

    // Toolbar config — persisted in localStorage
    getToolbarConfig: async () =>
      lsGet<string[] | null>(LS_TOOLBAR_CONFIG, null),
    setToolbarConfig: async (actions) => {
      lsSet(LS_TOOLBAR_CONFIG, actions);
    },

    // Spellcheck — browser handles natively
    getSpellCheckLanguages: async () => [],
    getAvailableSpellLanguages: async () => [],
    setSpellCheckLanguages: async () => {},
    addWordToDictionary: async () => {},

    // Settings — persisted in localStorage
    getSettings: async () => lsGet<Record<string, unknown>>(LS_SETTINGS, {}),
    setSettings: async (settings) => {
      const existing = lsGet<Record<string, unknown>>(LS_SETTINGS, {});
      lsSet(LS_SETTINGS, { ...existing, ...settings });
    },

    // App info
    getAppInfo: async () => ({ version: "0.0.0-web", name: "Pennivo (web)" }),

    // File-from-OS — not applicable in browser
    getPendingFilePath: () => Promise.resolve(null),
    onFileOpenFromOS: () => noop,
    onPathRefused: () => noop,

    // Auto-update — not applicable in browser
    onUpdateAvailable: () => noop,
    installUpdate: noop,

    // External file import — not supported in plain browser
    pickExternalFile: async () => {
      warnUnsupported("pickExternalFile");
      return null;
    },

    // File management — return empty results, warn on write
    listFiles: async () => [],
    createFile: async () => {
      warnUnsupported("createFile");
      return null;
    },
    getAssetSummary: async () => ({ folders: [], assetCount: 0 }),
    deleteFile: async () => {
      warnUnsupported("deleteFile");
      return false;
    },
    deleteFilePermanently: async () => {
      warnUnsupported("deleteFilePermanently");
      return false;
    },
    renameFile: async () => {
      warnUnsupported("renameFile");
      return null;
    },
    // No real filesystem in browser preview, so sidebar create flows are a
    // desktop-only feature. Warn-and-return-null keeps the interface satisfied.
    createSidebarFile: async () => {
      warnUnsupported("createSidebarFile");
      return null;
    },
    createSidebarFolder: async () => {
      warnUnsupported("createSidebarFolder");
      return null;
    },

    // Snapshot recovery (Phase 13a) — no-op stubs for browser preview.
    snapshot: {
      list: async () => [],
      read: async () => null,
      restore: async () => null,
      getCapStatus: async () => null,
      getStorageUsage: async () => ({ bytes: 0 }),
      openFolder: async () => {
        warnUnsupported("snapshot.openFolder");
        return false;
      },
      clearAll: async () => {
        warnUnsupported("snapshot.clearAll");
        return false;
      },
      onCapExceeded: () => noop,
      onArchiveStatus: () => noop,
      probeArchiveStatus: async () => false,
      onExternalChangeDetected: () => noop,
      saveMerged: async () => null,
    },

    // Trash (Phase 13a) — no-op stubs for browser preview.
    trash: {
      list: async () => [],
      restore: async () => {
        warnUnsupported("trash.restore");
        return null;
      },
      permanentlyDelete: async () => {
        warnUnsupported("trash.permanentlyDelete");
        return false;
      },
      sweep: async () => ({ removedCount: 0 }),
      read: async () => null,
      onCountChanged: () => noop,
    },

    mcp: {
      getAudit: async () => [],
      detectClaude: async () => ({ found: false, path: "", snippet: "" }),
      writeClaudeConfig: async () => {
        warnUnsupported("mcp.writeClaudeConfig");
        return { ok: false, path: "", error: "unsupported" };
      },
      copyConfigSnippet: async () => {
        warnUnsupported("mcp.copyConfigSnippet");
        return "";
      },
    },

    openFolderDialog: async () => {
      warnUnsupported("openFolderDialog");
      return null;
    },

    // Menu events — no native menu in browser
    onMenuPaste: () => noop,
    onMenuOpen: () => noop,
    onMenuSave: () => noop,
    onMenuSaveAs: () => noop,
    onMenuSaveAndClose: () => noop,
    onMenuToggleFocusMode: () => noop,
    onMenuNewFile: () => noop,
    onMenuExportHtml: () => noop,
    onMenuExportPdf: () => noop,
    onMenuOpenHistory: () => noop,
  };
}
