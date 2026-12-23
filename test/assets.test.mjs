import test from "node:test";
import assert from "node:assert/strict";
import { buildPortfolio } from "../server.mjs";
import { assetSnapshot, depositFields, timelinePoints, updateDeposits, validateDeposits } from "../public/assets.js";

const row = { bank: "測試甲", currency: "TWD", type: "demand", balance: 500, asOf: "2026-08-01" };
const add = (rows, item) => updateDeposits(rows, null, item, prefix => prefix + "-" + rows.length);
const rows = add(add([], row), { ...row, bank: "測試乙", type: "term", currency: "USD", balance: 100, rate: "1.23456", maturity: "2027-01-01" });
const data = {
  holdings: [{ symbol: "ABC", shares: 2, currency: "USD", market: "US", categoryId: "core" },
    { symbol: "XYZ", shares: 4, currency: "TWD", market: "TW", categoryId: "fixed-income" }],
  categories: [{ id: "core" }, { id: "fixed-income" }],
  prices: { fx: { USDTWD: { rate: 30 } }, quotes: { ABC: { price: 10 }, XYZ: { price: 25 } } },
  settings: {}, snapshots: [],
};

test("legacy documents, bond classification and multi-currency deposits", () => {
  const old = buildPortfolio(data);
  assert.equal(old.totals.totalAssetsTwd, 700);
  assert.equal(assetSnapshot(old, "a").includesDeposits, false);
  const p = buildPortfolio({ ...data, deposits: rows });
  const t = p.totals;
  assert.deepEqual([t.stockTwd, t.bondTwd, t.demandTwd, t.termTwd, t.twd, t.totalAssetsTwd], [600, 100, 500, 3000, 700, 4200]);
  assert.equal(p.allocationRows[0].weight, 600 / 700);
  const switched = buildPortfolio({ ...data, categories: [{ id: "core", assetType: "bond" }, { id: "fixed-income", assetType: "stock" }] });
  assert.equal(switched.totals.bondTwd, 600);
});

test("historical investment values stay comparable without backfilling balances", () => {
  const old = { date: "2025-01-01", totals: { twd: 600 } };
  const first = assetSnapshot(buildPortfolio({ ...data, deposits: rows }), "b", new Date("2026-07-31T19:00Z"));
  assert.equal(first.date, "2026-08-01");
  const removed = rows.map(r => ({ ...r, archived: true }));
  const next = assetSnapshot(buildPortfolio({ ...data, deposits: removed }), "c");
  const history = [old, first, next];
  assert.deepEqual(timelinePoints(history, "investment").map(p => p.value), [600, 700, 700]);
  assert.deepEqual(timelinePoints(history, "total").map(p => p.value), [4200, 700]);
  assert.equal(first.deposits[1].valueTwd, 3000);
  assert.equal(first.usdTwd, 30);
  assert.equal(first.bySymbol.ABC.shares, 2);
  assert.deepEqual(next.deposits, []);
  assert.deepEqual(old, { date: "2025-01-01", totals: { twd: 600 } });
});

test("missing FX never silently zeroes a dollar deposit", () => {
  const missing = buildPortfolio({ ...data, deposits: rows, holdings: [], prices: {} });
  assert.equal(missing.totals.totalAssetsTwd, null);
  assert.equal(missing.totals.demandTwd, 500);
  assert.throws(() => assetSnapshot(missing, "d"), /匯率/);
});

test("validated deposits round trip, detect stale edits and ignore account fields", () => {
  assert.deepEqual(validateDeposits(rows), rows);
  assert.throws(() => validateDeposits([rows[0], rows[0]]));
  for (const bad of [{ bank: "123456789" }, { balance: -2 }, { balance: "" }, { currency: "EUR" }, { asOf: "2026-02-29" }, { rate: "NaN" }]) {
    assert.throws(() => depositFields({ ...row, ...bad }));
  }
  const edited = updateDeposits(rows, rows[1].id, { ...row, account: "ignored", version: 1 });
  assert.equal(edited[1].maturity, null);
  assert.equal(edited[1].account, undefined);
  assert.throws(() => updateDeposits(edited, rows[1].id, { version: 1, archived: true }), /變動/);
});
