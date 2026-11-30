/** Words too common to say two titles are about the same thing. */
const STOP_WORDS = new Set(
  (
    "the and for with when not does doesn't from this that into after before are was can " +
    "cannot can't should have has but all any out our you its add new fix make use"
  ).split(" "),
);

const MAX_KEYWORDS = 8;

/** Lower-case words of 3+ letters, without stop words, unique. */
function words(text: string): string[] {
  const all = text.toLowerCase().match(/[\p{L}\p{N}']{3,}/gu) ?? [];
  const keep = all.map((w) => w.replace(/'s$/, "")).filter((w) => !STOP_WORDS.has(w));
  return [...new Set(keep)];
}

/** The words of a new title worth searching for (at most 8). */
export function titleKeywords(text: string): string[] {
  return words(text).slice(0, MAX_KEYWORDS);
}

/** "crash" matches "crashes", "button" matches "buttons". */
const wordMatches = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/**
 * How many of `keywords` appear in `title`, or 0 when that is too few to count as similar.
 * Needs at least 2 matching words, and at least half of the keywords.
 */
export function similarityScore(keywords: string[], title: string): number {
  if (keywords.length < 2) return 0;
  const inTitle = words(title);
  const matched = keywords.filter((k) => inTitle.some((w) => wordMatches(k, w))).length;
  return matched >= Math.max(2, Math.ceil(keywords.length / 2)) ? matched : 0;
}
