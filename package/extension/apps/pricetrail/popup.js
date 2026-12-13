"use strict";
// PriceTrail popup: followed and recently seen products, a detail view with the price chart, and settings.
HubI18n.watch(document);
const $ = s => document.querySelector(s);
const VERDICTS = {good:"Good price", normal:"Normal price", high:"High price", tracking:"Tracking"};
const BLOCKED = "The store blocked the automatic check. Open the product page to update the price.";
let data = null, view = "list", detailKey = "", noteTimer = 0, pollTimer = 0;

// ---------- Helpers ----------
const NS = "http://www.w3.org/2000/svg";
const ICONS = {back:"M15 6l-6 6 6 6", tag:"M3.5 12.5V5a1.5 1.5 0 0 1 1.5-1.5h7.5L21 12l-8.5 8.5zM8 8h.01", bell:"M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"};
function svg(tag, attrs = {}) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
function icon(name, size = 16, width = 2) {
  const s = svg("svg", {viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":width,
    "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"});
  s.append(svg("path", {d:ICONS[name]}));
  return s;
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
// Text from sites (product titles, store names, prices): never translated.
function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
function btn(cls, label, fn) {
  const b = el("button", cls, label); b.type = "button";
  b.addEventListener("click", () => { Promise.resolve().then(() => fn(b)).catch(failure); });
  return b;
}
function note(text, kind = "") {
  clearTimeout(noteTimer);
  const n = $("#note"); n.textContent = text || ""; n.className = kind;
  if (text && kind !== "bad") noteTimer = setTimeout(() => { n.textContent = ""; }, 5000);
}
const failure = e => note(e?.message || String(e), "bad");
async function msg(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op:"pricetrail." + op, ...extra});
  if (!r?.ok) throw Error(r?.error || "PriceTrail did not respond. Close this popup and open it again.");
  return r.data;
}

// ---------- Formatting (user's language) ----------
const formats = new Map();
function fmt(kind, options) {
  const id = HubI18n.locale() + kind + JSON.stringify(options);
  if (!formats.has(id)) formats.set(id, kind === "date" ? new Intl.DateTimeFormat(HubI18n.locale(), options)
    : kind === "rel" ? new Intl.RelativeTimeFormat(HubI18n.locale(), options) : new Intl.NumberFormat(HubI18n.locale(), options));
  return formats.get(id);
}
function money(v, currency) {
  try { return fmt("n", {style:"currency", currency}).format(v); } catch { return currency + " " + Number(v).toFixed(2); }
}
function symbol(currency) {
  try { return fmt("n", {style:"currency", currency}).formatToParts(0).find(p => p.type === "currency")?.value || currency; } catch { return currency; }
}
const plain = v => fmt("n", {minimumFractionDigits:2, maximumFractionDigits:2}).format(v);
function day(t) {
  const d = new Date(t), year = d.getFullYear() !== new Date().getFullYear();
  return fmt("date", year ? {day:"numeric", month:"short", year:"numeric"} : {day:"numeric", month:"short"}).format(d);
}
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000), rtf = fmt("rel", {numeric:"auto"});
  if (s < 60) return rtf.format(0, "second");
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  return rtf.format(-Math.round(s / 86400), "day");
}
// Discount sentences: {date} is a day, every other placeholder a price ("17 de nov." before a period keeps one period).
const fillPrices = (d, c) => d.text.replace(/\{(\w+)\}/g, (all, k) => k === "date" ? day(d.date) : money(d[k], c)).replace(/\.\.(?=\s|$)/g, ".");
// English sentence with its values; HubI18n.watch translates it on screen.
const reasonText = r => r ? r.text.replace("{pct}", r.pct != null ? fmt("n", {}).format(r.pct) : "").replace("{date}", r.date ? day(r.date) : "") : "";
// Same rules as the page script: "1.299,90", "1,299.90" and "1299.9" are all accepted.
function parsePrice(text) {
  const m = /\d[\d.,]*/.exec(String(text || ""));
  if (!m) return 0;
  let s = m[0].replace(/[.,]+$/, "");
  const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  else if (comma >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(/,(?=[^,]*$)/, ".").replace(/,/g, "");
  else if (dot >= 0) s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s.replace(/\.(?=[^.]*\.)/g, "");
  const n = Number(s);
  return n > 0 && n < 1e9 ? Math.round(n * 100) / 100 : 0;
}

// ---------- Charts ----------
function pathOf(h, x, y) {
  let d = `M${x(h[0][0]).toFixed(1)} ${y(h[0][1]).toFixed(1)}`;
  for (const [t, p] of h.slice(1)) d += `H${x(t).toFixed(1)}V${y(p).toFixed(1)}`;
  return d;
}
function bounds(h) {
  let lo = Infinity, hi = -Infinity;
  for (const [, p] of h) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
  return [lo, hi];
}
function spark(h) {
  const W = 64, H = 20, s = svg("svg", {class:"spark", width:W, height:H, viewBox:`0 0 ${W} ${H}`, "aria-hidden":"true"});
  if (!h?.length) return s;
  const [lo, hi] = bounds(h), t0 = h[0][0], t1 = h[h.length - 1][0];
  const x = t => t1 === t0 ? W - 2 : 2 + (t - t0) / (t1 - t0) * (W - 4), y = p => hi === lo ? H / 2 : 3 + (hi - p) / (hi - lo) * (H - 6);
  let d = pathOf(h, x, y);
  if (t1 === t0) d = `M2 ${y(h[0][1])}H${W - 2}`;
  s.append(svg("path", {d, fill:"none", stroke:"currentColor", "stroke-width":1.6, "stroke-linejoin":"round", "stroke-linecap":"round"}));
  return s;
}
// Step line (a price holds until the next point) with price labels on the right and dates below.
function chart(h, currency) {
  const W = 320, H = 156, L = 2, R = W - 74, T = 10, B = 124;
  const s = svg("svg", {class:"chart", viewBox:`0 0 ${W} ${H}`, role:"img", "aria-label":"Price history"});
  if (!h?.length) return s;
  const [lo, hi] = bounds(h), t0 = h[0][0], t1 = h[h.length - 1][0];
  const x = t => t1 === t0 ? R : L + (t - t0) / (t1 - t0) * (R - L);
  const y = p => hi === lo ? (T + B) / 2 : T + (hi - p) / (hi - lo) * (B - T);
  const text = (px, py, value, anchor = "start") => {
    const e = svg("text", {x:px, y:py, "text-anchor":anchor, translate:"no"}); e.textContent = value; s.append(e);
  };
  const levels = hi === lo ? [hi] : [hi, (hi + lo) / 2, lo];
  for (const v of levels) {
    s.append(svg("line", {x1:L, x2:R, y1:y(v), y2:y(v), stroke:"#2c3239", "stroke-dasharray":v === lo || v === hi ? "" : "3 3"}));
    text(R + 6, y(v) + 3.5, money(v, currency));
  }
  let d = pathOf(h, x, y);
  if (t1 === t0) d = `M${L} ${y(h[0][1])}H${R}`;
  s.append(svg("path", {d:d + `V${B}H${L}Z`, fill:"currentColor", "fill-opacity":".12", stroke:"none"}));
  s.append(svg("path", {d, fill:"none", stroke:"currentColor", "stroke-width":2, "stroke-linejoin":"round"}));
  // Prices from Internet Archive copies of the page: hollow dots.
  for (const pt of h) if (pt[3] === 1) s.append(svg("circle", {cx:x(pt[0]), cy:y(pt[1]), r:2.8, fill:"#1e2227", stroke:"currentColor", "stroke-width":1.6}));
  const last = h[h.length - 1];
  s.append(svg("circle", {cx:x(last[0]), cy:y(last[1]), r:3.5, fill:"currentColor", stroke:"#1e2227", "stroke-width":2}));
  const ticks = [[t0, L, "start"]];
  if (t1 - t0 > 2 * 864e5) ticks.push([(t0 + t1) / 2, (L + R) / 2, "middle"]);
  if (day(t1) !== day(t0)) ticks.push([t1, R, "end"]);
  for (const [t, px, anchor] of ticks) {
    s.append(svg("line", {x1:px, x2:px, y1:B, y2:B + 4, stroke:"#3a414a"}));
    text(px, H - 12, day(t), anchor);
  }
  return s;
}

// ---------- Views ----------
function show(name) {
  view = name;
  $("#list-view").hidden = name !== "list";
  $("#detail-view").hidden = name !== "detail";
  $("#settings-view").hidden = name !== "settings";
  $("#open-settings").setAttribute("aria-pressed", String(name === "settings"));
  $("#clear-confirm").hidden = true;
  window.scrollTo(0, 0);
}
function thumb(p, cls = "thumb") {
  const box = el("span", cls);
  const none = () => { box.classList.add("none"); box.replaceChildren(icon("tag", 18, 1.7)); };
  if (!p.image) { none(); return box; }
  const img = el("img"); img.alt = ""; img.loading = "lazy"; img.decoding = "async"; img.referrerPolicy = "no-referrer";
  img.onerror = none; img.src = p.image; box.append(img);
  return box;
}
function chip(verdict) { const c = el("span", "chip", VERDICTS[verdict] || VERDICTS.tracking); c.dataset.verdict = verdict; return c; }
function row({product:p, stats:st}) {
  const li = el("li"), b = btn("row", null, () => openDetail(p.key));
  const verdict = st?.verdict || "tracking";
  b.dataset.verdict = verdict;
  const meta = el("span", "meta"), small = el("small");
  if (p.watch) small.append(icon("bell", 12, 2.2));
  small.append(verbatim("span", null, p.store), chip(verdict));
  meta.append(verbatim("strong", null, p.title), small);
  const side = el("span", "side");
  side.append(verbatim("b", null, st ? money(st.current, p.currency) : ""), spark(p.history));
  b.append(thumb(p), meta, side);
  li.append(b);
  return li;
}
function renderList() {
  const followed = data.products.filter(x => x.product.watch), recent = data.products.filter(x => !x.product.watch);
  $("#followed").replaceChildren(...followed.map(row));
  $("#recent").replaceChildren(...recent.map(row));
  $("#followed-block").hidden = !followed.length;
  $("#recent-block").hidden = !recent.length;
  $("#empty").hidden = data.products.length > 0;
  const n = data.followed;
  $("#subtitle").textContent = n === 1 ? "1 product followed" : n > 1 ? `${n} products followed` : "Price history for any store";
}

function renderDetail(item) {
  const box = $("#detail-view");
  clearTimeout(pollTimer);
  if (!item?.product) { show("list"); return; }
  const {product:p, stats:st} = item, c = p.currency, verdict = st?.verdict || "tracking";
  // A search running in the service worker: ask again until it ends.
  if (item.comparing || item.archiving) pollTimer = setTimeout(async () => {
    if (view !== "detail" || detailKey !== p.key) return;
    const fresh = await msg("get", {key:p.key}).catch(() => null);
    if (fresh?.product && view === "detail" && detailKey === p.key) renderDetail(fresh);
  }, 3000);
  const wrap = el("div", "detail");
  const back = btn("back-link", null, () => { show("list"); });
  back.append(icon("back", 15, 2.2), document.createTextNode("All products"));
  // Product
  const prod = el("div", "prod"), meta = el("div", "meta");
  meta.append(verbatim("strong", null, p.title), verbatim("small", null, p.store));
  prod.append(thumb(p), meta);
  const now = el("div", "now");
  now.append(verbatim("span", "big", st ? money(st.current, c) : ""), chip(verdict));
  const reason = el("p", "reason", reasonText(st?.reason));
  // A "was" price our own history contradicts: facts with dates, no judgment.
  const d = st?.discount, flag = d ? el("div", "flag") : null;
  if (d) { if (d.tag) flag.append(el("b", null, d.tag)); flag.append(el("span", null, fillPrices(d, c))); }
  const chartBox = el("div", "chart-box");
  chartBox.append(chart(p.history, c));
  if (st) chartBox.append(el("p", "source", "Prices seen by PriceTrail on this computer since " + day(st.liveSince || st.since)));
  chartBox.append(...archiveLines(item));
  // Stats
  const stats = el("dl", "stats");
  for (const [label, k, at] of [["Lowest", "lowest", "lowestAt"], ["Average", "average", ""], ["Highest", "highest", "highestAt"]]) {
    const d = el("div"), dd = verbatim("dd", null, st ? money(st[k], c) : "");
    if (at && st) dd.append(el("small", null, day(st[at])));
    d.append(el("dt", null, label), dd);
    stats.append(d);
  }
  // Following
  const card = el("div", "card"), follow = el("label", "switch-row"), toggle = el("input"), followText = el("span");
  toggle.type = "checkbox"; toggle.setAttribute("role", "switch"); toggle.checked = !!p.watch;
  followText.append(el("b", null, "Notify me when the price drops"),
    el("small", null, "PriceTrail checks the price every few hours and notifies you when it drops."));
  follow.append(followText, toggle);
  const target = el("label", "select-row"), field = el("span", "field"), input = el("input");
  input.type = "text"; input.inputMode = "decimal"; input.autocomplete = "off"; input.setAttribute("aria-label", "Target price");
  input.placeholder = st ? plain(st.current) : ""; input.value = p.watch?.target ? plain(p.watch.target) : "";
  field.append(verbatim("span", null, symbol(c)), input);
  target.append(el("span", null, "Only below"), field);
  target.hidden = !p.watch;
  card.append(follow, target);
  const saveWatch = async on => {
    const raw = input.value.trim(), value = on && raw ? parsePrice(raw) : null;
    if (on && raw && !value) { field.classList.add("bad"); note("Type a valid price.", "bad"); return; }
    field.classList.remove("bad");
    const out = await msg("watch", {key:p.key, on, target:value});
    note(on ? (value ? `You'll get a notification when the price goes below ${money(value, c)}.` : "You'll get a notification when the price drops.") : "You won't get notifications for this product.", "good");
    await refresh(out);
  };
  toggle.addEventListener("change", () => saveWatch(toggle.checked).catch(e => { toggle.checked = !toggle.checked; failure(e); }));
  input.addEventListener("change", () => saveWatch(true).catch(failure));
  input.addEventListener("keydown", e => { if (e.key === "Enter") input.blur(); });
  // Status
  const status = el("p", "status");
  const parts = ["Last seen " + ago(p.lastSeen)];
  if (p.checkedAt) parts.push("Last checked " + ago(p.checkedAt));
  parts.forEach((t, i) => status.append(...(i ? [" · ", t] : [t])));
  const blockedNote = item.blockedStore ? el("p", "flag", "This store blocks automatic checks. The price updates when you open the product page.") : null;
  const error = p.checkError && !(item.blockedStore && p.checkError === BLOCKED) ? el("p", "status bad", p.checkError) : null;
  // Actions
  const actions = el("div", "actions");
  const open = btn("primary", "Open product", () => { chrome.tabs.create({url:p.url}); window.close(); });
  const check = btn("secondary", "Check now", async b => {
    b.disabled = true; b.textContent = "Checking…";
    try {
      const out = await msg("checkNow", {key:p.key});
      if (out?.product.checkError) note(out.product.checkError, "bad"); else note("Price updated.", "good");
      await refresh(out);
    } finally { b.disabled = false; b.textContent = "Check now"; }
  });
  const confirm = el("div", "confirm");
  confirm.hidden = true;
  const yes = btn("danger", "Remove", async () => { await msg("remove", {key:p.key}); show("list"); note("Product removed.", "good"); await refresh(); });
  const no = btn("secondary", "Cancel", () => { confirm.hidden = true; });
  const confirmActions = el("div", "actions");
  confirmActions.append(yes, no);
  confirm.append(el("span", null, "Remove this product and its price history?"), confirmActions);
  const remove = btn("secondary warn", "Remove", () => { confirm.hidden = false; });
  actions.append(open, check, remove);

  wrap.append(...[back, prod, now, reason, flag, chartBox, stats, otherStores(item), card, blockedNote, status, error, actions, confirm].filter(Boolean));
  box.replaceChildren(wrap);
}

// Older prices: what the Internet Archive gave, or a button to ask it.
function dot() { const d = svg("svg", {viewBox:"0 0 10 10", width:10, height:10, "aria-hidden":"true"}); d.append(svg("circle", {cx:5, cy:5, r:3.4, fill:"none", stroke:"currentColor", "stroke-width":1.6})); return d; }
function archiveLines(item) {
  const {product:p, stats:st} = item, a = st?.archived, line = text => { const l = el("p", "arch"); l.append(dot(), el("span", null, text)); return l; };
  if (a) return [line(a.count === 1 ? `1 older price from the Internet Archive (${day(a.from)})` : `${a.count} older prices from the Internet Archive (${day(a.from)} – ${day(a.to)})`)];
  if (item.archiving) return [line("Looking for older prices in the Internet Archive…")];
  if (p.archive && !p.archive.error) return [el("p", "arch", "The Internet Archive has no older prices for this page.")];
  if (!data?.prefs.archive) return [];
  const b = btn("secondary small", "Load older prices from the Internet Archive", async b => {
    b.disabled = true; b.textContent = "Looking for older prices…";
    try {
      const out = await msg("archive", {key:p.key});
      if (!out?.stats?.archived) note(out?.product?.archive?.error ? "The Internet Archive did not answer. Try again later." : "The Internet Archive has no older prices for this page.");
      await refresh(out);
    } finally { b.disabled = false; b.textContent = "Load older prices from the Internet Archive"; }
  });
  return [b];
}
// Other stores: the comparison saved by the last product page visit, or a button to run one.
function diff(price, current, c) {
  const d = Math.round((price - current) * 100) / 100;
  if (!d) return el("span", "diff", "Same price");
  return d < 0 ? el("span", "diff less", money(-d, c) + " cheaper") : el("span", "diff more", money(d, c) + " more expensive");
}
function offer(o, current, c, similar) {
  const a = el("a", similar ? "offer sim" : "offer"), meta = el("span", "meta");
  a.href = o.url; a.target = "_blank"; a.rel = "noopener noreferrer";
  if (similar) a.append(verbatim("span", "name", o.title));
  meta.append(verbatim("span", "who", o.storeName), diff(o.price, current, c));
  a.append(meta, verbatim("b", null, money(o.price, c)));
  return a;
}
function otherStores(item) {
  const {product:p, stats:st} = item, r = item.comparison;
  if (!data?.prefs.compare || p.currency !== "BRL" || !st) return null;
  const box = el("div", "section"), current = st.current, c = p.currency;
  box.append(el("h3", null, "Other stores"));
  if (!r && item.comparing) { const w = el("p", "wait live"); w.append(el("i"), document.createTextNode("Looking in other stores…")); box.append(w); return box; }
  if (!r) {
    box.append(btn("secondary small", "Compare prices in other stores", async b => {
      b.disabled = true; b.textContent = "Looking in other stores…";
      try { const out = await msg("compare", {key:p.key}); renderDetail({...item, comparison:out}); }
      finally { b.disabled = false; b.textContent = "Compare prices in other stores"; }
    }));
    return box;
  }
  const answered = Object.values(r.status || {}).some(s => s === "ok" || s === "none");
  if (r.same.length) box.append(...r.same.map(o => offer(o, current, c, false)));
  else box.append(el("p", "fine", !answered && Object.keys(r.status || {}).length ? "The other stores did not answer. PriceTrail tries again the next time you open this page."
    : "Not found in other stores"));
  if (r.similar.length) {
    box.append(el("h3", null, "Similar products"), el("p", "fine", "Not the same item: check the details before you buy."));
    box.append(...r.similar.map(o => offer(o, current, c, true)));
  }
  box.append(el("p", "fine", "Searched " + ago(r.at) + ". Prices from each store's search, Pix price when shown."));
  return box;
}

async function openDetail(key) {
  detailKey = key;
  const item = await msg("get", {key});
  renderDetail(item);
  show("detail");
}
// Reloads the list; the detail view uses the fresh record when one is given.
async function refresh(item) {
  data = await msg("list");
  renderList();
  renderSettings();
  if (view === "detail") renderDetail(item?.product ? item : await msg("get", {key:detailKey}));
}

// ---------- Settings ----------
function renderSettings() {
  $("#check-every").value = String(data.prefs.checkEvery);
  $("#show-card").checked = data.prefs.showCard;
  $("#compare").checked = data.prefs.compare;
  $("#archive").checked = data.prefs.archive;
  const stores = $("#stores");
  if (!stores.childElementCount) for (const s of PriceTrailCompare.STORES) {
    const label = el("label"), box = el("input");
    box.type = "checkbox"; box.value = s.id;
    box.addEventListener("change", () => savePrefs({storesOff:[...stores.querySelectorAll("input:not(:checked)")].map(i => i.value)}).catch(failure));
    label.append(box, verbatim("span", null, s.name));
    stores.append(label);
  }
  for (const box of stores.querySelectorAll("input")) { box.checked = !data.prefs.storesOff.includes(box.value); box.disabled = !data.prefs.compare; }
  $("#clear").disabled = !data.total;
  $("#clear-info").textContent = data.total ? (data.total === 1 ? "Removes the 1 product PriceTrail recorded." : `Removes the ${data.total} products PriceTrail recorded.`)
    : "Removes every product and price PriceTrail recorded.";
}
async function savePrefs(value) {
  data.prefs = await msg("prefs", {value});
  note("Settings saved.", "good");
}
$("#open-settings").addEventListener("click", () => show(view === "settings" ? "list" : "settings"));
for (const b of document.querySelectorAll("[data-back]")) b.addEventListener("click", () => show("list"));
$("#check-every").addEventListener("change", e => savePrefs({checkEvery:Number(e.target.value)}).catch(failure));
$("#show-card").addEventListener("change", e => savePrefs({showCard:e.target.checked}).catch(failure));
$("#compare").addEventListener("change", e => savePrefs({compare:e.target.checked}).then(renderSettings).catch(failure));
$("#archive").addEventListener("change", e => savePrefs({archive:e.target.checked}).catch(failure));
$("#clear").addEventListener("click", () => {
  $("#clear-question").textContent = data.total === 1 ? "Delete the price history of 1 product? This can't be undone."
    : `Delete the price history of all ${data.total} products? This can't be undone.`;
  $("#clear-confirm").hidden = false;
});
$("#clear-no").addEventListener("click", () => { $("#clear-confirm").hidden = true; });
$("#clear-yes").addEventListener("click", () => {
  msg("clear").then(async () => { $("#clear-confirm").hidden = true; note("Price history deleted.", "good"); await refresh(); }).catch(failure);
});
HubI18n.onChange(() => { formats.clear(); if (data) refresh().catch(failure); });

refresh().catch(failure);
