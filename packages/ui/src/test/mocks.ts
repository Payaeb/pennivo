import { vi } from "vitest";

export function createMockPennivoAPI() {
  return {
    platform: "test",
    getPathForFile: vi.fn(() => "/mock/path"),
    minimize: vi.fn(),
    maximize: vi.fn(),
    close: vi.fn(),
    setFullScreen: vi.fn(),
    isFullScreen: vi.fn(async () => false),
    paste: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    resetZoom: vi.fn(),
    openExternal: vi.fn(),

    // File I/O
    saveImage: vi.fn(async () => ({
      relativePath: "img.png",
      absolutePath: "/img.png",
    })),
    pickImage: vi.fn(async () => null),
    pickAttachment: vi.fn(async () => ({
      ok: false as const,
      reason: "canceled" as const,
    })),
    attachFromPath: vi.fn(async () => ({
      ok: false as const,
      reason: "canceled" as const,
    })),
    attachFromPaths: vi.fn(async (_notePath: string, paths: string[]) =>
      paths.map(() => ({
        ok: false as const,
        reason: "canceled" as const,
      })),
    ),
    inspectAttachment: vi.fn(async () => ({
      status: "missing" as const,
      leaf: "",
      size: null,
      kind: "File",
      allowed: false,
    })),
    revealAttachment: vi.fn(async () => false),
    openAttachment: vi.fn(async () => "blocked" as const),
    revealLocalLink: vi.fn(async () => "refused" as const),
    openFile: vi.fn(async () => null),
    saveFile: vi.fn(async () => true),
    saveFileAs: vi.fn(async () => null),
    confirmDiscard: vi.fn(async () => 0),
    setDirty: vi.fn(),
    closeAfterSave: vi.fn(),

    // Recent files
    getRecentFiles: vi.fn(async () => []),
    addRecentFile: vi.fn(async () => []),
    clearRecentFiles: vi.fn(async () => []),
    openFilePath: vi.fn(async () => null),

    // Export
    exportHtml: vi.fn(async () => null),
    exportPdf: vi.fn(async () => null),

    // Window title
    setTitle: vi.fn(),

    // Sidebar
    getSidebarFolder: vi.fn(async () => null),
    setSidebarFolder: vi.fn(async () => undefined),
    chooseSidebarFolder: vi.fn(async () => null),
    readDirectory: vi.fn(async () => []),
    onSidebarFolderChanged: vi.fn(() => () => {}),
    setOpenFile: vi.fn(async () => undefined),
    showItemInFolder: vi.fn(async () => true),
    getAssetSummary: vi.fn(async () => ({ folders: [], assetCount: 0 })),
    deleteFile: vi.fn(async () => true),
    deleteFilePermanently: vi.fn(async () => true),
    renameFile: vi.fn(async (_oldPath: string, newName: string) => newName),
    moveFile: vi.fn(
      async (_srcPath: string, _destDir: string, _overwrite?: boolean) => ({
        ok: true,
        newPath: `${_destDir}/${_srcPath.split("/").pop()}`,
      }),
    ),
    createSidebarFile: vi.fn(
      async (parentDir: string, name: string) =>
        `${parentDir}/${name.endsWith(".md") ? name : `${name}.md`}`,
    ),
    createSidebarFolder: vi.fn(
      async (parentDir: string, name: string) => `${parentDir}/${name}`,
    ),

    // Toolbar config
    getToolbarConfig: vi.fn(async () => null),
    setToolbarConfig: vi.fn(async () => undefined),

    // Spellcheck
    getSpellCheckLanguages: vi.fn(async () => []),
    getAvailableSpellLanguages: vi.fn(async () => []),
    setSpellCheckLanguages: vi.fn(async () => undefined),
    addWordToDictionary: vi.fn(async () => undefined),

    // Workspaces (Phase 2)
    workspaces: {
      get: vi.fn(async () => ({
        workspaces: [],
        activeWorkspaceId: null,
        prefs: {},
      })),
      setActive: vi.fn(async () => ({
        workspaces: [],
        activeWorkspaceId: null,
        prefs: {},
      })),
      add: vi.fn(async () => ({
        workspaces: [],
        activeWorkspaceId: null,
        prefs: {},
      })),
      remove: vi.fn(async () => ({
        workspaces: [],
        activeWorkspaceId: null,
        prefs: {},
      })),
      setPrefs: vi.fn(async () => ({
        workspaces: [],
        activeWorkspaceId: null,
        prefs: {},
      })),
    },

    // Global search (Phase 2)
    searchWorkspace: vi.fn(async (query: string) => ({
      query: query.trim(),
      files: [],
      totalMatches: 0,
      capped: false,
    })),

    // Settings
    getSettings: vi.fn(async () => ({})),
    setSettings: vi.fn(async () => undefined),

    // App info
    getAppInfo: vi.fn(async () => ({ version: "1.0.0", name: "Pennivo" })),

    // File-from-OS
    getPendingFilePath: vi.fn(async () => null),
    onFileOpenFromOS: vi.fn(() => () => {}),
    onPathRefused: vi.fn(() => () => {}),

    // Auto-update
    onUpdateAvailable: vi.fn(() => () => {}),
    installUpdate: vi.fn(),

    // Menu events
    onMenuPaste: vi.fn(() => () => {}),
    onMenuOpen: vi.fn(() => () => {}),
    onMenuSave: vi.fn(() => () => {}),
    onMenuSaveAs: vi.fn(() => () => {}),
    onMenuSaveAndClose: vi.fn(() => () => {}),
    onMenuToggleFocusMode: vi.fn(() => () => {}),
    onMenuNewFile: vi.fn(() => () => {}),
    onMenuExportHtml: vi.fn(() => () => {}),
    onMenuExportPdf: vi.fn(() => () => {}),
    onMenuOpenHistory: vi.fn(() => () => {}),
  };
}

export function createMockEditorView() {
  const dom = document.createElement("div");
  return {
    state: {
      doc: { content: { size: 0 } },
      tr: {
        setMeta: vi.fn().mockReturnThis(),
        doc: { content: { size: 0 } },
      },
      schema: {
        text: vi.fn((t: string) => ({ text: t })),
      },
    },
    dispatch: vi.fn(),
    dom,
    focus: vi.fn(),
    coordsAtPos: vi.fn(() => ({ top: 0, left: 0, bottom: 0, right: 0 })),
  };
}
