"use strict";
// Gist popup. Summary: the page script collects the page's main text and this page analyzes it with
// GistText (text.js), so the site never waits. Memory: search, recent pages and settings, served by the
// service worker. Nothing here talks to the network.
HubI18n.watch(document);
const $ = s => document.querySelector(s);
let tab = null, state = null, view = "summary", noteTimer = 0, searchTimer = 0, searchSeq = 0, copyText = "";

const KINDS = {article:"Article", product:"Product", recipe:"Recipe", video:"Video", docs:"Documentation", forum:"Forum", page:"Page"};
const LANGS = {pt:"Portuguese", en:"English", other:"Other language"};
const FACTS = {date:"Date", money:"Amount", percent:"Percentage", phone:"Phone", email:"E-mail", address:"Address", cep:"Postal code"};
const REASONS = {
  finance:"Gist never remembers banks and finance sites.", email:"Gist never remembers e-mail.",
  messaging:"Gist never remembers chats and messages.", health:"Gist never remembers health sites.",
  government:"Gist never remembers government sites.", account:"Gist never remembers login, account and checkout pages.",
  search:"Gist never remembers search results.", local:"Gist never remembers pages on your local network.",
  files:"Gist never remembers personal files and documents.", address:"Gist only remembers web pages.",
  incognito:"Gist never remembers incognito windows.", ignored:"You asked Gist never to remember this site."
};

// ---------- Helpers ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
// Text from sites (titles, sentences, addresses): never translated.
function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
function button(cls, label, fn) {
  const b = el("button", cls, label); b.type = "button";
  b.addEventListener("click", () => { Promise.resolve().then(() => fn(b)).catch(failure); });
  return b;
}
const NS = "http://www.w3.org/2000/svg";
function icon(d, size = 14) {
  const s = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":2.2,
    "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
  const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p);
  return s;
}
function note(text, kind = "") {
  clearTimeout(noteTimer);
  const n = $("#note"); n.textContent = text || ""; n.className = kind;
  if (text && kind !== "bad") noteTimer = setTimeout(() => { n.textContent = ""; }, 4000);
}
const failure = e => note(e?.message || String(e), "bad");
async function msg(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op:"gist." + op, ...extra});
  if (!r?.ok) throw Error(r?.error || "Gist did not respond. Close this popup and open it again.");
  return r.data;
}

// ---------- Formatting (user's language) ----------
const formats = new Map();
function fmt(kind, options = {}) {
  const id = HubI18n.locale() + kind + JSON.stringify(options);
  if (!formats.has(id)) formats.set(id, kind === "date" ? new Intl.DateTimeFormat(HubI18n.locale(), options)
    : kind === "rel" ? new Intl.RelativeTimeFormat(HubI18n.locale(), options) : new Intl.NumberFormat(HubI18n.locale(), options));
  return formats.get(id);
}
function money(v, currency) {
  if (!/^[A-Z]{3}$/.test(currency || "")) return fmt("n", {maximumFractionDigits:2}).format(v);
  try { return fmt("n", {style:"currency", currency}).format(v); } catch { return currency + " " + v; }
}
function day(t, weekday = false) {
  const d = new Date(t), year = d.getFullYear() !== new Date().getFullYear();
  return fmt("date", {...(weekday ? {weekday:"short"} : {}), day:"numeric", month:"short", ...(year ? {year:"numeric"} : {})}).format(d);
}
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000), rtf = fmt("rel", {numeric:"auto"});
  if (s < 60) return rtf.format(0, "second");
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  if (s < 86400 * 45) return rtf.format(-Math.round(s / 86400), "day");
  return day(t);
}
const time = t => fmt("date", {hour:"numeric", minute:"2-digit"}).format(new Date(t));
const duration = sec => { const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = Math.round(sec % 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); };
const minutesText = n => n >= 60 ? (n % 60 ? `${Math.floor(n / 60)} h ${n % 60} min` : `${Math.floor(n / 60)} h`) : `${n} min`;
function bytes(n) {
  const mb = n / 1048576;
  return mb >= 1 ? fmt("n", {style:"unit", unit:"megabyte", maximumFractionDigits:1}).format(mb)
    : fmt("n", {style:"unit", unit:"kilobyte", maximumFractionDigits:0}).format(Math.max(1, n / 1024));
}
const isWeb = url => /^https?:\/\//i.test(String(url || ""));
const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
function marked(text, ranges) {
  const f = document.createDocumentFragment();
  let at = 0;
  for (const [a, b] of ranges || []) {
    if (a < at || b > text.length) continue;
    f.append(text.slice(at, a));
    f.append(el("mark", null, text.slice(a, b)));
    at = b;
  }
  f.append(text.slice(at));
  return f;
}

// ---------- Which tab ----------
async function findTab() {
  const wanted = Number(new URLSearchParams(location.search).get("tab"));
  if (wanted) { try { return await chrome.tabs.get(wanted); } catch {} }
  const [active] = await chrome.tabs.query({active:true, currentWindow:true});
  if (active && !String(active.url || "").startsWith(chrome.runtime.getURL(""))) return active;
  // Opened in its own tab: use the web page the user looked at last in this window.
  const all = await chrome.tabs.query({currentWindow:true});
  return all.filter(t => isWeb(t.url)).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}

// ---------- Summary ----------
async function ask(message) {
  const r = await chrome.tabs.sendMessage(tab.id, message, {frameId:0});
  if (!r?.ok) throw Error(r?.error || "Gist could not read this page.");
  return r.data;
}
async function readPage() {
  try { return await ask({op:"gist.extract"}); }
  catch {
    // The page script is not there yet (page opened before Gist was turned on, for example): add it now.
    await chrome.scripting.executeScript({target:{tabId:tab.id}, files:["apps/gist/page.js"]})
      .catch(() => { throw Error("Gist could not read this page. Reload the page and try again."); });
    return ask({op:"gist.extract"});
  }
}
async function summarize() {
  const b = $("#summarize"), original = [...b.childNodes];
  b.disabled = true;
  b.replaceChildren(el("span", "spin"), el("span", null, "Reading the page…"));
  try {
    const page = await readPage();
    const t0 = performance.now();
    const a = GistText.analyze({title:page.title, blocks:page.blocks, hint:page.lang});
    const text = [page.blocks.filter(x => x.type !== "h").map(x => x.text).join("\n"), page.pageText].filter(Boolean).join("\n");
    const anchor = page.published && page.published < Date.now() ? page.published : Date.now();
    const recent = page.published ? Date.now() - page.published < 14 * 864e5 : null;
    const facts = GistText.facts(text || page.description, {lang:a.lang, anchor, recent});
    render(page, a, facts, page.ms + Math.round(performance.now() - t0));
    b.hidden = true;
  } catch (e) {
    failure(e);
  } finally {
    b.disabled = false;
    b.replaceChildren(...original);
  }
}

function section(title, ...children) {
  const s = el("div", "block");
  s.append(el("h2", null, title), ...children);
  return s;
}
function infoCard(page) {
  const i = page.info || {}, card = el("div", "info"), dl = el("dl");
  const row = (label, value, site = false) => { if (!value && value !== 0) return; dl.append(el("dt", null, label), site ? verbatim("dd", null, value) : el("dd", null, value)); };
  if (page.kind === "product") {
    if (i.name) card.append(verbatim("div", "name", i.name));
    if (i.price) card.append(verbatim("div", "big", money(i.price, i.currency) + (i.high > i.price ? " – " + money(i.high, i.currency) : "")));
    if (i.rating) row("Rating", HubI18n.t(i.reviews ? "{rating} of {best} · {n} reviews" : "{rating} of {best}",
      {rating:fmt("n", {maximumFractionDigits:1}).format(i.rating), best:fmt("n", {}).format(i.best || 5), n:fmt("n", {}).format(i.reviews)}));
    if (i.stock) row("Availability", i.stock === "in" ? "In stock" : "Out of stock");
    if (i.brand) row("Brand", i.brand, true);
  } else if (page.kind === "recipe") {
    if (i.name) card.append(verbatim("div", "name", i.name));
    if (i.total) row("Total time", minutesText(i.total));
    if (i.prep) row("Preparation", minutesText(i.prep));
    if (i.cook) row("Cooking", minutesText(i.cook));
    if (i.yield) row("Yield", i.yield, true);
    if (i.steps) row("Steps", String(i.steps));
  } else if (page.kind === "video") {
    if (i.channel) row("Channel", i.channel, true);
    if (i.duration) row("Duration", duration(i.duration));
    if (i.date && Date.parse(i.date)) row("Published", day(Date.parse(i.date)));
  }
  if (dl.childElementCount) card.append(dl);
  if (page.kind === "recipe" && i.ingredients?.length) {
    const ul = el("ul", "ingredients");
    for (const x of i.ingredients) ul.append(verbatim("li", null, x));
    card.append(el("h2", null, i.ingredients.length === 1 ? "1 ingredient" : `${i.ingredients.length} ingredients`), ul);
  }
  return card.childElementCount ? card : null;
}
function factRow(f) {
  const row = el("div", "fact");
  const deadline = f.kind === "date" && f.deadline;
  row.append(el("span", "label" + (deadline ? " deadline" : ""), deadline ? "Deadline" : FACTS[f.kind]));
  const value = verbatim("span", "value", f.text);
  // The weekday and full date help when the page wrote "amanhã", "20/01" or a deadline.
  if (f.kind === "date" && f.value && (f.relative || f.deadline || /^\d{1,2}[/.]/.test(f.text))) {
    const [y, m, d] = f.value.split("-").map(Number);
    value.append(verbatim("small", null, day(new Date(y, m - 1, d), true)));
  }
  row.append(value);
  if (f.context && f.context !== f.text) row.append(verbatim("span", "ctx", f.context));
  return row;
}
function render(page, a, facts, ms) {
  const box = $("#result");
  box.replaceChildren();
  const chips = el("div", "chips");
  chips.append(el("span", "chip kind", KINDS[page.kind] || "Page"));
  const h = Math.floor(a.minutes / 60), m = a.minutes % 60;
  if (a.words >= 60) chips.append(el("span", "chip", h ? (m ? `${h} h ${m} min read` : `${h} h read`) : `${a.minutes} min read`));
  chips.append(el("span", "chip", LANGS[a.lang] || "Other language"));
  if (page.info?.author) chips.append(el("span", "chip plain", `By ${page.info.author}`));
  else if (page.published) chips.append(verbatim("span", "chip plain", day(page.published)));
  box.append(chips);

  const lines = [page.title, page.url, ""];
  if (a.little || !a.summary.length) {
    const little = el("div", "little");
    little.append(el("b", null, "This page has little text to summarize."));
    if (page.description) little.append(verbatim("span", null, page.description));
    box.append(little);
    if (page.description) lines.push(page.description, "");
  }
  if (a.summary.length && !(a.little && a.summary.length < 2 && page.description)) {
    const ul = el("ul", "summary");
    for (const s of a.summary) ul.append(verbatim("li", null, s));
    box.append(section("Summary", ul));
    lines.push(HubI18n.t("Summary"), ...a.summary.map(s => "• " + s), "");
  }
  const info = infoCard(page);
  if (info) box.append(section(KINDS[page.kind], info));
  if (page.kind === "product" && page.info?.price) lines.push(HubI18n.t("Price") + ": " + money(page.info.price, page.info.currency), "");
  if (a.keyTerms.length) {
    const c = el("div", "chips");
    for (const t of a.keyTerms) c.append(verbatim("span", "chip", t));
    box.append(section("Key terms", c));
    lines.push(HubI18n.t("Key terms") + ": " + a.keyTerms.join(", "), "");
  }
  if (page.outline?.length) {
    const ul = el("ul", "outline");
    for (const h of page.outline) {
      const li = el("li", h.level >= 3 ? "l3" : "l2");
      const b = button("", null, async () => {
        const ok = await ask({op:"gist.scrollTo", index:h.i}).catch(() => false);
        if (!ok) note("The page changed. Summarize it again.", "bad");
      });
      b.translate = false; b.textContent = h.text; b.title = h.text;
      li.append(b); ul.append(li);
    }
    box.append(section("Outline", ul));
    lines.push(HubI18n.t("Outline"), ...page.outline.map(h => (h.level >= 3 ? "  - " : "- ") + h.text), "");
  }
  if (facts.length) {
    const card = el("div", "facts-card");
    for (const f of facts) card.append(factRow(f));
    box.append(section("Facts found", card));
    lines.push(HubI18n.t("Facts found"), ...facts.map(f => "- " + HubI18n.t(f.kind === "date" && f.deadline ? "Deadline" : FACTS[f.kind]) + ": " + f.text + (f.context && f.context !== f.text ? " — " + f.context : "")), "");
  }
  const foot = el("div", "foot");
  foot.append(button("secondary", "Copy summary", async () => {
    await navigator.clipboard.writeText(copyText);
    note("Summary copied.", "good");
  }), el("small", null, `Read in ${ms} ms`));
  box.append(foot);
  copyText = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  box.hidden = false;
}

// ---------- Memory ----------
async function loadState() {
  state = await msg("state", {url:tab?.url || "", incognito:!!tab?.incognito});
  renderMemory();
  renderSettings();
}
function renderMemory() {
  const on = state.settings.memory;
  $("#memory-off").hidden = on;
  $("#memory-on").hidden = !on;
  $("#memory-switch").checked = on;
  const site = $("#site"), chosen = site.value;
  site.replaceChildren(el("option", null, "All sites"));
  site.firstChild.value = "";
  for (const h of state.hosts) { const o = verbatim("option", null, h.host); o.value = h.host; site.append(o); }
  site.value = state.hosts.some(h => h.host === chosen) ? chosen : "";
  renderThisPage();
  if (on) void runSearch();
}
function renderThisPage() {
  const box = $("#this-page");
  box.replaceChildren();
  const why = state.page.reason, s = state.settings;
  if (!tab || !isWeb(tab.url)) { box.hidden = true; return; }
  const line = (dot, text) => { const l = el("div", "line"); l.append(el("span", "dot " + dot), el("span", null, text)); return l; };
  const host = hostOf(tab.url);
  if (why === "paused") {
    box.append(line("wait", `Paused until ${time(s.pausedUntil)}.`));
    const a = el("div", "actions");
    a.append(button("secondary small", "Resume", () => setting({pause:0}, "Gist remembers pages again.")));
    box.append(a);
  } else if (why === "ignored") {
    box.append(line("no", REASONS.ignored));
    const a = el("div", "actions");
    a.append(button("secondary small", "Allow this site again", () => setting({unignore:s.ignored.find(x => host === x || host.endsWith("." + x)) || host}, "Site allowed again.")));
    box.append(a);
  } else if (why && why !== "off") {
    box.append(line("no", REASONS[why] || REASONS.address));
  } else {
    const saved = state.page.saved;
    box.append(line(saved ? "on" : "wait", saved ? `Remembered ${ago(saved.last)}.` : "Gist remembers this page after you read it for a while."));
    const a = el("div", "actions");
    a.append(button("secondary small", "Never remember this site", () => setting({ignore:host}, "Gist will not remember this site.")),
      button("secondary small", "Pause for 1 hour", () => setting({pause:60}, "Paused for 1 hour.")));
    box.append(a);
  }
  box.hidden = false;
}
async function setting(patch, done) {
  await msg("settings", patch);
  await loadState();
  if (done) note(done, "good");
}
async function runSearch() {
  const q = $("#q").value, seq = ++searchSeq;
  const items = await msg("search", {q, days:Number($("#days").value) || 0, host:$("#site").value});
  if (seq !== searchSeq) return;
  const list = $("#results"), empty = $("#no-results");
  list.replaceChildren();
  $("#results-title").textContent = q.trim() ? "Results" : "Recently read";
  $("#results-title").hidden = !items.length;
  for (const it of items) list.append(hit(it));
  empty.replaceChildren();
  empty.hidden = items.length > 0;
  if (!items.length) {
    if (!state.stats.pages) empty.append(el("strong", null, "Nothing remembered yet"), el("span", null, "Read a few pages: Gist keeps a page after about 20 seconds on screen with some scrolling."));
    else if (q.trim()) empty.append(el("strong", null, "No page found"), el("span", null, "Try other words, or a word from the page's title."));
    else empty.append(el("strong", null, "No page in this period or site"));
  }
}
function hit(it) {
  const li = el("li", "hit");
  const open = el("button", "open"); open.type = "button";
  const t = verbatim("span", "t"); t.append(marked(it.title, it.titleRanges));
  const m = el("span", "m");
  m.append(verbatim("span", null, it.host), el("span", null, "·"), verbatim("span", null, ago(it.last)), el("span", null, "·"), el("span", null, KINDS[it.kind] || "Page"));
  open.append(t, m);
  if (it.snippet?.text) { const s = verbatim("span", "s"); s.append(marked(it.snippet.text, it.snippet.ranges)); open.append(s); }
  open.title = it.url;
  open.addEventListener("click", () => { if (isWeb(it.url)) void chrome.tabs.create({url:it.url}); });
  const del = button("del", null, async () => {
    await msg("delete", {id:it.id});
    li.remove();
    state.stats.pages = Math.max(0, state.stats.pages - 1);
    note("Removed from memory.", "good");
    if (!$("#results").childElementCount) void runSearch();
  });
  del.title = "Remove from memory"; del.setAttribute("aria-label", "Remove from memory");
  del.append(icon("M6 6l12 12M18 6L6 18", 13));
  li.append(open, del);
  return li;
}

// ---------- Settings ----------
function renderSettings() {
  const s = state.settings;
  $("#memory-switch-2").checked = s.memory;
  const paused = s.pausedUntil > Date.now();
  $("#pause-title").textContent = paused ? `Paused until ${time(s.pausedUntil)}` : "Pause for 1 hour";
  $("#pause-info").textContent = paused ? "Pages you read now are not remembered." : "Pages you read in the next hour are not remembered.";
  $("#pause").textContent = paused ? "Resume" : "Pause";
  const ul = $("#ignored");
  ul.replaceChildren();
  for (const site of s.ignored) {
    const li = el("li");
    const x = button("", null, () => setting({unignore:site}));
    x.title = "Remove"; x.setAttribute("aria-label", "Remove"); x.append(icon("M6 6l12 12M18 6L6 18", 13));
    li.append(verbatim("span", null, site), x);
    ul.append(li);
  }
  $("#ignored-empty").hidden = s.ignored.length > 0;
  const n = state.stats.pages;
  $("#usage").textContent = !n ? "No pages stored" : n === 1 ? `1 page · about ${bytes(state.stats.bytes)}` : `${fmt("n").format(n)} pages · about ${bytes(state.stats.bytes)}`;
  $("#export").disabled = !n;
  $("#clear").disabled = !n;
}

// ---------- Views ----------
function show(next) {
  view = next;
  const settings = next === "settings";
  $("#summary-view").hidden = next !== "summary";
  $("#memory-view").hidden = next !== "memory";
  $("#settings-view").hidden = !settings;
  document.querySelector(".tabs").classList.toggle("off", settings);
  $("#open-settings").setAttribute("aria-pressed", String(settings));
  for (const b of document.querySelectorAll("[role=tab]")) {
    const on = b.dataset.view === next;
    b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1;
  }
  if (!settings) try { localStorage.setItem("gist.view", next); } catch {}
  if (next === "memory" && state?.settings.memory) setTimeout(() => $("#q").focus(), 0);
}
for (const b of document.querySelectorAll("[role=tab]")) b.addEventListener("click", () => show(b.dataset.view));
document.querySelector(".tabs").addEventListener("keydown", e => {
  const tabs = [...document.querySelectorAll("[role=tab]")], at = tabs.indexOf(document.activeElement);
  const to = {ArrowRight:at + 1, ArrowLeft:at - 1, Home:0, End:tabs.length - 1}[e.key];
  if (at < 0 || to == null) return;
  e.preventDefault();
  const t = tabs[(to + tabs.length) % tabs.length]; t.focus(); show(t.dataset.view);
});
$("#open-settings").addEventListener("click", () => show(view === "settings" ? (localStorage.getItem("gist.view") || "summary") : "settings"));
$("[data-back]").addEventListener("click", () => show(localStorage.getItem("gist.view") || "summary"));
$("#summarize").addEventListener("click", () => void summarize());
for (const id of ["#memory-switch", "#memory-switch-2"]) $(id).addEventListener("change", e => {
  const on = e.target.checked;
  setting({memory:on}, on ? "Memory is on. Gist remembers the pages you read." : "Memory is off. Pages already remembered stay until you delete them.").catch(failure);
});
$("#q").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch().catch(failure), 120); });
$("#days").addEventListener("change", () => runSearch().catch(failure));
$("#site").addEventListener("change", () => runSearch().catch(failure));
$("#pause").addEventListener("click", () => {
  const paused = state.settings.pausedUntil > Date.now();
  setting({pause:paused ? 0 : 60}, paused ? "Gist remembers pages again." : "Paused for 1 hour.").catch(failure);
});
$("#ignore-form").addEventListener("submit", e => {
  e.preventDefault();
  const input = $("#ignore-input");
  setting({ignore:input.value}, "Gist will not remember this site.").then(() => { input.value = ""; }).catch(failure);
});
$("#export").addEventListener("click", async () => {
  try {
    const json = await msg("export");
    const url = URL.createObjectURL(new Blob([json], {type:"application/json"}));
    const a = el("a"); a.href = url; a.download = `gist-memory-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    note("Memory exported.", "good");
  } catch (e) { failure(e); }
});
$("#clear").addEventListener("click", () => { $("#clear-confirm").hidden = false; });
$("#clear-no").addEventListener("click", () => { $("#clear-confirm").hidden = true; });
$("#clear-yes").addEventListener("click", async () => {
  try {
    await msg("clear");
    $("#clear-confirm").hidden = true;
    await loadState();
    note("Every remembered page was deleted.", "good");
  } catch (e) { failure(e); }
});
HubI18n.onChange(() => { formats.clear(); if (state) { renderThisPage(); renderSettings(); } });

// ---------- Start ----------
(async () => {
  tab = await findTab().catch(() => null);
  const web = tab && isWeb(tab.url);
  $("#page-title").textContent = web ? tab.title || hostOf(tab.url) : "";
  $("#page-host").textContent = web ? hostOf(tab.url) : "";
  $("#summarize").hidden = !web;
  $("#cant").hidden = !!web;
  let start = "summary";
  try { start = localStorage.getItem("gist.view") || "summary"; } catch {}
  show(start === "memory" ? "memory" : "summary");
  await loadState();
})().catch(failure);
