import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState, type JSONContent } from "@tiptap/react";
import { Bold, Code, Italic, List, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { previewKind } from "@shared/attachments";
import { tiptapDocSchema, type TiptapDoc } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { namePasted } from "@/features/attachments/attachment-utils";
import { uploadFiles, type UploadTarget } from "@/features/attachments/upload-queue";
import { cn } from "@/lib/utils";
import { commentExtensions } from "./comment-extensions";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function readDraft(key: string): unknown {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? null : JSON.parse(stored);
  } catch {
    return null;
  }
}

/**
 * Comment composer / editor: Tiptap with a small toolbar, `@` mentions and pasted images (they
 * upload to the ticket and show inline). Ctrl/Cmd+Enter sends; Esc cancels an edit.
 */
export function CommentEditor({
  target,
  commentId,
  initial,
  draftKey,
  submitLabel,
  autoFocus = false,
  onSubmit,
  onCancel,
}: {
  target: UploadTarget;
  /** Set when editing a saved comment: pasted images are linked to it straight away. */
  commentId?: string;
  initial?: unknown;
  draftKey?: string;
  submitLabel: string;
  autoFocus?: boolean;
  /** Return true to clear the editor (the composer), false to keep it. */
  onSubmit: (doc: TiptapDoc) => boolean;
  onCancel?: () => void;
}) {
  const [uploading, setUploading] = useState(0);
  const [initialContent] = useState(() => {
    const parsed = tiptapDocSchema.safeParse(draftKey ? readDraft(draftKey) : initial);
    return parsed.success ? (parsed.data as JSONContent) : null;
  });
  // Latest handlers for the editor's key handler (the editor is created once).
  const actions = useRef<{ submit: () => void; onCancel?: () => void }>({
    submit: () => undefined,
    onCancel,
  });

  const editor = useEditor({
    // The app renders in the browser only, so the editor can exist on the first render.
    immediatelyRender: true,
    extensions: [
      ...commentExtensions,
      Placeholder.configure({ placeholder: "Write a comment… Type @ to mention someone." }),
    ],
    content: initialContent,
    autofocus: autoFocus ? "end" : false,
    onUpdate: ({ editor }) => {
      if (!draftKey) return;
      try {
        if (editor.isEmpty) localStorage.removeItem(draftKey);
        else localStorage.setItem(draftKey, JSON.stringify(editor.getJSON()));
      } catch {
        // The composer still works if browser storage is unavailable or full.
      }
    },
    editorProps: {
      attributes: {
        class: "tiptap-content max-h-72 min-h-16 overflow-y-auto px-3 py-2 outline-none",
        "aria-label": commentId ? "Edit comment" : "Write a comment",
        // Esc belongs to the editor (cancel an edit), not the panel.
        "data-esc-local": "",
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          actions.current.submit();
          return true;
        }
        if (event.key === "Escape" && actions.current.onCancel) {
          actions.current.onCancel();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0) return false;
        const images = files.filter((f) => previewKind(f.type) === "image").map(namePasted);
        const others = files.filter((f) => previewKind(f.type) !== "image");
        // Other files just attach to the ticket.
        if (others.length > 0) uploadFiles(target, others);
        for (const upload of uploadFiles(target, images, { commentId })) {
          setUploading((n) => n + 1);
          void upload.done.then((attachment) => {
            setUploading((n) => n - 1);
            const e = editorRef.current;
            if (!attachment || e.isDestroyed) return;
            e.chain()
              .focus()
              .insertContent({
                type: "image",
                attrs: { src: attachment.url, alt: attachment.fileName },
              })
              .run();
          });
        }
        return true;
      },
    },
  });
  const editorRef = useRef(editor);
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      empty: e.isEmpty,
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      code: e.isActive("code"),
      bulletList: e.isActive("bulletList"),
    }),
  });
  const canSubmit = !state.empty && uploading === 0;

  const submit = () => {
    if (!canSubmit) return;
    const parsed = tiptapDocSchema.safeParse(editor.getJSON());
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Couldn't send the comment.");
      return;
    }
    if (onSubmit(parsed.data)) editor.commands.clearContent();
  };
  useEffect(() => {
    actions.current = { submit, onCancel };
  });

  return (
    <div className="rounded-input border bg-surface focus-within:ring-2 focus-within:ring-ring">
      <EditorContent editor={editor} />
      <div className="flex items-center gap-0.5 border-t px-1.5 py-1">
        <MiniButton
          icon={Bold}
          label="Bold"
          active={state.bold}
          onClick={() => editor.chain().focus().toggleBold().run()}
        />
        <MiniButton
          icon={Italic}
          label="Italic"
          active={state.italic}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        />
        <MiniButton
          icon={Code}
          label="Code"
          active={state.code}
          onClick={() => editor.chain().focus().toggleCode().run()}
        />
        <MiniButton
          icon={List}
          label="Bullet list"
          active={state.bulletList}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        />
        <span className="ml-auto flex items-center gap-1.5">
          {uploading > 0 ? (
            <span className="text-xs text-muted-foreground" role="status">
              Uploading image…
            </span>
          ) : (
            <kbd className="hidden font-mono text-xs text-muted-foreground sm:inline">
              {isMac ? "⌘" : "Ctrl"}+Enter
            </kbd>
          )}
          {onCancel ? (
            <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          <Button type="button" size="xs" disabled={!canSubmit} onClick={submit}>
            {submitLabel}
          </Button>
        </span>
      </div>
    </div>
  );
}

function MiniButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(active && "bg-accent text-accent-foreground")}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={onClick}
    >
      <Icon aria-hidden />
    </Button>
  );
}
