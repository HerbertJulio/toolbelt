// CleanLink rules and cleaner: takes a link, gives it back without trackers.
// Plain JavaScript with no DOM and no network, shared by the service worker (importScripts), the popup,
// the page script and the unit tests in Node. Nothing here ever fetches a link to find where it goes.
//
// To support another site, add an entry to SITES (tracking parameters, the parameters it needs, a short
// canonical form) or to REDIRECTS (a wrapper link that carries the real address in one parameter).
(() => {
  "use strict";
  if (globalThis.CleanLink) return;

  // ---------- Tracking parameters removed on every site ----------
  // Parameter names are compared in lowercase. A RegExp covers a family of names.
  // Only names that are never a site's own setting belong here: "ref", "si", "tag" or "s" mean
  // different things on different sites, so they live in SITES.
  const EVERYWHERE = [
    /^utm_/,                                            // Google Analytics campaigns: utm_source, utm_medium, utm_campaign...
    "gclid", "gclsrc", "dclid", "gbraid", "wbraid",     // Google Ads clicks
    "gad_source", "gad_campaignid", "srsltid",          // Google Ads and Merchant Center
    "_ga", "_gl",                                       // Google Analytics cross-site linker
    "fbclid", "mibextid", "fb_action_ids", "fb_action_types", "fb_ref", "fb_source", // Facebook
    "igshid", "igsh",                                   // Instagram share
    "msclkid",                                          // Microsoft Ads
    "yclid", "ysclid", "_openstat",                     // Yandex
    "ttclid",                                           // TikTok Ads
    "twclid",                                           // X (Twitter) Ads
    "li_fat_id",                                        // LinkedIn Ads
    "sccid",                                            // Snapchat Ads
    "epik",                                             // Pinterest
    "rdt_cid",                                          // Reddit Ads
    "mc_cid", "mc_eid",                                 // Mailchimp newsletters
    "_hsenc", "_hsmi", "__hstc", "__hssc", "__hsfp", "hsctatracking", /^hsa_/, // HubSpot
    "mkt_tok",                                          // Marketo newsletters
    "_kx",                                              // Klaviyo newsletters
    "_bhlid",                                           // beehiiv newsletters
    "ck_subscriber_id",                                 // Kit (ConvertKit) newsletters
    "ml_subscriber", "ml_subscriber_hash",              // MailerLite newsletters
    "oly_anon_id", "oly_enc_id",                        // Omeda newsletters
    "vero_id", "vero_conv",                             // Vero newsletters
    "vgo_ee",                                           // ActiveCampaign newsletters
    "wt.mc_id", "wt_mc",                                // Webtrends
    "s_kwcid", "ef_id",                                 // Adobe Advertising
    /^pk_(campaign|kwd|keyword|source|medium|content|cid)$/, /^mtm_/, // Matomo (Piwik) campaigns
    "irclickid", "irgwc",                               // Impact affiliate clicks
    "ranmid", "raneaid", "ransiteid",                   // Rakuten affiliate clicks
    "_branch_match_id", "_branch_referrer",             // Branch app links
    "tt_medium", "tt_content",                          // Twitch
    "rb_clickid"                                        // Rockerbox
  ];

  // ---------- Domains ----------
  const GOOGLE = /(^|\.)google\.(com|[a-z]{2}|com?\.[a-z]{2})$/;
  const AMAZON = /(^|\.)amazon\.(com|ca|cn|de|es|fr|in|it|nl|pl|sa|se|sg|ae|eg|co\.(uk|jp|za)|com\.(br|mx|au|tr|be))$/;
  const MERCADO_LIVRE = /(^|\.)mercado(livre|libre)\.(com|com\.[a-z]{2}|[a-z]{2})$/;
  const SHOPEE = /(^|\.)shopee\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
  const EBAY = /(^|\.)ebay\.(com|ca|de|fr|it|es|nl|at|ch|ie|pl|be|co\.uk|com\.(au|sg|my|hk))$/;

  // ---------- Site rules ----------
  // site:      name shown to the user
  // hosts:     domains the rule covers (subdomains included), or a RegExp tested against the host name
  // when:      optional (url) => boolean, to apply the rule to some pages only
  // remove:    the site's own tracking parameters (lowercase; RegExp for a family)
  // keep:      parameters the site needs; never removed, even when a tracking name matches
  // path:      optional (pathname) => pathname without tracking segments
  // canonical: optional ({url, params}) => {host?, path, keep, moved?, hash?} for a shorter link to the same
  //            page, or null to leave the address as it is. "params" are the parameters left after removal
  //            ({name, key, value}); "keep" lists the ones the short link carries, "moved" the ones it carries
  //            in its path instead (not reported as removed).
  const SITES = [
    {
      // youtube.com/watch?v=<id>&t=42 -> youtu.be/<id>?t=42 (playlists and comment links keep the long form)
      site: "YouTube",
      hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
      remove: ["si", "feature", "pp", "ab_channel", "app", "embeds_referring_euri", "embeds_referring_origin", "source_ve_path"],
      keep: ["v", "t", "list", "index", "start", "end", "lc", "time_continue", "search_query"],
      canonical({url, params}) {
        const host = url.hostname.replace(/^(www|m)\./, "");
        if (host !== "youtube.com") return null;  // music.youtube.com and others stay on their own site
        let id = null;
        if (url.pathname === "/watch") id = params.find(p => p.key === "v")?.value;
        else id = (/^\/live\/([\w-]{11})\/?$/.exec(url.pathname) || [])[1];
        if (!id || !/^[\w-]{11}$/.test(id)) return null;
        if (params.some(p => p.key !== "v" && p.key !== "t")) return null;
        return {host: "youtu.be", path: "/" + id, keep: ["t"], moved: ["v"], hash: false};
      }
    },
    {
      site: "Spotify",
      hosts: ["spotify.com", "spotify.link"],
      remove: ["si", "dlsi", "pi"]
    },
    {
      // amazon.com.br/<title>/dp/<ASIN>/ref=...?tag=... -> amazon.com.br/dp/<ASIN>
      site: "Amazon",
      hosts: AMAZON,
      remove: ["tag", "ref", "ref_", "_encoding", "linkcode", "linkid", "ascsubtag", "creative", "creativeasin", "camp",
        "qid", "sr", "sprefix", "crid", "dib", "dib_tag", "content-id", "social_share", "starsleft", "skiptwisterog",
        "spia", "ms3_c", "refrid", "dchild", "hsa_cr_id", "aaxitk", /^pd_rd_/, /^pf_rd_/, /^sb-ci-/, /^cv_ct_/],
      keep: ["k", "i", "rh", "page", "node", "bbn"],
      path: p => p.replace(/\/ref=[^/]*\/?$/i, ""),   // "/ref=sr_1_3" at the end of the path is a click tracker
      canonical({url}) {
        const m = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin|o\/asin)\/([A-Z0-9]{10})(?:\/|$)/i.exec(url.pathname);
        return m ? {path: "/dp/" + m[1].toUpperCase(), keep: [], hash: false} : null;
      }
    },
    {
      // produto.mercadolivre.com.br/MLB-<id>-<title>-_JM#position=... -> produto.mercadolivre.com.br/MLB-<id>-_JM
      // mercadolivre.com.br/<title>/p/MLB<id>?pdp_filters=... -> mercadolivre.com.br/p/MLB<id>
      site: "Mercado Livre",
      hosts: MERCADO_LIVRE,
      remove: [/^matt_/, "tracking_id", "position", "search_layout", "type", "is_advertising", /^ad_/, /^reco_/,
        "c_id", "c_uid", "c_element_order", "c_campaign", "c_label", "c_container_id", "c_element_id", "c_global_position",
        "polycard_client", "deal_print_id", "forceinapp", "sid"],
      keep: ["variation", "variation_id", "searchvariation", "pdp_filters", "wid", "item_id"],
      canonical({url, params}) {
        const item = /^\/(ML[A-Z])-(\d{6,})(?:-[^/]*)?$/.exec(url.pathname);
        if (item) return {path: "/" + item[1] + "-" + item[2] + "-_JM", keep: ["variation", "variation_id"], hash: false};
        const product = /^\/(?:[^/]+\/)?(p|up)\/(ML[A-Z]U?\d{5,})\/?$/.exec(url.pathname);
        if (!product) return null;
        // A catalog page filtered to one seller's listing keeps that filter; other filters are just search context.
        const seller = params.some(p => p.key === "pdp_filters" && /item_id/i.test(p.value));
        return {path: "/" + product[1] + "/" + product[2], keep: seller ? ["pdp_filters"] : [], hash: false};
      }
    },
    {
      // pt.aliexpress.com/item/<id>.html?spm=...&algo_pvid=... -> pt.aliexpress.com/item/<id>.html
      site: "AliExpress",
      hosts: ["aliexpress.com", "aliexpress.us", "aliexpress.ru"],
      remove: ["spm", "scm", "scm_id", "scm-url", "algo_pvid", "algo_exp_id", "algo_expid", "btsid", "ws_ab_test",
        /^pdp_/, "utparam", "utparam-url", "curpagelogid", /^aff_/, "sk", "terminal_id", "afsmartredirect", "gatewayadapt",
        /^_randl_/, "src", "srcsns", "spreadtype", "social_params", "biztype", "businesstype", "shareid", "sourcetype",
        "tt", "gps-id", "mall_affr", "dp", "cv", "af", "cn"],
      keep: ["sku_id", "skuid", "searchtext", "page"],
      canonical({url}) {
        const m = /^\/(?:item|i)\/(\d+)\.html$/.exec(url.pathname);
        return m ? {path: "/item/" + m[1] + ".html", keep: ["sku_id", "skuid"], hash: false} : null;
      }
    },
    {
      // shopee.com.br/<title>-i.<shop>.<item>?sp_atk=... -> shopee.com.br/product/<shop>/<item>
      site: "Shopee",
      hosts: SHOPEE,
      remove: ["sp_atk", "xptdk", "uls_trackid", "smtt", "mmp_pid", "is_from_login", "publish_id", "share_channel_code",
        "deep_and_deferred", "extraparams", "__mobile__", /^af_/],
      keep: ["keyword", "page"],
      canonical({url}) {
        const m = /-i\.(\d+)\.(\d+)\/?$/.exec(url.pathname) || /^\/(?:product|opaanlp|universal-link\/product)\/(\d+)\/(\d+)\/?$/.exec(url.pathname);
        return m ? {path: "/product/" + m[1] + "/" + m[2], keep: [], hash: false} : null;
      }
    },
    {
      // magazineluiza.com.br/<title>/p/<id>/<dept>/<cat>/?utm_...&seller_id=x -> the same path with only seller_id.
      // Magalu's product address needs its title and categories, so the path stays whole.
      site: "Magazine Luiza",
      hosts: ["magazineluiza.com.br"],
      keep: ["seller_id"],
      canonical({url}) {
        return /\/p\/[a-z0-9]+\//i.test(url.pathname + "/") ? {path: url.pathname, keep: ["seller_id"], hash: false} : null;
      }
    },
    {
      // kabum.com.br/produto/<id>/<title>?gclid=... -> kabum.com.br/produto/<id> (the site adds the title back)
      site: "KaBuM!",
      hosts: ["kabum.com.br"],
      canonical({url}) {
        const m = /^\/produto\/(\d+)(?:\/|$)/.exec(url.pathname);
        return m ? {path: "/produto/" + m[1], keep: [], hash: false} : null;
      }
    },
    {
      // ebay.com/itm/<title>/<id>?_trkparms=... -> ebay.com/itm/<id> (a chosen variation stays)
      site: "eBay",
      hosts: EBAY,
      remove: ["_trkparms", "_trksid", "hash", "amdata", "mkevt", "mkcid", "mkrid", "campid", "toolid", "customid",
        "ssspo", "sssrc", "ssuid", "widget_ver", "media"],
      keep: ["var", "_nkw"],
      canonical({url}) {
        const m = /^\/itm\/(?:[^/]+\/)?(\d{9,})\/?$/.exec(url.pathname);
        return m ? {path: "/itm/" + m[1], keep: ["var"], hash: false} : null;
      }
    },
    {
      site: "Americanas",
      hosts: ["americanas.com.br", "submarino.com.br", "shoptime.com.br"],
      remove: ["opn", "epar", "chave", /^pfm_/]
    },
    {
      site: "Shein",
      hosts: ["shein.com", "shein.com.br"],
      remove: ["src_identifier", "src_module", "src_tab_page_id", "scici", "ici", "url_from", "share_type", "onelink", "requestid"]
    },
    {
      site: "Google",
      hosts: GOOGLE,
      // Search and Maps; a /url link with no address is left alone, and Docs or Drive have a rule of their own.
      when: url => /^(www\.)?google\./.test(url.hostname) && url.pathname !== "/url",
      remove: ["ei", "ved", "uact", "oq", "gs_lcp", "gs_lp", "gs_lcrp", "gs_ssp", "gs_l", "sclient", "sxsrf", "aqs",
        "sourceid", "bih", "biw", "dpr", "rlz", "sca_esv", "sca_upv", "iflsig", "fbs", "client", "source", "sa", "stick",
        "prmd", "mstk", "csui", "uds", "ictx", "vet", "cshid", "entry", "g_ep", "g_st"],
      keep: ["q", "tbm", "tbs", "udm", "start", "num", "hl", "gl", "lr", "safe", "ie", "oe", "kgmid"]
    },
    {
      // Sharing a Doc adds the sharer's account id (ouid) and how it was shared (usp).
      site: "Google Docs",
      hosts: ["docs.google.com", "drive.google.com"],
      remove: ["usp", "ouid"]
    },
    {
      site: "Bing",
      hosts: ["bing.com"],
      remove: ["form", "cvid", "pq", "sc", "qs", "sk", "sp", "ghsh", "ghacc", "ghpl", "ghc", "lq", "pc", "refig"],
      keep: ["q", "first", "count", "setlang", "cc", "filters"]
    },
    {
      site: "Facebook",
      hosts: ["facebook.com", "fb.com", "fb.watch", "messenger.com"],
      remove: ["__tn__", /^__cft__/, /^__xts__/, "eid", "rdid", "share_url", "sfnsn", "paipv", "_rdr", "_rdc", "ref", "fref",
        "hc_ref", "hc_location", "comment_tracking", "acontext", "notif_id", "notif_t", "dti", "extid"],
      keep: ["id", "v", "fbid", "story_fbid", "set", "comment_id", "reply_comment_id", "q"]
    },
    {
      site: "Instagram",
      hosts: ["instagram.com"],
      remove: ["ig_rid", "ig_mid"],
      keep: ["img_index"]
    },
    {
      site: "Threads",
      hosts: ["threads.net", "threads.com"],
      remove: ["xmt", "slof"]
    },
    {
      // A shared post carries s=20 and t=<sharer token>; x.com uses neither for anything else.
      site: "X",
      hosts: ["x.com", "twitter.com"],
      remove: ["ref_src", "ref_url", "s", "t"],
      keep: ["q", "src", "f"]
    },
    {
      // Shared links carry the sharer's id and device details.
      site: "TikTok",
      hosts: ["tiktok.com"],
      remove: ["_r", "_t", "_d", "_svg", "is_from_webapp", "sender_device", "sender_web_id", "is_copy_url", "web_id",
        "checksum", "sec_uid", "sec_user_id", "share_app_id", "share_item_id", "share_link_id", "share_author_id",
        "social_sharing", "tt_from", "u_code", "user_id", "timestamp", "source", "refer", "referer_url",
        "referer_video_id", "enter_from", "enter_method", "preview_pb", "item_author_type", "embed_source"],
      keep: ["q", "lang"]
    },
    {
      // Email links may carry a one-time sign-in token (otptoken): never share it.
      site: "LinkedIn",
      hosts: ["linkedin.com"],
      remove: ["trk", "trkinfo", "trkemail", "trackingid", "refid", "lipi", "lici", "licu", "midtoken", "midsig", "eid",
        "otptoken", "originalsubdomain", "rcm", "original_referer"],
      keep: ["currentjobid", "keywords"]
    },
    {
      site: "Reddit",
      hosts: ["reddit.com", "redd.it"],
      remove: ["share_id", "rdt", "ref", "ref_source", "ref_campaign", "correlation_id", "$deep_link", "$3p", "$original_url", "post_index"],
      keep: ["context", "sort"]
    },
    {
      // "sk" opens a members-only story for friends: it stays.
      site: "Medium",
      hosts: ["medium.com"],
      remove: ["source"],
      keep: ["sk"]
    },
    {
      // r=<code> credits the person who shared the post.
      site: "Substack",
      hosts: ["substack.com"],
      remove: ["r", "publication_id", "post_id", "isfreemail", "triedredirect", "triggershare", "showwelcomeonshare"]
    },
    {
      site: "Pinterest",
      hosts: ["pinterest.com", "pin.it"],
      remove: ["invite_code", "sender", "sfo"]
    },
    {
      site: "Netflix",
      hosts: ["netflix.com"],
      remove: ["trackid", "trkid", "tctx"],
      keep: ["jbv"]
    }
  ];

  // ---------- Redirect links ----------
  // A redirect link carries the real address in one parameter; the real address is taken from the link itself.
  // Short links (bit.ly, t.co, amzn.to, lnkd.in...) hide it on the server and stay as they are.
  // param: names tried in order. relative: the value may be a path on the same site.
  const REDIRECTS = [
    {site: "Google", hosts: GOOGLE, path: /^\/url$/, param: ["q", "url"]},                        // google.com/url?q=<link>
    {site: "Facebook", hosts: ["l.facebook.com", "lm.facebook.com", "l.messenger.com"], path: /^\/l\.php$/, param: ["u"]},
    {site: "Instagram", hosts: ["l.instagram.com"], param: ["u"]},
    {site: "Threads", hosts: ["l.threads.net", "l.threads.com"], param: ["u"]},
    {site: "YouTube", hosts: ["youtube.com"], path: /^\/redirect$/, param: ["q"]},                // links in video descriptions
    {site: "YouTube", hosts: ["youtube.com"], path: /^\/attribution_link$/, param: ["u"], relative: true},
    {site: "LinkedIn", hosts: ["linkedin.com"], path: /^\/(safety\/go|redir\/redirect|redir\/general-malware-page)\/?$/, param: ["url"]},
    {site: "Outlook", hosts: [/\.safelinks\.protection\.outlook\.com$/], param: ["url"]},          // Microsoft Safe Links in email
    {site: "Steam", hosts: ["steamcommunity.com"], path: /^\/linkfilter\/?$/, param: ["u", "url"]},
    {site: "Slack", hosts: ["slack-redir.net"], path: /^\/link$/, param: ["url"]},
    {site: "DuckDuckGo", hosts: ["duckduckgo.com"], path: /^\/l\/?$/, param: ["uddg"]},
    {site: "Reddit", hosts: ["out.reddit.com"], param: ["url"]},
    {site: "VK", hosts: ["vk.com"], path: /^\/away\.php$/, param: ["to"]}
  ];

  // ---------- Matching ----------
  const onHost = (hosts, host) => hosts instanceof RegExp ? hosts.test(host)
    : hosts.some(h => h instanceof RegExp ? h.test(host) : host === h || host.endsWith("." + h));
  const listed = (list, key) => list.some(n => n instanceof RegExp ? n.test(key) : n === key);
  const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };

  // "a=1&b=2" -> [{raw, name, key, value}] keeping each piece exactly as written.
  function split(text) {
    return text.split("&").filter(Boolean).map(raw => {
      const i = raw.indexOf("="), name = decode(i < 0 ? raw : raw.slice(0, i));
      return {raw, name, key: name.toLowerCase(), value: i < 0 ? "" : decode(raw.slice(i + 1).replace(/\+/g, " "))};
    });
  }
  const isTracker = (rule, key) => !(rule?.keep || []).includes(key) && (listed(EVERYWHERE, key) || listed(rule?.remove || [], key));

  const parse = text => { try { return new URL(text); } catch { return null; } };
  const isWeb = u => !!u && (u.protocol === "http:" || u.protocol === "https:");

  // Exactly one web address, as typed or copied ("https://...", no spaces).
  function isUrl(text) {
    return typeof text === "string" && text.length <= 8192 && /^https?:\/\/[^\s<>"]+$/i.test(text) && isWeb(parse(text));
  }

  function unwrap(url) {
    const host = url.hostname.toLowerCase();
    for (const r of REDIRECTS) {
      if (!onHost(r.hosts, host) || (r.path && !r.path.test(url.pathname))) continue;
      // The raw value is decoded with decodeURIComponent only: a "+" inside the wrapped address is a real "+".
      const pieces = url.search.slice(1).split("&");
      for (const name of r.param) {
        const piece = pieces.find(p => p.split("=")[0] === name);
        if (!piece) continue;
        const value = decode(piece.slice(name.length + 1)).trim();
        const target = r.relative && value.startsWith("/") ? parse(url.origin + value) : parse(value);
        if (isWeb(target) && target.href !== url.href) return {site: r.site, url: target};
      }
    }
    return null;
  }

  // ---------- The cleaner ----------
  // clean("https://...") -> {url, original, changed, removed: [names], redirect: "", shortened: "", site: ""}
  function clean(text) {
    const original = typeof text === "string" ? text.trim() : "";
    const result = {url: original, original, changed: false, removed: [], redirect: "", shortened: "", site: ""};
    let url = parse(original);
    if (!isWeb(url)) return result;

    for (let i = 0; i < 3; i++) {
      const next = unwrap(url);
      if (!next) break;
      result.redirect ||= next.site;
      url = next.url;
    }
    const host = url.hostname.toLowerCase();
    const rule = SITES.find(s => onHost(s.hosts, host) && (!s.when || s.when(url))) || null;
    result.site = rule?.site || "";
    const removed = [];

    // Query: every piece stays exactly as written unless it is a tracker.
    let params = split(url.search.slice(1));
    params = params.filter(p => isTracker(rule, p.key) ? (removed.push(p.name), false) : true);

    // Fragment: only when it reads like parameters ("#position=1&tracking_id=..."); "#section" stays.
    let hash = url.hash;
    if (/^#[^=&#/?]+=[^&]*(&[^=&]+=[^&]*)*$/.test(hash)) {
      const pieces = split(hash.slice(1));
      const left = pieces.filter(p => isTracker(rule, p.key) ? (removed.push(p.name), false) : true);
      if (left.length !== pieces.length) hash = left.length ? "#" + left.map(p => p.raw).join("&") : "";
    }

    let origin = url.protocol + "//" + (url.username ? url.username + (url.password ? ":" + url.password : "") + "@" : "") + url.host;
    let path = url.pathname;
    if (rule?.path) {
      const shorter = rule.path(path);
      if (shorter !== path) { path = shorter || "/"; removed.push("ref"); }
    }
    const short = rule?.canonical?.({url, params});
    if (short) {
      const keep = params.filter(p => short.keep.includes(p.key));
      for (const p of params) if (!keep.includes(p) && !(short.moved || []).includes(p.key)) removed.push(p.name);
      if (short.hash === false && hash) hash = "";
      if ((short.host && short.host !== url.host) || short.path !== path) result.shortened = rule.site;
      if (short.host) origin = url.protocol + "//" + short.host;
      params = keep; path = short.path;
    }

    // Nothing to take out: hand back the address exactly as it came, not re-encoded.
    if (!result.redirect && !result.shortened && !removed.length) return result;
    result.url = origin + path + (params.length ? "?" + params.map(p => p.raw).join("&") : "") + hash;
    result.removed = [...new Set(removed)];
    result.changed = result.url !== original;
    return result;
  }

  // Short confirmation lines, as [English text, values] for HubI18n.t.
  function summary(r) {
    const parts = [];
    if (r.redirect) parts.push(["Redirect removed", {}]);
    if (r.shortened) parts.push(["Shortened", {}]);
    if (r.removed.length === 1) parts.push(["1 tracker removed", {}]);
    else if (r.removed.length > 1) parts.push(["{n} trackers removed", {n: r.removed.length}]);
    if (!parts.length) parts.push(["This link had no trackers.", {}]);
    return parts;
  }

  globalThis.CleanLink = Object.freeze({clean, isUrl, summary});
})();
