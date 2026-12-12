// ShopCheck service worker code: collects evidence about a store (domain age via RDAP, the CNPJ via BrasilAPI,
// look-alike brand addresses, HTTPS) and lets the worst signal set the verdict. It reports warning signs with evidence, never a judgment.
(() => {
  "use strict";
  const APP = "shopcheck", local = chrome.storage.local;
  const KEY = {domains:APP + "/domains", companies:APP + "/companies", history:APP + "/history", dismissed:APP + "/dismissed",
    prefs:APP + "/prefs", bootstrap:APP + "/bootstrap"};
  const DAY = 86400000, HOUR = 3600000, TIMEOUT = 15000, CACHE_MAX = 500, COMPANY_MAX = 300, HISTORY_MAX = 30, DISMISSED_MAX = 500;
  // Results stay valid: found 30 days, definite failures 1 day, service not answering 1 hour.
  const TTL = {ok:30 * DAY, failed:DAY, transient:HOUR};
  const BR_RDAP = "https://rdap.registro.br/", FALLBACK_RDAP = "https://rdap.org/", BOOTSTRAP = "https://data.iana.org/rdap/dns.json";
  const BRASILAPI = "https://brasilapi.com.br/api/cnpj/v1/";

  // Two-level public suffixes: under these, the registrable domain has three labels.
  const SUFFIXES = new Set(("com.br net.br org.br gov.br edu.br art.br blog.br eco.br emp.br eng.br ind.br inf.br log.br rec.br srv.br " +
    "tur.br tv.br app.br dev.br shop.br store.br co.uk org.uk com.au com.ar com.mx co.jp com.cn co.in com.pt").split(" "));
  // Shared store and site platforms: each store is a subdomain, and the registry only knows the platform's own domain.
  const PLATFORMS = new Set(("myshopify.com lojaintegrada.com.br mercadoshops.com.br lojavirtualnuvem.com.br mitiendanube.com " +
    "wixsite.com square.site godaddysites.com webnode.page blogspot.com github.io netlify.app vercel.app pages.dev web.app").split(" "));
  const KNOWN = new Set(("mercadolivre.com.br mercadolibre.com amazon.com.br amazon.com magazineluiza.com.br magalu.com kabum.com.br " +
    "casasbahia.com.br pontofrio.com.br extra.com.br americanas.com.br submarino.com.br shoptime.com.br shopee.com.br aliexpress.com " +
    "shein.com temu.com carrefour.com.br fastshop.com.br netshoes.com.br dafiti.com.br centauro.com.br leroymerlin.com.br " +
    "madeiramadeira.com.br lojasrenner.com.br riachuelo.com.br cea.com.br samsung.com apple.com nike.com.br adidas.com.br " +
    "drogasil.com.br drogaraia.com.br boticario.com.br natura.com.br zattini.com.br olx.com.br ebay.com walmart.com bestbuy.com").split(" "));
  const LOCAL_TLDS = new Set("localhost local localdomain internal intranet lan home corp test example invalid arpa onion".split(" "));

  // Brand token -> [display name, official site]. Generic words ("extra", "cea") are left out on purpose.
  const BRANDS = {
    mercadolivre:["Mercado Livre", "mercadolivre.com.br"], mercadolibre:["Mercado Libre", "mercadolibre.com"], amazon:["Amazon", "amazon.com.br"],
    magazineluiza:["Magazine Luiza", "magazineluiza.com.br"], magalu:["Magalu", "magazineluiza.com.br"], kabum:["KaBuM!", "kabum.com.br"],
    casasbahia:["Casas Bahia", "casasbahia.com.br"], pontofrio:["Ponto", "pontofrio.com.br"], americanas:["Americanas", "americanas.com.br"],
    submarino:["Submarino", "submarino.com.br"], shoptime:["Shoptime", "shoptime.com.br"], shopee:["Shopee", "shopee.com.br"],
    aliexpress:["AliExpress", "aliexpress.com"], shein:["Shein", "shein.com"], temu:["Temu", "temu.com"], carrefour:["Carrefour", "carrefour.com.br"],
    fastshop:["Fast Shop", "fastshop.com.br"], netshoes:["Netshoes", "netshoes.com.br"], dafiti:["Dafiti", "dafiti.com.br"],
    centauro:["Centauro", "centauro.com.br"], leroymerlin:["Leroy Merlin", "leroymerlin.com.br"], madeiramadeira:["MadeiraMadeira", "madeiramadeira.com.br"],
    renner:["Renner", "lojasrenner.com.br"], riachuelo:["Riachuelo", "riachuelo.com.br"], samsung:["Samsung", "samsung.com"], apple:["Apple", "apple.com"],
    nike:["Nike", "nike.com.br"], adidas:["Adidas", "adidas.com.br"], drogasil:["Drogasil", "drogasil.com.br"], drogaraia:["Droga Raia", "drogaraia.com.br"],
    boticario:["O Boticário", "boticario.com.br"], oboticario:["O Boticário", "boticario.com.br"], natura:["Natura", "natura.com.br"],
    zattini:["Zattini", "zattini.com.br"], olx:["OLX", "olx.com.br"], ebay:["eBay", "ebay.com"], walmart:["Walmart", "walmart.com"],
    bestbuy:["Best Buy", "bestbuy.com"], havan:["Havan", "havan.com.br"]
  };
  // A brand counts when it is a whole hyphen-separated token, or glued to common store words ("amazonofertas", "lojashopee").
  const STORE_WORDS = "ofertas?|promos?|promocao|promocoes|outlet|lojas?|store|shop|oficial|official|black|friday|descontos?|liquida|liquidacao|br|brasil|online|sale";
  const BRAND_RE = Object.keys(BRANDS).map(b => [b, new RegExp(`^(?:${STORE_WORDS})*${b}(?:${STORE_WORDS})*$`)]);
  const INACTIVE = new Set(["BAIXADA", "SUSPENSA", "INAPTA", "NULA"]), INACTIVE_CODES = new Set([1, 3, 4, 8]);

  const ERR = {
    missing:"This domain is not in the public registry.",
    noAnswer:"The registry did not answer. Try again later.",
    noDate:"The registry does not publish the creation date of this domain.",
    noService:"The registry of this domain does not offer public lookups.",
    platform:"This store is a page on a shared store platform, so the registry has no date of its own for it.",
    cnpjNoAnswer:"The company registry did not answer. Try again later.",
    cnpjRejected:"The company registry did not accept this CNPJ.",
    notWeb:"Open a store's website to check it.",
    noDomain:"This address has no public domain to check.",
    refused:"Request refused.",
    off:"ShopCheck is turned off."
  };

  // ---------- Domain ----------
  // {domain, platform} for a hostname, or null for IPs, localhost, single labels and other non-public names.
  function siteOf(hostname) {
    let h = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
    if (h.startsWith("www.")) h = h.slice(4);
    if (!h || h.length > 253 || !/^[a-z0-9.-]+$/.test(h)) return null;
    const labels = h.split(".");
    if (labels.length < 2 || labels.some(l => !l || l.length > 63 || l.startsWith("-") || l.endsWith("-"))) return null;
    const tld = labels.at(-1);
    if (/^\d+$/.test(tld) || LOCAL_TLDS.has(tld)) return null;
    const size = SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
    if (labels.length < size) return null;
    const domain = labels.slice(-size).join(".");
    if (PLATFORMS.has(domain) && labels.length > size) return {domain:labels.slice(-size - 1).join("."), platform:domain};
    return {domain, platform:""};
  }
  const hostOf = url => { try { return new URL(url).hostname; } catch { return ""; } };

  // Look-alike brand address: {brand, official} or null.
  function brandOf(hostname, site) {
    const host = String(hostname).toLowerCase().replace(/\.$/, "");
    // The official address placed in the subdomain part of another site: amazon.com.br.ofertas.shop
    const sub = host.endsWith("." + site.domain) ? "." + host.slice(0, -site.domain.length - 1) + "." : "";
    for (const [name, official] of Object.values(BRANDS)) if (sub.includes("." + official + ".")) return {brand:name, official};
    const label = site.domain.split(".")[0];
    if (!site.platform && Object.hasOwn(BRANDS, label)) return null; // the brand's own name on any TLD: amazon.de, apple.com.br
    const tokens = label.split("-").filter(Boolean);
    for (let i = 0; i < tokens.length; i++) for (let j = i + 1; j <= tokens.length; j++) {
      const run = tokens.slice(i, j).join("");
      const hit = BRAND_RE.find(([, re]) => re.test(run));
      if (hit) return {brand:BRANDS[hit[0]][0], official:BRANDS[hit[0]][1]};
    }
    return null;
  }

  // ---------- CNPJ ----------
  // Check digits (also the alphanumeric CNPJ: each character counts as its char code minus 48).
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
  const cnpjText = id => `${id.slice(0, 2)}.${id.slice(2, 5)}.${id.slice(5, 8)}/${id.slice(8, 12)}-${id.slice(12)}`;
  // What a page script found (it is re-checked here, never trusted).
  function cleanFacts(f) {
    if (!f || typeof f !== "object") return null;
    const id = typeof f.cnpj?.id === "string" ? f.cnpj.id.toUpperCase() : "";
    const cnpj = /^[0-9A-Z]{12}\d{2}$/.test(id) && !/^(.)\1{13}$/.test(id) ? {id, valid:cnpjValid(id), shown:cnpjText(id)} : null;
    return {store:f.store === true, cnpj};
  }

  // ---------- Network ----------
  async function getText(url, accept) {
    const c = new AbortController(), timer = setTimeout(() => c.abort(), TIMEOUT);
    try {
      const r = await fetch(url, {headers:{accept}, credentials:"omit", cache:"no-store", signal:c.signal});
      return {status:r.status, text:await r.text(), url:r.url || url};
    } finally { clearTimeout(timer); }
  }
  const getRdap = url => getText(url, "application/rdap+json, application/json;q=0.9");

  // IANA's list of RDAP servers per TLD (kept 7 days). Without it, rdap.org redirects to the right registry.
  let bootstrap = null, bootstrapJob = null, bootstrapRetry = 0;
  async function bootstrapMap() {
    if (!bootstrap) bootstrap = (await local.get(KEY.bootstrap))[KEY.bootstrap] || null;
    if (bootstrap && Date.now() - bootstrap.at < 7 * DAY) return bootstrap.map;
    if (Date.now() < bootstrapRetry) return bootstrap?.map || null;
    bootstrapJob ||= (async () => {
      try {
        const r = await getRdap(BOOTSTRAP);
        const services = r.status === 200 ? JSON.parse(r.text)?.services : null;
        if (!Array.isArray(services)) throw Error("Bad bootstrap file.");
        const map = {};
        for (const [tlds, urls] of services) {
          const base = (Array.isArray(urls) ? urls : []).find(u => /^https:\/\//i.test(u)) || urls?.[0];
          if (typeof base === "string") for (const tld of tlds || []) map[String(tld).toLowerCase()] = base.replace(/\/?$/, "/");
        }
        bootstrap = {at:Date.now(), map};
        await local.set({[KEY.bootstrap]:bootstrap});
      } catch { bootstrapRetry = Date.now() + HOUR; }
      finally { bootstrapJob = null; }
    })();
    await bootstrapJob;
    return bootstrap?.map || null;
  }
  async function rdapBase(tld) {
    if (tld === "br") return BR_RDAP;
    const map = await bootstrapMap();
    return map ? map[tld] || "" : FALLBACK_RDAP;
  }

  function parseRdap(json) {
    const out = {created:null, expires:null, changed:null, registrar:""};
    const fields = {"registration":"created", "expiration":"expires", "last changed":"changed"};
    for (const e of Array.isArray(json?.events) ? json.events : []) {
      const field = fields[String(e?.eventAction || "").toLowerCase()], time = Date.parse(e?.eventDate);
      if (field && Number.isFinite(time) && out[field] == null) out[field] = time;
    }
    const registrar = (Array.isArray(json?.entities) ? json.entities : []).find(e => Array.isArray(e?.roles) && e.roles.includes("registrar"));
    const card = registrar?.vcardArray?.[1], fn = Array.isArray(card) ? card.find(p => Array.isArray(p) && p[0] === "fn") : null;
    if (typeof fn?.[3] === "string") out.registrar = fn[3].trim().slice(0, 120);
    return out;
  }
  async function lookupDomain(domain) {
    const base = await rdapBase(domain.slice(domain.lastIndexOf(".") + 1));
    if (!base) return {error:ERR.noService};
    const source = hostOf(base);
    let r;
    try { r = await getRdap(base + "domain/" + domain); } catch { return {error:ERR.noAnswer, transient:true, source}; }
    if (r.status === 404) return {error:ERR.missing, source};
    if (r.status !== 200) return {error:ERR.noAnswer, transient:true, source};
    let json;
    try { json = JSON.parse(r.text); } catch { return {error:ERR.noAnswer, transient:true, source}; }
    if (json?.errorCode === 404) return {error:ERR.missing, source};
    const info = {...parseRdap(json), source:hostOf(r.url) || source};
    return info.created ? info : {...info, error:ERR.noDate};
  }

  const text = (v, max = 120) => typeof v === "string" ? v.trim().slice(0, max) : "";
  async function lookupCompany(id) {
    let r;
    try { r = await getText(BRASILAPI + id, "application/json"); } catch { return {error:ERR.cnpjNoAnswer, transient:true}; }
    if (r.status === 404) return {missing:true, error:""};
    if (r.status === 400) return {error:ERR.cnpjRejected};
    if (r.status !== 200) return {error:ERR.cnpjNoAnswer, transient:true};
    let j;
    try { j = JSON.parse(r.text); } catch { return {error:ERR.cnpjNoAnswer, transient:true}; }
    const opened = Date.parse(text(j?.data_inicio_atividade, 10) + "T00:00:00Z");
    return {name:text(j?.razao_social), trade:text(j?.nome_fantasia), status:text(j?.descricao_situacao_cadastral, 40).toUpperCase(),
      statusCode:Number(j?.situacao_cadastral) || 0, opened:Number.isFinite(opened) ? opened : null, city:text(j?.municipio, 60), uf:text(j?.uf, 2)};
  }

  // ---------- Storage (one write at a time, so concurrent lookups do not overwrite each other) ----------
  let chain = Promise.resolve();
  function update(key, fallback, fn) {
    const job = chain.then(async () => {
      const next = fn((await local.get(key))[key] ?? fallback);
      await local.set({[key]:next});
      return next;
    });
    chain = job.catch(() => {});
    return job;
  }
  const read = async (key, fallback) => (await local.get(key))[key] ?? fallback;
  const cleanPrefs = v => ({showWarnings:v?.showWarnings !== false});
  const getPrefs = async () => cleanPrefs(await read(KEY.prefs, {}));

  const fresh = (e, now) => !!e && now - e.checkedAt < (e.transient ? TTL.transient : e.error || e.missing ? TTL.failed : TTL.ok);
  function saveEntry(key, max, id, entry) {
    return update(key, {}, all => {
      all[id] = entry;
      const keys = Object.keys(all);
      if (keys.length > max) {
        keys.sort((a, b) => (all[a].checkedAt || 0) - (all[b].checkedAt || 0));
        for (const k of keys.slice(0, keys.length - max)) delete all[k];
      }
      return all;
    });
  }
  // One lookup per domain or CNPJ at a time: later callers share the running one.
  const inflight = new Map();
  function cachedLookup(key, max, id, force, run) {
    const slot = key + ":" + id;
    if (inflight.has(slot)) return inflight.get(slot);
    const job = (async () => {
      const now = Date.now();
      if (!force) {
        const hit = (await read(key, {}))[id];
        if (fresh(hit, now)) return hit;
      }
      const entry = {...await run(id), checkedAt:now};
      await saveEntry(key, max, id, entry);
      return entry;
    })().finally(() => inflight.delete(slot));
    inflight.set(slot, job);
    return job;
  }
  const resolveDomain = (domain, force) => cachedLookup(KEY.domains, CACHE_MAX, domain, force, lookupDomain);
  const resolveCompany = (id, force) => cachedLookup(KEY.companies, COMPANY_MAX, id, force, lookupCompany);

  // ---------- Signals and verdict ----------
  const ageDays = (time, now) => Math.max(0, Math.floor((now - time) / DAY));
  const ageVerdict = days => days < 90 ? "danger" : days < 365 ? "caution" : "ok";
  const RANK = {danger:3, caution:2, ok:1, info:0};
  const ORDER = ["brand", "cnpj", "age", "punycode", "https"];
  // The worst signal sets the verdict; info signals never do.
  function merge(signals) {
    const best = Math.max(0, ...signals.map(s => RANK[s.level] || 0));
    return ["unknown", "ok", "caution", "danger"][best];
  }
  function companySignal(cnpj, e, now) {
    if (!cnpj.valid) return {kind:"cnpj", level:"danger", status:"invalid", cnpj:cnpj.shown};
    const base = {kind:"cnpj", cnpj:cnpj.shown, checkedAt:e.checkedAt};
    if (e.missing) return {...base, level:"caution", status:"notFound"};
    if (e.error) return {...base, level:"info", status:"failed", error:e.error};
    const company = {name:e.name, trade:e.trade, status:e.status, opened:e.opened, city:e.city, uf:e.uf};
    if (INACTIVE.has(e.status) || INACTIVE_CODES.has(e.statusCode)) return {...base, level:"danger", status:"inactive", company};
    const active = e.status === "ATIVA" || e.statusCode === 2;
    if (active && e.opened && ageDays(e.opened, now) < 180) return {...base, level:"caution", status:"new", days:ageDays(e.opened, now), company};
    return {...base, level:active ? "ok" : "info", status:active ? "active" : "other", company};
  }

  // Everything the popup and the page warning show for one site.
  async function evaluate({site, host, https, facts, force}) {
    const r = {domain:site.domain, platform:site.platform, verdict:"known", signals:[], created:null, expires:null, registrar:"",
      age:null, error:"", checkedAt:null, source:""};
    if (KNOWN.has(site.domain)) return r;
    const store = facts?.store === true, cnpj = facts?.cnpj || null;
    const [d, company] = await Promise.all([site.platform ? null : resolveDomain(site.domain, force), cnpj?.valid ? resolveCompany(cnpj.id, force) : null]);
    const now = Date.now(), signals = [];
    if (d) Object.assign(r, {created:d.created ?? null, expires:d.expires ?? null, registrar:d.registrar || "", error:d.error || "",
      checkedAt:d.checkedAt, source:d.source || ""});
    else r.error = ERR.platform;
    if (r.created) {
      const days = ageDays(r.created, now);
      r.age = {days, months:Math.floor(days / 30.4375), years:Math.floor(days / 365.25)};
      signals.push({kind:"age", level:ageVerdict(days), created:r.created, age:r.age, source:r.source, checkedAt:r.checkedAt});
    } else signals.push({kind:"age", level:"info", error:r.error, source:r.source, checkedAt:r.checkedAt});
    if (store) {
      const brand = brandOf(host, site);
      if (brand) signals.push({kind:"brand", level:"danger", ...brand});
      if (String(host).split(".").some(l => l.toLowerCase().startsWith("xn--"))) signals.push({kind:"punycode", level:"caution", host:String(host).toLowerCase()});
      if (!https) signals.push({kind:"https", level:"caution"});
    }
    if (cnpj) signals.push(companySignal(cnpj, company || {}, now));
    else if (store && site.domain.endsWith(".br")) signals.push({kind:"cnpj", level:"info", status:"none"});
    signals.sort((a, b) => RANK[b.level] - RANK[a.level] || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    r.signals = signals;
    r.verdict = merge(signals);
    return r;
  }

  // ---------- Messages ----------
  const fromPopup = s => s.id === chrome.runtime.id && String(s.url || "").startsWith(chrome.runtime.getURL("apps/" + APP + "/"));
  const fromPage = s => s.id === chrome.runtime.id && !!s.tab && /^https?:/i.test(String(s.url || ""));

  async function pageCheck(m, s) {
    const host = typeof m.host === "string" && m.host.length <= 253 ? m.host.toLowerCase() : "";
    if (!host || host !== hostOf(s.url).toLowerCase()) throw Error(ERR.refused);
    const site = siteOf(host), [prefs, dismissed] = await Promise.all([getPrefs(), read(KEY.dismissed, [])]);
    if (!site) return {domain:"", verdict:"none", showWarnings:prefs.showWarnings, dismissed:false};
    const silenced = dismissed.includes(site.domain);
    // Warnings off: no automatic lookups at all; the popup still checks on demand.
    if (!prefs.showWarnings) return {domain:site.domain, verdict:"off", showWarnings:false, dismissed:silenced};
    // The page script only asks on store pages.
    const facts = {...cleanFacts(m.facts), store:true};
    const r = await evaluate({site, host, https:/^https:/i.test(s.url), facts, force:false});
    await update(KEY.history, [], list => [{domain:r.domain, verdict:r.verdict, at:Date.now()}, ...list.filter(x => x.domain !== r.domain)].slice(0, HISTORY_MAX));
    return {...r, showWarnings:true, dismissed:silenced};
  }
  async function dismiss(m, s) {
    // A page script can only silence its own site; the popup names the domain.
    const domain = siteOf(fromPopup(s) ? m.domain : hostOf(s.url))?.domain;
    if (!domain) throw Error(ERR.noDomain);
    const on = m.on !== false;
    const list = await update(KEY.dismissed, [], list => {
      const rest = list.filter(d => d !== domain);
      return (on ? [domain, ...rest] : rest).slice(0, DISMISSED_MAX);
    });
    return {dismissed:list};
  }
  async function urlCheck(m) {
    let u = null;
    try { u = new URL(String(m.url || "")); } catch {}
    if (!u || !/^https?:$/.test(u.protocol)) throw Error(ERR.notWeb);
    const site = siteOf(u.hostname);
    if (!site) throw Error(ERR.noDomain);
    const [r, dismissed] = await Promise.all([
      evaluate({site, host:u.hostname, https:u.protocol === "https:", facts:cleanFacts(m.facts), force:m.force === true}),
      read(KEY.dismissed, [])]);
    return {...r, dismissed:dismissed.includes(site.domain)};
  }
  async function savePrefs(value) {
    const prefs = await getPrefs();
    if (!value || typeof value !== "object") return prefs;
    const next = cleanPrefs({...prefs, ...value});
    await local.set({[KEY.prefs]:next});
    return next;
  }

  async function handle(m, s) {
    await Hub.ready;
    if (!Hub.isEnabled(APP)) throw Error(ERR.off);
    if (m.op === APP + ".check" && fromPage(s)) return pageCheck(m, s);
    if (m.op === APP + ".dismiss" && (fromPage(s) || fromPopup(s))) return dismiss(m, s);
    if (!fromPopup(s)) throw Error(ERR.refused);
    switch (m.op) {
      case APP + ".checkUrl": return urlCheck(m);
      case APP + ".history": {
        const [history, dismissed, prefs] = await Promise.all([read(KEY.history, []), read(KEY.dismissed, []), getPrefs()]);
        return {history, dismissed, prefs};
      }
      case APP + ".prefs": return savePrefs(m.value);
      case APP + ".clear": {
        const job = chain.then(() => local.remove([KEY.history, KEY.domains, KEY.companies]));
        chain = job.catch(() => {});
        await job;
        return {};
      }
      default: throw Error("Unknown command.");
    }
  }
  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;
    handle(m, s).then(data => respond({ok:true, data}), e => respond({ok:false, error:e?.message || "Something went wrong."}));
    return true;
  });

  Hub.register(APP, {busy:() => inflight.size > 0});
})();
