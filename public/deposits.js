import { depositFields, depositValue } from "./assets.js";
import { escapeHtml as html } from "./import-core.js";

function today() {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function setupDeposits({ api, load, money, number }) {
  const $ = id => document.getElementById(id);
  const form = $("depositForm");
  const fields = form.elements;
  const dialog = $("depositDialog");
  const submit = form.querySelector('[type="submit"]');
  let editing;
  let deposits = [];
  let fx;

  function preview() {
    $("maturityField").hidden = fields.type.value !== "term";
    const amount = fields.balance.valueAsNumber;
    const value = depositValue({ balance: amount, currency: fields.currency.value }, fx);
    $("depositPreview").textContent = !Number.isFinite(amount) || amount < 0 ? "" :
      value == null ? "尚無美元匯率，請更新價格" : `台幣等值 ${money(value)}`;
  }

  function open(row) {
    editing = row;
    form.reset();
    $("depositTitle").textContent = row ? "編輯存款" : "新增存款";
    for (const key of ["bank", "currency", "type", "balance", "rate", "asOf", "maturity"]) {
      if (row) fields[key].value = row[key] ?? "";
    }
    if (!row) fields.asOf.value = today();
    $("depositError").hidden = true;
    preview();
    dialog.showModal();
  }

  function status(message) {
    $("depositStatus").hidden = false;
    $("depositStatus").textContent = message;
  }

  async function save(row, values) {
    await api(row ? `/api/deposits/${row.id}` : "/api/deposits", {
      method: row ? "PATCH" : "POST",
      body: { ...values, version: row?.version },
    });
    dialog.close();
    try {
      await load();
      status("存款已更新，歷史快照維持原樣。");
    } catch {
      status("存款已儲存，畫面更新失敗。請重新整理。");
    }
  }

  $("newDeposit").addEventListener("click", () => open());
  for (const id of ["closeDeposit", "cancelDeposit"]) $(id).addEventListener("click", () => dialog.close());
  form.addEventListener("input", preview);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await save(editing, depositFields(Object.fromEntries(new FormData(form))));
    } catch (error) {
      $("depositError").textContent = error.message;
      $("depositError").hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
  $("deposits").addEventListener("click", async event => {
    const button = event.target.closest("[data-deposit]");
    if (!button) return;
    const row = deposits.find(item => item.id === button.dataset.deposit);
    if (!row) return;
    if (button.dataset.action === "edit") return open(row);
    if (!row.archived && !confirm(`停用「${row.bank}」這筆存款？餘額將移出總資產，歷史快照保留。`)) return;
    button.disabled = true;
    try {
      await save(row, { archived: !row.archived });
    } catch (error) {
      status(error.message);
    } finally {
      button.disabled = false;
    }
  });

  function rowHtml(row) {
    const value = depositValue(row, fx);
    const type = row.type === "term" ? "定存" : "活存";
    const maturity = row.maturity ? `${row.maturity} ${row.maturity < today() ? "已到期" : "到期"}` : "";
    return `<div class="deposit-row">
      <div><strong>${html(row.bank)}</strong><small>${html(row.asOf)} 更新</small></div>
      <div><span class="deposit-kind ${row.type === "term" ? "term" : ""}">${type}</span> ${html(row.currency)}
        <small>${html(maturity)}</small></div>
      <div><small>年利率</small>${row.rate == null ? "未填" : number.format(row.rate) + "%"}</div>
      <div class="deposit-amount"><strong>${row.currency === "USD" ? money(row.balance, "USD") : "NT$" + number.format(row.balance)}</strong>
        <small>${row.currency === "USD" ? value == null ? "缺少匯率" : "約 " + money(value) : ""}</small></div>
      <div class="deposit-actions">
        ${row.archived ? "" : `<button data-action="edit" data-deposit="${html(row.id)}">編輯</button>`}
        <button data-action="toggle" data-deposit="${html(row.id)}">${row.archived ? "恢復" : "停用"}</button>
      </div>
    </div>`;
  }

  function render(state) {
    deposits = state.deposits;
    fx = Number(state.prices.fx?.USDTWD?.rate);
    const active = deposits.filter(row => !row.archived).sort((a, b) => a.bank.localeCompare(b.bank, "zh-TW"));
    const inactive = deposits.filter(row => row.archived);
    const banks = [...new Set(active.map(row => row.bank))];
    const { demandTwd, termTwd } = state.totals;
    const total = demandTwd == null || termTwd == null ? "缺少美元匯率" : money(demandTwd + termTwd);
    $("depositSummary").textContent = `${banks.length} 家銀行 · ${active.length} 筆存款 · 合計 ${total}`;
    $("bankNames").replaceChildren(...banks.map(name => new Option(name, name)));
    $("depositRows").innerHTML = active.length ? active.map(rowHtml).join("") : '<p class="empty-note">尚無追蹤中的存款</p>';
    $("inactiveDeposits").hidden = !inactive.length;
    $("inactiveRows").innerHTML = inactive.map(rowHtml).join("");
  }
  return { render };
}
