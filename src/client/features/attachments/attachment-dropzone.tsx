import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");

/**
 * AttachmentDropzone: drop files anywhere on the ticket panel, or paste them
 * anywhere in it. The whole area gets a dashed accent border while files are dragged over it.
 * Pastes the description editor already handled (inline images) are left alone.
 */
export function AttachmentDropzone({
  onFiles,
  className,
  children,
}: {
  onFiles: (files: File[]) => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const depth = useRef(0);
  const [over, setOver] = useState(false);
  const onFilesRef = useRef(onFiles);
  useEffect(() => {
    onFilesRef.current = onFiles;
  });

  // A window listener, so a paste counts even when nothing focusable in the panel has focus
  // (focus is then on <body>, outside this element).
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (e.defaultPrevented) return;
      const target = e.target instanceof Node ? e.target : null;
      const inside = target !== null && (ref.current?.contains(target) ?? false);
      if (!inside && target !== document.body) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length === 0) return;
      e.preventDefault();
      onFilesRef.current(files);
    }
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  const reset = () => {
    depth.current = 0;
    setOver(false);
  };

  return (
    <div
      ref={ref}
      className={cn("relative", className)}
      // Capture phase: handled here before the editor, so a dropped file never becomes editor
      // content or makes the browser open it.
      onDragEnterCapture={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragOverCapture={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeaveCapture={(e) => {
        if (!hasFiles(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDropCapture={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        reset();
        onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {children}
      {over ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-card border-2 border-dashed border-primary bg-primary/5 text-sm font-medium text-primary backdrop-blur-[1px]"
        >
          Drop files to attach
        </div>
      ) : null}
    </div>
  );
}
