/**
 * Attachment storage: Cloudflare R2 through its S3-compatible API (signed with aws4fetch).
 *
 * File bytes never pass through the app: after its own
 * permission check the API hands the browser a short-lived signed URL to PUT or GET the object
 * directly. The bucket stays private; its CORS rule must allow PUT with Content-Type from APP_URL.
 */
import { AwsClient } from "aws4fetch";
import { env } from "../env";

/** How long a signed upload URL works. */
const UPLOAD_TTL_SECONDS = 60 * 60;
/** Signed download URLs are valid this long… */
const DOWNLOAD_TTL_SECONDS = 2 * 60 * 60;
/**
 * …and are signed with a time rounded down to this window, so the same file gets the same URL
 * for a while and the browser can cache it (a new URL per request would defeat the cache).
 */
const DOWNLOAD_WINDOW_MS = 30 * 60 * 1000;

let client: AwsClient | undefined;

function r2() {
  const e = env();
  client ??= new AwsClient({
    accessKeyId: e.R2_ACCESS_KEY_ID,
    secretAccessKey: e.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
  // The endpoint may include the bucket as a path (the dashboard shows it that way).
  return { client, base: `${new URL(e.R2_S3_API_ENDPOINT).origin}/${e.R2_BUCKET}` };
}

const objectUrl = (base: string, key: string) =>
  new URL(`${base}/${key.split("/").map(encodeURIComponent).join("/")}`);

/** `20261125T120000Z`, the format SigV4 expects. */
const amzDate = (ms: number) => new Date(ms).toISOString().replace(/[:-]|\.\d{3}/g, "");

async function check(res: Response, action: string) {
  if (res.ok) return res;
  const detail = await res.text().catch(() => "");
  throw new Error(`R2 ${action} failed (${res.status}): ${detail.slice(0, 300)}`);
}

/**
 * Signed PUT URL for one object. Content-Type and Content-Length are signed, so R2 rejects an
 * upload of another size or type than the API approved. Evidence URLs also sign a condition
 * that prevents replacing the uploaded object after its contents have been checked.
 */
export async function signUpload(
  key: string,
  contentType: string,
  sizeBytes: number,
  { createOnly = false } = {},
) {
  const { client, base } = r2();
  const url = objectUrl(base, key);
  url.searchParams.set("X-Amz-Expires", String(UPLOAD_TTL_SECONDS));
  const headers = new Headers({ "Content-Type": contentType, "Content-Length": String(sizeBytes) });
  if (createOnly) headers.set("If-None-Match", "*");
  const signed = await client.sign(url.toString(), {
    method: "PUT",
    headers,
    aws: { signQuery: true, allHeaders: true },
  });
  return { url: signed.url, expiresAt: Date.now() + UPLOAD_TTL_SECONDS * 1000 };
}

/** Signed GET URL. R2 answers with these response headers (and handles Range requests). */
export async function signDownload(
  key: string,
  headers: { contentType: string; contentDisposition: string; cacheControl: string },
) {
  const { client, base } = r2();
  const url = objectUrl(base, key);
  url.searchParams.set("X-Amz-Expires", String(DOWNLOAD_TTL_SECONDS));
  url.searchParams.set("response-content-type", headers.contentType);
  url.searchParams.set("response-content-disposition", headers.contentDisposition);
  url.searchParams.set("response-cache-control", headers.cacheControl);
  const windowStart = Math.floor(Date.now() / DOWNLOAD_WINDOW_MS) * DOWNLOAD_WINDOW_MS;
  const signed = await client.sign(url.toString(), {
    method: "GET",
    aws: { signQuery: true, datetime: amzDate(windowStart) },
  });
  return signed.url;
}

/** Size and type of an object, or null if it doesn't exist. */
export async function headFile(
  key: string,
): Promise<{ sizeBytes: number; contentType: string } | null> {
  const { client, base } = r2();
  const res = await client.fetch(objectUrl(base, key).toString(), { method: "HEAD" });
  if (res.status === 404) return null;
  await check(res, "head");
  return {
    sizeBytes: Number(res.headers.get("Content-Length") ?? "0"),
    contentType: res.headers.get("Content-Type") ?? "application/octet-stream",
  };
}

/** The first `bytes` bytes of an object (to check a file's real type). */
export async function readFileStart(key: string, bytes: number): Promise<Uint8Array> {
  const { client, base } = r2();
  const res = await client.fetch(objectUrl(base, key).toString(), {
    headers: { Range: `bytes=0-${bytes - 1}` },
  });
  await check(res, "read");
  return new Uint8Array(await res.arrayBuffer()).slice(0, bytes);
}

export async function deleteFile(key: string): Promise<void> {
  const { client, base } = r2();
  const res = await client.fetch(objectUrl(base, key).toString(), { method: "DELETE" });
  if (res.status !== 404) await check(res, "delete");
}
