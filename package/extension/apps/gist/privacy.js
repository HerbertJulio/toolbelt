// Gist memory rules: which addresses are never remembered, and the address Gist keeps for a page.
// Used by the service worker (before anything is stored) and by the popup (to explain why a page is skipped).
// The domain lists and words are matching data. Page-side checks (password and card fields) live in page.js.
(() => {
  "use strict";
  const list = s => s.split(/\s+/).filter(Boolean);

  // Brazilian banks, fintechs, brokers and payment apps, plus the main international ones.
  const FINANCE = list(`bb.com.br bancobrasil.com.br caixa.com.br itau.com.br itau.com itau bradesco.com.br bradesco
    santander.com.br nubank.com.br nubank.com inter.co bancointer.com.br c6bank.com.br c6bank.com original.com.br bancooriginal.com.br
    sicredi.com.br sicoob.com.br banrisul.com.br bancopan.com.br bmg.com.br bancobmg.com.br safra.com.br btgpactual.com
    btgpactual.com.br xpi.com.br xp.com.br rico.com.vc clear.com.br modal.com.br modalmais.com.br nuinvest.com.br easynvest.com.br
    picpay.com mercadopago.com.br mercadopago.com pagseguro.uol.com.br pagseguro.com.br pagbank.com.br neon.com.br next.me
    agibank.com.br daycoval.com.br bv.com.br bancobv.com.br banestes.com.br brb.com.br basa.com.br bancoamazonia.com.br
    citibank.com.br hsbc.com.br digio.com.br willbank.com.br iti.itau amedigital.com recargapay.com.br stone.com.br ton.com.br
    sofisa.com.br sofisadireto.com.br bancomercantil.com.br banese.com.br banpara.b.br genialinvestimentos.com.br orama.com.br
    warren.com.br toroinvestimentos.com.br avenue.us nomadglobal.com wise.com paypal.com binance.com mercadobitcoin.com.br
    foxbit.com.br novadax.com.br coinbase.com investidor.b3.com.br serasa.com.br credicard.com.br americanexpress.com
    chase.com bankofamerica.com wellsfargo.com citi.com hsbc.com revolut.com n26.com schwab.com fidelity.com vanguard.com
    robinhood.com etrade.com interactivebrokers.com capitalone.com discover.com usbank.com ally.com sofi.com chime.com venmo.com
    cash.app monzo.com barclays.co.uk lloydsbank.com natwest.com bbva.com santander.com kraken.com`);
  const FINANCE_WORDS = /bank|banco|investimento|corretora|financeira|fintech|creditcard|cartaodecredito/;
  const EMAIL = list(`mail.google.com inbox.google.com outlook.live.com outlook.office.com outlook.office365.com outlook.com
    hotmail.com mail.yahoo.com mail.proton.me proton.me protonmail.com mail.aol.com mail.zoho.com mail.uol.com.br email.uol.com.br
    app.tuta.com tutanota.com fastmail.com mail.terra.com.br webmail.terra.com.br mail.bol.uol.com.br`);
  const HEALTH = list(`unimed.coop.br hapvida.com.br gndi.com.br amil.com.br sulamericasaude.com.br bradescosaude.com.br dasa.com.br
    fleury.com.br einstein.br hospitalsiriolibanes.org.br drconsulta.com doctoralia.com.br labsabin.com.br hermespardini.com.br
    delboni.com.br lavoisier.com.br memed.com.br mychart.com conectesus.saude.gov.br`);
  const HEALTH_WORDS = /saude|health|hospital|clinica|clinic|medical|paciente|patient|telemedicina|laboratorio|unimed/;
  const MESSAGING = list(`web.whatsapp.com whatsapp.com messenger.com web.telegram.org telegram.org discord.com discordapp.com
    app.slack.com slack.com chat.google.com web.skype.com web.snapchat.com`);
  const MESSAGING_PATHS = [["facebook.com", /^\/messages/], ["instagram.com", /^\/direct/], ["x.com", /^\/(?:i\/chat|messages)/],
    ["twitter.com", /^\/messages/], ["linkedin.com", /^\/messaging/], ["tiktok.com", /^\/messages/], ["reddit.com", /^\/(?:message|chat)/],
    ["mail.google.com", /^\/chat/]];
  const FILES = list(`docs.google.com drive.google.com photos.google.com onedrive.live.com sharepoint.com dropbox.com icloud.com`);
  const SEARCH_HOSTS = /(?:^|\.)(?:google|bing|duckduckgo|yahoo|yandex|ecosia|startpage|baidu|search\.brave|qwant|ask)\.[a-z.]+$/;
  const ENGINE_PATH = /^\/(?:search|s|web|html|images|videos|news)?\/?$/i;
  const SEARCH_SEGMENT = /^(?:search|busca|buscar|pesquisa|pesquisar|results|resultados|resultado-da-busca)$/i;
  const SEARCH_PARAMS = ["q", "query", "search", "search_query", "busca", "termo", "keyword", "keywords", "k", "s", "p", "text", "wd"];
  const ACCOUNT_HOST = /^(?:login|logon|auth|accounts?|id|sso|signin|secure|checkout|pay|payments?|wallet|conta|minhaconta|banking|ib|internetbanking|myaccount)\./;
  // Whole path segments only: a news slug like "/conta-de-luz-sobe" is fine, "/minha-conta/pedidos" is not.
  const ACCOUNT_SEGMENT = /^(?:login|log-in|logon|signin|sign-in|sign_in|signup|sign-up|register|registro|cadastro|cadastrar|entrar|auth|oauth2?|sso|saml|account|accounts|my-account|myaccount|minha-conta|minhaconta|conta|checkout|carrinho|cart|basket|buy|pagamento|pagamentos|payment|payments|pay|billing|fatura|faturas|boleto|wallet|carteira|password|senha|reset-password|recuperar-senha|2fa|mfa|verify|verificacao|orders|pedidos|meus-pedidos|logout|sair)(?:\.(?:php|aspx?|html?|jsp|do|cgi))?$/i;

  const ends = (host, domain) => host === domain || host.endsWith("." + domain);
  const anyEnds = (host, domains) => domains.some(d => d.includes(".") ? ends(host, d) : host.split(".").includes(d));
  const bare = host => host.replace(/^www\./, "");

  // Why Gist never remembers this address ("" means it may). Reasons are keys the popup translates.
  function check(href) {
    let u;
    try { u = new URL(href); } catch { return "address"; }
    if (!/^https?:$/.test(u.protocol)) return "address";
    const host = bare(u.hostname.toLowerCase()), labels = host.replace(/\.(?:com|net|org|gov|edu)?\.?[a-z]{2}$|\.[a-z]+$/, "");
    if (host === "localhost" || /^(?:127|10)\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\.|^\[|\.(?:local|internal|lan|home|test)$/.test(host)) return "local";
    if (/\.gov(?:\.[a-z]{2,3})?$|^gov\.br$|\.mil(?:\.[a-z]{2})?$|\.(?:jus|mp|leg)\.br$|\.gob\.[a-z]{2}$|\.gouv\.[a-z]{2}$|\.gc\.ca$/.test(host)) return "government";
    if (anyEnds(host, EMAIL) || /^(?:web)?mail\./.test(host)) return "email";
    if (anyEnds(host, MESSAGING) || MESSAGING_PATHS.some(([d, re]) => ends(host, d) && re.test(u.pathname))) return "messaging";
    if (anyEnds(host, FINANCE) || FINANCE_WORDS.test(labels)) return "finance";
    if (anyEnds(host, HEALTH) || HEALTH_WORDS.test(labels)) return "health";
    if (anyEnds(host, FILES)) return "files";
    const segments = u.pathname.split("/").filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
    if (ACCOUNT_HOST.test(host) || segments.some(s => ACCOUNT_SEGMENT.test(s))) return "account";
    if (SEARCH_HOSTS.test(host) && (ENGINE_PATH.test(u.pathname) || u.searchParams.has("q"))) return "search";
    if (segments.slice(0, 3).some(s => SEARCH_SEGMENT.test(s))) return "search";
    if (SEARCH_PARAMS.some(k => (u.searchParams.get(k) || "").trim() && !(k === "p" && /^\d+$/.test(u.searchParams.get(k))))) return "search";
    return "";
  }

  // Query parameters that name the page itself (everything else, like utm_*, is dropped).
  const KEEP = new Set(["v", "id", "p", "page_id", "t", "topic", "item", "article", "artigo", "post", "story", "curid", "title", "doc",
    "pid", "aid", "cod", "codigo", "noticia", "materia", "newsid", "storyid", "postid", "threadid", "showtopic", "tid"]);
  // The address to open and the key that identifies the page (no www., no trailing slash, no tracking).
  function clean(href) {
    const u = new URL(href);
    u.hash = "";
    let host = u.hostname.toLowerCase();
    if (host === "youtu.be") { const v = u.pathname.slice(1); u.hostname = host = "www.youtube.com"; u.pathname = "/watch"; u.search = "?v=" + v; }
    if (host === "m.youtube.com") u.hostname = host = "www.youtube.com";
    const youtube = ends(host, "youtube.com");
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) if (v && (youtube ? k === "v" : KEEP.has(k.toLowerCase()))) keep.append(k, v);
    keep.sort();
    u.search = keep.toString();
    const url = u.toString();
    const key = bare(host) + (u.port ? ":" + u.port : "") + (u.pathname.replace(/\/+$/, "") || "/") + (u.search || "");
    return {url, key, host:bare(host)};
  }
  // "example.com" also covers "www.example.com" and "blog.example.com".
  const ignored = (href, sites) => {
    let host;
    try { host = bare(new URL(href).hostname.toLowerCase()); } catch { return false; }
    return (sites || []).some(s => ends(host, s));
  };
  // Turns what the user typed ("https://www.site.com/x", "site.com") into a bare host name.
  function siteOf(text) {
    let s = String(text || "").trim().toLowerCase();
    if (!s) return "";
    if (!/^[a-z]+:\/\//.test(s)) s = "https://" + s;
    try { const h = bare(new URL(s).hostname); return /^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(h) ? h : ""; } catch { return ""; }
  }

  globalThis.GistPrivacy = Object.freeze({check, clean, ignored, siteOf});
})();
