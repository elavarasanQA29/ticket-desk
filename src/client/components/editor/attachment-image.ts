import Image from "@tiptap/extension-image";

/**
 * Inline images only point at our own attachments (`/api/attachments/:id/content`). Images pasted
 * as HTML from other sites are dropped instead of loading from a third-party server.
 */
export const AttachmentImage = Image.extend({
  parseHTML() {
    return [{ tag: 'img[src^="/api/attachments/"]' }];
  },
});
