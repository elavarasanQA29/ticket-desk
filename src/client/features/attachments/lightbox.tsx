import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useRef, useState, type ComponentProps } from "react";
import { previewKind } from "@shared/attachments";
import type { AttachmentDto } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { downloadUrl } from "./attachment-utils";

const ZOOMS = [1, 1.5, 2, 3, 4];

/**
 * Lightbox: dark overlay, image centred, zoom, ← → between items, download,
 * Esc closes. Video and audio play in it too.
 */
export function Lightbox({
  items,
  index,
  onIndexChange,
}: {
  items: Pick<AttachmentDto, "id" | "url" | "fileName" | "contentType">[];
  /** null = closed */
  index: number | null;
  onIndexChange: (index: number | null) => void;
}) {
  const [zoom, setZoom] = useState(0);
  /** The tile that opened the lightbox gets focus back when it closes. */
  const opener = useRef<HTMLElement | null>(null);
  const item = index === null ? undefined : items[index];
  const kind = item ? previewKind(item.contentType) : null;
  const scale = ZOOMS[zoom] ?? 1;

  const go = (step: number) => {
    if (index === null || items.length < 2) return;
    setZoom(0);
    onIndexChange((index + step + items.length) % items.length);
  };

  return (
    <DialogPrimitive.Root
      open={item !== undefined}
      onOpenChange={(open) => {
        if (!open) {
          setZoom(0);
          onIndexChange(null);
        }
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/90 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col text-white outline-none"
          onOpenAutoFocus={() => {
            opener.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              go(-1);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              go(1);
            }
          }}
        >
          {item ? (
            <>
              <header className="flex h-12 shrink-0 items-center gap-2 px-4">
                <DialogPrimitive.Title className="min-w-0 truncate text-sm font-medium">
                  {item.fileName}
                </DialogPrimitive.Title>
                {items.length > 1 ? (
                  <span className="shrink-0 text-xs text-white/70">
                    {(index ?? 0) + 1} / {items.length}
                  </span>
                ) : null}
                <div className="ml-auto flex items-center gap-1">
                  {kind === "image" ? (
                    <>
                      <LightboxButton
                        label="Zoom out"
                        disabled={zoom === 0}
                        onClick={() => {
                          setZoom((z) => Math.max(0, z - 1));
                        }}
                      >
                        <ZoomOut aria-hidden />
                      </LightboxButton>
                      <span className="w-10 text-center text-xs text-white/70">
                        {Math.round(scale * 100)}%
                      </span>
                      <LightboxButton
                        label="Zoom in"
                        disabled={zoom === ZOOMS.length - 1}
                        onClick={() => {
                          setZoom((z) => Math.min(ZOOMS.length - 1, z + 1));
                        }}
                      >
                        <ZoomIn aria-hidden />
                      </LightboxButton>
                    </>
                  ) : null}
                  <Button
                    asChild
                    variant="ghost"
                    size="icon-sm"
                    className="text-white hover:bg-white/10 hover:text-white"
                  >
                    <a
                      href={item.url.startsWith("blob:") ? item.url : downloadUrl(item)}
                      download={item.fileName}
                      aria-label="Download"
                    >
                      <Download aria-hidden />
                    </a>
                  </Button>
                  <DialogPrimitive.Close asChild>
                    <LightboxButton label="Close (Esc)">
                      <X aria-hidden />
                    </LightboxButton>
                  </DialogPrimitive.Close>
                </div>
              </header>

              <div className="relative flex min-h-0 flex-1 items-center justify-center">
                {items.length > 1 ? (
                  <LightboxButton
                    label="Previous"
                    className="absolute left-3 z-10"
                    onClick={() => {
                      go(-1);
                    }}
                  >
                    <ChevronLeft aria-hidden />
                  </LightboxButton>
                ) : null}

                <div
                  className={
                    scale > 1
                      ? "size-full overflow-auto"
                      : "flex size-full items-center justify-center p-4"
                  }
                >
                  {kind === "image" ? (
                    <img
                      key={item.id}
                      src={item.url}
                      alt={item.fileName}
                      onClick={() => {
                        setZoom((z) => (z === 0 ? 2 : 0));
                      }}
                      className={
                        scale > 1
                          ? "max-w-none cursor-zoom-out"
                          : "max-h-full max-w-full cursor-zoom-in object-contain"
                      }
                      style={scale > 1 ? { width: `${scale * 100}%` } : undefined}
                    />
                  ) : kind === "video" ? (
                    <video
                      key={item.id}
                      src={item.url}
                      controls
                      autoPlay
                      className="max-h-full max-w-full"
                    />
                  ) : (
                    <audio
                      key={item.id}
                      src={item.url}
                      controls
                      autoPlay
                      className="w-96 max-w-full"
                    />
                  )}
                </div>

                {items.length > 1 ? (
                  <LightboxButton
                    label="Next"
                    className="absolute right-3 z-10"
                    onClick={() => {
                      go(1);
                    }}
                  >
                    <ChevronRight aria-hidden />
                  </LightboxButton>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function LightboxButton({
  label,
  className,
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      className={cn("text-white hover:bg-white/10 hover:text-white", className)}
      {...props}
    />
  );
}
