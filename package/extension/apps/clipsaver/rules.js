(() => {
  "use strict";
  // Interface language (core/i18n.js), when loaded. The labels below stay in English: the pages translate them on screen.
  const tr = (text, values) => globalThis.HubI18n ? HubI18n.t(text, values) : text.replace(/\{(\w+)\}/g, (all, name) => values && name in values ? values[name] : all);
  const locale = () => globalThis.HubI18n?.locale() || "en-US";
  const modes = {full:"MP4 with audio", audio:"MP3", mute:"MP4 without audio"};
  const shortModes = {full:"Video", audio:"MP3 audio", mute:"No audio"};
  // Audio-only file format (Settings > Default download). The bridge does the conversion.
  const audioFormats = {mp3:"MP3", m4a:"M4A", opus:"Opus", flac:"FLAC"};
  const audioName = p => audioFormats[p?.audio] || "MP3";
  // The "context" position (right-click only) was removed in 4.1: anyone who had chosen it falls back to "auto".
  const positions = ["auto","top-left","top-right","bottom-left","bottom-right"];
  const looks = ["compact","label","hover","hidden"];
  const baseStyle = {size:32, opacity:100, position:"auto"};
  // Sites where the browser session helps yt-dlp. LinkedIn and YouTube are left out by default:
  // LinkedIn serves the public page without a session, and YouTube may flag accounts used by tools.
  const sessionSites = ["instagram.com","facebook.com","fb.watch","tiktok.com","x.com","twitter.com","threads.net","threads.com","vimeo.com","reddit.com"];
  const defaults = {v:4, mode:"full", limit:0, visibility:"compact", click:"menu", notify:true, subs:false, session:true,
    audio:"mp3", embed:true, sponsor:false,
    hiddenSites:[], appearance:baseStyle, siteStyles:{}};
  function buttonStyle(value = {}, base = baseStyle) {
    const number = (n,min,max,fallback) => Number.isFinite(n) ? Math.round(Math.min(max,Math.max(min,n))) : fallback;
    return {size:number(value.size,24,44,base.size), opacity:number(value.opacity,40,100,base.opacity),
      position:positions.includes(value.position) ? value.position : base.position};
  }
  function appearance(p, site) { return buttonStyle(p.siteStyles?.[site] || {}, p.appearance || baseStyle); }
  const on = (host, name) => host === name || host.endsWith("." + name);
  function youtubePlaylist(raw) {
    try {
      const u = new URL(raw);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || !(on(u.hostname,"youtube.com") || u.hostname === "youtu.be")) return "";
      const id = u.searchParams.get("list");
      return /^[\w-]{2,160}$/.test(id || "") ? "https://www.youtube.com/playlist?list=" + id : "";
    } catch { return ""; }
  }
  // A YouTube channel page (youtube.com/@name, /channel/UC…, /c/name, /user/name), as its base address; "" otherwise.
  function youtubeChannel(raw) {
    try {
      const u = new URL(raw, "https://www.youtube.com/");
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || !on(u.hostname,"youtube.com")) return "";
      const m = u.pathname.match(/^\/(@[^/?#\s]{1,100}|channel\/UC[\w-]{22}|c\/[^/?#\s]{1,100}|user\/[^/?#\s]{1,100})(?:\/|$)/);
      return m ? "https://www.youtube.com/" + m[1] : "";
    } catch { return ""; }
  }
  const protectedHosts = ["meet.google.com","teams.microsoft.com","teams.live.com","teams.cloud.microsoft","meet.jit.si","app.whereby.com"];
  function meeting(raw) {
    try {
      const u = new URL(raw), h = u.hostname.toLowerCase(), p = u.pathname.toLowerCase();
      return protectedHosts.some(n => on(h,n)) || (on(h,"zoom.us") || on(h,"zoom.com")) && /^\/(j|s|wc|my|join|start)(\/|$)/.test(p)
        || on(h,"webex.com") && /\/(meet|join|j\.php|w\.php)(\/|$)/.test(p) || on(h,"whereby.com") && p !== "/";
    } catch { return false; }
  }
  // Streaming services that lock their videos with DRM (Widevine, PlayReady, FairPlay). Their files are
  // encrypted for the player and cannot be saved; ClipSaver stays out and says why instead of failing.
  const drmHosts = ["netflix.com","primevideo.com","disneyplus.com","max.com","hbomax.com","play.max.com","globoplay.globo.com",
    "tv.apple.com","music.apple.com","paramountplus.com","starplus.com","crunchyroll.com","spotify.com","deezer.com","tidal.com","mubi.com","telecineplay.com.br"];
  function drm(raw) {
    try { const h = new URL(raw).hostname.toLowerCase(); return drmHosts.find(n => on(h, n)) || ""; } catch { return ""; }
  }
  const publicUrl = raw => {
    const href = VideoSources.http(raw);
    if (!href || href.length > 12000 || meeting(href)) return "";
    const u = new URL(href), h = u.hostname.toLowerCase().replace(/\.$/, "");
    if (!h.includes(".") || h.includes(":") || /(?:^|\.)(?:localhost|local|internal|lan|test|invalid)$/.test(h)
        || /^(?:0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\.|^(?:22[4-9]|23\d|24\d|25[0-5])\./.test(h)) return "";
    return href;
  };
  function pageKey(raw) {
    try { const u = new URL(raw); if (u.hash.startsWith("#hvclip=")) u.hash = ""; return u.href; }
    catch { return ""; }
  }
  function routeKey(raw) {
    const src = pageKey(raw);
    if (!src) return "";
    const perma = VideoSources.post(src);
    if (perma) return perma;
    try {
      const u = new URL(src);
      // The page identity can be normalized; the signed media URL is kept intact.
      if (/^https?:$/.test(u.protocol)) for (const k of [...u.searchParams.keys()]) {
        if (/^utm_|^(igsh|fbclid|gclid|trk|trackingId|ref_src)$/i.test(k)) u.searchParams.delete(k);
      }
      return u.href;
    } catch { return ""; }
  }
  function hostOf(raw) { try { return new URL(raw).hostname.replace(/^www\./,""); } catch { return ""; } }
  function sessionSite(raw) { const h = hostOf(raw); return sessionSites.some(d => on(h,d)); }
  function prefs(value = {}) {
    // Version 3 preferences used a 21 px button at 58% opacity. Appearance is reset in version 4.
    const fresh = value.v === 4;
    const style = buttonStyle(fresh ? value.appearance : undefined), siteStyles = {};
    if (fresh) for (const [h,v] of Object.entries(value.siteStyles || {})) {
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(h) && v && typeof v === "object") siteStyles[h] = buttonStyle(v, style);
    }
    const visibility = looks.includes(value.visibility) ? value.visibility : value.visibility === "hidden" ? "hidden" : "compact";
    return {v:4, mode:Object.hasOwn(modes,value.mode) ? value.mode : defaults.mode,
      limit:Number.isSafeInteger(value.limit) && value.limit >= 0 && value.limit <= 65535 ? value.limit : 0,
      appearance:style, siteStyles, visibility,
      click:value.click === "quick" ? "quick" : "menu",
      notify:value.notify !== false, subs:value.subs === true, session:value.session !== false,
      audio:Object.hasOwn(audioFormats,value.audio) ? value.audio : "mp3", embed:value.embed !== false, sponsor:value.sponsor === true,
      hiddenSites:Array.isArray(value.hiddenSites) ? [...new Set(value.hiddenSites.filter(h => typeof h === "string" && /^[a-z0-9.-]+$/i.test(h)))] : []};
  }
  function cleanShare(raw) {
    const url = publicUrl(raw);
    if (!url) return "";
    const u = new URL(VideoSources.post(url) || url);
    const index = new URL(url).searchParams.get("img_index");
    if (VideoSources.network(u.hostname) === "instagram" && /^[1-9]\d?$/.test(index || "")) u.searchParams.set("img_index",index);
    const cdn = ["googlevideo.com","fbcdn.net","cdninstagram.com","tiktokcdn.com","cloudfront.net","licdn.com"];
    if (cdn.some(d => on(u.hostname,d)) || /\/(?:videoplayback|manifest|segment|token)(?:\/|$)|\.(?:m3u8|mpd|m4s|ts)$/i.test(u.pathname)) return "";
    if (u.hash && !u.hash.startsWith("#hvclip=")) return "";
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) {
      if (/^(?:utm_.+|fbclid|gclid|igsh|t|feature|si|ref|share_id)$/i.test(k)) u.searchParams.delete(k);
      else if (!/^(?:v|id|video_id|story_fbid|video|p|img_index)$/i.test(k)) return "";
    }
    return publicUrl(u.href);
  }
  function clip(value = {}) {
    const start = value.start ?? 0, end = value.end ?? null;
    if (!Number.isSafeInteger(start) || start < 0 || (end !== null && (!Number.isSafeInteger(end) || end <= start)))
      throw Error("The clip end must be after its start.");
    return {start, end};
  }
  function readTime(raw) {
    const s = String(raw || "").trim().replace(",",".");
    if (!s) return null;
    if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d{1,3})?$/.test(s)) throw Error("Use seconds, mm:ss or hh:mm:ss, with up to three decimal places.");
    const parts = s.split(":").map(Number);
    if (parts.slice(1).some(n => n >= 60)) throw Error("Minutes and seconds after a colon must be less than 60.");
    const ms = Math.round(parts.reduce((a,b) => a*60+b, 0) * 1000);
    if (!Number.isSafeInteger(ms)) throw Error("Invalid time.");
    return ms;
  }
  function time(ms) {
    if (!Number.isFinite(ms)) return "—";
    const t = Math.max(0,Math.round(ms)), sec = Math.floor(t/1000), h = Math.floor(sec/3600), m = Math.floor(sec%3600/60);
    return (h ? h+":"+String(m).padStart(2,"0") : m)+":"+String(sec%60).padStart(2,"0")+
      (t%1000 ? "."+String(t%1000).padStart(3,"0").replace(/0+$/,"") : "");
  }
  function bytes(n) {
    if (!Number.isFinite(n) || n <= 0) return "";
    const units = ["B","KB","MB","GB"]; let i = 0;
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
    return (n >= 100 || i === 0 ? Math.round(n) : n.toLocaleString(locale(), {minimumFractionDigits:1, maximumFractionDigits:1})) + " " + units[i];
  }
  function qualityName(q) {
    if (!q) return "";
    const side = q.width && q.width < q.height ? q.width : q.height;
    return side >= 2160 ? "4K" : side >= 1440 ? "1440p" : side + "p";
  }
  function validate(info, options) {
    const {mode, height} = options, cut = clip(options.clip || {});
    if (!Object.hasOwn(modes,mode) || !Number.isInteger(height) || height < 0 || height > 65535 ||
        (mode !== "audio" && !info.video) || (mode !== "mute" && !info.audio) ||
        (mode === "audio" && height !== 0) || (height && !info.qualities.some(q => q.height === height && (mode !== "full" || q.sound))))
      throw Error("This video isn't available in the chosen format or resolution. Open the options.");
    if (info.duration && (cut.start >= info.duration*1000 || cut.end !== null && cut.end > info.duration*1000+500))
      throw Error("The clip goes past the end of the video.");
    return {mode, height, clip:cut, subs:options.subs === true && !!info.subtitles};
  }
  function preferred(info, p) {
    let height = 0, mode = p.mode;
    if (mode !== "audio" && !info.video) mode = "audio";
    if (mode === "full" && !info.audio) mode = "mute";
    if (mode === "audio" && !info.audio) mode = "mute";
    if (p.limit && mode !== "audio") {
      const qs = info.qualities.filter(q => mode !== "full" || q.sound);
      if (qs.length) {
        const fits = qs.filter(q => (q.width ? Math.min(q.width,q.height) : q.height) <= p.limit);
        height = (fits[0] || qs[qs.length-1]).height;
      }
    }
    return validate(info, {mode, height, clip:{}, subs:p.subs});
  }
  function describeChoice(o, info, p) {
    if (!o) return "";
    const q = info?.qualities?.find(x => x.height === o.height);
    // Ends up inside longer messages ("Queued: …", "Default saved: …"), so it is translated here.
    const parts = [o.mode === "audio" ? audioName(p) : o.mode === "mute" ? tr("MP4 without audio") : "MP4", o.mode === "audio" ? "" : q ? qualityName(q) : tr("best quality")];
    if (o.clip?.start || o.clip?.end != null) parts.push(tr("clip {start}–{end}", {start:time(o.clip.start), end:o.clip.end == null ? tr("end") : time(o.clip.end)}));
    return parts.filter(Boolean).join(" · ");
  }
  function sharedLink(target, options) {
    const raw = cleanShare(target); if (!raw) throw Error("This video has no stable public link to share.");
    const u = new URL(raw), c = clip(options.clip || {});
    u.hash = "hvclip=" + ["1",options.mode,options.height,c.start,c.end ?? ""].join(".");
    return u.href;
  }
  function sharedOptions(raw) {
    try {
      const u = new URL(raw), m = u.hash.match(/^#hvclip=1\.(full|audio|mute)\.(\d{1,5})\.(\d{1,16})\.(\d{0,16})$/);
      if (!m || !cleanShare(raw)) return null;
      const height = Number(m[2]); if (height > 65535 || (m[1] === "audio" && height)) return null;
      return {mode:m[1], height, clip:clip({start:Number(m[3]), end:m[4] ? Number(m[4]) : null})};
    } catch { return null; }
  }
  function resolution(info = {}) {
    const dims = (info.qualities || []).map(q => q.width ? Math.min(q.width,q.height) : q.height);
    return Math.max(0, ...dims, info.height ? Math.min(info.width || info.height, info.height) : 0);
  }
  function orientation(info = {}) {
    return !info.width || !info.height ? "" : info.width === info.height ? "square" : info.width > info.height ? "wide" : "tall";
  }
  function matches(row, f, saved = false) {
    const i = row.info || row.hint || {}, source = row.kind || "", size = i.bytes || 0;
    const duration = i.duration || 0, text = [i.title,i.creator,row.site,row.hint?.title].join(" ").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
    return (!f.text || text.includes(f.text.normalize("NFD").replace(/\p{M}/gu,"").trim().toLowerCase())) &&
      (!f.status || (f.status === "saved" ? saved : row.status === f.status)) &&
      (!f.site || row.site === f.site) && (!f.source || source === f.source) &&
      (!f.res || resolution(i) >= Number(f.res)) && (!f.aspect || orientation(i) === f.aspect) &&
      (!f.min || duration && duration >= Number(f.min)) && (!f.max || duration && duration <= Number(f.max)) &&
      (!f.fps || (i.fps || 0) >= Number(f.fps)) && (!f.mb || size && size <= Number(f.mb)*1024*1024) &&
      (!f.audio || (typeof i.audio === "boolean" && i.audio === (f.audio === "yes"))) &&
      (!f.subs || i.subtitles === true) && (!f.container || i.containers?.includes(f.container));
  }
  globalThis.VideoRules = {modes, shortModes, audioFormats, audioName, defaults, prefs, appearance, buttonStyle, youtubePlaylist, youtubeChannel, meeting, drm, publicUrl, pageKey, routeKey,
    hostOf, sessionSite, cleanShare, clip, readTime, time, bytes, qualityName, validate, preferred, describeChoice, sharedLink, sharedOptions,
    resolution, orientation, matches};
})();
