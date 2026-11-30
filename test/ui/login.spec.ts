import { expect, test } from "@playwright/test";

test("keeps login fields while rechecking the session after switching tabs", async ({ page }) => {
  let holdRecheck = false;
  let finishRecheck = () => {};
  const recheck = new Promise<void>((resolve) => {
    finishRecheck = resolve;
  });
  await page.route("**/api/me", async (route) => {
    if (holdRecheck) await recheck;
    await route.fulfill({ status: 401 });
  });
  await page.goto("/login");

  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password", { exact: true });
  await email.fill("demo@example.test");
  await password.fill("draft-password");

  const request = page.waitForRequest("**/api/me");
  const response = page.waitForResponse("**/api/me");
  holdRecheck = true;
  try {
    await page.evaluate(() => {
      for (const value of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, value });
        window.dispatchEvent(new Event("visibilitychange"));
      }
      Reflect.deleteProperty(document, "visibilityState");
    });
    await request;
    await expect(email).toHaveValue("demo@example.test", { timeout: 5_000 });
    await expect(password).toHaveValue("draft-password");
  } finally {
    finishRecheck();
  }
  expect((await response).status()).toBe(401);
  await expect(email).toHaveValue("demo@example.test");
  await expect(password).toHaveValue("draft-password");
});
