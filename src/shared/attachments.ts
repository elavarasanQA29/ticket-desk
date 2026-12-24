/** Attachment rules shared by the server and the client. */

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** Max files picked, dropped or pasted in one go. The server takes one file per request. */
export const MAX_FILES_PER_UPLOAD = 20;
/** Types an API key may attach as bug evidence (POST /api/v1/tickets/:key/attachments). */
export const BUG_EVIDENCE_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "video/webm",
  "video/mp4",
];
export const FILE_TOO_LARGE_MESSAGE = "That file is over 25 MB. Try compressing it.";

export type PreviewKind = "image" | "pdf" | "video" | "audio" | "file";

// Only these open in the browser. Everything else (HTML, SVG, XML, scripts, unknown types) is
// always served as a download, so an uploaded file can never run in our origin.
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/ogg", "video/quicktime"]);
const AUDIO_TYPES = new Set([
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
  "audio/flac",
]);

export function previewKind(contentType: string): PreviewKind {
  const type = contentType.toLowerCase();
  if (IMAGE_TYPES.has(type)) return "image";
  if (type === "application/pdf") return "pdf";
  if (VIDEO_TYPES.has(type)) return "video";
  if (AUDIO_TYPES.has(type)) return "audio";
  return "file";
}

/** "1.4 MB" */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
