/**
 * Ticket keys (`WEB-42`) inside text become links when the text is shown
 * Nothing is stored; these helpers only read.
 */

/** Project key (2–6 letters, see projectKeySchema) + ticket number. */
const TICKET_KEY = /\b([A-Z]{2,6})-([1-9]\d{0,6})\b/g;

export type TicketKeyMatch = { from: number; to: number; key: string };

export const projectKeyOf = (key: string) => key.slice(0, key.lastIndexOf("-"));

export const ticketPath = (key: string) => `/p/${projectKeyOf(key)}/t/${key}`;

/** Ticket keys in `text` whose project exists. Positions are string offsets. */
export function findTicketKeys(text: string, projectKeys: ReadonlySet<string>): TicketKeyMatch[] {
  const found: TicketKeyMatch[] = [];
  for (const match of text.matchAll(TICKET_KEY)) {
    if (projectKeys.has(match[1] ?? "")) {
      found.push({ from: match.index, to: match.index + match[0].length, key: match[0] });
    }
  }
  return found;
}

/** Class on every ticket key link, used to catch clicks and open the ticket in the app. */
export const TICKET_LINK_CLASS = "ticket-link";

type Mark = { type?: unknown };
type DocNode = { type?: unknown; text?: unknown; marks?: unknown; content?: unknown };

/** Text inside code or an existing link is left alone. */
function skipsLinks(marks: unknown) {
  return Array.isArray(marks) && marks.some((m: Mark) => m.type === "code" || m.type === "link");
}

/**
 * Copy of a Tiptap JSON document where ticket keys in text are wrapped in a `link` mark.
 * Used before rendering saved comments to HTML; the input is not changed.
 */
export function linkTicketKeys(doc: unknown, projectKeys: ReadonlySet<string>): unknown {
  if (projectKeys.size === 0) return doc;

  const splitText = (node: DocNode): unknown[] => {
    const text = node.text as string;
    const matches = findTicketKeys(text, projectKeys);
    if (matches.length === 0) return [node];
    const marks = Array.isArray(node.marks) ? (node.marks as unknown[]) : [];
    const parts: unknown[] = [];
    let at = 0;
    for (const m of matches) {
      if (m.from > at) parts.push({ ...node, text: text.slice(at, m.from) });
      parts.push({
        ...node,
        text: m.key,
        marks: [
          ...marks,
          {
            type: "link",
            attrs: { href: ticketPath(m.key), target: null, rel: null, class: TICKET_LINK_CLASS },
          },
        ],
      });
      at = m.to;
    }
    if (at < text.length) parts.push({ ...node, text: text.slice(at) });
    return parts;
  };

  const walk = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    const node = value as DocNode;
    if (node.type === "codeBlock" || !Array.isArray(node.content)) return node;
    const content = (node.content as unknown[]).flatMap((child) => {
      const c = child as DocNode;
      if (c.type === "text" && typeof c.text === "string" && !skipsLinks(c.marks)) {
        return splitText(c);
      }
      return [walk(child)];
    });
    return { ...node, content };
  };

  return walk(doc);
}
