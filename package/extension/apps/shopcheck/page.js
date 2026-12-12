// ShopCheck page script: on store pages, sends what it finds (CNPJ) to the worker and shows the warning signs it gets back.
(() => {
  "use strict";
  const APP = "shopcheck";
  if (window.top !== window) return;
  try { globalThis.__shopCheck?.tearDown(); } catch {}

  let alive = true, checked = false, rescanned = false, watcher = 0, host = null, offLanguage = null, current = null;
  const timers = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };
  function stopWatching() { clearInterval(watcher); watcher = 0; for (const id of timers) clearTimeout(id); timers.clear(); }

  // ---------- Store page? Structured data only ----------
  const STORE_TYPE = /^(?:product|offer|aggregateoffer|store|onlinestore)$/i;
  const isStoreType = t => (Array.isArray(t) ? t : [t]).some(x => typeof x === "string" && STORE_TYPE.test(x.replace(/^.*[/#:]/, "")));
  function hasStoreNode(node, depth = 0) {
    if (!node || typeof node !== "object" || depth > 8) return false;
    if (Array.isArray(node)) return node.some(n => hasStoreNode(n, depth + 1));
    return isStoreType(node["@type"]) || hasStoreNode(node["@graph"], depth + 1) || hasStoreNode(node.mainEntity, depth + 1);
  }
  // Fallback for JSON-LD that does not parse (common on real sites).
  const RAW_TYPE = /"@type"\s*:\s*(?:\[[^\]]*)?"(?:[^"]*[/#:])?(?:Product|Offer|AggregateOffer|Store|OnlineStore)"/i;
  const STORE_SELECTOR = 'meta[property="og:type"][content="product" i], meta[property="product:price:amount"], ' +
    '[itemtype*="schema.org/Product" i], [itemtype*="schema.org/Offer" i]';
  function isStorePage() {
    if (document.querySelector(STORE_SELECTOR)) return true;
    const scripts = document.querySelectorAll('script[type="application/ld+json" i]');
    for (let i = 0; i < scripts.length && i < 30; i++) {
      const text = scripts[i].textContent;
      if (!text || text.length > 1e6) continue;
      try { if (hasStoreNode(JSON.parse(text))) return true; }
      catch { if (RAW_TYPE.test(text)) return true; }
    }
    return false;
  }

  // ---------- CNPJ on the page (footer first) ----------
  const WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  function cnpjValid(id) {
    if (!/^[0-9A-Z]{12}\d{2}$/.test(id) || /^(.)\1{13}$/.test(id)) return false;
    const digit = n => {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += (id.charCodeAt(i) - 48) * WEIGHTS[i + 13 - n];
      return sum % 11 < 2 ? 0 : 11 - sum % 11;
    };
    return digit(12) === id.charCodeAt(12) - 48 && digit(13) === id.charCodeAt(13) - 48;
  }
  // 12.345.678/0001-90 (dots optional), the alphanumeric form 12.ABC.345/01DE-35, or a number of 14 digits right after the word CNPJ
  // however it is punctuated (some footers write 79.379.491.0008-50).
  const CNPJ_PATTERNS = [/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\s?\/\s?\d{4}\s?-\s?\d{2}(?!\d)/g, /(?<![0-9A-Z])[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}(?!\d)/g,
    /CNPJ(?:\/MF)?\s*(?:n[º°o.]*)?\s*[:\-–]?\s*(\d[\d./-]{12,19}\d)(?!\d)/gi];
  function candidates(text) {
    const found = [];
    for (const re of CNPJ_PATTERNS) for (const m of String(text).matchAll(re)) {
      const id = (m[1] || m[0]).replace(/[^0-9A-Z]/g, "");
      if (id.length === 14 && !/^(.)\1{13}$/.test(id)) found.push({at:m.index, id});
    }
    return found.sort((a, b) => a.at - b.at).map(c => ({id:c.id, valid:cnpjValid(c.id)}));
  }
  function findCnpj() {
    const footers = [...document.querySelectorAll('footer, [role="contentinfo"], [id*="footer" i], [class*="footer" i]')].slice(0, 40);
    const outer = footers.filter(el => !footers.some(other => other !== el && other.contains(el)));
    const inFooter = candidates(outer.map(el => el.innerText || "").join("\n"));
    const inPage = candidates(document.body?.innerText || "");
    const pick = inFooter.find(c => c.valid) || inPage.find(c => c.valid) || inFooter[0] || inPage[0];
    return pick ? {id:pick.id} : null;
  }
  const scan = () => ({store:isStorePage(), cnpj:findCnpj()});

  // ---------- Ask the worker ----------
  async function ask(facts) {
    let r = null;
    try { r = await chrome.runtime.sendMessage({op:APP + ".check", host:location.hostname, facts}); } catch { return; }
    const d = r?.ok ? r.data : null;
    if (!alive || !d || d.dismissed || !d.showWarnings) return;
    // A footer that loads late: look for the CNPJ once more.
    if (!facts.cnpj && !rescanned && d.verdict !== "known") {
      rescanned = true;
      later(() => { const cnpj = findCnpj(); if (cnpj) void ask({store:true, cnpj}); }, 4000);
    }
    if (d.verdict !== "danger" && d.verdict !== "caution") return;
    await HubI18n.ready;
    if (alive) show(d);
  }
  function probe() {
    if (!alive || checked || !isStorePage()) return;
    checked = true;
    stopWatching();
    void ask({store:true, cnpj:findCnpj()});
  }

  // ---------- Texts ----------
  const registryUrl = d => d.endsWith(".br") ? "https://registro.br/tecnologia/ferramentas/whois/?search=" + encodeURIComponent(d)
    : "https://lookup.icann.org/en/lookup?name=" + encodeURIComponent(d);
  const complaintsUrl = d => "https://www.reclameaqui.com.br/busca/?q=" + encodeURIComponent(d);
  const dateText = t => new Intl.DateTimeFormat(HubI18n.locale(), {dateStyle:"long"}).format(t);
  // Company opening dates are calendar days (stored as UTC midnight).
  const dayText = t => new Intl.DateTimeFormat(HubI18n.locale(), {dateStyle:"long", timeZone:"UTC"}).format(t);
  const STATUS = {ATIVA:"active (ATIVA)", BAIXADA:"closed (BAIXADA)", SUSPENSA:"suspended (SUSPENSA)", INAPTA:"irregular (INAPTA)", NULA:"annulled (NULA)"};
  const statusText = s => STATUS[s] || s || "not informed";
  function ageLine(age) {
    if (age.days < 1) return "Site created today";
    if (age.days === 1) return "Site created 1 day ago";
    return age.days < 62 ? `Site created ${age.days} days ago` : `Site created ${age.months} months ago`;
  }
  function shortText(s) {
    if (s.kind === "age") return ageLine(s.age);
    if (s.kind === "brand") return `Address uses the name ${s.brand}`;
    if (s.kind === "punycode") return "Address with look-alike characters";
    if (s.kind === "https") return "No secure connection (HTTPS)";
    if (s.status === "invalid") return "Invalid CNPJ on this page";
    if (s.status === "inactive") return `Company not active: ${statusText(s.company.status)}`;
    if (s.status === "notFound") return "CNPJ not found at Receita Federal";
    return s.days < 1 ? "Company opened today" : s.days === 1 ? "Company opened 1 day ago" : `Company opened ${s.days} days ago`;
  }
  function fullText(s) {
    if (s.kind === "age") return ageLine(s.age);
    if (s.kind === "brand") return `This address uses the name ${s.brand}, but the official site is ${s.official}.`;
    if (s.kind === "punycode") return "The address uses special characters that can imitate normal letters.";
    if (s.kind === "https") return "This store page does not use a secure connection (HTTPS).";
    if (s.status === "invalid") return "The CNPJ shown on this page is not valid.";
    if (s.status === "inactive") return `The company with this CNPJ is not active: ${statusText(s.company.status)}.`;
    if (s.status === "notFound") return "This CNPJ was not found at Receita Federal.";
    return s.days < 1 ? "The company with this CNPJ was opened today." : s.days === 1 ? "The company with this CNPJ was opened 1 day ago."
      : `The company with this CNPJ was opened ${s.days} days ago.`;
  }

  // ---------- Warning ----------
  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
[hidden]{display:none!important}
.box{--c:#ff8f7a;--k:#2b0f09;width:max-content;max-width:min(330px,calc(100vw - 28px));border-radius:12px;overflow:hidden;background:#1e2227;color:#eef1f4;
  font:13px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;box-shadow:0 10px 30px #0000006b,0 0 0 1px #00000040;animation:in .18s ease-out}
.box.caution{--c:#ffc861;--k:#2b1e04}
.box.open{width:330px}
.bar{display:flex;align-items:stretch;background:var(--c);color:var(--k)}
button{all:unset;cursor:pointer;font:inherit}
button:focus-visible,a:focus-visible{outline:2px solid currentColor;outline-offset:-3px;border-radius:8px}
.pill{flex:1;display:flex;align-items:center;gap:8px;padding:8px 4px 8px 10px;font-weight:650;white-space:nowrap}
.pill .text{flex:1;overflow:hidden;text-overflow:ellipsis}
.more{font-size:11.5px;padding:1px 6px;border-radius:99px;background:#00000024}
.chev{transition:transform .15s}
.open .chev{transform:rotate(180deg)}
.close{display:grid;place-items:center;width:30px;opacity:.7}
.close:hover{opacity:1}
.details{display:grid;gap:9px;padding:11px 12px 12px}
.domain{font-weight:650;font-size:14px;overflow-wrap:anywhere}
ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
li{display:grid;grid-template-columns:8px minmax(0,1fr);gap:2px 8px}
li::before{content:"";width:8px;height:8px;margin-top:5px;border-radius:50%;background:#ffc861}
li.danger::before{background:#ff8f7a}
li p{grid-column:2}
.sig{font-size:12.5px;line-height:1.4;font-weight:600}
.ev{font-size:12px;color:#9ba4af;overflow-wrap:anywhere}
.why{font-size:12px;line-height:1.45;color:#c4cbd3}
.links{display:flex;flex-wrap:wrap;gap:4px 14px}
a{color:var(--c);font-size:12px;font-weight:600;text-decoration:none}
a:hover{text-decoration:underline}
.mute{justify-self:start;margin-top:2px;padding:6px 10px;border-radius:9px;background:#262b31;font-size:12px;font-weight:600}
.mute:hover{background:#2f353c}
.done{font-size:12.5px;color:#d5dbe1}
p{margin:0}
svg{display:block;flex:none}
@keyframes in{from{opacity:0;transform:translateY(-6px)}}
@media (prefers-reduced-motion:reduce){.box{animation:none}.chev{transition:none}}`;

  function svg(paths, size) {
    const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":2,
      "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
    for (const d of paths) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); s.append(p); }
    return s;
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
  function link(text, href) { const a = el("a", null, text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }
  // Evidence under each warning sign: what was found, where it comes from.
  function evidence(s) {
    if (s.kind === "age") return [`Registered on ${dateText(s.created)}`];
    if (s.kind === "brand") return ["Compared with ShopCheck's list of official store sites."];
    if (s.kind === "punycode") return [`Address: ${s.host}`];
    if (s.kind === "https") return ["The address starts with http:// instead of https://."];
    if (s.status === "invalid") return [`CNPJ shown: ${s.cnpj}`, "Its check digits do not match."];
    if (s.status === "notFound") return [`CNPJ shown: ${s.cnpj}`, "Source: Receita Federal via BrasilAPI"];
    const c = s.company, lines = [];
    // Company name and city come from the registry: shown as they are.
    if (c.name) lines.push({raw:[c.name, c.city && `${c.city}/${c.uf}`].filter(Boolean).join(" · ")});
    if (c.opened) lines.push(`Opened on ${dayText(c.opened)}`);
    lines.push(`CNPJ ${s.cnpj}`, "Source: Receita Federal via BrasilAPI");
    return lines;
  }

  function show(d) {
    current = d;
    if (host) { host.__render?.(); return; }
    host = document.createElement("toolbelt-shopcheck");
    host.style.cssText = "all:initial!important;position:fixed!important;top:14px!important;right:14px!important;z-index:2147483647!important;display:block!important";
    const root = host.attachShadow({mode:"closed"}), box = el("div", "box");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "ShopCheck warning");
    root.append(el("style", null, CSS), box);
    let open = false;
    function render() {
      const d = current, warnings = d.signals.filter(s => s.level === "danger" || s.level === "caution");
      const pill = el("button", "pill"), close = el("button", "close"), bar = el("div", "bar"), details = el("div", "details");
      pill.setAttribute("aria-expanded", String(open));
      pill.append(svg(["M12 2.8l7.5 3v5.4c0 4.6-3.1 8.7-7.5 10-4.4-1.3-7.5-5.4-7.5-10V5.8z", "M12 8v4.6M12 16.2h.01"], 18), el("span", "text", shortText(warnings[0])));
      if (warnings.length > 1) pill.append(el("span", "more", "+" + (warnings.length - 1)));
      pill.append(svg(["M6 9l6 6 6-6"], 16));
      pill.addEventListener("click", () => { open = !open; render(); root.querySelector(".pill")?.focus(); });
      close.append(svg(["M6 6l12 12M18 6 6 18"], 15));
      close.title = "Close";
      close.setAttribute("aria-label", "Close");
      close.addEventListener("click", removeUi);
      bar.append(pill, close);
      details.hidden = !open;
      const list = el("ul");
      for (const s of warnings) {
        const li = el("li", s.level);
        li.append(el("p", "sig", fullText(s)));
        for (const line of evidence(s)) li.append(typeof line === "string" ? el("p", "ev", line) : verbatim("p", "ev", line.raw));
        list.append(li);
      }
      const links = el("div", "links"), mute = el("button", "mute", "Don't warn me on this site");
      links.append(link("Search on Reclame Aqui", complaintsUrl(d.domain)), link("Registry details", registryUrl(d.domain)));
      mute.addEventListener("click", silence);
      details.append(verbatim("p", "domain", d.domain), list,
        el("p", "why", "These are warning signs, not proof. Check reviews and the company's CNPJ before paying."), links, mute);
      box.className = "box " + d.verdict + (open ? " open" : "");
      box.replaceChildren(bar, details);
    }
    async function silence() {
      let r = null;
      try { r = await chrome.runtime.sendMessage({op:APP + ".dismiss", on:true}); } catch {}
      if (!alive || !host) return;
      const details = box.querySelector(".details");
      if (!r?.ok || !details) { removeUi(); return; }
      details.replaceChildren(el("p", "done", "Done. You can turn warnings back on for this site in ShopCheck."));
      host.__render = null;
      later(removeUi, 3500);
    }
    box.addEventListener("keydown", e => { if (e.key === "Escape" && open) { open = false; render(); } });
    host.__render = render;
    render();
    HubI18n.watch(root);
    offLanguage = HubI18n.onChange(() => host?.__render?.());
    document.documentElement.append(host);
  }

  function removeUi() { offLanguage?.(); offLanguage = null; host?.remove(); host = null; }
  function tearDown() {
    alive = false;
    stopWatching();
    removeUi();
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    if (globalThis.__shopCheck?.tearDown === tearDown) delete globalThis.__shopCheck;
  }
  // hub.disable from the core; shopcheck.scan from the ShopCheck popup (what this page shows, for its check).
  const onMessage = (m, sender, respond) => {
    if (m?.op === "hub.disable" && m.app === APP) tearDown();
    else if (m?.op === APP + ".scan" && alive) respond(scan());
  };
  chrome.runtime.onMessage.addListener(onMessage);
  globalThis.__shopCheck = {tearDown};

  // ---------- Start: now, once more after 3 s, and on single-page navigation (until 5 minutes pass without one) ----------
  probe();
  if (!checked) {
    let href = location.href, deadline = Date.now() + 300000;
    later(probe, 3000);
    watcher = setInterval(() => {
      if (Date.now() > deadline) { stopWatching(); return; }
      if (location.href === href) return;
      href = location.href;
      deadline = Date.now() + 300000;
      probe();
      later(probe, 1500);
    }, 2000);
  }
})();
