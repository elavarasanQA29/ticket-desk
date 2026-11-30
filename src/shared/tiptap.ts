/** Helpers for Tiptap JSON documents, used by both client and server. */

type Node = { type?: unknown; text?: unknown; content?: unknown };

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

const ATTACHMENT_SRC = /^\/api\/attachments\/([^/?#]{1,64})\/content$/;

/** Attachment ids of the inline images (`/api/attachments/:id/content`) in a document. */
export function imageAttachmentIds(doc: unknown): string[] {
  const ids = new Set<string>();
  eachNode(doc, (node) => {
    if (node.type !== "image") return;
    const src = (node.attrs as { src?: unknown } | undefined)?.src;
    const match = typeof src === "string" ? ATTACHMENT_SRC.exec(src) : null;
    if (match?.[1]) ids.add(match[1]);
  });
  return [...ids];
}

/** True if an image node points anywhere but our own attachments (e.g. a third-party server). */
export function hasForeignImage(doc: unknown): boolean {
  let foreign = false;
  eachNode(doc, (node) => {
    if (node.type !== "image") return;
    const src = (node.attrs as { src?: unknown } | undefined)?.src;
    if (typeof src !== "string" || !ATTACHMENT_SRC.test(src)) foreign = true;
  });
  return foreign;
}
