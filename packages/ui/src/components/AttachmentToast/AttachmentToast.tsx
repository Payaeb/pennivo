import { useEffect, useState } from "react";
import "./AttachmentToast.css";
import type { AttachmentNotice } from "../../utils/attachmentNotice";

interface AttachmentToastProps {
  notice: AttachmentNotice;
  onDismiss: () => void;
  /** Auto-dismiss delay in ms. */
  autoDismissMs?: number;
}

/**
 * Toast for an attach that was refused or renamed. Same shape as the
 * cap-exceeded toast: title, message, Dismiss. It closes itself after about
 * eight seconds, and the countdown pauses while the pointer or keyboard focus
 * is on it, so it can be read in full.
 */
export function AttachmentToast({
  notice,
  onDismiss,
  autoDismissMs = 8000,
}: AttachmentToastProps) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const id = setTimeout(onDismiss, autoDismissMs);
    return () => clearTimeout(id);
  }, [paused, onDismiss, autoDismissMs, notice]);

  return (
    <div
      className="attachment-toast"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="attachment-toast-body">
        <div className="attachment-toast-title">{notice.title}</div>
        <div className="attachment-toast-message">{notice.message}</div>
        <div className="attachment-toast-actions">
          <button
            type="button"
            className="attachment-toast-btn"
            onClick={onDismiss}
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
