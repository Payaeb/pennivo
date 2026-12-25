// Strict formats for the two ids the renderer sends back to the main process.
// Both are used to build a path inside a store folder, so anything that is not
// exactly the shape the stores produce is refused before any file call.
//
// - trash id: `<sha1 hex, 40 lowercase>-<deletedAtMs>` (see trashEntryDirName)
// - snapshot id: the ISO timestamp with `:` and `.` turned into `-`, e.g.
//   `2024-05-05T18-30-22-123Z` (see snapshotFileBasename)

const TRASH_ID_RE = /^[0-9a-f]{40}-[0-9]{1,16}$/;
const SNAPSHOT_ID_RE =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z$/;

export function isValidTrashId(id: unknown): id is string {
  return typeof id === "string" && TRASH_ID_RE.test(id);
}

export function isValidSnapshotId(id: unknown): id is string {
  return typeof id === "string" && SNAPSHOT_ID_RE.test(id);
}
