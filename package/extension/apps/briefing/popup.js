"use strict";
// Briefing popup: news feed by topic, the topic list and settings.
HubI18n.watch(document);
const $ = s => document.querySelector(s);
const STARTERS = ["Technology", "Artificial intelligence", "Economy", "Politics", "Sports", "Science", "Health", "Entertainment"];
const PAGE = 50, HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
const ICONS = {
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4", gear: "M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4",
  x: "M6 6l12 12M18 6 6 18", plus: "M12 5v14M5 12h14"
};
function icon(name, size = 16) {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor",
    "stroke-width":2, "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
  p.setAttribute("d", ICONS[name]); s.append(p); return s;
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
// Headlines, outlet names and topics typed by the user are never translated.
function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
function button(cls, text, onClick, key) {
  const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", onClick);
  if (key) b.dataset.key = key;
  return b;
}

let inPopup = false;
try { inPopup = chrome.extension.getViews({type:"popup"}).includes(window); } catch {}
if (new URLSearchParams(location.search).get("tab") === "1" || !inPopup) document.body.classList.add("wide");
for (const b of document.querySelectorAll("[data-icon]")) b.prepend(icon(b.dataset.icon, 18));

let snap = null, view = "feed", filter = "all", shown = PAGE, refreshing = false, reloadTimer = 0, noteTimer = 0;

async function send(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op, ...extra});
  if (!r?.ok) throw Error(r?.error || "Briefing did not respond.");
  return r.data;
}
function note(text, bad = false) {
  const n = $("#note");
  n.textContent = text; n.className = bad ? "bad" : "";
  clearTimeout(noteTimer);
  if (text) noteTimer = setTimeout(() => { n.textContent = ""; }, 6000);
}
async function act(op, extra) {
  try { snap = await send(op, extra); render(); return true; }
  catch (e) { note(e.message, true); return false; }
}
async function load(check = true) {
  try { snap = await send("briefing.state", {check}); render(); }
  catch (e) {
    $("#subtitle").textContent = "";
    const box = el("div", "empty");
    box.append(el("strong", null, "Briefing is not available"), el("span", null, e.message));
    $("#feed").replaceChildren(box);
  }
}
// Fetches the state again after a short wait; a sooner reload already scheduled wins.
let reloadAt = 0;
function reload(delay = 150) {
  const at = Date.now() + delay;
  if (reloadTimer && reloadAt <= at) return;
  clearTimeout(reloadTimer);
  reloadAt = at;
  reloadTimer = setTimeout(() => { reloadTimer = 0; void load(false); }, delay);
}

function ago(ms) {
  const rtf = new Intl.RelativeTimeFormat(HubI18n.locale(), {numeric:"auto"});
  const s = Math.min(0, Math.round((ms - Date.now()) / 1000)), a = -s;
  if (a < 45) return rtf.format(0, "second");
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (a < 7 * 86400) return rtf.format(Math.round(s / 86400), "day");
  return rtf.format(Math.round(s / 604800), "week");
}
// Stories of one topic or of all ("all"), newest first, each link once.
function storiesFor(id) {
  const seen = new Set(), list = [];
  for (const t of snap.topics) {
    if (id !== "all" && t.id !== id) continue;
    for (const item of snap.items[t.id] || []) if (!seen.has(item.link)) { seen.add(item.link); list.push({...item, topic:t}); }
  }
  return list.sort((a, b) => b.published - a.published);
}
const unreadIn = (list, read) => list.filter(i => !read.has(i.link)).length;

// ---------- Render ----------
function render() {
  if (!snap) return;
  const focusKey = document.activeElement?.dataset?.key;
  const read = new Set(snap.read), unread = unreadIn(storiesFor("all"), read), sub = $("#subtitle");
  sub.textContent = !snap.topics.length ? "Choose your topics" : unread === 1 ? "1 new" : unread ? `${unread} new` : "Up to date";
  sub.classList.toggle("new", unread > 0);
  $("#refresh").classList.toggle("spin", refreshing || snap.pending.length > 0);
  $("#refresh").disabled = !snap.topics.length;
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.view === view));
  $("#open-settings").setAttribute("aria-pressed", String(view === "settings"));
  for (const name of ["feed", "topics", "settings"]) $("#" + name + "-view").hidden = view !== name;
  if (view === "feed") renderFeed(read);
  else if (view === "topics") renderTopics();
  else renderSettings();
  if (focusKey) document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  if (snap.pending.length) reload(2500); // keeps the spinner honest even if no storage change arrives
}

function starterChips() {
  const have = new Set(snap.topics.map(t => t.query.toLowerCase())), full = snap.topics.length >= snap.maxTopics, list = [];
  for (const label of STARTERS) {
    if (have.has(HubI18n.t(label).toLowerCase())) continue;
    // The label is an English key shown translated; the topic saved is the text in the current language.
    const b = button("chip add", null, () => act("briefing.addTopic", {query:HubI18n.t(label)}), "starter-" + label);
    b.append(icon("plus", 13), el("span", "name", label));
    b.disabled = full;
    list.push(b);
  }
  return list;
}

function chip(id, label, count, fromUser) {
  const b = button("chip", null, () => { filter = id; shown = PAGE; render(); }, "chip-" + id);
  b.setAttribute("aria-pressed", String(filter === id));
  b.append(fromUser ? verbatim("span", "name", label) : el("span", "name", label));
  if (count) b.append(verbatim("span", "n", String(count)));
  return b;
}

function notice(topic, message, kind, action) {
  const n = el("div", "notice" + (kind ? " " + kind : ""));
  if (kind === "loading") n.append(el("span", "loader"));
  const text = el("div", "text");
  text.append(verbatim("b", null, topic.query), el("span", null, message));
  if (action) text.append(action);
  n.append(text);
  return n;
}
// Loading, errors and empty topics in the current filter.
function notices(scope) {
  const box = el("div", "notices");
  for (const t of scope) {
    const count = (snap.items[t.id] || []).length, error = snap.state.errors[t.id], found = snap.state.found[t.id];
    const pending = snap.pending.includes(t.id);
    if (pending && !count) box.append(notice(t, "Fetching news…", "loading"));
    else if (error && !pending) {
      box.append(notice(t, error, "bad", button("link", "Try again", () => {
        snap.pending.push(t.id); render();
        void act("briefing.refresh", {topicId:t.id});
      }, "retry-" + t.id)));
    } else if (!count && !pending) {
      if (t.majorOnly && found > 0) {
        box.append(notice(t, "No stories from major outlets yet. Turn off the filter to see all sources.", "",
          button("link", "Show all sources", () => act("briefing.updateTopic", {id:t.id, majorOnly:false}), "all-sources-" + t.id)));
      } else box.append(notice(t, found === 0 ? "No stories in the last 7 days." : "Waiting for the first update."));
    }
  }
  return box;
}

function story(item, showTopic, unread) {
  const li = el("li"), a = el("a", "story" + (unread ? " unread" : ""));
  a.href = item.link; a.target = "_blank"; a.rel = "noopener noreferrer"; a.dataset.key = "story-" + item.id;
  const text = el("span", "text"), meta = el("small");
  if (unread) text.append(el("span", "sr", "Unread"));
  text.append(verbatim("strong", null, item.title));
  if (showTopic) meta.append(verbatim("span", "tag", item.topic.query));
  if (item.source) meta.append(verbatim("span", "src", item.source));
  if (item.published) {
    const time = verbatim("time", null, ago(item.published)), date = new Date(item.published);
    time.dateTime = date.toISOString();
    time.title = date.toLocaleString(HubI18n.locale(), {dateStyle:"medium", timeStyle:"short"});
    meta.append(time);
  }
  text.append(meta);
  a.append(el("span", "dot"), text);
  // Ctrl/Shift click and middle click open in the background and keep the popup open.
  a.addEventListener("click", e => { e.preventDefault(); void open(item, !(e.ctrlKey || e.metaKey || e.shiftKey)); });
  a.addEventListener("auxclick", e => { if (e.button === 1) { e.preventDefault(); void open(item, false); } });
  li.append(a);
  return li;
}
async function open(item, active) {
  if (!/^https?:\/\//i.test(item.link)) return;
  try { snap = await send("briefing.markRead", {links:[item.link]}); render(); } catch {}
  void chrome.tabs.create({url:item.link, active});
}

function renderFeed(read) {
  const box = $("#feed");
  box.replaceChildren();
  if (!snap.topics.length) {
    const empty = el("div", "empty"), chips = el("div", "chips wrap");
    chips.append(...starterChips());
    empty.append(el("strong", null, "Choose topics to follow"),
      el("span", null, "Briefing gathers the latest news about them from the main outlets and sends one summary a day."),
      chips, button("link", "Add your own topic", () => { view = "topics"; render(); $("#query").focus(); }, "own-topic"));
    box.append(empty);
    return;
  }
  if (filter !== "all" && !snap.topics.some(t => t.id === filter)) filter = "all";
  const chips = el("div", "chips");
  chips.setAttribute("role", "toolbar"); chips.setAttribute("aria-label", "Filter by topic");
  chips.append(chip("all", "All", unreadIn(storiesFor("all"), read), false),
    ...snap.topics.map(t => chip(t.id, t.query, unreadIn(storiesFor(t.id), read), true)));
  box.append(chips);
  const scope = filter === "all" ? snap.topics : snap.topics.filter(t => t.id === filter);
  const info = notices(scope), list = storiesFor(filter), unread = unreadIn(list, read);
  if (info.childElementCount) box.append(info);
  if (list.length) {
    const head = el("div", "head");
    head.append(el("h2", null, "Latest news"));
    if (unread) {
      head.append(button("link", "Mark all as read", () => act("briefing.markAllRead", filter === "all" ? {} : {topicId:filter}), "mark-all"));
    }
    const ul = el("ul", "stories");
    for (const item of list.slice(0, shown)) ul.append(story(item, filter === "all", !read.has(item.link)));
    box.append(head, ul);
    if (list.length > shown) box.append(button("link more", "Show more", () => { shown += PAGE; render(); }, "show-more"));
  }
  if (snap.state.fetchedAt) box.append(el("p", "updated", `Updated ${ago(snap.state.fetchedAt)}`));
}

function renderTopics() {
  const ul = $("#topic-list"), full = snap.topics.length >= snap.maxTopics;
  ul.replaceChildren();
  $("#topic-count").textContent = `${snap.topics.length} of ${snap.maxTopics} topics`;
  $("#query").disabled = $("#add").disabled = full;
  if (!snap.topics.length) ul.append(el("li", "none", "No topics yet. Add one above or pick a suggestion."));
  for (const t of snap.topics) {
    const li = el("li", "topic"), row = el("div", "row"), text = el("div", "text");
    const count = (snap.items[t.id] || []).length, error = snap.state.errors[t.id], pending = snap.pending.includes(t.id);
    text.append(verbatim("b", null, t.query),
      el("small", error && !pending ? "bad" : null, pending ? "Fetching news…" : error || (count === 1 ? "1 story" : `${count} stories`)));
    const remove = button("icon", null, () => act("briefing.removeTopic", {id:t.id}), "remove-" + t.id);
    remove.title = "Remove topic"; remove.setAttribute("aria-label", "Remove topic");
    remove.append(icon("x", 16));
    row.append(text, remove);
    const sw = el("label", "switch-row"), input = el("input");
    input.type = "checkbox"; input.setAttribute("role", "switch"); input.checked = t.majorOnly !== false; input.dataset.key = "major-" + t.id;
    input.addEventListener("change", () => act("briefing.updateTopic", {id:t.id, majorOnly:input.checked}));
    sw.append(el("span", null, "Major outlets only"), input);
    li.append(row, sw);
    ul.append(li);
  }
  const starters = starterChips();
  $("#starters").replaceChildren(...starters);
  $("#suggest-block").hidden = !starters.length;
}

function renderSettings() {
  const hour = $("#hour"), locale = HubI18n.locale(), hours = [...new Set([...HOURS, snap.prefs.digestHour])].sort((a, b) => a - b);
  if (hour.dataset.locale !== locale || hour.options.length !== hours.length) {
    const format = new Intl.DateTimeFormat(locale, {hour:"numeric", minute:"2-digit"});
    hour.replaceChildren(...hours.map(h => { const o = verbatim("option", null, format.format(new Date(2000, 0, 1, h))); o.value = String(h); return o; }));
    hour.dataset.locale = locale;
  }
  hour.value = String(snap.prefs.digestHour);
  hour.disabled = !snap.prefs.digest;
  $("#every").value = String(snap.prefs.refreshEvery);
  $("#digest").checked = snap.prefs.digest;
}

// ---------- Events ----------
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => { view = b.dataset.view; render(); });
$("#open-settings").addEventListener("click", () => { view = view === "settings" ? "feed" : "settings"; render(); });
$("#refresh").addEventListener("click", async () => {
  if (refreshing || !snap) return;
  refreshing = true; render();
  try { snap = await send("briefing.refresh"); } catch (e) { note(e.message, true); }
  refreshing = false; render();
});
$("#add-form").addEventListener("submit", async e => {
  e.preventDefault();
  const query = $("#query").value.replace(/\s+/g, " ").trim();
  if (query.length < 2) { note("A topic needs 2 to 80 characters.", true); return; }
  if (await act("briefing.addTopic", {query})) { $("#query").value = ""; $("#query").focus(); }
});
$("#every").addEventListener("change", () => act("briefing.prefs", {value:{refreshEvery:Number($("#every").value)}}));
$("#digest").addEventListener("change", () => act("briefing.prefs", {value:{digest:$("#digest").checked}}));
$("#hour").addEventListener("change", () => act("briefing.prefs", {value:{digestHour:Number($("#hour").value)}}));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some(k => k.startsWith("briefing/"))) reload();
});
HubI18n.onChange(() => render());
setInterval(() => { if (view === "feed") render(); }, 60000); // relative times
void load();
