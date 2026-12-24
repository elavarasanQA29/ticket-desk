import { mergeAttributes } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { AttachmentImage } from "@/components/editor/attachment-image";
import { MemberMention } from "@/components/editor/mention";

const textExtensions = [
  StarterKit.configure({
    heading: false,
    horizontalRule: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
  }),
  MemberMention,
];

/** Extensions of a comment body in the editor. */
export const commentExtensions = [...textExtensions, AttachmentImage];

/** The same, to render saved comments: images are buttons that open the lightbox. */
export const savedCommentExtensions = [
  ...textExtensions,
  AttachmentImage.extend({
    renderHTML({ HTMLAttributes }) {
      const alt: unknown = HTMLAttributes.alt;
      return [
        "img",
        mergeAttributes(HTMLAttributes, {
          role: "button",
          tabindex: "0",
          "aria-label": `Preview ${typeof alt === "string" && alt ? alt : "image"}`,
          class:
            "cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        }),
      ];
    },
  }),
];
