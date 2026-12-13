"use strict";
// CleanLink popup: the current tab's link without trackers and a big copy button, a box to clean any
// pasted link, the "clean when I copy" setting and the counters. Everything runs here, offline.
HubI18n.watch(document);

const $ = s => document.querySelector(s);
const SETTINGS = "cleanlink/settings", STATS = "cleanlink/stats";
let tabAddress = "", current = null, doneTimer = 0;

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function note(text = "") { $("#note").textContent = text; }
const number = n => new Intl.NumberFormat(HubI18n.locale()).format(n);

// Shows one link: the current tab's, or the one pasted in the box.
function show(address, pasted) {
  current = CleanLink.isUrl(address) ? CleanLink.clean(address) : null;
  $("#source").textContent = pasted ? "Pasted link" : "This page";
  resetCopy();
  note("");
  const verdict = $("#verdict"), button = $("#copy");
  $("#link").hidden = !current;
  $("#empty").hidden = !!current;
  button.disabled = !current;
  if (!current) {
    $("#empty").textContent = pasted ? "Paste a full web address, starting with https://" : "Open a web page to clean its link, or paste a link below.";
    verdict.hidden = $("#notes").hidden = $("#removed").hidden = true;
    return;
  }
  $("#link").textContent = current.url;
  verdict.hidden = false;
  verdict.textContent = current.changed ? "Cleaned" : "Already clean";
  verdict.classList.toggle("clean", !current.changed);

  // English text with the site name filled in; HubI18n.watch translates it ("Redirect link from {site} removed").
  const notes = [];
  if (current.redirect) notes.push("Redirect link from " + current.redirect + " removed");
  if (current.shortened === "YouTube") notes.push("Shortened to a youtu.be link");
  else if (current.shortened) notes.push("Shortened to the " + current.shortened + " product link");
  if (!current.changed) notes.push("This link has no trackers.");
  $("#notes").replaceChildren(...notes.map(text => el("li", null, text)));
  $("#notes").hidden = !notes.length;

  $("#chips").replaceChildren(...current.removed.map(name => { const li = el("li", null, name); li.title = name; return li; }));
  $("#removed").hidden = !current.removed.length;
}

function resetCopy() {
  clearTimeout(doneTimer);
  $("#copy").classList.remove("done");
  $("#copy-icon").hidden = false;
  $("#done-icon").hidden = true;
  $("#copy-label").textContent = current?.changed ? "Copy clean link" : "Copy link";
}

$("#copy").addEventListener("click", async () => {
  if (!current) return;
  const copied = current;
  try { await navigator.clipboard.writeText(copied.url); }
  catch { note("Could not copy. Select the link above and press Ctrl+C."); return; }
  if (copied.changed) chrome.runtime.sendMessage({op: "cleanlink.count", params: copied.removed.length}).catch(() => {});
  $("#copy").classList.add("done");
  $("#copy-icon").hidden = true;
  $("#done-icon").hidden = false;
  $("#copy-label").textContent = "Copied";
  clearTimeout(doneTimer);
  doneTimer = setTimeout(resetCopy, 1800);
});

// ---------- Paste any link ----------
const paste = $("#paste");
function onPaste() {
  const text = paste.value.trim();
  $("#clear").hidden = !text;
  if (text) show(text, true); else show(tabAddress, false);
}
paste.addEventListener("input", onPaste);
$("#clear").addEventListener("click", () => { paste.value = ""; onPaste(); paste.focus(); });

// ---------- Setting ----------
const onCopy = $("#on-copy");
onCopy.addEventListener("change", () => {
  void chrome.storage.local.set({[SETTINGS]: {cleanOnCopy: onCopy.checked}});
});

// ---------- Counters ----------
function showStats(s = {}) {
  const box = $("#stats"), links = s.links || 0, params = s.params || 0;
  if (!links) { box.replaceChildren(); return; }
  box.replaceChildren(
    el("span", null, links === 1 ? "1 link cleaned" : number(links) + " links cleaned"), " · ",
    el("span", null, params === 1 ? "1 tracker removed" : number(params) + " trackers removed"));
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STATS]) showStats(changes[STATS].newValue);
});

(async () => {
  await HubI18n.ready; // numbers follow the interface language
  const stored = await chrome.storage.local.get([SETTINGS, STATS]).catch(() => ({}));
  onCopy.checked = stored[SETTINGS]?.cleanOnCopy === true;
  showStats(stored[STATS]);
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true}).catch(() => []);
  tabAddress = tab?.url || "";
  if (!paste.value.trim()) show(tabAddress, false);
})();
