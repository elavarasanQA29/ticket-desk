import type { Locator, Page } from "@playwright/test";
import type { TicketDetail } from "@shared/schemas";
import { installFakeSpeech } from "../support/fake-speech";
import { createLabel, createTicket, expect, json, test, type World } from "../support/fixtures";

async function openDialog(page: Page, world: World) {
  await page.context().addCookies((await world.member.api.storageState()).cookies);
  await page.goto("/p/WEB");
  await expect(page.getByRole("region", { name: "To Do", exact: true })).toBeVisible({
    timeout: 45_000,
  });
  await page.getByRole("button", { name: /^New\b/ }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  return {
    dialog,
    title: dialog.getByRole("textbox", { name: "Title", exact: true }),
    description: dialog.getByRole("textbox", { name: "Description", exact: true }),
    priority: dialog.getByRole("combobox", { name: "Priority" }),
    create: dialog.getByRole("button", { name: /^Create ticket/ }),
    another: dialog.getByRole("checkbox", { name: "Create another" }),
    titleMic: dialog.getByRole("button", { name: "Dictate title" }),
    descriptionMic: dialog.getByRole("button", { name: "Dictate description" }),
    stop: dialog.getByRole("button", { name: "Stop voice input" }),
    errors: page.locator('[data-sonner-toast][data-type="error"]'),
  };
}

function isCreate(url: string, method: string, projectId: string) {
  return method === "POST" && new URL(url).pathname === `/api/projects/${projectId}/tickets`;
}

async function saveTicket(page: Page, world: World, submit: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => isCreate(r.url(), r.request().method(), world.projectId)),
    submit(),
  ]);
  expect(response.status()).toBe(201);
  const { key } = (await response.json()) as TicketDetail;
  const detail = await world.member.api.get(`/api/tickets/${key}`);
  expect(detail.status()).toBe(200);
  return json<TicketDetail>(detail);
}

async function noRestart(
  page: Page,
  speech: Awaited<ReturnType<typeof installFakeSpeech>>,
  starts: number,
) {
  await expect.poll(async () => (await speech.state()).active).toBe(0);
  // A restart can be scheduled up to 500 ms after end.
  await page.waitForTimeout(750);
  expect((await speech.state()).starts).toBe(starts);
}

test.use({ viewport: { width: 1280, height: 900 } });
test.describe.configure({ timeout: 90_000 });

test("the similar-ticket hint does not move the dialog or its fields", async ({
  page,
  createWorld,
}) => {
  const world = await createWorld();
  const existing = await createTicket(world.member, world.projectId, {
    title: "Checkout button does nothing",
  });
  const { dialog, title, priority, description } = await openDialog(page, world);
  const hint = dialog.getByText("Similar:", { exact: true });
  const link = dialog.getByRole("link", {
    name: `${existing.key}: ${existing.title}`,
    exact: false,
  });
  await dialog.evaluate((element) => Promise.all(element.getAnimations().map((a) => a.finished)));
  const boxes = async () => ({
    dialog: await dialog.boundingBox(),
    priority: await priority.boundingBox(),
    description: await description.boundingBox({ timeout: 250 }).catch(() => null),
  });
  await expect(hint).toBeHidden();
  const before = await boxes();
  expect(before.dialog).not.toBeNull();
  expect(before.priority).not.toBeNull();
  await title.fill("Checkout button broken");
  await expect(hint).toBeVisible();
  await expect(link).toBeVisible();
  expect.soft(await boxes(), "layout while the hint is shown").toEqual(before);
  await title.fill("Export report");
  await expect(hint).toBeHidden();
  expect(await boxes(), "layout after the hint disappears").toEqual(before);
  expect(before.description, "the Description field was part of the layout").not.toBeNull();
});

test("a long description scrolls inside its fixed-height textarea and Create stays in view", async ({
  page,
  createWorld,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const world = await createWorld();
  const { dialog, title, description, priority, create } = await openDialog(page, world);
  await expect(description, "a labelled plain textarea").toHaveJSProperty("tagName", "TEXTAREA");
  await title.fill("Short viewport ticket");
  const top = (field: typeof title) => field.evaluate((el) => el.getBoundingClientRect().top);
  expect(await top(title)).toBeLessThan(await top(description));
  // Priority sits in the right-hand column, beside the text fields.
  const right = await title.evaluate((el) => el.getBoundingClientRect().right);
  expect(await priority.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(right);
  await expect(create).toBeInViewport({ ratio: 1 });
  const before = { dialog: await dialog.boundingBox(), field: await description.boundingBox() };
  await description.fill(Array.from({ length: 100 }, (_, i) => `Line ${i + 1}`).join("\n"));
  expect(await description.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await description.boundingBox()).toEqual(before.field);
  expect(await dialog.boundingBox()).toEqual(before.dialog);
  await expect(create).toBeInViewport({ ratio: 1 });
  const saved = await saveTicket(page, world, () => create.click());
  expect(saved.title).toBe("Short viewport ticket");
});

test("Enter edits the description, Ctrl+Enter saves it, and Create another clears both fields", async ({
  page,
  createWorld,
}) => {
  const world = await createWorld();
  const { dialog, title, description, another, create } = await openDialog(page, world);
  await title.fill("Ticket with a description");
  await another.check();
  await description.fill("First line");
  await description.press("End");
  await description.press("Enter");
  await description.press("Enter");
  await description.pressSequentially("Last line");
  await expect(description).toHaveValue("First line\n\nLast line");
  const saved = await saveTicket(page, world, () => description.press("Control+Enter"));
  expect(saved.descriptionJson).toEqual({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "First line" }] },
      { type: "paragraph" },
      { type: "paragraph", content: [{ type: "text", text: "Last line" }] },
    ],
  });
  await expect(dialog).toBeVisible();
  await expect(title).toHaveValue("");
  await expect(description).toHaveValue("");
  await title.fill("Ticket with a blank description");
  await description.fill(" \n\t");
  expect((await saveTicket(page, world, () => create.click())).descriptionJson).toBeNull();
});

test("an oversized description stays in the form and creates no ticket", async ({
  page,
  createWorld,
}) => {
  const world = await createWorld();
  const { dialog, title, description, create } = await openDialog(page, world);
  let creates = 0;
  page.on("request", (r) => {
    if (isCreate(r.url(), r.method(), world.projectId)) creates++;
  });
  const oversized = "x".repeat(200_001);
  await title.fill("Oversized description");
  await description.fill(oversized);
  await create.click();
  await expect(dialog.getByText("The description is too long.", { exact: true })).toBeVisible();
  await expect(description).toBeFocused();
  await expect(description).toHaveValue(oversized);
  expect(creates).toBe(0);
});

/** Every control is visible, inside the pop-up, unclipped and clear of the others. */
async function checkFit(page: Page, dialog: Locator) {
  const description = dialog.getByRole("textbox", { name: "Description", exact: true });
  const controls = [
    dialog.getByRole("textbox", { name: "Title", exact: true }),
    dialog.getByRole("button", { name: "Dictate title" }),
    description,
    dialog.getByRole("button", { name: "Dictate description" }),
    dialog.getByRole("combobox", { name: "Project" }),
    dialog.getByRole("combobox", { name: "Type" }),
    dialog.getByRole("combobox", { name: "Priority" }),
    dialog.getByRole("combobox", { name: "Assignee" }),
    dialog.getByRole("button", { name: /^Labels/ }),
    dialog.getByLabel("Due date", { exact: true }),
    dialog.getByRole("button", { name: "Today", exact: true }),
    dialog.getByRole("button", { name: "Tomorrow", exact: true }),
    dialog.getByRole("button", { name: "Next week", exact: true }),
    dialog.getByRole("button", { name: /^Attachments/ }),
    dialog.getByRole("checkbox", { name: "Create another" }),
    dialog.getByRole("button", { name: /^Create ticket/ }),
  ];
  const outer = await dialog.boundingBox();
  const viewport = page.viewportSize();
  if (!outer || !viewport) throw new Error("no dialog");
  expect(outer.x).toBeGreaterThanOrEqual(0);
  expect(outer.y).toBeGreaterThanOrEqual(0);
  expect(outer.x + outer.width).toBeLessThanOrEqual(viewport.width);
  expect(outer.y + outer.height).toBeLessThanOrEqual(viewport.height);
  const overflow = await dialog.evaluate((el) => ({
    x: el.scrollWidth - el.clientWidth,
    y: el.scrollHeight - el.clientHeight,
  }));
  expect(overflow.y, "vertical overflow").toBeLessThanOrEqual(0);
  expect(overflow.x, "horizontal overflow").toBeLessThanOrEqual(0);

  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (const [i, control] of controls.entries()) {
    await expect(control).toBeVisible();
    const problem = await control.evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let p = el.parentElement; p; p = p.parentElement) {
        const isDialog = p.getAttribute("role") === "dialog";
        if (isDialog || getComputedStyle(p).overflow !== "visible") {
          const o = p.getBoundingClientRect();
          if (r.left < o.left || r.top < o.top || r.right > o.right || r.bottom > o.bottom)
            return `clipped by ${p.className}`;
        }
        if (isDialog) break;
      }
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return el === hit || el.contains(hit) ? null : "covered";
    });
    expect(problem, `control ${i}`).toBeNull();
    const box = await control.boundingBox();
    if (!box) throw new Error("no box");
    for (const [j, other] of boxes.entries()) {
      const apart =
        box.x + box.width <= other.x ||
        other.x + other.width <= box.x ||
        box.y + box.height <= other.y ||
        other.y + other.height <= box.y;
      expect(apart, `controls ${j} and ${i} overlap`).toBe(true);
    }
    boxes.push(box);
  }
  const [title, , text, , project] = boxes;
  if (!title || !text || !project) throw new Error("no box");
  expect(project.x, "two columns").toBeGreaterThan(title.x + title.width);
  expect(project.y).toBeLessThan(title.y + title.height);
  const threeLines = await description.evaluate((el) => {
    const css = getComputedStyle(el);
    return 3 * parseFloat(css.lineHeight) + 2 * parseFloat(css.paddingTop);
  });
  expect(text.height).toBeGreaterThanOrEqual(threeLines);
  return { dialog: outer, controls: boxes };
}

for (const [width, height] of [
  [1920, 1080],
  [1368, 768],
  [1280, 590],
  [912, 410],
  [912, 400],
] as const) {
  test(`the whole form fits without a pop-up scroll bar at ${width}x${height}`, async ({
    page,
    createWorld,
    createUser,
  }) => {
    await page.setViewportSize({ width, height });
    const world = await createWorld();
    const longName = "Maximiliana Featherstonehaugh-Worthington of Platform Engineering";
    await createUser(world.orgId, "member", longName);
    const existing = await createTicket(world.member, world.projectId, {
      title: "Checkout button does nothing",
    });
    const labelNames = Array.from({ length: 8 }, (_, i) => `customer-reported ${i + 1}`);
    for (const name of labelNames) await createLabel(world.orgId, world.projectId, name);
    const { dialog, title, description, create } = await openDialog(page, world);
    await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

    const empty = await checkFit(page, dialog);
    await title.fill("Checkout button broken");
    await expect(dialog.getByRole("link", { name: new RegExp(`^${existing.key}:`) })).toBeVisible();
    expect(await checkFit(page, dialog)).toEqual(empty);

    await description.fill(Array.from({ length: 100 }, (_, i) => `Line ${i + 1}`).join("\n"));
    await dialog.locator('input[type="file"]').setInputFiles(
      Array.from({ length: 6 }, (_, i) => ({
        name: `a-rather-long-attachment-file-name-number-${i + 1}.txt`,
        mimeType: "text/plain",
        buffer: Buffer.from("hello"),
      })),
    );
    await dialog.getByRole("combobox", { name: "Assignee" }).click();
    await page.getByRole("option", { name: longName }).click();
    await dialog.getByRole("button", { name: /^Labels/ }).click();
    for (const name of labelNames) await page.getByRole("checkbox", { name }).check();
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Today", exact: true }).click();
    await title.fill("");
    await create.click();
    await expect(dialog.getByRole("alert")).toBeVisible();

    const full = await checkFit(page, dialog);
    // The file list ends above the footer and shows its first row whole.
    const list = await dialog.getByRole("list").boundingBox();
    const footer = await create.boundingBox();
    const row = await dialog.getByRole("listitem").first().boundingBox();
    if (!list || !footer || !row) throw new Error("no box");
    expect(list.y + list.height).toBeLessThanOrEqual(footer.y);
    expect(row.y + row.height).toBeLessThanOrEqual(list.y + list.height);
    await expect(dialog.getByText("Attachments (6)")).toBeVisible();
    if (height >= 640) {
      const second = await dialog.getByRole("listitem").nth(1).boundingBox();
      if (!second) throw new Error("no box");
      expect(second.y + second.height).toBeLessThanOrEqual(list.y + list.height);
    }
    expect(full.dialog).toEqual(empty.dialog);
    const labels = dialog.getByRole("button", { name: /^Labels/ });
    for (const name of labelNames) await expect(labels).toHaveAccessibleName(new RegExp(name));
    await expect(dialog.getByText(/^\+\d+$/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Clear" })).toBeInViewport({ ratio: 1 });
  });
}

test("on a narrow page the form stays one scrolling column with Create pinned", async ({
  page,
  createWorld,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const { dialog, title, priority, create } = await openDialog(page, await createWorld());
  expect(await dialog.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(create).toBeInViewport({ ratio: 1 });
  const project = await dialog.getByRole("combobox", { name: "Project" }).boundingBox();
  const [titleBox, priorityBox] = [await title.boundingBox(), await priority.boundingBox()];
  if (!project || !titleBox || !priorityBox) throw new Error("no box");
  expect(project.y).toBeLessThan(titleBox.y);
  expect(titleBox.y).toBeLessThan(priorityBox.y);
});

test("a page too short for the form scrolls the pop-up to reach Create ticket", async ({
  page,
  createWorld,
}) => {
  await page.setViewportSize({ width: 912, height: 340 });
  const { dialog, create, description, another } = await openDialog(page, await createWorld());
  await create.scrollIntoViewIfNeeded();
  await expect(create).toBeInViewport({ ratio: 1 });
  const button = await create.boundingBox();
  if (!button) throw new Error("no box");
  for (const field of [
    description,
    dialog.getByRole("button", { name: /^Attachments/ }),
    dialog.getByLabel("Due date", { exact: true }),
    another,
  ]) {
    const box = await field.boundingBox();
    if (!box) throw new Error("no box");
    expect(
      box.x + box.width <= button.x ||
        button.x + button.width <= box.x ||
        box.y + box.height <= button.y ||
        button.y + button.height <= box.y,
    ).toBe(true);
  }
  await create.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
});

test("a microphone error toast does not cover Create ticket on a small page", async ({
  page,
  createWorld,
}) => {
  await page.setViewportSize({ width: 912, height: 410 });
  const speech = await installFakeSpeech(page);
  const { titleMic, create, errors } = await openDialog(page, await createWorld());
  await titleMic.click();
  await speech.end("not-allowed");
  await expect(errors).toBeVisible();
  await errors.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const [toast, button] = [await errors.boundingBox(), await create.boundingBox()];
  if (!toast || !button) throw new Error("no box");
  expect(
    toast.x + toast.width <= button.x ||
      button.x + button.width <= toast.x ||
      toast.y + toast.height <= button.y ||
      button.y + button.height <= toast.y,
  ).toBe(true);
});

test.describe("voice input", () => {
  async function openVoice(page: Page, world: World) {
    const speech = await installFakeSpeech(page);
    return { speech, ...(await openDialog(page, world)) };
  }

  test("restarts after a pause and no-speech without dropping or duplicating words", async ({
    page,
    createWorld,
  }) => {
    const { speech, title, titleMic, stop, errors } = await openVoice(page, await createWorld());
    await title.fill("Typed");
    await titleMic.click();
    await expect(stop).toBeVisible();
    expect.soft((await speech.state()).continuous, "requests continuous recognition").toBe(true);
    await speech.result("first", false);
    await expect(title).toHaveValue("Typed first");
    await speech.result("first");
    await speech.result(" phrase");
    await expect(title).toHaveValue("Typed first phrase");
    await speech.end();
    await expect
      .poll(async () => (await speech.state()).starts, {
        message: "a session ending after speech starts another session",
        timeout: 2_000,
      })
      .toBe(2);
    await expect(stop).toBeVisible();
    await speech.result("second");
    await speech.end("no-speech");
    await expect.poll(async () => (await speech.state()).starts, { timeout: 2_000 }).toBe(3);
    await expect(stop).toBeVisible();
    await speech.result("third");
    await expect(title).toHaveValue("Typed first phrase second third");
    await expect(errors).toHaveCount(0);
  });

  test("manual stop accepts a late final result and never restarts", async ({
    page,
    createWorld,
  }) => {
    const { speech, title, titleMic, stop } = await openVoice(page, await createWorld());
    await titleMic.click();
    await speech.result("first");
    await speech.result(" unfinished", false);
    await expect(title).toHaveValue("first unfinished");
    await page.evaluate(() => {
      window.testSpeech.finalOnStop = " last word";
    });
    await stop.click();
    await expect(title).toHaveValue("first last word");
    await expect(titleMic).toBeVisible();
    await noRestart(page, speech, 1);
    expect((await speech.state()).stops).toBe(1);
  });

  test("manual stop cancels a pending restart", async ({ page, createWorld }) => {
    const { speech, title, titleMic, stop } = await openVoice(page, await createWorld());
    await titleMic.click();
    await speech.result("First words");
    await expect(title).toHaveValue("First words");
    // End and use the Stop control in one browser task to beat the restart timer.
    await stop.evaluate(async (button: HTMLButtonElement) => {
      window.testSpeech.end();
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => {
          resolve();
        }),
      );
      if (button.getAttribute("aria-label") !== "Stop voice input") {
        throw new Error("Stop voice input disappeared during the restart gap");
      }
      button.click();
    });
    await expect(titleMic).toBeVisible();
    await noRestart(page, speech, 1);
  });

  for (const error of [
    "not-allowed",
    "service-not-allowed",
    "audio-capture",
    "network",
    "aborted",
  ]) {
    test(`stops without restarting on ${error}`, async ({ page, createWorld }) => {
      const { speech, titleMic, errors } = await openVoice(page, await createWorld());
      await titleMic.click();
      await speech.end(error);
      await expect(titleMic).toBeVisible();
      await noRestart(page, speech, 1);
      await expect(errors).toHaveCount(error === "aborted" ? 0 : 1);
    });
  }

  test("gives up with one toast after repeated empty sessions", async ({ page, createWorld }) => {
    const { speech, titleMic, errors } = await openVoice(page, await createWorld());
    await page.evaluate(() => {
      window.testSpeech.endImmediately = true;
    });
    await titleMic.click();
    await expect(errors).toHaveCount(1, { timeout: 5_000 });
    const { starts } = await speech.state();
    expect(starts).toBeGreaterThan(1);
    expect(starts).toBeLessThanOrEqual(6);
    await expect(titleMic).toBeVisible();
    await noRestart(page, speech, starts);
    await expect(errors).toHaveCount(1);
  });

  test("switching mics leaves one listening and preserves a trailing description newline", async ({
    page,
    createWorld,
  }) => {
    const { speech, title, description, titleMic, descriptionMic, stop } = await openVoice(
      page,
      await createWorld(),
    );
    await titleMic.click();
    await speech.result("Title words");
    await expect(title).toHaveValue("Title words");
    await description.fill("Typed line\n");
    await descriptionMic.click();
    await expect(stop).toHaveCount(1);
    await expect(titleMic).toBeVisible();
    await expect.poll(speech.state).toMatchObject({ starts: 2, active: 1 });
    await speech.result("Description words");
    await expect(description).toHaveValue("Typed line\nDescription words");
    await expect(title).toHaveValue("Title words");
    // The previous recognizer must not restart behind the active one.
    await page.waitForTimeout(750);
    expect(await speech.state()).toMatchObject({ starts: 2, active: 1 });
  });

  test("later words append to edited text without restoring past speech", async ({
    page,
    createWorld,
  }) => {
    const { speech, title, titleMic } = await openVoice(page, await createWorld());
    await titleMic.click();
    await speech.result("Old words");
    await expect(title).toHaveValue("Old words");
    await title.fill("Typed replacement");
    await speech.result(" new words");
    await expect(title).toHaveValue("Typed replacement new words");
  });

  test("Create another does not restore old dictated words", async ({ page, createWorld }) => {
    const world = await createWorld();
    const { speech, title, titleMic, another, create, stop } = await openVoice(page, world);
    await another.check();
    await titleMic.click();
    await speech.result("Old ticket");
    await expect(title).toHaveValue("Old ticket");
    expect((await saveTicket(page, world, () => create.click())).title).toBe("Old ticket");
    await expect(title).toHaveValue("");
    await expect(stop).toBeVisible();
    await speech.result(" new ticket");
    await expect(title).toHaveValue("new ticket");
  });

  test("closing the dialog aborts the active session without restarting", async ({
    page,
    createWorld,
  }) => {
    const { speech, dialog, titleMic, stop } = await openVoice(page, await createWorld());
    await titleMic.click();
    await expect(stop).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await noRestart(page, speech, 1);
    expect((await speech.state()).aborts).toBe(1);
  });
});
