// PopOut core, shared by the popup (<script>) and the service worker (importScripts from background.js).
// Floats the tab's main video in Chrome's picture-in-picture window, or closes the window when one is open.
//
// It works in two steps so that videos in different frames can be compared (players often live in iframes):
//   1. every frame of the tab reports its best video (inFrame "probe");
//   2. only the frame with the best one is asked to float it (inFrame "float"), or to close the floating one.
// Chrome requires a user gesture for picture-in-picture. Step 1 is always the first thing called, with no await
// before it, so it carries the click or key press that started it; Chrome then gives each frame a user activation
// that lasts a few seconds, and step 2 runs inside that window even though it comes after an await.
(() => {
  "use strict";
  if (globalThis.PopOut) return;

  // English text is the key: the popup translates it on screen, the service worker with HubI18n.t.
  const MESSAGES = {
    refused: "Chrome does not let extensions work on this page.",
    none: "No video found on this page. Start the video, then try again.",
    loading: "The video is still loading. Start it, then try again.",
    blocked: "This site does not let its video float.",
    gesture: "Chrome needs a fresh click or key press. Try again.",
    reload: "This page did not load. Reload it and try again.",
    failed: "Could not float the video. Reload the page and try again."
  };

  // Runs inside one frame of the page. Chrome serializes this function, so it must not use anything outside it.
  // mode: "probe" reports the frame's best video, "float" floats it, "exit" closes the floating window.
  function inFrame(mode) {
    const MIN_WIDTH = 80, MIN_HEIGHT = 45; // smaller videos are previews, ads or decorations
    const videos = [];
    const shadowOf = el => {
      if (el.shadowRoot) return el.shadowRoot;
      try { return el instanceof HTMLElement ? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) || null : null; } catch { return null; }
    };
    (function collect(root) {
      for (const v of root.querySelectorAll("video")) videos.push(v);
      for (const el of root.querySelectorAll("*")) { const shadow = shadowOf(el); if (shadow) collect(shadow); }
    })(document);

    const width = innerWidth, height = innerHeight;
    let loading = false;
    const rate = video => {
      const r = video.getBoundingClientRect();
      if (r.width < MIN_WIDTH || r.height < MIN_HEIGHT) return null;
      const css = getComputedStyle(video);
      if (css.visibility !== "visible" || Number(css.opacity) === 0) return null;
      if (video.readyState < 2 || !video.videoWidth) { loading ||= video.readyState < 2; return null; } // no picture yet, or audio only
      const visible = Math.max(0, Math.min(r.right, width) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, height) - Math.max(r.top, 0));
      return {video, playing: !video.paused && !video.ended ? 1 : 0, visible: Math.round(visible), area: Math.round(r.width * r.height)};
    };
    // Same rule as across frames: a playing video first, then the largest visible area, then the largest size.
    const best = videos.map(rate).filter(Boolean).sort((a, b) => b.playing - a.playing || b.visible - a.visible || b.area - a.area)[0] || null;
    const floating = document.pictureInPictureElement;
    const failure = e => ({ok:false, name:String(e?.name || "Error"), message:String(e?.message || "")});

    if (mode === "probe") {
      return {floating: !!floating, loading, allowed: document.pictureInPictureEnabled !== false,
        best: best && {playing: best.playing, visible: best.visible, area: best.area}};
    }
    if (mode === "exit") {
      if (!floating) return {ok:true, action:"closed"};
      return document.exitPictureInPicture().then(() => ({ok:true, action:"closed"}), failure);
    }
    if (!best) return {ok:false, name:loading ? "Loading" : "NoVideo", message:""};
    const video = best.video, blocked = video.disablePictureInPicture;
    // Some sites turn picture-in-picture off for their player; lift it for this request only.
    video.disablePictureInPicture = false;
    return video.requestPictureInPicture().then(() => {
      // Clean up when the window closes: give the site its setting back.
      if (blocked) video.addEventListener("leavepictureinpicture", () => { video.disablePictureInPicture = true; }, {once:true});
      return {ok:true, action:"floated"};
    }, e => {
      if (blocked) video.disablePictureInPicture = true;
      return failure(e);
    });
  }

  // A short message at the bottom of the page, for the shortcut and the right-click menu. Self-contained too.
  function toast(text) {
    const ID = "toolbelt-popout-toast";
    document.getElementById(ID)?.remove();
    const host = document.createElement("div");
    host.id = ID;
    host.style.cssText = "all:initial;position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:2147483647;pointer-events:none";
    const root = host.attachShadow({mode:"closed"});
    const style = document.createElement("style");
    style.textContent = `.box{display:flex;align-items:baseline;gap:10px;max-width:min(440px,calc(100vw - 32px));padding:11px 16px;border-radius:12px;
background:#1e2227;color:#eef1f4;border:1px solid #2c3239;box-shadow:0 10px 30px #0009;font:13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;animation:in .18s ease-out}
b{flex:none;color:#38d6d6;font-weight:650}
@keyframes in{from{opacity:0;transform:translateY(6px)}}
@media (prefers-reduced-motion:reduce){.box{animation:none}}`;
    const box = document.createElement("div"), name = document.createElement("b"), line = document.createElement("span");
    box.className = "box"; name.textContent = "PopOut"; line.textContent = text;
    box.append(name, line); root.append(style, box);
    (document.fullscreenElement || document.body || document.documentElement).append(host);
    setTimeout(() => host.remove(), 4500);
  }

  // English message for a failed chrome.scripting call (chrome:// pages, the Web Store, the PDF viewer, error pages).
  function refusal(error) {
    const text = String(error?.message || error || "");
    if (/error page/i.test(text)) return MESSAGES.reload;
    if (/cannot be scripted|cannot access|permission|chrome:|chrome-extension:|devtools:|edge:|extensions gallery/i.test(text)) return MESSAGES.refused;
    return MESSAGES.failed;
  }
  // English message for a failed request inside the page.
  function explain(result) {
    const name = result?.name || "", text = result?.message || "";
    if (name === "NoVideo") return MESSAGES.none;
    if (name === "Loading" || name === "InvalidStateError") return MESSAGES.loading;
    if (/gesture|activation/i.test(text)) return MESSAGES.gesture;
    if (name === "NotAllowedError" || name === "NotSupportedError" || /policy|disabled/i.test(text)) return MESSAGES.blocked;
    return MESSAGES.failed;
  }

  // Step 1. Keep the executeScript call the first statement: the caller's user gesture must still be there.
  async function survey(tabId) {
    const results = await chrome.scripting.executeScript({target:{tabId, allFrames:true}, injectImmediately:true, func:inFrame, args:["probe"]});
    return results.filter(r => r.result).map(r => ({...r.result, frameId:r.frameId, documentId:r.documentId}));
  }
  // preferFrame: the frame the user right-clicked a video in wins over the others.
  function choose(frames, preferFrame) {
    const prefer = f => (preferFrame != null && f.frameId === preferFrame ? 1 : 0);
    return frames.filter(f => f.best).sort((a, b) => prefer(b) - prefer(a) || b.best.playing - a.best.playing ||
      b.best.visible - a.best.visible || b.best.area - a.best.area)[0] || null;
  }

  // What the popup shows when it opens: {floating, found, playing, loading} or {error}.
  async function inspect(tabId) {
    let frames;
    try { frames = await survey(tabId); } catch (e) { return {error:refusal(e)}; }
    const best = choose(frames);
    return {floating:frames.some(f => f.floating), found:!!best, playing:!!best?.best.playing, loading:frames.some(f => f.loading)};
  }

  // Floats the best video of the tab, or closes the floating window when this tab has one.
  // Resolves {ok:true, action:"floated"|"closed"}, {ok:false, error:"English message"} or {ok:false, error:""} (stopped quietly).
  // allowed: optional async check made after step 1 and before anything changes on the page.
  async function toggle(tabId, {preferFrame = null, allowed = null} = {}) {
    let frames;
    try { frames = await survey(tabId); } catch (e) { return {ok:false, error:refusal(e)}; }
    if (allowed && !(await allowed())) return {ok:false, error:""};
    const floating = frames.find(f => f.floating);
    const target = floating || choose(frames, preferFrame);
    if (!target) return {ok:false, error:frames.some(f => f.loading) ? MESSAGES.loading : MESSAGES.none};
    if (!floating && !target.allowed) return {ok:false, error:MESSAGES.blocked};
    const where = target.documentId ? {tabId, documentIds:[target.documentId]} : {tabId, frameIds:[target.frameId]};
    let answer;
    try {
      [answer] = await chrome.scripting.executeScript({target:where, injectImmediately:true, func:inFrame, args:[floating ? "exit" : "float"]});
    } catch (e) { return {ok:false, error:refusal(e)}; }
    const result = answer?.result;
    return result?.ok ? {ok:true, action:result.action} : {ok:false, error:explain(result)};
  }

  globalThis.PopOut = Object.freeze({toggle, inspect, toast, messages:MESSAGES});
})();
