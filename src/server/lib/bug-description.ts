import type { CreateBugBody, TiptapDoc } from "@shared/schemas";

const text = (value: string) => ({ type: "text", text: value });
const heading = (value: string) => ({
  type: "heading",
  attrs: { level: 3 },
  content: [text(value)],
});

function paragraph(value = "") {
  const content = value
    .split(/\r\n?|\n/)
    .flatMap((line, index) => [
      ...(index ? [{ type: "hardBreak" }] : []),
      ...(line ? [text(line)] : []),
    ]);
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
}

export function buildBugDescription(report: CreateBugBody): TiptapDoc {
  return {
    type: "doc",
    content: [
      ...(report.description ? [paragraph(report.description)] : []),
      paragraph(`Severity: ${report.severity}`),
      heading("Steps to reproduce"),
      {
        type: "orderedList",
        content: (report.steps_to_reproduce.length ? report.steps_to_reproduce : [""]).map(
          (step) => ({ type: "listItem", content: [paragraph(step)] }),
        ),
      },
      heading("Expected result"),
      paragraph(report.expected),
      heading("Actual result"),
      paragraph(report.actual),
      heading("Environment (browser/device/build)"),
      paragraph(report.environment),
    ],
  };
}
