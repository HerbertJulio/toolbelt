(() => {
  "use strict";
  const R = VideoRules, S = ClipSaverSites;
  const css = new CSSStyleSheet();
  css.replaceSync(`
:host{all:initial}
.box{--bg:#15181c;--bg2:#1e2227;--bg3:#2a2f36;--fg:#f3f5f7;--mut:#9ba4af;--line:#2c3239;--acc:#c8f542;--acc2:#d8ff66;--ink:#12160b;--bad:#ff9f88;
  box-sizing:border-box;width:min(344px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;overscroll-behavior:contain;
  background:var(--bg);color:var(--fg);border:1px solid #ffffff17;border-radius:16px;box-shadow:0 22px 60px #0000007a,0 2px 8px #0000004d;
  font:13px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;text-align:left;pointer-events:auto;color-scheme:dark;
  animation:pop .16s cubic-bezier(.2,.8,.2,1);scrollbar-width:thin;scrollbar-color:#3a414a transparent}
@keyframes pop{from{opacity:0;transform:translateY(-6px) scale(.985)}}
@media (prefers-reduced-motion:reduce){.box{animation:none}.bar i,.spin{animation:none!important}}
.box *{box-sizing:border-box}.box [hidden]{display:none!important}
button,input,select{font:inherit;color:inherit}button{cursor:pointer}button:disabled{cursor:default;opacity:.5}
:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.top{display:grid;grid-template-columns:92px minmax(0,1fr) auto;gap:11px;align-items:start;padding:12px 10px 12px 12px}
.thumb{position:relative;width:92px;aspect-ratio:16/9;border-radius:9px;background:#0b0d0f;overflow:hidden;display:grid;place-items:center;color:#59616b}
.thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.thumb .dur{position:absolute;right:4px;bottom:4px;background:#000000c4;color:#fff;font-size:10.5px;font-weight:600;padding:1px 4px;border-radius:4px;font-variant-numeric:tabular-nums}
.ttl{min-width:0}.ttl strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:13.5px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}
.meta{margin-top:3px;color:var(--mut);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.x{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:9px;background:transparent;color:var(--mut);margin:-4px -2px 0 0}
.x:hover{background:var(--bg2);color:var(--fg)}
.body{padding:0 12px 12px}
.lbl{display:flex;justify-content:space-between;align-items:baseline;font-size:11px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--mut);margin:2px 0 7px}
.lbl span{text-transform:none;letter-spacing:0;font-weight:500}
.group{margin-bottom:13px}
.seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:3px;background:var(--bg2);border-radius:11px;padding:3px}
.seg button{display:flex;align-items:center;justify-content:center;gap:6px;border:0;background:transparent;color:var(--mut);border-radius:8px;padding:7px 4px;font-weight:600;font-size:12.5px;white-space:nowrap}
.seg button:hover{color:var(--fg)}
.seg button[aria-pressed=true]{background:var(--bg3);color:var(--fg);box-shadow:inset 0 0 0 1px #ffffff1c}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-flex;align-items:baseline;gap:5px;border:1px solid var(--line);background:transparent;border-radius:999px;padding:5px 11px;font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums}
.chip:hover{border-color:#4a525c}
.chip small{color:var(--mut);font-size:11px;font-weight:500}
.chip[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:var(--ink)}
.chip[aria-pressed=true] small{color:#12160bb0}
.note{color:var(--mut);font-size:12px}
select.items{width:100%;background:var(--bg2);border:1px solid var(--line);border-radius:9px;padding:7px 8px;margin-bottom:12px}
details{border:1px solid var(--line);border-radius:11px;margin-bottom:12px}
summary{display:flex;align-items:center;gap:8px;padding:9px 11px;cursor:pointer;list-style:none;font-weight:600;font-size:12.5px}
summary::-webkit-details-marker{display:none}
summary .tag{margin-left:auto;color:var(--mut);font-weight:500;font-size:12px;font-variant-numeric:tabular-nums}
summary svg{color:var(--mut)}
details[open] summary{border-bottom:1px solid var(--line)}
.times{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:10px 11px 4px}
.times label{display:grid;gap:4px;font-size:11.5px;color:var(--mut);font-weight:600}
.time{display:flex;background:var(--bg2);border:1px solid var(--line);border-radius:9px;overflow:hidden}
.time:focus-within{border-color:#59626d}
.time input{flex:1;min-width:0;background:transparent;border:0;padding:7px 8px;font-variant-numeric:tabular-nums;outline:none}
.time button{display:grid;place-items:center;border:0;border-left:1px solid var(--line);background:transparent;color:var(--mut);padding:0 8px}
.time button:hover{color:var(--acc)}
.cutinfo{display:flex;justify-content:space-between;padding:4px 11px 10px;font-size:12px;color:var(--mut)}
.cutinfo button{border:0;background:transparent;color:var(--mut);padding:0;text-decoration:underline}
.check{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--fg);margin:0 0 12px;cursor:pointer}
.check input{accent-color:var(--acc);width:15px;height:15px;margin:0}
.go{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;border:0;border-radius:12px;background:var(--acc);color:var(--ink);font-weight:700;font-size:14px;padding:6px 12px;transition:background .12s,transform .08s}
.go:hover:not(:disabled){background:var(--acc2)}.go:active:not(:disabled){transform:scale(.985)}
.go small{font-weight:600;opacity:.72;font-size:12px}
.bad{color:var(--bad)!important}
.msg{font-size:12px;color:var(--mut);margin:8px 0 0;overflow-wrap:anywhere}
.state{display:grid;justify-items:center;gap:9px;text-align:center;padding:14px 8px 18px;color:var(--mut)}
.state strong{color:var(--fg);font-size:13.5px}
.spin{width:26px;height:26px;border-radius:50%;border:3px solid var(--bg3);border-top-color:var(--acc);animation:rot .8s linear infinite}
@keyframes rot{to{transform:rotate(1turn)}}
.small{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--bg2);border-radius:9px;padding:6px 10px;font-size:12.5px;font-weight:600}
.small:hover{border-color:#4a525c}
.small.acc{background:var(--acc);border-color:var(--acc);color:var(--ink)}
.job{margin:0 12px 12px;padding:11px;border-radius:12px;background:var(--bg2)}
.job .row{display:flex;justify-content:space-between;gap:8px;font-size:12.5px}
.job .row b{font-weight:600}
.job .sub{color:var(--mut);font-size:11.5px;margin-top:2px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.bar{height:6px;border-radius:9px;background:var(--bg3);overflow:hidden;margin:8px 0 2px}
.bar i{display:block;height:100%;width:0;background:var(--acc);border-radius:9px;transition:width .35s}
.bar.indet i{width:32%;animation:slide 1.15s ease-in-out infinite}
@keyframes slide{from{transform:translateX(-100%)}to{transform:translateX(320%)}}
.acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}
.foot{display:flex;gap:2px;flex-wrap:wrap;padding:6px 8px 8px;border-top:1px solid var(--line)}
.lnk{display:inline-flex;align-items:center;gap:5px;border:0;background:transparent;color:var(--mut);font-size:12px;padding:6px 7px;border-radius:8px}
.lnk:hover:not(:disabled){color:var(--fg);background:var(--bg2)}
.lnk svg{flex:none}
.ok{color:var(--acc)}
`);
  function h(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k,v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), ev => { if (ev.isTrusted !== false) v(ev); });
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null) e.append(kid);
    return e;
  }
  const icon = (name, size = 16) => S.graphic(name, size);
  const busyPhases = ["queued","checking","running","cancelling"];
  function open(cfg) {
    const host = h("span"); host.dataset.scUi = "dropdown";
    const root = host.attachShadow({mode:"closed"}); root.adoptedStyleSheets = [css];
    const panel = h("section",{class:"box",role:"dialog","aria-label":"Download video with ClipSaver"});
    const thumb = h("div",{class:"thumb"}, icon("play",22)), titleEl = h("strong"), metaEl = h("div",{class:"meta",translate:"no"});
    const closeBtn = h("button",{class:"x",type:"button","aria-label":"Close",title:"Close (Esc)",onclick:() => close(true)}, icon("close",17));
    const top = h("header",{class:"top"}, thumb, h("div",{class:"ttl"}, titleEl, metaEl), closeBtn);
    const body = h("div",{class:"body"});
    const loading = h("div",{class:"state",role:"status"}, h("div",{class:"spin"}), h("strong",{text:"Analyzing the video…"}), h("span",{text:"The first time takes a few seconds."}));
    const failBox = h("div",{class:"state",hidden:true});
    const form = h("form",{hidden:true});
    const item = h("select",{class:"items","aria-label":"Post item"});
    const seg = h("div",{class:"seg",role:"group","aria-label":"Format"});
    const chips = h("div",{class:"chips",role:"group","aria-label":"Quality"});
    const qualityGroup = h("div",{class:"group"}, h("div",{class:"lbl"}, "Quality", h("span",{class:"qnote"})), chips);
    // One line per audio format chosen in Settings > Default download.
    const AUDIO_NOTES = {mp3:"High-quality MP3 (VBR, about 190 kbps).", m4a:"M4A (AAC), kept as the site sends it when possible.",
      opus:"Opus, the smallest file at the same quality.", flac:"FLAC, for editing. Larger file, same quality as the source."};
    const audioNote = h("p",{class:"note",hidden:true,text:AUDIO_NOTES.mp3});
    const from = h("input",{placeholder:"0:00",inputmode:"decimal",autocomplete:"off","aria-label":"Clip start"});
    const to = h("input",{placeholder:"end",inputmode:"decimal",autocomplete:"off","aria-label":"Clip end"});
    const nowBtn = target => cfg.playhead ? h("button",{type:"button",title:"Use the video's current time","aria-label":"Use the video's current time",onclick:() => void markNow(target)}, icon("clock",15)) : null;
    const cutTag = h("span",{class:"tag"}), cutInfo = h("span");
    const clearCut = h("button",{type:"button",text:"Clear",onclick:() => { from.value = ""; to.value = ""; validate(); }});
    const cut = h("details",{}, h("summary",{}, icon("scissors",15), "Trim a clip", cutTag),
      h("div",{class:"times"}, h("label",{}, "Start", h("div",{class:"time"}, from, nowBtn(from))), h("label",{}, "End", h("div",{class:"time"}, to, nowBtn(to)))),
      h("div",{class:"cutinfo"}, cutInfo, clearCut));
    const subs = h("input",{type:"checkbox"}), subsRow = h("label",{class:"check",hidden:true}, subs, "Also download subtitles (.srt)");
    const goText = h("span",{text:"Download"}), goSize = h("small");
    const go = h("button",{class:"go",type:"submit"}, icon("down",19), goText, goSize);
    const msg = h("p",{class:"msg",role:"status",hidden:true});
    form.append(item, h("div",{class:"group"}, h("div",{class:"lbl",text:"Format"}), seg), qualityGroup, audioNote, cut, subsRow, go, msg);
    body.append(loading, failBox, form);
    const jobEl = h("div",{class:"job",hidden:true,"aria-live":"polite"});
    const link = (name, text, fn, title) => h("button",{class:"lnk",type:"button",title:title || text,onclick:() => void fn()}, icon(name,14), text);
    const defBtn = link("check","Make default",() => saveDefault(),"Use this format and quality for future downloads");
    const shareBtn = link("link","Copy link",() => copy(),"Copy the video link with the chosen format and clip");
    const coverBtn = link("image","Save thumbnail",() => cover(),"Save the thumbnail as a JPG");
    const hideBtn = link("eyeoff","Hide here",() => hideHere(),"Don't show the button on this video");
    const foot = h("footer",{class:"foot",hidden:true}, defBtn, shareBtn, coverBtn, hideBtn);
    panel.append(top, body, jobEl, foot); root.append(panel); cfg.parent.append(host);
    globalThis.HubI18n?.watch(root); // translates this menu only, never the page around it

    let data = null, closed = false, loading_ = false, submitting = false, job = null, queuedId = null, mode = "full", height = 0;
    const selected = () => data?.items.find(r => r.id === item.value) || data?.items[0];
    const options = () => R.validate(selected().info,{mode, height:mode === "audio" ? 0 : height,
      clip:{start:R.readTime(from.value) ?? 0, end:R.readTime(to.value)}, subs:subs.checked});
    function header(hint) {
      const info = hint || {};
      titleEl.textContent = info.title || "Video"; titleEl.translate = !info.title; // the site's title is never translated
      const dur = info.duration ? R.time(Math.round(info.duration)*1000) : "";
      metaEl.textContent = [info.creator, cfg.site].filter(Boolean).join(" · ") || cfg.site || "";
      thumb.querySelector(".dur")?.remove(); if (dur) thumb.append(h("span",{class:"dur",text:dur}));
      const poster = info.poster || "";
      if (poster && thumb.dataset.src !== poster) {
        thumb.dataset.src = poster; thumb.querySelector("img")?.remove();
        const img = h("img",{alt:"",referrerpolicy:"no-referrer"}); img.onerror = () => img.remove(); img.src = poster; thumb.append(img);
      }
    }
    function say(text, bad = false) { msg.hidden = !text; msg.textContent = text || ""; msg.classList.toggle("bad", bad); }
    function place() {
      if (closed) return;
      const a = cfg.anchor(), b = panel.getBoundingClientRect(), w = b.width || 340, ht = b.height || 220;
      const leftAligned = a.left + w <= innerWidth - 8;
      let x = Math.max(8, Math.min(innerWidth - w - 8, leftAligned ? a.left : a.right - w));
      const below = a.bottom + ht + 10 <= innerHeight, above = a.top - ht - 10 >= 0;
      let y = below ? a.bottom + 8 : above ? a.top - ht - 8 : 0;
      if (!below && !above) {
        // No room above or below (button in the middle of the screen): open to the side, without covering the button.
        const right = a.right + 8 + w <= innerWidth - 8, left = a.left - 8 - w >= 8;
        if (right || left) x = right ? a.right + 8 : a.left - w - 8;
        y = Math.max(8, Math.min(innerHeight - ht - 8, (a.top + a.bottom) / 2 - ht / 2));
      }
      const val = "all:initial!important;position:fixed!important;pointer-events:auto!important;display:block!important;z-index:2147483647!important;left:"+Math.round(x)+"px!important;top:"+Math.round(y)+"px!important;";
      if (host._pos !== val) { host.style.cssText = val; host._pos = val; }
    }
    function drawSeg(info) {
      seg.replaceChildren();
      const kinds = [["full","Video","play"],["audio",R.audioName(data.prefs),"down"],["mute","No audio","eyeoff"]].filter(([k]) => (k === "audio" || info.video) && (k === "mute" || info.audio));
      for (const [k,text] of kinds) seg.append(h("button",{type:"button","aria-pressed":String(k === mode),onclick:() => { mode = k; drawChoice(); }}, text));
    }
    function drawChips(info) {
      chips.replaceChildren();
      const qs = info.qualities.filter(q => mode !== "full" || q.sound), seen = new Set();
      const best = h("button",{type:"button",class:"chip","aria-pressed":String(height === 0),onclick:() => { height = 0; drawChoice(); }}, "Best",
        qs[0] ? h("small",{text:R.qualityName(qs[0])}) : null);
      chips.append(best);
      for (const q of qs) {
        const name = R.qualityName(q); if (seen.has(name)) continue; seen.add(name);
        chips.append(h("button",{type:"button",class:"chip","aria-pressed":String(height === q.height),onclick:() => { height = q.height; drawChoice(); }}, name,
          q.bytes ? h("small",{text:R.bytes(q.bytes)}) : null));
        if (seen.size >= 7) break;
      }
      qualityGroup.querySelector(".qnote").textContent = qs.length ? "" : "the site offers only one version";
    }
    function drawChoice() {
      const row = selected(); if (!row) return;
      const info = row.info;
      if (mode === "full" && height && !info.qualities.some(q => q.height === height && q.sound)) height = 0;
      drawSeg(info); drawChips(info);
      qualityGroup.hidden = mode === "audio"; audioNote.hidden = mode !== "audio";
      audioNote.textContent = AUDIO_NOTES[data.prefs?.audio] || AUDIO_NOTES.mp3;
      validate();
    }
    function validate() {
      const row = selected(); if (!row) return;
      try {
        const o = options(), info = row.info, q = info.qualities.find(x => x.height === (o.height || info.qualities.find(y => mode !== "full" || y.sound)?.height));
        const cutting = o.clip.start || o.clip.end != null;
        goText.textContent = "Download " + (cutting ? "clip as " : "") + (o.mode === "audio" ? R.audioName(data.prefs) : o.mode === "mute" ? "MP4 without audio" : "MP4") + (o.mode !== "audio" && q ? " · " + R.qualityName(q) : "");
        const size = o.mode === "audio" ? info.audioBytes : q?.bytes || (!o.height ? info.bytes : 0);
        goSize.textContent = size && !cutting ? "~" + R.bytes(size) : "";
        const end = o.clip.end ?? (info.duration ? info.duration*1000 : null);
        cutTag.textContent = cutting ? R.time(o.clip.start) + " – " + (o.clip.end == null ? "end" : R.time(o.clip.end)) : "";
        cutInfo.textContent = cutting ? "Clip length: " + (end != null ? R.time(end - o.clip.start) : "to the end") : "Full video";
        cutInfo.classList.remove("bad");
        go.disabled = submitting || !!job && busyPhases.includes(job.phase) && job.media === row.id;
        shareBtn.disabled = !row.share; say("");
      } catch (e) { cutInfo.textContent = e.message; cutInfo.classList.add("bad"); go.disabled = true; shareBtn.disabled = true; }
      place();
    }
    function choose() {
      const row = selected(); if (!row) return;
      cfg.selected?.(row.id);
      let o; try { o = row.shared ? R.validate(row.info,row.shared) : R.preferred(row.info,{...data.prefs}); } catch {}
      mode = o?.mode || (row.info.video ? (row.info.audio ? "full" : "mute") : "audio"); height = o?.height || 0;
      from.value = o?.clip.start ? R.time(o.clip.start) : ""; to.value = o?.clip.end != null ? R.time(o.clip.end) : "";
      cut.open = !!(from.value || to.value);
      subsRow.hidden = !row.info.subtitles; subs.checked = !!data.prefs.subs && !!row.info.subtitles;
      header({...row.hint, ...row.info, poster:row.info.poster || row.hint?.poster});
      coverBtn.disabled = !row.info.poster && !row.hint?.poster;
      drawChoice();
    }
    async function markNow(input) {
      try { const ms = await cfg.playhead(); if (!Number.isFinite(ms)) throw Error("The video didn't report its current position."); input.value = R.time(ms); cut.open = true; validate(); }
      catch (e) { say(e.message, true); }
    }
    function paint(j) {
      if (closed || !j || (queuedId !== j.id && selected()?.id !== j.media)) return;
      job = j; jobEl.hidden = false; jobEl.replaceChildren();
      const pct = Number.isFinite(j.percent) ? Math.round(j.percent) : null;
      const title = {queued:"Queued",checking:"Preparing",running:"Downloading",cancelling:"Cancelling…",done:"Download complete",failed:"Couldn't download",cancelled:"Cancelled"}[j.phase] || j.stage;
      jobEl.append(h("div",{class:"row"}, h("b",{class:j.phase === "done" ? "ok" : j.phase === "failed" ? "bad" : "",text:title}), pct !== null && j.phase === "running" ? h("b",{text:pct + "%"}) : null));
      if (busyPhases.includes(j.phase)) {
        const bar = h("div",{class:"bar" + (pct === null ? " indet" : "")}, h("i")); if (pct !== null) bar.firstChild.style.width = pct + "%";
        // One text node per part, so each one is translated on its own.
        jobEl.append(bar, h("div",{class:"sub"}, [j.stage, j.speed, j.eta ? j.eta + " left" : ""].filter(Boolean).flatMap((part, i) => i ? [" · ", part] : [part])));
        if (j.phase !== "cancelling") jobEl.append(h("div",{class:"acts"}, h("button",{class:"small",type:"button",onclick:() => void cfg.cancel(j.id).catch(e => say(e.message,true))}, icon("close",14), "Cancel")));
      } else if (j.phase === "done") {
        if (j.file?.name) jobEl.append(h("div",{class:"sub",translate:"no",text:j.file.name}));
        const acts = h("div",{class:"acts"});
        if (j.file?.canReveal) acts.append(h("button",{class:"small acc",type:"button",onclick:() => void cfg.openFile(j.id).catch(e => say(e.message,true))}, icon("play",14), "Open"),
          h("button",{class:"small",type:"button",onclick:() => void cfg.reveal(j.id).catch(e => say(e.message,true))}, icon("folder",14), "Show in folder"));
        else if (j.file?.notice) acts.append(h("span",{class:"sub",text:j.file.notice}));
        jobEl.append(acts);
      } else if (j.phase === "failed") {
        jobEl.append(h("div",{class:"sub bad",text:j.stage}));
      }
      validate(); place();
    }
    async function refresh(force = false) {
      if (closed || loading_) return; loading_ = true;
      loading.hidden = false; failBox.hidden = true;
      try {
        const res = await cfg.read(force); if (closed) return;
        if (!res) throw Error("Identifying the video… Try again in a moment.");
        data = res; loading.hidden = true; form.hidden = false; foot.hidden = false;
        item.replaceChildren(); for (const row of data.items) item.append(h("option",{value:row.id,translate:"no",text:(row.entry ? "Item " + row.entry + " · " : "") + row.info.title}));
        item.value = data.active; item.hidden = data.items.length < 2; choose(); if (data.job) paint(data.job);
        if (!submitting) go.focus({preventScroll:true});
      } catch (e) {
        if (closed) return;
        loading.hidden = true; failBox.hidden = false;
        failBox.replaceChildren(h("strong",{class:"bad",text:"Couldn't read this video"}), h("span",{text:e?.message || String(e)}),
          h("button",{class:"small",type:"button",onclick:() => void refresh(true)}, icon("retry",14), "Try again"));
      } finally { loading_ = false; place(); }
    }
    async function copy() {
      try { const url = R.sharedLink(selected().share, options()); await navigator.clipboard.writeText(url); say("Link copied with the format and clip."); }
      catch (e) { say(e.message, true); }
    }
    async function saveDefault() {
      try { const o = options(), q = selected().info.qualities.find(x => x.height === o.height);
        await cfg.save(o.mode, q ? Math.min(q.width || q.height, q.height) : 0, subs.checked); say("Default saved: " + R.describeChoice(o, selected().info, data.prefs) + "."); }
      catch (e) { say(e.message, true); }
    }
    async function cover() {
      try { say("Saving thumbnail…"); const f = await cfg.thumb(selected().id); say("Thumbnail saved: " + (f?.name || "JPG file") + "."); }
      catch (e) { say(e.message, true); }
    }
    async function hideHere() { try { await cfg.hide(selected()?.id); close(false); } catch (e) { say(e.message, true); } }
    async function download() {
      if (submitting || !selected()) return; submitting = true;
      try {
        const row = selected(), o = options(); go.disabled = true;
        const res = await cfg.start(row.id, o); if (!res.added.length) throw Error(res.skipped[0]?.error || "The download couldn't be queued.");
        queuedId = res.added[0]; if (!job || job.id !== queuedId) paint({id:queuedId, media:row.id, phase:"queued", stage:"Queued", percent:null});
      } catch (e) { if (!closed) say(e.message, true); }
      finally { submitting = false; validate(); }
    }
    header(cfg.hint);
    form.addEventListener("submit", e => { e.preventDefault(); void download(); });
    item.addEventListener("change", () => { job = null; queuedId = null; jobEl.hidden = true; choose(); });
    for (const el of [from,to]) el.addEventListener("input", validate);
    cut.addEventListener("toggle", place);
    panel.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); close(true); } });
    for (const type of ["keyup","keypress","wheel"]) panel.addEventListener(type, e => e.stopPropagation(), {passive:type === "wheel"});
    const resizer = new ResizeObserver(place); resizer.observe(panel);
    function close(focus) { if (closed) return; closed = true; resizer.disconnect(); host.remove(); cfg.closed(focus); }
    closeBtn.focus({preventScroll:true}); place(); void refresh();
    return {host, close, place, paint, recheck() { if (!data && !loading_) void refresh(); }, quickStart: download};
  }
  globalThis.ClipSaverMenu = {open};
})();
