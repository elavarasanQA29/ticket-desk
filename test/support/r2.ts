/**
 * R2 helpers for tests only: upload the way the browser does, and clean up what tests stored.
 * Uses the R2_* settings from .env.test (loaded by playwright.config.ts).
 */
import { test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { AwsClient } from "aws4fetch";
import type { StartUploadResponse } from "@shared/schemas";

export type UploadFile = { name: string; mimeType: string; buffer: Buffer };

/**
 * The browser's three steps: signed URL from the API, PUT to R2, then complete.
 * Returns the API response of the step that failed, or of the final step.
 */
export async function upload(
  api: APIRequestContext,
  ticketId: string,
  file: UploadFile,
  fields: Record<string, string | number> = {},
): Promise<APIResponse> {
  await skipWithoutR2();
  const started = await api.post(`/api/tickets/${ticketId}/attachments/uploads`, {
    data: { fileName: file.name, contentType: file.mimeType, sizeBytes: file.buffer.length },
  });
  if (started.status() !== 201) return started;
  const { uploadId, uploadUrl, contentType } = (await started.json()) as StartUploadResponse;
  const send = () =>
    fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: new Uint8Array(file.buffer),
    });
  let put = await send();
  // R2 now and then answers 503 ServiceUnavailable; one retry keeps the suite stable.
  if (put.status === 503) put = await send();
  if (!put.ok) throw new Error(`R2 PUT failed (${put.status}): ${await put.text()}`);
  return api.post(`/api/tickets/${ticketId}/attachments`, {
    data: { uploadId, fileName: file.name, ...fields },
  });
}

function r2() {
  const e = process.env;
  const client = new AwsClient({
    accessKeyId: e.R2_ACCESS_KEY_ID ?? "",
    secretAccessKey: e.R2_SECRET_ACCESS_KEY ?? "",
    service: "s3",
    region: "auto",
  });
  return { client, base: `${new URL(e.R2_S3_API_ENDPOINT ?? "").origin}/${e.R2_BUCKET ?? ""}` };
}

let bucketReachable: Promise<boolean> | undefined;

/** True when the R2 bucket in .env.test answers. Checked once per worker. */
export function r2Reachable(): Promise<boolean> {
  bucketReachable ??= (async () => {
    const { client, base } = r2();
    try {
      return (await client.fetch(base, { method: "HEAD" })).ok;
    } catch {
      return false;
    }
  })();
  return bucketReachable;
}

/** Skips the running test when there is no R2 bucket (local runs without Cloudflare). */
export async function skipWithoutR2() {
  test.skip(!(await r2Reachable()), "R2 bucket in .env.test is not reachable");
}

/** Keys stored under a prefix (tests stay far below one page of 1000). */
export async function listKeys(prefix: string): Promise<string[]> {
  const { client, base } = r2();
  const res = await client.fetch(`${base}?list-type=2&prefix=${encodeURIComponent(prefix)}`);
  if (!res.ok) throw new Error(`R2 list failed (${res.status})`);
  const xml = await res.text();
  return [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => m[1] ?? "");
}

/** Remove everything a test organization stored. */
export async function deleteOrgFiles(orgId: string) {
  // Without a bucket nothing was uploaded, so there is nothing to remove.
  if (!(await r2Reachable())) return;
  const { client, base } = r2();
  for (const key of await listKeys(`org/${orgId}/`)) {
    const path = key.split("/").map(encodeURIComponent).join("/");
    await client.fetch(`${base}/${path}`, { method: "DELETE" });
  }
}
