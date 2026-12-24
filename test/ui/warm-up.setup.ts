import { test } from "@playwright/test";

/**
 * `next dev` compiles each route on its first visit, which can outlast a UI assertion on a cold
 * start. Compile the screens the UI tests open before they run.
 */
test("compile the app routes", async ({ request }) => {
  test.setTimeout(180_000);
  for (const path of [
    "/",
    "/login",
    `/invite/${crypto.randomUUID()}`,
    "/dashboard",
    "/projects",
    "/p/WEB",
    "/p/WEB/t/WEB-1",
    "/p/WEB/archive",
    "/my-work",
    "/profile",
    "/settings/columns",
    "/settings/members",
    "/settings/api-keys",
  ]) {
    await request.get(path);
  }
});
