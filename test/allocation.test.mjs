import test from "node:test";
import assert from "node:assert/strict";
import { buildPortfolio } from "../server.mjs";
import { assetSnapshot } from "../public/assets.js";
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
