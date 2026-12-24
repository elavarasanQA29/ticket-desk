import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { createApiKeyResponseSchema, type TicketDetail } from "@shared/schemas";
import { expect, json, test } from "../support/fixtures";
import { skipWithoutR2 } from "../support/r2";

const screenshot = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nc3sAAAAASUVORK5CYII=",
  "base64",
);

test("the command files a bug with a private screenshot that a teammate can open", async ({
  baseURL,
  createWorld,
  anon,
}, testInfo) => {
  await skipWithoutR2();
  const world = await createWorld();
  const keyResponse = await world.member.api.post("/api/api-keys", { data: { name: "QA test" } });
  expect(keyResponse.status()).toBe(201);
  const { key } = createApiKeyResponseSchema.parse(await keyResponse.json());
  const fileName = "reproduced issue.png";
  const path = testInfo.outputPath(fileName);
  await writeFile(path, screenshot);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TICKET_DESK_API_URL: baseURL,
    TICKET_DESK_API_KEY: key,
  };
  delete env.FORCE_COLOR;
  const command = promisify(execFile)(
    process.execPath,
    ["scripts/log-bug.mjs", "-", "--attach", path],
    {
      env,
    },
  );
  command.child.stdin?.end(JSON.stringify({ title: "A reproduced issue" }), "utf8");

  const { stdout, stderr } = await command;
  expect(stdout.trim().split("\n")).toEqual([
    `Created WEB-1: ${baseURL ?? ""}/p/WEB/t/WEB-1`,
    `Attached ${fileName}`,
  ]);
  expect(stderr).toBe("");

  const detail = await json<TicketDetail>(await world.owner.api.get("/api/tickets/WEB-1"));
  expect(detail.attachmentCount).toBe(1);
  const [file] = detail.attachments;
  expect(file).toMatchObject({
    fileName,
    contentType: "image/png",
    sizeBytes: screenshot.byteLength,
    uploadedBy: { id: world.member.id },
  });
  if (!file) throw new Error("Screenshot is missing.");
  expect((await anon.get(file.url)).status()).toBe(401);
  const download = await world.owner.api.get(file.url);
  expect(download.status()).toBe(200);
  expect(await download.body()).toEqual(screenshot);
});
