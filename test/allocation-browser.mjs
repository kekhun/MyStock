import assert from "node:assert/strict";

export async function checkCharts(page, docs, shot) {
  const names = ["公司股票", "美國大盤", "科技成長", "全球股票", "高股息", "長期美債", "短期美債", "金融股", "台灣大盤", "歐洲市場", "新興市場", "醫療保健", "原物料", "其他小型股"];
  const colors = ["e13937","2764ce","7651dc","039c71","c47715","ea4e99","24b7d4","84a62a","99334d","467899","9999ee","da7a46","7f7373","329f85"];
  docs.categories = names.map((name, i) => ({ name, id: "c" + i, color: "#" + colors[i], order: i }));
  docs.holdings = docs.categories.map(({ id }, i) => ({
    categoryId: id, id: "h" + i, shares: (14 - i) ** 2 * 100, symbol: "TEST" + i,
    broker: i === 0 ? "E*TRADE Stock Plan (RS)" : "測試券商 " + i, market: "TW", currency: "TWD",
  }));
  docs.prices.quotes = Object.fromEntries(docs.holdings.map(h => [h.symbol, { price: 100 }]));
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.reload();
  const category = page.locator("#categoryChart");
  const broker = page.locator("#brokerChart");
  const legend = category.locator(".allocation-legend");
  const ring = category.locator("svg");
  const dialog = page.locator("#allocationDialog");
  await legend.locator("button").last().waitFor();
  await page.click("#saveSnapshot");
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("投資與存款快照"));
  const oldId = docs.snapshots.at(-1).id;
  docs.holdings.reverse();
  docs.holdings[0].shares = 200;
  await page.reload();
  await category.scrollIntoViewIfNeeded();
  assert.equal(await legend.locator("button").count(), 14);
  assert.equal(await broker.locator("path").count(), 14);
  const color = () => broker.locator("button[data-index]").filter({ hasText: "E*TRADE" }).evaluate(el => el.style.getPropertyValue("--color"));
  const before = await color();
  const point = async fraction => {
    const box = await ring.boundingBox();
    return [box.x + box.width * (.5 + .4 * Math.sin(fraction * Math.PI * 2)),
      box.y + box.height * (.5 - .4 * Math.cos(fraction * Math.PI * 2))];
  };
  await page.mouse.move(...await point(.999));
  assert.match(await category.locator(".ring-value").innerText(), /其他小型股/);
  assert.ok(await legend.evaluate(el => el.scrollTop > 0));
  await shot("allocation-desktop");
  await legend.locator("button").last().click();
  await page.mouse.move(0, 0);
  assert.equal(await ring.locator("path.is-active").count(), 1);
  await category.locator("[data-mode='']").click();
  assert.match(await dialog.locator("details[open]").innerText(), /TEST13/);
  await page.keyboard.press("Escape");
  await broker.locator('[data-mode=bars]').click();
  await page.click('[data-allocation-view=snapshot]');
  await page.selectOption("#allocationSnapshotSelect", oldId);
  assert.equal(await color(), before);
  assert.match(await category.locator(".ring-value").innerText(), /10,150,000/);
  await page.click('[data-allocation-view=current]');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await legend.locator("button").last().waitFor();
  assert.equal(await broker.getAttribute("data-view"), "bars");
  await category.evaluate(el => el.scrollIntoView({ block: "start" }));
  const y = await page.evaluate(() => scrollY);
  const tap = async fraction => page.touchscreen.tap(...await point(fraction));
  await tap(.05);
  assert.match(await category.locator(".ring-value").innerText(), /公司股票/);
  await tap(.24);
  assert.match(await category.locator(".ring-value").innerText(), /美國大盤/);
  await tap(.24);
  assert.equal(await ring.locator(".is-active").count(), 0);
  await tap(.99);
  assert.ok(await legend.evaluate(el => el.scrollTop > 0));
  assert.equal(await page.evaluate(() => scrollY), y);
  await legend.locator("button").last().tap();
  await shot("allocation-mobile");
  assert.match(await category.locator(".ring-value").innerText(), /其他小型股/);
  await category.locator("[data-mode='']").tap();
  await dialog.locator("details[open]").waitFor();
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await shot("allocation-sheet");
  assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth), false);
  await dialog.locator("button").tap();
  await category.locator("h2").tap();
  assert.equal(await ring.locator(".is-active").count(), 0);
  await category.locator("[data-mode=bars]").tap();
  await shot("allocation-bars");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  console.log("Passed desktop hover, pin, 14 rows, history, color stability, touch selection, sheet, bars and persistence.");
}
