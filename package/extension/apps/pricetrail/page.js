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
  const str = v => typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
  const brandName = b => Array.isArray(b) ? brandName(b[0]) : b && typeof b === "object" ? str(b.name) : str(b);
  // What other stores can match: GTIN/EAN, the maker's part number and the brand.
  function idsOf(p) {
    const offer = [].concat(p.offers || [])[0] || {};
    const code = ["gtin13", "gtin", "gtin12", "gtin14", "gtin8"].map(k => str(p[k]) || str(offer[k])).find(Boolean) || "";
    return {gtin:code, mpn:str(p.mpn) || str(p.model) || str(p.model?.name), brand:brandName(p.brand)};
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
      if (best) return {...best, name:typeof p.name === "string" ? p.name : "", image:firstImage(p.image), ids:idsOf(p)};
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
  // Identifiers shown as text: Amazon's detail tables, else schema.org microdata.
  function shownIds(host) {
    const ids = {};
    if (isAmazon(host)) {
      for (const r of document.querySelectorAll("#productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr, #productOverview_feature_div tr, #detailBullets_feature_div li")) {
        const cells = r.matches("tr") ? [...r.querySelectorAll("th, td")] : [...r.querySelectorAll(".a-list-item > span")];
        if (cells.length < 2) continue;
        const label = cells[0].textContent.replace(/[\s\u200e\u200f:]+/g, " ").trim(), value = cells[cells.length - 1].textContent.replace(/[\s\u200e\u200f]+/g, " ").trim();
        if (/identifica..o de com.rcio internacional|^(gtin|ean|upc)\b/i.test(label)) ids.gtin ||= value;
        else if (/^(marca|nome da marca|brand)$/i.test(label)) ids.brand ||= value;
        else if (/n.mero do modelo|n.mero da pe.a|model number|part number/i.test(label)) ids.mpn ||= value;
      }
    }
    const item = s => { const e = $(s); return e ? (e.getAttribute("content") || e.querySelector('[itemprop="name"]')?.textContent || e.textContent || "").trim().slice(0, 80) : ""; };
    ids.gtin ||= item('[itemprop="gtin13"],[itemprop="gtin"],[itemprop="gtin12"],[itemprop="gtin14"],[itemprop="gtin8"]');
    ids.mpn ||= item('[itemprop="mpn"]');
    ids.brand ||= item('[itemprop="brand"]');
    return ids;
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
    const ids = shownIds(host), ldIds = ld?.ids || {};
    for (const k of ["gtin", "mpn", "brand"]) if (ldIds[k]) ids[k] = ldIds[k];
    return {...id, ids, price:found.price, was:wasFromDom(host, found.price, ld), currency:found.currency || ld?.currency || fallback,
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
      const again = state?.product.key === data.product.key;
      state = {...data, detected:product, cmp:again ? state.cmp : null, cmpBusy:again && state.cmpBusy, archBusy:again && state.archBusy};
      if (data.dismissed) hidden.add(product.key);
      render();
      extras();
    } catch {}
  }
  // Other stores and older prices: only for a card the user can see. The service worker caches and limits both.
  function extras() {
    if (!state || !state.showCard || hidden.has(state.product.key)) return;
    const key = state.product.key, mine = () => !dead && state?.product.key === key;
    if (state.compareOn && !state.cmp && !state.cmpBusy) {
      state.cmpBusy = true; render();
      send("compare", {key}).then(c => { if (mine()) state.cmp = c || {same:[], similar:[], status:{}}; })
        .catch(() => { if (mine()) state.cmp = {failed:true, same:[], similar:[], status:{}}; })
        .finally(() => { if (mine()) { state.cmpBusy = false; render(); } });
    }
    if (state.archiveWanted && !state.archBusy) {
      state.archBusy = true; state.archiveWanted = false; render();
      send("archive", {key}).then(v => { if (mine() && v?.product) Object.assign(state, {product:v.product, stats:v.stats}); })
        .catch(() => {}).finally(() => { if (mine()) { state.archBusy = false; render(); } });
    }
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
.card{width:300px;max-height:calc(100vh - 40px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;display:grid;gap:10px;padding:12px;
  border-radius:14px;background:var(--card);border:1px solid var(--line);box-shadow:0 4px 10px #00000052,0 18px 44px #00000052;animation:in .16s ease-out}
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
.arch{display:flex;align-items:center;gap:6px;margin:-6px 0 0;font-size:12px;color:var(--muted)}
.arch svg{color:var(--amber)}
.cmp{display:grid;gap:6px;padding-top:2px}
.cmp h3{margin:4px 0 0;font-size:12px;font-weight:650;letter-spacing:.3px;text-transform:uppercase;color:var(--muted)}
.cmp .note{margin:0;font-size:12px;color:var(--muted);line-height:1.4}
.offer{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:2px 10px;padding:7px 9px;border-radius:9px;background:var(--bg);
  color:var(--ink);text-decoration:none}
.offer:hover{background:var(--raise)}
.offer:focus-visible{outline:2px solid var(--amber);outline-offset:1px}
.offer .name{grid-column:1/-1;font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.offer .meta{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px;min-width:0;font-size:12px;color:var(--muted)}
.offer .who{font-weight:650;color:var(--ink);font-size:12.5px}
.offer.sim .who{font-weight:500;color:var(--muted);font-size:12px}
.offer b{font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.diff.less{color:#6fdc9b}.diff.more{color:#ff9f88}
.wait{display:flex;align-items:center;gap:8px;margin:0;font-size:12px;color:var(--muted)}
.wait i{width:6px;height:6px;border-radius:50%;background:var(--amber);opacity:.6}
.wait.live i{animation:pulse 1s ease-in-out infinite alternate}
@keyframes pulse{from{opacity:.25}to{opacity:1}}
@keyframes in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.pill,.card,.wait.live i{animation:none}input[role=switch],input[role=switch]::after{transition:none}}`;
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
    // Prices from Internet Archive copies of the page: hollow dots.
    for (const pt of history) if (pt[3] === 1) s.append(svg("circle", {cx:x(pt[0]), cy:y(pt[1]), r:2.6, fill:"#1e2227", stroke:"currentColor", "stroke-width":1.5}));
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
    const arch = el("p", "arch"), archText = el("span"), cmp = el("div", "cmp");
    arch.append(dot(), archText);
    card.append(head, title, now, reason, flag, chartBox, source, arch, stats, cmp, follow, target, hint);
    wrap.append(pill, card);
    root.append(wrap);
    globalThis.HubI18n?.watch(root);
    ui = {wrap, pill, open, pillPrice, pillVerdict, card, store, title, big, chip, reason, flag, flagTag, flagText, chartBox, source, arch, archText, cmp, cells, toggle, target, field, cur, input, hint};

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
  function dot() { const d = svg("svg", {viewBox:"0 0 10 10", width:10, height:10, "aria-hidden":"true"}); d.append(svg("circle", {cx:5, cy:5, r:3.4, fill:"none", stroke:"currentColor", "stroke-width":1.6})); return d; }

  // ---------- Other stores ----------
  // "R$ 12,00 cheaper" / "R$ 5,00 more expensive": English templates the dictionary translates.
  function diff(price, current, c) {
    const d = Math.round((price - current) * 100) / 100;
    if (!d) return el("span", "diff", "Same price");
    return d < 0 ? el("span", "diff less", money(-d, c) + " cheaper") : el("span", "diff more", money(d, c) + " more expensive");
  }
  function offer(o, current, c, similar) {
    const a = el("a", similar ? "offer sim" : "offer"), meta = el("span", "meta");
    a.href = o.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    if (similar) { const n = verbatim("span", "name", o.title); n.title = o.title; a.append(n); }
    meta.append(verbatim("span", "who", o.storeName), diff(o.price, current, c));
    a.append(meta, verbatim("b", null, money(o.price, c)));
    return a;
  }
  function renderCompare(current, c) {
    const box = ui.cmp, r = state.cmp;
    box.hidden = !state.compareOn || !state.showCard;
    if (box.hidden) return;
    const parts = [el("h3", null, "Other stores")];
    if (!r) {
      const w = el("p", state.cmpBusy ? "wait live" : "wait"); w.append(el("i"), document.createTextNode("Looking in other stores…")); parts.push(w);
    } else {
      const answered = Object.values(r.status || {}).some(s => s === "ok" || s === "none");
      if (r.same.length) parts.push(...r.same.slice(0, 4).map(o => offer(o, current, c, false)));
      else parts.push(el("p", "note", r.failed || (!answered && Object.keys(r.status || {}).length) ? "The other stores did not answer. PriceTrail tries again the next time you open this page."
        : "Not found in other stores"));
      if (r.similar.length) {
        parts.push(el("h3", null, "Similar products"), el("p", "note", "Not the same item: check the details before you buy."));
        parts.push(...r.similar.slice(0, 3).map(o => offer(o, current, c, true)));
      }
      if (r.same.length || r.similar.length) parts.push(el("p", "note", "Prices from each store's search, Pix price when shown."));
    }
    box.replaceChildren(...parts);
  }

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
    ui.source.textContent = st ? "Prices seen by PriceTrail on this computer since " + day(st.liveSince || st.since) : "";
    const a = st?.archived;
    ui.arch.hidden = !a && !state.archBusy;
    ui.archText.textContent = state.archBusy && !a ? "Looking for older prices in the Internet Archive…" : !a ? ""
      : a.count === 1 ? `1 older price from the Internet Archive (${day(a.from)})` : `${a.count} older prices from the Internet Archive (${day(a.from)} – ${day(a.to)})`;
    renderCompare(current, c);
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
    else if (m?.op === "pricetrail.cardPref" && state) { state.showCard = m.showCard === true; render(); extras(); }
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
