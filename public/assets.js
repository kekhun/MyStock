export const isBond = category => (category?.assetType ?? (category?.id === "fixed-income" ? "bond" : "stock")) === "bond";

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function decimal(value, max, digits, label) {
  if (!["string", "number"].includes(typeof value) || !/^\d+(\.\d+)?$/.test(String(value)) ||
      Number(value) > max || Number(Number(value).toFixed(digits)) !== Number(value)) {
    throw new Error(`${label}須為 0 至 ${max}，最多 ${digits} 位小數`);
  }
  return Number(value);
}

export function depositFields(input) {
  const bank = typeof input.bank === "string" ? input.bank.trim() : "";
  if (!bank || bank.length > 48 || /[<>\x00-\x1f]|(?:\d[\s-]*){8}/.test(bank)) {
    throw new Error("請填寫銀行名稱或簡稱，請勿輸入帳號");
  }
  const { currency, type, asOf } = input;
  if (!["TWD", "USD"].includes(currency)) throw new Error("幣別須為 TWD 或 USD");
  if (!["demand", "term"].includes(type)) throw new Error("請選擇活存或定存");
  if (!validDate(asOf)) throw new Error("請填寫有效的更新日期");
  const maturity = type === "term" && input.maturity ? input.maturity : null;
  if (maturity && !validDate(maturity)) throw new Error("到期日格式錯誤");
  const balance = decimal(input.balance, 999999999999, 2, "餘額");
  const rate = input.rate == null || input.rate === "" ? null : decimal(input.rate, 100, 5, "年利率 (%)");
  return { bank, type, currency, balance, asOf, rate, maturity };
}

export function updateDeposits(rows, id, body, makeId) {
  if (!id) return [...rows, { id: makeId("deposit"), ...depositFields(body), archived: false, version: 1 }];
  const current = rows.find(row => row.id === id);
  if (!current) throw new Error("找不到這筆存款");
  if (body.version !== current.version) throw new Error("存款已變動，請重新整理後再編輯");
  const fields = typeof body.archived === "boolean" ? { archived: body.archived } : depositFields(body);
  return rows.map(row => row.id === id ? { ...current, ...fields, version: current.version + 1 } : row);
}

export function validateDeposits(rows) {
  if (!Array.isArray(rows) || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("存款備份格式錯誤");
  return rows.map(row => {
    if (typeof row.id !== "string" || !/^deposit-[a-z0-9-]+$/i.test(row.id) || !Number.isSafeInteger(row.version) || row.version < 1 ||
        typeof row.archived !== "boolean") throw new Error("存款備份格式錯誤");
    return { id: row.id, ...depositFields(row), version: row.version, archived: row.archived };
  });
}

export function depositValue(row, fx) {
  if (row.currency === "TWD" || !row.balance) return row.balance;
  return Number.isFinite(fx) && fx > 0 ? row.balance * fx : null;
}

// Keep totals.twd investment-only for older clients and portfolio allocation weights.
export function withAssets(portfolio, deposits = []) {
  const { holdings, allCategories, prices, totals } = portfolio;
  const fx = Number(prices.fx?.USDTWD?.rate);
  const bonds = new Set(allCategories.filter(isBond).map(category => category.id));
  const parts = { stockTwd: 0, bondTwd: 0, demandTwd: 0, termTwd: 0 };
  function accumulate(key, value) {
    parts[key] = parts[key] == null || value == null ? null : parts[key] + value;
  }
  for (const h of holdings) {
    const missingFx = h.currency === "USD" && h.shares && !(Number.isFinite(fx) && fx > 0);
    accumulate(bonds.has(h.categoryId) ? "bondTwd" : "stockTwd", missingFx ? null : h.valueTwd);
  }
  for (const row of deposits) {
    if (!row.archived) accumulate(row.type === "term" ? "termTwd" : "demandTwd", depositValue(row, fx));
  }
  const missingFx = Object.values(parts).includes(null);
  const totalAssetsTwd = missingFx ? null : totals.twd + parts.demandTwd + parts.termTwd;
  return { ...portfolio, deposits, totals: { ...totals, ...parts, totalAssetsTwd } };
}

export function assetSnapshot(portfolio, id, date = new Date()) {
  const { deposits, totals, prices } = portfolio;
  if (totals.totalAssetsTwd == null) throw new Error("缺少美元匯率，請更新價格後再儲存快照");
  const { bySymbol, ...amounts } = totals;
  // A ticker can have a different category at each broker.
  const symbols = structuredClone(bySymbol);
  for (const holding of portfolio.holdings) {
    const split = symbols[holding.symbol].byCategory ??= {};
    const id = holding.categoryId || "uncategorized";
    split[id] = (split[id] || 0) + holding.valueTwd;
  }
  const fx = Number(prices.fx?.USDTWD?.rate);
  return {
    id, date: date.toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }),
    createdAt: date.toISOString(), source: "manual",
    includesDeposits: deposits.length > 0,
    deposits: deposits.filter(row => !row.archived).map(row => ({ ...row, valueTwd: depositValue(row, fx) })),
    usdTwd: fx > 0 ? fx : null,
    totals: { ...amounts },
    bySymbol: symbols,
  };
}

export function timelinePoints(snapshots, scope) {
  return snapshots.filter(s => scope === "investment" ||
    (s.includesDeposits === true && Number.isFinite(s.totals.totalAssetsTwd)))
    .map(snapshot => ({
      snapshot, label: snapshot.date,
      time: Date.parse(snapshot.createdAt || `${snapshot.date}T12:00:00`),
      value: scope === "investment" ? snapshot.totals.twd : snapshot.totals.totalAssetsTwd,
    }));
}
