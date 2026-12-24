import { createTicket, expect, test } from "../support/fixtures";
import { skipWithoutR2 } from "../support/r2";

const screenshot = {
  name: "Screenshot 42.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6QAAAABJRU5ErkJggg==",
    "base64",
  ),
};

test("inspect a screenshot before creating a ticket and remove it from the draft", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await page.context().addCookies((await w.member.api.storageState()).cookies);
  await page.goto("/p/WEB");
  await page.getByRole("button", { name: /^New\b/ }).click();
  const draft = page.getByRole("dialog", { name: "New ticket" });
  await draft.getByRole("textbox", { name: "Title" }).fill("Screenshot preview");
  await draft
    .locator("input[type=file]")
    .setInputFiles([
      screenshot,
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Notes") },
    ]);
  const preview = draft.getByRole("button", { name: "Preview Screenshot 42.png" });
  await expect(preview.locator("img")).toHaveJSProperty("naturalWidth", 1);
  await preview.click();
  const viewer = page.getByRole("dialog", { name: screenshot.name });
  await expect(viewer.getByRole("img")).toHaveJSProperty("naturalWidth", 1);
  await page.keyboard.press("Escape");
  await expect(draft.getByRole("textbox", { name: "Title" })).toHaveValue("Screenshot preview");
  await draft.getByRole("button", { name: "Remove Screenshot 42.png" }).click();
  await expect(preview).toHaveCount(0);
  await expect(draft.getByText("notes.txt", { exact: true })).toBeVisible();
});

test("a failed ticket upload keeps its screenshot preview until removed", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const ticket = await createTicket(w.member, w.projectId, { title: "Upload screenshot" });
  await page.context().addCookies((await w.member.api.storageState()).cookies);
  await page.route("**/attachments/uploads", (route) => route.abort());
  await page.goto(`/p/WEB/t/${ticket.key}`);
  const section = page.getByRole("region", { name: "Attachments" });
  await section.locator("input[type=file]").setInputFiles(screenshot);
  await expect(section.getByRole("button", { name: "Retry Screenshot 42.png" })).toBeVisible();
  await section.getByRole("button", { name: "Preview Screenshot 42.png" }).click();
  await expect(
    page.getByRole("dialog", { name: screenshot.name }).getByRole("img"),
  ).toHaveJSProperty("naturalWidth", 1);
  await page.keyboard.press("Escape");
  await section.getByRole("button", { name: "Remove Screenshot 42.png" }).click();
  await expect(section.getByText("No files yet.", { exact: false })).toBeVisible();
});

test("images in a saved comment open in the viewer by mouse and keyboard", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const ticket = await createTicket(w.owner, w.projectId, { title: "Comment screenshots" });
  // The files themselves are stubbed, so this runs without the R2 bucket.
  await page.route("**/api/attachments/*/content", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>',
    }),
  );
  const image = (alt: string) => ({
    type: "image",
    attrs: { src: `/api/attachments/${crypto.randomUUID()}/content`, alt },
  });
  const res = await w.owner.api.post(`/api/tickets/${ticket.id}/comments`, {
    data: {
      bodyJson: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Before and after" }] },
          image("before.png"),
          image("after.png"),
        ],
      },
    },
  });
  expect(res.status()).toBe(201);

  // Someone other than the author can preview too.
  await page.context().addCookies((await w.member.api.storageState()).cookies);
  await page.goto(`/p/WEB/t/${ticket.key}`);
  const comment = page.getByRole("article", { name: "Comment by owner" });
  const before = comment.getByRole("button", { name: "Preview before.png" });
  const beforeViewer = page.getByRole("dialog", { name: "before.png" });
  const afterViewer = page.getByRole("dialog", { name: "after.png" });

  await before.click();
  await expect(beforeViewer.getByRole("img")).toHaveJSProperty("naturalWidth", 200);
  await page.keyboard.press("ArrowRight");
  await expect(afterViewer.getByRole("img")).toHaveJSProperty("naturalWidth", 200);
  await page.keyboard.press("Escape");
  await expect(afterViewer).toBeHidden();

  // Closing the viewer leaves the ticket open, with focus back on the image.
  await expect(before).toBeFocused();
  for (const key of ["Enter", "Space"]) {
    await page.keyboard.press(key);
    await expect(beforeViewer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(beforeViewer).toBeHidden();
    await expect(before).toBeFocused();
  }
});

test("a screenshot pasted into a comment can be previewed after posting", async ({
  page,
  createWorld,
}) => {
  await skipWithoutR2();
  const w = await createWorld();
  const ticket = await createTicket(w.member, w.projectId, { title: "Paste a screenshot" });
  await page.context().addCookies((await w.member.api.storageState()).cookies);
  await page.goto(`/p/WEB/t/${ticket.key}`);
  await expect(page.getByText("No comments yet. Start the conversation.")).toBeVisible();

  const editor = page.getByRole("textbox", { name: "Write a comment" });
  await editor.evaluate(async (el) => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 80;
    canvas.getContext("2d")?.fillRect(0, 0, 120, 80);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve);
    });
    if (!blob) throw new Error("Could not make the screenshot.");
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([blob], "evidence.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(editor.getByRole("img", { name: "evidence.png" })).toBeVisible();

  const posted = page.waitForResponse(
    (res) =>
      res.url().endsWith(`/api/tickets/${ticket.id}/comments`) && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  expect((await posted).status()).toBe(201);
  // Reload, so the preview opens from the saved comment.
  await page.reload();
  await page
    .getByRole("article", { name: "Comment by member" })
    .getByRole("button", { name: "Preview evidence.png" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "evidence.png" }).getByRole("img"),
  ).toHaveJSProperty("naturalWidth", 120);
});
