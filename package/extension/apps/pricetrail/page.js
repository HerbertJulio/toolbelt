// PriceTrail page script: finds the product and price on store pages, sends them to the service worker
// and shows a small price card (shadow root, bottom-right) with the price history and the verdict.
(() => {
  "use strict";
  const APP = "pricetrail";
  if (window.top !== window) return;
  try { globalThis.__pricetrail?.teardown(); } catch {}
  let dead = false, host = null, ui = null, state = null, expanded = false, lastHref = location.href, lastSent = "";
  const timers = new Set(), hidden = new Set();
  const alive = () => !dead && !!globalThis.chrome?.runtime?.id;
  globalThis.__pricetrail = {teardown};
  const locale = () => globalThis.HubI18n?.locale() || "en-US";

  // ---------- Price parsing (the service worker keeps a copy for HTML text) ----------
  // visible: text shown on the page ("R$ 1.299" means 1299); otherwise structured data ("1.299" means 1.299).
  function parsePrice(value, visible = false) {
    if (typeof value === "number") return value > 0 && value < 1e9 ? Math.round(value * 100) / 100 : 0;
    if (typeof value !== "string") return 0;
    let s = value.replace(/&nbsp;|&#160;|\u00a0/g, " ").trim();
    if (!visible && /^\d+(\.\d+)?$/.test(s)) return parsePrice(Number(s));
    const m = /\d[\d.,]*/.exec(s);
    if (!m) return 0;
    s = m[0].replace(/[.,]+$/, "");
    const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
    if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
    else if (comma >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(/,(?=[^,]*$)/, ".").replace(/,/g, "");
    else if (dot >= 0) s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s.replace(/\.(?=[^.]*\.)/g, "");
    return parsePrice(Number(s));
  }
  const cleanCurrency = c => { const v = String(c || "").trim().toUpperCase(); return /^[A-Z]{3}$/.test(v) ? v : ""; };
  function symbolCurrency(text) {
    const s = String(text || "");
    return /R\$/.test(s) ? "BRL" : /US\$|USD/.test(s) ? "USD" : /€/.test(s) ? "EUR" : /£/.test(s) ? "GBP" : "";
  }
  const typesOf = n => (Array.isArray(n["@type"]) ? n["@type"] : [n["@type"]]).map(t => String(t || "").replace(/^https?:\/\/schema\.org\//i, ""));
  const SKIP_KEYS = new Set(["itemListElement", "isRelatedTo", "isSimilarTo", "isAccessoryOrSparePartFor", "isConsumableFor", "review", "isVariantOf"]);
  function findProducts(node, out = [], depth = 0) {
    if (!node || typeof node !== "object" || depth > 8 || out.length > 20) return out;
    if (Array.isArray(node)) { for (const n of node) findProducts(n, out, depth + 1); return out; }
    if (typesOf(node).some(t => /Product/.test(t))) { out.push(node); return out; }
    for (const [k, v] of Object.entries(node)) if (v && typeof v === "object" && !SKIP_KEYS.has(k)) findProducts(v, out, depth + 1);
    return out;
  }
  const LIST_PRICE = /ListPrice|StrikethroughPrice/i;
  // A "was" price only counts when it is above the price and not absurdly far from it.
  const sane = (was, price) => was > price * 1.005 && was < price * 10 ? was : 0;
  function offerPrices(offer, out = [], depth = 0) {
    if (!offer || typeof offer !== "object" || depth > 4) return out;
    if (Array.isArray(offer)) { for (const o of offer) offerPrices(o, out, depth + 1); return out; }
    const specs = [].concat(offer.priceSpecification || []).filter(p => p && typeof p === "object");
    const spec = specs.find(p => !LIST_PRICE.test(String(p.priceType || ""))) || specs[0];
    const list = specs.find(p => LIST_PRICE.test(String(p.priceType || "")));
    const aggregate = typesOf(offer).includes("AggregateOffer");
    const price = parsePrice(aggregate ? offer.lowPrice ?? offer.price : offer.price ?? offer.lowPrice) || parsePrice(spec?.price);
    if (price) out.push({price, currency:cleanCurrency(offer.priceCurrency || spec?.priceCurrency), was:sane(parsePrice(list?.price), price)});
    else if (offer.offers) offerPrices(offer.offers, out, depth + 1);
    return out;
  }
  const firstImage = v => typeof v === "string" ? v : Array.isArray(v) ? firstImage(v[0]) : v && typeof v === "object" ? firstImage(v.url || v.contentUrl) : "";
  // The first offer in BRL, else the first offer. Three or more different products means a listing, not a product page.
  function fromJsonLd(blocks) {
    const products = findProducts(blocks);
    if (new Set(products.map(p => String(p.name || ""))).size >= 3) return null;
    for (const p of products) {
      let offers = offerPrices(p.offers);
      if (!offers.length && p.hasVariant) offers = offerPrices([].concat(p.hasVariant).map(v => v?.offers));
      const best = offers.find(o => o.currency === "BRL") || offers[0];
      if (best) return {...best, name:typeof p.name === "string" ? p.name : "", image:firstImage(p.image)};
    }
    return null;
  }
  function parseJson(text) {
    const t = String(text || "").trim().replace(/^<!--|-->$/g, "").replace(/^\/\*<!\[CDATA\[\*\/|\/\*\]\]>\*\/$/g, "").trim();
    try { return JSON.parse(t); } catch {}
    try { return JSON.parse(t.replace(/[\u0000-\u001f]+/g, " ")); } catch { return null; }
  }
  const isAmazon = h => /(^|\.)amazon\.[a-z.]+$/.test(h);
  const isMercadoLivre = h => /(^|\.)mercadoli[vb]re\.[a-z.]+$/.test(h);
  const isKabum = h => /(^|\.)kabum\.com\.br$/.test(h);

  // ---------- Product detection on the page ----------
  const $ = s => document.querySelector(s);
  const content = s => $(s)?.getAttribute("content") || "";
  function absolute(v) {
    if (!v) return "";
    try { const u = new URL(v, location.href); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; }
  }
  function siteFromDom(host) {
    if (isAmazon(host)) {
      for (const sel of [".priceToPay .a-offscreen", "#corePrice_feature_div .a-offscreen", "#apex_desktop .a-offscreen"]) {
        const t = $(sel)?.textContent || "", price = parsePrice(t, true);
        if (price) return {price, currency:symbolCurrency(t)};
      }
      const whole = $(".priceToPay .a-price-whole, #corePrice_feature_div .a-price-whole"), fraction = whole?.parentElement?.querySelector(".a-price-fraction");
      if (whole) {
        const w = whole.textContent.trim(), sep = /[.,]$/.test(w) ? w.slice(-1) : ",";
        const price = parsePrice(w.replace(/[.,]$/, "") + (fraction ? sep + fraction.textContent.trim() : ""), true);
        if (price) return {price, currency:symbolCurrency(whole.parentElement?.textContent)};
      }
    }
    if (isMercadoLivre(host)) {
      const price = parsePrice(content('meta[itemprop="price"]'));
      if (price) return {price, currency:"BRL"};
      const box = $(".ui-pdp-price__second-line"), f = box?.querySelector(".andes-money-amount__fraction"), c = box?.querySelector(".andes-money-amount__cents");
      const value = f && parsePrice(f.textContent.trim() + (c ? "," + c.textContent.trim().padEnd(2, "0") : ""), true);
      if (value) return {price:value, currency:"BRL"};
    }
    return null;
  }
  // The "was" price the store shows next to the price: list price in JSON-LD, store markup or the original_price meta.
  function wasFromDom(host, price, ld) {
    const shown = s => parsePrice($(s)?.textContent || "", true), found = [ld?.was || 0];
    if (isAmazon(host)) found.push(shown(".basisPrice .a-offscreen"), shown('#corePriceDisplay_desktop_feature_div .a-text-price[data-a-strike="true"] .a-offscreen'));
    if (isMercadoLivre(host)) {
      const box = $(".ui-pdp-price__original-value"), f = box?.querySelector(".andes-money-amount__fraction"), c = box?.querySelector(".andes-money-amount__cents");
      if (f) found.push(parsePrice(f.textContent.trim() + (c ? "," + c.textContent.trim().padEnd(2, "0") : ""), true));
    }
    if (isKabum(host)) {
      for (const m of ($("#__NEXT_DATA__")?.textContent || "").matchAll(/"oldPrice":([\d.]+),"priceWithDiscount":([\d.]+)/g)) {
        if (parsePrice(Number(m[2])) === price) found.push(parsePrice(Number(m[1])));
      }
    }
    found.push(parsePrice(content('meta[property="product:original_price:amount"]')));
    // Store platforms with a known "was" price element: Magalu, VTEX, Magento, WooCommerce.
    for (const s of ['[data-testid="price-original"]', ".vtex-product-price-1-x-listPriceValue", ".product-info-main .old-price .price", ".summary .price del .amount"]) found.push(shown(s));
    return found.map(v => sane(v, price)).find(Boolean) || 0;
  }
  function microdata() {
    if (document.querySelectorAll('[itemtype*="schema.org/Product"]').length > 2) return null;
    const el = $('[itemtype*="schema.org/Product"] [itemprop="price"]') || $('[itemprop="price"]');
    if (!el) return null;
    const attr = el.getAttribute("content"), price = attr != null ? parsePrice(attr) : parsePrice(el.textContent, true);
    const cur = $('[itemprop="priceCurrency"]');
    return price ? {price, currency:cleanCurrency(cur?.getAttribute("content") || cur?.textContent) || symbolCurrency(el.textContent)} : null;
  }
  function metaPrice() {
    for (const base of ["product:price", "og:price"]) {
      const price = parsePrice(content(`meta[property="${base}:amount"],meta[name="${base}:amount"]`));
      if (price) return {price, currency:cleanCurrency(content(`meta[property="${base}:currency"],meta[name="${base}:currency"]`))};
    }
    return null;
  }
  // Key: Amazon ASIN, Mercado Livre item id, else the canonical address (host + path, no query).
  function identity(host) {
    const here = new URL(location.href), urls = [absolute($('link[rel="canonical"]')?.getAttribute("href")), absolute(content('meta[property="og:url"]'))]
      .filter(Boolean).map(u => new URL(u));
    const bare = host.replace(/^www\./, "");
    if (isAmazon(host)) for (const u of [here, ...urls]) {
      const m = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?#]|$)/i.exec(u.pathname);
      if (m) return {key:"amazon:" + bare + ":" + m[1].toUpperCase(), url:here.origin + "/dp/" + m[1].toUpperCase()};
    }
    if (isMercadoLivre(host)) for (const u of [here, ...urls]) {
      const m = /MLB-?(\d{6,})/i.exec(u.pathname);
      if (m) return {key:"mlb:MLB" + m[1], url:here.origin + here.pathname};
    }
    const pick = urls.find(u => u.pathname.replace(/\/+$/, "")) || here;
    const url = pick.hostname === here.hostname ? pick : here;
    return {key:pick.hostname.toLowerCase() + pick.pathname.replace(/\/+$/, ""), url:url.origin + url.pathname + url.search};
  }
  function detect() {
    const host = location.hostname.toLowerCase();
    const blocks = [];
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) { const v = parseJson(s.textContent); if (v) blocks.push(v); }
    const ld = fromJsonLd(blocks), special = isAmazon(host) || isMercadoLivre(host);
    const found = (special && siteFromDom(host)) || ld || microdata() || metaPrice() || (!special && siteFromDom(host));
    if (!found) return null;
    const id = identity(host);
    const fallback = /\.br$/.test(host) || /^pt/i.test(document.documentElement.lang) ? "BRL" : "USD";
    return {...id, price:found.price, was:wasFromDom(host, found.price, ld), currency:found.currency || ld?.currency || fallback,
      title:(ld?.name || content('meta[property="og:title"]') || document.title || "").replace(/\s+/g, " ").trim().slice(0, 300),
      image:absolute(ld?.image) || absolute(content('meta[property="og:image"]')), store:host.replace(/^www\./, "")};
  }

  // ---------- Talking to the service worker ----------
  async function send(op, extra = {}) {
    if (!alive()) { teardown(); throw Error("PriceTrail was reloaded."); }
    const r = await chrome.runtime.sendMessage({op:APP + "." + op, ...extra});
    if (!r?.ok) throw Error(r?.error || "PriceTrail did not respond.");
    return r.data;
  }
  async function run() {
    if (!alive()) { teardown(); return; }
    const product = detect();
    if (!product) return;
    const sig = product.key + "|" + product.price + "|" + product.was;
    if (sig === lastSent) return;
    lastSent = sig;
    try {
      const data = await send("seen", {product});
      if (!data?.product || dead) return;
      state = {...data, detected:product};
      if (data.dismissed) hidden.add(product.key);
      render();
    } catch {}
  }
  function later(fn, ms) { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); }
  function clearLater() { for (const t of timers) clearTimeout(t); timers.clear(); }
  // Single-page stores change the address without a reload: check it every 2 s.
  const poll = setInterval(() => {
    if (!alive()) { teardown(); return; }
    if (location.href === lastHref) return;
    lastHref = location.href; lastSent = ""; state = null; expanded = false; clearLater();
    if (host) host.style.setProperty("display", "none", "important");
    for (const ms of [1500, 4000, 8000]) later(run, ms);
  }, 2000);

  // ---------- Formatting ----------
  const formats = new Map();
  function fmt(kind, options) {
    const id = locale() + kind + JSON.stringify(options);
    if (!formats.has(id)) formats.set(id, kind === "date" ? new Intl.DateTimeFormat(locale(), options) : new Intl.NumberFormat(locale(), options));
    return formats.get(id);
  }
  function money(v, currency) {
    try { return fmt("n", {style:"currency", currency}).format(v); } catch { return currency + " " + Number(v).toFixed(2); }
  }
  function symbol(currency) {
    try { return fmt("n", {style:"currency", currency}).formatToParts(0).find(p => p.type === "currency")?.value || currency; } catch { return currency; }
  }
  const plain = v => fmt("n", {minimumFractionDigits:2, maximumFractionDigits:2}).format(v);
  function day(t) {
    const d = new Date(t), year = d.getFullYear() !== new Date().getFullYear();
    return fmt("date", year ? {day:"numeric", month:"short", year:"numeric"} : {day:"numeric", month:"short"}).format(d);
  }
  // English sentence with its values; HubI18n.watch translates it on screen.
  const reasonText = r => r ? r.text.replace("{pct}", r.pct != null ? fmt("n", {}).format(r.pct) : "").replace("{date}", r.date ? day(r.date) : "") : "";
  // Discount sentences: {date} is a day, every other placeholder a price ("17 de nov." before a period keeps one period).
  const fillPrices = (d, c) => d.text.replace(/\{(\w+)\}/g, (all, k) => k === "date" ? day(d.date) : money(d[k], c)).replace(/\.\.(?=\s|$)/g, ".");
  const VERDICTS = {good:"Good price", normal:"Normal price", high:"High price", tracking:"Tracking"};

  // ---------- Card ----------
  const CSS = `
:host{all:initial}
.pt{--bg:#15181c;--card:#1e2227;--raise:#262b31;--line:#2c3239;--ink:#eef1f4;--muted:#9ba4af;--amber:#ffb547;--amber-ink:#12160b;--v:#9ba4af;
  font:13px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;color:var(--ink);-webkit-font-smoothing:antialiased;text-align:left}
.pt *{box-sizing:border-box}
.pt[data-verdict=good]{--v:#6fdc9b}.pt[data-verdict=normal]{--v:#c3cad2}.pt[data-verdict=high]{--v:#ff9f88}
[hidden]{display:none!important}
button,input{font:inherit;color:inherit}
button{all:unset;box-sizing:border-box;cursor:pointer}
button:focus-visible,input:focus-visible{outline:2px solid var(--amber);outline-offset:2px}
svg{display:block;flex:none}
.logo{display:grid;place-items:center;width:22px;height:22px;border-radius:7px;background:var(--amber);color:var(--amber-ink);flex:none}
.pill{display:flex;align-items:center;gap:2px;height:38px;padding:0 5px 0 5px;border-radius:999px;background:var(--bg);border:1px solid var(--line);
  box-shadow:0 2px 6px #00000052,0 10px 28px #00000040;animation:in .18s ease-out}
.open{display:flex;align-items:center;gap:8px;height:28px;padding:0 8px 0 3px;border-radius:999px;white-space:nowrap}
.open b{font-weight:700;font-variant-numeric:tabular-nums}
.open .sep{color:var(--muted)}
.open .verdict{color:var(--v);font-weight:600}
.x{display:grid;place-items:center;width:26px;height:26px;border-radius:50%;color:var(--muted)}
.x:hover,.close:hover{background:var(--raise);color:var(--ink)}
.card{width:300px;display:grid;gap:10px;padding:12px;border-radius:14px;background:var(--card);border:1px solid var(--line);
  box-shadow:0 4px 10px #00000052,0 18px 44px #00000052;animation:in .16s ease-out}
.head{display:flex;align-items:center;gap:8px}
.head strong{font-size:13px;font-weight:700;letter-spacing:-.1px}
.head .store{flex:1;min-width:0;color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.close{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;color:var(--muted)}
.title{margin:0;font-size:12.5px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.now{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.big{font-size:22px;font-weight:750;letter-spacing:-.4px;font-variant-numeric:tabular-nums}
.chip{font-size:11.5px;font-weight:650;padding:3px 9px;border-radius:99px;color:var(--v);background:color-mix(in srgb,var(--v) 14%,transparent)}
.reason{margin:-6px 0 0;font-size:12px;color:var(--muted)}
.chart{width:100%;height:auto;color:var(--amber)}
.chart text{font:10.5px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;fill:var(--muted)}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:0}
.stats div{display:grid;align-content:start;gap:1px;padding:7px 8px;border-radius:9px;background:var(--bg);min-width:0}
.stats dt{font-size:11px;color:var(--muted)}
.stats dd{margin:0;font-size:12.5px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.stats small{display:block;font-size:10.5px;font-weight:500;color:var(--muted)}
.follow{display:flex;align-items:center;gap:10px;padding-top:2px;cursor:pointer}
.follow span{flex:1;font-weight:600;font-size:12.5px}
input[role=switch]{appearance:none;flex:none;position:relative;width:38px;height:22px;margin:0;border-radius:99px;background:#3a414a;cursor:pointer;transition:background .15s}
input[role=switch]::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#c3cad2;transition:transform .15s,background .15s}
input[role=switch]:checked{background:var(--amber)}
input[role=switch]:checked::after{transform:translateX(16px);background:var(--amber-ink)}
.target{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12.5px;color:var(--muted)}
.field{display:flex;align-items:center;gap:4px;width:140px;height:32px;padding:0 10px;border-radius:9px;background:var(--raise);border:1px solid var(--line)}
.field:focus-within{border-color:var(--amber)}
.field.bad{border-color:#ff9f88}
.field span{color:var(--muted)}
.field input{all:unset;flex:1;min-width:0;color:var(--ink);font-variant-numeric:tabular-nums}
.field input::placeholder{color:#6b737d}
.hint{margin:-4px 0 0;font-size:11.5px;color:var(--muted)}
.source{margin:-6px 0 0;font-size:11px;color:var(--muted)}
.flag{display:grid;gap:3px;padding:8px 10px;border-radius:9px;background:#ffb5471a;border:1px solid #ffb54740;font-size:12px;line-height:1.4}
.flag b{color:var(--amber);font-weight:650}
.hint.bad{color:#ff9f88}
@keyframes in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.pill,.card{animation:none}input[role=switch],input[role=switch]::after{transition:none}}`;
  const NS = "http://www.w3.org/2000/svg";
  const ICONS = {logo:"M5 7l5.5 5.5 3-3L19 15M19 10.5V15h-4.5M5 19h14", x:"M7 7l10 10M17 7 7 17", down:"M6 9l6 6 6-6"};
  function svg(tag, attrs = {}) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
  function icon(name, size = 16) {
    const s = svg("svg", {viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":name === "logo" ? 2.6 : 2,
      "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"});
    s.append(svg("path", {d:ICONS[name]}));
    return s;
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
  function button(cls, title, iconName) {
    const b = el("button", cls); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.append(icon(iconName, 16)); return b;
  }

  // Step line of the history (a price holds until the next point), lowest/highest on the right, first/last date below.
  function chart(history, currency) {
    const W = 276, H = 96, L = 2, R = W - 62, T = 8, B = 70;
    const s = svg("svg", {class:"chart", viewBox:`0 0 ${W} ${H}`, role:"img", "aria-label":"Price history"});
    if (!history?.length) return s;
    const t0 = history[0][0], t1 = history[history.length - 1][0];
    let lo = Infinity, hi = -Infinity;
    for (const [, p] of history) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
    const x = t => t1 === t0 ? R : L + (t - t0) / (t1 - t0) * (R - L);
    const y = p => hi === lo ? (T + B) / 2 : T + (hi - p) / (hi - lo) * (B - T);
    let d = `M${L} ${y(history[0][1]).toFixed(1)}`;
    for (const [t, p] of history.slice(1)) d += `H${x(t).toFixed(1)}V${y(p).toFixed(1)}`;
    if (t1 === t0) d += `H${R}`;
    const grid = [hi, lo].filter((v, i) => i === 0 || v !== hi);
    for (const v of grid) {
      s.append(svg("line", {x1:L, x2:R, y1:y(v), y2:y(v), stroke:"#2c3239", "stroke-dasharray":"3 3"}));
      const label = svg("text", {x:R + 6, y:y(v) + 3.5, translate:"no"}); label.textContent = money(v, currency); s.append(label);
    }
    s.append(svg("path", {d:d + `V${B}H${L}Z`, fill:"currentColor", "fill-opacity":".12", stroke:"none"}));
    s.append(svg("path", {d, fill:"none", stroke:"currentColor", "stroke-width":2, "stroke-linejoin":"round"}));
    const last = history[history.length - 1];
    s.append(svg("circle", {cx:x(last[0]), cy:y(last[1]), r:3.5, fill:"currentColor", stroke:"#1e2227", "stroke-width":2}));
    const dates = [[L, "start", t0]];
    if (t1 !== t0 && day(t1) !== day(t0)) dates.push([R, "end", t1]);
    for (const [px, anchor, t] of dates) {
      const label = svg("text", {x:px, y:H - 6, "text-anchor":anchor, translate:"no"}); label.textContent = day(t); s.append(label);
    }
    return s;
  }

  function build() {
    host = document.createElement("div");
    host.style.cssText = "all:initial!important;position:fixed!important;right:18px!important;bottom:18px!important;z-index:2147483647!important;display:block!important;";
    const root = host.attachShadow({mode:"closed"}), sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet];
    const wrap = el("div", "pt");
    const logo = () => { const l = el("span", "logo"); l.append(icon("logo", 15)); return l; };
    // Pill
    const pill = el("div", "pill"), open = el("button", "open"), x = button("x", "Hide for this page", "x");
    open.type = "button"; open.title = "Show price history"; open.setAttribute("aria-expanded", "false");
    const pillPrice = el("b"); pillPrice.translate = false;
    const pillVerdict = el("span", "verdict");
    open.append(logo(), pillPrice, el("span", "sep", "·"), pillVerdict);
    pill.append(open, x);
    // Card
    const card = el("section", "card"); card.setAttribute("aria-label", "PriceTrail");
    const head = el("div", "head"), store = verbatim("span", "store"), close = button("close", "Close", "down");
    head.append(logo(), el("strong", null, "PriceTrail"), store, close);
    const title = verbatim("p", "title"), now = el("div", "now"), big = verbatim("span", "big"), chip = el("span", "chip");
    now.append(big, chip);
    const reason = el("p", "reason"), chartBox = el("div"), source = el("p", "source");
    const flag = el("div", "flag"), flagTag = el("b"), flagText = el("span");
    flag.append(flagTag, flagText);
    const stats = el("dl", "stats"), cells = {};
    for (const [k, label] of [["lowest", "Lowest"], ["average", "Average"], ["highest", "Highest"]]) {
      const d = el("div"), dd = el("dd"); dd.translate = false; d.append(el("dt", null, label), dd); stats.append(d); cells[k] = dd;
    }
    const follow = el("label", "follow"), toggle = el("input");
    toggle.type = "checkbox"; toggle.setAttribute("role", "switch");
    follow.append(el("span", null, "Notify me when the price drops"), toggle);
    const target = el("label", "target"), field = el("span", "field"), cur = verbatim("span", null, ""), input = el("input");
    input.type = "text"; input.inputMode = "decimal"; input.autocomplete = "off"; input.setAttribute("aria-label", "Target price");
    field.append(cur, input);
    target.append(el("span", null, "Only below"), field);
    const hint = el("p", "hint");
    card.append(head, title, now, reason, flag, chartBox, source, stats, follow, target, hint);
    wrap.append(pill, card);
    root.append(wrap);
    globalThis.HubI18n?.watch(root);
    ui = {wrap, pill, open, pillPrice, pillVerdict, card, store, title, big, chip, reason, flag, flagTag, flagText, chartBox, source, cells, toggle, target, field, cur, input, hint};

    open.addEventListener("click", () => { expanded = true; render(); close.focus(); });
    close.addEventListener("click", () => { expanded = false; render(); open.focus(); });
    card.addEventListener("keydown", e => { if (e.key === "Escape") { expanded = false; render(); open.focus(); } });
    x.addEventListener("click", () => {
      if (!state) return;
      hidden.add(state.product.key);
      render();
      send("dismiss", {key:state.product.key}).catch(() => {});
    });
    toggle.addEventListener("change", () => saveWatch(toggle.checked));
    input.addEventListener("change", () => saveWatch(true));
    input.addEventListener("keydown", e => { if (e.key === "Enter") input.blur(); });
    document.documentElement.append(host);
  }
  async function saveWatch(on) {
    if (!state) return;
    const raw = ui.input.value.trim(), target = on && raw ? parsePrice(raw, true) : null;
    if (on && raw && !target) { ui.field.classList.add("bad"); hint("Type a valid price.", true); return; }
    ui.field.classList.remove("bad");
    try {
      const data = await send("watch", {key:state.product.key, on, target});
      state = {...state, ...data};
      render();
    } catch (e) { hint(e.message, true); }
  }
  function hint(text, bad = false) { ui.hint.textContent = text; ui.hint.className = bad ? "hint bad" : "hint"; ui.hint.hidden = !text; }

  function render() {
    if (dead) return;
    if (!state || !state.showCard || hidden.has(state.product.key)) { if (host) host.style.setProperty("display", "none", "important"); return; }
    if (!host) build();
    host.style.setProperty("display", "block", "important");
    const {product:p, stats:st} = state, c = p.currency, verdict = st?.verdict || "tracking";
    ui.wrap.dataset.verdict = verdict;
    ui.pill.hidden = expanded; ui.card.hidden = !expanded;
    ui.open.setAttribute("aria-expanded", String(expanded));
    const current = st ? st.current : state.detected.price;
    ui.pillPrice.textContent = money(current, c);
    ui.pillVerdict.textContent = VERDICTS[verdict];
    if (!expanded) return;
    ui.store.textContent = p.store;
    ui.title.textContent = p.title;
    ui.big.textContent = money(current, c);
    ui.chip.textContent = VERDICTS[verdict];
    ui.reason.textContent = reasonText(st?.reason);
    const d = st?.discount;
    ui.flag.hidden = !d;
    if (d) { ui.flagTag.textContent = d.tag; ui.flagTag.hidden = !d.tag; ui.flagText.textContent = fillPrices(d, c); }
    ui.chartBox.replaceChildren(chart(p.history, c));
    ui.source.textContent = st ? "Prices seen by PriceTrail on this computer since " + day(st.since) : "";
    for (const [k, at] of [["lowest", "lowestAt"], ["average", ""], ["highest", "highestAt"]]) {
      ui.cells[k].replaceChildren(money(st ? st[k] : current, c));
      if (at && st) ui.cells[k].append(el("small", null, day(st[at])));
    }
    const w = p.watch;
    ui.toggle.checked = !!w;
    ui.target.hidden = !w;
    ui.cur.textContent = symbol(c);
    ui.input.placeholder = plain(current);
    if (!ui.input.matches(":focus")) ui.input.value = w?.target ? plain(w.target) : "";
    ui.field.classList.remove("bad");
    hint(w ? "PriceTrail checks the price every few hours and notifies you when it drops." : "");
  }

  function onMessage(m, sender) {
    if (dead || sender.id !== chrome.runtime.id) return;
    if (m?.op === "hub.disable" && m.app === APP) teardown();
    else if (m?.op === "pricetrail.cardPref" && state) { state.showCard = m.showCard === true; render(); }
  }
  chrome.runtime.onMessage.addListener(onMessage);
  const offLanguage = globalThis.HubI18n?.onChange(() => { formats.clear(); render(); });

  function teardown() {
    if (dead) return;
    dead = true;
    clearInterval(poll); clearLater();
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    try { offLanguage?.(); } catch {}
    host?.remove(); host = null; ui = null; state = null;
    if (globalThis.__pricetrail?.teardown === teardown) delete globalThis.__pricetrail;
  }

  run();
  // Some stores add their product data after the page loads.
  later(() => { if (!state) { lastSent = ""; run(); } }, 2500);
})();
