import { expect, test } from "@playwright/test";
import { DEFAULT_STATUS_NAMES, type TicketCard, type TicketDetail } from "@shared/schemas";
import { buildAssignmentEmail } from "../../src/server/lib/assignment-email";

const person = (name: string) => ({ id: name, name, email: `${name}@test.example`, image: null });

const card: TicketCard = {
  id: "t1",
  key: "WEB-12",
  number: 12,
  projectId: "p1",
  type: "task",
  title: "Export statements",
  status: "todo",
  priority: "medium",
  assignee: person("Ravi"),
  labels: [],
  dueDate: null,
  rank: "a0",
  commentCount: 0,
  attachmentCount: 0,
  subtasks: { done: 0, total: 0 },
  parentKey: null,
  updatedAt: 0,
  completedAt: null,
};

function build(ticket: Partial<TicketDetail> = {}, assignedBy = "Asha Rao") {
  return buildAssignmentEmail({
    ticket: {
      ...card,
      descriptionJson: null,
      reporter: person("Meera"),
      assignedBy: person(assignedBy),
      assignedAt: 0,
      createdAt: 0,
      parent: null,
      subtaskList: [],
      attachments: [],
      ...ticket,
    },
    project: { key: "WEB", name: "Website" },
    statusNames: { ...DEFAULT_STATUS_NAMES, in_review: "QA" },
    assignedBy,
    appUrl: "https://tickets.example",
  });
}

test("names the sender after the person who assigned the ticket", () => {
  const email = build();
  expect(email.fromName).toBe("Ticket Desk - Asha Rao");
  expect(email.subject).toBe("[WEB-12] Export statements");
});

test("lists every detail of the ticket, with a link to it", () => {
  const email = build({
    type: "subtask",
    status: "in_review",
    priority: "urgent",
    dueDate: "2026-12-31",
    labels: [
      { id: "l1", name: "backend", color: "purple" },
      { id: "l2", name: "pdf", color: "red" },
    ],
    parent: { id: "t0", key: "WEB-3", title: "Statements" },
    subtaskList: [{ ...card, key: "WEB-13", title: "Write the query" }],
    attachments: [
      {
        id: "a1",
        fileName: "sample.pdf",
        contentType: "application/pdf",
        sizeBytes: 1,
        width: null,
        height: null,
        uploadedBy: person("Meera"),
        createdAt: 0,
        commentId: null,
        url: "/api/attachments/a1/content",
      },
    ],
    descriptionJson: {
      type: "doc",
      content: ["First line", "Second line"].map((text) => ({
        type: "paragraph",
        content: [{ type: "text", text }],
      })),
    },
  });
  expect(email.text).toBe(`Asha Rao assigned WEB-12 to you: Export statements

Project: Website (WEB)
Type: Subtask
Status: QA
Priority: Urgent
Due date: 31 Dec 2026
Labels: backend, pdf
Reporter: Meera
Assigned by: Asha Rao
Parent: WEB-3 Statements
Subtasks: WEB-13 Write the query
Attachments: sample.pdf

Description:
First line
Second line

Open ticket: https://tickets.example/p/WEB/t/WEB-12`);
  for (const value of [
    "Website (WEB)",
    "QA",
    "Urgent",
    "31 Dec 2026",
    "backend, pdf",
    "sample.pdf",
  ])
    expect(email.html).toContain(value);
  expect(email.html).toContain("First line<br>Second line");
  expect(email.html).toContain('href="https://tickets.example/p/WEB/t/WEB-12"');
});

test("says so when there is no due date, label or description", () => {
  const { text } = build();
  expect(text).toContain("Due date: Not set");
  expect(text).toContain("Labels: None");
  expect(text).toContain("Description:\nNo description.");
  expect(text).not.toContain("Parent:");
  expect(text).not.toContain("Attachments:");
});

test("escapes HTML and keeps the subject and sender on one line", () => {
  const email = build({ title: "<img src=x>\nBcc: a@b.c" }, "A & <b>B</b>");
  expect(email.subject).toBe("[WEB-12] <img src=x> Bcc: a@b.c");
  expect(email.html).not.toContain("<img");
  expect(email.html).toContain("&lt;img src=x&gt;");
  expect(email.html).toContain("A &amp; &lt;b&gt;B&lt;/b&gt; assigned");
});
