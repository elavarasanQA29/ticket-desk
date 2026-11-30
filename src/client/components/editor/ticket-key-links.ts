import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Extension, type Editor } from "@tiptap/react";
import { findTicketKeys, ticketPath, TICKET_LINK_CLASS } from "@shared/ticket-keys";

type LinkState = { projectKeys: ReadonlySet<string>; decorations: DecorationSet };

const pluginKey = new PluginKey<LinkState>("ticketKeyLinks");

/** Attribute on each link in the editor; holds the ticket key. */
export const TICKET_LINK_ATTR = "data-ticket-link";

function decorate(doc: PMNode, projectKeys: ReadonlySet<string>) {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") return false;
    if (!node.isText || !node.text) return;
    if (node.marks.some((m) => m.type.name === "code" || m.type.name === "link")) return;
    for (const m of findTicketKeys(node.text, projectKeys)) {
      decorations.push(
        Decoration.inline(pos + m.from, pos + m.to, {
          nodeName: "a",
          href: ticketPath(m.key),
          class: TICKET_LINK_CLASS,
          title: `Open ${m.key}`,
          [TICKET_LINK_ATTR]: m.key,
        }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * Shows ticket keys (`WEB-42`) in the editor as links.
 * Decorations only: the document is not changed, so nothing extra is saved.
 * Feed it the project keys with `setTicketLinkProjects`; clicks are handled by the caller.
 */
export const TicketKeyLinks = Extension.create({
  name: "ticketKeyLinks",

  addProseMirrorPlugins() {
    return [
      new Plugin<LinkState>({
        key: pluginKey,
        state: {
          init: () => ({ projectKeys: new Set(), decorations: DecorationSet.empty }),
          apply: (tr, old) => {
            const projectKeys = (tr.getMeta(pluginKey) as ReadonlySet<string> | undefined) ?? null;
            if (projectKeys) return { projectKeys, decorations: decorate(tr.doc, projectKeys) };
            if (!tr.docChanged) return old;
            return { ...old, decorations: decorate(tr.doc, old.projectKeys) };
          },
        },
        props: {
          decorations: (state) => pluginKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});

/** Tells the editor which project keys exist (only those link). */
export function setTicketLinkProjects(editor: Editor, projectKeys: ReadonlySet<string>) {
  if (editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(pluginKey, projectKeys));
}
