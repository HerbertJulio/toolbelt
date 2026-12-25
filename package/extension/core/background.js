"use strict";
// Toolbelt service worker. Enables and disables apps, registers each app's page scripts,
// serves the toolbar popup and runs the automatic updates. Apps run inside this same worker.
// The problem log goes first, so it also records errors in the files loaded after it.
importScripts("/core/log.js", "/core/apps.js", "/core/i18n.js", "/core/translations.js");
for (const app of HUB_APPS) if (app.translations) { try { importScripts("/" + app.translations); } catch (e) { console.error("Toolbelt: translations of " + app.id, e); } }

globalThis.Hub = (() => {
  const local = chrome.storage.local, nativeHost = "app.toolbelt.bridge";
  const apps = new Map(HUB_APPS.map(a => [a.id, a])), hooks = new Map();
  const enabled = Object.fromEntries(HUB_APPS.map(a => [a.id, a.enabledByDefault === true]));
  // updateEvery: minutes between automatic update checks. language: "auto" (browser language), "en" or "pt".
  // channel: "stable" (latest Release) or "beta" (also pre-releases, to try a version before everyone else).
  const UPDATE_EVERY = [60, 180, 360, 720, 1440], LANGUAGES = ["auto", ...HubI18n.languages];
  let prefs = {autoUpdate:true, updateEvery:180, channel:"stable", openLast:false, last:"", language:"auto"}, update = null;
  const cleanPrefs = (v = {}) => ({autoUpdate:v.autoUpdate !== false, updateEvery:UPDATE_EVERY.includes(v.updateEvery) ? v.updateEvery : 180,
    channel:v.channel === "beta" ? "beta" : "stable",
    openLast:v.openLast === true, last:apps.has(v.last) ? v.last : "", language:LANGUAGES.includes(v.language) ? v.language : "auto"});
  const ready = local.get(["hub/apps", "hub/prefs", "hub/update"]).then(v => {
    const saved = v["hub/apps"] || {};
    for (const id of apps.keys()) if (typeof saved[id] === "boolean") enabled[id] = saved[id];
    prefs = cleanPrefs(v["hub/prefs"]); update = v["hub/update"] || null;
  });

  // ---------- Local bridge (the same Windows program ClipSaver uses) ----------
  const missingBridge = "Local bridge not found. Run INSTALL.cmd from the Toolbelt package.";
  function callBridge(request) {
    return new Promise((resolve, reject) => {
      let port;
      try { port = chrome.runtime.connectNative(nativeHost); }
      catch { reject(Error(missingBridge)); return; }
      let done = false;
      port.onMessage.addListener(m => {
        if (done || m.event !== "done") return;
        done = true; port.disconnect();
        if (m.ok) resolve(m.data); else reject(Error(m.error || "The local bridge reported an error."));
      });
      port.onDisconnect.addListener(() => {
        const error = chrome.runtime.lastError?.message || "";
        if (!done) reject(Error(/not found|forbidden|start/i.test(error) ? missingBridge : "The local bridge disconnected."));
      });
      port.postMessage(request);
    });
  }

  // ---------- Page scripts of enabled apps ----------
  let scriptQueue = Promise.resolve();
  function registration(app, c, i) { return {...c, id:app.id + "--" + i, persistAcrossSessions:true}; }
  function syncScripts() {
    scriptQueue = scriptQueue.catch(() => {}).then(async () => {
      const list = HUB_APPS.filter(a => enabled[a.id]).flatMap(a => (a.content || []).map((c, i) => registration(a, c, i)));
      const signature = JSON.stringify([chrome.runtime.getManifest().version, list]);
      const current = (await chrome.scripting.getRegisteredContentScripts()).map(s => s.id);
      const {"hub/scripts": saved} = await local.get("hub/scripts");
      if (saved === signature && current.length === list.length && list.every(s => current.includes(s.id))) return;
      if (current.length) await chrome.scripting.unregisterContentScripts({ids:current});
      if (list.length) await chrome.scripting.registerContentScripts(list);
      await local.set({"hub/scripts":signature});
    });
    return scriptQueue;
  }
  // Chrome match pattern (scheme://host/path), used to honor excludeMatches when injecting into open tabs.
  function matches(pattern, address) {
    const m = /^(\*|https?|file):\/\/(\*|\*\.[^/]+|[^/*]+)?(\/.*)$/.exec(pattern);
    let u; try { u = new URL(address); } catch { return false; }
    if (!m) return false;
    const [, scheme, host = "", path] = m;
    if (scheme === "*" ? !/^https?:$/.test(u.protocol) : u.protocol !== scheme + ":") return false;
    if (host !== "*" && !(host.startsWith("*.") ? u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1)) : u.hostname === host)) return false;
    return new RegExp("^" + path.split("*").map(s => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$").test(u.pathname + u.search);
  }
  // Tabs that were already open get the scripts right away, no reload needed.
  async function injectOpenTabs(app) {
    for (const c of app.content || []) {
      const tabs = await chrome.tabs.query({url:c.matches}).catch(() => []);
      for (const tab of tabs) {
        if (tab.discarded || (c.excludeMatches || []).some(p => matches(p, tab.url))) continue;
        void chrome.scripting.executeScript({target:{tabId:tab.id, allFrames:!!c.allFrames}, files:c.js}).catch(() => {});
      }
    }
  }
  async function notifyTabs(id) {
    for (const tab of await chrome.tabs.query({}).catch(() => [])) {
      if (tab.id != null) chrome.tabs.sendMessage(tab.id, {op:"hub.disable", app:id}).catch(() => {});
    }
  }

  // ---------- Enable and disable ----------
  async function callHook(id, name, context) {
    try { await hooks.get(id)?.[name]?.(context); }
    catch (e) { console.error("Toolbelt: " + id + "." + name + " failed.", e); }
  }
  async function setEnabled(id, value) {
    await ready;
    const app = apps.get(id);
    if (!app) throw Error("Unknown app.");
    if (enabled[id] === value) return;
    enabled[id] = value;
    await local.set({"hub/apps":{...enabled}});
    await syncScripts();
    if (value) { await callHook(id, "enable", {reason:"user"}); await injectOpenTabs(app); }
    else { await notifyTabs(id); await callHook(id, "disable", {reason:"user"}); }
  }
  const busy = () => [...hooks.values()].some(h => { try { return !!h.busy?.(); } catch { return false; } });

  // ---------- New version on disk: reload when no app is working ----------
  let diskCheckedAt = 0;
  async function diskVersion() {
    const manifest = await (await fetch(chrome.runtime.getURL("manifest.json"), {cache:"no-store"})).json();
    return manifest?.version || "";
  }
  async function reloadIfNeeded(now = false) {
    if (!now && Date.now() - diskCheckedAt < 60000) return false;
    diskCheckedAt = Date.now();
    try {
      const disk = await diskVersion();
      if (!disk || disk === chrome.runtime.getManifest().version) { void chrome.alarms.clear("hub-reload"); return false; }
      await ready;
      if (busy()) { void chrome.alarms.create("hub-reload", {periodInMinutes:1}); return false; }
      const {"hub/reloadedAt": before = 0} = await local.get("hub/reloadedAt");
      if (Date.now() - before < 300000) return false; // avoids a reload loop if the disk is in an odd state
      await local.set({"hub/reloadedAt":Date.now()});
      chrome.runtime.reload();
      return true;
    } catch { return false; } // Manifest mid-copy: try again later.
  }

  // ---------- Automatic updates (the bridge downloads, verifies the signature and swaps the files) ----------
  // With automatic updates off, Toolbelt still looks for new versions and tells the user; it installs only
  // when asked (install = true, from "Install now").
  let checking = null;
  function checkUpdate(force = false, install = null) {
    if (checking) return checking;
    checking = (async () => {
      await ready;
      const apply = install === null ? prefs.autoUpdate : install;
      let r;
      try { r = {...await callBridge({op:"hub.update", force, apply, every:prefs.updateEvery, channel:prefs.channel}), error:"", okAt:Date.now()}; }
      catch (e) {
        // A bridge from an older version has no "hub.update": only the new installer fixes that.
        const error = e.message === "Unknown operation." ? "The local bridge is outdated. Run INSTALL.cmd from the new package once." : e.message;
        r = {...(update || {}), error, checkedAt:Date.now()};
        void HubLog.add({app:"core", msg:"Update check failed: " + error});
      }
      if (r.skipped) r = {...(update || {}), ...r, error:""};
      update = r;
      await local.set({"hub/update":r});
      if (r.state === "updated") void reloadIfNeeded(true);
      if (r.state === "available" && !r.skipped) void announceAvailable(r);
      return r;
    })().finally(() => { checking = null; });
    return checking;
  }

  // ---------- Telling the user about versions ----------
  const NOTE_ICON = "/icon-128.png";
  function notice(id, title, message, buttons = []) {
    if (!chrome.notifications) return Promise.resolve();
    return chrome.notifications.create(id, {type:"basic", iconUrl:NOTE_ICON, title, message:String(message || "").slice(0, 300), priority:0,
      buttons:buttons.map(t => ({title:t}))}).catch(() => {});
  }
  async function announceAvailable(r) {
    const {"hub/announced": announced} = await local.get("hub/announced");
    if (announced === r.available) return;
    await local.set({"hub/announced":r.available});
    await notice("hub/available", HubI18n.t("Toolbelt {version} is available", {version:r.available}),
      r.notes || HubI18n.t("A new version of Toolbelt is ready to install."), [HubI18n.t("Install now")]);
  }
  // After a new version goes live: a notification once, and a "What's new" line in the popup until it is read.
  async function announceUpdated(previous) {
    await ready;
    const version = chrome.runtime.getManifest().version;
    if (!previous || previous === version) return;
    let notes = update?.available === version ? update.notes || "" : "";
    // The reload can come before the check that installed the version stored its result: the updater keeps it.
    if (!notes) {
      try { const r = await callBridge({op:"hub.update", force:false, apply:false, every:prefs.updateEvery, channel:prefs.channel}); if (r?.available === version) notes = r.notes || ""; } catch {}
    }
    await local.set({"hub/whatsNew":{version, previous, notes, at:Date.now()}});
    await notice("hub/updated", HubI18n.t("Toolbelt updated to {version}", {version}), notes || HubI18n.t("Open Toolbelt to see what changed."));
  }
  chrome.notifications?.onButtonClicked.addListener((id, button) => {
    if (id === "hub/available" && button === 0) { chrome.notifications.clear(id); void checkUpdate(true, true); }
  });
  chrome.notifications?.onClicked.addListener(id => {
    if (id !== "hub/available" && id !== "hub/updated") return;
    chrome.notifications.clear(id);
    void chrome.action.openPopup?.().catch(() => {});
  });

  // The alarm follows the chosen interval; changing the interval starts a new period from now.
  async function scheduleChecks(restart = false) {
    await ready;
    const alarm = await chrome.alarms.get("hub-update-check");
    if (!restart && alarm?.periodInMinutes === prefs.updateEvery) return;
    await chrome.alarms.create("hub-update-check", {delayInMinutes:restart ? prefs.updateEvery : 3, periodInMinutes:prefs.updateEvery});
  }

  // ---------- Problem report (Manage apps > Help) ----------
  // Plain text the user saves or copies and sends. Built only when asked; it never leaves the computer by itself.
  async function report() {
    await ready;
    const version = chrome.runtime.getManifest().version, log = await HubLog.read();
    const bridge = await Promise.race([callBridge({op:"tools"}).catch(e => ({error:e.message})), new Promise(r => setTimeout(() => r({error:"no answer in 8 s"}), 8000))]);
    const time = t => new Date(t).toISOString().replace("T", " ").slice(0, 19);
    const ua = navigator.userAgentData;
    const brands = ua?.brands?.filter(b => !/not.?a.?brand/i.test(b.brand)).map(b => b.brand + " " + b.version).join(", ");
    const lines = [
      "Toolbelt problem report", "Created: " + time(Date.now()) + " (UTC)", "",
      "Toolbelt: " + version, "Browser: " + (brands || navigator.userAgent), "System: " + (ua?.platform || navigator.platform || "?"),
      "Interface language: " + HubI18n.language + " (browser: " + navigator.language + ")",
      "Apps on: " + HUB_APPS.filter(a => enabled[a.id]).map(a => a.id + " " + a.version).join(", "),
      "Apps off: " + (HUB_APPS.filter(a => !enabled[a.id]).map(a => a.id).join(", ") || "none"),
      "Updates: " + (prefs.autoUpdate ? "automatic" : "manual") + ", every " + prefs.updateEvery + " min, " + prefs.channel + " channel",
      "Last check: " + (update?.checkedAt ? time(update.checkedAt) : "never") + (update?.error ? " - error: " + update.error : update?.state ? " - " + update.state + " " + (update.available || "") : ""),
      "Local bridge: " + (bridge.error ? "error: " + bridge.error : "bridge " + bridge.bridge + ", yt-dlp " + bridge.version + ", FFmpeg " + (bridge.ffmpeg ? "ok" : "missing") +
        ", Deno " + (bridge.js ? "ok" : "missing") + (bridge.custom ? ", custom download folder" : "")),
      "", "Problems recorded (" + log.length + ", newest last):"];
    if (!log.length) lines.push("  none");
    for (const e of log) {
      lines.push("- " + time(e.t) + " [" + e.app + "] " + e.level + (e.n > 1 ? " x" + e.n : "") + ": " + e.msg + (e.where && e.where !== "service worker" ? " (" + e.where + ")" : ""));
      if (e.stack) lines.push("    " + e.stack.split("\n").slice(0, 4).map(s => s.trim()).join("\n    "));
    }
    return {text:lines.map(l => HubLog.scrub(l)).join("\n") + "\n", count:log.length};
  }

  // ---------- Toolbar popup ----------
  async function state() {
    await ready;
    const version = chrome.runtime.getManifest().version;
    const disk = await diskVersion().catch(() => version);
    const {"hub/whatsNew": whatsNew = null} = await local.get("hub/whatsNew");
    return {version, pending:disk && disk !== version ? disk : "", prefs, update, whatsNew:whatsNew?.version === version ? whatsNew : null,
      problems:(await HubLog.read()).length,
      apps:HUB_APPS.map(a => ({id:a.id, name:a.name, description:a.description, version:a.version, icon:a.icon,
        popup:a.popup || "", panel:a.panel || "", enabled:!!enabled[a.id]}))};
  }
  async function savePrefs(value) {
    await ready;
    const before = prefs;
    prefs = cleanPrefs({...prefs, ...value});
    await local.set({"hub/prefs":prefs});
    if (prefs.updateEvery !== before.updateEvery) await scheduleChecks(true);
    if ((prefs.autoUpdate && !before.autoUpdate) || prefs.channel !== before.channel) void checkUpdate(true);
    return prefs;
  }
  function openPanel(id, windowId) {
    const app = apps.get(id);
    if (!app?.panel || !enabled[id]) return Promise.reject(Error("This app has no side panel."));
    // No await between these two calls: Chrome only opens the panel inside the caller's click.
    void chrome.sidePanel.setOptions({path:app.panel, enabled:true});
    return chrome.sidePanel.open({windowId});
  }
  // Only the extension's own pages (toolbar popup, side panel). Page scripts carry the site's URL.
  const fromExtension = s => s.id === chrome.runtime.id && String(s.url || "").startsWith(chrome.runtime.getURL(""));
  chrome.runtime.onMessage.addListener((m, sender, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith("hub.") || m.op === "hub.disable") return;
    if (!fromExtension(sender)) { respond({ok:false, error:"Request refused."}); return; }
    let action;
    if (m.op === "hub.openPanel") action = openPanel(m.id, m.windowId);
    else if (m.op === "hub.state") action = state();
    else if (m.op === "hub.setEnabled") action = setEnabled(m.id, m.enabled === true).then(state);
    else if (m.op === "hub.prefs") action = savePrefs(m.value || {});
    else if (m.op === "hub.checkUpdate") action = checkUpdate(true, m.install === true ? true : null);
    else if (m.op === "hub.log") action = HubLog.write([HubLog.entry(m.entry)]).then(() => ({}));
    else if (m.op === "hub.report") action = report();
    else if (m.op === "hub.logClear") action = HubLog.clear().then(() => ({}));
    else if (m.op === "hub.whatsNewSeen") action = local.remove("hub/whatsNew").then(() => ({}));
    else if (m.op === "hub.reload") action = ready.then(() => { setTimeout(() => chrome.runtime.reload(), 150); return {}; });
    else { respond({ok:false, error:"Unknown command."}); return; }
    action.then(data => respond({ok:true, data}), e => respond({ok:false, error:e.message}));
    return true;
  });

  chrome.runtime.onInstalled.addListener(details => {
    if (details.reason === "update") void announceUpdated(details.previousVersion).catch(() => {});
    void ready.then(async () => {
      await new Promise(r => chrome.contextMenus.removeAll(() => { void chrome.runtime.lastError; r(); }));
      await syncScripts().catch(e => console.error("Toolbelt: page scripts", e));
      for (const app of HUB_APPS) {
        await callHook(app.id, enabled[app.id] ? "enable" : "disable", {reason:"install", details});
        if (enabled[app.id] && details.reason !== "chrome_update") await injectOpenTabs(app);
      }
    });
  });
  chrome.runtime.onStartup.addListener(() => { void checkUpdate(); });
  chrome.alarms.onAlarm.addListener(a => {
    if (a.name === "hub-update-check") void checkUpdate();
    if (a.name === "hub-reload") void reloadIfNeeded(true);
  });
  void scheduleChecks().catch(() => {});
  chrome.tabs.onActivated.addListener(() => void reloadIfNeeded());
  chrome.windows.onFocusChanged.addListener(() => void reloadIfNeeded());
  setTimeout(() => void reloadIfNeeded(), 5000);
  void chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:false}).catch(() => {});
  void ready.then(syncScripts).catch(e => console.error("Toolbelt: page scripts", e));

  return Object.freeze({
    ready, callBridge, openPanel,
    app: id => apps.get(id),
    isEnabled: id => !!enabled[id],
    url: path => chrome.runtime.getURL(path),
    // The app tells the core how to enable, disable, and whether it is busy (the core never reloads mid-job).
    register(id, h) { if (apps.has(id)) hooks.set(id, h); },
    // The app finished a job: if a new version was waiting, it goes live now.
    idle: () => void reloadIfNeeded(true)
  });
})();

for (const app of HUB_APPS) {
  if (!app.background) continue;
  // A broken app never takes down the core or the other apps.
  try { importScripts("/" + app.background); } catch (e) { console.error("Toolbelt: app " + app.id + " failed to load.", e); }
}
