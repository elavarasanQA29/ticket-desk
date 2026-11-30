/**
 * `@` member picker for Tiptap editors (description + comments). The mention node stores the
 * user id (`attrs.id`) and the name at the time (`attrs.label`); the server reads the ids to
 * notify people.
 */
import Mention from "@tiptap/extension-mention";
import { ReactRenderer } from "@tiptap/react";
import type { MeResponse, Member } from "@shared/schemas";
import { membersQuery } from "@/features/board/queries";
import { queryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";
import { MentionList, type MentionListHandle, type MentionListProps } from "./mention-list";

const MAX_ITEMS = 8;

/** Marks the popup so the ticket panel doesn't treat a click in it as "outside". */
export const MENTION_LIST_ATTR = "data-mention-list";

/** Members whose name or email matches what was typed after `@`. "Me" is left out. */
async function findMembers(query: string): Promise<Member[]> {
  const { members } = await queryClient.query(membersQuery);
  const me = queryClient.getQueryData<MeResponse>(queryKeys.me)?.user.id;
  const q = query.trim().toLowerCase();
  return members
    .filter((m) => m.id !== me)
    .filter((m) => !q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q))
    .slice(0, MAX_ITEMS);
}

export const MemberMention = Mention.configure({
  HTMLAttributes: { class: "mention" },
  suggestion: {
    items: ({ query }) => findMembers(query),
    render: () => {
      let renderer: ReactRenderer<MentionListHandle, MentionListProps> | null = null;
      let unmount: (() => void) | null = null;
      return {
        onStart: (props) => {
          renderer = new ReactRenderer(MentionList, { props, editor: props.editor });
          renderer.element.setAttribute(MENTION_LIST_ATTR, "");
          // Inside the modal ticket panel the body has `pointer-events: none`.
          renderer.element.style.pointerEvents = "auto";
          renderer.element.style.zIndex = "60";
          unmount = props.mount(renderer.element);
        },
        onUpdate: (props) => {
          renderer?.updateProps(props);
        },
        onKeyDown: ({ event }) => renderer?.ref?.onKeyDown(event) ?? false,
        onExit: () => {
          unmount?.();
          renderer?.destroy();
          unmount = null;
          renderer = null;
        },
      };
    },
  },
});
