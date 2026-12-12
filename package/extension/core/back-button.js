// "All apps" button for app pages opened inside the Toolbelt toolbar popup.
// Include <script src="/core/back-button.js"></script>: the button goes at the start of the first <header>.
(() => {
  "use strict";
  let inPopup = false;
  try { inPopup = chrome.extension.getViews({type:"popup"}).includes(window); } catch {}
  if (!inPopup) return; // In the side panel or in a tab, the page stays as it is.
  const style = document.createElement("style");
  style.textContent = `.hub-back{all:unset;box-sizing:border-box;display:grid;place-items:center;flex:none;width:32px;height:32px;margin-right:-2px;border-radius:9px;color:#9ba4af;cursor:pointer}
.hub-back:hover{background:#262b31;color:#eef1f4}.hub-back:focus-visible{outline:2px solid #c8f542;outline-offset:2px}
.hub-back.floating{position:fixed;top:8px;left:8px;z-index:9;background:#1e2227}
header:has(>.hub-back){padding-left:8px}`;
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "18"); svg.setAttribute("height", "18"); svg.setAttribute("aria-hidden", "true");
  for (const [x, y] of [[4, 4], [14, 4], [4, 14], [14, 14]]) {
    const r = document.createElementNS(ns, "rect");
    for (const [k, v] of Object.entries({x, y, width:6, height:6, rx:1.6, fill:"currentColor"})) r.setAttribute(k, v);
    svg.append(r);
  }
  const button = document.createElement("button");
  button.type = "button"; button.className = "hub-back"; button.title = "All apps"; button.setAttribute("aria-label", "Back to all apps");
  button.append(svg);
  button.addEventListener("click", () => { location.href = "/core/home.html?grid=1"; });
  const header = document.querySelector("header");
  if (header) header.prepend(button); else { button.classList.add("floating"); document.body.prepend(button); }
  document.head.append(style);
  // App pages load only their own dictionary; the button's text is in the core one.
  if (globalThis.HubI18n && !document.querySelector('script[src="/core/translations.js"]')) {
    const words = document.createElement("script");
    words.src = "/core/translations.js";
    document.head.append(words);
  }
})();
