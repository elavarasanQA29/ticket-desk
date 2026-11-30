import StarterKit from "@tiptap/starter-kit";
import { AttachmentImage } from "@/components/editor/attachment-image";
import { MemberMention } from "@/components/editor/mention";

/** Extensions of a comment body. Also used to render saved comments. */
export const commentExtensions = [
  StarterKit.configure({
    heading: false,
    horizontalRule: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
  }),
  AttachmentImage,
  MemberMention,
];
