/**
 * One-time addition of the Attach file button to a saved toolbar layout.
 *
 * Versions up to 1.7.1 saved custom toolbar layouts without `attachFile`, so
 * the new button never showed for people who had customized the toolbar. The
 * first launch after updating inserts it once (right after Image, else at the
 * end) and records a marker in settings. After that the layout is never
 * touched again, so a person who removes the button keeps it removed. The
 * marker is also recorded when there is no saved layout (the default layout
 * already has the button), so a later removal sticks too.
 */

/** Settings key recording that the one-time addition has run. */
export const ATTACH_TOOLBAR_MIGRATION_KEY = "attachFileToolbarAdded";

const ATTACH_ACTION = "attachFile";
const AFTER_ACTION = "image";

export interface AttachToolbarMigrationResult {
  /** The layout to use (the input when nothing changed, or null when none). */
  layout: string[] | null;
  layoutChanged: boolean;
  settings: Record<string, unknown>;
  settingsChanged: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((s) => typeof s === "string");
}

/** Insert `attachFile` after `image`, else at the end. Never duplicates. */
export function insertAttachFileInLayout(layout: readonly string[]): string[] {
  if (layout.includes(ATTACH_ACTION)) return [...layout];
  const at = layout.indexOf(AFTER_ACTION);
  if (at < 0) return [...layout, ATTACH_ACTION];
  return [...layout.slice(0, at + 1), ATTACH_ACTION, ...layout.slice(at + 1)];
}

/**
 * Pure decision logic. Only the boolean `true` counts as a present marker.
 *  - marker present: nothing changes
 *  - marker absent: set it; if the saved layout is a list without
 *    `attachFile`, insert it once
 *  - no saved layout (null or not a list): only the marker is set
 */
export function migrateAttachFileToolbar(
  layout: unknown,
  settings: unknown,
): AttachToolbarMigrationResult {
  const base = isPlainObject(settings) ? settings : {};
  const savedLayout = isStringArray(layout) ? layout : null;
  if (base[ATTACH_TOOLBAR_MIGRATION_KEY] === true) {
    return {
      layout: savedLayout,
      layoutChanged: false,
      settings: base,
      settingsChanged: false,
    };
  }
  const next = insertAttachFileInLayoutIfSaved(savedLayout);
  return {
    layout: next,
    layoutChanged:
      savedLayout !== null &&
      next !== null &&
      next.length !== savedLayout.length,
    settings: { ...base, [ATTACH_TOOLBAR_MIGRATION_KEY]: true },
    settingsChanged: true,
  };
}

function insertAttachFileInLayoutIfSaved(
  layout: string[] | null,
): string[] | null {
  return layout === null ? null : insertAttachFileInLayout(layout);
}
