// PriceTrail service worker code: stores the price history of product pages, works out a verdict
// (high / normal / good price) and checks followed products on an alarm, with a notification when the price drops.
// When a product page is opened it also compares other stores (compare.js) and loads older prices from the Internet Archive.
importScripts("/apps/pricetrail/compare.js");
(() => {
  "use strict";
  const APP = "pricetrail", INDEX = "pricetrail/index", ITEM = "pricetrail/p/", OLD = "pricetrail/products";
  const PREFS = "pricetrail/prefs", DISMISSED = "pricetrail/dismissed", CMP = "pricetrail/cmp/", BACKOFF = "pricetrail/backoff";
  const {STORES, query, pick, gtin} = PriceTrailCompare;
  const ALARM = "pricetrail-check", HOUR = 36e5, DAY = 864e5;
  const MAX_POINTS = 365, MAX_PRODUCTS = 300, CHECK_EVERY = [60, 180, 360, 720, 1440];
  const local = chrome.storage.local;
  const comparing = new Map(), archiving = new Map(); // product key -> running job
  const BLOCKED = "The store blocked the automatic check. Open the product page to update the price.";
  const NO_PRICE = "The price was not found on the product page. Open it to update the price.";
  const OTHER_CURRENCY = "The store showed the price in another currency. Open the product page to update the price.";
  const OFFLINE = "The store did not respond. PriceTrail will try again later.";

  // ---------- Price parsing (same rules as page.js, on HTML text: there is no DOM here) ----------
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
  // A "was" price only counts when it is above the price and not absurdly far from it.
  const sane = (was, price) => was > price * 1.005 && was < price * 10 ? was : 0;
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
  // The first offer in BRL, else the first offer. Three or more different products means a listing, not a product page.
  function fromJsonLd(blocks) {
    const products = findProducts(blocks);
    if (new Set(products.map(p => String(p.name || ""))).size >= 3) return null;
    for (const p of products) {
      let offers = offerPrices(p.offers);
      // A product group without its own offer: the first variant with one.
      if (!offers.length && p.hasVariant) offers = offerPrices([].concat(p.hasVariant).map(v => v?.offers));
      const best = offers.find(o => o.currency === "BRL") || offers[0];
      if (best) return {...best, name:typeof p.name === "string" ? p.name : ""};
    }
    return null;
  }
  function parseJson(text) {
    const t = String(text || "").trim().replace(/^<!--|-->$/g, "").replace(/^\/\*<!\[CDATA\[\*\/|\/\*\]\]>\*\/$/g, "").trim();
    try { return JSON.parse(t); } catch {}
    try { return JSON.parse(t.replace(/[\u0000-\u001f]+/g, " ")); } catch { return null; }
  }
  const ENTITIES = {amp:"&", lt:"<", gt:">", quot:'"', apos:"'", nbsp:"\u00a0"};
  const decode = s => String(s).replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, e) => e[0] === "#"
    ? String.fromCodePoint(parseInt(e[1].toLowerCase() === "x" ? e.slice(2) : e.slice(1), e[1].toLowerCase() === "x" ? 16 : 10) || 32)
    : ENTITIES[e.toLowerCase()] ?? all);
  function attrs(tag) {
    const out = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? "");
    return out;
  }
  const isAmazon = host => /(^|\.)amazon\.[a-z.]+$/.test(host);
  const isMercadoLivre = host => /(^|\.)mercadoli[vb]re\.[a-z.]+$/.test(host);
  const isKabum = host => /(^|\.)kabum\.com\.br$/.test(host);
  const hostOf = url => { try { return new URL(url).hostname.toLowerCase(); } catch { return ""; } };
  // Mercado Livre money block: fraction + cents after a marker class.
  function andesAmount(html, marker) {
    const i = html.indexOf(marker);
    if (i < 0) return 0;
    const part = html.slice(i, i + 4000), f = /andes-money-amount__fraction[^>]*>([\d.,]+)</.exec(part);
    if (!f) return 0;
    // Cents belong to this amount only: stop at the next amount or at the end of a struck-out price.
    const rest = part.slice(f.index + f[0].length, f.index + 600), end = rest.search(/andes-money-amount__fraction|<\/s>/);
    const c = /andes-money-amount__cents[^>]*>(\d{1,2})</.exec(end < 0 ? rest : rest.slice(0, end));
    return parsePrice(f[1] + (c ? "," + c[1].padEnd(2, "0") : ""), true);
  }
  function siteFromHtml(html, host) {
    if (isAmazon(host)) {
      for (const re of [/class="[^"]*\bpriceToPay\b/, /id="corePrice_feature_div"/, /id="apex_desktop"/]) {
        const i = html.search(re);
        if (i < 0) continue;
        const part = html.slice(i, i + 8000), m = /class="a-offscreen"[^>]*>([^<]+)</.exec(part);
        const text = m && decode(m[1]), price = text && parsePrice(text, true);
        if (price) return {price, currency:symbolCurrency(text)};
        // The hidden price is sometimes filled in by the store's script: read the visible whole and fraction.
        const w = /a-price-symbol">([^<]*)<\/span><span class="a-price-whole">([\d.,]+)(?:<span class="a-price-decimal">([.,])<\/span>)?<\/span><span class="a-price-fraction">(\d+)</.exec(part);
        const value = w && parsePrice(w[2].replace(/[.,]$/, "") + (w[3] || ",") + w[4], true);
        if (value) return {price:value, currency:symbolCurrency(w[1])};
      }
    }
    if (isMercadoLivre(host)) {
      const meta = /<meta\b[^>]*itemprop=["']price["'][^>]*>/i.exec(html), price = meta && parsePrice(attrs(meta[0]).content);
      if (price) return {price, currency:"BRL"};
      const value = andesAmount(html, "ui-pdp-price__second-line");
      if (value) return {price:value, currency:"BRL"};
    }
    return null;
  }
  // The "was" price the store shows next to the price: list price in JSON-LD, store markup or the original_price meta.
  function wasFromHtml(html, host, price, ld) {
    const found = [ld?.was || 0];
    if (isAmazon(host)) {
      const m = /class="[^"]*\bbasisPrice\b[\s\S]{0,800}?class="a-offscreen"[^>]*>([^<]+)</.exec(html);
      if (m) found.push(parsePrice(decode(m[1]), true));
    }
    if (isMercadoLivre(host)) found.push(andesAmount(html, "ui-pdp-price__original-value"));
    if (isKabum(host)) {
      for (const m of html.matchAll(/"oldPrice":([\d.]+),"priceWithDiscount":([\d.]+)/g)) if (parsePrice(Number(m[2])) === price) found.push(parsePrice(Number(m[1])));
    }
    const meta = /<meta\b[^>]*product:original_price:amount[^>]*>/i.exec(html);
    if (meta) found.push(parsePrice(attrs(meta[0]).content));
    return found.map(v => sane(v, price)).find(Boolean) || 0;
  }
  function priceOnly(html, host, ld) {
    const site = siteFromHtml(html, host);
    if (site) return site;
    if (ld) return {price:ld.price, currency:ld.currency};
    const listing = (html.match(/itemtype=["']?https?:\/\/schema\.org\/Product\b/gi) || []).length > 2;
    if (!listing) {
      const tag = /<[a-z][^>]*\bitemprop\s*=\s*["']?price["']?[^>]*>([^<]*)/i.exec(html);
      if (tag) {
        const a = attrs(tag[0]), price = a.content != null ? parsePrice(a.content) : parsePrice(decode(tag[1]), true);
        const cur = /<[a-z][^>]*\bitemprop\s*=\s*["']?priceCurrency["']?[^>]*>/i.exec(html);
        if (price) return {price, currency:cleanCurrency(cur && attrs(cur[0]).content) || symbolCurrency(tag[1])};
      }
    }
    const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map(m => attrs(m[0]));
    const meta = name => metas.find(a => (a.property || a.name) === name)?.content;
    for (const base of ["product:price", "og:price"]) {
      const price = parsePrice(meta(base + ":amount"));
      if (price) return {price, currency:cleanCurrency(meta(base + ":currency"))};
    }
    return null;
  }
  // {price, currency, was} from a product page's HTML, or null. currency is "" when the page does not say; was is 0 when absent.
  function priceFromHtml(html, url) {
    const host = hostOf(url), blocks = [];
    for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
      const v = parseJson(m[1]);
      if (v) blocks.push(v);
    }
    const ld = fromJsonLd(blocks), found = priceOnly(html, host, ld);
    return found && {...found, was:wasFromHtml(html, host, found.price, ld)};
  }
  const looksBlocked = html => /captcha|robot check|are you a robot|not a robot|automated access|unusual traffic|access denied|perimeterx|px-captcha|cf-chl|challenge-platform|suspicious-traffic|account-verification/i.test(html);

  // ---------- History, verdict and discount check ----------
  // Points are [time, price] or [time, price, was] when the store showed a "was" price.
  // Points from Internet Archive copies of the page are [time, price, was or 0, 1].
  const archived = pt => pt[3] === 1;
  // Over the cap, every other point of the oldest half goes, keeping that half's lowest and highest points.
  function thin(h) {
    const half = Math.floor(h.length / 2);
    let lo = 0, hi = 0;
    for (let i = 0; i < half; i++) { if (h[i][1] < h[lo][1]) lo = i; if (h[i][1] > h[hi][1]) hi = i; }
    const kept = h.slice(0, half).filter((p, i) => i % 2 === 0 || i === lo || i === hi);
    h.splice(0, half, ...kept);
  }
  // A point is added when the price changed or 6 hours passed; a new "was" price updates the last point.
  function addPoint(p, price, now, was = 0) {
    const h = p.history, last = h[h.length - 1];
    if (last && !archived(last) && last[1] === price && now - last[0] < 6 * HOUR) {
      if ((last[2] || 0) === was) return false;
      if (was) last[2] = was; else last.length = 2;
      return true;
    }
    h.push(was ? [now, price, was] : [now, price]);
    if (h.length > MAX_POINTS) thin(h);
    return true;
  }
  // Facts only, from our own history, when the store shows a "was" price now.
  function discountCheck(h) {
    const last = h[h.length - 1], current = last[1], was = last[2] || 0;
    if (!was || was <= current) return null;
    let max = 0;
    for (const pt of h) max = Math.max(max, pt[1]);
    if (last[0] - h[0][0] >= 14 * DAY && was > max) {
      const text = h.some(archived) ? "The 'was' price ({was}) never appeared in the price history since {date}, Internet Archive copies included. Highest seen: {max}."
        : "The 'was' price ({was}) never appeared in your history since {date}. Highest seen: {max}.";
      return {tag:"Discount looks inflated", text, was, date:h[0][0], max};
    }
    // The latest rise (2% or more) of the last 30 days that the current price only undoes.
    for (let i = h.length - 2; i >= 1; i--) {
      if (last[0] - h[i][0] > 30 * DAY) break;
      const before = h[i - 1][1];
      if (h[i][1] < before * 1.02) continue;
      let peak = 0;
      for (let j = i; j < h.length - 1; j++) peak = Math.max(peak, h[j][1]);
      if (current >= before && current < peak) {
        return {tag:"", text:"The price went up on {date} and came back down: this 'discount' only brings it back to {price}.", date:h[i][0], price:before};
      }
    }
    return null;
  }
  // Reasons are English templates; the page and the popup fill in pct (number), date (time) and prices in the user's format.
  function stats(p) {
    const h = p?.history || [];
    if (!h.length) return null;
    let lo = h[0], hi = h[0], sum = 0;
    for (const pt of h) { if (pt[1] <= lo[1]) lo = pt; if (pt[1] > hi[1]) hi = pt; sum += pt[1]; }
    const first = h[0], last = h[h.length - 1], current = last[1], average = Math.round(sum / h.length * 100) / 100;
    const vsLowest = (current - lo[1]) / lo[1], pct = v => Math.max(1, Math.round(v * 100));
    let verdict, reason;
    if (h.length < 3 || last[0] - first[0] < 2 * DAY) { verdict = "tracking"; reason = {text:"Tracking since {date}", date:first[0]}; }
    else if (current <= lo[1] * 1.02) {
      verdict = "good";
      reason = current <= lo[1] ? {text:"Lowest price seen since {date}", date:first[0]} : {text:"{pct}% above the lowest price seen", pct:pct(vsLowest)};
    }
    else if (current >= average * 1.1) { verdict = "high"; reason = {text:"{pct}% above the average price", pct:pct(current / average - 1)}; }
    else { verdict = "normal"; reason = {text:"{pct}% above the lowest price seen", pct:pct(vsLowest)}; }
    // Where the points come from: this computer since liveSince, and the Internet Archive between from and to.
    const old = h.filter(archived), liveSince = h.find(pt => !archived(pt))?.[0] || first[0];
    return {points:h.length, current, currentAt:last[0], was:last[2] || 0, lowest:lo[1], lowestAt:lo[0], highest:hi[1], highestAt:hi[0], average,
      changeVsLowest:Math.round(vsLowest * 1000) / 1000, since:first[0], liveSince, verdict, reason, discount:discountCheck(h),
      archived:old.length ? {count:old.length, from:old[0][0], to:old[old.length - 1][0]} : null};
  }

  // ---------- Storage: a small index plus one key per product, writes in a queue ----------
  // "pricetrail/index" {key: {title, price, currency, followed, updated}} is what the list needs;
  // "pricetrail/p/<key>" holds the product with its history. Small writes keep storage.onChanged cheap for open tabs.
  const itemKey = k => ITEM + k;
  const entry = p => ({title:p.title, price:p.history[p.history.length - 1]?.[1] || 0, currency:p.currency, followed:!!p.watch, updated:p.lastSeen});
  // The first versions kept every product in one key: split it once.
  async function migrate() {
    const old = (await local.get(OLD))[OLD];
    if (!old || typeof old !== "object") return;
    const index = (await local.get(INDEX))[INDEX] || {}, set = {};
    for (const p of Object.values(old)) {
      if (!p?.key || typeof p.key !== "string" || !Array.isArray(p.history)) continue;
      set[itemKey(p.key)] = p;
      index[p.key] = entry(p);
    }
    set[INDEX] = index;
    await local.set(set);
    await local.remove(OLD);
  }
  const migrated = migrate().catch(e => console.error("PriceTrail: storage migration failed.", e));
  let index = null, queue = Promise.resolve();
  async function loadIndex() {
    await migrated;
    if (!index) index = (await local.get(INDEX))[INDEX] || {};
    return index;
  }
  async function getProducts(keys) {
    await migrated;
    if (!keys.length) return [];
    const v = await local.get(keys.map(itemKey));
    return keys.map(k => v[itemKey(k)]).filter(Boolean);
  }
  const getProduct = async key => key ? (await getProducts([key]))[0] || null : null;
  // fn(tx) reads with tx.get, saves with tx.put and deletes with tx.drop; only what changed is written.
  function change(fn) {
    const run = queue.then(async () => {
      const idx = await loadIndex(), puts = new Map(), drops = new Set();
      let indexChanged = false;
      const tx = {
        index:idx,
        get: async k => puts.get(k) || (drops.has(k) ? null : getProduct(k)),
        put(p) {
          puts.set(p.key, p); drops.delete(p.key);
          const e = entry(p);
          if (JSON.stringify(idx[p.key]) !== JSON.stringify(e)) { idx[p.key] = e; indexChanged = true; }
        },
        drop(k) { puts.delete(k); drops.add(k); if (idx[k]) { delete idx[k]; indexChanged = true; } }
      };
      try {
        const out = await fn(tx), set = {};
        for (const [k, p] of puts) set[itemKey(k)] = p;
        if (indexChanged) set[INDEX] = idx;
        if (Object.keys(set).length) await local.set(set);
        if (drops.size) await local.remove([...drops].flatMap(k => [itemKey(k), CMP + k]));
        return out;
      } catch (e) { index = null; throw e; } // reload the index from storage next time
    });
    queue = run.catch(() => {});
    return run;
  }
  function trim(tx) {
    const keys = Object.keys(tx.index);
    if (keys.length <= MAX_PRODUCTS) return;
    const old = keys.filter(k => !tx.index[k].followed).sort((a, b) => tx.index[a].updated - tx.index[b].updated);
    for (const k of old.slice(0, keys.length - MAX_PRODUCTS)) tx.drop(k);
  }
  // Mercado Livre refuses automatic checks; other stores count as blocking after 3 blocked checks in a row.
  const blocksChecks = p => p.key.startsWith("mlb:") || isMercadoLivre(hostOf(p.url)) || (p.blocked || 0) >= 3;
  const view = p => p && {product:p, stats:stats(p), blockedStore:blocksChecks(p), archiving:archiving.has(p.key)};

  // compare: look the product up in other stores; storesOff: stores the user turned off; archive: Internet Archive lookups.
  let prefs = null;
  const STORE_IDS = STORES.map(s => s.id);
  const cleanPrefs = (v = {}) => ({checkEvery:CHECK_EVERY.includes(v.checkEvery) ? v.checkEvery : 180, showCard:v.showCard !== false,
    compare:v.compare !== false, storesOff:Array.isArray(v.storesOff) ? STORE_IDS.filter(id => v.storesOff.includes(id)) : [], archive:v.archive !== false});
  async function getPrefs() {
    if (!prefs) prefs = cleanPrefs((await local.get(PREFS))[PREFS]);
    return prefs;
  }

  // ---------- Products seen by the page script ----------
  function httpUrl(v, max = 2000) {
    if (typeof v !== "string" || v.length > max) return "";
    try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; }
  }
  const text = (v, max) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
  function cleanProduct(p) {
    if (!p || typeof p !== "object") return null;
    const key = text(p.key, 300), url = httpUrl(p.url), price = parsePrice(Number(p.price));
    if (!key || !url || !price) return null;
    const host = new URL(url).hostname.replace(/^www\./, "");
    const ids = {}, raw = p.ids && typeof p.ids === "object" ? p.ids : {};
    for (const [k, v] of [["gtin", gtin(raw.gtin)], ["mpn", text(raw.mpn, 60)], ["brand", text(raw.brand, 60)]]) if (v) ids[k] = v;
    return {key, url, price, was:sane(parsePrice(Number(p.was)), price), title:text(p.title, 300) || host, image:httpUrl(p.image),
      store:text(p.store, 100) || host, currency:cleanCurrency(p.currency) || "BRL", ids};
  }
  async function seen(raw, tabId) {
    const d = cleanProduct(raw);
    if (!d) throw Error("Invalid product.");
    const now = Date.now();
    const record = await change(async tx => {
      let p = await tx.get(d.key);
      const fresh = !p;
      if (!p) p = {key:d.key, url:d.url, title:d.title, image:d.image, store:d.store, currency:d.currency,
        firstSeen:now, lastSeen:now, history:[], watch:null, checkedAt:0, checkError:"", blocked:0, skipUntil:0};
      // The page shows a new currency: the old history no longer compares.
      if (p.currency !== d.currency) { p.currency = d.currency; p.history = []; }
      const ids = Object.keys(d.ids).length ? d.ids : p.ids || {};
      const meta = p.url !== d.url || p.title !== d.title || (d.image && p.image !== d.image) || p.store !== d.store || JSON.stringify(ids) !== JSON.stringify(p.ids || {});
      Object.assign(p, {url:d.url, title:d.title, store:d.store, image:d.image || p.image, ids});
      const changed = addPoint(p, d.price, now, d.was);
      if (changed) p.checkError = "";
      // Fewer writes: nothing changed but the time, and it was recent.
      if (!fresh && !changed && !meta && now - p.lastSeen < HOUR) return p;
      p.lastSeen = now;
      tx.put(p);
      if (fresh) trim(tx);
      return p;
    });
    const dismissed = (await chrome.storage.session.get(DISMISSED))[DISMISSED]?.[tabId] || [];
    const pr = await getPrefs();
    return {...view(record), showCard:pr.showCard, dismissed:dismissed.includes(d.key), compareOn:pr.compare && record.currency === "BRL",
      archiveWanted:archiveWanted(record, pr)};
  }
  async function dismiss(key, tabId) {
    const all = (await chrome.storage.session.get(DISMISSED))[DISMISSED] || {};
    all[tabId] = [...new Set([...(all[tabId] || []), text(key, 300)])].slice(-50);
    await chrome.storage.session.set({[DISMISSED]:all});
    return {};
  }

  // ---------- Following and automatic checks ----------
  function cleanTarget(v) {
    if (v == null || v === "") return null;
    const n = parsePrice(Number(v));
    if (!n) throw Error("Type a valid target price.");
    return n;
  }
  async function watch(key, on, target) {
    const t = on ? cleanTarget(target) : null;
    return change(async tx => {
      const p = await tx.get(key);
      if (!p) throw Error("This product is no longer in the history.");
      p.watch = on ? {since:p.watch?.since || Date.now(), target:t, lastNotified:p.watch?.lastNotified ?? null} : null;
      tx.put(p);
      return view(p);
    });
  }

  async function fetchPage(url) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(url, {credentials:"omit", cache:"no-store", redirect:"follow", signal:ctl.signal,
        headers:{Accept:"text/html,application/xhtml+xml"}});
      return {status:r.status, html:await r.text()};
    } finally { clearTimeout(timer); }
  }
  const money = (v, currency) => {
    try { return new Intl.NumberFormat(HubI18n.locale(), {style:"currency", currency}).format(v); }
    catch { return currency + " " + v.toFixed(2); }
  };
  function notifyDrop(p, before, after) {
    const title = p.title.length > 60 ? p.title.slice(0, 57).trimEnd() + "…" : p.title;
    chrome.notifications.create(APP + "/" + p.key, {
      type:"basic", iconUrl:Hub.url("apps/pricetrail/icon-128.png"), priority:1,
      title:HubI18n.t("Price dropped: {title}", {title}),
      message:HubI18n.t("{before} → {after} at {store}", {before:money(before, p.currency), after:money(after, p.currency), store:p.store})
    }, () => void chrome.runtime.lastError);
  }
  async function checkOne(key) {
    const p = await getProduct(key);
    if (!p) throw Error("This product is no longer in the history.");
    let found = null, error = "";
    try {
      const r = await fetchPage(p.url);
      found = r.status < 400 ? priceFromHtml(r.html, p.url) : null;
      if (!found) error = [401, 403, 429, 503].includes(r.status) || looksBlocked(r.html) ? BLOCKED : NO_PRICE;
      else if (found.currency && found.currency !== p.currency) { found = null; error = OTHER_CURRENCY; }
    } catch { error = OFFLINE; }
    let drop = null;
    const out = await change(async tx => {
      const q = await tx.get(key);
      if (!q) return null;
      const now = Date.now();
      q.checkedAt = now;
      q.checkError = error;
      // After 3 blocked checks in a row, leave the store alone for 24 hours.
      q.blocked = error === BLOCKED ? (q.blocked || 0) + 1 : 0;
      q.skipUntil = q.blocked >= 3 ? now + DAY : 0;
      if (found) {
        const before = q.history[q.history.length - 1]?.[1], price = found.price, w = q.watch;
        addPoint(q, price, now, found.was);
        if (w && before != null && price < before && (w.target == null || price <= w.target) && (w.lastNotified == null || price < w.lastNotified)) {
          w.lastNotified = price;
          drop = [before, price];
        }
      }
      tx.put(q);
      return view(q);
    });
    if (out && drop) notifyDrop(out.product, ...drop);
    return out;
  }
  let running = false;
  async function checkFollowed() {
    if (running) return {checked:0, failed:0, skipped:0, busy:true};
    running = true;
    let checked = 0, failed = 0, skipped = 0;
    try {
      const idx = await loadIndex(), now = Date.now();
      const products = await getProducts(Object.keys(idx).filter(k => idx[k].followed));
      let first = true;
      for (const p of products) {
        if (!Hub.isEnabled(APP)) break;
        if ((p.skipUntil || 0) > now) { skipped++; continue; }
        if (!first) await new Promise(r => setTimeout(r, 2000 + Math.random() * 2000));
        first = false;
        const r = await checkOne(p.key).catch(() => null);
        if (r?.product.checkError) failed++; else if (r) checked++;
      }
    } finally { running = false; if (!comparing.size && !archiving.size) Hub.idle(); }
    return {checked, failed, skipped};
  }
  async function scheduleChecks(restart = false) {
    const every = (await getPrefs()).checkEvery, alarm = await chrome.alarms.get(ALARM);
    if (!restart && alarm?.periodInMinutes === every) return;
    await chrome.alarms.create(ALARM, {delayInMinutes:every, periodInMinutes:every});
  }
  async function savePrefs(value) {
    const before = await getPrefs();
    prefs = cleanPrefs({...before, ...(value && typeof value === "object" ? value : {})});
    await local.set({[PREFS]:prefs});
    if (prefs.checkEvery !== before.checkEvery && Hub.isEnabled(APP)) await scheduleChecks(true);
    if (prefs.showCard !== before.showCard) {
      for (const tab of await chrome.tabs.query({url:["http://*/*", "https://*/*"]}).catch(() => [])) {
        chrome.tabs.sendMessage(tab.id, {op:"pricetrail.cardPref", showCard:prefs.showCard}).catch(() => {});
      }
    }
    return prefs;
  }
  async function list() {
    const idx = await loadIndex(), keys = Object.keys(idx), byRecent = (a, b) => idx[b].updated - idx[a].updated;
    const followed = keys.filter(k => idx[k].followed).sort(byRecent);
    const recent = keys.filter(k => !idx[k].followed).sort(byRecent).slice(0, 50);
    const products = await getProducts([...followed, ...recent]);
    return {products:products.map(view), total:keys.length, followed:followed.length, prefs:await getPrefs()};
  }
  // Removes every product, including keys the index may have lost track of, and the store comparisons.
  function clearAll() {
    return change(async tx => {
      for (const k of Object.keys(tx.index)) tx.drop(k);
      const all = Object.keys(await local.get(null));
      for (const k of all.filter(k => k.startsWith(ITEM))) tx.drop(k.slice(ITEM.length));
      await local.remove([BACKOFF, ...all.filter(k => k.startsWith(CMP))]);
      return {};
    });
  }
  // Long jobs keep the core from reloading the extension (it waits for settle) and, with an extension call every
  // 20 s, keep the service worker from stopping while it waits on a slow server.
  let keepalive = 0;
  const hold = () => { if (!keepalive) keepalive = setInterval(() => { chrome.runtime.getPlatformInfo().catch(() => {}); }, 20000); };
  const settle = () => {
    if (comparing.size || archiving.size) return;
    clearInterval(keepalive); keepalive = 0;
    if (!running) Hub.idle();
  };

  // ---------- Other stores (only when a product page is opened, never from the alarm) ----------
  // One search per store and product every 6 hours, 3 stores at a time, 8 s each. A store that refuses or shows a
  // captcha is left alone for 24 hours. The search words go only to the stores themselves.
  const CMP_TTL = 6 * HOUR, STORE_NAMES = Object.fromEntries(STORES.map(s => [s.id, s.name]));
  async function fetchText(url, cookies, ms) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, {credentials:cookies ? "include" : "omit", cache:"no-store", redirect:"follow", signal:ctl.signal,
        headers:{Accept:"text/html,application/json;q=0.9,*/*;q=0.8"}});
      return {status:r.status, url:r.url, text:await r.text()};
    } finally { clearTimeout(timer); }
  }
  async function searchStore(store, words, code) {
    // A store that needs cookies is only asked once the user has been to it in this browser.
    if (store.cookies && !(await chrome.cookies.getAll({domain:store.host}).catch(() => [])).length) return {status:"visit"};
    try {
      const r = await fetchText(store.url(words, store.byGtin ? code : ""), store.cookies, 8000);
      const list = r.status < 400 ? store.parse(r.text) : null;
      if (list) return {status:list.length ? "ok" : "none", list};
      // Refused, a captcha, or a bot check page (Akamai "bm-verify", Cloudflare) instead of results.
      const blocked = [401, 403, 429, 503].includes(r.status) || looksBlocked(r.text) || /verification|captcha|challenge/i.test(r.url)
        || /bm-verify|\/_sec\/verify|akam-logo|akamai-bot|challenge/i.test(r.text.slice(0, 20000));
      return {status:blocked ? "blocked" : "error"};
    } catch { return {status:"error"}; }
  }
  // The rows the page and the popup show: store names added, stores the user turned off left out.
  function shown(c, pr) {
    if (!c) return null;
    const on = r => !pr.storesOff.includes(r.store), named = r => ({...r, storeName:STORE_NAMES[r.store] || r.store});
    return {...c, same:c.same.filter(on).map(named), similar:c.similar.filter(on).map(named)};
  }
  async function cachedCompare(key) {
    const c = (await local.get(CMP + key))[CMP + key];
    return c && Date.now() - c.at < CMP_TTL ? c : null;
  }
  async function compare(key) {
    const pr = await getPrefs();
    if (!pr.compare) throw Error("Store comparison is turned off.");
    const cached = await cachedCompare(key);
    if (cached) return shown(cached, pr);
    if (!comparing.has(key)) { hold(); comparing.set(key, runCompare(key, pr).finally(() => { comparing.delete(key); settle(); })); }
    return shown(await comparing.get(key), pr);
  }
  async function runCompare(key, pr) {
    const p = await getProduct(key);
    if (!p) throw Error("This product is no longer in the history.");
    if (p.currency !== "BRL") return {at:Date.now(), same:[], similar:[], status:{}};
    const now = Date.now(), host = hostOf(p.url), backoff = (await local.get(BACKOFF))[BACKOFF] || {};
    const todo = STORES.filter(s => !pr.storesOff.includes(s.id) && !host.endsWith(s.host));
    const words = query(p.title, p.ids?.brand), status = {}, found = {};
    let next = 0, blocked = false;
    const worker = async () => {
      while (next < todo.length) {
        const s = todo[next++];
        if ((backoff[s.id] || 0) > now) { status[s.id] = "paused"; continue; }
        const r = await searchStore(s, words, p.ids?.gtin);
        status[s.id] = r.status;
        if (r.list) found[s.id] = r.list;
        if (r.status === "blocked") { backoff[s.id] = Date.now() + DAY; blocked = true; }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (blocked) await local.set({[BACKOFF]:Object.fromEntries(Object.entries(backoff).filter(([, t]) => t > Date.now()))});
    const price = p.history[p.history.length - 1][1];
    const out = {at:Date.now(), query:words, price, status,
      ...pick({title:p.title, price, brand:p.ids?.brand, gtin:p.ids?.gtin, mpn:p.ids?.mpn, url:p.url}, found)};
    // Kept for 6 hours when at least one store answered; otherwise the next visit tries again.
    if (Object.values(status).some(s => s === "ok" || s === "none") && await getProduct(key)) await local.set({[CMP + key]:out});
    return out;
  }

  // ---------- Older prices from the Internet Archive ----------
  // Once per product, when it has little history: at most one copy of the page per week and 24 copies in all,
  // one request at a time with a pause in between. Points are marked as archived (see addPoint).
  // Copies from the last year only: older prices would skew the verdict.
  const ARCHIVE_MAX = 24, ARCHIVE_SPAN = 365 * DAY, WEEK = 7 * DAY, WAYBACK = "https://web.archive.org";
  function archiveWanted(p, pr) {
    if (!pr.archive || archiving.has(p.key)) return false;
    if (p.archive && !(p.archive.error && Date.now() - p.archive.at > DAY)) return false;
    const live = p.history.filter(pt => !archived(pt));
    return live.length < 10 || Date.now() - (live[0]?.[0] || 0) < 30 * DAY;
  }
  // The address prefix the archive is asked for, and the test that a saved address is this product's page.
  function archiveTarget(url) {
    const u = new URL(url), bare = h => h.replace(/^www\./, "");
    let path = u.pathname.replace(/\/+$/, "");
    if (isKabum(u.hostname)) path = /^\/produto\/\d+/.exec(path)?.[0] || path;
    if (isAmazon(u.hostname)) path = "/dp/" + (/\/dp\/([A-Z0-9]{10})/.exec(path)?.[1] || "");
    return {prefix:u.hostname + path, match(original) {
      try { const o = new URL(original); return bare(o.hostname) === bare(u.hostname) && (o.pathname.replace(/\/+$/, "") === path || o.pathname.startsWith(path + "/")); }
      catch { return false; }
    }};
  }
  const stamp = ts => { const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/.exec(ts); return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : 0; };
  // The newest copy of each week, then at most 24 spread evenly from the oldest to the newest.
  function sampleCopies(rows, match, since = 0) {
    const weeks = new Map();
    for (const [ts, original] of rows) {
      const t = stamp(String(ts)), w = Math.floor(t / WEEK);
      if (t >= since && t && match(original) && !(weeks.get(w)?.t > t)) weeks.set(w, {t, ts, original});
    }
    const all = [...weeks.values()].sort((a, b) => a.t - b.t);
    return all.length <= ARCHIVE_MAX ? all : Array.from({length:ARCHIVE_MAX}, (_, i) => all[Math.round(i * (all.length - 1) / (ARCHIVE_MAX - 1))]);
  }
  // Adds archived points in time order, skipping any within 12 hours of a point already there.
  function mergeArchived(h, points) {
    for (const [t, price, was] of points) if (!h.some(pt => Math.abs(pt[0] - t) < 12 * HOUR)) h.push([t, price, was || 0, 1]);
    h.sort((a, b) => a[0] - b[0]);
    while (h.length > MAX_POINTS) thin(h);
  }
  async function archive(key, force = false) {
    const p = await getProduct(key);
    if (!p) throw Error("This product is no longer in the history.");
    const pr = await getPrefs();
    if (force ? !pr.archive || archiving.has(key) || (p.archive && !p.archive.error) : !archiveWanted(p, pr)) return archiving.get(key) || view(p);
    hold();
    archiving.set(key, runArchive(p).finally(() => { archiving.delete(key); settle(); }));
    return archiving.get(key);
  }
  // The archive is sometimes "temporarily offline" (502-504): one more try after a pause.
  async function wayback(url, ms) {
    let r = await fetchText(url, false, ms);
    if ([502, 503, 504].includes(r.status)) { await new Promise(ok => setTimeout(ok, 8000)); r = await fetchText(url, false, ms); }
    return r;
  }
  async function runArchive(p) {
    const pause = () => new Promise(r => setTimeout(r, 1200 + Math.random() * 600));
    const target = archiveTarget(p.url), current = p.history[p.history.length - 1][1];
    const save = (points, done) => change(async tx => {
      const q = await tx.get(p.key);
      if (!q) return null;
      if (points.length) mergeArchived(q.history, points);
      if (done) q.archive = done;
      tx.put(q);
      return view(q);
    });
    let rows;
    try {
      const r = await wayback(`${WAYBACK}/cdx/search/cdx?url=${encodeURIComponent(target.prefix)}&matchType=prefix&output=json`
        + "&filter=statuscode:200&fl=timestamp,original&collapse=timestamp:8&limit=5000&from="
        + new Date(Date.now() - ARCHIVE_SPAN).toISOString().slice(0, 10).replace(/-/g, ""), 90000); // the index can take a minute
      if (r.status !== 200) return save([], {at:Date.now(), error:true, status:r.status});
      rows = (JSON.parse(r.text || "[]") || []).slice(1); // the first row is the header
    } catch { return save([], {at:Date.now(), error:true}); }
    const copies = sampleCopies(rows, target.match, Date.now() - ARCHIVE_SPAN);
    let points = [], found = 0, tried = 0, error = false;
    for (const c of copies) {
      if (!Hub.isEnabled(APP)) { error = true; break; }
      await pause();
      tried++;
      try {
        const r = await wayback(`${WAYBACK}/web/${c.ts}id_/${c.original}`, 30000);
        if (r.status === 429 || r.status >= 500) { error = true; break; }
        const f = r.status === 200 ? priceFromHtml(r.text, c.original) : null;
        // Same currency and a believable price only: an old page may show something else entirely.
        if (f && (!f.currency || f.currency === p.currency) && f.price > current / 4 && f.price < current * 4) { points.push([c.t, f.price, f.was]); found++; }
      } catch { error = true; break; }
      if (points.length >= 6) { await save(points); points = []; }
    }
    const times = copies.map(c => c.t);
    return save(points, error && tried < copies.length ? {at:Date.now(), error:true, found}
      : {at:Date.now(), found, tried, from:times[0] || 0, to:times[times.length - 1] || 0});
  }

  // ---------- Messages ----------
  const PAGE_OPS = ["seen", "get", "watch", "dismiss", "compare", "archive"];
  const POPUP_OPS = ["list", "get", "watch", "remove", "checkNow", "prefs", "clear", "compare", "archive"];
  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;
    const op = m.op.slice(APP.length + 1);
    const ours = s.id === chrome.runtime.id;
    const popup = ours && String(s.url || "").startsWith(chrome.runtime.getURL("apps/" + APP + "/"));
    const page = ours && !popup && !!s.tab && /^https?:/i.test(String(s.url || ""));
    if (!(popup ? POPUP_OPS : page ? PAGE_OPS : []).includes(op)) { respond({ok:false, error:"Request refused."}); return; }
    if (!Hub.isEnabled(APP)) { respond({ok:false, error:"PriceTrail is turned off."}); return; }
    const key = text(m.key, 300);
    let action;
    if (op === "seen") action = seen(m.product, s.tab.id);
    else if (op === "dismiss") action = dismiss(key, s.tab.id);
    else if (op === "get") action = Promise.all([getProduct(key), getPrefs(), cachedCompare(key)])
      .then(([p, pr, c]) => ({...view(p), prefs:pr, comparison:pr.compare ? shown(c, pr) : null, comparing:comparing.has(key)}));
    else if (op === "compare") action = compare(key);
    else if (op === "archive") action = archive(key, popup);
    else if (op === "watch") action = watch(key, m.on === true, m.target);
    else if (op === "list") action = list();
    else if (op === "remove") action = change(tx => { tx.drop(key); return {}; });
    else if (op === "checkNow") action = key ? checkOne(key) : checkFollowed();
    else if (op === "prefs") action = savePrefs(m.value);
    else if (op === "clear") action = clearAll();
    action.then(data => respond({ok:true, data:data ?? null}), e => respond({ok:false, error:e?.message || "Something went wrong."}));
    return true;
  });

  chrome.alarms.onAlarm.addListener(a => {
    if (a.name !== ALARM || !Hub.isEnabled(APP)) return;
    void checkFollowed();
  });
  chrome.notifications.onClicked.addListener(id => {
    if (!id.startsWith(APP + "/") || !Hub.isEnabled(APP)) return;
    chrome.notifications.clear(id);
    void getProduct(id.slice(APP.length + 1)).then(p => { if (p) chrome.tabs.create({url:p.url}); });
  });
  chrome.tabs.onRemoved.addListener(tabId => {
    void chrome.storage.session.get(DISMISSED).then(v => {
      const all = v[DISMISSED];
      if (!all?.[tabId]) return;
      delete all[tabId];
      return chrome.storage.session.set({[DISMISSED]:all});
    }).catch(() => {});
  });

  Hub.register(APP, {
    enable: () => scheduleChecks(),
    disable: () => chrome.alarms.clear(ALARM),
    busy: () => running || comparing.size > 0 || archiving.size > 0
  });
  void Hub.ready.then(() => { if (Hub.isEnabled(APP)) return scheduleChecks(); }).catch(() => {});
})();
