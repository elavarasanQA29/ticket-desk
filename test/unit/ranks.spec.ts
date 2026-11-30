import { expect, test } from "@playwright/test";
import { rankAtEnd, rankBetween, rebalance } from "../../src/server/lib/ranks";

const isSorted = (ranks: string[]) => ranks.every((r, i) => i === 0 || (ranks[i - 1] ?? "") < r);

test.describe("rankBetween", () => {
  test("returns a rank strictly between two neighbours", () => {
    const a = rankAtEnd(null);
    const b = rankAtEnd(a);
    const mid = rankBetween(a, b);
    expect(mid).not.toBeNull();
    expect(isSorted([a, mid ?? "", b])).toBe(true);
  });

  test("handles open ends", () => {
    const a = rankAtEnd(null);
    expect((rankBetween(null, a) ?? "") < a).toBe(true);
    expect((rankBetween(a, null) ?? "") > a).toBe(true);
  });

  test("asks for a re-balance when neighbours collide or are out of order", () => {
    const a = rankAtEnd(null);
    const b = rankAtEnd(a);
    expect(rankBetween(a, a)).toBeNull();
    expect(rankBetween(b, a)).toBeNull();
  });

  test("asks for a re-balance when ranks grow too long", () => {
    let low = rankAtEnd(null);
    const high = rankAtEnd(low);
    let next = rankBetween(low, high);
    for (let i = 0; i < 500 && next !== null; i++) {
      low = next;
      next = rankBetween(low, high);
    }
    expect(next).toBeNull();
  });

  test("throws on keys that are not fractional-indexing ranks", () => {
    expect(() => rankBetween("!!", null)).toThrow();
  });
});

test.describe("rebalance", () => {
  const col = [
    { id: "A", rank: "a0" },
    { id: "B", rank: "a0" }, // collision with A
    { id: "C", rank: "a1" },
  ];

  test("places the moving card after the last card with rank <= before, with fresh sorted ranks", () => {
    const result = rebalance(col, "M", "a0");
    expect(result.map((r) => r.id)).toEqual(["A", "B", "M", "C"]);
    expect(isSorted(result.map((r) => r.rank))).toBe(true);
    expect(new Set(result.map((r) => r.rank)).size).toBe(4);
  });

  test("puts the card at the top when before is null", () => {
    expect(rebalance(col, "M", null).map((r) => r.id)).toEqual(["M", "A", "B", "C"]);
  });

  test("works on an empty column", () => {
    const result = rebalance([], "M", "a5");
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe("M");
  });
});
