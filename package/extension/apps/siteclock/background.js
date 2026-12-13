// SiteClock service worker code: adds up active seconds per site and day, enforces daily limits and runs focus sessions.
// Only hostnames and seconds are stored, in chrome.storage.local. Nothing is sent anywhere.
(() => {
  "use strict";
  const APP = "siteclock", local = chrome.storage.local, session = chrome.storage.session;
  const KEY = {days:APP + "/days", limits:APP + "/limits", distracting:APP + "/distracting", focus:APP + "/focus",
    sessions:APP + "/sessions", prefs:APP + "/prefs", daystate:APP + "/daystate", tabs:APP + "/tabs"};
  const TICK = APP + "-tick", FOCUS = APP + "-focus", NOTE = APP + "/focus";
  const MAX_BEAT = 20, FLUSH_EVERY = 10000, SNOOZE_MS = 300000, SNOOZES = 2, WARN_AT = 0.8;
  const KEEP = [7, 14, 35], SESSIONS_MAX = 90, LIST_MAX = 200;
  const ERR = {
    off:"SiteClock is turned off.",
    refused:"Request refused.",
    unknown:"Unknown command.",
    host:"Enter a site name like example.com.",
    minutes:"Choose a limit between 1 and 1440 minutes.",
    focus:"Choose a session between 5 and 180 minutes.",
    noLimit:"This site has no limit today.",
    noSnooze:"No more 5-minute extensions today."
  };

  // ---------- Hosts and days ----------
  const hostKey = h => String(h || "").trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  function validHost(h) {
    if (!h || h.length > 253 || !/^[a-z0-9.-]+$/.test(h)) return false;
    return h.split(".").every(l => l && l.length <= 63 && !l.startsWith("-") && !l.endsWith("-"));
  }
  // What a person types ("https://www.YouTube.com/watch?v=1", "café.com") -> "youtube.com", "xn--caf-dma.com"; "" when invalid.
  function userHost(input) {
    let s = String(input ?? "").trim().toLowerCase();
    if (!s || s.length > 2000) return "";
    if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = "http://" + s;
    let h = "";
    try { h = hostKey(new URL(s).hostname); } catch { return ""; }
    return validHost(h) && (h.includes(".") || h === "localhost") ? h : "";
  }
  // A rule on "youtube.com" covers "youtube.com", "m.youtube.com" and any other subdomain.
  const covers = (rule, host) => host === rule || host.endsWith("." + rule);
  const coveredBy = (host, rules) => rules.some(r => covers(r, host));
  // The most specific rule for a host ("music.youtube.com" beats "youtube.com").
  const ruleFor = (host, rules) => rules.filter(r => covers(r, host)).sort((a, b) => b.length - a.length)[0] || "";
  const usedFor = (rule, day) => Object.entries(day || {}).reduce((sum, [h, s]) => covers(rule, h) ? sum + s : sum, 0);

  // Local calendar date, "YYYY-MM-DD".
  function dayKey(t = Date.now()) {
    const d = new Date(t);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  // The last n dates, oldest first, ending today. Noon avoids daylight saving edges.
  function lastDays(n, now = Date.now()) {
    const d = new Date(now), out = [];
    d.setHours(12, 0, 0, 0);
    for (let i = 0; i < n; i++) { out.unshift(dayKey(d)); d.setDate(d.getDate() - 1); }
    return out;
  }
  function prune(days, keep, now = Date.now()) {
    const cutoff = lastDays(keep, now)[0];
    for (const d of Object.keys(days)) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < cutoff) delete days[d];
    return days;
  }

  // ---------- Stored values ----------
  const cleanPrefs = (v = {}) => ({tracking:v.tracking !== false, keepDays:KEEP.includes(v.keepDays) ? v.keepDays : 35,
    ignore:cleanList(v.ignore)});
  function cleanList(v) {
    const out = [];
    for (const x of Array.isArray(v) ? v : []) { const h = userHost(x); if (h && !out.includes(h)) out.push(h); }
    return out.slice(0, LIST_MAX);
  }
  function cleanLimits(v) {
    const out = {};
    for (const [h, m] of Object.entries(v && typeof v === "object" ? v : {})) {
      const host = userHost(h), min = Math.round(Number(m));
      if (host && min >= 1 && min <= 1440) out[host] = min;
    }
    return out;
  }
  function cleanDays(v) {
    const out = {};
    for (const [d, hosts] of Object.entries(v && typeof v === "object" ? v : {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !hosts || typeof hosts !== "object") continue;
      const day = out[d] = {};
      for (const [h, s] of Object.entries(hosts)) if (Number.isFinite(s) && s > 0) day[h] = Math.round(s);
    }
    return out;
  }
  const cleanFocus = v => v && Number.isFinite(v.until) && Number.isFinite(v.startedAt) && Number.isFinite(v.minutes)
    ? {until:v.until, minutes:v.minutes, startedAt:v.startedAt} : null;

  // Everything lives in memory once loaded: only this worker writes these keys.
  let cache = null;
  function load() {
    cache ||= local.get(Object.values(KEY).filter(k => k !== KEY.tabs)).then(v => ({
      days:cleanDays(v[KEY.days]), limits:cleanLimits(v[KEY.limits]), distracting:cleanList(v[KEY.distracting]),
      focus:cleanFocus(v[KEY.focus]), sessions:Array.isArray(v[KEY.sessions]) ? v[KEY.sessions].slice(-SESSIONS_MAX) : [],
      prefs:cleanPrefs(v[KEY.prefs]), daystate:v[KEY.daystate] && typeof v[KEY.daystate] === "object" ? v[KEY.daystate] : null
    }));
    cache.catch(() => { cache = null; });
    return cache;
  }
  // One write at a time; each write stores the values as they are when it runs.
  let chain = Promise.resolve();
  function save(...names) {
    const job = chain.then(async () => {
      const c = await load();
      await local.set(Object.fromEntries(names.map(n => [KEY[n], c[n]])));
    });
    chain = job.catch(e => console.error("SiteClock: save", e));
    return job;
  }

  // ---------- Seconds buffer (written at most every 10 s, and on every alarm) ----------
  let pending = {}, flushTimer = 0, prunedOn = "";
  const hasPending = () => Object.keys(pending).length > 0;
  function addSeconds(host, seconds, now) {
    const day = pending[dayKey(now)] ||= {};
    day[host] = (day[host] || 0) + seconds;
    if (!flushTimer) flushTimer = setTimeout(() => void flush().catch(e => console.error("SiteClock: flush", e)), FLUSH_EVERY);
  }
  async function flush() {
    clearTimeout(flushTimer); flushTimer = 0;
    const c = await load(), today = dayKey();
    if (!hasPending() && prunedOn === today) return;
    const batch = pending;
    pending = {};
    for (const [d, hosts] of Object.entries(batch)) {
      const day = c.days[d] ||= {};
      for (const [h, s] of Object.entries(hosts)) day[h] = (day[h] || 0) + s;
    }
    prune(c.days, c.prefs.keepDays);
    prunedOn = today;
    await save("days");
  }
  function mergedDay(c, d) {
    const out = {...(c.days[d] || {})};
    for (const [h, s] of Object.entries(pending[d] || {})) out[h] = (out[h] || 0) + s;
    return out;
  }
  function forgetHost(c, rule) {
    for (const store of [c.days, pending]) for (const day of Object.values(store)) for (const h of Object.keys(day)) if (covers(rule, h)) delete day[h];
  }

  // ---------- Limits, snoozes and focus for one host ----------
  function dayState(c, today) {
    if (c.daystate?.date !== today) c.daystate = {date:today, snoozes:{}, until:{}, ignored:[], toasted:[]};
    return c.daystate;
  }
  const activeFocus = (c, now) => c.focus && c.focus.until > now ? c.focus : null;
  function stateFor(c, host, now = Date.now()) {
    const today = dayKey(now), ds = dayState(c, today), day = mergedDay(c, today);
    const ignored = coveredBy(host, c.prefs.ignore), tracking = c.prefs.tracking && !ignored;
    const rule = ruleFor(host, Object.keys(c.limits)), limit = rule ? c.limits[rule] : null;
    const used = rule ? usedFor(rule, day) : day[host] || 0;
    const enforced = tracking && !!rule && !ds.ignored.includes(rule);
    const snoozedUntil = rule && ds.until[rule] > now ? ds.until[rule] : 0;
    const over = enforced && used >= limit * 60;
    const focus = activeFocus(c, now);
    return {host, tracking, ignored, used, limit, limitHost:rule, blocked:over && !snoozedUntil, snoozedUntil,
      snoozesLeft:rule ? Math.max(0, SNOOZES - (ds.snoozes[rule] || 0)) : 0, ignoredToday:!!rule && ds.ignored.includes(rule),
      warn:enforced && !over && used >= limit * 60 * WARN_AT && !ds.toasted.includes(rule),
      focusBlocked:!!focus && coveredBy(host, c.distracting), focus:focus && {until:focus.until, minutes:focus.minutes}};
  }
  // What a page gets. The 80% toast is offered once per limit and day.
  async function pageState(c, host) {
    const st = stateFor(c, host);
    if (st.warn) { dayState(c, dayKey()).toasted.push(st.limitHost); await save("daystate"); }
    return st;
  }
  async function beat(c, host, seconds) {
    const now = Date.now(), s = Math.min(MAX_BEAT, Math.max(0, Math.round(Number(seconds) || 0)));
    if (s > 0 && c.prefs.tracking && !coveredBy(host, c.prefs.ignore)) addSeconds(host, s, now);
    return pageState(c, host);
  }
  async function snooze(c, host) {
    const now = Date.now(), st = stateFor(c, host, now), ds = dayState(c, dayKey(now));
    if (!st.limitHost || !st.blocked) throw Error(ERR.noLimit);
    if (st.snoozesLeft < 1) throw Error(ERR.noSnooze);
    ds.snoozes[st.limitHost] = (ds.snoozes[st.limitHost] || 0) + 1;
    ds.until[st.limitHost] = now + SNOOZE_MS;
    await save("daystate");
    void broadcast({op:APP + ".refresh"});
    return stateFor(c, host, now);
  }
  async function ignoreToday(c, host) {
    const st = stateFor(c, host), ds = dayState(c, dayKey());
    if (!st.limitHost) throw Error(ERR.noLimit);
    if (!ds.ignored.includes(st.limitHost)) ds.ignored.push(st.limitHost);
    await save("daystate");
    void broadcast({op:APP + ".refresh"});
    return stateFor(c, host);
  }

  // ---------- Focus sessions ----------
  async function startFocus(c, minutes) {
    const min = Math.round(Number(minutes)), now = Date.now();
    if (!(min >= 5 && min <= 180)) throw Error(ERR.focus);
    c.focus = {until:now + min * 60000, minutes:min, startedAt:now};
    await save("focus");
    await chrome.alarms.create(FOCUS, {when:c.focus.until});
    void chrome.notifications.clear(NOTE);
    void broadcast({op:APP + ".refresh"});
  }
  async function endFocus(c, completed, notify = false) {
    const f = c.focus;
    if (!f) return;
    const now = Date.now();
    c.focus = null;
    const minutes = completed ? f.minutes : Math.max(0, Math.round((now - f.startedAt) / 60000));
    c.sessions = [...c.sessions, {date:dayKey(f.startedAt), minutes, completed}].slice(-SESSIONS_MAX);
    await save("focus", "sessions");
    await chrome.alarms.clear(FOCUS);
    void broadcast({op:APP + ".refresh"});
    if (!notify) return;
    await HubI18n.ready;
    chrome.notifications.create(NOTE, {type:"basic", iconUrl:Hub.url("apps/siteclock/icon-128.png"), priority:0,
      title:HubI18n.t("Focus session done: {minutes} min", {minutes:f.minutes}),
      message:HubI18n.t("Your distracting sites are open again.")}, () => void chrome.runtime.lastError);
  }
  // Ends a session whose time is up. A session that ended long ago (browser closed) ends without a notification.
  async function checkFocus(c) {
    const now = Date.now();
    if (c.focus && c.focus.until <= now + 1000) await endFocus(c, true, now - c.focus.until < 120000);
  }

  async function ensureAlarms() {
    const c = await load();
    if (!await chrome.alarms.get(TICK)) await chrome.alarms.create(TICK, {periodInMinutes:1});
    await checkFocus(c);
    if (c.focus) {
      const a = await chrome.alarms.get(FOCUS);
      if (!a || Math.abs(a.scheduledTime - c.focus.until) > 1000) await chrome.alarms.create(FOCUS, {when:c.focus.until});
    }
  }

  // ---------- Tabs with this page script (kept in memory and in storage.session) ----------
  let tabs = null;
  async function knownTabs() {
    if (!tabs) tabs = new Set(((await session.get(KEY.tabs).catch(() => ({})))[KEY.tabs]) || []);
    return tabs;
  }
  async function rememberTab(id) {
    const t = await knownTabs();
    if (t.has(id)) return;
    t.add(id);
    await session.set({[KEY.tabs]:[...t]}).catch(() => {});
  }
  async function forgetTab(id) {
    const t = await knownTabs();
    if (t.delete(id)) await session.set({[KEY.tabs]:[...t]}).catch(() => {});
  }
  async function broadcast(message) {
    for (const id of await knownTabs()) chrome.tabs.sendMessage(id, message).catch(() => void forgetTab(id));
  }

  // ---------- Popup ----------
  function summary(c, m) {
    const now = Date.now(), today = dayKey(now), keys = lastDays(7, now), days = {};
    for (const d of keys) days[d] = mergedDay(c, d);
    const usage = {};
    for (const rule of Object.keys(c.limits)) usage[rule] = usedFor(rule, days[today]);
    const host = hostKey(typeof m?.tab === "string" ? m.tab : ""); // the popup's active tab
    const current = validHost(host) ? {...stateFor(c, host, now), seconds:days[today][host] || 0} : null;
    return {now, today, days, usage, current, limits:c.limits, distracting:c.distracting, focus:activeFocus(c, now),
      prefs:c.prefs, sessions:c.sessions.filter(s => keys.includes(s.date))};
  }
  async function setPrefs(c, value) {
    if (!value || typeof value !== "object") return;
    const change = {...value};
    if (!KEEP.includes(change.keepDays)) delete change.keepDays; // an invalid value keeps the current one
    const before = c.prefs, next = cleanPrefs({...before, ...change});
    // A site added to the ignore list also loses the time recorded so far.
    for (const rule of next.ignore) if (!before.ignore.includes(rule)) forgetHost(c, rule);
    c.prefs = next;
    prune(c.days, next.keepDays);
    await save("prefs", "days");
    void broadcast({op:APP + ".refresh"});
  }

  // ---------- Messages ----------
  const fromPopup = s => s.id === chrome.runtime.id && String(s.url || "").startsWith(chrome.runtime.getURL("apps/" + APP + "/"));
  const fromPage = s => s.id === chrome.runtime.id && !!s.tab && s.frameId === 0 && /^https?:/i.test(String(s.url || ""));
  const hostOf = url => { try { return hostKey(new URL(url).hostname); } catch { return ""; } };

  async function fromPageScript(c, m, s) {
    const host = hostOf(s.url);
    if (!validHost(host) || m.host !== host) throw Error(ERR.refused);
    void rememberTab(s.tab.id);
    switch (m.op) {
      case APP + ".beat": return beat(c, host, m.seconds);
      case APP + ".state": return pageState(c, host);
      case APP + ".snooze": return snooze(c, host);
      case APP + ".ignoreToday": return ignoreToday(c, host);
      case APP + ".closeTab": await chrome.tabs.remove(s.tab.id); return {};
      case APP + ".focus.stop":
        // "End the session" on a held-back site.
        if (!stateFor(c, host).focusBlocked) throw Error(ERR.refused);
        await endFocus(c, false);
        return stateFor(c, host);
      default: throw Error(ERR.unknown);
    }
  }
  async function fromPopupPage(c, m) {
    switch (m.op) {
      case APP + ".summary": break;
      case APP + ".limits.set": {
        const host = userHost(m.host), min = Math.round(Number(m.minutes));
        if (!host) throw Error(ERR.host);
        if (!(min >= 1 && min <= 1440)) throw Error(ERR.minutes);
        if (!(host in c.limits) && Object.keys(c.limits).length >= LIST_MAX) throw Error(ERR.refused);
        c.limits = {...c.limits, [host]:min};
        await save("limits");
        void broadcast({op:APP + ".refresh"});
        break;
      }
      case APP + ".limits.remove": {
        const host = userHost(m.host);
        if (host in c.limits) { const next = {...c.limits}; delete next[host]; c.limits = next; await save("limits"); void broadcast({op:APP + ".refresh"}); }
        break;
      }
      case APP + ".distracting.set":
        c.distracting = cleanList(m.list);
        await save("distracting");
        if (c.focus) void broadcast({op:APP + ".refresh"});
        break;
      case APP + ".focus.start": await startFocus(c, m.minutes); break;
      case APP + ".focus.stop": await endFocus(c, false); void chrome.notifications.clear(NOTE); break;
      case APP + ".prefs": await setPrefs(c, m.value); break;
      case APP + ".clear":
        pending = {};
        c.days = {}; c.sessions = []; c.daystate = null;
        await save("days", "sessions", "daystate");
        void broadcast({op:APP + ".refresh"});
        break;
      default: throw Error(ERR.unknown);
    }
    return summary(c, m);
  }
  async function handle(m, s) {
    await Hub.ready;
    if (!Hub.isEnabled(APP)) throw Error(ERR.off);
    const c = await load();
    if (fromPage(s)) return fromPageScript(c, m, s);
    if (fromPopup(s)) return fromPopupPage(c, m);
    throw Error(ERR.refused);
  }
  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;
    handle(m, s).then(data => respond({ok:true, data}), e => respond({ok:false, error:e?.message || "Something went wrong."}));
    return true;
  });

  // ---------- Alarms, notification, tabs ----------
  chrome.alarms.onAlarm.addListener(a => {
    if (a.name !== TICK && a.name !== FOCUS) return;
    void Hub.ready.then(async () => {
      if (!Hub.isEnabled(APP)) return;
      await flush();
      await checkFocus(await load());
    }).catch(e => console.error("SiteClock: alarm", e));
  });
  chrome.notifications.onClicked.addListener(id => {
    if (id !== NOTE) return;
    void Hub.ready.then(() => {
      void chrome.notifications.clear(NOTE);
      if (Hub.isEnabled(APP)) return chrome.tabs.create({url:Hub.url("apps/siteclock/popup.html")});
    }).catch(() => {});
  });
  chrome.tabs.onRemoved.addListener(id => { if (tabs?.has(id)) void forgetTab(id); });

  Hub.register(APP, {
    enable: () => ensureAlarms(),
    disable: async () => {
      if (hasPending()) await flush().catch(() => {});
      await Promise.all([chrome.alarms.clear(TICK), chrome.alarms.clear(FOCUS), chrome.notifications.clear(NOTE)]);
      await broadcast({op:"hub.disable", app:APP});
      tabs = new Set();
      cache = null; // turning the app on again reads everything back from storage
      await session.remove(KEY.tabs).catch(() => {});
    },
    busy: () => flushTimer !== 0
  });
  void Hub.ready.then(() => { if (Hub.isEnabled(APP)) return ensureAlarms(); }).catch(e => console.error("SiteClock: alarms", e));
})();
