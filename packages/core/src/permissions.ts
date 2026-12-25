// Which web permissions the desktop renderer may be granted. Everything else
// (camera, microphone, geolocation, notifications, HTML fullscreen, media
// keys, MIDI, USB, ...) is refused.
//
// The editor reads the clipboard for image paste (navigator.clipboard.read)
// and writes it for "Copy path" and similar (navigator.clipboard.writeText).
// Full screen in focus mode and the image viewer goes through the window's
// own IPC (setFullScreen), not the HTML fullscreen permission, so it is not
// allowed here.

const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
]);

export function isPermissionAllowed(permission: unknown): boolean {
  return typeof permission === "string" && ALLOWED_PERMISSIONS.has(permission);
}
