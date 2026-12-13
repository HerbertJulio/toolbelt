"use strict";
// FullShot result page: shows one capture (read from the extension's IndexedDB, where the service worker put
// it) and saves it as PNG or PDF, or copies it. Files are saved with <a download>: no extra permission needed.
HubI18n.watch(document);

const $ = s => document.querySelector(s);
const id = Number(new URLSearchParams(location.search).get("id"));
const shot = document.createElement("img");
shot.alt = "Captured page";
let record = null, part = 0, urls = [], statusTimer = 0;

function status(text, bad = false) {
  clearTimeout(statusTimer);
  $("#status").textContent = text;
  $("#status").classList.toggle("bad", bad);
  if (text) statusTimer = setTimeout(() => { $("#status").textContent = ""; }, 5000);
}
function message(text) { $("#message").textContent = text; $("#message").hidden = false; }

function load() {
  return new Promise(resolve => {
    const open = indexedDB.open("fullshot", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("captures", {keyPath:"id"});
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const db = open.result, get = db.transaction("captures").objectStore("captures").get(id);
      get.onsuccess = () => { resolve(get.result || null); db.close(); };
      get.onerror = () => { resolve(null); db.close(); };
    };
  });
}

// kabum.com.br-2026-12-12-1830.png (local time of the capture); "-part2" when the page was split.
function fileName(ext, index = part) {
  const host = (record.host || "").replace(/^www\./, "").replace(/[^a-z0-9.-]+/gi, "-") || "page";
  const d = new Date(record.at), two = n => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
  return `${host}-${stamp}${ext === "png" && record.parts.length > 1 ? "-part" + (index + 1) : ""}.${ext}`;
}
function download(url, name) {
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
}

function showPart(index) {
  part = index;
  const p = record.parts[index], number = new Intl.NumberFormat(HubI18n.locale());
  shot.src = urls[index];
  shot.width = p.width; shot.height = p.height;
  shot.style.width = Math.round(p.width / (record.scale || 1)) + "px"; // 100% = the size it had on the page
  const mb = p.blob.size / 1048576;
  $("#size").textContent = `${number.format(p.width)} × ${number.format(p.height)} px · ` +
    (mb >= 1 ? number.format(Math.round(mb * 10) / 10) + " MB" : number.format(Math.max(1, Math.round(p.blob.size / 1024))) + " KB");
  for (const b of $("#parts").children) b.setAttribute("aria-pressed", String(Number(b.dataset.index) === index));
}
function setZoom(actual) {
  $("#view").classList.toggle("fit", !actual);
  $("#view").classList.toggle("actual", actual);
  $("#fit").setAttribute("aria-pressed", String(!actual));
  $("#actual").setAttribute("aria-pressed", String(actual));
}

$("#fit").addEventListener("click", () => setZoom(false));
$("#actual").addEventListener("click", () => setZoom(true));
$("#png").addEventListener("click", () => { download(urls[part], fileName("png")); status("Download started."); });
$("#pdf").addEventListener("click", async () => {
  const button = $("#pdf");
  button.disabled = true;
  status("Making the PDF…");
  try {
    const pdf = await FullShotPdf.make(record.parts);
    const url = URL.createObjectURL(pdf);
    download(url, fileName("pdf"));
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status("Download started.");
  } catch (e) {
    console.error("FullShot:", e);
    status("Could not make the PDF. Try Save PNG instead.", true);
  } finally { button.disabled = false; }
});
$("#copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.write([new ClipboardItem({"image/png":record.parts[part].blob})]);
    status("Image copied. Paste it anywhere.");
  } catch (e) {
    console.error("FullShot:", e);
    status("Could not copy the image. Use Save PNG instead.", true);
  }
});
addEventListener("pagehide", () => urls.forEach(u => URL.revokeObjectURL(u)));

(async () => {
  record = await load();
  if (!record?.parts?.length) { message("This capture is no longer available. FullShot keeps only the last 5 captures."); return; }
  urls = record.parts.map(p => URL.createObjectURL(p.blob));
  document.title = "FullShot · " + (record.host || record.title || "");

  const page = $("#page");
  page.textContent = record.title || record.host || record.url;
  page.title = record.url;
  if (/^https?:/i.test(record.url)) page.href = record.url;
  $("#when").textContent = new Date(record.at).toLocaleString(HubI18n.locale(), {dateStyle:"medium", timeStyle:"short"});

  if (record.notes?.length) {
    const number = new Intl.NumberFormat(HubI18n.locale());
    $("#notes").replaceChildren(...record.notes.map(([text, n]) => {
      const p = document.createElement("p");
      p.textContent = n == null ? text : text.replace("{n}", number.format(n));
      return p;
    }));
    $("#notes").hidden = false;
  }
  if (record.parts.length > 1) {
    $("#parts").replaceChildren(...record.parts.map((_, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.dataset.index = i; b.textContent = `Image ${i + 1}`;
      b.addEventListener("click", () => { showPart(i); scrollTo({top:0}); });
      return b;
    }));
    $("#parts").hidden = false;
  }
  $("#view").prepend(shot);
  $("#tools").hidden = false;
  showPart(0);
})().catch(e => { console.error("FullShot:", e); message("This capture could not be opened."); });
