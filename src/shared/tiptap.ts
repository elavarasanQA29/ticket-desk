/** Helpers for Tiptap JSON documents, used by both client and server. */

import type { TiptapDoc } from "./schemas";

type Node = { type?: unknown; text?: unknown; content?: unknown; attrs?: unknown };

const BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "listItem",
  "taskItem",
  "horizontalRule",
]);

/**
 * Plain-text copy of a Tiptap document (stored as `description_text` / `body_text` for search).
 * Block nodes are separated by new lines; mention nodes contribute `@label`.
 */
export function tiptapToText(doc: unknown): string {
  const parts: string[] = [];

  const walk = (value: unknown) => {
    if (typeof value !== "object" || value === null) return;
    const node = value as Node & { attrs?: { label?: unknown } };
    if (typeof node.text === "string") parts.push(node.text);
    if (node.type === "mention" && typeof node.attrs?.label === "string") {
      parts.push(`@${node.attrs.label}`);
    }
    if (node.type === "hardBreak") parts.push("\n");
    if (Array.isArray(node.content)) node.content.forEach(walk);
    if (typeof node.type === "string" && BLOCK_TYPES.has(node.type)) parts.push("\n");
  };
  walk(doc);

  return parts
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Plain text as a Tiptap document, one paragraph per line; `null` if the text is blank. */
export function textToTiptap(text: string): TiptapDoc | null {
  if (!text.trim()) return null;
  return {
    type: "doc",
    content: text
      .split(/\r?\n/)
      .map((line) =>
        line
          ? { type: "paragraph", content: [{ type: "text", text: line }] }
          : { type: "paragraph" },
      ),
  };
}

/** Walk every node of a Tiptap document. */
function eachNode(doc: unknown, visit: (node: { type?: unknown; attrs?: unknown }) => void) {
  const walk = (value: unknown) => {
    if (typeof value !== "object" || value === null) return;
    const node = value as Node & { attrs?: unknown };
    visit(node);
    if (Array.isArray(node.content)) node.content.forEach(walk);
  };
  walk(doc);
}

/** User ids of the `mention` nodes in a document, de-duplicated, in order of appearance. */
export function mentionIds(doc: unknown): string[] {
  const ids = new Set<string>();
  eachNode(doc, (node) => {
    if (node.type !== "mention") return;
    const id = (node.attrs as { id?: unknown } | undefined)?.id;
    if (typeof id === "string" && id.length > 0 && id.length <= 64) ids.add(id);
  });
  return [...ids];
}

const ATTACHMENT_SRC = /^\/api\/attachments\/([A-Za-z0-9_-]{1,64})\/content$/;

export function imageAttachmentId(src: unknown): string | undefined {
  return typeof src === "string" ? ATTACHMENT_SRC.exec(src)?.[1] : undefined;
}

function inlineImageSrc(node: Node): unknown {
  return (node.attrs as { src?: unknown } | null | undefined)?.src;
}

function isForeignImage(node: Node): boolean {
  return node.type === "image" && !imageAttachmentId(inlineImageSrc(node));
}

/** Attachment ids of the inline images (`/api/attachments/:id/content`) in a document. */
export function imageAttachmentIds(doc: unknown): string[] {
  const ids = new Set<string>();
  eachNode(doc, (node) => {
    if (node.type !== "image") return;
    const id = imageAttachmentId(inlineImageSrc(node));
    if (id) ids.add(id);
  });
  return [...ids];
}

/** True if an image node points anywhere but our own attachments (e.g. a third-party server). */
export function hasForeignImage(doc: unknown): boolean {
  let foreign = false;
  eachNode(doc, (node) => {
    if (isForeignImage(node)) foreign = true;
  });
  return foreign;
}

/** Replace images from older descriptions with a blank block the editor can still edit. */
export function removeForeignImages(doc: unknown): unknown {
  if (typeof doc !== "object" || doc === null) return doc;
  const node = doc as Node;
  if (isForeignImage(node)) return { type: "paragraph" };
  if (!Array.isArray(node.content)) return node;
  return { ...node, content: node.content.map(removeForeignImages) };
}
