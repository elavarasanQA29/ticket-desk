import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import {
  EditorContent,
  useEditor,
  useEditorState,
  type Editor,
  type JSONContent,
} from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import {
  Bold,
  Code,
  Heading,
  Italic,
  Link2,
  List,
  ListChecks,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { previewKind } from "@shared/attachments";
import {
  tiptapDocSchema,
  type AttachmentDto,
  type TicketType,
  type TiptapDoc,
} from "@shared/schemas";
import { AttachmentImage } from "@/components/editor/attachment-image";
import { MemberMention } from "@/components/editor/mention";
import {
  setTicketLinkProjects,
  TICKET_LINK_ATTR,
  TicketKeyLinks,
} from "@/components/editor/ticket-key-links";
import { Button } from "@/components/ui/button";
import { namePasted } from "@/features/attachments/attachment-utils";
import { cn } from "@/lib/utils";
import { useOpenTicketKey, useProjectKeys } from "./ticket-links";

const SAVE_DELAY_MS = 800;

/** Queues files for upload; each resolves to the attachment, or null if cancelled. */
export type UploadFiles = (files: File[]) => { id: string; done: Promise<AttachmentDto | null> }[];

const heading = (text: string) => ({
  type: "heading",
  attrs: { level: 3 },
  content: [{ type: "text", text }],
});
const paragraph = { type: "paragraph" };

/** pre-filled when type = Bug and the description is empty. */
const BUG_TEMPLATE: JSONContent = {
  type: "doc",
  content: [
    heading("Steps to reproduce"),
    { type: "orderedList", content: [{ type: "listItem", content: [paragraph] }] },
    heading("Expected result"),
    paragraph,
    heading("Actual result"),
    paragraph,
    heading("Environment (browser/device/build)"),
    paragraph,
  ],
};

/**
 * Description editor (Tiptap). Saves itself a moment after typing stops, and on blur/close.
 * The Bug template is only shown; it is saved once someone edits it, so switching the type to Bug
 * does not create a "description changed" history entry by itself.
 * Mount with `key={ticket.id}`: the content is read once per ticket.
 * If a save is refused because someone else changed the description, the panel passes `conflict`
 * and a banner offers Keep mine / Use theirs; the text stays in the editor meanwhile.
 */
export function DescriptionEditor({
  descriptionJson,
  type,
  onSave,
  onWaitingChange,
  onUploadFiles,
  conflict,
  onKeepMine,
  onUseTheirs,
}: {
  descriptionJson: unknown;
  type: TicketType;
  onSave: (doc: TiptapDoc | null) => void;
  /** Pasted images upload and then show inline; other pasted files just attach. */
  onUploadFiles: UploadFiles;
  /** True while an edit is waiting for the save delay. */
  onWaitingChange: (waiting: boolean) => void;
  /** Set when someone else changed the description while editing (save was refused). */
  conflict: string | null;
  /** Save the editor's text over theirs. */
  onKeepMine: (doc: TiptapDoc | null) => void;
  /** Drop this text and load their version. */
  onUseTheirs: () => void;
}) {
  const hasSaved = descriptionJson !== null;
  const initial = tiptapDocSchema.safeParse(descriptionJson);
  const savedRef = useRef(JSON.stringify(descriptionJson ?? null));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const edited = useRef(false);
  const projectKeys = useProjectKeys();
  const openTicketKey = useOpenTicketKey();
  // Latest callbacks for the editor's event handlers (created once).
  const callbacks = useRef({ onSave, onWaitingChange, onUploadFiles });
  useEffect(() => {
    callbacks.current = { onSave, onWaitingChange, onUploadFiles };
  });
  /** Where each pasted image goes once uploaded, kept in step with later edits. */
  const pendingImages = useRef(new Map<string, number>());
  const wrapperRef = useRef<HTMLDivElement>(null);

  const flush = (editor: Editor, save = callbacks.current.onSave) => {
    clearTimeout(timer.current);
    callbacks.current.onWaitingChange(false);
    if (!edited.current) return;
    const json = editor.isEmpty ? null : editor.getJSON();
    const text = JSON.stringify(json);
    if (text === savedRef.current) return;
    const parsed = json === null ? null : tiptapDocSchema.safeParse(json);
    if (parsed && !parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Couldn't save the description.");
      return;
    }
    savedRef.current = text;
    save(parsed ? parsed.data : null);
  };

  const editor = useEditor({
    // The app renders in the browser only, so the editor can exist on the first render.
    immediatelyRender: true,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
      }),
      Placeholder.configure({ placeholder: "Add a description…" }),
      TaskList,
      TaskItem.configure({ nested: true }),
      AttachmentImage,
      MemberMention,
      TicketKeyLinks,
    ],
    // The shared schema only checks the top level ({ type: "doc" }); the editor owns the rest.
    content: initial.success ? (initial.data as JSONContent) : type === "bug" ? BUG_TEMPLATE : null,
    editorProps: {
      attributes: {
        class: "tiptap-content min-h-24 px-2 py-1.5 outline-none",
        "aria-label": "Description",
        // Esc leaves the editor instead of closing the panel.
        "data-esc-local": "",
      },
      handlePaste: (view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0) return false;
        const images = files.filter((f) => previewKind(f.type) === "image").map(namePasted);
        const others = files.filter((f) => previewKind(f.type) !== "image");
        if (others.length > 0) callbacks.current.onUploadFiles(others);
        const pos = view.state.selection.from;
        for (const upload of callbacks.current.onUploadFiles(images)) {
          pendingImages.current.set(upload.id, pos);
          void upload.done.then((attachment) => {
            const at = pendingImages.current.get(upload.id);
            pendingImages.current.delete(upload.id);
            const e = editorRef.current;
            if (!attachment || at === undefined || !e || e.isDestroyed) return;
            e.chain()
              .insertContentAt(Math.min(at, e.state.doc.content.size), {
                type: "image",
                attrs: { src: attachment.url, alt: attachment.fileName },
              })
              .run();
          });
        }
        return true;
      },
    },
    onTransaction: ({ transaction }) => {
      for (const [id, pos] of pendingImages.current) {
        pendingImages.current.set(id, transaction.mapping.map(pos));
      }
    },
    onUpdate: ({ editor: e }) => {
      edited.current = true;
      callbacks.current.onWaitingChange(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        flush(e);
      }, SAVE_DELAY_MS);
    },
    onBlur: ({ editor: e }) => {
      flush(e);
    },
  });

  const editorRef = useRef<Editor | null>(null);
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // An inline image whose attachment was deleted shows a placeholder instead of a broken icon.
  // `error` does not bubble, so listen in the capture phase.
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    function onError(e: Event) {
      if (!(e.target instanceof HTMLImageElement)) return;
      e.target.dataset.broken = "";
      e.target.alt = "Image removed";
    }
    el.addEventListener("error", onError, true);
    return () => {
      el.removeEventListener("error", onError, true);
    };
  }, []);

  // Save what's pending when the panel closes or moves to another ticket.
  useEffect(() => {
    return () => {
      flush(editor);
    };
  }, [editor]);

  // Type switched to/from Bug while the description is still empty and untouched.
  useEffect(() => {
    if (hasSaved || edited.current) return;
    if (type === "bug" && editor.isEmpty) {
      editor.commands.setContent(BUG_TEMPLATE, { emitUpdate: false });
    } else if (type !== "bug" && !editor.isEmpty) {
      editor.commands.clearContent(false);
    }
  }, [editor, type, hasSaved]);

  // Ticket keys of these projects show as links.
  useEffect(() => {
    setTicketLinkProjects(editor, projectKeys);
  }, [editor, projectKeys]);

  return (
    <div
      ref={wrapperRef}
      // Click on a ticket key link opens it (Ctrl/Cmd+click: new tab).
      onClick={(e) => {
        const link =
          e.target instanceof Element
            ? e.target.closest<HTMLElement>(`[${TICKET_LINK_ATTR}]`)
            : null;
        const key = link?.getAttribute(TICKET_LINK_ATTR);
        if (!key) return;
        e.preventDefault();
        openTicketKey(key, e.ctrlKey || e.metaKey);
      }}
      className="relative rounded-input border border-transparent transition-colors focus-within:border-border hover:border-border"
    >
      {conflict ? (
        <div
          role="alert"
          className="m-1 flex flex-wrap items-center gap-2 rounded-input border border-destructive/40 bg-destructive/10 px-3 py-2"
        >
          <p className="min-w-0 flex-1">{conflict} Your text below has not been saved.</p>
          <Button type="button" size="xs" variant="outline" onClick={onUseTheirs}>
            Use theirs
          </Button>
          <Button
            type="button"
            size="xs"
            onClick={() => {
              // Send exactly what is in the editor now, even if it was "saved" (refused) before.
              edited.current = true;
              savedRef.current = "";
              flush(editor, onKeepMine);
            }}
          >
            Keep mine
          </Button>
        </div>
      ) : null}
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}

function ToolButton({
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
      // Keep the text selection while clicking.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={onClick}
    >
      <Icon aria-hidden />
    </Button>
  );
}

/** Small floating toolbar on text selection: bold, italic, code, link, lists, heading. */
function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      bulletList: e.isActive("bulletList"),
      taskList: e.isActive("taskList"),
      heading: e.isActive("heading"),
      href: e.getAttributes("link").href as unknown,
    }),
  });
  const [linking, setLinking] = useState(false);
  const [href, setHref] = useState("");

  function applyLink() {
    const url = href.trim();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (url) chain.setLink({ href: url }).run();
    else chain.unsetLink().run();
    setLinking(false);
  }

  return (
    <BubbleMenu
      editor={editor}
      options={{
        onHide: () => {
          setLinking(false);
        },
      }}
      className="z-10 flex items-center gap-0.5 rounded-md border bg-popover p-0.5 text-popover-foreground shadow-md"
    >
      {linking ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink();
          }}
        >
          <input
            autoFocus
            aria-label="Link address"
            placeholder="https://…"
            value={href}
            data-esc-local
            onChange={(e) => {
              setHref(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setLinking(false);
                editor.commands.focus();
              }
            }}
            className="h-6 w-48 rounded-sm bg-transparent px-1.5 text-sm outline-none"
          />
          <Button type="submit" size="xs" variant="ghost">
            {href.trim() ? "Save" : "Remove"}
          </Button>
        </form>
      ) : (
        <>
          <ToolButton
            icon={Bold}
            label="Bold"
            active={state.bold}
            onClick={() => editor.chain().focus().toggleBold().run()}
          />
          <ToolButton
            icon={Italic}
            label="Italic"
            active={state.italic}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          />
          <ToolButton
            icon={Code}
            label="Code"
            active={state.code}
            onClick={() => editor.chain().focus().toggleCode().run()}
          />
          <ToolButton
            icon={Link2}
            label="Link"
            active={state.link}
            onClick={() => {
              setHref(typeof state.href === "string" ? state.href : "");
              setLinking(true);
            }}
          />
          <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
          <ToolButton
            icon={List}
            label="Bullet list"
            active={state.bulletList}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          />
          <ToolButton
            icon={ListChecks}
            label="Checklist"
            active={state.taskList}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          />
          <ToolButton
            icon={Heading}
            label="Heading"
            active={state.heading}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          />
        </>
      )}
    </BubbleMenu>
  );
}
