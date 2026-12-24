import { useEffect, useRef, useState } from "react";
import { previewKind } from "@shared/attachments";
import { FILE_ICONS, fileIconKind } from "./attachment-utils";
import { Lightbox } from "./lightbox";

export function LocalAttachmentPreview({ file }: { file: File }) {
  const kind = previewKind(file.type);
  const url = useRef("");
  const image = useRef<HTMLImageElement>(null);
  const pdf = useRef<HTMLAnchorElement>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const Icon = FILE_ICONS[fileIconKind({ contentType: file.type, fileName: file.name })];

  useEffect(() => {
    if (kind === "file") return;
    const src = URL.createObjectURL(file);
    url.current = src;
    if (image.current) image.current.src = src;
    if (pdf.current) pdf.current.href = src;
    return () => {
      URL.revokeObjectURL(src);
    };
  }, [file, kind]);

  const style =
    "grid size-16 shrink-0 place-items-center overflow-hidden rounded-input border bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring";
  const icon = <Icon aria-hidden className="size-6 text-muted-foreground" />;
  const label = `Preview ${file.name}`;
  if (kind === "file") return <span className={style}>{icon}</span>;
  if (kind === "pdf") {
    return (
      <a
        ref={pdf}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${label} in a new tab`}
        className={style}
      >
        {icon}
      </a>
    );
  }
  return (
    <>
      <button
        type="button"
        aria-label={label}
        className={style}
        onClick={() => {
          setOpened(url.current);
        }}
      >
        {kind === "image" ? <img ref={image} alt="" className="size-full object-contain" /> : icon}
      </button>
      {opened && (
        <Lightbox
          items={[{ id: opened, url: opened, fileName: file.name, contentType: file.type }]}
          index={0}
          onIndexChange={() => {
            setOpened(null);
          }}
        />
      )}
    </>
  );
}
