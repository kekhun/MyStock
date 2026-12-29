// Exercise the Pages frontend with synthetic data. No real account or database writes.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const live = process.env.MYSTOCK_LIVE === "1";
const url = "https://kekhun.github.io/MyStock/";
const artifacts = process.env.MYSTOCK_TEST_ARTIFACTS;
if (artifacts) await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 920 }, hasTouch: true });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.stack));
  const quote = { price: 100, asOf: new Date().toISOString(), source: "test" };
  const old = { id: "old", date: "2025-01-02", totals: { twd: 2000 } };
  const docs = {
    holdings: [{ broker: "Test", market: "TW", currency: "TWD", shares: 20, symbol: "TEST", id: "test", categoryId: "fixed-income" }],
    categories: [{ name: "債券", id: "fixed-income", color: "#067a58", order: 1 }],
    snapshots: [structuredClone(old)], settings: {},
    prices: { quotes: { TEST: quote }, fx: { USDTWD: { rate: 30, source: "test", asOf: quote.asOf } } },
  };
  const user = { id: "test-owner", email: "test@example.invalid" };
  await page.route("**/*", route => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin === "https://testing.supabase.co") {
      if (u.pathname === "/auth/v1/token") return route.fulfill({ json: {
        user, access_token: "test-token", refresh_token: "test-refresh", expires_in: 3600, token_type: "bearer",
      } });
      if (u.pathname === "/auth/v1/user") return route.fulfill({ json: user });
      if (u.pathname === "/rest/v1/mystock_documents") {
        assert.equal(req.headers().authorization, "Bearer test-token");
        if (req.method() === "GET") {
          assert.equal(u.searchParams.get("user_id"), "eq." + user.id);
          return route.fulfill({ json: Object.entries(docs).map(([name, value]) => ({ name, value })) });
        }
        const payload = req.postDataJSON();
        assert.equal(payload.user_id, user.id);
        assert.equal(u.searchParams.get("on_conflict"), "user_id,name");
        docs[payload.name] = payload.value;
        return route.fulfill({ status: 201, body: "" });
      }
    }
    if (u.hostname === "cpx.cbc.gov.tw") return route.fulfill({ json: [{ date: "2026-01-01", rate: 32 }] });
    if (req.method() === "GET" && u.hostname === "cdn.jsdelivr.net") return route.continue();
    if (req.method() === "GET" && req.url().startsWith(url)) {
      const file = u.pathname.slice("/MyStock/".length) || "index.html";
      if (file === "config.js") return route.fulfill({ contentType: "text/javascript",
        body: 'window.MYSTOCK_CONFIG={supabaseUrl:"https://testing.supabase.co",supabaseAnonKey:"test-public"}' });
      if (live) return route.continue();
      if (/^(vendor\/lucide\/icons\/)?[\w.-]+\.(js|css|html|svg)$/.test(file)) return route.fulfill({ path: path.resolve("public", file) });
    }
    errors.push("Unexpected request " + u.hostname + u.pathname);
    return route.abort();
  });
  const shot = async name => artifacts && page.screenshot({ path: path.join(artifacts, name + ".png") });
  const wait = (selector, value) => page.waitForFunction(([s, text]) => document.querySelector(s)?.textContent.includes(text), [selector, value]);
  const tab = name => page.click('[data-tab="' + name + '"]');
  const field = name => page.locator("#depositForm [name=" + name + "]");
  const submit = () => page.click("#depositForm [type=submit]");
  await page.goto(url);
  await page.fill("#supabaseAuthForm [name=email]", user.email);
  await page.fill("#supabaseAuthForm [name=password]", "placeholder");
  await page.click("#supabaseAuthForm [value=signin]");
  await wait("#historyNote", "未包含銀行存款");
  await tab("deposits");
  await page.click("#newDeposit");
  await field("bank").fill("測試銀行甲");
  await field("balance").fill("1000");
  await submit();
  await wait("#depositSummary", "1 筆");
  await page.click("#newDeposit");
  await field("bank").fill("測試銀行乙");
  await field("type").selectOption("term");
  await field("currency").selectOption("USD");
  await field("balance").fill("100");
  await field("rate").fill("2.5");
  await field("maturity").fill("2029-01-01");
  await wait("#depositPreview", "3,000");
  await submit();
  await wait("#depositSummary", "2 家銀行");
  await shot("banks-desktop");
  assert.deepEqual(await page.locator(".kpi strong").allTextContents(), ["NT$6,000","NT$0","NT$2,000","NT$1,000","NT$3,000"]);
  await tab("settings");
  page.once("dialog", d => d.accept());
  await page.setInputFiles("#importBackup", { name: "old.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...docs, deposits: undefined })) });
  await wait("#status", "完整備份已匯入");
  assert.equal(docs.deposits.length, 2);
  await tab("dashboard");
  await page.click("#saveSnapshot");
  await wait("#status", "投資與存款快照");
  await wait("#timelineSummary", "0%");
  await page.selectOption("#timelineScope", "total");
  await wait("#timelineSummary", "只有一筆");
  assert.doesNotMatch(await page.innerText("#timelineSummary"), /%/);
  await page.click("#refreshPrices");
  await wait("#kpis", "6,200");
  assert.equal(docs.snapshots.length, 2);
  await page.click("#saveSnapshot");
  await wait("#timelineSummary", "3.3%");
  await shot("banks-overview");
  assert.deepEqual(docs.snapshots[0], old);
  assert.equal(docs.snapshots[1].totals.totalAssetsTwd, 6000);
  assert.equal(docs.snapshots[2].totals.totalAssetsTwd, 6200);
  assert.equal(docs.snapshots[2].totals.twd, 2000);
  await page.setViewportSize({ width: 375, height: 830 });
  await shot("banks-overview-mobile");
  await tab("deposits");
  await page.locator("#depositRows").scrollIntoViewIfNeeded();
  await shot("banks-mobile");
  const term = page.locator(".deposit-row").filter({ hasText: "測試銀行乙" });
  await term.locator('[data-action="edit"]').click();
  await shot("banks-dialog");
  await field("balance").fill("200");
  await submit();
  await wait("#kpis", "9,400");
  page.once("dialog", d => d.accept());
  await term.locator('[data-action="toggle"]').click();
  await wait("#kpis", "3,000");
  await page.click("#inactiveDeposits summary");
  await term.locator('[data-action="toggle"]').click();
  await wait("#kpis", "9,400");
  assert.equal(docs.snapshots[2].deposits[1].balance, 100);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const { checkCharts } = await import("./allocation-browser.mjs");
  await checkCharts(page, docs, shot);
  assert.deepEqual(errors, []);
  console.log("Passed", live ? "Pages" : "local assets", "with mocked auth, data & FX. CRUD, old restore, history, totals, mobile.");
} finally {
  await browser.close();
}
