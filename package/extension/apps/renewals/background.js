// Renewals service worker code: keeps the subscription list, moves charge dates forward and reminds before
// each charge and before a free trial ends. Everything stays in chrome.storage.local; there are no network calls.
(() => {
  "use strict";
  const APP = "renewals", local = chrome.storage.local, ALARM = APP + "-check";
  const KEY = {items:APP + "/items", prefs:APP + "/prefs", sent:APP + "/sent"};
  const MONTHS = {monthly:1, quarterly:3, semiannual:6, yearly:12}, CYCLES = ["weekly", ...Object.keys(MONTHS)];
  const CURRENCIES = ["BRL", "USD", "EUR"], KINDS = ["paid", "trial"], REMIND = [0, 1, 2, 3, 5, 7];
  const CATEGORIES = ["video", "music", "cloud", "software", "news", "games", "fitness", "food", "other"];
  const PER = {weekly:"/ week", monthly:"/ month", quarterly:"/ 3 months", semiannual:"/ 6 months", yearly:"/ year"};
  const MAX_ITEMS = 500, MAX_PRICES = 50, MAX_PRICE = 1e6, SENT_DAYS = 7;
  const BAD = "This subscription is not valid.";

  // ---------- Dates (local calendar days as "YYYY-MM-DD") ----------
  const pad = n => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const split = s => s.split("-").map(Number);
  function isDate(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = split(s);
    return y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
  }
  const todayOf = now => iso(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const dayNumber = s => { const [y, m, d] = split(s); return Date.UTC(y, m - 1, d) / 864e5; };
  const daysBetween = (a, b) => dayNumber(b) - dayNumber(a);
  // One cycle later. Month cycles keep the anchor day when the month has it: Jan 31, Feb 28 (29), Mar 31, Apr 30.
  function addCycle(date, cycle, anchor) {
    const [y, m, d] = split(date);
    if (cycle === "weekly") { const t = new Date(Date.UTC(y, m - 1, d + 7)); return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
    const index = m - 1 + MONTHS[cycle], ny = y + Math.floor(index / 12), nm = index % 12 + 1;
    return iso(ny, nm, Math.min(anchor || d, daysIn(ny, nm)));
  }
  function rollForward(date, cycle, anchor, until) {
    let next = date;
    for (let i = 0; next < until && i < 10000; i++) next = addCycle(next, cycle, anchor);
    return next;
  }

  // ---------- Validation ----------
  const fail = message => { throw Error(message); };
  function textField(v, max, tooLong) {
    if (v == null) return "";
    if (typeof v !== "string") fail(BAD);
    const s = v.replace(/\s+/g, " ").trim();
    if (s.length > max) fail(tooLong);
    return s;
  }
  function cleanUrl(v) {
    const s = textField(v, 500, "The account page address is too long.");
    if (!s) return "";
    let u = null;
    try { u = new URL(s); } catch {}
    if (!u || !/^https?:$/.test(u.protocol) || !u.hostname) fail("The account page must be a web address that starts with http:// or https://.");
    return u.href;
  }
  const money2 = v => Math.round(v * 100) / 100;
  const validPrice = v => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= MAX_PRICE;
  const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const ID = /^[A-Za-z0-9_-]{4,40}$/;

  // Checks every field the form sends. old: the stored item when editing. day: today.
  function cleanItem(v, old, day) {
    if (!v || typeof v !== "object" || Array.isArray(v)) fail(BAD);
    const name = textField(v.name, 80, "The name can have 80 characters at most.");
    if (!name) fail("Enter a name.");
    const kind = v.kind ?? "paid";
    if (!KINDS.includes(kind)) fail("Choose paid or free trial.");
    if (typeof v.price !== "number" || !Number.isFinite(v.price) || v.price <= 0) fail("Enter a price greater than zero.");
    if (v.price > MAX_PRICE) fail("The price is too high.");
    const currency = v.currency ?? "BRL";
    if (!CURRENCIES.includes(currency)) fail("Choose a currency.");
    const cycle = v.cycle ?? "monthly";
    if (!CYCLES.includes(cycle)) fail("Choose how often it is charged.");
    let next, trialEnds = null;
    if (kind === "trial") {
      if (!isDate(v.trialEnds)) fail("Enter a valid date for the end of the free trial.");
      next = trialEnds = v.trialEnds;
    } else {
      if (!isDate(v.next)) fail("Enter a valid date for the next charge.");
      next = v.next;
    }
    const category = v.category ?? "other";
    if (!CATEGORIES.includes(category)) fail("Choose a category.");
    const remindDays = v.remindDays ?? 3;
    if (!REMIND.includes(remindDays)) fail("Choose when to be reminded.");
    const price = money2(v.price);
    // Price history: a new entry when the price changes (same day: the entry is corrected); a currency change starts over.
    let prices = old && old.currency === currency && Array.isArray(old.prices) ? old.prices.slice() : [];
    if (!prices.length || prices.at(-1).price !== price) {
      if (prices.at(-1)?.date === day) prices[prices.length - 1] = {date:day, price};
      else prices.push({date:day, price});
      if (prices.length > 1 && prices.at(-2).price === price) prices.pop();
    }
    return {
      id:old?.id || newId(), name, price, currency, cycle, next, kind, trialEnds, category,
      payment:textField(v.payment, 60, "The payment method can have 60 characters at most."),
      url:cleanUrl(v.url),
      note:textField(v.note, 300, "The note can have 300 characters at most."),
      remindDays, status:old?.status || "active", cancelledAt:old?.cancelledAt || null,
      prices:prices.slice(-MAX_PRICES), created:old?.created || Date.now(),
      // Day of the month the charges follow; kept while the date is only rolled forward.
      anchorDay:old && old.next === next && old.anchorDay ? old.anchorDay : split(next)[2]
    };
  }
  // An item from a backup file: the form fields plus the fields the app keeps by itself.
  function cleanImported(v, day) {
    const item = cleanItem(v, null, day);
    if (typeof v.id === "string" && ID.test(v.id)) item.id = v.id;
    if (v.status === "cancelled") { item.status = "cancelled"; item.cancelledAt = isDate(v.cancelledAt) ? v.cancelledAt : day; }
    const history = (Array.isArray(v.prices) ? v.prices : []).filter(p => p && isDate(p.date) && validPrice(p.price))
      .map(p => ({date:p.date, price:money2(p.price)})).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).slice(-MAX_PRICES);
    if (history.length && history.at(-1).price === item.price) item.prices = history;
    else if (history.length) item.prices = [...history, {date:day, price:item.price}].slice(-MAX_PRICES);
    if (Number.isFinite(v.created) && v.created > 0) item.created = v.created;
    if (Number.isInteger(v.anchorDay) && v.anchorDay >= 1 && v.anchorDay <= 31) item.anchorDay = v.anchorDay;
    return item;
  }
  const DEFAULT_PREFS = {notify:true, remindHour:9, defaultCurrency:"BRL"};
  const cleanPrefs = v => ({
    notify:v?.notify !== false,
    remindHour:Number.isInteger(v?.remindHour) && v.remindHour >= 0 && v.remindHour <= 23 ? v.remindHour : DEFAULT_PREFS.remindHour,
    defaultCurrency:CURRENCIES.includes(v?.defaultCurrency) ? v.defaultCurrency : DEFAULT_PREFS.defaultCurrency
  });
  function checkPrefs(v) {
    if (!v || typeof v !== "object") fail("Invalid settings.");
    if ("notify" in v && typeof v.notify !== "boolean") fail("Invalid settings.");
    if ("remindHour" in v && !(Number.isInteger(v.remindHour) && v.remindHour >= 0 && v.remindHour <= 23)) fail("Choose an hour between 0 and 23.");
    if ("defaultCurrency" in v && !CURRENCIES.includes(v.defaultCurrency)) fail("Choose a currency.");
  }

  // ---------- Storage (one write at a time) ----------
  let chain = Promise.resolve();
  function serial(fn) { const job = chain.then(fn); chain = job.catch(() => {}); return job; }
  async function load() {
    const v = await local.get([KEY.items, KEY.prefs, KEY.sent]), sent = v[KEY.sent];
    return {items:Array.isArray(v[KEY.items]) ? v[KEY.items] : [], prefs:cleanPrefs(v[KEY.prefs]),
      sent:sent && typeof sent === "object" && !Array.isArray(sent) ? sent : {}};
  }

  // ---------- Check: roll dates forward, then reminders ----------
  // A trial that ended without being marked as cancelled here turned into a paid plan: its first charge was the end day.
  function roll(items, day) {
    let changed = false;
    for (const it of items) {
      if (it.status !== "active") continue;
      if (it.kind === "trial" && it.trialEnds < day) {
        Object.assign(it, {kind:"paid", next:rollForward(it.trialEnds, it.cycle, it.anchorDay, day), trialEnds:null});
        changed = true;
      } else if (it.kind === "paid" && it.next < day) {
        it.next = rollForward(it.next, it.cycle, it.anchorDay, day);
        changed = true;
      }
    }
    return changed;
  }
  // Reminders due now. Keys "<id>@<date>" (and "<id>@<date>/end" for the day a trial ends) make each one fire once.
  function dueReminders(items, prefs, sent, now) {
    const day = todayOf(now), out = [];
    if (!prefs.notify || now.getHours() < prefs.remindHour) return out;
    for (const it of items) {
      if (it.status !== "active") continue;
      const date = it.kind === "trial" ? it.trialEnds : it.next, days = daysBetween(day, date), key = it.id + "@" + date;
      if (days < 0 || days > it.remindDays) continue;
      if (it.kind === "trial" && days === 0) {
        if (sent[key + "/end"]) continue;
        sent[key + "/end"] = sent[key] = day;
      } else {
        if (sent[key]) continue;
        sent[key] = day;
      }
      out.push({item:it, days, date});
    }
    return out;
  }
  function prune(sent, items, day) {
    const ids = new Set(items.map(i => i.id)), oldest = dayNumber(day) - SENT_DAYS;
    for (const key of Object.keys(sent)) {
      const at = key.lastIndexOf("@"), date = key.slice(at + 1, at + 11);
      if (at < 1 || !ids.has(key.slice(0, at)) || !isDate(date) || dayNumber(date) < oldest) delete sent[key];
    }
  }
  async function check(notify = true) {
    const now = new Date(), day = todayOf(now);
    const due = await serial(async () => {
      const s = await load(), before = JSON.stringify(s.sent), write = {};
      if (roll(s.items, day)) write[KEY.items] = s.items;
      const due = notify ? dueReminders(s.items, s.prefs, s.sent, now) : [];
      prune(s.sent, s.items, day);
      if (JSON.stringify(s.sent) !== before) write[KEY.sent] = s.sent;
      if (Object.keys(write).length) await local.set(write);
      return due;
    });
    if (due.length) { await HubI18n.ready; for (const d of due) showReminder(d); }
    return due;
  }

  // ---------- Notifications ----------
  function money(v, currency) {
    try { return new Intl.NumberFormat(HubI18n.locale(), {style:"currency", currency}).format(v); }
    catch { return currency + " " + v.toFixed(2); }
  }
  function longDate(s) {
    const [y, m, d] = split(s);
    return new Intl.DateTimeFormat(HubI18n.locale(), {day:"numeric", month:"long", timeZone:"UTC"}).format(Date.UTC(y, m - 1, d));
  }
  function reminderText({item, days, date}) {
    const t = HubI18n.t, price = money(item.price, item.currency);
    const name = item.name.length > 60 ? item.name.slice(0, 57).trimEnd() + "…" : item.name;
    if (item.kind === "trial") return {
      title:days === 0 ? t("Free trial of {name} ends today", {name}) : days === 1 ? t("Free trial of {name} ends tomorrow", {name})
        : t("Free trial of {name} ends in {n} days", {name, n:days}),
      message:t("After the trial: {price}", {price:price + " " + t(PER[item.cycle])})
    };
    return {
      title:days === 0 ? t("{name} charges {price} today", {name, price}) : days === 1 ? t("{name} charges {price} tomorrow", {name, price})
        : t("{name} charges {price} on {date}", {name, price, date:longDate(date)}),
      message:item.payment ? t("Payment: {payment}", {payment:item.payment}) : t("Open Renewals to review or cancel it.")
    };
  }
  function showReminder(d) {
    chrome.notifications.create(APP + "/" + d.item.id, {type:"basic", iconUrl:Hub.url("apps/renewals/icon-128.png"), priority:1,
      ...reminderText(d)}, () => void chrome.runtime.lastError);
  }
  const clearNote = id => chrome.notifications.clear(APP + "/" + id).catch(() => {});
  async function clearNotes() {
    const all = await chrome.notifications.getAll().catch(() => ({}));
    await Promise.all(Object.keys(all || {}).filter(id => id.startsWith(APP + "/")).map(id => chrome.notifications.clear(id).catch(() => {})));
  }

  // ---------- Operations ----------
  async function snapshot() { const s = await load(); return {items:s.items, prefs:s.prefs}; }
  function change(fn) {
    return serial(async () => {
      const s = await load(), result = fn(s, todayOf(new Date()));
      await local.set({[KEY.items]:s.items});
      return result;
    });
  }
  const find = (s, id) => s.items.find(i => i.id === id) || fail("This subscription no longer exists.");

  async function save(item) {
    const id = await change((s, day) => {
      const old = item?.id != null ? find(s, item.id) : null;
      if (!old && s.items.length >= MAX_ITEMS) fail("The list is full (500 subscriptions at most).");
      const clean = cleanItem(item, old, day);
      if (old) s.items[s.items.indexOf(old)] = clean; else s.items.push(clean);
      return clean.id;
    });
    await check(); // a reminder that is already due shows right away
    return {...await snapshot(), id};
  }
  function setStatus(id, cancelled) {
    return change((s, day) => {
      const it = find(s, id);
      it.status = cancelled ? "cancelled" : "active";
      it.cancelledAt = cancelled ? day : null;
    });
  }
  function importData(data, mode) {
    if (mode !== "merge" && mode !== "replace") fail("Choose merge or replace.");
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : null;
    if (!list) fail("This file is not a Renewals backup.");
    if (list.length > MAX_ITEMS) fail("This file has too many subscriptions (500 at most).");
    return serial(async () => {
      const s = await load(), day = todayOf(new Date()), clean = [], seen = new Set();
      let skipped = 0;
      for (const raw of list) {
        try {
          const item = cleanImported(raw, day);
          if (seen.has(item.id)) item.id = newId();
          seen.add(item.id); clean.push(item);
        } catch { skipped++; }
      }
      if (list.length && !clean.length) fail("No valid subscriptions in this file.");
      let added = 0, updated = 0, items;
      if (mode === "replace") { items = clean; added = clean.length; }
      else {
        items = s.items.slice();
        for (const item of clean) {
          const at = items.findIndex(i => i.id === item.id);
          if (at >= 0) { items[at] = item; updated++; } else { items.push(item); added++; }
        }
        if (items.length > MAX_ITEMS) fail("The list would have more than 500 subscriptions.");
      }
      const write = {[KEY.items]:items};
      if (mode === "replace" && data && !Array.isArray(data) && data.prefs && typeof data.prefs === "object") write[KEY.prefs] = cleanPrefs(data.prefs);
      await local.set(write);
      return {added, updated, skipped};
    });
  }

  const fromPopup = s => s.id === chrome.runtime.id && String(s.url || "").startsWith(chrome.runtime.getURL("apps/" + APP + "/"));
  async function handle(m, s) {
    await Hub.ready;
    if (!Hub.isEnabled(APP)) fail("Renewals is turned off.");
    if (!fromPopup(s)) fail("Request refused.");
    switch (m.op.slice(APP.length + 1)) {
      case "list": await check(false); return snapshot();
      case "save": return save(m.item);
      case "remove":
        await change(st => { st.items.splice(st.items.indexOf(find(st, m.id)), 1); });
        await clearNote(m.id);
        return snapshot();
      case "cancel": await setStatus(m.id, true); await clearNote(m.id); return snapshot();
      case "reactivate": await setStatus(m.id, false); await check(); return snapshot();
      case "prefs": {
        checkPrefs(m.value);
        await serial(async () => local.set({[KEY.prefs]:cleanPrefs({...(await load()).prefs, ...m.value})}));
        await check();
        return snapshot();
      }
      case "export": {
        const st = await snapshot();
        return {app:"Renewals", format:1, exported:new Date().toISOString(), prefs:st.prefs, items:st.items};
      }
      case "import": {
        const result = await importData(m.data, m.mode);
        await check();
        return {...await snapshot(), result};
      }
      case "clear":
        await serial(() => local.remove(Object.values(KEY)));
        await clearNotes();
        return snapshot();
      default: fail("Unknown command.");
    }
  }
  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;
    handle(m, s).then(data => respond({ok:true, data}), e => respond({ok:false, error:e?.message || "Something went wrong."}));
    return true;
  });

  // ---------- Alarm and notification clicks ----------
  async function schedule() {
    if ((await chrome.alarms.get(ALARM))?.periodInMinutes === 60) return;
    const at = new Date();
    at.setMinutes(60, 30, 0); // just after the next full hour, so reminders start soon after the chosen hour
    await chrome.alarms.create(ALARM, {when:at.getTime(), periodInMinutes:60});
  }
  chrome.alarms.onAlarm.addListener(a => {
    if (a.name !== ALARM) return;
    void Hub.ready.then(() => Hub.isEnabled(APP) ? check() : null).catch(e => console.error("Renewals:", e));
  });
  chrome.notifications.onClicked.addListener(id => {
    if (!id.startsWith(APP + "/")) return;
    void chrome.notifications.clear(id);
    void Hub.ready.then(() => {
      if (Hub.isEnabled(APP)) return chrome.tabs.create({url:Hub.url("apps/renewals/popup.html?item=" + encodeURIComponent(id.slice(APP.length + 1)))});
    }).catch(() => {});
  });

  Hub.register(APP, {
    enable: async () => { await schedule(); await check(); },
    disable: () => Promise.all([chrome.alarms.clear(ALARM), clearNotes()])
  });
  void Hub.ready.then(() => { if (Hub.isEnabled(APP)) return schedule(); }).catch(e => console.error("Renewals: alarm", e));
})();
