"use strict";
// ShopCheck popup: the warning signs found for the active tab's site (with evidence), recent stores and settings.
HubI18n.watch(document);
const $ = s => document.querySelector(s);
let tab = null, view = {kind:"idle"}, state = {history:[], dismissed:[], prefs:{showWarnings:true}}, noteTimer = 0, seq = 0;

const VERDICTS = {
  danger:{label:"Warning signs", text:"ShopCheck found strong warning signs on this site. They are not proof, but check reviews and the company's CNPJ before paying."},
  caution:{label:"Be careful", text:"ShopCheck found some warning signs. Look for reviews and the company's CNPJ before paying."},
  ok:{label:"No warning signs", text:"ShopCheck found no warning signs. That is a good sign, but it does not guarantee the store is honest."},
  known:{label:"Well-known store", text:"This is one of the big, well-known stores. Still, make sure the address is really the store's, and check who the seller is on marketplaces."},
  unknown:{label:"Not enough data", text:"ShopCheck could not find enough data about this site. Be careful if the prices look too good to be true."}
};
const STATUS = {ATIVA:"active (ATIVA)", BAIXADA:"closed (BAIXADA)", SUSPENSA:"suspended (SUSPENSA)", INAPTA:"irregular (INAPTA)", NULA:"annulled (NULA)"};
const SHIELD = "M12 2.8l7.5 3v5.4c0 4.6-3.1 8.7-7.5 10-4.4-1.3-7.5-5.4-7.5-10V5.8z";
const ALERT = "M12 8v4.6M12 16.2h.01", CHECK = "M8.8 12.2l2.2 2.2 4.3-4.6", QUESTION = "M10 9.6a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.6M12 16.2h.01";
const MARKS = {danger:ALERT, caution:ALERT, ok:CHECK, known:CHECK, unknown:QUESTION};

// ---------- Helpers ----------
function svg(paths, size) {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":1.9,
    "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
  for (const d of paths.filter(Boolean)) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
// Text from sites and registries (domains, company and registrar names) and text already in the user's locale (dates): never translated.
function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
function button(cls, text, fn) { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }
function link(text, href) { const a = el("a", null, text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }
const registryUrl = d => d.endsWith(".br") ? "https://registro.br/tecnologia/ferramentas/whois/?search=" + encodeURIComponent(d)
  : "https://lookup.icann.org/en/lookup?name=" + encodeURIComponent(d);
const complaintsUrl = d => "https://www.reclameaqui.com.br/busca/?q=" + encodeURIComponent(d);
const dateText = t => new Intl.DateTimeFormat(HubI18n.locale(), {dateStyle:"medium"}).format(t);
// Company opening dates are calendar days (stored as UTC midnight).
const dayText = t => new Intl.DateTimeFormat(HubI18n.locale(), {dateStyle:"medium", timeZone:"UTC"}).format(t);
const statusText = s => STATUS[s] || s || "not informed";
function ago(t) {
  const rtf = new Intl.RelativeTimeFormat(HubI18n.locale(), {numeric:"auto"}), s = (t - Date.now()) / 1000, a = Math.abs(s);
  if (a < 60) return rtf.format(0, "second");
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (a < 2592000) return rtf.format(Math.round(s / 86400), "day");
  return rtf.format(Math.round(s / 2592000), "month");
}
function ageText(age) {
  if (age.days < 1) return "Created today";
  if (age.days === 1) return "Created 1 day ago";
  if (age.days < 62) return `Created ${age.days} days ago`;
  if (age.years < 2) return `Created ${age.months} months ago`;
  return `Registered ${age.years} years ago`;
}
function note(text, kind = "") {
  clearTimeout(noteTimer);
  const n = $("#note");
  n.textContent = text || "";
  n.className = kind;
  if (text && kind !== "bad") noteTimer = setTimeout(() => { n.textContent = ""; }, 5000);
}
async function msg(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op:"shopcheck." + op, ...extra});
  if (!r?.ok) throw Error(r?.error || "ShopCheck did not respond. Close this popup and open it again.");
  return r.data;
}
// Asks ShopCheck's page script in the tab whether it is a store page and which CNPJ it shows.
async function scanTab() {
  if (tab?.id == null) return null;
  try {
    const scan = chrome.tabs.sendMessage(tab.id, {op:"shopcheck.scan"}, {frameId:0});
    return await Promise.race([scan, new Promise(r => setTimeout(() => r(null), 1500))]) || null;
  } catch { return null; }
}

// ---------- Signals ----------
function signalTitle(s) {
  if (s.kind === "age") return s.age ? ageText(s.age) : s.error || "The registry does not publish the creation date of this domain.";
  if (s.kind === "brand") return `This address uses the name ${s.brand}, but the official site is ${s.official}.`;
  if (s.kind === "punycode") return "The address uses special characters that can imitate normal letters.";
  if (s.kind === "https") return "This store page does not use a secure connection (HTTPS).";
  const c = s.company || {};
  switch (s.status) {
    case "invalid": return "The CNPJ shown on this page is not valid.";
    case "inactive": return `The company with this CNPJ is not active: ${statusText(c.status)}.`;
    case "new": return s.days < 1 ? "The company with this CNPJ was opened today." : s.days === 1 ? "The company with this CNPJ was opened 1 day ago."
      : `The company with this CNPJ was opened ${s.days} days ago.`;
    case "notFound": return "This CNPJ was not found at Receita Federal.";
    case "active": return c.opened ? `The company with this CNPJ is active, opened on ${dayText(c.opened)}.` : "The company with this CNPJ is active.";
    case "other": return `The company's registration status is ${statusText(c.status)}.`;
    case "failed": return s.error;
    default: return "No CNPJ found on this page. Brazilian law asks online stores to show it, but many put it on another page.";
  }
}
const sourceName = host => host === "rdap.registro.br" ? "Registro.br" : host;
// Evidence: what was found, where it comes from and when it was checked.
function signalEvidence(s, d) {
  const box = el("div", "ev"), line = text => box.append(el("p", null, text));
  if (s.kind === "age") {
    if (s.created) line(`Registered on ${dateText(s.created)}`);
    if (s.age && d.expires) line(`Expires on ${dateText(d.expires)}`);
    if (s.age && d.registrar) { const p = el("p", null, "Registrar: "); p.append(verbatim("span", null, d.registrar)); box.append(p); }
    if (s.source && s.checkedAt) line(`Source: ${sourceName(s.source)} (RDAP), checked ${ago(s.checkedAt)}`);
  } else if (s.kind === "brand") line("Compared with ShopCheck's list of official store sites.");
  else if (s.kind === "punycode") line(`Address: ${s.host}`);
  else if (s.kind === "https") line("The address starts with http:// instead of https://.");
  else if (s.company) {
    const c = s.company, dl = el("dl", "facts");
    const fact = (label, value, raw = true) => dl.append(el("dt", null, label), raw ? verbatim("dd", null, value) : el("dd", null, value));
    if (c.name) fact("Company", c.name);
    if (c.trade && c.trade !== c.name) fact("Trade name", c.trade);
    fact("CNPJ", s.cnpj);
    if (c.city) fact("City", c.uf ? `${c.city}/${c.uf}` : c.city);
    if (c.opened) fact("Opened on", dayText(c.opened));
    if (c.status) fact("Status", statusText(c.status), false);
    box.append(dl);
    if (s.checkedAt) line(`Source: Receita Federal via BrasilAPI, checked ${ago(s.checkedAt)}`);
  } else if (s.cnpj) {
    line(`CNPJ shown: ${s.cnpj}`);
    if (s.status === "invalid") line("Its check digits do not match.");
    if (s.status === "notFound" && s.checkedAt) line(`Source: Receita Federal via BrasilAPI, checked ${ago(s.checkedAt)}`);
  }
  return box.childElementCount ? box : null;
}
function signalList(d) {
  const list = el("ul", "signals");
  for (const s of d.signals) {
    const li = el("li", "signal " + s.level), body = el("div"), evidence = signalEvidence(s, d);
    body.append(el("p", "sig", signalTitle(s)));
    if (evidence) body.append(evidence);
    li.append(el("span", "dot"), body);
    list.append(li);
  }
  return list;
}

// ---------- This tab's site ----------
function siteFoot(domain, withLinks) {
  const foot = el("div", "site-foot"), links = el("div", "links");
  if (withLinks) links.append(link("Search on Reclame Aqui", complaintsUrl(domain)), link("Registry details", registryUrl(domain)));
  foot.append(links, button("secondary", "Check again", () => void checkTab(true)));
  return foot;
}
function renderSite() {
  const box = $("#site"), v = view, d = v.data;
  const verdict = v.kind === "result" ? (VERDICTS[d.verdict] ? d.verdict : "unknown") : v.kind === "error" ? "unknown" : v.kind;
  box.className = "card site " + verdict;
  const head = el("div", "site-head"), shield = el("span", "shield"), title = el("div", "site-title");
  shield.append(svg([SHIELD, MARKS[verdict]], 24));
  head.append(shield, title);
  box.replaceChildren(head);
  if (v.kind === "idle") { title.append(el("p", "state", "Open a store's website to check it.")); return; }
  title.append(verbatim("strong", "domain", d?.domain || v.domain));
  if (v.kind === "loading") { title.append(el("span", "state", "Checking this site…")); return; }
  if (v.kind === "error") {
    title.append(el("span", "badge", VERDICTS.unknown.label));
    box.append(el("p", "why bad", v.error), siteFoot(v.domain, false));
    return;
  }
  title.append(el("span", "badge", VERDICTS[verdict].label));
  box.append(el("p", "why", VERDICTS[verdict].text));
  if (d.signals?.length) box.append(el("h3", null, "What we found"), signalList(d));
  if (d.dismissed) {
    const line = el("p", "muted-line", "Warnings are off for this site. ");
    line.append(button(null, "Warn me again", () => void unsilence(d.domain)));
    box.append(line);
  }
  box.append(siteFoot(d.domain, true));
}
async function checkTab(force) {
  const id = ++seq, url = tab?.url || "";
  let u = null;
  try { u = new URL(url); } catch {}
  if (!u || !/^https?:$/.test(u.protocol)) { view = {kind:"idle"}; renderSite(); return; }
  const shown = view.data?.domain || u.hostname.replace(/^www\./, "");
  view = {kind:"loading", domain:shown};
  renderSite();
  try {
    const data = await msg("checkUrl", {url, force, facts:await scanTab()});
    if (id === seq) view = {kind:"result", data};
  } catch (e) {
    if (id === seq) view = {kind:"error", domain:shown, error:e.message};
  }
  if (id === seq) renderSite();
}

// ---------- Lists and settings ----------
function renderRecent() {
  const list = $("#recent");
  list.replaceChildren(...state.history.slice(0, 30).map(h => {
    const li = el("li", "entry"), verdict = VERDICTS[h.verdict] ? h.verdict : "unknown", time = verbatim("time", null, ago(h.at));
    time.dateTime = new Date(h.at).toISOString();
    li.append(verbatim("span", "name", h.domain), el("span", "chip " + verdict, VERDICTS[verdict].label), time);
    return li;
  }));
  $("#recent-empty").hidden = state.history.length > 0;
}
function renderSilenced() {
  const list = $("#silenced");
  list.replaceChildren(...state.dismissed.map(domain => {
    const li = el("li", "entry"), remove = button("remove", "Remove", () => void unsilence(domain));
    remove.title = "Warn me again on this site";
    remove.setAttribute("aria-label", `Warn me again on ${domain}`);
    li.append(verbatim("span", "name", domain), remove);
    return li;
  }));
  $("#silenced-empty").hidden = state.dismissed.length > 0;
}
async function unsilence(domain) {
  try {
    state.dismissed = (await msg("dismiss", {domain, on:false})).dismissed;
    renderSilenced();
    if (view.data?.domain === domain) { view.data.dismissed = false; renderSite(); }
    note("Warnings are back on for this site.");
  } catch (e) { note(e.message, "bad"); }
}
$("#warn").addEventListener("change", async e => {
  const on = e.target.checked;
  try { state.prefs = await msg("prefs", {value:{showWarnings:on}}); }
  catch (err) { e.target.checked = !on; note(err.message, "bad"); }
});
$("#clear").addEventListener("click", async () => {
  try { await msg("clear"); state.history = []; renderRecent(); note("History cleared."); }
  catch (e) { note(e.message, "bad"); }
});

async function init() {
  await HubI18n.ready;
  [tab] = await chrome.tabs.query({active:true, currentWindow:true}).catch(() => []);
  void checkTab(false);
  try { state = await msg("history"); } catch (e) { note(e.message, "bad"); }
  $("#warn").checked = state.prefs.showWarnings;
  renderRecent();
  renderSilenced();
}
// Dates and relative times follow the interface language.
HubI18n.onChange(() => { renderSite(); renderRecent(); });
void init();
