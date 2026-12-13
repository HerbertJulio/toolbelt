// PriceTrail store comparison: looks the product of the current page up in other Brazilian stores, using only each
// store's own public search page, and tells the same product apart from similar ones. No chrome APIs here: the
// service worker does the fetching, the timeouts and the back-off. Each store is a small adapter, so a broken one fails alone.
(() => {
  "use strict";

  // ---------- Text ----------
  const fold = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const compact = s => fold(s).replace(/[^a-z0-9]/g, "");
  // Matcher data: words of store titles that say nothing about the product.
  const STOP = new Set(("de da do das dos e em com para por sem a o as os um uma no na nos nas ao the and for with of x " +
    "novo nova original oficial lacrado garantia nacional envio imediato pronta entrega promocao oferta frete gratis cor " +
    "preto preta branco branca azul vermelho vermelha verde rosa cinza prata dourado grafite lilas roxo amarelo black white silver").split(" "));
  const USED = /\b(usad[oa]|seminov[oa]|recondicionad[oa]|vitrine|open ?box|outlet|refurbished|mostruario|reembalad[oa])\b/;
  const UNIT = /^\d+(?:[.,]\d+)?(?:gb|tb|mb|w|hz|mhz|ghz|mm|cm|m|pol|mah|mp|v|kg|g|ml|l|bits?|p|k|x|fps|ms|nm|rpm|db|pcs|un)$/;
  const CAPACITY = /^\d+(?:gb|tb)$/;
  const SPEC = /^(?:g?ddr|lpddr|pcie|usb|hdmi|wifi|ip|dp|bt)\d|^\d+g$|^[2458]k$|^\d{3,4}p$/;
  // Chip and product families: "RTX 4060" or "i5" name many products, never one.
  const FAMILY = /^(?:rtx|gtx|rx|gt|arc|hd|i[3579]|r[3579]|ryzen|core|ps|xbox)\d/;
  const ASIN = /^b0[a-z0-9]{8}$/;
  // Matcher data: words that name a spec ("Tela 6.7", "RAM 8GB"), never a model.
  const SPEC_WORDS = new Set("ram memoria tela camera cam polegadas pol bateria processador armazenamento selfie chip dual tripla".split(" "));
  const VARIANTS = new Set(["ti", "super", "xt", "xtx", "pro", "max", "plus", "ultra", "mini", "lite", "fe", "se", "slim", "digital", "neo"]);
  const KINDS = {celular:"smartphone", smartphones:"smartphone", gpu:"placa", vga:"placa", computador:"pc", desktop:"pc",
    headset:"fone", fones:"fone", headphone:"fone", notebooks:"notebook", laptop:"notebook", televisor:"tv", televisao:"tv"};
  const NO_BRAND = /^(nao informad[oa]|nao disponivel|generic[oa]|outr[oa]s|sem marca|marca propria)$/;
  const count = (s, re) => (s.match(re) || []).length;
  // A store's own part number: "912-V516-012", "SM-S921B", "HVG580".
  const isPart = (c, word) => !FAMILY.test(c) && ((c.length >= 6 && count(c, /[a-z]/g) >= 2 && count(c, /\d/g) >= 2)
    || (word.includes("-") && c.length >= 7 && count(c, /\d/g) >= 3));

  // What a title says: words, part numbers, model families, capacities, variant words and the kind of item.
  function describe(title, brand = "", mpn = "") {
    // "Super AMOLED" is a screen, not a "Super" model.
    const text = fold(title).replace(/\bsuper (?=amoled|retina|oled)/g, ""), b = NO_BRAND.test(fold(brand).trim()) ? "" : compact(brand);
    const tokens = new Set(), parts = new Set(), family = new Set(), capacity = new Set(), variants = new Set(), kind = [];
    let prev = "";
    for (const word of text.split(/[\s,;|()[\]{}"'“”‘’!?:*]+/)) {
      const c = word.replace(/[^a-z0-9]/g, ""), pieces = word.split(/[^a-z0-9]+/).filter(Boolean);
      if (word.length > 1 && word.endsWith("+")) variants.add("plus");
      if (!c) { prev = ""; continue; }
      for (const p of pieces) { if (!STOP.has(p)) tokens.add(p); if (VARIANTS.has(p)) variants.add(p); }
      if (/[a-z]/.test(c) && /\d/.test(c) && !ASIN.test(c)) {
        tokens.add(c);
        if (CAPACITY.test(c)) capacity.add(c);
        else if (!UNIT.test(c) && !SPEC.test(c)) (isPart(c, word) ? parts : family).add(c);
      }
      // "RTX 4060" and "256 GB" written as two words.
      if (/^\d+$/.test(prev) && /^(gb|tb)$/.test(c)) capacity.add(prev + c);
      else if (/^[a-z]{1,6}$/.test(prev) && !STOP.has(prev) && !SPEC_WORDS.has(prev) && /^\d+[a-z]*$/.test(word) && !UNIT.test(c) && !CAPACITY.test(c)) {
        const joined = prev + c;
        tokens.add(joined);
        if (!SPEC.test(joined)) family.add(joined);
      }
      if (kind.length < 2 && /^[a-z]{2,}$/.test(c) && !STOP.has(c) && !VARIANTS.has(c) && (!b || !b.includes(c))) kind.push(KINDS[c] || c);
      prev = pieces.length === 1 ? c : "";
    }
    const m = compact(mpn);
    if (m.length >= 4 && /\d/.test(m) && /[a-z]/.test(m) && !ASIN.test(m)) { parts.add(m); tokens.add(m); }
    return {tokens, parts, family, capacity, variants, kind, brand:b, flat:compact(text + " " + mpn), used:USED.test(text)};
  }
  const jaccard = (a, b) => { let n = 0; for (const t of a) if (b.has(t)) n++; return n / Math.max(1, a.size + b.size - n); };
  const subset = (a, b) => [...a].every(t => b.has(t));
  const sameSet = (a, b) => a.size === b.size && subset(a, b);
  const hasBrand = (d, brand) => brand && (d.brand === brand || d.tokens.has(brand) || (brand.length > 3 && d.flat.includes(brand)));
  // GTIN-8/12/13/14 with a valid check digit, as 14 digits.
  function gtin(v) {
    const s = String(v ?? "").replace(/\D/g, "");
    if (![8, 12, 13, 14].includes(s.length) || /^0+$/.test(s)) return "";
    const d = s.padStart(14, "0");
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(d[i]) * (i % 2 ? 1 : 3);
    return (10 - sum % 10) % 10 === Number(d[13]) ? d : "";
  }

  // "same" (the same product), "similar" (same kind of item at about the same price) or "".
  // When in doubt it is "similar", never "same".
  function relation(page, cand, price) {
    if (cand.d.used || !cand.price) return "";
    const ratio = cand.price / price, p = page.d, c = cand.d;
    const brand = p.brand ? hasBrand(c, p.brand) : !!c.brand && hasBrand(p, c.brand);
    const conflict = !sameSet(p.variants, c.variants) || (p.capacity.size && c.capacity.size && !subset(p.capacity, c.capacity) && !subset(c.capacity, p.capacity));
    if (page.gtin && cand.gtin) { if (page.gtin === cand.gtin && ratio > 0.4 && ratio < 2.5) return "same"; }
    else if (brand && !conflict && ratio >= 0.5 && ratio <= 2) {
      const shared = [...p.parts].some(x => c.tokens.has(x) || (x.length >= 7 && c.flat.includes(x)));
      if (shared) return "same";
      // No shared part number: only the same family and nearly the same words, and no other part number on either side.
      if (!(p.parts.size && c.parts.size) && p.family.size && sameSet(p.family, c.family) && jaccard(p.tokens, c.tokens) >= 0.6) return "same";
    }
    const kind = p.kind.length && c.kind.length && (c.kind.includes(p.kind[0]) || p.kind.includes(c.kind[0]));
    if (ratio >= 0.8 && ratio <= 1.2 && kind && jaccard(p.tokens, c.tokens) >= 0.2) return "similar";
    return "";
  }

  // page: {title, price, brand, gtin, mpn, url}; found: {storeId: [candidates]}.
  // Returns the cheapest same product per store and up to 4 similar ones (2 per store at most), best match first.
  function pick(page, found) {
    const pg = {d:describe(page.title, page.brand, page.mpn), gtin:gtin(page.gtin)};
    const same = [], similar = [];
    for (const [store, list] of Object.entries(found)) {
      let best = null;
      const near = [];
      for (const raw of list || []) {
        if (!raw?.title || !raw.url || !(raw.price > 0) || raw.available === false || raw.url === page.url) continue;
        const cand = {...raw, gtin:gtin(raw.gtin), d:describe(raw.title, raw.brand, raw.mpn)};
        const r = relation(pg, cand, page.price);
        if (r === "same" && (!best || cand.price < best.price)) best = cand;
        else if (r === "similar") near.push({cand, score:jaccard(pg.d.tokens, cand.d.tokens) + (subset(pg.d.family, cand.d.family) && pg.d.family.size ? 0.15 : 0)});
      }
      if (best) same.push(out(store, best, best.gtin && best.gtin === pg.gtin ? "gtin" : "model"));
      near.sort((a, b) => b.score - a.score);
      for (const n of near.slice(0, 2)) if (n.cand.url !== best?.url) similar.push({...out(store, n.cand, ""), score:Math.round(n.score * 100) / 100});
    }
    same.sort((a, b) => a.price - b.price);
    similar.sort((a, b) => b.score - a.score);
    return {same, similar:similar.slice(0, 4).sort((a, b) => a.price - b.price)};
  }
  const out = (store, c, how) => ({store, title:String(c.title).replace(/\s+/g, " ").trim().slice(0, 200), price:c.price, url:c.url,
    image:/^https:\/\//.test(c.image || "") ? c.image : "", ...(how ? {how} : {})});

  // Search words: the start of the title (before the first comma or dash), brand first, no sizes or specs, 6 words at most.
  function query(title, brand = "") {
    const t = String(title || "").replace(/\s+/g, " ").trim();
    const head = t.split(/\s*(?:,(?!\d)|\||\(|–)\s*|\s+-\s+/)[0];
    const source = head.split(" ").length >= 3 ? head : t;
    const words = [], seen = new Set();
    for (const w of source.split(" ")) {
      const c = compact(w);
      if (!c || STOP.has(c) || SPEC_WORDS.has(c) || UNIT.test(c) || CAPACITY.test(c) || SPEC.test(c) || ASIN.test(c) || USED.test(fold(w))
        || /^\d+[.,]\d/.test(w) || seen.has(c)) continue;
      seen.add(c);
      words.push(w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+]+$/gu, ""));
    }
    const b = NO_BRAND.test(fold(brand).trim()) ? "" : String(brand).trim(), at = words.findIndex(w => compact(w) === compact(b));
    if (b && (at < 0 || at > 5)) { if (at > 5) words.splice(at, 1); words.unshift(b); }
    return words.slice(0, 6).join(" ");
  }

  // ---------- Store adapters ----------
  // url(query, gtin) builds the search address; parse(text) returns candidates {title, price, url, brand, gtin, mpn,
  // available, image}, [] when the store found nothing, or null when the answer is not the page we expected.
  // price is the lowest price the store shows (Pix or cash price when it has one).
  const json = text => { try { return JSON.parse(text); } catch { return null; } };
  const num = v => { const n = Number(v); return n > 0 && n < 1e8 ? Math.round(n * 100) / 100 : 0; };
  const brl = s => num(String(s || "").replace(/[^\d,]/g, "").replace(",", "."));
  const NAMED = {amp:"&", lt:"<", gt:">", quot:'"', apos:"'", nbsp:" ", aacute:"á", agrave:"à", acirc:"â", atilde:"ã", eacute:"é", ecirc:"ê",
    iacute:"í", oacute:"ó", ocirc:"ô", otilde:"õ", uacute:"ú", ccedil:"ç", ordf:"ª", ordm:"º", reg:"®", trade:"™"};
  const decode = s => String(s || "").replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, e) => e[0] === "#"
    ? String.fromCodePoint(parseInt(e[1].toLowerCase() === "x" ? e.slice(2) : e.slice(1), e[1].toLowerCase() === "x" ? 16 : 10) || 32)
    : NAMED[e.toLowerCase()] ?? all);
  const strip = s => decode(String(s || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  const nextData = html => json(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1]);
  // The JSON value (object or array) that starts at text[i].
  function balanced(text, i) {
    let depth = 0, quoted = false, escaped = false;
    for (let k = i; k < text.length; k++) {
      const ch = text[k];
      if (quoted) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === '"') quoted = false; continue; }
      if (ch === '"') quoted = true;
      else if (ch === "{" || ch === "[") depth++;
      else if ((ch === "}" || ch === "]") && --depth === 0) return text.slice(i, k + 1);
    }
    return "";
  }
  // VTEX stores (Intelligent Search): every SKU with stock, cheapest seller, EAN included.
  const vtex = (id, name, host, origin) => ({id, name, host, byGtin:true,
    url: (q, code) => `${origin}/api/io/_v/api/intelligent-search/product_search/?query=${encodeURIComponent(code || q)}&page=1&count=24`,
    parse(text) {
      const j = json(text);
      if (!Array.isArray(j?.products)) return null;
      const list = [];
      for (const p of j.products) for (const it of (p.items || []).slice(0, 4)) {
        const prices = (it.sellers || []).map(s => s.commertialOffer).filter(o => o?.AvailableQuantity > 0)
          .map(o => { const full = num(o.Price), spot = num(o.spotPrice); return spot && spot <= full ? spot : full; }).filter(Boolean);
        list.push({title:it.nameComplete || p.productName, price:prices.length ? Math.min(...prices) : 0, url:origin + (p.link || "/" + p.linkText + "/p"),
          brand:p.brand, gtin:it.ean, available:prices.length > 0, image:it.images?.[0]?.imageUrl});
      }
      return list;
    }});
  const STORES = [
    {id:"kabum", name:"KaBuM!", host:"kabum.com.br",
      url: q => `https://servicespub.prod.api.aws.grupokabum.com.br/catalog/v2/products?query=${encodeURIComponent(q)}&page_size=24&page_number=1`,
      parse(text) {
        const j = json(text);
        if (!Array.isArray(j?.data)) return null;
        return j.data.map(d => {
          const a = d.attributes || {};
          return {title:a.title, price:num(a.offer?.price_with_discount) || num(a.price_with_discount) || num(a.price), url:`https://www.kabum.com.br/produto/${d.id}`,
            brand:a.manufacturer?.name, available:a.available !== false, image:a.photos?.g?.[0]};
        });
      }},
    {id:"amazon", name:"Amazon", host:"amazon.com.br",
      url: q => `https://www.amazon.com.br/s?k=${encodeURIComponent(q)}`,
      parse(html) {
        const cards = html.split(/(?=<div[^>]*data-component-type="s-search-result")/).slice(1);
        if (!cards.length) return /s-main-slot|s-result-list/.test(html) ? [] : null;
        return cards.map(card => {
          const asin = /data-asin="([A-Z0-9]{10})"/.exec(card)?.[1], h2 = /<h2\b([^>]*)>([\s\S]*?)<\/h2>/.exec(card);
          const title = decode(/aria-label="([^"]*)"/.exec(h2?.[1] || "")?.[1] || "") || strip(h2?.[2]);
          const price = /<span class="a-price"[^>]*>\s*<span class="a-offscreen">([^<]+)</.exec(card)?.[1];
          return asin && {title:title.replace(/^Anúncio patrocinado\s*[–-]\s*/i, ""), price:brl(decode(price)), url:`https://www.amazon.com.br/dp/${asin}`,
            image:/<img[^>]*class="s-image"[^>]*src="([^"]+)"/.exec(card)?.[1]};
        }).filter(Boolean);
      }},
    {id:"pichau", name:"Pichau", host:"pichau.com.br",
      url: q => `https://www.pichau.com.br/search?q=${encodeURIComponent(q)}`,
      parse(html) {
        // The results travel in the page's React payload as escaped JSON strings.
        const payload = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map(m => json('"' + m[1] + '"') || "").join("");
        const i = payload.indexOf('{"products":{"items":');
        if (i < 0) return payload ? [] : null;
        const items = json(balanced(payload, i))?.products?.items;
        return Array.isArray(items) ? items.map(p => ({title:p.name, price:num(p.pichau_prices?.avista) || num(p.pichau_prices?.final_price),
          url:"https://www.pichau.com.br/" + p.url_key, brand:p.marcas_info?.name, gtin:p.codigo_barra, mpn:p.sku,
          available:p.stock_status === "IN_STOCK", image:p.image?.url})) : null;
      }},
    {id:"terabyte", name:"Terabyte", host:"terabyteshop.com.br",
      url: q => `https://www.terabyteshop.com.br/busca?str=${encodeURIComponent(q)}`,
      parse(html) {
        const cards = html.split(/(?=<div class="product-item" )/).slice(1);
        if (!cards.length) return /terabyteshop/.test(html) && /busca/i.test(html) ? [] : null;
        return cards.map(card => {
          const a = /<a class="product-item__name" href="([^"]+)" title="([^"]*)"/.exec(card);
          return a && {title:decode(a[2]), price:brl(/product-item__new-price"><span>([^<]+)</.exec(card)?.[1]),
            url:new URL(a[1], "https://www.terabyteshop.com.br/").href, brand:decode(/data-tss-brand="([^"]*)"/.exec(card)?.[1]),
            image:/class="image-thumbnail" src="([^"]+)"/.exec(card)?.[1]};
        }).filter(Boolean);
      }},
    // Magazine Luiza's bot filter turns away requests without the cookie its site sets: it needs the user's cookies.
    {id:"magalu", name:"Magazine Luiza", host:"magazineluiza.com.br", cookies:true,
      url: q => `https://www.magazineluiza.com.br/busca/${encodeURIComponent(q)}/`,
      parse(html) {
        const items = nextData(html)?.props?.pageProps?.data?.search?.items;
        if (!Array.isArray(items)) return null;
        return items.map(x => {
          const o = x.offers?.[0] || x.itemFallback?.offers?.[0] || {};
          return {title:x.title, price:num(o.bestPrice?.totalAmount) || num(o.price), url:"https://www.magazineluiza.com.br" + x.path,
            brand:x.brand?.label, available:x.available !== false, image:String(x.image || "").replace("{w}x{h}", "200x200")};
        });
      }},
    vtex("americanas", "Americanas", "americanas.com.br", "https://www.americanas.com.br"),
    vtex("carrefour", "Carrefour", "carrefour.com.br", "https://www.carrefour.com.br"),
    vtex("fastshop", "Fast Shop", "fastshop.com.br", "https://site.fastshop.com.br")
  ];

  globalThis.PriceTrailCompare = Object.freeze({STORES, query, pick, gtin, describe, relation});
})();
