// Gist page script. It reads the page only when the popup asks ("Summarize this page") or, with memory on,
// once after you really read the page (time visible plus some scrolling), in idle time. It only collects the
// page's main text, headings and structured data; the text analysis runs in the extension, not on the page.
(() => {
  "use strict";
  const APP = "gist";
  if (window.top !== window) return;
  try { globalThis.__gist?.teardown(); } catch {}
  let dead = false, headingEls = [], flash = null, watcher = null, lastUrl = location.href, doneUrl = "";
  const alive = () => !dead && !!globalThis.chrome?.runtime?.id;
  globalThis.__gist = {teardown};

  // ---------- Reading the page ----------
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "OBJECT", "EMBED", "BUTTON",
    "SELECT", "TEXTAREA", "INPUT", "DIALOG", "MENU", "NAV", "FOOTER", "ASIDE", "FIGURE", "FIGCAPTION", "TABLE", "VIDEO", "AUDIO", "MAP"]);
  const SKIP_ROLES = /^(?:navigation|banner|contentinfo|complementary|dialog|alertdialog|alert|menu|menubar|search|toolbar|tablist|tooltip|status)$/;
  const INLINE = new Set(["A", "ABBR", "B", "BDI", "BDO", "BR", "CITE", "CODE", "DATA", "DFN", "EM", "I", "KBD", "MARK", "Q", "S",
    "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR", "FONT", "IMG", "PICTURE", "SOURCE", "DEL", "INS", "LABEL"]);
  const UNLIKELY = /(?:^|[\s_-])(?:comments?|disqus|cookies?|consent|gdpr|banner|share|sharing|social|related|recommend\w*|sidebar|side-bar|footer|nav|navbar|menu|breadcrumbs?|promo|advert\w*|ads?|adslot|sponsor\w*|newsletter|subscribe|subscription|signup|popup|modal|overlay|paywall|outbrain|taboola|widget|tags?|toolbar|author-bio|masthead|skip|rating|reviews?|pagination|pager|toc|infobox|navbox|reflist|references|mw-editsection|hatnote|catlinks|metadata|sistersitebox|noprint|vertical-navbox|shortdescription)(?:$|[\s_-])/i;
  const STRONG = /(?:^|[\s_-])(?:comments?|disqus|cookies?|consent|share|sharing|social|related|newsletter|advert\w*|sponsor\w*|outbrain|taboola|paywall|navbox|reflist|mw-editsection|catlinks|noprint)(?:$|[\s_-])/i;
  const LIKELY = /(?:^|[\s_-])(?:article|content|post|entry|main|body|story|text|prose|markdown|mw-parser-output|blog|news|materia|conteudo|texto|noticia|section-content|documentation|docs?|reader|page-content)(?:$|[\s_-])/i;
  const SKIP_HEADING = /(?:veja também|leia também|see also|read more|you may also like|você também pode gostar|outras receitas)|:$|^(?:comments?|coment[aá]rios|related|relacionad[ao]s|leia (?:também|mais)|veja (?:também|mais)|see also|references|referências|notes|notas|external links|ligações externas|links externos|bibliography|bibliografia|further reading|navigation menu|contents|conteúdo|índice|mais lidas|most read|share|compartilhe|newsletter|publicidade|advertisement)\b/i;

  // Drops citation marks like "[12]", "[12]: 76", "[a]", "[update]", "[citation needed]", "[editar]".
  const clean = s => String(s || "").replace(/\[\s*(?:\d+|[a-z]|n\.?\s?\d+|notas? \d+|notes? \d+|citation needed|update|atualização|carece de fontes\??|edit(?:ar)?(?:\s*\|\s*edit(?:ar)? (?:source|código-fonte))?)\s*\](?::\s?[\d–-]+(?:,\s?[\d–-]+)*)?/gi, "")
    .replace(/[­​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
  const hints = el => (typeof el.className === "string" ? el.className : el.getAttribute("class") || "") + " " + (el.id || "");
  // display:contents boxes (MDN's <main>) have no box of their own but their children show.
  const visible = el => (el.checkVisibility ? el.checkVisibility({visibilityProperty:true}) : !!el.getClientRects().length) ||
    getComputedStyle(el).display === "contents";

  function skippable(el) {
    if (SKIP_TAGS.has(el.tagName) || el.hidden || el.inert || el.getAttribute("aria-hidden") === "true") return true;
    const role = el.getAttribute("role");
    if (role && SKIP_ROLES.test(role)) return true;
    if (el.tagName === "HEADER" && !el.closest("article, main, [role=main]")) return true;
    const h = hints(el);
    if (h.length > 1 && el !== document.body && el.tagName !== "ARTICLE" && el.tagName !== "MAIN") {
      if (STRONG.test(h) || (UNLIKELY.test(h) && !LIKELY.test(h))) return true;
    }
    return false;
  }
  const inlineOnly = el => { for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (!INLINE.has(c.tagName)) return false; return true; };
  function kindOf(el) {
    const t = el.tagName;
    if (t === "H2" || t === "H3" || t === "H4") return "h";
    if (t === "H1" || t === "H5" || t === "H6") return "title";
    if (t === "P") return "p";
    if (t === "PRE") return "code";
    if ((t === "BLOCKQUOTE" || t === "LI" || t === "DD") && inlineOnly(el)) return t === "BLOCKQUOTE" ? "quote" : "li";
    if ((t === "DIV" || t === "SECTION" || t === "TD" || t === "SPAN" || t === "ARTICLE") && el.firstChild && inlineOnly(el)) return "div";
    return "";
  }
  const linkLength = el => { let n = 0; for (const a of el.querySelectorAll("a")) n += a.textContent.length; return n; };

  // Shops put banners and carousels around the product: its description box is the text to read.
  function productBox(ld) {
    if (!ld.some(o => has(o, /^(?:product|productgroup|individualproduct)$/)) && !/product/.test(meta("og:type")) && !microdata("Product")) return null;
    for (const s of ['[itemprop="description"]', "#description", "#descricao", '[id*="descri" i]', '[class*="product-description" i]', '[class*="descricao" i]']) {
      for (const el of document.querySelectorAll(s)) {
        if (el.tagName === "META" || !visible(el)) continue;
        const n = (el.innerText || "").trim().length;
        if (n > 150 && n < 60000) return el;
      }
    }
    return null;
  }

  // Readability-style: score paragraphs, credit their ancestors, pick the best container and its good siblings.
  function mainContent(force = null) {
    const body = document.body;
    if (!body) return {blocks:[], headings:[], root:null};
    const paras = [], heads = [];
    // A product box is read on its own: shops wrap it in collapsed panels marked aria-hidden (KaBuM).
    const start = force || body;
    const stack = [start];
    while (stack.length) {
      const el = stack.pop();
      if (el !== start && (skippable(el) || !visible(el))) continue;
      const kind = el === body ? "" : kindOf(el);
      if (kind) {
        const text = clean(el.textContent);
        if (kind === "h") { if (text && text.length < 200) heads.push({el, text, level:el.tagName === "H4" ? 3 : Number(el.tagName[1])}); continue; }
        if (kind === "title") { if (el.tagName === "H1" && text) heads.push({el, text, level:1}); continue; }
        if (kind === "code") continue;
        if (text.length >= 20) paras.push({el, kind, text, links:linkLength(el)});
        continue;
      }
      for (let c = el.lastElementChild; c; c = c.previousElementSibling) stack.push(c);
    }
    const scores = new Map();
    const credit = (el, v) => {
      if (!el || el === document.documentElement) return;
      let s = scores.get(el);
      if (s === undefined) {
        const t = el.tagName;
        s = (t === "ARTICLE" || t === "MAIN" ? 10 : t === "DIV" ? 5 : t === "SECTION" ? 3 : /^(?:OL|UL|DL|FORM|ADDRESS)$/.test(t) ? -3 : 0);
        const h = hints(el);
        if (LIKELY.test(h)) s += 25; else if (UNLIKELY.test(h)) s -= 25;
        if (el.getAttribute("itemprop") === "articleBody" || el.getAttribute("role") === "main") s += 25;
      }
      scores.set(el, s + v);
    };
    for (const p of paras) {
      if (p.text.length < 25 || p.links / p.text.length > 0.5) continue;
      const v = (1 + (p.text.match(/[,，]/g) || []).length + Math.min(Math.floor(p.text.length / 100), 3)) * (1 - p.links / p.text.length);
      const parent = p.kind === "div" ? p.el : p.el.parentElement;
      credit(parent, v);
      credit(parent?.parentElement, v / 2);
      credit(parent?.parentElement?.parentElement, v / 3);
    }
    let top = force, best = force ? 0 : -Infinity;
    for (const [el, raw] of force ? [] : [...scores].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
      const len = el.textContent.length || 1;
      const s = raw * (1 - Math.min(1, linkLength(el) / len));
      if (s > best) { best = s; top = el; }
    }
    // The article or main element right above the best container also holds the lead (g1 splits it into chunks).
    for (let up = force ? null : top?.parentElement, k = 0; top && up && up !== body && k < 3; up = up.parentElement, k++) {
      if (up.tagName === "ARTICLE" || up.tagName === "MAIN" || up.getAttribute("itemprop") === "articleBody") {
        if (up.textContent.length <= top.textContent.length * 3) top = up;
        break;
      }
    }
    let roots = top ? [top] : [body];
    if (top && !force && top !== body && top.parentElement) {
      const limit = Math.max(10, best * 0.2);
      const siblings = [...top.parentElement.children].filter(s => s !== top && !skippable(s) && ((scores.get(s) || 0) >= limit ||
        (s.tagName === "P" && s.textContent.length > 80 && linkLength(s) / s.textContent.length < 0.25)));
      if (siblings.length) roots = [...top.parentElement.children].filter(s => s === top || siblings.includes(s));
    }
    const inside = el => roots.some(r => r === el || r.contains(el));
    const seen = new Set();
    const blocks = [];
    for (const p of paras) {
      if (!inside(p.el) || p.links / p.text.length > 0.5 || seen.has(p.text)) continue;
      if (p.text.length < 40 && !/[.!?:…]$/.test(p.text)) continue;
      if (/[—–-]\s*(?:Foto|Fotos|Imagem|Photo|Image|Crédito|Credit|Reprodução|Divulgação)\s*:/i.test(p.text) && p.text.length < 300) continue;
      seen.add(p.text);
      blocks.push({type:p.kind === "li" ? "li" : p.kind === "quote" ? "quote" : "p", text:p.text.slice(0, 5000), el:p.el});
    }
    let outline = heads.filter(h => h.level > 1 && inside(h.el));
    if (outline.length < 2) outline = heads.filter(h => h.level > 1);
    outline = outline.filter(h => !SKIP_HEADING.test(h.text)).slice(0, 40);
    // Headings go into the text in page order (they help the summary find the topic).
    const order = (a, b) => a.el === b.el ? 0 : a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    const merged = [...blocks, ...outline.map(h => ({type:"h", text:h.text, el:h.el}))].sort(order);
    const h1 = heads.find(h => h.level === 1 && inside(h.el)) || heads.find(h => h.level === 1);
    return {blocks:merged, headings:outline, root:top, h1:h1?.text || ""};
  }

  // ---------- Structured data (JSON-LD and microdata) ----------
  function jsonLd() {
    const out = [];
    const visit = (v, depth = 0) => {
      if (!v || typeof v !== "object" || depth > 6 || out.length > 60) return;
      if (Array.isArray(v)) { v.forEach(x => visit(x, depth + 1)); return; }
      if (v["@type"]) out.push(v);
      if (v["@graph"]) visit(v["@graph"], depth + 1);
      if (v.mainEntity) visit(v.mainEntity, depth + 1);
    };
    for (const s of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 30)) {
      const text = s.textContent || "";
      if (text.length > 800000) continue;
      try { visit(JSON.parse(text)); } catch {}
    }
    return out;
  }
  const types = o => [].concat(o["@type"] || []).map(t => String(t).toLowerCase());
  const has = (o, re) => types(o).some(t => re.test(t));
  const str = v => typeof v === "string" ? clean(v) : typeof v === "number" ? String(v) : v && typeof v === "object" && !Array.isArray(v) ? str(v.name || v["@value"] || "") : Array.isArray(v) ? str(v[0]) : "";
  const num = v => { const n = parseFloat(String(Array.isArray(v) ? v[0] : v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  function minutes(iso) {
    const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(String(iso || "").trim());
    return m ? (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) + (+m[4] || 0) / 60 : 0;
  }
  function microdata(type) {
    const scope = document.querySelector(`[itemscope][itemtype*="schema.org/${type}" i]`);
    if (!scope) return null;
    const get = name => { const e = scope.querySelector(`[itemprop="${name}"]`); return e ? clean(e.getAttribute("content") || e.getAttribute("datetime") || e.textContent) : ""; };
    const all = name => [...scope.querySelectorAll(`[itemprop="${name}"]`)].map(e => clean(e.getAttribute("content") || e.textContent)).filter(Boolean);
    return {get, all};
  }
  const meta = name => clean(document.querySelector(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`)?.getAttribute("content"));

  function pageKind(ld, words, {codeBlocks, video}) {
    const host = location.hostname.replace(/^www\./, ""), path = location.pathname.toLowerCase();
    const og = meta("og:type").toLowerCase();
    if (ld.some(o => has(o, /^recipe$/))) return "recipe";
    if (ld.some(o => has(o, /^(?:product|productgroup|individualproduct)$/)) || og === "product" || /^og:product/.test(og) || microdata("Product")) return "product";
    if (/(?:^|\.)youtube\.com$/.test(host) && /^\/(?:watch|shorts\/)/.test(path)) return "video";
    if (/(?:^|\.)(?:vimeo\.com|twitch\.tv|dailymotion\.com)$/.test(host)) return "video";
    if (ld.some(o => has(o, /^(?:discussionforumposting|qapage|question)$/)) || /(?:^|\.)(?:reddit\.com|stackoverflow\.com|stackexchange\.com|quora\.com)$/.test(host) ||
      /\/(?:forums?|threads?|topics?|questions|comments|t)\//.test(path)) return "forum";
    if (ld.some(o => has(o, /^(?:techarticle|apireference|softwaresourcecode)$/))) return "docs";
    const article = ld.some(o => has(o, /article|blogposting|newsarticle|report/)) || og === "article";
    if (article && words >= 120) return "article";
    if (/^(?:docs|developer|devdocs|learn)\./.test(location.hostname) || /\/(?:docs?|documentation|reference|api|manual|guides?|tutorials?)\//.test(path) ||
      (codeBlocks >= 3 && words > 200)) return "docs";
    if (ld.some(o => has(o, /^videoobject$/)) || /^video/.test(og) || video) return words >= 300 ? "article" : "video";
    if (article || (document.querySelector("article") && words >= 200)) return "article";
    return "page";
  }

  function extras(kind, ld) {
    const find = re => ld.find(o => has(o, re));
    if (kind === "product") {
      const p = find(/^(?:product|productgroup|individualproduct)$/), md = microdata("Product");
      let offers = p?.offers || p?.hasVariant?.[0]?.offers;
      if (Array.isArray(offers)) offers = offers.find(o => num(o?.price) > 0) || offers[0];
      const rating = p?.aggregateRating || {};
      const price = num(offers?.price ?? offers?.lowPrice) || num(md?.get("price")) || num(meta("product:price:amount"));
      return {name:str(p?.name) || md?.get("name") || "", brand:str(p?.brand), price, high:num(offers?.highPrice),
        currency:str(offers?.priceCurrency) || md?.get("priceCurrency") || meta("product:price:currency") || "",
        rating:num(rating.ratingValue) || num(md?.get("ratingValue")), best:num(rating.bestRating) || 5,
        reviews:num(rating.reviewCount || rating.ratingCount) || num(md?.get("reviewCount")),
        stock:/instock|in_stock|limitedavailability/i.test(str(offers?.availability)) ? "in" : /outofstock|soldout|discontinued/i.test(str(offers?.availability)) ? "out" : ""};
    }
    if (kind === "recipe") {
      const r = find(/^recipe$/) || {};
      const steps = [].concat(r.recipeInstructions || []).reduce((n, s) => n + (s?.itemListElement ? [].concat(s.itemListElement).length : 1), 0);
      return {name:str(r.name), ingredients:[].concat(r.recipeIngredient || r.ingredients || []).map(str).filter(Boolean).slice(0, 40),
        total:Math.round(minutes(r.totalTime) || minutes(r.prepTime) + minutes(r.cookTime)), prep:Math.round(minutes(r.prepTime)),
        cook:Math.round(minutes(r.cookTime)), yield:str(r.recipeYield), steps};
    }
    if (kind === "video") {
      const v = find(/^videoobject$/), md = microdata("VideoObject");
      const yt = /youtube\.com$/.test(location.hostname);
      const channel = yt ? clean(document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner #channel-name a")?.textContent) : "";
      // YouTube keeps old microdata after moving to another video: only trust it when the name matches.
      const mdOk = md && (!yt || document.title.includes(md.get("name")));
      return {channel:channel || str(v?.author) || str(v?.creator) || (mdOk ? md.get("author") : ""),
        duration:Math.round((minutes(v?.duration) || (mdOk ? minutes(md.get("duration")) : 0)) * 60), date:str(v?.uploadDate) || (mdOk ? md.get("uploadDate") : "")};
    }
    const a = find(/article|blogposting|newsarticle|report/);
    const people = [].concat(a?.author || []).filter(p => !(p && typeof p === "object" && has(p, /organization/)));
    // Encyclopedias date the first draft (Wikipedia: 2004); only news and blog posts carry a useful date.
    const dated = a && has(a, /newsarticle|blogposting|reportagenewsarticle|analysisnewsarticle|liveblogposting/);
    return {author:people.map(str).filter(Boolean).slice(0, 3).join(", "), date:meta("article:published_time") || (dated ? str(a.datePublished) : "")};
  }

  // YouTube: the summary comes from the video description.
  function youtubeBlocks() {
    let text = "";
    for (const s of ["#description-inline-expander #expanded yt-attributed-string", "#description-inline-expander yt-attributed-string",
      "#description-inline-expander", "ytd-watch-metadata #description"]) {
      text = document.querySelector(s)?.textContent?.trim() || "";
      if (text) break;
    }
    if (!text) text = meta("og:description") || meta("description");
    return text.split(/\n+/).map(clean).filter(t => t.length > 2).map(t => ({type:"p", text:t.slice(0, 2000)}));
  }

  function cleanTitle(t, site) {
    t = clean(t);
    const parts = t.split(/\s+[|–—·•]\s+|\s+-\s+/);
    if (parts.length > 1) {
      const s = (site || "").toLowerCase();
      const rest = parts.filter(p => p.toLowerCase() !== s && !/^(?:youtube|g1|wikipedia|mdn)$/i.test(p));
      t = rest.sort((a, b) => b.length - a.length)[0] || parts[0];
    }
    return t;
  }

  function extract() {
    const t0 = performance.now();
    const ld = jsonLd();
    const yt = /(?:^|\.)youtube\.com$/.test(location.hostname) && location.pathname === "/watch";
    const found = yt ? {blocks:youtubeBlocks(), headings:[], root:null, h1:clean(document.querySelector("ytd-watch-metadata h1")?.textContent)} : mainContent(productBox(ld));
    let blocks = found.blocks;
    let words = 0;
    for (const b of blocks) if (b.type !== "h") words += b.text.split(/\s+/).length;
    const article = ld.find(o => has(o, /article|blogposting|newsarticle|report/));
    const body = str(article?.articleBody);
    if (body && body.split(/\s+/).length > words * 1.6 && body.length > 600) {
      blocks = body.split(/\n+/).map(clean).filter(Boolean).map(text => ({type:"p", text}));
      words = body.split(/\s+/).length;
    }
    headingEls = found.headings.map(h => h.el);
    const site = meta("og:site_name");
    const title = found.h1 && found.h1.length >= 8 ? found.h1 : cleanTitle(meta("og:title") || document.title, site) || clean(document.title);
    const description = (meta("description") || meta("og:description")).slice(0, 400);
    const codeBlocks = found.root ? found.root.querySelectorAll("pre").length : document.querySelectorAll("main pre, article pre").length;
    const video = [...document.querySelectorAll("video")].some(v => v.getBoundingClientRect().width >= 400);
    const kind = pageKind(ld, words, {codeBlocks, video});
    const info = extras(kind, ld);
    const published = Date.parse(info.date || "") || 0;
    // Little main text: the facts come from the whole visible page instead.
    const pageText = words < 120 ? String(document.body?.innerText || "").slice(0, 20000) : "";
    const canonical = document.querySelector('link[rel="canonical"]')?.href || "";
    return {url:location.href, canonical, title, description, site, lang:document.documentElement.lang || "", kind, info, published,
      blocks:blocks.map(b => ({type:b.type, text:b.text})), outline:found.headings.map((h, i) => ({text:h.text, level:h.level, i})),
      pageText, ms:Math.round(performance.now() - t0)};
  }

  // ---------- Outline: scroll to a heading and mark it for a moment ----------
  function scrollToHeading(i) {
    const el = headingEls[i];
    if (!el || !el.isConnected) return false;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches || document.visibilityState !== "visible";
    el.scrollIntoView({behavior:still ? "auto" : "smooth", block:"start"});
    flash?.remove();
    const r = el.getBoundingClientRect();
    flash = document.createElement("div");
    flash.style.cssText = `all:initial!important;position:absolute!important;z-index:2147483647!important;pointer-events:none!important;left:${Math.max(0, r.left + scrollX - 8)}px!important;top:${r.top + scrollY - 6}px!important;width:${r.width + 16}px!important;height:${r.height + 12}px!important;display:block!important;`;
    const root = flash.attachShadow({mode:"closed"}), box = document.createElement("div");
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`div{position:absolute;inset:0;border-radius:10px;border:2px solid #e48cff;background:#e48cff1f;box-shadow:0 0 0 4px #e48cff33;animation:out 1.8s ease-in forwards}
      @keyframes out{0%,60%{opacity:1}100%{opacity:0}}@media (prefers-reduced-motion:reduce){div{animation:none}}`);
    root.adoptedStyleSheets = [sheet];
    root.append(box);
    document.documentElement.append(flash);
    const mine = flash;
    setTimeout(() => { mine.remove(); if (flash === mine) flash = null; }, 1900);
    return true;
  }

  // ---------- Memory: remember a page once it was really read ----------
  // Login, checkout and card forms: such a page is never read for memory.
  function sensitiveForm() {
    for (const input of document.querySelectorAll("input")) {
      const type = (input.type || "").toLowerCase();
      const words = [input.name, input.id, input.autocomplete, input.placeholder, input.getAttribute("aria-label")].join(" ").toLowerCase();
      if (type === "password" && visible(input)) return true;
      if (/(?:^|\s)cc-(?:number|csc|exp)|card.?num|cardnumber|cc.?num|n[uú]mero.?do.?cart[aã]o|numero.?cartao|\bcvv\b|\bcvc\b|security.?code|c[oó]digo.?de.?seguran/.test(words)) return true;
    }
    return !!document.querySelector('iframe[src*="js.stripe.com"], iframe[name^="__privateStripeFrame"], iframe[src*="pagseguro"], iframe[src*="mercadopago"], iframe[src*="adyen"], iframe[src*="braintree"]');
  }
  async function send(op, extra = {}) {
    if (!alive()) { teardown(); throw Error("Gist was reloaded."); }
    const r = await chrome.runtime.sendMessage({op:APP + "." + op, ...extra});
    if (!r?.ok) throw Error(r?.error || "Gist did not respond.");
    return r.data;
  }
  function stopWatch() {
    if (!watcher) return;
    clearTimeout(watcher.timer);
    if (watcher.idle) cancelIdleCallback(watcher.idle);
    document.removeEventListener("visibilitychange", watcher.onVisible);
    document.removeEventListener("scroll", watcher.onScroll, {capture:true});
    watcher = null;
  }
  async function arm() {
    stopWatch();
    if (!alive() || chrome.extension?.inIncognitoContext || !/^https?:$/.test(location.protocol)) return;
    const url = location.href;
    if (url === doneUrl) return;
    try {
      const {"gist/settings": s} = await chrome.storage.local.get("gist/settings");
      if (!s?.memory || dead || url !== location.href) return;
      const r = await send("watch", {url});
      if (!r?.remember || dead || url !== location.href) return;
      track(url, r.seconds || {scrolled:20, any:45});
    } catch {}
  }
  function track(url, seconds) {
    const w = watcher = {url, spent:0, since:document.visibilityState === "visible" ? performance.now() : 0, scrolls:0, timer:0, idle:0};
    const elapsed = () => w.spent + (w.since ? performance.now() - w.since : 0);
    const need = () => (w.scrolls >= 3 ? seconds.scrolled : seconds.any) * 1000;
    const schedule = () => {
      clearTimeout(w.timer);
      if (watcher !== w || !w.since) return;
      w.timer = setTimeout(() => {
        if (watcher !== w) return;
        if (elapsed() < need()) { schedule(); return; }
        document.removeEventListener("visibilitychange", w.onVisible);
        document.removeEventListener("scroll", w.onScroll, {capture:true});
        w.idle = requestIdleCallback(() => { w.idle = 0; void remember(w); }, {timeout:10000});
      }, Math.max(250, need() - elapsed()));
    };
    w.onVisible = () => {
      if (document.visibilityState === "visible") { if (!w.since) w.since = performance.now(); }
      else if (w.since) { w.spent += performance.now() - w.since; w.since = 0; }
      schedule();
    };
    w.onScroll = () => { if (++w.scrolls === 3) schedule(); if (w.scrolls >= 3) document.removeEventListener("scroll", w.onScroll, {capture:true}); };
    document.addEventListener("visibilitychange", w.onVisible);
    document.addEventListener("scroll", w.onScroll, {capture:true, passive:true});
    schedule();
  }
  async function remember(w) {
    if (watcher !== w || dead || w.url !== location.href) return;
    watcher = null;
    doneUrl = w.url;
    if (sensitiveForm()) return;
    try {
      const data = extract();
      if (!data.blocks.length && !data.description) return;
      await send("remember", {page:{url:data.url, canonical:data.canonical, title:data.title, description:data.description, lang:data.lang,
        kind:data.kind, info:data.info, outline:data.outline.map(h => h.text), blocks:data.blocks.slice(0, 600)}});
    } catch {}
  }
  // Single-page sites change the address without loading a new page.
  function onNavigate() {
    if (dead || location.href === lastUrl) return;
    const before = lastUrl.split("#")[0];
    lastUrl = location.href;
    if (location.href.split("#")[0] === before) return;
    headingEls = [];
    stopWatch();
    clearTimeout(navTimer);
    navTimer = setTimeout(arm, 1500);
  }
  let navTimer = 0;
  const nav = globalThis.navigation;
  const poll = nav ? 0 : setInterval(onNavigate, 2000);
  nav?.addEventListener("navigatesuccess", onNavigate);
  function onStorage(changes, area) {
    if (area === "local" && changes["gist/settings"] && !watcher) void arm();
    if (area === "local" && changes["gist/settings"] && !changes["gist/settings"].newValue?.memory) stopWatch();
  }
  chrome.storage.onChanged.addListener(onStorage);

  function onMessage(m, sender, respond) {
    if (dead || sender.id !== chrome.runtime.id) return;
    if (m?.op === "hub.disable" && m.app === APP) { teardown(); return; }
    if (m?.op === "gist.extract") {
      try { respond({ok:true, data:extract()}); } catch (e) { respond({ok:false, error:"Gist could not read this page."}); }
      return;
    }
    if (m?.op === "gist.scrollTo") { respond(scrollToHeading(Number(m.index)) ? {ok:true, data:true} : {ok:false, error:"The page changed."}); return; }
  }
  chrome.runtime.onMessage.addListener(onMessage);

  function teardown() {
    if (dead) return;
    dead = true;
    stopWatch();
    clearInterval(poll); clearTimeout(navTimer);
    try { nav?.removeEventListener("navigatesuccess", onNavigate); } catch {}
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    try { chrome.storage.onChanged.removeListener(onStorage); } catch {}
    flash?.remove(); flash = null; headingEls = [];
    if (globalThis.__gist?.teardown === teardown) delete globalThis.__gist;
  }

  void arm();
})();
