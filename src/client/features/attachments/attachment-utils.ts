import {
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  type LucideIcon,
} from "lucide-react";
import { previewKind } from "@shared/attachments";
import type { AttachmentDto } from "@shared/schemas";

/** Images, video and audio open in the lightbox. */
export const isViewable = (a: AttachmentDto) => {
  const kind = previewKind(a.contentType);
  return kind === "image" || kind === "video" || kind === "audio";
};

export const downloadUrl = (a: Pick<AttachmentDto, "url">) => `${a.url}?download=1`;

export const FILE_ICONS = {
  pdf: FileText,
  video: FileVideo,
  audio: FileAudio,
  image: FileImage,
  archive: FileArchive,
  text: FileText,
  file: FileIcon,
} satisfies Record<string, LucideIcon>;

export function fileIconKind(a: {
  contentType: string;
  fileName: string;
}): keyof typeof FILE_ICONS {
  const kind = previewKind(a.contentType);
  if (kind !== "file") return kind;
  if (a.contentType.startsWith("image/")) return "image";
  if (/\.(zip|rar|7z|gz|tar)$/i.test(a.fileName)) return "archive";
  if (a.contentType.startsWith("text/")) return "text";
  return "file";
}

/** Browsers call every pasted screenshot "image.png"; give it a findable name. */
export function namePasted(file: File): File {
  if (file.name !== "image.png") return file;
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
  return new File([file], `Screenshot ${stamp}.png`, { type: file.type });
}
