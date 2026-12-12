(() => {
  "use strict";

  function http(value, base) {
    if (!value) return "";
    try {
      const u = new URL(value, base);
      return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : "";
    } catch { return ""; }
  }

  const on = (host, domain) => host === domain || host.endsWith("." + domain);
  // Fallback titles are shown to the user, so they follow the interface language (core/i18n.js) when it is loaded.
  const tr = text => globalThis.HubI18n ? HubI18n.t(text) : text;

  function taggedPost(video,site) {
    const selectors={
      instagram:["data-media-id","data-ig-media-id","data-media-pk"],
      youtube:["data-shorts-video-id","video-id","data-video-id"],
      facebook:["data-video-id"],
      tiktok:["data-item-id","data-video-id"]
    };
    for(const k of selectors[site]||[]){
      const el=video.closest("["+k+"]");
      if(!el || el===document.body || (el!==video && el.querySelectorAll("video").length>1))continue;
      const raw=el.getAttribute(k)||"";
      if(site==="youtube" && /^[\w-]{11}$/.test(raw))return "https://www.youtube.com/watch?v="+raw;
      if(site==="facebook" && /^\d{6,22}$/.test(raw))return "https://www.facebook.com/watch/?v="+raw;
      if(site==="tiktok" && /^\d{10,22}$/.test(raw))return "https://www.tiktok.com/player/v1/"+raw;
      if(site==="instagram"){
        const match=raw.match(/^([1-9]\d{7,21})(?:_\d+)?$/);if(!match)continue;
        let n=BigInt(match[1]),code="";if(n>=(1n<<64n))continue;
        const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        while(n){code=alphabet[Number(n%64n)]+code;n/=64n;}
        return "https://www.instagram.com/p/"+code+"/";
      }
    }
    return "";
  }

  function network(host) {
    if (on(host, "youtube.com") || on(host, "youtube-nocookie.com") || host === "youtu.be") return "youtube";
    return ["instagram", "facebook", "linkedin", "tiktok"].find(n => on(host, n + ".com")) || "";
  }

  function post(raw, base) {
    const href = http(raw, base);
    if (!href) return "";
    const u = new URL(href);
    const site = network(u.hostname), p = u.pathname;
    if (site === "youtube") {
      const id = u.hostname === "youtu.be" ? p.slice(1) : p === "/watch" ? u.searchParams.get("v")
        : p.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
      return /^[\w-]{11}$/.test(id || "") ? "https://www.youtube.com/watch?v=" + id : "";
    }
    if (site === "instagram") {
      const part = p.match(/^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]+)(?:\/|$)/);
      if (part) return "https://www.instagram.com/" + (part[1] === "reels" ? "reel" : part[1]) + "/" + part[2] + "/";
    }
    if (site === "tiktok" && (/^\/@[^/]+\/video\/\d+/.test(p) || /^\/(?:player\/v1|embed(?:\/v2)?)\/\d+/.test(p))) {
      u.search = ""; u.hash = ""; return u.href;
    }
    if (site === "facebook" && (/\/(?:reel|videos|posts)\/[\w.-]+/.test(p) || /^\/share\/(?:v|r|p)\/[\w-]+/.test(p) || /^\/groups\/[^/]+\/permalink\/\d+/.test(p)
        || (/^\/watch\/?$/.test(p) && u.searchParams.has("v"))
        || (/^\/(?:story|permalink)\.php$/.test(p) && u.searchParams.has("story_fbid")))) {
      // Tracking parameters (__tn__, __cft__, mibextid...) change on every click and would duplicate the video.
      for (const k of [...u.searchParams.keys()]) if (!["v","story_fbid","id","video_id","fbid"].includes(k)) u.searchParams.delete(k);
      u.hash = ""; return u.href;
    }
    if (site === "facebook" && p === "/plugins/video.php") {
      const nested = http(u.searchParams.get("href"));
      if (nested && network(new URL(nested).hostname) === "facebook" && new URL(nested).pathname !== p) return post(nested);
    }
    if (site === "linkedin") {
      let path=p;try{path=decodeURIComponent(p);}catch{}
      const urn=(path.match(/\/(?:embed\/)?feed\/update\/(urn:li:(?:activity|ugcPost|share):\d+)/i)?.[1]
        || u.searchParams.get("updateEntityUrn")?.match(/^urn:li:(?:activity|ugcPost|share):\d+$/i)?.[0]);
      if(urn)return "https://www.linkedin.com/feed/update/"+urn+"/";
    }
    if (site === "linkedin" && /^\/(?:posts\/[^/]+|(?:embed\/)?feed\/update\/[^/]+|learning\/.+\/.+)/.test(p)) {
      u.search = ""; u.hash = ""; return u.href;
    }
    return "";
  }

  function nearby(video, address, site) {
    if (!site) return "";
    const directLink = video.closest("a[href]");
    const targets = ["article", '[role="article"]', '[role="listitem"]', '[data-shortcode]', '[data-permalink]', '[data-urn*="urn:li:"]', '[data-id*="urn:li:"]',
      "ytd-rich-item-renderer", "ytd-video-renderer", "ytd-reel-video-renderer", "ytd-shorts-lockup-view-model",
      '[data-e2e="recommend-list-item-container"]', '[data-e2e="feed-video"]', ".feed-shared-update-v2"];
    const matching = link => {
      const ref = post(link?.href, address);
      return ref && network(new URL(ref).hostname) === site ? ref : "";
    };
    if (matching(directLink)) return matching(directLink);
    for (let card = video.closest(targets.join(",")); card; card = card.parentElement?.closest(targets.join(","))) {
      if (site === "instagram") {
        const tagged = post(card.getAttribute("data-permalink"), address);
        if (tagged && network(new URL(tagged).hostname) === site) return tagged;
        const code = card.getAttribute("data-shortcode") || card.getAttribute("data-media-shortcode");
        if (/^[\w-]{5,}$/.test(code || "")) return "https://www.instagram.com/p/" + code + "/";
        const stamped = [...card.querySelectorAll("time")].map(time => matching(time.closest("a[href]"))).filter(Boolean);
        if (new Set(stamped).size === 1) return stamped[0];
      }
      const matches = new Map([...card.querySelectorAll("a[href]")].map(matching).filter(Boolean).map(u=>[identity(u),u]));
      if (matches.size === 1) return [...matches.values()][0];
      if (site === "linkedin") {
        const urn = [card.getAttribute("data-urn"), card.getAttribute("data-id")]
          .map(s => s?.match(/^urn:li:(?:activity|ugcPost|share):\d+$/)?.[0]).find(Boolean);
        if (urn) return "https://www.linkedin.com/feed/update/" + urn + "/";
      }
      if (matches.size > 1 || card.querySelectorAll("video").length > 1) break;
    }
    return "";
  }

  // On social networks, only a post's page works with yt-dlp: profile, feed or search pages fail
  // (e.g. "[instagram:user] ... Unable to extract data"). Other sites pass.
  function socialPage(raw) {
    try { return !network(new URL(raw).hostname) || !!post(raw); } catch { return false; }
  }

  function cameraStream(video) { return typeof MediaStream !== "undefined" && video.srcObject instanceof MediaStream; }

  function fragment(raw) {
    try {
      const u=new URL(raw), path=decodeURIComponent(u.pathname).toLowerCase();
      return /\.(?:iso\.segment|m4s|cmfv|cmfa|m4f|ts|init)$/i.test(path)
        || /\/(?:init(?:ialization)?|(?:seg(?:ment)?|chunk|fragment)[_-]?\d+)\.(?:mp4|m4a|aac)$/i.test(path)
        || [...u.searchParams.values()].some(v=>/^(?:video|audio)\/iso\.segment$|^iso\.segment$/i.test(v));
    } catch { return true; }
  }
  // URNs show up in plain attributes, in encoded URLs, in comment URNs and, in the new feed,
  // inside byte arrays of the tracking attribute. All are read without running any page code.
  const URN=/urn:li:(?:activity|ugcPost|share):\d{6,}/gi;
  function urnsIn(raw){
    if(!raw || raw.length>250000 || !/urn|"data"|%3A/i.test(raw))return [];
    let text=raw;try{text=decodeURIComponent(raw);}catch{}
    const found=[...(text.match(URN)||[])];
    for(const m of text.matchAll(/urn:li:comment:\((activity|ugcPost):(\d{6,})/gi))found.push("urn:li:"+m[1]+":"+m[2]);
    if(!found.length && /"data"\s*:\s*\[\s*\d/.test(text)){
      for(const m of text.matchAll(/"data"\s*:\s*\[([\d,\s]{40,60000})\]/g)){
        try{
          const bytes=Uint8Array.from(m[1].split(",").map(Number).filter(n=>n>=0&&n<256));
          found.push(...(new TextDecoder().decode(bytes).match(URN)||[]));
        }catch{}
      }
    }
    return [...new Set(found.map(u=>u.replace(/^urn:li:(activity|ugcpost|share)/i,(_,k)=>"urn:li:"+(k.toLowerCase()==="ugcpost"?"ugcPost":k.toLowerCase()))))];
  }
  function attributeUrns(el){
    const out=[];
    for(const a of el.attributes||[]){
      if(a.name==="class"||a.name==="style"||a.name.startsWith("aria-"))continue;
      out.push(...urnsIn(a.value));
    }
    return out;
  }
  const linkedinCards='[data-urn*="urn:li:"],[data-id*="urn:li:"],.feed-shared-update-v2,.occludable-update,[data-view-name="feed-full-update"],[data-testid="main-feed-activity-card"],article,[role="article"],[role="listitem"]';
  // The aria-label selectors match LinkedIn's post menu button text in Portuguese and English.
  const postMarkers='button[aria-label*="menu de controle" i],button[aria-label*="control menu" i],button.feed-shared-control-menu__trigger,.feed-shared-social-action-bar,[data-view-name="feed-social-action-bar"]';
  function linkedinPost(video, address) {
    const boundary=video.closest(linkedinCards);
    const scopes=[];
    for(let card=video.parentElement,n=0;card && card!==document.body && n<28;card=card.parentElement,n++){
      if(!boundary && [...card.querySelectorAll("video")].some(v=>v!==video && v.currentSrc!==video.currentSrc && v.getBoundingClientRect().width>0))break;
      // Two action bars or two post menus: this is already the feed list, no longer this post.
      if(!boundary && card.querySelectorAll(postMarkers).length>1)break;
      scopes.push(card);
      const urns=attributeUrns(card);
      if(urns.length)return "https://www.linkedin.com/feed/update/"+urns[0]+"/";
      if(card===boundary)break;
    }
    for(const card of scopes.slice(-3).reverse()){
      const links=[...card.querySelectorAll('a[href*="/posts/"],a[href*="/feed/update/"],a[href*="updateEntityUrn"]')]
        .map(a=>post(a.href,address)).filter(Boolean);
      if(links.length && new Set(links).size===1)return links[0];
      let tagged=[];
      for(const el of [...card.querySelectorAll("[data-urn],[data-id],[data-activity-urn],[data-entity-urn],[componentkey],[data-view-tracking-scope]")].slice(0,400)){
        tagged=attributeUrns(el);if(tagged.length)break;
      }
      if(tagged.length)return "https://www.linkedin.com/feed/update/"+tagged[0]+"/";
      if(links.length)return links[0];
    }
    return "";
  }
  function playerSources(video) {
    const out=[];
    function collect(x,depth=0){
      if(depth>5 || out.length>=24 || !x)return;
      if(typeof x==="string"){const u=http(x,document.baseURI);if(/^https?:|^\//i.test(x) && u)out.push(u);return;}
      if(Array.isArray(x)){for(const v of x.slice(0,24))collect(v,depth+1);return;}
      if(typeof x==="object")for(const k of ["src","url","contentUrl","progressiveUrl","source","sources","streamingLocations"])collect(x[k],depth+1);
    }
    for(const el of [video,video.closest("[data-sources],[data-video-sources]")].filter(Boolean))
      for(const name of ["data-sources","data-video-sources"]){
        const raw=el.getAttribute(name);if(raw && raw.length<90000){try{collect(JSON.parse(raw));}catch{}}
      }
    return out;
  }
  function asset(raw){
    try{return new URL(raw).pathname.match(/\/(?:dms\/(?:video(?:-cp)?|manifest|image)|playlist\/vid)\/(?:v\d+\/)?([\w-]{10,})(?:\/|$)/i)?.[1]||"";}catch{return "";}
  }

  function mediaKeys(raw) {
    try{
      const u=new URL(raw), keys=[asset(raw)];
      for(const k of ["media_id","video_id","asset_id","videoId","assetId"])keys.push(u.searchParams.get(k));
      const path=u.pathname.match(/\/(?:video|videos|asset|poster|manifest)\/(?:v\d+\/)?([\w-]{9,})(?:[/.]|$)/i);
      if(path)keys.push(path[1]);
      return keys.filter(x=>typeof x==="string" && /^[\w-]{8,}$/.test(x));
    }catch{return [];}
  }


  function pageDescriptor(raw, hint = {}) {
    const R = VideoRules, url = R.publicUrl(raw);
    if (!url) return null;
    const permalink = post(url);
    const direct = /\.(?:mp4|webm|m4v|mov|mkv)$/i.test(new URL(url).pathname) && !fragment(url);
    if (!permalink && !direct) return null;
    const source = permalink || url;
    return {items:[{url:source,kind:permalink?"post":"player"}],share:R.cleanShare(source),referer:url,
      hint:{title:hint.title || tr(network(new URL(source).hostname)==="instagram" ? "Instagram video" : "Video from this tab"),poster:hint.poster || "",
        itemIndex:network(new URL(source).hostname)==="instagram"?Number(new URL(url).searchParams.get("img_index"))||0:0}};
  }

  function identity(raw) {
    const url = post(raw);
    if (url && network(new URL(url).hostname)==="instagram") return "ig/"+new URL(url).pathname.split("/")[2];
    return url || raw;
  }

  function publishedMedia() {
    // Metadata published on the page also covers players loaded on demand.
    const R=VideoRules, page=R.publicUrl(location.href);
    if(!page || R.meeting(page))return [];
    const value=k=>document.querySelector('meta[property="'+k+'"],meta[name="'+k+'"]')?.content || "";
    const main=pageDescriptor(page,{title:value("og:title") || document.title,poster:value("og:image")});
    const site=network(new URL(page).hostname);
    if(site && !main)return [];
    const raw=R.publicUrl(value("og:video:secure_url") || value("og:video:url") || value("og:video"));
    const items=main?[main]:[];
    const suitable=url=>R.publicUrl(url) && !fragment(url) && !/\.(?:jpe?g|png|gif|webp|js|css)(?:[?#]|$)/i.test(url);
    if(raw && suitable(raw)){
      if(main && raw!==main.items[0].url)main.items.push({url:raw,kind:"player"});
      else if(!main)items.push({items:[{url:raw,kind:"player"},{url:page,kind:"page"}],referer:page,share:R.cleanShare(page),hint:{title:value("og:title")||document.title,poster:value("og:image")}});
    }
    if(main || items.length)return items;
    function visit(obj,depth){
      if(!obj || depth>5 || items.length>=24)return;
      if(Array.isArray(obj)){for(const x of obj.slice(0,40))visit(x,depth+1);return;}
      if(typeof obj!=="object")return;
      if([obj["@type"]].flat().some(t=>typeof t==="string" && /(?:^|\/)VideoObject$/i.test(t))){
        const url=http(obj.contentUrl || obj.embedUrl,document.baseURI);
        if(suitable(url) && !items.some(d=>d.items[0].url===url))items.push({items:[{url,kind:obj.contentUrl?"player":"page"}],referer:page,share:R.cleanShare(obj.url || url),
          hint:{title:String(obj.name || document.title),poster:[obj.thumbnailUrl].flat()[0] || ""}});
      }
      for(const k of ["@graph","video","mainEntity","itemListElement","item"])if(obj[k])visit(obj[k],depth+1);
    }
    for(const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,25)){
      if(script.textContent.length>300000)continue;
      try{visit(JSON.parse(script.textContent),0);}catch{}
    }
    return items;
  }

  function describe(video, count = 1, streams = [], encrypted = false, primary = false, boundStreams = []) {
    if (!video) return null;
    const R = VideoRules, address = R.pageKey(http(location.href) || http(document.referrer));
    if (!address || [address,...Array.from(location.ancestorOrigins || [])].some(R.meeting)) return null;
    // srcObject with a MediaStream is a camera/call; Facebook uses srcObject with a MediaSource (regular video).
    if (cameraStream(video) || video.mediaKeys || encrypted || video.duration === Infinity ||
        /^mediastream:/i.test(video.currentSrc || video.getAttribute("src") || "")) return null;
    if (video.closest('[hidden], [data-ad-slot], [data-ad-client], .ad-showing, .ytp-ad-player-overlay, .video-ads, [data-testid="ad_player"]')) return null;
    const site = network(new URL(address).hostname), pagePost = post(address);
    const shortId=site==="youtube" && video.closest("ytd-reel-video-renderer,ytm-reel-video-renderer,yt-shorts-video-view-model,ytd-shorts-video-renderer,[data-shorts-video-id]");
    const activeShort=primary && site==="youtube" && location.pathname.startsWith("/shorts/") && pagePost;
    // YouTube main player: the page URL is the truth (the player's "previous/next" buttons point to other videos).
    const watchMain = site==="youtube" && location.pathname==="/watch" && pagePost && video.closest("ytd-watch-flexy #movie_player") ? pagePost : "";
    let own = watchMain || (site === "linkedin" && linkedinPost(video,address)) || (shortId && taggedPost(video,site)) || activeShort || nearby(video,address,site) || taggedPost(video,site);
    if (site && !own) {
      for (let p=video.parentElement, depth=0; p && depth<18 && p!==document.body; p=p.parentElement,depth++) {
        const others=[...p.querySelectorAll("video")].filter(v=>v!==video && v.currentSrc!==video.currentSrc && v.getBoundingClientRect().width>0);
        if(others.length)break;
        const links=[...p.querySelectorAll("a[href]")].map(a=>post(a.href)).filter(url=>url && network(new URL(url).hostname)===site);
        const matches=new Map(links.map(u=>[identity(u),u]));
        if (matches.size===1) { own=[...matches.values()][0]; break; }
        if (matches.size>1) break;
      }
    }
    const mainYT = site==="youtube" && video.closest("ytd-watch-flexy #movie_player, ytd-reel-video-renderer[is-active]");
    const socialPost = own || ((primary || count<=1 || mainYT) && pagePost) || "";
    const duration = Number.isFinite(video.duration) && video.duration>0 ? video.duration : 0;
    const decorative = video.closest('[data-background-video], .hero-background, .background-video, [class*="video-background"], [class*="background-video"]');
    if (!site && !video.controls && (decorative || (video.loop && video.autoplay && video.muted && (!duration || duration < 15)))) return null;
    const items=[];
    function add(url,kind) {
      url=R.publicUrl(url);
      if(!url || (kind==="post"||kind==="page") && !socialPage(url))return;
      if(!fragment(url) && !items.some(x=>x.url===url)) items.push({url,kind});
    }
    const siblings=video.closest("article,[role=article]")?.querySelectorAll("video") || [];
    const multiCard=[...siblings].filter(v=>v!==video && v.currentSrc && v.currentSrc!==video.currentSrc && !v.closest("[hidden]") && v.getBoundingClientRect().width>0).length>0;
    if (!multiCard && socialPost) add(socialPost,"post");
    // The feed can expose the same post both by URN and by its public permalink.
    if(site==="linkedin" && socialPost && !multiCard){
      const identity=socialPost.match(/(?:activity[:\-]|ugcPost[:\-]|share[:\-])(\d+)/i)?.[1];
      const card=video.closest('article,[role=article],[data-urn],[data-view-name="feed-full-update"],.feed-shared-update-v2');
      if(identity && card)for(const anchor of card.querySelectorAll('a[href*="/posts/"],a[href*="/feed/update/"]')){
        const ref=post(anchor.href,address);
        if(ref && ref.match(/(?:activity[:\-]|ugcPost[:\-]|share[:\-])(\d+)/i)?.[1]===identity)add(ref,"post");
      }
    }
    for (const src of [video.currentSrc,video.getAttribute("src"),...[...video.querySelectorAll("source[src]")].map(s=>s.getAttribute("src")), ...playerSources(video)]) {
      const link=http(src, document.baseURI);
      if(link) add(link,/\.m3u8(?:[?#]|$)/i.test(link)?"hls":/\.mpd(?:[?#]|$)/i.test(link)?"dash":"player");
    }
    if(multiCard && socialPost && !items.length) add(socialPost,"post");
    if(!site && !items.length){
      const card=video.closest("article,[role=article],figure");
      if(card && card.querySelectorAll("video").length===1){
        const links=[...card.querySelectorAll('a[rel~=bookmark],time')].map(el=>el.closest("a[href]")?.href)
          .filter(url=>url && http(url) && new URL(url).origin===new URL(address).origin && url!==address);
        if(new Set(links).size===1)add(links[0],"page");
      }
    }
    if(streams.length) {
      const ids=new Set([video.currentSrc,video.poster,...items.map(x=>x.url)].flatMap(mediaKeys));
      for(const k of ["data-media-id","data-video-id","data-asset-id"]){
        const id=video.closest("["+k+"]")?.getAttribute(k);if(id && /^[\w-]{8,}$/.test(id))ids.add(id);
      }
      for(const u of streams)if(mediaKeys(u).some(id=>ids.has(id)))add(u,/\.(?:mp4|webm)(?:[?#]|$)/i.test(u)?"player":/\.mpd(?:[?#]|$)/i.test(u)?"dash":"stream");
    }
    if (!items.length && count<=1 && (!site || pagePost)) {
      const manifests=[...new Set(streams.filter(u=>R.publicUrl(u)&&!fragment(u)))];
      if(manifests.length===1) add(manifests[0],/\.(?:mp4|webm)(?:[?#]|$)/i.test(manifests[0])?"player":/\.mpd(?:[?#]|$)/i.test(manifests[0])?"dash":"stream");
    }
    if (!site && count<=1 && (items.length || duration && (video.controls || document.querySelector('meta[property^="og:video"]')))) add(address,"page");
    if(!items.length && count===1){
      const local=[...new Set(boundStreams.filter(u=>R.publicUrl(u)&&!fragment(u)))];
      if(local.length && (local.length===1 || local.every(u=>asset(u)&&asset(u)===asset(local[0])))){
        for(const u of local)add(u,/\.(?:mp4|webm)(?:[?#]|$)/i.test(u)?"player":"stream");
      }
    }
    if (!items.length) return null;
    const hint={title:(video.getAttribute("aria-label") || video.getAttribute("title") || ((primary || count<=1) && document.title) || tr("Video on this page")).slice(0,160),
      width:video.videoWidth || 0,height:video.videoHeight || 0,duration,poster:http(video.poster, document.baseURI) ||
        (pagePost && (primary || count<=1) && http(document.querySelector('meta[property="og:image"]')?.content,document.baseURI)) || ""};
    const share=(!multiCard && R.cleanShare(socialPost)) || (!site && count<=1 && R.cleanShare(address))
      || (items[0].kind==="player" && R.cleanShare(items[0].url)) || "";
    const shared=share && R.cleanShare(location.href)===share ? R.sharedOptions(location.href) : null;
    return {items:items.slice(0,5),referer:address,site:R.hostOf(address),hint,share,shared};
  }

  globalThis.VideoSources = {http, post, network, socialPage, cameraStream, describe, fragment, identity, pageDescriptor, publishedMedia, linkedinPost, urnsIn, asset};
})();
