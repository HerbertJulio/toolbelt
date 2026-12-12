"use strict";
// Renewals popup: monthly totals and upcoming charges, the full list, the add/edit form and settings.
HubI18n.watch(document);
const $ = s => document.querySelector(s);
const CYCLES = {
  weekly:{label:"Weekly", per:"/ week", factor:52 / 12},
  monthly:{label:"Monthly", per:"/ month", factor:1},
  quarterly:{label:"Every 3 months", per:"/ 3 months", factor:1 / 3},
  semiannual:{label:"Every 6 months", per:"/ 6 months", factor:1 / 6},
  yearly:{label:"Yearly", per:"/ year", factor:1 / 12}
};
const MONTHS = {monthly:1, quarterly:3, semiannual:6, yearly:12};
const CATEGORIES = {video:"Video", music:"Music", cloud:"Cloud storage", software:"Apps and software", news:"News", games:"Games",
  fitness:"Fitness", food:"Food and delivery", other:"Other"};
const CURRENCIES = ["BRL", "USD", "EUR"], TABS = ["overview", "all", "settings"];
const REMIND = [[0, "On the day"], [1, "1 day before"], [2, "2 days before"], [3, "3 days before"], [5, "5 days before"], [7, "1 week before"]];
// Presets only fill in the category: the price is always typed by the user.
const PRESETS = Object.entries({
  "Netflix":"video", "Spotify":"music", "Amazon Prime":"video", "Disney+":"video", "HBO Max":"video", "Globoplay":"video",
  "YouTube Premium":"video", "Apple Music":"music", "Apple TV+":"video", "iCloud+":"cloud", "Google One":"cloud", "Deezer":"music",
  "Paramount+":"video", "Crunchyroll":"video", "Microsoft 365":"software", "ChatGPT Plus":"software", "Xbox Game Pass":"games",
  "PlayStation Plus":"games", "Smart Fit":"fitness", "iFood Clube":"food", "Mercado Livre Meli+":"other", "Canva Pro":"software", "Adobe":"software"
});
const PRESET_CATEGORY = new Map(PRESETS.map(([name, category]) => [name.toLowerCase(), category]));
const ICONS = {
  plus:"M12 5v14M5 12h14",
  edit:"M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4",
  open:"M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  cancel:"M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM6 6l12 12",
  restore:"M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9",
  trash:"M4.5 7h15M10 11v6M14 11v6M6.5 7l.8 12.1a1 1 0 0 0 1 .9h7.4a1 1 0 0 0 1-.9L17.5 7M9.5 7V4.5h5V7",
  up:"M7 17L17 7M9 7h8v8",
  stack:"M12 4l8.5 4.5L12 13 3.5 8.5zM3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5",
  saved:"M5 12.5l4.5 4.5L19 7.5",
  calendar:"M5 5.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1zM4 9.5h16M8.5 3.5v4M15.5 3.5v4M15 15.5a3 3 0 1 1-.9-2.1M14.6 11.8v1.9h-1.9"
};

let state = {items:[], prefs:{notify:true, remindHour:9, defaultCurrency:"BRL"}}, view = "overview", editing = null;
let confirmDelete = null, cancelledOpen = false, categoryTouched = false, pendingImport = null, saving = false, noteTimer = 0;
let inPopup = false;
try { inPopup = chrome.extension.getViews({type:"popup"}).includes(window); } catch {}
if (!inPopup) document.body.classList.add("wide");

// ---------- Helpers ----------
function icon(name, size = 16) {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor",
    "stroke-width":1.9, "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
  p.setAttribute("d", ICONS[name]); s.append(p); return s;
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
// Text typed by the user and text already in the user's locale (money, dates): never translated.
function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
function button(cls, text, fn) { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }
function iconButton(name, label, fn) {
  const b = button("ibtn", null, fn);
  b.title = label; b.setAttribute("aria-label", label); b.append(icon(name));
  return b;
}
function note(text, bad = false) {
  clearTimeout(noteTimer);
  const n = $("#note");
  n.textContent = text || ""; n.className = bad ? "bad" : "";
  if (text && !bad) noteTimer = setTimeout(() => { n.textContent = ""; }, 5000);
}
async function msg(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op:"renewals." + op, ...extra});
  if (!r?.ok) throw Error(r?.error || "Renewals did not respond. Close this popup and open it again.");
  return r.data;
}
const setState = data => { state = {items:data.items, prefs:data.prefs}; };

// ---------- Dates ("YYYY-MM-DD", local calendar days) ----------
const pad = n => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const split = s => s.split("-").map(Number);
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function today() { const d = new Date(); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
const dayNumber = s => { const [y, m, d] = split(s); return Date.UTC(y, m - 1, d) / 864e5; };
const daysUntil = s => dayNumber(s) - dayNumber(today());
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = split(s);
  return y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
}
// Same rule as the service worker: month cycles keep the anchor day when the month has it.
function addCycle(date, cycle, anchor) {
  const [y, m, d] = split(date);
  if (cycle === "weekly") { const t = new Date(Date.UTC(y, m - 1, d + 7)); return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  const index = m - 1 + MONTHS[cycle], ny = y + Math.floor(index / 12), nm = index % 12 + 1;
  return iso(ny, nm, Math.min(anchor || d, daysIn(ny, nm)));
}
function monthsBetween(a, b) {
  const [ay, am, ad] = split(a), [by, bm, bd] = split(b);
  return (by - ay) * 12 + bm - am - (bd < ad ? 1 : 0);
}
function formatDate(s, options) {
  const [y, m, d] = split(s);
  return new Intl.DateTimeFormat(HubI18n.locale(), {timeZone:"UTC", ...options}).format(Date.UTC(y, m - 1, d));
}
// The year only shows for dates far from today (next January is obvious in December).
const shortDate = s => formatDate(s, Math.abs(daysUntil(s)) <= 300 ? {day:"numeric", month:"short"} : {day:"numeric", month:"short", year:"numeric"});
const relativeDay = s => new Intl.RelativeTimeFormat(HubI18n.locale(), {numeric:"auto"}).format(daysUntil(s), "day");
function money(v, currency) {
  try { return new Intl.NumberFormat(HubI18n.locale(), {style:"currency", currency}).format(v); }
  catch { return currency + " " + v.toFixed(2); }
}
const percent = v => new Intl.NumberFormat(HubI18n.locale(), {style:"percent", maximumFractionDigits:0, signDisplay:"always"}).format(v);
const priceText = v => new Intl.NumberFormat(HubI18n.locale(), {minimumFractionDigits:2, maximumFractionDigits:2, useGrouping:false}).format(v);
// "55,90", "55.90", "1.234,56" and "1,234.56" all work. A lone separator before 3 digits follows the interface language.
function parsePrice(text) {
  const s = String(text).replace(/[\s ]/g, "").replace(/^(R\$|US\$|\$|€)/i, "");
  if (!/^\d[\d.,]*$/.test(s)) return NaN;
  const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
  let dec = "";
  if (dot >= 0 && comma >= 0) dec = dot > comma ? "." : ",";
  else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? "." : ",", groups = s.split(sep), decimalMark = HubI18n.locale() === "pt-BR" ? "," : ".";
    if (groups.length === 2 && (sep === decimalMark || groups[1].length !== 3)) dec = sep;
    else if (!groups.slice(1).every(g => g.length === 3)) return NaN;
  }
  const at = dec ? s.lastIndexOf(dec) : s.length, whole = s.slice(0, at).replace(/[.,]/g, ""), frac = s.slice(at + 1);
  if (dec && (/[.,]/.test(frac) || frac.length > 2)) return NaN;
  return Number(whole + (frac ? "." + frac : ""));
}

// ---------- Money math ----------
// Monthly equivalent: weekly x 52 / 12, quarterly / 3, semiannual / 6, yearly / 12.
const monthly = it => it.price * CYCLES[it.cycle].factor;
const isPaid = it => it.status === "active" && it.kind === "paid";
const chargeDate = it => it.kind === "trial" ? it.trialEnds : it.next;
function monthlyTotals(items) {
  const out = {};
  for (const it of items) if (isPaid(it)) out[it.currency] = (out[it.currency] || 0) + monthly(it);
  return out;
}
const currencyOrder = list => [...new Set(list)].sort((a, b) => (a === state.prefs.defaultCurrency ? -1 : CURRENCIES.indexOf(a))
  - (b === state.prefs.defaultCurrency ? -1 : CURRENCIES.indexOf(b)));
// Charges and trial ends from today to `days` ahead, every occurrence of short cycles included.
function upcoming(items, days = 30) {
  const out = [];
  for (const it of items) {
    if (it.status !== "active") continue;
    if (it.kind === "trial") { const n = daysUntil(it.trialEnds); if (n >= 0 && n <= days) out.push({it, date:it.trialEnds, trial:true}); continue; }
    let date = it.next;
    for (let i = 0; i < 8 && daysUntil(date) <= days; i++) {
      if (daysUntil(date) >= 0) out.push({it, date, trial:false});
      date = addCycle(date, it.cycle, it.anchorDay);
    }
  }
  return out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.it.name.localeCompare(b.it.name));
}
// Charges a cancelled item would have had from the day it was cancelled until `until`.
function skippedCharges(it, until) {
  let date = chargeDate(it), n = 0;
  if (!date || !it.cancelledAt) return 0;
  for (let i = 0; date < it.cancelledAt && i < 5000; i++) date = addCycle(date, it.cycle, it.anchorDay);
  for (let i = 0; date <= until && i < 5000; i++) { n++; date = addCycle(date, it.cycle, it.anchorDay); }
  return n;
}
function insights(items) {
  const out = [], day = today(), active = items.filter(i => i.status === "active");
  for (const it of active) {
    const h = Array.isArray(it.prices) ? it.prices : [], last = h.at(-1), prev = h.at(-2);
    if (!prev || last.price !== it.price || last.price <= prev.price || daysUntil(last.date) < -365) continue;
    const diff = last.price - prev.price;
    out.push({icon:"up", cls:"rise", text:HubI18n.t("Price went up: {name} +{amount} ({pct}) since {date}",
      {name:it.name, amount:money(diff, it.currency), pct:percent(diff / prev.price), date:shortDate(last.date)})});
  }
  for (const [category, text] of [["video", "You pay for {n} video services"], ["music", "You pay for {n} music services"]]) {
    const n = active.filter(i => i.category === category).length;
    if (n >= 2) out.push({icon:"stack", cls:"dup", text:HubI18n.t(text, {n})});
  }
  for (const it of items) {
    if (it.status === "active" || !it.cancelledAt) continue;
    const months = monthsBetween(it.cancelledAt, day), charges = skippedCharges(it, day);
    if (months < 1 || !charges) continue;
    out.push({icon:"saved", cls:"saved", text:HubI18n.t(months === 1 ? "{name} has been cancelled for 1 month: you saved about {amount}"
      : "{name} has been cancelled for {n} months: you saved about {amount}", {name:it.name, n:months, amount:money(it.price * charges, it.currency)})});
  }
  return out.slice(0, 5);
}

// ---------- Overview ----------
function emptyState() {
  const box = el("div", "empty"), art = el("span", "empty-art");
  art.append(icon("calendar", 30));
  box.append(art, el("p", null, "Add your subscriptions and free trials to see what you pay each month and get a reminder before each charge."),
    button("primary", "Add a subscription", () => openEditor()));
  return box;
}
function block(title, aside) {
  const sec = el("section", "block"), head = el("div", "head"), h = el("h2", null, title);
  head.append(h);
  if (aside) head.append(aside);
  sec.append(head);
  return sec;
}
function upcomingRow({it, date, trial}) {
  const li = el("li"), b = button("up" + (trial ? " trial" : ""), null, () => openEditor(it.id));
  const cal = verbatim("span", "cal");
  cal.append(el("small", null, formatDate(date, {month:"short"}).replace(".", "")), el("b", null, String(split(date)[2])));
  const main = el("span", "up-main"), sub = el("span", "up-sub");
  sub.append(verbatim("span", null, relativeDay(date)));
  if (trial) sub.append(el("span", "tag trial", "Trial ends"));
  main.append(verbatim("strong", "up-name", it.name), sub);
  b.append(cal, main, verbatim("span", "amt", money(it.price, it.currency)));
  li.append(b);
  return li;
}
function categoryBlock(active) {
  const paid = active.filter(i => i.kind === "paid");
  if (!paid.length) return null;
  const currencies = currencyOrder(paid.map(i => i.currency)), currency = currencies[0], sums = {};
  for (const it of paid) if (it.currency === currency) sums[it.category] = (sums[it.category] || 0) + monthly(it);
  const rows = Object.entries(sums).sort((a, b) => b[1] - a[1]), max = rows[0][1];
  const sec = block("By category", el("span", "aside", "per month")), list = el("ul", "bars");
  for (const [category, sum] of rows) {
    const li = el("li"), bar = el("span", "bar"), fill = el("i");
    fill.style.width = Math.max(3, Math.round(sum / max * 100)) + "%";
    bar.append(fill);
    li.append(el("span", "bar-label", CATEGORIES[category] || "Other"), bar, verbatim("span", "bar-amt", money(sum, currency)));
    list.append(li);
  }
  sec.append(list);
  if (currencies.length > 1) sec.append(el("p", "hint", `Only amounts in ${currency}.`));
  return sec;
}
function renderOverview() {
  const box = $("#overview");
  if (!state.items.length) { box.replaceChildren(emptyState()); return; }
  const active = state.items.filter(i => i.status === "active"), paid = active.filter(i => i.kind === "paid").length, trials = active.length - paid;
  const sums = monthlyTotals(state.items), currencies = currencyOrder(Object.keys(sums));
  const shown = currencies.length ? currencies : [state.prefs.defaultCurrency];

  const card = el("section", "card totals"), big = el("div", "big"), year = el("div", "per-year"), counts = el("p", "counts");
  card.setAttribute("aria-label", "Totals");
  for (const c of shown) big.append(verbatim("strong", null, money(sums[c] || 0, c)));
  year.append(el("span", "label", "Per year"), verbatim("b", null, shown.map(c => money((sums[c] || 0) * 12, c)).join("  ·  ")));
  counts.append(el("span", null, paid === 1 ? "1 subscription" : `${paid} subscriptions`));
  if (trials) counts.append(el("span", null, trials === 1 ? "1 free trial" : `${trials} free trials`));
  card.append(el("span", "label", "Per month"), big, year, counts);

  const next = block("Next 30 days"), list = upcoming(state.items);
  if (list.length) { const ul = el("ul", "upcoming"); ul.append(...list.slice(0, 15).map(upcomingRow)); next.append(ul); }
  else next.append(el("p", "empty-line", "Nothing to pay in the next 30 days."));

  const nodes = [card, next], bars = categoryBlock(active), tips = insights(state.items);
  if (bars) nodes.push(bars);
  if (tips.length) {
    const sec = block("Worth knowing"), ul = el("ul", "insights");
    for (const tip of tips) {
      const li = el("li", tip.cls), mark = el("span", "mark");
      mark.append(icon(tip.icon, 14));
      li.append(mark, verbatim("span", null, tip.text)); // names typed by the user: the sentence is already translated
      ul.append(li);
    }
    sec.append(ul);
    nodes.push(sec);
  }
  box.replaceChildren(...nodes);
}

// ---------- All ----------
function itemRow(it) {
  const li = el("li", "item" + (it.status === "active" ? "" : " off")), head = el("div", "item-head"), title = el("div", "item-title");
  title.append(verbatim("strong", "item-name", it.name));
  if (it.kind === "trial" && it.status === "active") title.append(el("span", "tag trial", "Free trial"));
  const price = el("span", "item-price");
  price.append(verbatim("b", null, money(it.price, it.currency)), " ", el("span", null, CYCLES[it.cycle].per));
  head.append(title, price);

  const foot = el("div", "item-foot"), meta = el("div", "item-meta"), when = el("span", "when");
  if (it.status !== "active") when.append(el("span", null, "Cancelled on"), " ", verbatim("time", null, shortDate(it.cancelledAt || today())));
  else when.append(el("span", null, it.kind === "trial" ? "Trial ends" : "Next charge"), " ", verbatim("time", null, shortDate(chargeDate(it))));
  meta.append(when);
  if (it.payment) meta.append(verbatim("span", "pay", it.payment));
  const actions = el("div", "item-actions");
  if (confirmDelete === it.id) {
    foot.classList.add("confirming");
    actions.append(el("span", "ask", "Delete this subscription?"), button("danger small solid", "Delete", () => void remove(it.id)),
      button("secondary small", "Keep", () => { confirmDelete = null; renderList(); }));
    foot.append(actions);
  } else {
    actions.append(iconButton("edit", "Edit", () => openEditor(it.id)));
    if (/^https?:\/\//i.test(it.url || "")) {
      const a = el("a", "ibtn");
      a.href = it.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = "Open account page";
      a.setAttribute("aria-label", "Open account page"); a.append(icon("open"));
      actions.append(a);
    }
    actions.append(it.status === "active" ? iconButton("cancel", "Mark as cancelled", () => void setStatus(it.id, "cancel"))
      : iconButton("restore", "Reactivate", () => void setStatus(it.id, "reactivate")));
    actions.append(iconButton("trash", "Delete", () => { confirmDelete = it.id; renderList(); $(".item-foot.confirming .danger")?.focus(); }));
    foot.append(meta, actions);
  }
  li.append(head);
  if (it.note) li.append(verbatim("p", "item-note", it.note));
  li.append(foot);
  return li;
}
function renderList() {
  const box = $("#all");
  if (!state.items.length) { box.replaceChildren(emptyState()); return; }
  const byDate = (a, b) => chargeDate(a) < chargeDate(b) ? -1 : chargeDate(a) > chargeDate(b) ? 1 : a.name.localeCompare(b.name);
  const active = state.items.filter(i => i.status === "active").sort(byDate);
  const cancelled = state.items.filter(i => i.status !== "active").sort((a, b) => String(b.cancelledAt).localeCompare(String(a.cancelledAt)));
  const nodes = [];
  const head = block(active.length === 1 ? "1 active" : `${active.length} active`);
  if (active.length) { const ul = el("ul", "items"); ul.append(...active.map(itemRow)); head.append(ul); }
  else head.append(el("p", "empty-line", "No active subscriptions."));
  nodes.push(head);
  if (cancelled.length) {
    const d = el("details", "cancelled"), ul = el("ul", "items");
    d.open = cancelledOpen;
    d.addEventListener("toggle", () => { cancelledOpen = d.open; });
    d.append(el("summary", null, `Cancelled (${cancelled.length})`));
    ul.append(...cancelled.map(itemRow));
    d.append(ul);
    nodes.push(d);
  }
  box.replaceChildren(...nodes);
}
async function setStatus(id, op) {
  try { setState(await msg(op, {id})); note(op === "cancel" ? "Marked as cancelled." : "Reactivated."); render(); }
  catch (e) { note(e.message, true); }
}
async function remove(id) {
  confirmDelete = null;
  try { setState(await msg("remove", {id})); note("Deleted."); }
  catch (e) { note(e.message, true); }
  render();
}

// ---------- Add / edit form ----------
const f = {name:$("#f-name"), price:$("#f-price"), currency:$("#f-currency"), cycle:$("#f-cycle"), date:$("#f-date"),
  category:$("#f-category"), remind:$("#f-remind"), payment:$("#f-payment"), url:$("#f-url"), note:$("#f-note")};
const kindValue = () => document.querySelector("input[name=kind]:checked")?.value === "trial" ? "trial" : "paid";
function fillSelect(select, entries) {
  select.replaceChildren(...entries.map(([value, label]) => { const o = el("option", null, label); o.value = String(value); return o; }));
}
function updateKind() {
  const trial = kindValue() === "trial";
  $("#l-price").textContent = trial ? "Price after the trial" : "Price";
  $("#l-date").textContent = trial ? "Trial ends on" : "Next charge";
  $("#trial-hint").hidden = !trial;
}
function showErrors(errors) {
  for (const key of ["name", "price", "date", "payment", "url", "note", "form"]) {
    const box = $("#e-" + key), input = f[key], text = errors[key] || "";
    box.textContent = text; box.hidden = !text;
    if (input) { if (text) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid"); }
  }
  const first = ["name", "price", "date", "payment", "url", "note"].find(k => errors[k]);
  if (first) f[first].focus();
}
function openEditor(id) {
  const it = id ? state.items.find(i => i.id === id) : null;
  if (id && !it) return;
  editing = {id:it?.id ?? null, from:view};
  categoryTouched = false;
  $("#editor-title").textContent = it ? "Edit subscription" : "Add a subscription";
  for (const r of document.querySelectorAll("input[name=kind]")) r.checked = r.value === (it?.kind === "trial" ? "trial" : "paid");
  f.name.value = it?.name || "";
  f.price.value = it ? priceText(it.price) : "";
  f.currency.value = it?.currency || state.prefs.defaultCurrency;
  f.cycle.value = it?.cycle || "monthly";
  f.date.value = it ? chargeDate(it) : "";
  f.category.value = it?.category || "other";
  f.remind.value = String(it?.remindDays ?? 3);
  f.payment.value = it?.payment || "";
  f.url.value = it?.url || "";
  f.note.value = it?.note || "";
  showErrors({});
  updateKind();
  showView("editor");
  f.name.focus();
}
function closeEditor() {
  const from = editing?.from || "overview";
  editing = null;
  if (location.search) history.replaceState(null, "", location.pathname);
  showView(from);
  render();
}
function readForm() {
  const errors = {}, kind = kindValue(), name = f.name.value.replace(/\s+/g, " ").trim(), rawPrice = f.price.value.trim();
  const price = parsePrice(rawPrice), date = f.date.value, url = f.url.value.trim();
  if (!name) errors.name = "Enter a name.";
  else if (name.length > 80) errors.name = "The name can have 80 characters at most.";
  if (!rawPrice) errors.price = "Enter the price.";
  else if (!(price > 0)) errors.price = "Enter a price greater than zero.";
  else if (price > 1e6) errors.price = "The price is too high.";
  if (!validDate(date)) errors.date = kind === "trial" ? "Enter the day the free trial ends." : "Enter the day of the next charge.";
  if (url) {
    let u = null;
    try { u = new URL(url); } catch {}
    if (!u || !/^https?:$/.test(u.protocol)) errors.url = "Enter a web address that starts with http:// or https://.";
  }
  if (f.payment.value.trim().length > 60) errors.payment = "The payment method can have 60 characters at most.";
  if (f.note.value.trim().length > 300) errors.note = "The note can have 300 characters at most.";
  const item = {name, kind, price:Math.round(price * 100) / 100, currency:f.currency.value, cycle:f.cycle.value,
    category:f.category.value, remindDays:Number(f.remind.value), payment:f.payment.value.trim(), url, note:f.note.value.trim()};
  if (editing?.id) item.id = editing.id;
  if (kind === "trial") item.trialEnds = date; else item.next = date;
  return {item, errors};
}
$("#form").addEventListener("submit", async e => {
  e.preventDefault();
  if (saving) return;
  const {item, errors} = readForm();
  showErrors(errors);
  if (Object.keys(errors).length) return;
  saving = true;
  try {
    setState(await msg("save", {item}));
    closeEditor();
    note(item.id ? "Changes saved." : "Subscription added.");
  } catch (err) { showErrors({form:err.message}); }
  finally { saving = false; }
});
// Enter saves from any field (text fields submit on their own), Esc cancels.
$("#form").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.isComposing && e.target.matches("select, input[type=radio]")) { e.preventDefault(); $("#form").requestSubmit(); }
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && editing) { e.preventDefault(); closeEditor(); }
});
$("#f-cancel").addEventListener("click", closeEditor);
for (const r of document.querySelectorAll("input[name=kind]")) r.addEventListener("change", updateKind);
f.name.addEventListener("input", () => {
  const category = PRESET_CATEGORY.get(f.name.value.trim().toLowerCase());
  if (category && !categoryTouched) f.category.value = category;
});
f.category.addEventListener("change", () => { categoryTouched = true; });

// ---------- Settings ----------
function fillHours() {
  const hour = new Intl.DateTimeFormat(HubI18n.locale(), {hour:"numeric", minute:"2-digit"});
  fillSelect($("#hour"), Array.from({length:24}, (_, h) => [h, hour.format(new Date(2000, 0, 1, h))]));
  $("#hour").translate = false;
  $("#hour").value = String(state.prefs.remindHour);
  f.price.placeholder = priceText(0);
}
function renderSettings() {
  $("#notify").checked = state.prefs.notify;
  $("#hour").value = String(state.prefs.remindHour);
  $("#hour").disabled = !state.prefs.notify;
  $("#default-currency").value = state.prefs.defaultCurrency;
}
async function savePrefs(value) {
  try { setState(await msg("prefs", {value})); }
  catch (e) { note(e.message, true); }
  renderSettings();
}
$("#notify").addEventListener("change", e => void savePrefs({notify:e.target.checked}));
$("#hour").addEventListener("change", e => void savePrefs({remindHour:Number(e.target.value)}));
$("#default-currency").addEventListener("change", e => void savePrefs({defaultCurrency:e.target.value}).then(render));

$("#export").addEventListener("click", async () => {
  try {
    const data = await msg("export");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:"application/json"}));
    const a = el("a");
    a.href = url; a.download = `renewals-${today()}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    note("Backup exported.");
  } catch (e) { note(e.message, true); }
});
$("#import").addEventListener("click", () => {
  // The toolbar popup closes when a file dialog takes the focus: pick the file in a tab instead.
  if (inPopup) { void chrome.tabs.create({url:chrome.runtime.getURL("apps/renewals/popup.html?view=settings")}).then(() => window.close()); return; }
  $("#file").click();
});
$("#file").addEventListener("change", async e => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > 2e6) { note("This file is too big to be a Renewals backup.", true); return; }
  let data;
  try { data = JSON.parse(await file.text()); } catch { note("This file is not valid JSON.", true); return; }
  const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : null;
  if (!list) { note("This file is not a Renewals backup.", true); return; }
  pendingImport = data;
  $("#import-text").textContent = list.length === 1 ? "This file has 1 subscription." : `This file has ${list.length} subscriptions.`;
  $("#import-choice").hidden = false;
  $("#import-merge").focus();
});
async function runImport(mode) {
  try {
    const data = await msg("import", {data:pendingImport, mode}), r = data.result;
    setState(data);
    note(r.skipped ? `Imported: ${r.added} added, ${r.updated} updated, ${r.skipped} skipped.` : `Imported: ${r.added} added, ${r.updated} updated.`);
    render();
  } catch (e) { note(e.message, true); }
  pendingImport = null;
  $("#import-choice").hidden = true;
}
$("#import-merge").addEventListener("click", () => void runImport("merge"));
$("#import-replace").addEventListener("click", () => void runImport("replace"));
$("#import-cancel").addEventListener("click", () => { pendingImport = null; $("#import-choice").hidden = true; $("#import").focus(); });

function showWipe(confirming) { $("#wipe-confirm").hidden = !confirming; $("#wipe").hidden = confirming; (confirming ? $("#wipe-no") : $("#wipe")).focus(); }
$("#wipe").addEventListener("click", () => showWipe(true));
$("#wipe-no").addEventListener("click", () => showWipe(false));
$("#wipe-yes").addEventListener("click", async () => {
  try { setState(await msg("clear")); fillHours(); render(); showWipe(false); note("All data deleted."); }
  catch (e) { note(e.message, true); }
});

// ---------- Views ----------
const tabButtons = [...document.querySelectorAll("[role=tab]")];
function showView(next) {
  for (const id of [...TABS, "editor"]) $("#" + id).hidden = id !== next;
  $("#tabs").hidden = $("#add").hidden = next === "editor";
  if (next === "editor") return;
  view = next;
  for (const b of tabButtons) { const on = b.dataset.view === next; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; }
}
for (const b of tabButtons) b.addEventListener("click", () => showView(b.dataset.view));
$("#tabs").addEventListener("keydown", e => {
  const at = tabButtons.indexOf(document.activeElement);
  if (at < 0) return;
  const to = {ArrowRight:at + 1, ArrowLeft:at - 1, Home:0, End:tabButtons.length - 1}[e.key];
  if (to == null) return;
  e.preventDefault();
  const b = tabButtons[(to + tabButtons.length) % tabButtons.length];
  b.focus(); showView(b.dataset.view);
});
$("#add").prepend(icon("plus", 18));
$("#add").addEventListener("click", () => openEditor());

function render() { renderOverview(); renderList(); renderSettings(); }

async function init() {
  await HubI18n.ready;
  $("#presets").replaceChildren(...PRESETS.map(([name]) => { const o = el("option"); o.value = name; return o; }));
  fillSelect(f.cycle, Object.entries(CYCLES).map(([k, c]) => [k, c.label]));
  fillSelect(f.category, Object.entries(CATEGORIES));
  fillSelect(f.remind, REMIND);
  fillHours();
  try { setState(await msg("list")); } catch (e) { note(e.message, true); }
  fillHours();
  render();
  const params = new URLSearchParams(location.search), item = params.get("item"), wanted = params.get("view");
  if (item && state.items.some(i => i.id === item)) openEditor(item);
  else if (TABS.includes(wanted)) showView(wanted);
}
// Another window or the hourly check changed the list: show the new state (not while the form is open).
let reloadTimer = 0;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(changes["renewals/items"] || changes["renewals/prefs"])) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    try {
      const data = await msg("list");
      if (JSON.stringify(data) === JSON.stringify(state)) return;
      setState(data);
      if (!editing) render();
    } catch {}
  }, 300);
});
// Money, dates and sentences with names follow the interface language.
HubI18n.onChange(() => { fillHours(); render(); });
void init();
