"use strict";
HubI18n.watch(document);
const R=VideoRules, $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const label={ready:"Ready",checking:"Checking",found:"Detected",failed:"Unavailable",queued:"Queued",running:"Downloading",done:"Done",cancelling:"Cancelling",cancelled:"Cancelled"};
const kind={post:"Post",player:"Direct file",page:"Player page",hls:"HLS",dash:"DASH",stream:"Streaming"};
let current, win, state, view="library", detailId=null, selected=new Set(), shown=[], nonce="", formKey="", dirty=false, revision=0, timer, noticeTimer;
let previousCapture="", tabPage="", hist=[], folderInfo=null;
const node=(tag,cls,txt)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(txt!=null)el.textContent=txt;return el;};
// Text from sites or the user (titles, creators, file names, paths): never translated.
const verbatim=(tag,txt)=>{const el=node(tag,"",txt);el.translate=false;return el;};
// Separate text nodes joined by " · ", so each part is translated on its own.
const dots=list=>list.filter(Boolean).flatMap((x,i)=>i?[" · ",x]:[x]);
function button(text,fn,cls="",title=""){const b=node("button",cls,text);b.type="button";if(title)b.title=title;b.addEventListener("click",()=>action(fn));return b;}
// text: a string or a list of strings and nodes. No read-back of the text (it may be shown translated): the next note() clears the timer.
function note(text="",bad=false){clearTimeout(noticeTimer);const n=$("#message");n.replaceChildren(...[text].flat().filter(x=>x!=null&&x!==""));n.className=bad?"error":"";if(text&&!bad)noticeTimer=setTimeout(()=>n.replaceChildren(),7000);}
function action(fn){return Promise.resolve().then(fn).catch(e=>note(e.message||String(e),true));}
async function msg(op,extra={}){const r=await chrome.runtime.sendMessage({op,tab:current,...extra});if(!r?.ok)throw Error(r?.error||"Update the extension and reload the tab.");return r.data;}
function option(select,value,text){const o=new Option(text,String(value));select.add(o);return o;}
function dynamic(select,values,fallback){
  const sig=JSON.stringify(values);if(select.dataset.values===sig)return;
  const value=select.value;select.replaceChildren();option(select,"",fallback);
  for(const v of values)option(select,v,v).translate=false;if(values.includes(value))select.value=value;select.dataset.values=sig;
}
function changeView(value){
  if(view==="library" && value!=="library")stopPreview();
  view=value;for(const id of ["library","detail","playlist","downloads","settings"])$("#"+id).hidden=id!==value;
  for(const b of $$("nav button")){if(b.dataset.view===(value==="detail"?"library":value))b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");}
  if(value==="settings")drawSettings();if(value==="downloads")drawDownloads();
  if(value==="library")drawList();if(value==="playlist")globalThis.ClipSaverPanel?.playlist();
}
function infoLine(r){
  const i=r.info||r.hint||{},v=R.resolution(i);
  return dots([r.entry?"Item "+r.entry:"",i.creator&&verbatim("span",i.creator),r.site&&verbatim("span",r.site),i.duration?R.time(Math.round(i.duration)*1000):"",v?v+"p":"",i.fps?Math.round(i.fps)+" fps":""]);
}
function filtered(){
  const f=Object.fromEntries(new FormData($("#filters")));f.text=$("#search").value;
  const saved=new Set(state.jobs.filter(j=>j.phase==="done").map(j=>j.media));
  const rows=state.rows.filter(r=>R.matches(r,f,saved.has(r.id)));
  const meta=r=>r.info||r.hint||{};
  rows.sort((a,b)=>{
    if(f.sort==="title")return String(meta(a).title||"").localeCompare(meta(b).title||"",HubI18n.locale());
    if(f.sort==="short")return (meta(a).duration||Infinity)-(meta(b).duration||Infinity);
    if(f.sort==="long")return (meta(b).duration||0)-(meta(a).duration||0);
    if(f.sort==="quality")return R.resolution(meta(b))-R.resolution(meta(a));
    return f.sort==="new"?b.order-a.order:a.order-b.order;
  });
  return rows;
}
async function batch(ids,options){
  if(!ids.length)return;const result=await msg("start",{ids,options});
  const reasons=result.skipped.slice(0,2).flatMap(x=>[" ",verbatim("span",x.title)," — ",x.error]);
  note([result.added.length+" queued.",...reasons,...(result.skipped.length>2?[" ",(result.skipped.length-2)+" more unavailable."]:[])],!!result.skipped.length);
  if(result.added.length)changeView("downloads");await load();
}
const cardNodes=new Map(), clipCache=new Map();
let playingPreview=null, previewIntent=0, inspectedPage="", connectionNote="";
function stopPreview() {
  previewIntent++;
  if(!playingPreview)return;
  const {video,wrap}=playingPreview;video.pause();video.removeAttribute("src");video.load();video.remove();
  wrap.classList.remove("playing");playingPreview=null;
}
function clearPreviews(){
  stopPreview();
  for(const url of clipCache.values())URL.revokeObjectURL(url);
  clipCache.clear();
}
async function playPreview(id,wrap,trigger,caption){
  const wantedTab=current, row=state.rows.find(r=>r.id===id);if(!row)return;
  stopPreview();
  const request=previewIntent;trigger.disabled=true;caption.textContent="Preparing preview…";
  try{
    let url=clipCache.get(id);
    if(!url){
      const clip=await msg("preview",{id});
      if(request!==previewIntent || wantedTab!==current || !wrap.isConnected || view!=="library")return;
      if(clip?.mime!=="video/mp4" || typeof clip.base64!=="string" || clip.base64.length>650000)throw Error("Invalid preview.");
      const bytes=Uint8Array.from(atob(clip.base64),c=>c.charCodeAt(0));
      url=URL.createObjectURL(new Blob([bytes],{type:"video/mp4"}));clipCache.set(id,url);
      if(clipCache.size>4){const first=clipCache.keys().next().value;URL.revokeObjectURL(clipCache.get(first));clipCache.delete(first);}
    }
    if(request!==previewIntent||!wrap.isConnected)return;
    const video=node("video");video.muted=true;video.controls=true;video.playsInline=true;video.src=url;
    video.setAttribute("aria-label","Preview of "+(row.info?.title||row.hint.title));
    video.addEventListener("error",()=>{if(playingPreview?.video===video){stopPreview();caption.textContent="Playback failed";}});
    wrap.classList.add("playing");wrap.append(video);playingPreview={id,video,wrap};
    await video.play().catch(()=>{}); // Controls stay available when the browser requires another click.
  }catch(e){if(request===previewIntent)note(e.message==="Unknown operation."?"Update the bridge with this package's INSTALL.cmd to play previews.":e.message,true);}
  finally{trigger.disabled=false;caption.textContent="Preview";}
}
function createCard(id){
  const item=node("article","item"),media=node("div","card-preview"),image=node("img");
  image.alt="";image.loading="lazy";image.decoding="async";image.referrerPolicy="no-referrer";image.hidden=true;
  const thumbButton=node("button","preview-play"),glyph=node("span","play-glyph","▶"),caption=node("span","","Preview");
  glyph.setAttribute("aria-hidden","true");thumbButton.type="button";thumbButton.append(glyph,caption);
  thumbButton.addEventListener("click",()=>void action(()=>playPreview(id,media,thumbButton,caption)));
  media.append(image,thumbButton);
  const body=node("div","card-body"),head=node("div","card-title"),check=node("input");check.type="checkbox";
  check.addEventListener("change",()=>{if(check.checked)selected.add(id);else selected.delete(id);selection();});
  const title=button("",()=>openDetail(id),"title");title.translate=false;head.append(check,title);
  const meta=node("p","info"),actions=node("div","row-actions"),badge=node("span","state");
  const down=button("Download",()=>batch([id]),"down");
  actions.append(badge,down,button("Options",()=>openDetail(id)));body.append(head,meta);item.append(media,body,actions);
  const c={item,media,image,thumbButton,check,title,meta,badge,down,posterKey:"",posters:[],posterIndex:0};
  image.addEventListener("error",()=>{const next=c.posters[++c.posterIndex];if(next)image.src=next;else{image.hidden=true;media.classList.remove("has-image");}});
  image.addEventListener("load",()=>{image.hidden=false;media.classList.add("has-image");});
  return c;
}
function updateCard(c,r){
  const title=r.info?.title||r.hint.title,posterSet=[...new Set([r.hint?.poster,r.info?.poster].filter(Boolean))];
  if(c.title.textContent!==title)c.title.textContent=title;
  c.check.checked=selected.has(r.id);c.check.setAttribute("aria-label","Select "+title);
  c.meta.replaceChildren(...infoLine(r));c.badge.textContent=r.saved&&r.status==="ready"?"Already downloaded":label[r.status]||r.status;c.badge.className="state "+r.status;
  c.down.hidden=r.status!=="ready";c.thumbButton.setAttribute("aria-label","Play preview of "+title);
  const signature=posterSet.join(" ");
  if(c.posterKey!==signature){c.posterKey=signature;c.posters=posterSet;c.posterIndex=0;c.image.hidden=true;c.media.classList.remove("has-image");
    if(posterSet.length)c.image.src=posterSet[0];else c.image.removeAttribute("src");}
}
function drawList(){
  if(!state)return;
  dynamic($('#filters [name="site"]'),[...new Set(state.rows.map(r=>r.site))].sort(),"All");
  dynamic($('#filters [name="container"]'),[...new Set(state.rows.flatMap(r=>r.info?.containers||[]))].sort(),"Any");
  shown=filtered();
  const ids=new Set(shown.map(r=>r.id)),cards=$("#cards");
  if(playingPreview&&!ids.has(playingPreview.id))stopPreview();
  for(const [id,c] of cardNodes)if(!ids.has(id)){c.item.remove();cardNodes.delete(id);}
  shown.forEach((r,i)=>{
    let c=cardNodes.get(r.id);if(!c){c=createCard(r.id);cardNodes.set(r.id,c);}
    updateCard(c,r);
    if(cards.children[i]!==c.item)cards.insertBefore(c.item,cards.children[i]||null);
  });
  $("#count").replaceChildren(String(shown.length)," of ",String(state.rows.length)); // " of " alone: a "{n} of {m}" key would catch other text
  const empty=$("#empty");empty.hidden=shown.length>0;
  empty.textContent=state.meeting?"Video calls are left out of detection.":state.blocked?"Detection is paused or this page is off-limits.":state.rows.length?"No videos match the filters.":connectionNote||"Looking for videos on this tab. Posts are added as they scroll into view.";
  $("#add-link").hidden=state.blocked||!VideoSources.network(R.hostOf(state.page));
  $("#bulk").hidden=!shown.length;selection();
}

function selection(){
  const n=shown.filter(r=>selected.has(r.id)).length;
  $("#select-all").checked=!!shown.length&&n===shown.length;$("#select-all").indeterminate=n>0&&n<shown.length;
  $("#batch-selected").disabled=!n;$("#batch-selected").textContent="Download selected"+(n?" ("+n+")":"");
  $("#batch-all").disabled=!shown.length;$("#batch-all").textContent="Download all ("+shown.length+")";
}
function jobCard(j){
  const card=node("article","job"), top=node("div","job-head");top.append(verbatim("strong",j.title),node("span","state "+j.phase,label[j.phase]||j.phase));
  card.append(top);
  if(j.options){
    const opt=j.options,parts=[opt.mode==="audio"&&opt.audio?R.audioName(opt):R.modes[opt.mode],opt.height?opt.height+"p":"",opt.subs?"subtitles":""];
    if(opt.clip?.start||opt.clip?.end!=null)parts.push(R.time(opt.clip.start)+" – "+(opt.clip.end===null?"end":R.time(opt.clip.end)));
    const line=node("small");line.append(...dots(parts));card.append(line);
  }
  const actions=node("div","row-actions");
  if(j.file){
    card.append(verbatim("small",j.file.name),verbatim("small",j.file.folder));
    if(j.file.canReveal)actions.append(button("Open",async()=>{await msg("openFile",{job:j.id});},"primary"),
      button("Show in folder",async()=>{await msg("reveal",{job:j.id});note("Folder opened in File Explorer.");}));
    else if(j.file.notice)card.append(node("small","",j.file.notice));
  }else{
    card.append(showStage(node("small",j.phase==="failed"?"job-stage bad":"job-stage"),j));
    if(["checking","running"].includes(j.phase)){
      const known=j.phase==="running"&&Number.isFinite(j.percent),bar=node("div","bar"+(known?"":" wait")),fill=node("i");
      if(known)fill.style.width=j.percent+"%";bar.setAttribute("role","progressbar");bar.setAttribute("aria-label","Progress of "+j.title);bar.append(fill);card.append(bar);
    }
    if(["queued","checking","running","cancelling"].includes(j.phase)){
      const stop=button(j.phase==="cancelling"?"Cancelling…":"Cancel",async()=>{
        stop.disabled=true;try{await msg("cancel",{job:j.id});await load();}catch(e){stop.disabled=false;throw e;}
      },"cancel");stop.disabled=j.phase==="cancelling";stop.setAttribute("aria-label","Cancel download of "+j.title);actions.append(stop);
    }
    if(j.phase==="failed" && state.rows.some(r=>r.id===j.media))actions.append(button("View options",()=>openDetail(j.media)));
  }
  if(["done","failed","cancelled"].includes(j.phase))actions.append(button("Remove from list",async()=>{await msg("historyClear",{id:j.id});await load();},"link"));
  if(actions.children.length)card.append(actions);
  return card;
}
const downloadCards=new Map();let jobLimit=80;
function stageParts(j){return [j.stage,Number.isFinite(j.percent)?Math.round(j.percent)+"%":"",j.speed,j.eta?j.eta+" left":""].filter(Boolean);}
// The English text is kept in data-text: the element may show it translated.
function showStage(el,j){const text=stageParts(j).join(" · ");if(el.dataset.text!==text){el.dataset.text=text;el.replaceChildren(...dots(stageParts(j)));}return el;}
function downloadGroup(j){return ["checking","running","cancelling"].includes(j.phase)?0:j.phase==="queued"?1:2;}
function drawDownloads(){
  if(!state)return;
  const live=new Set(state.jobs.map(j=>j.id));
  const list=[...state.jobs,...hist.filter(h=>!live.has(h.id))].filter(j=>!$("#only-tab").checked || j.tab===current)
    .sort((a,b)=>downloadGroup(a)-downloadGroup(b)||(downloadGroup(a)<2?a.created-b.created:b.created-a.created));
  const jobs=list.slice(0,jobLimit),box=$("#queue"),ids=new Set(jobs.map(j=>j.id));
  for(const [id,c] of downloadCards)if(!ids.has(id)){c.el.remove();downloadCards.delete(id);}
  if(!jobs.length){box.replaceChildren(node("p","empty","No downloads yet. Click the green button on a video or paste a link above."));}
  else box.querySelector(".empty")?.remove();
  jobs.forEach((j,i)=>{
    let c=downloadCards.get(j.id);
    if(!c||c.phase!==j.phase){c?.el.remove();c={phase:j.phase,el:jobCard(j)};downloadCards.set(j.id,c);}
    else if(j.phase==="running"){
      const text=c.el.querySelector(".job-stage"),bar=c.el.querySelector(".bar"),fill=bar?.firstChild;
      showStage(text,j);
      if(bar){const known=Number.isFinite(j.percent);bar.classList.toggle("wait",!known);fill.style.width=known?j.percent+"%":"";}
    }
    if(box.children[i]!==c.el)box.insertBefore(c.el,box.children[i]||null);
  });
  $("#jobs-more").hidden=list.length<=jobLimit;$("#clear-history").hidden=!list.some(j=>["done","failed","cancelled"].includes(j.phase));
}
$("#jobs-more").onclick=()=>{jobLimit+=80;drawDownloads();};
function formOptions(){
  const r=state.rows.find(x=>x.id===detailId);
  return R.validate(r.info,{mode:$("#mode").value,height:$("#mode").value==="audio"?0:Number($("#quality").value),
    clip:{start:R.readTime($("#cut-start").value)??0,end:R.readTime($("#cut-end").value)},subs:$("#dt-subs").checked&&$("#mode").value!=="audio"});
}
function updateCut(){
  const r=state?.rows.find(x=>x.id===detailId);if(!r?.info)return;
  try{
    const opt=formOptions(),c=opt.clip, duration=r.info.duration;
    $("#length").textContent=c.start||c.end!=null?"Clip · "+(c.end!=null||duration?R.time((c.end??duration*1000)-c.start):"to the end"):"Full video";
    $("#length").className="muted";$("#save-one").disabled=false;$("#share").disabled=!r.share;
    $("#save-one").textContent=(c.start||c.end!=null?"Download clip as ":"Download ")+(opt.mode==="audio"?R.audioName(state.prefs):opt.mode==="mute"?"MP4 without audio":"MP4 with audio");
  }catch(e){$("#length").textContent=e.message;$("#length").className="bad";$("#save-one").disabled=true;$("#share").disabled=true;}
}
function optionsFor(r,wanted){
  const mode=$("#mode").value,list=$("#quality");list.replaceChildren();
  const qs=r.info.qualities.filter(q=>mode!=="full" || q.sound);
  option(list,0,qs.length?"Best available":"Original");
  for(const q of qs)option(list,q.height,q.width?q.width+" × "+q.height:q.height+"p");
  if([...list.options].some(o=>o.value===String(wanted)))list.value=String(wanted);
  $("#quality-label").hidden=mode==="audio";$("#dt-subs-line").hidden=mode==="audio"||!r.info.subtitles;updateCut();
}
function drawDetail(){
  const r=state?.rows.find(x=>x.id===detailId);if(!r){changeView("library");return;}
  $("#dt-title").textContent=r.info?.title||r.hint.title;$("#dt-meta").replaceChildren(...infoLine(r));
  const b=$("#dt-status");b.textContent=label[r.status]||r.status;b.className="state "+r.status;
  $("#dt-error").textContent=r.error||"";$("#verify").disabled=r.status==="checking";$("#options").hidden=!r.info||r.status!=="ready";
  $("#hide-one").textContent=r.hidden?"Show button on this video":"Hide button on this video";
  $("#metadata").hidden=!r.info;
  const j=state.jobs.find(x=>x.media===r.id);$("#detail-job").replaceChildren(...(j?[jobCard(j)]:[]));
  if(!r.info || r.status!=="ready")return;
  const i=r.info, capture=r.id+"/"+r.readyAt;
  if(formKey!==r.id || capture!==previousCapture&&!dirty){
    formKey=r.id;previousCapture=capture;dirty=false;
    let preferred;
    try{preferred=r.shared?R.validate(i,r.shared):R.preferred(i,state.prefs);}catch(e){$("#dt-error").textContent=e.message;}
    const mode=$("#mode");mode.replaceChildren();
    for(const [value,text] of Object.entries(R.modes))if((value==="audio"||i.video)&&(value==="mute"||i.audio))option(mode,value,value==="audio"?R.audioName(state.prefs):text);
    if(preferred)mode.value=preferred.mode;
    const c=preferred?.clip||{start:0,end:null};
    $("#cut-start").value=c.start?R.time(c.start):"";$("#cut-end").value=c.end!=null?R.time(c.end):"";$("#dt-subs").checked=!!preferred?.subs;
    optionsFor(r,preferred?.height||0);
  }
  updateCut();
  $("#share-note").textContent=r.shared?"This link brought the format and clip chosen by whoever shared it.":r.share?"Anyone with the extension gets the same format and clip.":"The player didn't provide a stable public link to share.";
  const facts=[["Creator",i.creator,true],["Duration",i.duration?R.time(i.duration*1000):""],["Highest resolution",i.width&&i.height?i.width+" × "+i.height:""],["Max FPS",i.fps?String(i.fps):""],
    ["Source formats",i.containers?.join(", "),true],["Audio",i.audio?"Available":"No audio track"],["Subtitles",i.subtitles?"Available":"Not listed"],
    ["Estimated size",i.bytes?(i.bytes/1024/1024).toFixed(1)+" MiB":""],["Published",/^\d{8}$/.test(i.date||"")?new Date(Date.UTC(i.date.slice(0,4),i.date.slice(4,6)-1,i.date.slice(6))).toLocaleDateString(HubI18n.locale(),{timeZone:"UTC",year:"numeric",month:"2-digit",day:"2-digit"}):""],["Source",kind[r.kind]||r.kind]];
  $("#facts").replaceChildren(...facts.filter(x=>x[1]).flatMap(([k,v,raw])=>[node("dt","",k),raw?verbatim("dd",v):node("dd","",v)]));
}
async function openDetail(id){
  const r=state?.rows.find(x=>x.id===id);if(!r)return;
  if(detailId!==id){formKey="";dirty=false;}
  detailId=id;changeView("detail");drawDetail();
  if(r.status==="found"){await msg("verify",{id});await load();}
}
function drawSettings(){
  if(!state)return;
  const form=$("#prefs"), p=state.prefs;
  const limit=form.elements.namedItem("limit");
  if(![...limit.options].some(o=>o.value===String(p.limit)))option(limit,p.limit,"Up to "+p.limit+"p");
  for(const k of ["mode","limit","visibility","click"])form.elements.namedItem(k).value=String(p[k]);
  for(const k of ["subs","session","notify","embed","sponsor"])form.elements.namedItem(k).checked=!!p[k];
  form.elements.namedItem("audio").value=p.audio;
  limit.disabled=p.mode==="audio";
  globalThis.ClipSaverPanel?.appearance();
  const paused=p.hiddenSites.includes(state.site);
  $("#pause-site").disabled=state.meeting||!R.publicUrl(state.page);
  $("#pause-site").textContent=state.meeting?"Calls are already excluded":(paused?"Show the buttons on ":"Hide the buttons on ")+(state.site||"this site");
  $("#paused-sites").replaceChildren(...p.hiddenSites.filter(h=>h!==state.site).map(h=>button("Resume on "+h,()=>toggleSite(h),"link")));
  if(!folderInfo)void action(readFolder);
  void drawShortcuts();void action(drawFollows);
}
async function readFolder(change){
  // #folder-path is a <code> element, which HubI18n skips: its status text is translated here.
  $("#folder-path").textContent=HubI18n.t(change?.pick?"Choose the folder in the Windows dialog…":"Checking…");
  try{folderInfo=await msg("folder",change||{});}
  catch(e){$("#folder-path").textContent=HubI18n.t(e.message);throw e;}
  $("#folder-path").textContent=folderInfo.folder;$("#folder-reset").hidden=!folderInfo.custom;
  if(change&&folderInfo.changed)note("New downloads will be saved to "+folderInfo.folder+".");
}
// Followed channels: each one is checked every 6 hours by the service worker.
async function drawFollows(){
  const list=await msg("follows");
  const when=t=>new Date(t).toLocaleString(HubI18n.locale(),{dateStyle:"short",timeStyle:"short"});
  $("#follow-empty").hidden=list.length>0;$("#follow-check").hidden=!list.length;
  $("#follow-list").replaceChildren(...list.map(f=>{
    const row=node("div","follow"), meta=node("div","follow-meta"), line=node("small",f.error?"bad":"");
    if(f.error)line.textContent="Could not check: "+f.error;
    else line.append(...dots(["Checked "+when(f.checkedAt),f.lastNewAt?f.lastNew+" new on the last check":""]));
    meta.append(verbatim("strong",f.title),line);
    row.append(meta,button("Stop following",async()=>{await msg("followRemove",{id:f.id});await drawFollows();note("Stopped following "+f.title+".");},"link"));
    return row;
  }));
}
$("#follow-check").addEventListener("click",()=>action(async()=>{
  const b=$("#follow-check");b.disabled=true;
  try{const r=await msg("followCheck");note(r.found?r.found+" new videos queued.":"No new videos.");await drawFollows();}finally{b.disabled=false;}
}));
async function drawShortcuts(){
  const cmds=await chrome.commands.getAll().catch(()=>[]);
  const names={"_execute_action":"Open Toolbelt","download-video":"Download the video on screen","video-options":"Options for the video on screen"};
  $("#shortcut-list").replaceChildren(...cmds.filter(c=>names[c.name]).flatMap(c=>{const d=node("dd");if(c.shortcut)d.append(node("kbd","",c.shortcut));else d.append(node("span","muted","No shortcut"));return [node("dt","",names[c.name]),d];}));
}
async function savePrefs(){
  const form=$("#prefs"), f=form.elements;
  const value={mode:f.mode.value,limit:Number(f.limit.value),visibility:f.visibility.value,click:f.click.value,
    subs:f.subs.checked,session:f.session.checked,notify:f.notify.checked,audio:f.audio.value,embed:f.embed.checked,sponsor:f.sponsor.checked};
  await msg("settings",{value});await load();drawSettings();note("Setting saved.");
}
async function toggleSite(h){
  const hs=new Set(state.prefs.hiddenSites);if(hs.has(h))hs.delete(h);else hs.add(h);
  await msg("settings",{value:{hiddenSites:[...hs]}});await load();drawSettings();
}
async function load(){
  if(current==null)return;
  const seq=++revision, id=current, next=await msg("snapshot");if(seq!==revision||current!==id)return;
  const pageChanged=tabPage!==next.page;
  if(pageChanged){clearPreviews();tabPage=next.page;selected.clear();detailId=null;formKey="";dirty=false;if(view==="detail")changeView("library");}
  state=next;$("#domain").textContent=next.site||"Current tab";$("#domain").translate=!next.site;
  hist=await msg("history",{limit:200}).catch(()=>hist);if(seq!==revision)return;
  const count=state.jobs.filter(j=>["queued","checking","running","cancelling"].includes(j.phase)).length;$("#active-count").textContent=count?"("+count+")":"";
  if(next.focus?.nonce && next.focus.nonce!==nonce){nonce=next.focus.nonce;if(next.focus.id&&next.rows.some(r=>r.id===next.focus.id)){await openDetail(next.focus.id);return;}if(["library","playlist","downloads","settings"].includes(next.focus.view))changeView(next.focus.view);}
  if(view==="library")drawList();else if(view==="detail")drawDetail();else if(view==="downloads")drawDownloads();else if(view==="playlist")globalThis.ClipSaverPanel?.playlist();else if(pageChanged)drawSettings();
}
function schedule(){if(!timer)timer=setTimeout(()=>{timer=null;void action(load);},100);}
async function detect(force=false){
  const tab=current, page=state?.page, k=String(tab)+"|"+page;
  if(!page || state.blocked || (!force && inspectedPage===k))return;
  inspectedPage=k;connectionNote="";
  try{
    const result=await msg("rescanPage");
    if(current!==tab || state?.page!==page)return;
    if(!result.connected && !result.pageId)connectionNote="Chrome didn't grant access to this tab's content. Check site access in the extension's permissions.";
  }catch(e){if(current===tab && state?.page===page)connectionNote=e.message;inspectedPage="";}
  if(current===tab)await load();
}
async function active(){
  const [t]=await chrome.tabs.query({active:true,windowId:win});if(!t)return;
  if(current!==t.id){clearPreviews();connectionNote="";inspectedPage="";current=t.id;revision++;selected.clear();detailId=null;formKey="";nonce="";tabPage="";if(view==="detail")changeView("library");}
  await load();await detect();
}
for(const b of $$("nav button"))b.addEventListener("click",()=>changeView(b.dataset.view));
$("#filters-button").addEventListener("click",()=>{const f=$("#filters");f.hidden=!f.hidden;$("#filters-button").setAttribute("aria-expanded",String(!f.hidden));});
$("#filters").addEventListener("input",drawList);$("#filters").addEventListener("submit",e=>e.preventDefault());$("#filters").addEventListener("reset",()=>setTimeout(()=>{$("#search").value="";drawList();},0));
$("#search").addEventListener("input",drawList);$("#only-tab").addEventListener("change",drawDownloads);
$("#select-all").addEventListener("change",e=>{for(const r of shown)if(e.target.checked)selected.add(r.id);else selected.delete(r.id);drawList();});
$("#batch-selected").onclick=()=>action(()=>batch(shown.filter(r=>selected.has(r.id)).map(r=>r.id)));
$("#batch-all").onclick=()=>action(()=>batch(shown.map(r=>r.id)));
$("#refresh").onclick=()=>action(async()=>{await detect(true);await load();note("List refreshed.");});
$("#back").onclick=()=>changeView("library");
$("#verify").onclick=()=>action(async()=>{await msg("verify",{id:detailId,force:true});await load();});
$("#hide-one").onclick=()=>action(async()=>{const r=state.rows.find(x=>x.id===detailId);await msg("hide",{id:r.id,hidden:!r.hidden});await load();});
$("#options").addEventListener("input",e=>{dirty=true;if(e.target.id==="mode")optionsFor(state.rows.find(r=>r.id===detailId),$("#quality").value);else updateCut();});
$("#options").onsubmit=e=>{e.preventDefault();void action(()=>batch([detailId],formOptions()));};
$("#clear-cut").onclick=()=>{dirty=true;$("#cut-start").value="";$("#cut-end").value="";updateCut();};
for(const b of $$(".mark"))b.onclick=()=>action(async()=>{const pos=await msg("playhead",{id:detailId});$("#"+b.dataset.to).value=R.time(pos);dirty=true;updateCut();});
$("#share").onclick=()=>action(async()=>{
  const r=state.rows.find(x=>x.id===detailId), link=R.sharedLink(r.share,formOptions());
  try{await navigator.clipboard.writeText(link);note("Link copied with the format and clip.");}catch{const t=node("input");t.readOnly=true;t.value=link;t.setAttribute("aria-label","Link to share");$("#share-note").replaceChildren(t);t.focus();t.select();note("Select and copy the link shown.");}
});
$("#prefs").onsubmit=e=>e.preventDefault();
$("#prefs").addEventListener("change",()=>action(savePrefs));
// Interface language: a Toolbelt preference ("hub/prefs", saved by the hub), kept out of ClipSaver's own settings.
const language=$("#language"), showLanguage=p=>{language.value=HubI18n.languages.includes(p?.language)?p.language:"auto";};
const readLanguage=()=>chrome.storage.local.get("hub/prefs").then(v=>showLanguage(v["hub/prefs"]));
void readLanguage().catch(()=>{});
language.onchange=()=>action(async()=>{
  const r=await chrome.runtime.sendMessage({op:"hub.prefs",value:{language:language.value}});
  if(!r?.ok){await readLanguage().catch(()=>{});throw Error(r?.error||"Update the extension and reload the tab.");}
});
$("#folder-pick").onclick=()=>action(()=>readFolder({pick:true}));
$("#folder-reset").onclick=()=>action(()=>readFolder({set:""}));
$("#shortcuts").onclick=()=>action(()=>msg("shortcuts"));
$("#clear-history").onclick=()=>action(async()=>{await msg("historyClear");await load();note("Finished downloads removed from the list. The files stay in the folder.");});
$("#paste-form").onsubmit=e=>{e.preventDefault();void action(async()=>{const input=$("#paste-url"),out=await msg("pasteLink",{url:input.value.trim()});input.value="";note("Queued: "+(out.choice||"pasted link")+".");await load();});};
$("#cover").onclick=()=>action(async()=>{const b=$("#cover");b.disabled=true;try{const out=await msg("thumb",{id:detailId});note("Thumbnail saved: "+out.name);}finally{b.disabled=false;}});
$("#pause-site").onclick=()=>action(()=>toggleSite(state.site));
$("#tools-info").addEventListener("toggle",()=>{if($("#tools-info").open)void action(async()=>{
  const t=await msg("tools");$("#tools-facts").replaceChildren(...[["Extension",chrome.runtime.getManifest().version,true],["Local bridge",t.bridge||"Outdated: run INSTALL.cmd",!!t.bridge],["yt-dlp",t.version,true],["Executable",t.yt,true],["FFmpeg",t.ffmpeg,true],...(t.js?[["Deno (YouTube)",t.js,true]]:[]),["Destination",t.folder,true]]
    .flatMap(([k,v,raw])=>[node("dt","",k),raw?verbatim("dd",v):node("dd","",v)]));
});});
$("#add-form").onsubmit=e=>{e.preventDefault();void action(async()=>{const r=await msg("addLink",{url:$("#post-url").value});$("#post-url").value="";await load();await openDetail(r.id);});};
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes["hub/prefs"])showLanguage(changes["hub/prefs"].newValue);if(area==="session"||area==="local"&&(changes.preferences||changes.history))schedule();});
chrome.tabs.onActivated.addListener(a=>{if(a.windowId===win)void action(active);});
chrome.tabs.onUpdated.addListener((id,ch)=>{if(id===current && (ch.url||ch.status==="complete")){inspectedPage="";void action(active);}});
// Warns when the bridge registered in Windows is older than the extension (e.g. INSTALL.cmd was run from an old package).
// Checks once per browser session while everything is fine; if something is wrong, warns every time the panel opens.
async function checkBridge(){
  const v=chrome.runtime.getManifest().version, {bridgeOk}=await chrome.storage.session.get("bridgeOk");
  if(bridgeOk===v)return;
  const t=await msg("tools"), a=String(t.bridge||"0").split(".").map(Number), b=v.split(".").map(Number);
  const i=[0,1,2].find(k=>(a[k]||0)!==(b[k]||0));
  if(i!==undefined&&(a[i]||0)<(b[i]||0))note(`The bridge installed on Windows is ${t.bridge?"version "+t.bridge:"an old version"}, but the extension is version ${v}. Run INSTALL.cmd from the ${v} package.`,true);
  else await chrome.storage.session.set({bridgeOk:v});
}
action(async()=>{win=(await chrome.windows.getCurrent()).id;await active();void checkBridge().catch(()=>{});});
