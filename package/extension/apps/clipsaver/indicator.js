(() => {
  "use strict";
  // Chrome toolbar icon: a progress ring during downloads; otherwise, how many videos are ready on the tab.
  // The tooltip is not page text: it is translated here (core/i18n.js, when loaded).
  const tr = (text, values) => globalThis.HubI18n ? HubI18n.t(text, values) : text.replace(/\{(\w+)\}/g, (all, name) => values && name in values ? values[name] : all);
  function model(jobs, ready = 0) {
    const active = jobs.filter(j => ["checking","running","cancelling"].includes(j.phase)).sort((a,b) => a.created - b.created);
    const queued = jobs.filter(j => j.phase === "queued").length;
    const lead = active.find(j => j.phase === "running" && Number.isFinite(j.percent)) || active[0];
    if (!lead && !queued) {
      return {active:false, percent:null, badge:ready ? String(Math.min(ready, 99)) : "", count:!!ready,
        title:ready ? tr(ready === 1 ? "ClipSaver · {n} video ready on this tab" : "ClipSaver · {n} videos ready on this tab", {n:ready}) : "Toolbelt"};
    }
    const percent = Number.isFinite(lead?.percent) ? Math.round(lead.percent) : null;
    const badge = percent !== null ? percent + "%" : "…";
    const lines = ["ClipSaver", ...active.map(j => j.title + " · " + tr(j.stage || "") + (Number.isFinite(j.percent) ? " · " + Math.round(j.percent) + "%" : ""))];
    if (queued) lines.push(tr("{n} queued", {n:queued}));
    return {active:true, percent, badge, count:false, title:lines.join("\n")};
  }
  function icon(state) {
    if (state.percent !== null && typeof OffscreenCanvas === "function") {
      const imageData = {};
      for (const size of [16,32,48]) {
        const c = new OffscreenCanvas(size,size).getContext("2d");
        if (!c) break;
        c.scale(size/32,size/32); c.lineCap = "round"; c.lineJoin = "round";
        const start = -Math.PI/2;
        c.fillStyle = "#12160b"; c.beginPath(); c.arc(16,16,15.5,0,Math.PI*2); c.fill();
        c.lineWidth = 3.2; c.strokeStyle = "#c8f54240"; c.beginPath(); c.arc(16,16,12.6,0,Math.PI*2); c.stroke();
        if (state.percent > 0) { c.strokeStyle = "#c8f542"; c.beginPath(); c.arc(16,16,12.6,start,start+2*Math.PI*state.percent/100); c.stroke(); }
        c.strokeStyle = "#c8f542"; c.lineWidth = 2.8; c.beginPath(); c.moveTo(16,9.2); c.lineTo(16,19.6); c.moveTo(11.6,15.4); c.lineTo(16,19.8); c.lineTo(20.4,15.4); c.stroke();
        imageData[size] = c.getImageData(0,0,size,size);
      }
      if (imageData[16]) return {imageData};
    }
    // Outside downloads, the icon goes back to the Toolbelt icon (extension root).
    const path = Object.fromEntries([16,32,48,128].map(n => [n, (state.active ? "/apps/clipsaver/downloading-" : "/icon-") + n + ".png"]));
    return {path};
  }
  function create(api, read, count = () => 0) {
    let rendering = false, dirty = false, last = {};
    async function render() {
      rendering = true;
      try {
        while (dirty) {
          dirty = false; const next = model(read(), count()), calls = [];
          if (next.active !== last.active || next.percent !== last.percent) calls.push(api.setIcon(icon(next)));
          if (next.badge !== last.badge) calls.push(api.setBadgeText({text:next.badge}));
          if (next.title !== last.title) calls.push(api.setTitle({title:next.title}));
          if (next.active !== last.active || next.count !== last.count) {
            calls.push(api.setBadgeBackgroundColor({color:next.active ? "#12160B" : "#C8F542"}));
            if (api.setBadgeTextColor) calls.push(api.setBadgeTextColor({color:next.active ? "#C8F542" : "#12160B"}));
          }
          await Promise.all(calls); last = next;
        }
      } finally { rendering = false; }
    }
    return {refresh() { if (!api) return; dirty = true; if (!rendering) void render().catch(() => { last = {}; }); }};
  }
  globalThis.ClipSaverIndicator = {model, create};
})();
