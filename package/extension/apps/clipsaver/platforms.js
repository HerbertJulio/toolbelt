(() => {
  "use strict";
  const F = VideoSources;
  const selectors = {
    youtube:"ytd-reel-video-renderer,ytd-rich-item-renderer,ytd-video-renderer,ytm-shorts-lockup-view-model,ytd-watch-flexy",
    instagram:"article,[role=article],[data-shortcode],[data-permalink],[role=dialog]",
    linkedin:".feed-shared-update-v2,[data-view-name=feed-full-update],[data-urn],[data-entity-urn],article,[role=article]",
    facebook:"[role=article],article,[data-pagelet^=FeedUnit]",
    tiktok:"[data-e2e=recommend-list-item-container],[data-e2e=feed-video],article,[role=listitem]"
  };
  const controls = "button,[role=button],a[href]";
  // Matches the site's post action labels (like, comment, share, send, save...) in English, Portuguese and Spanish.
  const labelled = /curtir|descurtir|gostei|reagir|reação|like|react|comment|comentar|comentario|compartilhar|share|compartir|enviar|send|salvar|save|guardar|repost|republicar|remix/i;
  const site = () => F.network(location.hostname);
  const shortCards = "ytd-reel-video-renderer,ytm-reel-video-renderer,yt-shorts-video-view-model,ytd-shorts-video-renderer,ytm-shorts-player-renderer,[data-shorts-video-id]";
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const b = el.getBoundingClientRect(), c = getComputedStyle(el);
    return b.width > 2 && b.height > 2 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth &&
      c.display !== "none" && c.visibility !== "hidden" && Number(c.opacity) !== 0;
  }
  function first(scope, query) { return [...(scope?.querySelectorAll(query) || [])].find(visible) || null; }
  function owner(el, name = site()) {
    if (!el) return null;
    let card = null;
    if (name === "linkedin") {
      card = el.closest('.feed-shared-update-v2,.occludable-update,[data-view-name="feed-full-update"],[data-testid="main-feed-activity-card"],article,[role="article"],[role="listitem"]');
      if (!card) for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        if (["data-urn","data-id","componentkey","data-component-key","data-entity-urn"].some(k => /urn:li:(activity|ugcPost|share):/i.test(n.getAttribute(k) || ""))) { card = n; break; }
      }
    }
    if (!card && name === "youtube") card = el.closest(shortCards);
    if (!card && selectors[name]) card = el.closest(selectors[name]);
    if (!card && name === "linkedin") {
      // The new feed doesn't always use article: the post is the largest ancestor with a single video and an action bar.
      for (let n = el.parentElement, depth = 0; n && n !== document.body && depth < 16; n = n.parentElement, depth++) {
        if ([...n.querySelectorAll("video")].length > 1) break;
        if (actionRow(n)) { card = n; break; }
      }
    }
    return card || el.closest("figure,video-js,mux-player,.plyr,.video-js,.html5-video-player,[data-player],media-controller") || el.parentElement;
  }
  function actionRow(card) {
    if (!card) return null;
    for (const el of card.querySelectorAll("svg[aria-label],button[aria-label],[role=button][aria-label],button")) {
      const text = el.getAttribute("aria-label") || (el.localName === "button" ? el.textContent.trim().slice(0,30) : "");
      if (!labelled.test(text) || !visible(el)) continue;
      const button = el.closest(controls); if (!button) continue;
      for (let n = button.parentElement; n && n !== card.parentElement; n = n.parentElement) {
        if (n.querySelector("video") || n.matches(controls)) break;
        const buttons = [...n.querySelectorAll(controls)].filter(b => labelled.test(b.getAttribute("aria-label") || b.textContent.slice(0,30)));
        if (visible(n) && buttons.length >= 2) return n;
      }
    }
    return null;
  }
  // TikTok: the action column (like, comment, save, share) is a sibling of the video card.
  function tiktokRail(card) {
    const scope = card.closest('article,[data-e2e="recommend-list-item-container"]') || card.parentElement?.parentElement || card;
    const icon = first(scope,'[data-e2e="like-icon"],[data-e2e="comment-icon"],[data-e2e="share-icon"],[data-e2e="browse-like-icon"]');
    for (let n = icon?.parentElement; n && n !== scope.parentElement; n = n.parentElement) {
      if (n.querySelector("video")) break;
      if (n.querySelectorAll('[data-e2e$="-icon"]').length >= 3) return n;
    }
    return null;
  }
  // Vertical bars (Shorts, Reels, TikTok) get a round button with a caption.
  function vertical(node) {
    const css = getComputedStyle(node);
    if (css.display.includes("flex") && css.flexDirection.startsWith("column")) return true;
    const kids = [...node.children].filter(visible);
    if (kids.length < 2) return false;
    const a = kids[0].getBoundingClientRect(), b = kids[1].getBoundingClientRect();
    return Math.abs(a.left - b.left) < 6 && b.top >= a.bottom - 2;
  }
  function shortSurface(el) {
    const own = el?.closest(shortCards); if (visible(own)) return own;
    if (!location.pathname.startsWith("/shorts/")) return null;
    const id = location.pathname.split("/")[2], cards = [...document.querySelectorAll(shortCards)].filter(visible);
    const rank = n => {
      const b = n.getBoundingClientRect();
      const area = (Math.min(innerHeight,b.bottom)-Math.max(0,b.top))*(Math.min(innerWidth,b.right)-Math.max(0,b.left));
      return area+(n.getAttribute("video-id") === id || n.getAttribute("data-shorts-video-id") === id ? 1e9 : 0)+(n.hasAttribute("is-active") ? 1e6 : 0);
    };
    return cards.sort((a,b) => rank(b)-rank(a))[0] || first(document,"#shorts-player,ytd-shorts,ytm-shorts-player,main");
  }
  // Short's action column: selector order is the priority. Larger containers (e.g. the whole overlay's "...ExtractActionBar"
  // class) also match "ActionBar"; that's why the column must be vertical and must not contain the video.
  function shortRail(shorts) {
    for (const query of ["reel-action-bar-view-model", "#actions", ".reel-player-overlay-actions", "#button-bar", '[class*="ActionBar"]']) {
      for (const n of shorts.querySelectorAll(query)) {
        if (visible(n) && !n.querySelector("video") && n.children.length >= 2 && vertical(n)) return n;
      }
    }
    return null;
  }
  const youtubePreview ="ytd-video-preview,#video-preview,#inline-preview-player,ytd-moving-thumbnail-renderer,yt-lockup-view-model,ytd-rich-item-renderer,ytd-video-renderer,ytd-compact-video-renderer";
  function youtube(el, main) {
    const shorts = el?.closest(shortCards) || (main && location.pathname.startsWith("/shorts/") ? shortSurface(el) : null);
    if (shorts) {
      const rail = shortRail(shorts) || actionRow(shorts);
      if (rail) {
        const pivot = [...rail.children].find(n => /pivot|sound|music/i.test(n.localName + " " + n.id + " " + n.className));
        return {node:rail, style:"rail", before:pivot || null};
      }
      return {anchor:el && visible(el) ? el : shorts};
    }
    if (main && location.pathname === "/watch") {
      const bar = first(document,"ytd-watch-metadata #top-level-buttons-computed,ytm-slim-video-action-bar-renderer .slim-video-action-bar-actions,#above-the-fold #top-level-buttons-computed");
      if (bar) return {node:bar, style:"yt"};
      const actions = first(document,"ytd-watch-metadata #actions-inner,ytd-watch-metadata #actions");
      if (actions) return {node:actions, style:"yt", first:true};
    }
    return null;
  }
  // Where the button goes as part of the page. With no suitable place, the button appears over the video.
  function placement(el, main, card, position = "auto") {
    if (position !== "auto") return null;
    const name = site();
    if (name === "youtube") return youtube(el, main);
    if (!card || card === document.body || card === document.documentElement) return null;
    let bar = null;
    if (name === "linkedin") bar = first(card,".feed-shared-social-action-bar,.feed-shared-social-actions,.social-details-social-actions,[data-view-name=feed-social-action-bar],[data-view-name=feed-social-actions]") || actionRow(card);
    if (name === "instagram" || name === "facebook") bar = actionRow(card);
    if (name === "tiktok") bar = tiktokRail(card) || actionRow(card);
    if (!bar) bar = first(card,".vjs-control-bar,.plyr__controls,media-control-bar,[data-player-controls]");
    if (!visible(bar) || bar.matches(controls)) return null;
    if (bar.matches(".vjs-control-bar,.plyr__controls,media-control-bar,[data-player-controls]")) return {node:bar, style:"player"};
    return {node:bar, style:vertical(bar) ? "rail" : "bar"};
  }
  function skipOverlay(el) {
    // YouTube's automatic thumbnail previews use the thumbnail's own button.
    return site() === "youtube" && !!el?.closest(youtubePreview) && !el.closest("ytd-watch-flexy,ytd-miniplayer,#movie_player");
  }

  // The aria-label selectors below match the site's labels in English and Portuguese.
  function videoLink(anchor) {
    const url = F.post(anchor.href);
    if (!url || F.network(new URL(url).hostname) !== site()) return "";
    const path = new URL(url).pathname;
    if (site() === "instagram" && path.startsWith("/p/") && !owner(anchor)?.querySelector("video,[aria-label*=Reel i],[aria-label*=Clip i],[aria-label*=vídeo i],[aria-label*=video i]")) return "";
    if (site() === "linkedin" || site() === "facebook" && !/\/(?:reel|videos|watch)\b/.test(path)) {
      if (!owner(anchor)?.querySelector("video,[data-sources],[aria-label*=video i],[aria-label*=vídeo i]")) return "";
    }
    return url;
  }
  // Thumbnails that lead to a video: they get the button on hover, without opening the video.
  function thumbTarget(anchor) {
    if (!anchor?.href || anchor.closest("[data-sc-ui]")) return "";
    const name = site(); if (!["youtube","instagram","tiktok"].includes(name)) return "";
    const url = F.post(anchor.href);
    if (!url || F.network(new URL(url).hostname) !== name) return "";
    const img = anchor.querySelector("img,yt-image,[style*=background-image]");
    const b = anchor.getBoundingClientRect();
    if (!img || b.width < 96 || b.height < 54) return "";
    if (name === "youtube" && (anchor.closest("ytd-watch-metadata,#owner,ytd-comments,ytd-channel-name") || /\/channel\/|\/@/.test(anchor.pathname))) return "";
    if (name === "instagram") {
      const path = new URL(url).pathname;
      // matches Instagram's icon labels in English and Portuguese
      if (path.startsWith("/p/") && !anchor.querySelector('svg[aria-label*="Clip" i],svg[aria-label*="Reel" i],svg[aria-label*="Vídeo" i],svg[aria-label*="Video" i]')) return "";
    }
    if (name === "tiktok" && !/\/video\/\d+/.test(new URL(url).pathname)) return "";
    return url;
  }
  // The post's "More options" button: used to get the link when the page doesn't expose it.
  // matches the site's menu button labels in English and Portuguese
  const triggerLabels = /menu de controle|control menu|mais opç|more option|mais aç|more action|opções para|options for|ações para|actions for|abrir menu|open menu/i;
  function menuTrigger(card) {
    if (!card) return null;
    const candidates = [...card.querySelectorAll("button[aria-label],[role=button][aria-label],button.feed-shared-control-menu__trigger,[data-view-name*=control-menu] button")]
      .filter(b => visible(b) && (triggerLabels.test(b.getAttribute("aria-label") || "") || b.matches(".feed-shared-control-menu__trigger,[data-view-name*=control-menu] button")));
    // The post's first menu is in its header; comment menus come after.
    return candidates.sort((a,b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0] || null;
  }
  // matches the site's "Copy link" menu item text in English, Portuguese and Spanish
  const copyText = /copiar link|copy link|copiar enlace|copiar o link|link da publicação|link para a publicação|link to (?:this )?post/i;
  function copyLinkItem() {
    const items = [...document.querySelectorAll('[role=menuitem],[role=menu] [role=button],[role=menu] button,.artdeco-dropdown__item,[role=dialog] button,[role=dialog] [role=button],[role=listbox] [role=option]')];
    const hit = items.find(el => visible(el) && copyText.test(el.textContent || el.getAttribute("aria-label") || ""));
    if (hit) return hit;
    // New menus without ARIA roles: find the short text and walk up to the clickable item.
    for (const el of document.querySelectorAll('[role=menu] *,[role=dialog] *,.artdeco-dropdown__content *,[data-testid*=menu i] *,div[style*="position: absolute"] *,div[style*="position: fixed"] *')) {
      if (el.children.length > 2 || el.closest("[data-sc-ui]")) continue;
      const t = (el.textContent || "").trim();
      if (t.length > 60 || !copyText.test(t) || !visible(el)) continue;
      return el.closest('[role=menuitem],[role=button],button,a,li,[tabindex]') || el;
    }
    return null;
  }

  const paths = {
    down:"M12 4.5v10.5M7.2 10.4 12 15.2l4.8-4.8M5.5 19.25h13",
    check:"M5.5 12.6l4.1 4.1L18.6 7.6",
    alert:"M12 7.6v5.6M12 16.4v.2M12 3.2a8.8 8.8 0 1 0 0 17.6 8.8 8.8 0 0 0 0-17.6Z",
    close:"M6.5 6.5l11 11M17.5 6.5l-11 11",
    clock:"M12 7.8V12l2.8 1.7M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8Z",
    folder:"M3.6 7.4a1.9 1.9 0 0 1 1.9-1.9h3.8l2 2h7.2a1.9 1.9 0 0 1 1.9 1.9v8.1a1.9 1.9 0 0 1-1.9 1.9H5.5a1.9 1.9 0 0 1-1.9-1.9Z",
    play:"M8.2 5.6v12.8L18.4 12Z",
    link:"M10.2 13.8a4.2 4.2 0 0 0 6 0l2.9-2.9a4.2 4.2 0 0 0-6-6l-.9.9M13.8 10.2a4.2 4.2 0 0 0-6 0l-2.9 2.9a4.2 4.2 0 0 0 6 6l.9-.9",
    image:"M4.5 5.5h15v13h-15ZM4.5 15.5l4.2-4.2 3.6 3.6 2.4-2.4 4.8 4.8M15.2 9.2h.1",
    eyeoff:"M3.5 3.5l17 17M10.6 10.7a2 2 0 0 0 2.7 2.7M7.2 7.3C5 8.6 3.6 10.6 3 12c1.3 3.1 4.7 6 9 6 1.6 0 3-.4 4.3-1M10 6.2c.6-.1 1.3-.2 2-.2 4.3 0 7.7 2.9 9 6-.4 1-1.1 2.1-2 3",
    scissors:"M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm0 11a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8.6 8.1 19.5 19M8.6 15.9 19.5 5",
    gear:"M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6ZM19 13.3l1.6 1.2-1.7 3-1.9-.7a7 7 0 0 1-2 1.2l-.3 2h-3.4l-.3-2a7 7 0 0 1-2-1.2l-1.9.7-1.7-3 1.6-1.2a7 7 0 0 1 0-2.6L3.4 9.5l1.7-3 1.9.7a7 7 0 0 1 2-1.2l.3-2h3.4l.3 2a7 7 0 0 1 2 1.2l1.9-.7 1.7 3-1.6 1.2a7 7 0 0 1 0 2.6Z",
    retry:"M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.2h-4.2"
  };
  function graphic(name = "down", size = 18, doc = document) {
    const svg = doc.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24"); svg.setAttribute("width",String(size)); svg.setAttribute("height",String(size)); svg.setAttribute("aria-hidden","true");
    const p = doc.createElementNS(svg.namespaceURI,"path"); p.setAttribute("d", paths[name] || paths.down);
    const filled = name === "play";
    for (const [k,v] of Object.entries({fill:filled ? "currentColor" : "none", stroke:"currentColor","stroke-width":filled ? "0" : "2.1","stroke-linecap":"round","stroke-linejoin":"round"})) p.setAttribute(k,v);
    svg.append(p); return svg;
  }
  globalThis.ClipSaverSites = {site, owner, placement, visible, shortSurface, videoLink, thumbTarget, menuTrigger, copyLinkItem, skipOverlay, graphic};
})();
