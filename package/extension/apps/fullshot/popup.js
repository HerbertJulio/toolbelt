"use strict";
// FullShot popup: two buttons that capture the active tab, and the progress of the capture. The capture itself
// runs in the service worker, so it goes on if this popup closes; the result opens in a new tab.
HubI18n.watch(document);

const $ = s => document.querySelector(s);
const JOB = "fullshot/job";
const OWN = chrome.runtime.getURL("");
const RESTRICTED = "Chrome does not let extensions capture this page (Chrome pages, the Web Store and other browser pages).";
const PDF = "PDF files can't be captured. Use the download button of Chrome's PDF viewer instead.";
const FAILED = "The capture failed. Reload the page and try again.";
const inPopup = (() => { try { return chrome.extension.getViews({type:"popup"}).includes(window); } catch { return false; } })();
let tab = null, blocked = "", started = false;

function note(text = "") { $("#note").textContent = text; }

// Pages Chrome never lets an extension capture. The service worker checks again when the capture starts.
function whyBlocked(t) {
  if (!t) return "Open the page you want to capture, then open FullShot again.";
  const url = t.url || t.pendingUrl || "";
  if (url.startsWith(OWN)) return "Open FullShot from the Toolbelt button while the page you want to capture is in front.";
  let u;
  try { u = new URL(url); } catch { return RESTRICTED; } // no address: Chrome hides it, so no access either
  if (!/^(https?|file):$/.test(u.protocol)) return RESTRICTED;
  if (u.hostname === "chromewebstore.google.com" || (u.hostname === "chrome.google.com" && u.pathname.startsWith("/webstore"))) return RESTRICTED;
  if (/\.pdf$/i.test(u.pathname)) return PDF;
  return "";
}

function show(job) {
  const running = !!job && ["running", "stitching", "saving"].includes(job.state);
  $("#progress").hidden = !running;
  $("#full").disabled = $("#visible").disabled = !!blocked || running;
  if (running) {
    const share = job.state === "running" ? job.done / Math.max(1, job.total) : 1;
    $("#bar").style.width = Math.round(100 * share) + "%";
    $("#progress-text").textContent =
      job.state === "stitching" ? "Putting the image together…" :
      job.state === "saving" ? "Opening the result…" :
      job.done ? `Capturing screen ${Math.min(job.done + 1, job.total)} of ${job.total}…` : "Getting the page ready…";
  }
  if (!started || running) return;
  started = false;
  if (job?.state === "error" && job.error !== "Capture stopped.") note(job.error);
  if (job?.state === "done" && inPopup) window.close();
}

async function start(mode) {
  if (!tab || blocked) return;
  note("");
  started = true;
  $("#full").disabled = $("#visible").disabled = true;
  const r = await chrome.runtime.sendMessage({op:"fullshot.capture", tabId:tab.id, mode}).catch(() => null);
  if (r?.ok) return;
  started = false;
  note(r?.error || FAILED);
  $("#full").disabled = $("#visible").disabled = false;
}

$("#full").addEventListener("click", () => void start("full"));
$("#visible").addEventListener("click", () => void start("visible"));
$("#stop").addEventListener("click", () => void chrome.runtime.sendMessage({op:"fullshot.stop"}).catch(() => {}));
chrome.storage.onChanged.addListener((changes, area) => { if (area === "session" && changes[JOB]) show(changes[JOB].newValue); });

(async () => {
  [tab] = await chrome.tabs.query({active:true, currentWindow:true}).catch(() => []);
  blocked = whyBlocked(tab);
  note(blocked);
  show((await chrome.storage.session.get(JOB).catch(() => ({})))[JOB]);
})();
