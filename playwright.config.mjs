import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/ui",
  testMatch: "**/*.spec.mjs",
  // Refuses to start unless WANEES_UI_DATABASE_URL names a throwaway database (tests/ui/db-guard.mjs).
  globalSetup: "./tests/ui/db-guard.mjs",
  timeout: 90_000,
  // Some steps wait on the server: building the first plan, or a route from a GPS fix. On a cold CI runner
  // with two browsers at once these took just over the default 5 s (WebKit app-shell.spec.mjs:27 on PR #20).
  expect: { timeout: 15_000 },
  workers: 2,
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    ignoreHTTPSErrors: process.env.WANEES_UI_LOCAL_CERT === "1",
    // The app's service worker (app/public/sw.js) calls skipWaiting + clients.claim, so it can take
    // control of the page mid-test. Once it does, WebKit sends the page's fetches through it and they
    // bypass page.route(): mocked crowd/live data is replaced by the real server's and route.abort()
    // stops working (the board.spec.mjs:94 WebKit failures). No UI test exercises the worker itself.
    serviceWorkers: "block",
    // Every test starts past the demo code on «ابدأ مع ونيس» (app/lib/start-gate.ts); start-gate.spec.mjs
    // clears it to check the code itself. A cookie is per host, so it covers every port the runner uses.
    storageState: { cookies: ["127.0.0.1", "localhost"].map((domain) => ({ name: "wanees_start", value: "1", domain, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" })), origins: [] },
  },
  projects: ["chromium", "firefox", "webkit"].map((browserName) => ({ name: browserName, use: { browserName } })),
});
