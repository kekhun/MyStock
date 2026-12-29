import { escapeHtml as html } from "./import-core.js";
import { brokerAccountLabel } from "./stock-plan.js";

const pct = new Intl.NumberFormat("zh-TW", { style: "percent", maximumFractionDigits: 2 });
const share = n => n > 0 && n < 0.0001 ? "&lt;0.01%" : pct.format(n);
const sum = values => Object.values(values).reduce((acc, n) => acc + n, 0);

export function allocationData(state, snapshot, key) {
  const source = snapshot ?? state;
  const values = source.totals[key] || {};
  const total = sum(values);
  const history = state.snapshots;
  const cursor = snapshot ? history.findIndex(s => s.id === snapshot.id) : history.length;
  const previous = history.slice(0, Math.max(cursor, 0)).findLast(s => s.totals?.[key] && sum(s.totals[key]) > 0);
  const prior = previous?.totals[key] ?? {};
  const priorTotal = sum(prior);
  const symbols = new Map();
  function add(id, ticker, amount) {
    if (!(amount > 0)) return;
    if (!symbols.has(id)) symbols.set(id, new Map());
    const map = symbols.get(id);
    map.set(ticker, (map.get(ticker) || 0) + amount);
  }
  if (snapshot) {
    for (const [ticker, item] of Object.entries(snapshot.bySymbol ?? {})) {
      const split = key === "byBroker" ? item.brokers :
        item.byCategory ?? { [item.categoryId || "uncategorized"]: item.valueTwd };
      for (const [id, amount] of Object.entries(split ?? {})) add(id, ticker, amount);
    }
  } else {
    for (const h of state.holdings) {
      add(key === "byBroker" ? h.broker || "未設定券商" : h.categoryId || "uncategorized", h.symbol, h.valueTwd);
    }
  }
  const rows = [...new Set([...Object.keys(values), ...Object.keys(prior)])].map(id => {
    const value = values[id] || 0;
    const weight = total ? value / total : 0;
    const change = priorTotal && total && source.totals[key] ? (weight - (prior[id] || 0) / priorTotal) * 100 : null;
    const stocks = [...(symbols.get(id) ?? [])].sort((a, b) => b[1] - a[1]);
    const matched = Math.abs(stocks.reduce((n, [, amount]) => n + amount, 0) - value) < 0.01;
    return { id, value, weight, change, stocks: matched && stocks.length ? stocks : null };
  }).filter(r => r.value > 0 || (r.change != null && r.change < 0)).sort((a, b) => b.value - a.value);
  return { rows, total, previous };
}

function brokerColors(state) {
  const ids = new Set([...state.holdings, ...state.archivedHoldings].map(h => h.broker || "未設定券商"));
  for (const s of state.snapshots) for (const name of Object.keys(s.totals.byBroker ?? {})) ids.add(name);
  const palette = ["#2563eb", "#059669", "#d97706", "#7c3aed", "#dc4663", "#0891b2", "#648526", "#a64d9a",
    "#47617e", "#ef7441", "#249790", "#9394dc", "#ba8d33", "#b63a36", "#2277a5", "#895e4a"];
  return new Map([...ids].sort().map((id, i) => [id, palette[i] ?? `hsl(${i * 137.5 % 360} 55% 48%)`]));
}

function arc(start, end, i, color) {
  const xy = a => `${100 + 80 * Math.sin(a)} ${100 - 80 * Math.cos(a)}`;
  // Two arcs also represent a full circle when only one category exists.
  return `<path data-index="${i}" stroke="${color}" d="M${xy(start)} A80 80 0 0 1 ${xy((start + end) / 2)} A80 80 0 0 1 ${xy(end)}"/>`;
}

function icon(name, label, mode = "") {
  return `<button type="button" class="allocation-icon" aria-label="${label}" title="${label}" data-mode="${mode}">
    <i style="--icon:url('./vendor/lucide/icons/${name}.svg')"></i></button>`;
}

function delta(change) {
  if (change == null) return "<span>—</span>";
  const rounded = Number(change.toFixed(2));
  return `<span class="${rounded > 0 ? "positive" : rounded < 0 ? "negative" : ""}">${rounded > 0 ? "+" : ""}${rounded.toFixed(2)}</span>`;
}

function openDetails(dialog, model, selected, money) {
  const { title, rows, total, date, previous } = model;
  const compare = previous && total ? `與 ${html(previous.date)} 快照比較` : "尚無可比較的配置";
  dialog.innerHTML = `<header><div><h2 id="allocationTitle">${title}明細</h2>
      <p>${html(date)} · ${money(total)}<span>${compare}</span></p></div>${icon("x", "關閉明細")}</header>
    <div class="breakdown-grid breakdown-head"><span>${title.slice(0, 2)}</span><span>台幣金額</span><span>占比</span><span>變化<small>（百分點）</small></span></div>
    <div class="breakdown-list">${rows.map(row => `<details ${row === selected ? "open" : ""}>
      <summary class="breakdown-grid"><span><i style="background:${row.color}"></i>${html(row.label)}</span>
        <span>${money(row.value)}</span><span>${share(row.weight)}</span>${delta(row.change)}</summary>
      <div class="breakdown-stocks">${row.stocks ? row.stocks.map(([symbol, amount]) =>
        `<div class="breakdown-grid"><strong>${html(symbol)}</strong><span>${money(amount)}</span><span>${share(amount / total)}</span></div>`).join("")
        : row.value ? "此快照無法核對單股明細" : "本期無部位"}</div>
    </details>`).join("")}</div>`;
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.showModal();
  const list = dialog.querySelector(".breakdown-list");
  list.scrollTop = list.querySelector("details[open]")?.offsetTop || 0;
}

function chart(panel, title, money, dialog) {
  let mode = "ring";
  const preference = "mystock-" + panel.id;
  try { if (localStorage.getItem(preference) === "bars") mode = "bars"; } catch {}
  panel.innerHTML = `<div class="allocation-heading"><h2>${title}</h2><small></small>
    <div class="segmented-control">${icon("chart-pie", "圓環圖", "ring")}${icon("chart-bar", "橫條圖", "bars")}</div>
    ${icon("maximize-2", "放大" + title)}</div>
    <div class="allocation-body"><div class="allocation-ring">
      <svg viewBox="0 0 200 200" aria-hidden="true"></svg><div class="ring-value" aria-live="polite"></div>
    </div><div class="legend-wrap"><div class="allocation-legend"></div><i class="legend-thumb" hidden></i></div></div>
    <p class="empty-note">尚無配置資料</p>`;
  const body = panel.querySelector(".allocation-body");
  const svg = panel.querySelector("svg");
  const legend = panel.querySelector(".allocation-legend");
  const thumb = panel.querySelector(".legend-thumb");
  function updateThumb() {
    const { clientHeight, scrollHeight, scrollTop } = legend;
    thumb.hidden = clientHeight >= scrollHeight || !clientHeight || legend.offsetWidth > legend.clientWidth;
    if (thumb.hidden) return;
    const height = Math.max(18, clientHeight * clientHeight / scrollHeight);
    thumb.style.height = height + "px";
    thumb.style.top = (clientHeight - height) * scrollTop / (scrollHeight - clientHeight) + "px";
  }
  legend.addEventListener("scroll", updateThumb, { passive: true });
  new ResizeObserver(updateThumb).observe(legend);
  const center = panel.querySelector(".ring-value");
  const expand = panel.querySelector('[data-mode=""]');
  let model, rows, pinned = -1, active = -1;

  function highlight(index, reveal = false) {
    active = index;
    const row = rows[index];
    svg.classList.toggle("has-active", !!row);
    for (let i = 0; i < rows.length; i++) {
      svg.children[i].classList.toggle("is-active", i === index);
      legend.children[i].classList.toggle("is-active", i === index);
      legend.children[i].setAttribute("aria-pressed", i === pinned);
    }
    center.innerHTML = row
      ? `<span>${html(row.label)}</span><strong>${share(row.weight)}</strong><small>${money(row.value)}</small>`
      : `<span>投資總額</span><b>${money(model.total)}</b>`;
    if (reveal && row) {
      const button = legend.children[index];
      if (button.offsetTop < legend.scrollTop || button.offsetTop + button.offsetHeight > legend.scrollTop + legend.clientHeight) {
        legend.scrollTop = button.offsetTop - (legend.clientHeight - button.offsetHeight) / 2;
      }
    }
  }

  function switchMode(next) {
    mode = next;
    panel.dataset.view = mode;
    for (const button of panel.querySelectorAll(".segmented-control button")) {
      const chosen = button.dataset.mode === mode;
      button.classList.toggle("active", chosen);
      button.setAttribute("aria-pressed", chosen);
    }
    highlight(pinned, true);
    updateThumb();
  }

  panel.addEventListener("click", event => {
    const control = event.target.closest("[data-mode]");
    if (control === expand) return openDetails(dialog, model, rows[pinned], money);
    if (control) {
      switchMode(control.dataset.mode);
      try { localStorage.setItem(preference, mode); } catch {}
      return;
    }
    const el = event.target.closest("[data-index]");
    const index = el ? Number(el.dataset.index) : -1;
    pinned = pinned === index ? -1 : index;
    highlight(pinned, true);
  });
  body.addEventListener("pointerover", event => {
    if (event.pointerType !== "mouse") return;
    const el = event.target.closest("[data-index]");
    const index = el ? Number(el.dataset.index) : pinned;
    if (index !== active) highlight(index, svg.contains(el));
  });
  body.addEventListener("pointerleave", () => {
    if (active !== pinned) highlight(pinned);
  });
  document.addEventListener("click", event => {
    if (pinned !== -1 && !panel.contains(event.target) && !dialog.contains(event.target)) {
      pinned = -1;
      highlight(-1);
    }
  });

  return next => {
    model = { title, ...next };
    rows = model.rows.filter(row => row.value > 0);
    pinned = -1;
    body.hidden = !rows.length;
    panel.querySelector(".empty-note").hidden = !!rows.length;
    expand.disabled = !rows.length;
    panel.querySelector("small").textContent = rows.length + (title === "分類配置" ? " 類" : " 個帳戶");
    let angle = 0;
    svg.innerHTML = rows.map(({ weight, color }, i) => {
      const start = angle;
      angle += weight * Math.PI * 2;
      return arc(start, angle, i, color);
    }).join("");
    legend.innerHTML = rows.map((row, i) =>
      `<button data-index="${i}" style="--color:${row.color};--weight:${row.weight * 100}%">
        <i></i><span>${html(row.label)}</span><small>${money(row.value)}</small><strong>${share(row.weight)}</strong></button>`).join("");
    legend.scrollTop = 0;
    switchMode(mode);
  };
}

export function setupAllocationCharts({ money, categoryName, categoryColor }) {
  const dialog = document.getElementById("allocationDialog");
  dialog.addEventListener("click", e => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    }
  });
  const charts = {
    byCategory: chart(document.getElementById("categoryChart"), "分類配置", money, dialog),
    byBroker: chart(document.getElementById("brokerChart"), "券商配置", money, dialog),
  };
  let lastState, lastId;
  return { render(state, snapshot) {
    if (state === lastState && snapshot?.id === lastId) return;
    lastState = state;
    lastId = snapshot?.id;
    const colors = brokerColors(state);
    for (const [key, update] of Object.entries(charts)) {
      const model = allocationData(state, snapshot, key);
      for (const row of model.rows) {
        row.color = key === "byCategory" ? categoryColor(row.id) : colors.get(row.id) ?? "#64748b";
        row.label = key === "byCategory" ? categoryName(row.id) : brokerAccountLabel(row.id);
      }
      update({ ...model, date: snapshot?.date ?? "目前" });
    }
  } };
}
