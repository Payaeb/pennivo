// Wording for the "attach a file" toast. Pure functions so every reason can be
// tested. Plain words, no punctuation tricks; a refusal names the file and
// says one fact about why.

import {
  MAX_ATTACHMENT_BYTES,
  MAX_NOTE_ATTACHMENT_BYTES,
  formatAttachmentSize,
  type AttachResult,
} from "@pennivo/core";

export interface AttachmentNotice {
  title: string;
  message: string;
}

const FILE_LIMIT = formatAttachmentSize(MAX_ATTACHMENT_BYTES);
const NOTE_LIMIT = formatAttachmentSize(MAX_NOTE_ATTACHMENT_BYTES);

/** One short, factual reason for the failures that are not about size or type. */
function failureReason(reason: string): string {
  switch (reason) {
    case "copy-failed":
      return "The copy did not finish.";
    case "source-missing":
      return "The file was not found.";
    case "source-not-file":
      return "Only files can be attached, not folders.";
    case "not-local":
      return "The file is not on a local drive.";
    case "invalid-name":
      return "Its name cannot be used.";
    case "invalid-note-path":
      return "The note has to be saved first.";
    case "location-refused":
      return "Pennivo can't use this location.";
    case "unsafe-destination":
      return "The attachments folder next to the note cannot be used.";
    case "too-many-copies":
      return "Too many attached files share that name.";
    default:
      return "Pennivo could not complete the request.";
  }
}

/**
 * The notice for one attach result, or null when nothing should be shown
 * (a plain success, or the user canceled the picker). `fallbackName` is the
 * dropped file's name when the result does not carry one.
 */
export function attachmentNoticeForResult(
  result: AttachResult,
  fallbackName?: string,
): AttachmentNotice | null {
  if (result.ok) {
    const a = result.attachment;
    if (!a.renamed) return null;
    return {
      title: `Attached as ${a.displayName}`,
      message: `A file named ${a.requestedName} was already attached to this note.`,
    };
  }
  if (result.reason === "canceled") return null;

  const name = result.name || fallbackName || "";
  const subject = name || "That file";
  const title = "Not attached";

  switch (result.reason) {
    case "type-not-allowed":
      return {
        title,
        message: `${subject} was not attached. Pennivo attaches documents, images, audio and video only.`,
      };
    case "file-too-large":
      return {
        title,
        message:
          result.size !== undefined
            ? `${subject} is ${formatAttachmentSize(result.size)}. The limit is ${FILE_LIMIT} per file.`
            : `${subject} is over the limit of ${FILE_LIMIT} per file.`,
      };
    case "note-total-exceeded":
      return {
        title,
        message:
          result.noteBytes !== undefined
            ? `This note has ${formatAttachmentSize(result.noteBytes)} of attachments. Adding ${name || "this file"} would pass the ${NOTE_LIMIT} limit.`
            : `Adding ${name || "this file"} would pass the ${NOTE_LIMIT} limit for this note.`,
      };
    default:
      return {
        title,
        message: `${subject} could not be attached. ${failureReason(result.reason)}`,
      };
  }
}

/** One toast for a whole drop: a single notice as is, several folded into one. */
export function summarizeNotices(
  notices: readonly AttachmentNotice[],
): AttachmentNotice | null {
  if (notices.length === 0) return null;
  if (notices.length === 1) return notices[0];
  const shown = notices.slice(0, 3).map((n) => n.message);
  const rest = notices.length - shown.length;
  if (rest > 0) shown.push(`${rest} more need attention.`);
  const allRefusals = notices.every((n) => n.title === "Not attached");
  const allRenames = notices.every((n) => n.title.startsWith("Attached as "));
  return {
    title: allRefusals
      ? `${notices.length} files not attached`
      : allRenames
        ? "Attached with new names"
        : "Some files need attention",
    message: shown.join(" "),
  };
}
