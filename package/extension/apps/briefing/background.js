// Briefing: news on the topics the user picks, from Google News search, with one daily summary notification.
(() => {
  "use strict";
  const APP = "briefing";
  const KEYS = {topics:"briefing/topics", items:"briefing/items", read:"briefing/read", state:"briefing/state", prefs:"briefing/prefs"};
  const REFRESH = "briefing-refresh", DIGEST = "briefing-digest", NOTE = "briefing/digest";
  const MAX_TOPICS = 12, PER_TOPIC = 40, MAX_READ = 3000, MAX_AGE = 30 * 864e5, EVERY = [30, 60, 180];
  // A source counts as a major outlet when its host is one of these or a subdomain of one.
  const MAJOR = [
    "g1.globo.com", "oglobo.globo.com", "valor.globo.com", "ge.globo.com", "folha.uol.com.br", "uol.com.br", "estadao.com.br",
    "cnnbrasil.com.br", "bbc.com", "terra.com.br", "metropoles.com", "poder360.com.br", "exame.com", "infomoney.com.br",
    "veja.abril.com.br", "correiobraziliense.com.br", "band.uol.com.br", "r7.com", "cartacapital.com.br", "istoedinheiro.com.br",
    "tecmundo.com.br", "olhardigital.com.br", "canaltech.com.br", "tecnoblog.net", "lance.com.br", "espn.com.br",
    "reuters.com", "apnews.com", "bbc.co.uk", "nytimes.com", "theguardian.com", "washingtonpost.com", "wsj.com", "bloomberg.com",
    "cnn.com", "npr.org", "theverge.com", "techcrunch.com", "arstechnica.com", "wired.com", "espn.com"
  ];
  const local = chrome.storage.local, POPUP = chrome.runtime.getURL("apps/briefing/");
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const asObject = v => v && typeof v === "object" && !Array.isArray(v) ? v : {};
  // Read-modify-write of storage runs one at a time (network work stays outside).
  let lock = Promise.resolve();
  const serial = fn => { const run = lock.then(fn); lock = run.catch(() => {}); return run; };

  const cleanPrefs = (v = {}) => ({
    refreshEvery: EVERY.includes(v.refreshEvery) ? v.refreshEvery : 60,
    digest: v.digest !== false,
    digestHour: Number.isInteger(v.digestHour) && v.digestHour >= 0 && v.digestHour <= 23 ? v.digestHour : 8,
    lastDigestAt: Number(v.lastDigestAt) || 0
  });
  async function load() {
    const v = await local.get(Object.values(KEYS)), state = asObject(v[KEYS.state]);
    return {
      topics: Array.isArray(v[KEYS.topics]) ? v[KEYS.topics] : [],
      items: asObject(v[KEYS.items]),
      read: Array.isArray(v[KEYS.read]) ? v[KEYS.read] : [],
      state: {fetchedAt:0, lang:"", ...state, errors:asObject(state.errors), found:asObject(state.found)},
      prefs: cleanPrefs(asObject(v[KEYS.prefs]))
    };
  }

  // ---------- Google News RSS ----------
  const ENTITIES = {amp:"&", lt:"<", gt:">", quot:"\"", apos:"'", nbsp:"\u00a0"};
  function decode(text) {
    return String(text).replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, cdata, ref) => {
      if (cdata != null) return cdata;
      if (ref[0] !== "#") return ENTITIES[ref] ?? all;
      const code = /^#x/i.test(ref) ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    });
  }
  const clean = text => decode(text).replace(/\s+/g, " ").trim();
  function field(block, name) {
    const m = new RegExp("<" + name + "\\b[^>]*>([\\s\\S]*?)</" + name + ">", "i").exec(block);
    return m ? clean(m[1]) : "";
  }
  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }
  // Each <item>: <title>Headline - Source</title>, <link>, <pubDate>, <source url="https://outlet">Source</source>.
  function parseFeed(xml) {
    if (!/<rss\b|<channel\b/i.test(xml)) throw Error("Google News sent an unexpected answer.");
    const out = [];
    for (const [, block] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
      const link = field(block, "link");
      if (!/^https?:\/\//i.test(link)) continue;
      const src = /<source\b([^>]*)>([\s\S]*?)<\/source>/i.exec(block);
      const source = src ? clean(src[2]) : "";
      const sourceUrl = src ? clean(/\burl\s*=\s*(["'])(.*?)\1/i.exec(src[1])?.[2] || "") : "";
      let title = field(block, "title");
      // Some outlets repeat their name in the headline: "Headline - IT Forum - IT Forum".
      while (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3)).trim();
      if (!title) continue;
      out.push({id:hash(link), title, link, source, sourceUrl, published:Date.parse(field(block, "pubDate")) || 0});
    }
    return out;
  }
  function feedUrl(query, lang) {
    const region = lang === "pt" ? "hl=pt-BR&gl=BR&ceid=BR:pt-419" : "hl=en-US&gl=US&ceid=US:en";
    return "https://news.google.com/rss/search?q=" + encodeURIComponent(query + " when:7d") + "&" + region;
  }
  async function download(url) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {credentials:"omit", cache:"no-store", signal:controller.signal});
      if (response.status === 429 || response.status === 503) throw Error("Google News is limiting requests. Try again later.");
      if (!response.ok) throw Error("Google News answered with error " + response.status + ".");
      return await response.text();
    } catch (e) {
      if (e.name === "AbortError") throw Error("Google News took too long to answer.");
      if (e instanceof TypeError) throw Error("Could not reach Google News. Check your connection.");
      throw e;
    } finally { clearTimeout(timer); }
  }

  function host(url) { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } }
  const isMajor = url => { const h = host(url); return !!h && MAJOR.some(d => h === d || h.endsWith("." + d)); };
  const titleKey = title => title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // Newest first, no repeated link or headline, only major outlets when asked, at most PER_TOPIC.
  function merge(old, fresh, majorOnly) {
    const links = new Set(), titles = new Set(), oldest = Date.now() - MAX_AGE;
    return [...fresh, ...old].sort((a, b) => b.published - a.published).filter(item => {
      if (majorOnly && !isMajor(item.sourceUrl)) return false;
      if (item.published && item.published < oldest) return false;
      const key = titleKey(item.title);
      if (links.has(item.link) || (key && titles.has(key))) return false;
      links.add(item.link);
      if (key) titles.add(key);
      return true;
    }).slice(0, PER_TOPIC);
  }

  // ---------- Fetching (one topic at a time, with a small pause) ----------
  const pending = new Set();
  let queue = Promise.resolve(), fullRun = null;
  function fetchTopics(ids, mark = ids || []) {
    for (const id of mark) pending.add(id);
    const run = queue.then(() => runFetch(ids, mark));
    queue = run.catch(() => {});
    return run;
  }
  const refreshAll = (mark = []) => fullRun ||= fetchTopics(null, mark).finally(() => { fullRun = null; });
  async function runFetch(ids, mark) {
    await HubI18n.ready;
    const lang = HubI18n.language, {topics, state} = await load();
    // After a language change every topic starts over in the new language.
    const restart = !!state.lang && state.lang !== lang;
    const list = topics.filter(t => restart || !ids || ids.includes(t.id));
    for (const t of list) pending.add(t.id);
    try {
      for (const [i, topic] of list.entries()) {
        if (i) await sleep(700);
        let fresh = null, error = "";
        try { fresh = parseFeed(await download(feedUrl(topic.query, lang))); }
        catch (e) { error = e.message || "Could not load the news."; }
        await serial(async () => {
          pending.delete(topic.id);
          const v = await load(), current = v.topics.find(t => t.id === topic.id);
          if (!current) return;
          const items = {...v.items}, errors = {...v.state.errors}, found = {...v.state.found};
          if (fresh) {
            items[topic.id] = merge(restart ? [] : items[topic.id] || [], fresh, current.majorOnly);
            found[topic.id] = fresh.length;
            delete errors[topic.id];
          } else errors[topic.id] = error;
          const fetchedAt = ids && !restart ? v.state.fetchedAt : Date.now();
          await local.set({[KEYS.items]:items, [KEYS.state]:{...v.state, errors, found, lang, fetchedAt}});
        });
      }
    } finally {
      for (const id of [...list.map(t => t.id), ...mark]) pending.delete(id);
      if (!pending.size) Hub.idle();
    }
  }

  // ---------- Daily summary ----------
  async function sendDigest() {
    const v = await load(), {prefs} = v;
    if (!prefs.digest || (prefs.lastDigestAt && new Date(prefs.lastDigestAt).toDateString() === new Date().toDateString())) return;
    const since = Math.max(prefs.lastDigestAt, Date.now() - 864e5), read = new Set(v.read), seen = new Set(), fresh = [];
    for (const t of v.topics) for (const item of v.items[t.id] || []) {
      if (item.published <= since || read.has(item.link) || seen.has(item.link)) continue;
      seen.add(item.link); fresh.push(item);
    }
    if (!fresh.length) return;
    fresh.sort((a, b) => b.published - a.published);
    await HubI18n.ready;
    const n = fresh.length, short = s => s.length > 100 ? s.slice(0, 99) + "…" : s;
    await chrome.notifications.create(NOTE, {type:"basic", iconUrl:Hub.url("apps/briefing/icon-128.png"), priority:0,
      title: n === 1 ? HubI18n.t("Your briefing: 1 new story") : HubI18n.t("Your briefing: {n} new stories", {n}),
      message: fresh.slice(0, 3).map(i => "• " + short(i.title)).join("\n")});
    await serial(async () => {
      const p = (await load()).prefs;
      await local.set({[KEYS.prefs]:{...p, lastDigestAt:Date.now()}});
    });
  }

  // ---------- Alarms ----------
  function nextDigestAt(hour) {
    const d = new Date();
    d.setHours(hour, 0, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  // Creates the alarms when missing or out of date; force restarts them (interval or hour changed).
  async function schedule({refresh = false, digest = false} = {}) {
    const {prefs, state} = await load();
    const [r, d] = await Promise.all([chrome.alarms.get(REFRESH), chrome.alarms.get(DIGEST)]);
    if (refresh || r?.periodInMinutes !== prefs.refreshEvery) {
      const due = (state.fetchedAt + prefs.refreshEvery * 60000 - Date.now()) / 60000;
      await chrome.alarms.create(REFRESH, {delayInMinutes:Math.min(prefs.refreshEvery, Math.max(0.5, due)), periodInMinutes:prefs.refreshEvery});
    }
    if (!prefs.digest) await chrome.alarms.clear(DIGEST);
    else if (digest || !d || new Date(d.scheduledTime).getHours() !== prefs.digestHour) {
      await chrome.alarms.create(DIGEST, {when:nextDigestAt(prefs.digestHour), periodInMinutes:1440});
    }
  }

  Hub.register(APP, {
    enable: () => schedule(),
    disable: () => Promise.all([chrome.alarms.clear(REFRESH), chrome.alarms.clear(DIGEST), chrome.notifications.clear(NOTE)]),
    busy: () => pending.size > 0
  });
  void Hub.ready.then(() => Hub.isEnabled(APP) && schedule()).catch(e => console.error("Briefing: alarms", e));

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name !== REFRESH && alarm.name !== DIGEST) return;
    void Hub.ready.then(async () => {
      if (!Hub.isEnabled(APP)) return;
      const {state} = await load(), recent = Date.now() - state.fetchedAt < 5 * 60000;
      if (alarm.name === REFRESH) { if (!recent) await refreshAll(); return; }
      await schedule({digest:true}); // keeps the hour right across daylight saving changes
      if (!recent) await refreshAll().catch(() => {});
      await sendDigest();
    }).catch(e => console.error("Briefing:", e));
  });

  chrome.notifications.onClicked.addListener(id => {
    if (id !== NOTE) return;
    void Hub.ready.then(() => {
      void chrome.notifications.clear(NOTE);
      if (Hub.isEnabled(APP)) return chrome.tabs.create({url:Hub.url("apps/briefing/popup.html?tab=1")});
    }).catch(() => {});
  });

  // A later language change fetches every topic again in the new language.
  void HubI18n.ready.then(() => HubI18n.onChange(() => void Hub.ready.then(async () => {
    if (Hub.isEnabled(APP) && (await load()).topics.length) await refreshAll();
  }).catch(() => {})));

  // ---------- Popup ----------
  async function snapshot(check = false) {
    await HubI18n.ready;
    const v = await load();
    if (check && v.topics.length && !pending.size) {
      // Opening the popup catches up: stale feed, other language, or topics never fetched.
      const stale = Date.now() - v.state.fetchedAt > v.prefs.refreshEvery * 60000 || (v.state.lang && v.state.lang !== HubI18n.language);
      const never = v.topics.filter(t => !(t.id in v.state.found) && !(t.id in v.state.errors)).map(t => t.id);
      if (stale) void refreshAll(v.topics.map(t => t.id)).catch(() => {});
      else if (never.length) void fetchTopics(never).catch(() => {});
    }
    const links = new Set(Object.values(v.items).flat().map(i => i.link));
    return {topics:v.topics, items:v.items, read:v.read.filter(l => links.has(l)), prefs:v.prefs, state:v.state,
      pending:[...pending], maxTopics:MAX_TOPICS};
  }
  async function addTopic(raw) {
    const query = String(raw ?? "").replace(/\s+/g, " ").trim();
    if (query.length < 2 || query.length > 80) throw Error("A topic needs 2 to 80 characters.");
    const topic = await serial(async () => {
      const {topics} = await load();
      if (topics.some(t => t.query.toLowerCase() === query.toLowerCase())) throw Error("You already follow this topic.");
      if (topics.length >= MAX_TOPICS) throw Error("You can follow up to 12 topics.");
      const t = {id:Date.now().toString(36) + Math.random().toString(36).slice(2, 6), query, majorOnly:true, createdAt:Date.now()};
      await local.set({[KEYS.topics]:[...topics, t]});
      return t;
    });
    void fetchTopics([topic.id]).catch(() => {});
    return snapshot();
  }
  async function removeTopic(id) {
    await serial(async () => {
      const v = await load();
      if (!v.topics.some(t => t.id === id)) return;
      const items = {...v.items}, errors = {...v.state.errors}, found = {...v.state.found};
      delete items[id]; delete errors[id]; delete found[id];
      await local.set({[KEYS.topics]:v.topics.filter(t => t.id !== id), [KEYS.items]:items, [KEYS.state]:{...v.state, errors, found}});
    });
    return snapshot();
  }
  async function updateTopic(id, majorOnly) {
    if (typeof majorOnly !== "boolean") throw Error("Invalid request.");
    const changed = await serial(async () => {
      const v = await load(), topic = v.topics.find(t => t.id === id);
      if (!topic) throw Error("This topic no longer exists.");
      if (topic.majorOnly === majorOnly) return false;
      const items = {...v.items};
      if (majorOnly) items[id] = (items[id] || []).filter(i => isMajor(i.sourceUrl));
      await local.set({[KEYS.topics]:v.topics.map(t => t.id === id ? {...t, majorOnly} : t), [KEYS.items]:items});
      return true;
    });
    if (changed) void fetchTopics([id]).catch(() => {});
    return snapshot();
  }
  async function markRead(list) {
    const links = [...new Set(Array.isArray(list) ? list : [])]
      .filter(l => typeof l === "string" && l.length <= 4000 && /^https?:\/\//i.test(l)).slice(0, 1000);
    if (!links.length) return;
    await serial(async () => {
      const {read} = await load(), known = new Set(read), add = links.filter(l => !known.has(l));
      if (add.length) await local.set({[KEYS.read]:[...read, ...add].slice(-MAX_READ)});
    });
  }
  async function savePrefs(value) {
    const v = asObject(value);
    const [before, after] = await serial(async () => {
      const before = (await load()).prefs, after = {...before};
      if (EVERY.includes(v.refreshEvery)) after.refreshEvery = v.refreshEvery;
      if (typeof v.digest === "boolean") after.digest = v.digest;
      if (Number.isInteger(v.digestHour) && v.digestHour >= 0 && v.digestHour <= 23) after.digestHour = v.digestHour;
      await local.set({[KEYS.prefs]:after});
      return [before, after];
    });
    await schedule({refresh:after.refreshEvery !== before.refreshEvery,
      digest:after.digest !== before.digest || after.digestHour !== before.digestHour});
    return snapshot();
  }
  async function handle(m) {
    switch (m.op) {
      case "briefing.state": return snapshot(m.check !== false);
      case "briefing.addTopic": return addTopic(m.query);
      case "briefing.removeTopic": return removeTopic(String(m.id));
      case "briefing.updateTopic": return updateTopic(String(m.id), m.majorOnly);
      case "briefing.refresh": {
        const {topics} = await load();
        if (m.topicId == null) await refreshAll(topics.map(t => t.id));
        else if (topics.some(t => t.id === m.topicId)) await fetchTopics([m.topicId]);
        else throw Error("This topic no longer exists.");
        return snapshot();
      }
      case "briefing.markRead": await markRead(m.links); return snapshot();
      case "briefing.markAllRead": {
        const v = await load(), scope = m.topicId == null ? v.topics : v.topics.filter(t => t.id === m.topicId);
        await markRead(scope.flatMap(t => (v.items[t.id] || []).map(i => i.link)));
        return snapshot();
      }
      case "briefing.prefs": return savePrefs(m.value);
      default: throw Error("Unknown command.");
    }
  }
  chrome.runtime.onMessage.addListener((m, sender, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;
    if (sender.id !== chrome.runtime.id || !String(sender.url || "").startsWith(POPUP)) { respond({ok:false, error:"Request refused."}); return; }
    Hub.ready.then(() => {
      if (!Hub.isEnabled(APP)) throw Error("Briefing is turned off. Turn it on in Manage apps.");
      return handle(m);
    }).then(data => respond({ok:true, data}), e => respond({ok:false, error:e.message || "Something went wrong."}));
    return true;
  });
})();
