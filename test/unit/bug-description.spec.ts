import { expect, test } from "@playwright/test";
import { createBugBodySchema, tiptapDocSchema } from "@shared/schemas";
import { tiptapToText } from "@shared/tiptap";
import { buildBugDescription } from "../../src/server/lib/bug-description";

const required = { title: "Login failure", assignee_email: "dev@example.com" };

test("builds a Tiptap Bug description with literal text, line breaks and ordered steps", () => {
  const report = createBugBodySchema.parse({
    ...required,
    description: "The form stays open.\r\n<Error> appears.",
    severity: "critical",
    steps_to_reproduce: ["Open /login", "Click Log in"],
    expected: "The board opens",
    actual: "The form stays open",
    environment: "Safari",
  });
  const doc = tiptapDocSchema.parse(buildBugDescription(report));
  expect(doc.content).toContainEqual({
    type: "orderedList",
    content: ["Open /login", "Click Log in"].map((text) => ({
      type: "listItem",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    })),
  });
  expect(tiptapToText(doc)).toBe(
    [
      "The form stays open.",
      "<Error> appears.",
      "Severity: critical",
      "Steps to reproduce",
      "Open /login",
      "",
      "Click Log in",
      "",
      "Expected result",
      "The board opens",
      "Actual result",
      "The form stays open",
      "Environment (browser/device/build)",
      "Safari",
    ].join("\n"),
  );
});

test("keeps the Bug template editable with only the required fields", () => {
  const report = createBugBodySchema.parse(required);
  const doc = buildBugDescription(report);
  expect(report).toMatchObject({ board: "WEB", severity: "minor", priority: "medium" });
  expect(doc.content).toContainEqual({
    type: "orderedList",
    content: [{ type: "listItem", content: [{ type: "paragraph" }] }],
  });
  expect(tiptapToText(doc)).toContain("Severity: minor");
});
