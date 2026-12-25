export const PENNIVO_VERSION = "0.1.0";

export {
  type GanttTask,
  type GanttSection,
  type GanttData,
  generateTaskId,
  createDefaultGanttData,
  parseMermaidGantt,
  ganttDataToMermaid,
} from "./gantt";

export {
  type KanbanCard,
  type KanbanColumn,
  type KanbanData,
  generateCardId,
  createDefaultKanbanData,
  parseKanbanMarkdown,
  kanbanDataToMarkdown,
} from "./kanban";

export {
  type ContextMenuInput,
  type ContextMenuItem,
  buildContextMenu,
} from "./contextMenu";

export {
  type NormalizePlanInput,
  type NormalizePlan,
  planNormalize,
  extractReferencedFolders,
  decodeImageUrlSpaces,
  encodeImageUrlSpaces,
  withoutOtherNotesFolders,
} from "./assetNormalizer";

export {
  type WorkspaceFile,
  type LinkMoveInput,
  type LinkRewriteResult,
  planLinkRewrite,
} from "./linkRewriter";

export {
  REF_DEF_RE,
  INLINE_URL_RE,
  MD_DEST_PATTERN,
  inlineUrlRegex,
  unescapeMdDest,
  escapeMdDestParens,
  segments,
  normalizePosix,
  dirname,
  joinPosix,
  relativeFromDir,
  isRelativeLink,
  splitFragment,
} from "./linkSyntax";

export { type ScanFile, type InboundLink, findInboundLinks } from "./linkScan";

export { type OutlineHeading, extractOutline } from "./outline";

export { suggestFilenameFromContent } from "./filenameSuggest";

export {
  type SearchInputFile,
  type SearchOptions,
  type SearchMatchRange,
  type SearchResultLine,
  type SearchFileResult,
  type SearchResults,
  searchFiles,
} from "./search";

export {
  type Snapshot,
  type SnapshotAuthor,
  type RetentionGranularity,
  type RetentionTier,
  type RetentionPolicy,
  type PruneWarning,
  type PruneResult,
  type StorageDestination,
  type TierDestinationConfig,
  type SnapshotPathSegments,
  type ExternalChangeStatus,
  type ArchiveQueueEntry,
  type RecoverySettings,
  type DiffStyle,
  snapshotPathSegments,
  snapshotFileBasename,
  normalizeAbsolutePath,
  sha1Hex,
  shouldDedupe,
  defaultRetentionPolicy,
  tierForAge,
  prune,
  routeSnapshot,
  detectExternalChange,
  dedupeArchiveQueue,
  defaultRecoverySettings,
  migrateRecoverySettings,
  applyArchiveDefaults,
  type TierAgeUnit,
  tierAgeToMs,
  msToTierAge,
  formatTierAgeRange,
  insertTier,
  removeTier,
  setTierGranularity,
  shouldShowCapBanner,
  type McpAuditEvent,
  type McpWriteMatch,
  MCP_WRITE_TOOLS,
  matchMcpWrite,
  parseAuditLines,
} from "./snapshots";

export {
  type TrashEntry,
  type PickRestorePathOptions,
  trashEntryDirName,
  computeExpiresAtMs,
  findExpired,
  pickRestorePath,
  formatTrashExpiry,
  type MultiSelectInput,
  computeNextSelection,
} from "./trash";

export {
  type Workspace,
  type WorkspacePrefs,
  type WorkspacesState,
  defaultWorkspacePrefs,
  workspaceNameFromPath,
  findWorkspaceForPath,
  trashEntryInWorkspace,
  migrateWorkspaces,
} from "./workspaces";

export {
  type DiffMode,
  type DiffLine,
  type DiffLineKind,
  type DiffHunk,
  type DiffResult,
  computeDiff,
  computeMergeSegments,
  applyMergeResolutions,
  mergeResolution,
  countHunks,
  type MergeChoice,
  type MergeHunk,
  type MergeSegment,
} from "./diff";

export {
  formatDayGroupHeader,
  formatRowTime,
  groupByLocalDay,
} from "./diff/formatTimelineDate";

export { type StableDeferredSplit, splitStableDeferred } from "./streaming";

export {
  type ListItemLocation,
  type TaskItem,
  type LabeledItem,
  type TaskIndex,
  type AgendaBucketKey,
  type AgendaBuckets,
  type MetaToken,
  type MetaTokenDatePart,
  type ParsedListItemText,
  AGENDA_BUCKET_ORDER,
  extractTaskItems,
  extractLabeledItems,
  TASK_LINE_RE,
  buildTaskIndex,
  groupTasksByAgenda,
  addIsoDays,
  scanMetaTokens,
  parseListItemText,
} from "./tasks";
export { isSafeExternalUrl } from "./externalUrl";

export {
  type FontSizeMigrationResult,
  FONT_SIZE_MIGRATION_KEY,
  migrateUnchosenFontSize,
} from "./fontSizeMigration";
export {
  IMAGE_EXTENSIONS,
  hasImageExtension,
  imagePathFromPennivoFileUrl,
} from "./imageFileUrl";
export { isPermissionAllowed } from "./permissions";
export {
  type PathCompareOptions,
  type PathPlatform,
  isAcceptableAbsolutePath,
  normalizePathForCompare,
  isSamePath,
  isInsidePath,
  isSameOrInsidePath,
} from "./pathContainment";
export { isValidTrashId, isValidSnapshotId } from "./storeIds";
export {
  PATH_REFUSED_SAVE_MESSAGE,
  PATH_REFUSED_USE_MESSAGE,
  type PathRefusalAction,
  pathRefusalMessage,
} from "./pathRefusal";
export {
  ATTACHMENTS_SUBFOLDER,
  MAX_ATTACHMENT_BYTES,
  MAX_NOTE_ATTACHMENT_BYTES,
  ATTACHMENT_EXTENSIONS,
  type AttachmentRefusalReason,
  type AttachmentRecord,
  type AttachResult,
  type AttachRefusalInfo,
  type AttachmentStatus,
  type AttachmentInspection,
  type SanitizeResult,
  type ParseHrefResult,
  sanitizeAttachmentName,
  attachmentExtension,
  isAllowedAttachmentName,
  attachmentNameWithSuffix,
  buildAttachmentHref,
  buildAttachmentMarkdown,
  parseAttachmentHref,
  attachmentKindLabel,
  attachmentFolderNameForNote,
  formatAttachmentSize,
  rewriteAttachmentLinks,
  rewriteImageLinks,
  rewriteSaveAsLinks,
  copyAttachmentsPromptText,
  copyAssetsPromptText,
  attachConfirmText,
  type SaveAsAttachmentRewrite,
  type SaveAsResult,
  type ConfirmText,
} from "./attachments";
export {
  ATTACH_TOOLBAR_MIGRATION_KEY,
  insertAttachFileInLayout,
  migrateAttachFileToolbar,
  type AttachToolbarMigrationResult,
} from "./toolbarMigration";
export {
  ZIP_EOCD_SIGNATURE,
  ZIP_CENTRAL_SIGNATURE,
  ZIP_LOCAL_SIGNATURE,
  ZIP_MAX_TAIL_BYTES,
  ZIP_MAX_DIRECTORY_BYTES,
  ZIP_MAX_ENTRIES,
  ZIP_LOCAL_FIXED_BYTES,
  decodeZipName,
  findZipEnd,
  parseZipCentralDirectory,
  zipLocalHeaderLength,
  type ZipFailureReason,
  type ZipFailure,
  type ZipEnd,
  type ZipEntry,
  type ZipEndResult,
  type ZipEntriesResult,
} from "./zipDirectory";
export {
  CONTENT_TYPES_ENTRY,
  attachmentHoverText,
  attachmentNotOpenedText,
  attachmentOpenKind,
  isContentTypesEntryName,
  macroVerdictFromEntries,
  normalizeZipEntryName,
  type AttachmentNotOpenedReason,
  type AttachmentNotOpenedText,
  type AttachmentOpenKind,
  type MacroVerdict,
} from "./attachmentOpen";
export {
  classifyLinkTarget,
  localLinkHoverText,
  localLinkNoticeText,
  type LinkTarget,
  type LocalLinkRevealResult,
} from "./localLink";
