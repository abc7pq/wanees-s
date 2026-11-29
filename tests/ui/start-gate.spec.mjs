import { expect, test } from "@playwright/test";

// «ابدأ مع ونيس» asks for the demo code once (app/lib/start-gate.ts). The other specs start with the code
// already entered (playwright.config storageState); this one starts without it.
const visitor = process.env.WANEES_BASE_URL ?? "http://127.0.0.1:3100";
test.use({ storageState: { cookies: [], origins: [] } });

test("the call and the chat open only after the code 2030, and the browser keeps it", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${visitor}/e/boulevard-world-demo`);
  const chat = page.getByRole("button", { name: /^شات مع ونيس/ });
  await expect(chat).toBeEnabled();
  await chat.click();

  const gate = page.getByRole("dialog", { name: "رمز الدخول" });
  await expect(gate).toBeVisible();
  await expect(page.getByRole("textbox", { name: "قل لي وش بالك" })).toHaveCount(0);
  const code = gate.getByRole("textbox", { name: "رمز الدخول" });
  await code.fill("1234");
  await gate.getByRole("button", { name: "افتح" }).click();
  await expect(gate.getByRole("alert")).toHaveText("الرمز غير صحيح، جرّب مرة ثانية.");

  await code.fill("٢٠٣٠");
  await gate.getByRole("button", { name: "افتح" }).click();
  await expect(gate).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "قل لي وش بالك" })).toBeVisible();

  // Kept for the next visit: no code asked again.
  await page.reload();
  await page.getByRole("button", { name: /^شات مع ونيس/ }).click();
  await expect(page.getByRole("dialog", { name: "رمز الدخول" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "قل لي وش بالك" })).toBeVisible();
});
