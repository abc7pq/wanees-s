import { expect, test } from "@playwright/test";

// Wanees V9.2 — prototype mode in the real page: the app says once that it is a prototype, and a stop the
// scenario engine generated behaves like any activity: asked for in the chat, proposed as a card, approved,
// saved in the route, and reachable on the map with walking directions.
const visitor = process.env.WANEES_BASE_URL ?? "http://127.0.0.1:3100";
const base = "/e/sample-festival";

async function openingBox(page) {
  const box = page.getByRole("textbox", { name: "قل لي وش بالك" });
  const chat = page.getByRole("button", { name: /^شات مع ونيس/ });
  await box.or(chat).first().waitFor();
  if (!(await box.isVisible())) await chat.click();
  return box;
}
function navTab(page, name) {
  return page.getByRole("navigation", { name: "التنقل الرئيسي" }).getByRole("button", { name: new RegExp(`^${name}`) });
}

test("a generated stop is added from the chat, saved in the route and reachable with directions; the app says it is a prototype", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${visitor}${base}`);
  await (await openingBox(page)).fill("طلعة شباب، عندنا ساعتين");
  await page.getByRole("button", { name: /^يلا/ }).click();
  await expect(page.getByRole("heading", { name: "مسارك الليلة" })).toBeVisible();
  // Said once, at the level of the screen; the conversation itself stays natural.
  await expect(page.locator(".visitor-note.next-stop-foot")).toContainText("نموذج أولي");

  await navTab(page, "الرئيسية").click();
  const composer = page.getByRole("textbox", { name: "اكتب طلبك" });
  const log = page.getByRole("log");
  await composer.fill("أضف ركن الليموناضة");
  await composer.press("Enter");
  // In the chat a change waits for the visitor's approval, generated stop or not.
  const approve = log.locator(".a2ui-surface").last().getByRole("button", { name: "اعتمد الاقتراح" });
  await expect(approve).toBeVisible();
  await expect(log.locator(".bubble.agent").last()).not.toContainText(/محاكاة|تجريبي/);
  const sheet = page.getByRole("dialog", { name: "اقتراح تعديل المسار" });
  if (await sheet.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  }
  await approve.click();
  await expect(approve).toBeDisabled();

  await navTab(page, "مساري").click();
  const stop = page.locator(".stop-card").filter({ hasText: "ركن الليموناضة" }).first();
  await expect(stop).toBeVisible();
  // The same route, read back from the server: the stop is a real catalog row with its stored price.
  const saved = await page.evaluate(async () => (await (await fetch("/api/v1/events/sample-festival/itinerary")).json()).data.itinerary.stops);
  const lemonade = saved.find((item) => item.act_id === "sim-sample-zone-treat");
  expect(lemonade, "saved in the visitor's route").toBeTruthy();
  expect(lemonade.price).toBe(14);
  expect(lemonade.end - lemonade.start).toBe(10);
  // Point-to-point directions end at a walkway node of the prototype map.
  const route = await page.evaluate(async () => {
    const response = await fetch("/api/v1/events/sample-festival/directions?to=sim-sample-zone-treat");
    return { status: response.status, body: await response.json() };
  });
  expect(route.status).toBe(200);
  expect(route.body.data.pathNodes.length).toBeGreaterThan(0);
  expect(Number.isFinite(route.body.data.totalWalkMin)).toBe(true);
});
