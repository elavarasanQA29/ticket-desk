import { expect, test } from "@playwright/test";
import { textToTiptap, tiptapToText } from "../../src/shared/tiptap";

test("converts each description line to a paragraph, including empty lines", () => {
  const text = "First line\n\nLast line";
  const content = [
    { type: "paragraph", content: [{ type: "text", text: "First line" }] },
    { type: "paragraph" },
    { type: "paragraph", content: [{ type: "text", text: "Last line" }] },
  ];
  const doc = textToTiptap(text);
  expect(doc).toEqual({ type: "doc", content });
  expect(tiptapToText(doc)).toBe(text);
  expect(textToTiptap(`${text}\n`)).toEqual({
    type: "doc",
    content: [...content, { type: "paragraph" }],
  });
});

test("converts empty or whitespace-only descriptions to null", () => {
  for (const text of ["", " \t\n "]) {
    expect(textToTiptap(text)).toBeNull();
  }
});
