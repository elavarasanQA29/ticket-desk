import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { buffer } from "node:stream/consumers";
import { parseArgs } from "node:util";

const {
  values: { workers },
} = parseArgs({ options: { workers: { type: "string", default: "1" } } });

// Exercise the real bug API and database with transient local storage. Signature enforcement
// and storage-provider behavior are covered only when the suite runs against a test R2 bucket.
process.loadEnvFile(".env.test");
const bucket = process.env.R2_BUCKET;
const objects = new Map();
const storage = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const key = decodeURIComponent(url.pathname.slice(bucket.length + 2));
  if (url.pathname === `/${bucket}`) {
    const prefix = url.searchParams.get("prefix");
    if (req.method === "GET" && prefix !== null) {
      const keys = [...objects.keys()].filter((name) => name.startsWith(prefix));
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        `<ListBucketResult>${keys.map((name) => `<Contents><Key>${name}</Key></Contents>`).join("")}</ListBucketResult>`,
      );
      return;
    }
    res.writeHead(req.method === "HEAD" ? 200 : 405).end();
    return;
  }
  if (req.method === "PUT") {
    const body = await buffer(req);
    if (req.headers["if-none-match"] === "*" && objects.has(key)) {
      res.writeHead(412).end();
      return;
    }
    objects.set(key, { body, type: req.headers["content-type"] ?? "application/octet-stream" });
    res.writeHead(200).end();
    return;
  }
  if (req.method === "DELETE") {
    objects.delete(key);
    res.writeHead(204).end();
    return;
  }

  const object = objects.get(key);
  if (object && (req.method === "GET" || req.method === "HEAD")) {
    const range = req.method === "GET" && /^bytes=0-(\d+)$/.exec(req.headers.range ?? "");
    const body = range ? object.body.subarray(0, Number(range[1]) + 1) : object.body;
    if (range) res.setHeader("Content-Range", `bytes 0-${body.length - 1}/${object.body.length}`);
    res.writeHead(range ? 206 : 200, {
      "Content-Type": object.type,
      "Content-Length": String(body.length),
    });
    res.end(req.method === "GET" ? body : undefined);
    return;
  }
  res.writeHead(404).end();
});

storage.listen(0, "127.0.0.1");
await once(storage, "listening");
try {
  const { port } = storage.address();
  const cli = fileURLToPath(new URL("../../node_modules/@playwright/test/cli.js", import.meta.url));
  const run = spawn(
    process.execPath,
    [cli, "test", "--project=api", "test/api/bug-evidence", `--workers=${workers}`],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        TICKET_DESK_TEST_STORAGE_URL: `http://127.0.0.1:${port}`,
      },
    },
  );
  const [code] = await once(run, "exit");
  process.exitCode = code ?? 1;
} finally {
  storage.close();
}
