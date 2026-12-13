// CleanLink confirmation on the page: a small note at the bottom, inside a closed shadow root, gone after a
// moment or on click. The function must stay self-contained: the service worker also injects this exact
// function into tabs (chrome.scripting.executeScript), where nothing outside it exists.
globalThis.CleanLinkToast = function cleanLinkToast(title, detail) {
  const MARK = "data-cleanlink-toast";
  for (const old of document.querySelectorAll("[" + MARK + "]")) old.remove();
  const host = document.createElement("div");
  host.setAttribute(MARK, "");
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%)";
  const root = host.attachShadow({mode: "closed"});
  const style = document.createElement("style");
  style.textContent = `
    .box{display:flex;align-items:center;gap:10px;max-width:min(420px,calc(100vw - 32px));padding:10px 14px 10px 11px;
      border-radius:12px;background:#1e2227;color:#eef1f4;border:1px solid #2c3239;box-shadow:0 8px 28px #0008;cursor:pointer;
      font:13px/1.35 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;animation:in .16s ease-out}
    .icon{flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#8a9bff;color:#11152b}
    .text{display:grid;min-width:0}
    strong{font-weight:650}
    span.detail{font-size:12px;color:#9ba4af}
    .box.out{opacity:0;transform:translateY(6px);transition:opacity .18s,transform .18s}
    @keyframes in{from{opacity:0;transform:translateY(8px)}}
    @media (prefers-reduced-motion:reduce){.box{animation:none}.box.out{transition:none}}`;
  const box = document.createElement("div");
  box.className = "box";
  box.setAttribute("role", "status");
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  for (const [k, v] of Object.entries({viewBox: "0 0 24 24", width: "15", height: "15", fill: "none", stroke: "currentColor",
    "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true"})) svg.setAttribute(k, v);
  path.setAttribute("d", "M5 12.5l4.5 4.5L19 7.5");
  svg.append(path);
  const icon = document.createElement("span");
  icon.className = "icon";
  icon.append(svg);
  const text = document.createElement("span");
  text.className = "text";
  const strong = document.createElement("strong");
  strong.textContent = title;
  text.append(strong);
  if (detail) {
    const small = document.createElement("span");
    small.className = "detail";
    small.textContent = detail;
    text.append(small);
  }
  box.append(icon, text);
  root.append(style, box);
  document.documentElement.append(host);
  let timer = 0;
  const close = () => {
    clearTimeout(timer);
    box.classList.add("out");
    setTimeout(() => host.remove(), 200);
  };
  box.addEventListener("click", close);
  timer = setTimeout(close, 2600);
};
