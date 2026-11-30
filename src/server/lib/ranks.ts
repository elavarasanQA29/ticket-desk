import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

/** Ranks longer than this trigger a re-balance of the column so keys stay short. */
const MAX_RANK_LENGTH = 50;

/**
 * Rank between two neighbours (null = open end). Returns null when the neighbours can't be used
 * as-is — equal, out of order, or the result would be too long — and the column needs a re-balance.
 * Throws if a rank is not a valid fractional-indexing key.
 */
export function rankBetween(before: string | null, after: string | null): string | null {
  if (before !== null && after !== null && before >= after) return null;
  const rank = generateKeyBetween(before, after);
  return rank.length > MAX_RANK_LENGTH ? null : rank;
}

/** Rank for a new card at the bottom of a column. */
export function rankAtEnd(lastRank: string | null): string {
  return generateKeyBetween(lastRank, null);
}

type Ranked = { id: string; rank: string };

/**
 * Re-balance a column and place one card in it.
 * `column` = the other cards, sorted by (rank, number). The moving card goes right after the last
 * card whose rank is <= `before` (or at the top when `before` is null), which matches what the
 * client saw. Returns fresh, evenly spaced ranks for every card, including the moving one.
 */
export function rebalance(column: Ranked[], movingId: string, before: string | null): Ranked[] {
  const position = before === null ? 0 : column.filter((c) => c.rank <= before).length;
  const ids = column.map((c) => c.id);
  ids.splice(position, 0, movingId);
  const ranks = generateNKeysBetween(null, null, ids.length);
  return ids.map((id, i) => ({ id, rank: ranks[i] ?? "" }));
}
