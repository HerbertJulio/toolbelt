"use strict";
// PopOut popup: one button that floats the tab's video in Chrome's picture-in-picture window, or closes it.
HubI18n.watch(document);

const $ = s => document.querySelector(s);
const button = $("#float");
const inPopup = (() => { try { return chrome.extension.getViews({type:"popup"}).includes(window); } catch { return false; } })();
let tabId = null, working = false;

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function note(text = "") { $("#note").textContent = text; }
function state(text, live = false) { const s = $("#state"); s.textContent = text; s.classList.toggle("live", live); }
function showFloating(floating) {
  $("#float-label").textContent = floating ? "Close floating video" : "Float video";
  button.classList.toggle("on", floating);
}

button.addEventListener("click", () => {
  if (tabId == null || working) return;
  working = true; button.disabled = true; button.classList.add("busy"); note("");
  // PopOut.toggle calls chrome.scripting.executeScript before any await, so this click still counts as a
  // user gesture when the request reaches the page.
  PopOut.toggle(tabId).then(r => {
    if (!r.ok) { note(r.error || PopOut.messages.failed); return; }
    if (inPopup) { window.close(); return; }
    showFloating(r.action === "floated");
    state(r.action === "floated" ? "A video from this tab is floating." : "", r.action === "floated");
  }, () => note(PopOut.messages.failed)).finally(() => {
    working = false; button.disabled = false; button.classList.remove("busy");
  });
});

// "Alt+Shift+P" shown as keys; Chrome lets the user change or remove it.
async function showShortcut() {
  const commands = await chrome.commands.getAll().catch(() => []);
  const shortcut = commands.find(c => c.name === "float-video")?.shortcut || "";
  const box = $("#shortcut"), change = el("button", "link", shortcut ? "Change" : "Choose one");
  change.type = "button";
  change.addEventListener("click", () => { void chrome.tabs.create({url:"chrome://extensions/shortcuts"}); if (inPopup) window.close(); });
  if (!shortcut) { box.replaceChildren(el("span", "label", "No keyboard shortcut set."), change); return; }
  const keys = el("span", "keys");
  shortcut.split("+").forEach((key, i) => { if (i) keys.append("+"); keys.append(el("kbd", null, key)); });
  box.replaceChildren(el("span", "label", "Shortcut"), keys, change, el("span", "hint", "Press it again to close the floating video."));
}

(async () => {
  void showShortcut();
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true}).catch(() => []);
  tabId = tab?.id ?? null;
  if (tabId == null) { state(""); note(PopOut.messages.refused); return; }
  const s = await PopOut.inspect(tabId);
  if (s.error) { state(""); note(s.error); return; }
  showFloating(s.floating);
  button.disabled = false;
  if (s.floating) state("A video from this tab is floating.", true);
  else if (s.found) state(s.playing ? "Video playing on this page." : "Video found on this page.");
  else state(s.loading ? "The video is still loading." : "No video on this page yet.");
})().catch(() => { state(""); note(PopOut.messages.failed); });
