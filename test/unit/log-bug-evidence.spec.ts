import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import { expect, test as base } from "@playwright/test";

const apiKey = "local-test-bug-key";
const bug = { title: "The Save button does nothing" };
const ticketPath = "/api/v1/tickets";
const attachmentsPath = `${ticketPath}/WEB-1/attachments`;

type MockRequest = {
  method: string | undefined;
  path: string | undefined;
  authorization: string | undefined;
  contentType: string | undefined;
  contentLength: string | undefined;
  ifNoneMatch: string | undefined;
  body: string;
};

const test = base.extend<{
  tracker: {
    origin: string;
    requests: MockRequest[];
    rejectUpload: () => void;
    dropCreateResponse: () => void;
  };
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires fixtures to destructure dependencies.
  tracker: async ({}, use) => {
    const requests: MockRequest[] = [];
    let origin = "";
    let rejectUpload = false;
    let dropCreateResponse = false;
    const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
      const body = await text(req);
      requests.push({
        method: req.method,
        path: req.url,
        authorization: req.headers.authorization,
        contentType: req.headers["content-type"],
        contentLength: req.headers["content-length"],
        ifNoneMatch: req.headers["if-none-match"],
        body,
      });

      if (req.method === "PUT") {
        res.writeHead(rejectUpload ? 503 : 200).end();
        return;
      }

      if (req.url === ticketPath) {
        if (dropCreateResponse) {
          req.socket.destroy();
          return;
        }
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ id: "test-ticket", key: "WEB-1", url: `${origin}/p/WEB/t/WEB-1` }),
        );
        return;
      }

      if (req.url === `${attachmentsPath}/uploads`) {
        const { fileName, contentType } = JSON.parse(body) as {
          fileName: string;
          contentType: string;
        };
        const uploadId = encodeURIComponent(fileName);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ uploadId, uploadUrl: `${origin}/store/${uploadId}`, contentType }),
        );
        return;
      }

      if (req.url === attachmentsPath) {
        const { uploadId, fileName } = JSON.parse(body) as { uploadId: string; fileName: string };
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: uploadId, fileName }));
        return;
      }
      res.writeHead(404).end();
    };
    const server = createServer((req, res) => {
      void handleRequest(req, res).catch(() => {
        res.writeHead(500).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Test tracker did not bind a port.");
    origin = `http://127.0.0.1:${address.port}`;
    try {
      await use({
        origin,
        requests,
        rejectUpload: () => {
          rejectUpload = true;
        },
        dropCreateResponse: () => {
          dropCreateResponse = true;
        },
      });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }
  },
});

function run(origin: string, files: string[], ticketKey?: string) {
  const source = ticketKey ? ["--ticket", ticketKey] : ["-"];
  const args = ["scripts/log-bug.mjs", ...source, ...files.flatMap((file) => ["--attach", file])];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TICKET_DESK_API_URL: origin,
    TICKET_DESK_API_KEY: apiKey,
  };
  delete env.FORCE_COLOR;
  const child = promisify(execFile)(process.execPath, args, {
    env,
  });
  child.child.stdin?.end(ticketKey ? "" : JSON.stringify(bug), "utf8");
  return child;
}

test("the bug reporter attaches a screenshot and short video without sending the API key to storage", async ({
  tracker,
}, testInfo) => {
  const files = [
    { name: "Repro screenshot.PNG", type: "image/png", bytes: "test image bytes" },
    { name: "Repro video.webm", type: "video/webm", bytes: "test video bytes" },
  ].map((file) => ({ ...file, path: testInfo.outputPath(file.name) }));
  await Promise.all(files.map((file) => writeFile(file.path, file.bytes)));

  const { stdout, stderr } = await run(
    tracker.origin,
    files.map((file) => file.path),
  );
  expect(stdout.trim().split("\n")).toEqual([
    `Created WEB-1: ${tracker.origin}/p/WEB/t/WEB-1`,
    ...files.map((file) => `Attached ${file.name}`),
  ]);
  expect(stderr).toBe("");
  expect(tracker.requests).toHaveLength(7);
  expect(tracker.requests[0]).toMatchObject({
    method: "POST",
    path: ticketPath,
    authorization: `Bearer ${apiKey}`,
    body: JSON.stringify(bug),
  });
  files.forEach((file, index) => {
    const offset = 1 + index * 3;
    const uploadId = encodeURIComponent(file.name);
    expect(tracker.requests[offset]).toMatchObject({
      method: "POST",
      path: `${attachmentsPath}/uploads`,
      authorization: `Bearer ${apiKey}`,
      body: JSON.stringify({
        fileName: file.name,
        contentType: file.type,
        sizeBytes: file.bytes.length,
      }),
    });
    expect(tracker.requests[offset + 1]).toMatchObject({
      method: "PUT",
      path: `/store/${uploadId}`,
      authorization: undefined,
      contentType: file.type,
      contentLength: String(file.bytes.length),
      ifNoneMatch: "*",
      body: file.bytes,
    });
    expect(tracker.requests[offset + 2]).toMatchObject({
      method: "POST",
      path: attachmentsPath,
      authorization: `Bearer ${apiKey}`,
      body: JSON.stringify({ uploadId, fileName: file.name }),
    });
  });
});

test("rejects a missing or unsupported attachment before creating a ticket", async ({
  tracker,
}, testInfo) => {
  for (const file of ["missing.png", "unsupported.svg"]) {
    await expect(run(tracker.origin, [testInfo.outputPath(file)])).rejects.toMatchObject({
      code: 1,
      stdout: "",
      stderr: expect.stringContaining(file),
    });
  }
  expect(tracker.requests).toEqual([]);
});

test("a failed upload reports the created ticket and never completes a missing attachment", async ({
  tracker,
}, testInfo) => {
  tracker.rejectUpload();
  const file = testInfo.outputPath("repro.png");
  await writeFile(file, "test image bytes");

  await expect(run(tracker.origin, [file])).rejects.toMatchObject({
    code: 1,
    stdout: `Created WEB-1: ${tracker.origin}/p/WEB/t/WEB-1\n`,
    stderr: expect.stringContaining("attachment repro.png was not confirmed"),
  });
  expect(tracker.requests.map(({ method }) => method)).toEqual(["POST", "POST", "PUT"]);
});

test("an attachment can be retried on the existing ticket without filing another", async ({
  tracker,
}, testInfo) => {
  const file = testInfo.outputPath("repro.png");
  await writeFile(file, "test image bytes");
  const { stdout } = await run(tracker.origin, [file], "WEB-1");
  expect(stdout.trim()).toBe("Attached repro.png");
  expect(tracker.requests.map(({ path }) => path)).toEqual([
    `${attachmentsPath}/uploads`,
    "/store/repro.png",
    attachmentsPath,
  ]);
});

test("a lost create response is reported as uncertain and is never retried", async ({
  tracker,
}) => {
  tracker.dropCreateResponse();
  await expect(run(tracker.origin, [])).rejects.toMatchObject({
    code: 1,
    stdout: "",
    stderr: expect.stringContaining("Ticket creation could not be confirmed"),
  });
  expect(tracker.requests.map(({ path }) => path)).toEqual([ticketPath]);
});

test("refuses to send the API key over plain HTTP to a non-local tracker", async () => {
  await expect(run("http://example.test", [])).rejects.toMatchObject({
    code: 1,
    stdout: "",
    stderr: expect.stringContaining("TICKET_DESK_API_URL must use HTTPS"),
  });
});
