import test from "node:test";
import assert from "node:assert/strict";
import { buildPortfolio } from "../server.mjs";
import { assetSnapshot, withAssets } from "../public/assets.js";
import { allocationData } from "../public/allocation.js";

function portfolio() {
  const base = { symbol: "ABC", currency: "TWD", market: "TW" };
  return buildPortfolio({
    holdings: [
      { ...base, shares: 1, broker: "A", categoryId: "core" },
      { ...base, shares: 2, broker: "B", categoryId: "extra" },
      { ...base, shares: 1, broker: "C", categoryId: "core" },
    ],
    categories: [], settings: {}, prices: { quotes: { ABC: { price: 100 } } },
    snapshots: [{ id: "old", date: "2025-01-01", totals: { twd: 500 } }],
  });
}

test("split symbol is summed within categories and kept separate across brokers", () => {
  const p = portfolio();
  const first = assetSnapshot(p, "first");
  p.snapshots.push(first);
  for (const source of [null, first]) {
    const { rows } = allocationData(p, source, "byCategory");
    assert.deepEqual(rows.map(r => r.stocks), [[["ABC", 200]], [["ABC", 200]]]);
    const brokers = allocationData(p, source, "byBroker");
    assert.deepEqual(brokers.rows[0].stocks, [["ABC", 200]]);
    assert.equal(brokers.rows[0].id, "B");
  }
  assert.equal(allocationData(p, first, "byCategory").rows[0].change, null);
  delete first.bySymbol.ABC.byCategory;
  assert.ok(allocationData(p, first, "byCategory").rows.every(r => r.stocks === null));
});

test("compare with the preceding recorded allocation and retain removed rows in details", () => {
  const p = portfolio();
  p.snapshots.push({ id: "before", totals: { byCategory: { core: 1, former: 3 } } });
  const snap = assetSnapshot(p, "selected");
  p.snapshots.push(snap, { id: "after", totals: { byCategory: { other: 10 } } });
  const { rows, previous } = allocationData(p, snap, "byCategory");
  assert.equal(previous.id, "before");
  assert.deepEqual(rows.map(r => [r.id, r.change]), [["core", 25], ["extra", 50], ["former", -75]]);
  assert.equal(allocationData(p, null, "byCategory").previous.id, "after");
});

test("cash scope includes active bank balances and compares only recorded combined totals", () => {
  const base = portfolio();
  const deposits = [
    { bank: "A", type: "demand", balance: 50, currency: "TWD" },
    { bank: "A", type: "demand", balance: 50, currency: "TWD" },
    { bank: "B", type: "term", balance: 10, currency: "USD" },
    { bank: "B", type: "term", balance: 100, currency: "USD", archived: true },
  ];
  const atRate = rate => withAssets({ ...base, prices: { fx: { USDTWD: { rate } } } }, deposits);
  const legacy = assetSnapshot(base, "legacy");
  const first = assetSnapshot(atRate(30), "first");
  const p = atRate(32);
  p.snapshots.push(legacy, first);
  assert.equal(allocationData(p, null, "byCategory").total, 400);
  assert.equal(allocationData(p, null, "byBroker", true).total, 400);
  const current = allocationData(p, null, "byCategory", true);
  assert.equal(current.total, 820);
  assert.equal(current.previous.id, "first");
  assert.deepEqual(current.rows[0].stocks, [["B", 320]]);
  assert.deepEqual(current.rows.at(-1).stocks, [["A", 100]]);
  assert.equal(current.rows[0].change, (320 / 820 - 300 / 800) * 100);
  const historical = allocationData(p, first, "byCategory", true);
  assert.equal(historical.total, 800);
  assert.equal(historical.previous, undefined);
  assert.deepEqual(historical.rows[0].stocks, [["B", 300]]);
  assert.equal(historical.rows[0].weight, .375);
  const old = allocationData(p, legacy, "byCategory", true);
  assert.equal(old.total, 400);
  assert.equal(old.combined, false);
  assert.match(old.unavailable, /未記錄/);
  assert.match(allocationData(atRate(0), null, "byCategory", true).unavailable, /匯率/);
});
