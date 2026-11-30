import { expect, test } from "@playwright/test";
import { findTicketKeys, linkTicketKeys, ticketPath } from "@shared/ticket-keys";

const projects = new Set(["WEB", "QA"]);
const keys = (text: string) => findTicketKeys(text, projects).map((m) => m.key);

test.describe("findTicketKeys", () => {
  test("finds keys of existing projects with their positions", () => {
    expect(findTicketKeys("See WEB-42.", projects)).toEqual([{ from: 4, to: 10, key: "WEB-42" }]);
    expect(keys("WEB-1, QA-7 and (WEB-300)")).toEqual(["WEB-1", "QA-7", "WEB-300"]);
  });

  test("ignores unknown projects, lowercase, partial words and zero numbers", () => {
    expect(keys("ABC-1 web-2 XWEB-3 WEB-4a WEB-0 WEB-")).toEqual([]);
  });

  test("builds the ticket path", () => {
    expect(ticketPath("WEB-42")).toBe("/p/WEB/t/WEB-42");
  });
});

test.describe("linkTicketKeys", () => {
  const link = (key: string) => ({
    type: "link",
    attrs: { href: ticketPath(key), target: null, rel: null, class: "ticket-link" },
  });

  test("splits text and keeps existing marks", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Dup of WEB-2 ok", marks: [{ type: "bold" }] }],
        },
      ],
    };
    expect(linkTicketKeys(doc, projects)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Dup of ", marks: [{ type: "bold" }] },
            { type: "text", text: "WEB-2", marks: [{ type: "bold" }, link("WEB-2")] },
            { type: "text", text: " ok", marks: [{ type: "bold" }] },
          ],
        },
      ],
    });
  });

  test("leaves code, code blocks and existing links alone, and does not change the input", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "codeBlock", content: [{ type: "text", text: "WEB-1" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "WEB-2", marks: [{ type: "code" }] },
            { type: "text", text: "WEB-3", marks: [{ type: "link", attrs: { href: "/x" } }] },
          ],
        },
      ],
    };
    const copy = structuredClone(doc);
    expect(linkTicketKeys(doc, projects)).toEqual(copy);
    expect(doc).toEqual(copy);
  });
});
