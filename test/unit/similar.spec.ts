import { expect, test } from "@playwright/test";
import { similarityScore, titleKeywords } from "../../src/server/lib/similar";

test.describe("titleKeywords", () => {
  test("keeps words of 3+ letters, drops stop words and repeats", () => {
    expect(titleKeywords("The login button is broken on the Login page")).toEqual([
      "login",
      "button",
      "broken",
      "page",
    ]);
  });

  test("keeps at most 8 words", () => {
    expect(titleKeywords("one two three four five six seven eight nine ten")).toHaveLength(8);
  });
});

test.describe("similarityScore", () => {
  const kw = titleKeywords("Login button broken on Safari");

  test("counts matching words, including plurals", () => {
    expect(similarityScore(kw, "Safari: login buttons broken")).toBe(4);
  });

  test("is 0 when fewer than half of the words match", () => {
    expect(similarityScore(kw, "Login page is slow")).toBe(0);
  });

  test("is 0 for a one-word title", () => {
    expect(similarityScore(titleKeywords("Crash"), "Crash on start")).toBe(0);
  });
});
