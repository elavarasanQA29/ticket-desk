import Image from "@tiptap/extension-image";
import { imageAttachmentId } from "@shared/tiptap";

/**
 * Inline images only point at our own attachments (`/api/attachments/:id/content`). Images pasted
 * as HTML from other sites are dropped instead of loading from a third-party server.
 */
export const AttachmentImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        renderHTML: ({ src }: { src?: unknown }) => (imageAttachmentId(src) ? { src } : {}),
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "img[src]",
        getAttrs: (element) => (imageAttachmentId(element.getAttribute("src")) ? null : false),
      },
    ];
  },
});
