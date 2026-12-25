"use strict";
// Popup window: the tab's videos, pasted link, default format and downloads in progress.
HubI18n.watch(document);
const R=VideoRules, $=s=>document.querySelector(s);
const ACTIVE=["queued","checking","running","cancelling"], FINISHED=["done","failed","cancelled"];
const rank={ready:0,checking:1,found:2,failed:3};
let tab=null, snap=null, history=[], timer=null, showAll=false, videoKey="", noteTimer=null;

const ICONS={
  bell:"M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4",
  down:"M12 4v11M7 10l5 5 5-5M5 20h14", more:"M6 12h.01M12 12h.01M18 12h.01", folder:"M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z",
  play:"M8 5.5v13l10.5-6.5z", x:"M6 6l12 12M18 6 6 18", check:"M5 12.5l4.5 4.5L19 7.5", retry:"M4 12a8 8 0 1 0 2.4-5.7M4 4.5V8h3.5",
  gear:"M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4", panel:"M4 5h16v14H4zM14.5 5v14", link:"M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  list:"M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01", playlist:"M4 6h11M4 11h11M4 16h7M16 14.5v5l4-2.5z", eyeoff:"M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 8.5 4.5 9 6-.3.9-1.2 2.4-2.6 3.7M6.2 7.6C4.3 8.9 3.3 10.8 3 12c.5 1.5 4 6 9 6 1.6 0 3-.4 4.2-1.1M9.9 10a3 3 0 0 0 4.1 4.1",
  film:"M4 5h16v14H4zM8 5v14M16 5v14M4 9.5h4M16 9.5h4M4 14.5h4M16 14.5h4"
};
function icon(name,size=16,width=2){
  const ns="http://www.w3.org/2000/svg", s=document.createElementNS(ns,"svg"), p=document.createElementNS(ns,"path");
  s.setAttribute("viewBox","0 0 24 24");s.setAttribute("width",size);s.setAttribute("height",size);s.setAttribute("aria-hidden","true");
  s.setAttribute("fill",name==="play"?"currentColor":"none");s.setAttribute("stroke","currentColor");
  s.setAttribute("stroke-width",name==="more"?3.2:width);s.setAttribute("stroke-linecap","round");s.setAttribute("stroke-linejoin","round");
  p.setAttribute("d",ICONS[name]);s.append(p);return s;
}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
// Text from sites or the user (titles, file names, site names): never translated.
function verbatim(tag,text){const e=el(tag,null,text);e.translate=false;return e;}
// Text with a service name in it, translated here (the name itself stays as it is).
function verbatimFill(tag,text,service){const e=el(tag,null,HubI18n.t(text,{service}));e.translate=false;return e;}
// Separate text nodes joined by " · ", so each part is translated on its own.
const dots=list=>list.filter(Boolean).flatMap((x,i)=>i?[" · ",x]:[x]);
function btn(cls,label,fn,iconName,title){
  const b=el("button",cls);b.type="button";if(iconName)b.append(icon(iconName,15));if(label)b.append(document.createTextNode(label));
  if(title){b.title=title;b.setAttribute("aria-label",title);}
  b.addEventListener("click",()=>{Promise.resolve().then(()=>fn(b)).catch(failure);});return b;
}
function note(text,kind=""){
  clearTimeout(noteTimer);const n=$("#note");n.textContent=text||"";n.className=kind;
  // No read-back of the text (it may be shown translated): the next note() clears this timer.
  if(text&&kind!=="bad")noteTimer=setTimeout(()=>{n.textContent="";},6000);
}
function failure(e){note(e?.message||String(e),"bad");}
async function msg(op,extra={}){
  const r=await chrome.runtime.sendMessage({op,tab:tab?.id,...extra});
  if(!r?.ok)throw Error(r?.error||"The extension didn't respond. Reload the tab and try again.");
  return r.data;
}
const openPanel=(view,id)=>msg("openManager",{window:tab.windowId,view,id}).then(()=>window.close());

// ---------- Page videos ----------
function titleOf(r){return r.info?.title||r.hint?.title||"Video";}
function duration(r){const d=r.info?.duration||r.hint?.duration;return d?R.time(Math.round(d)*1000):"";}
function poster(r){return R.publicUrl(r.info?.poster||r.hint?.poster)||"";}
function siteName(h){return ({"youtube.com":"YouTube","m.youtube.com":"YouTube","instagram.com":"Instagram","facebook.com":"Facebook","tiktok.com":"TikTok","linkedin.com":"LinkedIn","x.com":"X","twitter.com":"X","vimeo.com":"Vimeo","reddit.com":"Reddit"})[h]||h||"";}
function jobFor(id){return snap?.jobs.find(j=>j.media===id&&ACTIVE.includes(j.phase))||snap?.jobs.find(j=>j.media===id);}
function videoLine(r,job){
  const line=el("small");
  if(job&&ACTIVE.includes(job.phase)){const b=el("b",null,job.phase==="running"&&Number.isFinite(job.percent)?"Downloading "+Math.round(job.percent)+"%":job.stage||"Queued");line.append(b);return line;}
  if(job?.phase==="done"||r.saved){line.append(el("b",null,"Downloaded"),document.createTextNode(" · "));}
  if(r.status==="failed"){line.append(el("span","warn",r.error||"Unavailable"));return line;}
  const site=siteName(r.site);
  line.append(...dots([site&&verbatim("span",site),r.best,r.status==="checking"?"checking…":""]));return line;
}
async function quick(r,b){
  b.disabled=true;
  try{
    const out=await msg("start",{ids:[r.id]});
    if(!out.added.length)throw Error(out.skipped[0]?.error||"Couldn't add it to the queue.");
    note("Queued: "+(out.choice||"default format")+".","good");await refresh();
  }finally{b.disabled=false;}
}
async function options(r){
  try{await msg("toolbarInline",{id:r.id});window.close();}
  catch(e){
    note(e.message+" ","bad");
    const open=btn("link","Open in side panel",()=>openPanel("library",r.id));$("#note").append(open);
  }
}
function videoItem(r){
  const job=jobFor(r.id), li=el("li","vid"), th=el("div","thumb");
  th.append(icon("film",20,1.6));
  const src=poster(r);
  if(src){const img=el("img");img.alt="";img.loading="lazy";img.decoding="async";img.referrerPolicy="no-referrer";img.src=src;img.onerror=()=>img.remove();th.append(img);}
  const d=duration(r);if(d)th.append(el("span","dur",d));
  // The tooltip sits on the title element, so translate="no" covers it too ("Video" alone is our placeholder).
  const meta=el("div","meta"), name=el("strong",null,titleOf(r));name.title=titleOf(r);if(r.info?.title||r.hint?.title)name.translate=false;
  meta.append(name,videoLine(r,job));
  const acts=el("div","acts"), busy=job&&ACTIVE.includes(job.phase);
  let go;
  if(busy){
    go=btn("go busy",job.phase==="running"&&Number.isFinite(job.percent)?Math.round(job.percent)+"%":"…",()=>msg("cancel",{job:job.id}).then(refresh),"x","Cancel download of "+titleOf(r));
  }else if(job?.phase==="done"&&job.file?.canReveal){
    go=btn("go done","Open",()=>msg("openFile",{job:job.id}).then(()=>window.close()),"play","Open the downloaded file");
  }else{
    go=btn("go","Download",b=>quick(r,b),"down","Download "+titleOf(r)+" in the default format");
  }
  acts.append(go,btn("more",null,()=>options(r),"more","More options: format, quality and trim"));
  li.append(th,meta,acts);return li;
}
function drawVideos(){
  const sorted=[...(snap?.rows||[])].filter(r=>!r.hidden).sort((a,b)=>(b.visible-a.visible)||(rank[a.status]??4)-(rank[b.status]??4)||a.order-b.order);
  // The same post can arrive through two addresses (post link and URN): show it only once.
  // Generic titles (placeholders such as "Video" or "Instagram video", including the accented spelling some sites use) are keyed by id instead.
  const seen=new Map();
  for(const r of sorted){
    const t=titleOf(r).trim().toLocaleLowerCase("en-US"), generic=t.length<6||/^v[i\u00ed]deo\b|\bvideo$|^(instagram|tiktok|youtube|linkedin|facebook)$/i.test(t);
    const k=generic?r.id:t;if(!seen.has(k))seen.set(k,r);
  }
  const rows=[...seen.values()];
  const jobsKey=(snap?.jobs||[]).map(j=>j.media+j.phase+(j.phase==="running"?Math.round(j.percent||0):"")).join();
  const key=JSON.stringify([rows.map(r=>[r.id,r.status,r.best,r.saved,titleOf(r),poster(r)]),jobsKey,showAll,snap?.blocked,snap?.meeting,snap?.drm]);
  if(key===videoKey)return;videoKey=key;
  const list=$("#videos"), empty=$("#empty"), shown=showAll?rows:rows.slice(0,4);
  list.replaceChildren(...shown.map(videoItem));
  const more=$("#more-videos");more.hidden=rows.length<=4;more.textContent=showAll?"Show less":"Show "+(rows.length-4)+" more";
  const ready=rows.filter(r=>r.status==="ready"&&!r.saved&&!jobFor(r.id));
  const all=$("#all-page");all.hidden=ready.length<2;all.textContent="Download all ("+ready.length+")";
  empty.replaceChildren();empty.hidden=rows.length>0;
  if(rows.length)return;
  if(!snap||!snap.page){empty.append(el("strong",null,"Open a page with a video"),el("span",null,"YouTube, Instagram, TikTok, Facebook, LinkedIn, X and thousands of other sites. Or paste a link below."));}
  else if(snap.drm){empty.append(verbatimFill("strong","{service} protects its videos",snap.drm),verbatimFill("span","{service} locks its videos with DRM, so no program can save them. Use the download button in the {service} app to watch offline.",snap.drm));}
  else if(snap.meeting){empty.append(el("strong",null,"Video calls are left out"),el("span",null,"ClipSaver stays out of online meetings."));}
  else if(snap.blocked&&snap.prefs.hiddenSites.includes(snap.site)){
    empty.append(el("strong",null,"Paused on "+snap.site),el("span",null,"Buttons don't appear on this site."),btn("chip","Resume on this site",toggleSite));
  }else if(snap.blocked){empty.append(el("strong",null,"No access to this page"),el("span",null,"Chrome doesn't allow extensions on this page."));}
  else empty.append(el("strong",null,"No videos found yet"),el("span",null,"Play the video or scroll down to it. The green button appears right on the player."));
}

// ---------- Playlist: one click downloads the whole list ----------
const MODE_NAME={full:"Video",audio:"MP3",mute:"No audio"};
function drawPlaylist(){
  const box=$("#playlist"), url=snap?.playlistUrl;
  box.hidden=!url||snap.blocked;if(box.hidden)return;
  const head=snap.playlist&&snap.playlist.url===url?snap.playlist:null, a=head?.auto, reading=head?.phase==="reading";
  $("#pl-title").textContent=head?.title||"YouTube playlist";$("#pl-title").translate=!head?.title;
  const line=$("#pl-line");line.className="";
  const mode=snap.prefs.mode==="audio"?R.audioName(snap.prefs):MODE_NAME[snap.prefs.mode]||"Video";
  const format="Format: "+mode+(snap.prefs.mode==="audio"?"":snap.prefs.limit?", up to "+snap.prefs.limit+"p":", best quality");
  if(a){
    line.replaceChildren(...dots([reading?"Reading the list…":"",head.available+" videos",a.queued+" queued",a.saved?a.saved+" already downloaded":"",a.unavailable+head.skipped?(a.unavailable+head.skipped)+" unavailable":"",head.phase==="failed"?head.error:""]));
    if(head.phase==="failed")line.className="bad";
  }else if(head?.phase==="complete")line.replaceChildren(...dots([head.available+" videos",format]));
  else line.replaceChildren(...dots(["Every video, in order, into its own folder",format]));
  const go=$("#pl-go");go.disabled=reading&&!!a;
  go.lastChild.textContent=reading&&a?"Queuing videos…":a?"Download again (skips saved)":"Download whole playlist";
  $("#pl-cancel").hidden=!a||!(reading||snap.jobs.some(j=>ACTIVE.includes(j.phase)&&j.batch===a.batch));
}
$("#pl-go").onclick=()=>Promise.resolve().then(async()=>{
  $("#pl-go").disabled=true;
  const head=await msg("playlistAuto",{url:snap.playlistUrl});
  note("Downloading the playlist. Videos are queued as the list is read; you can close this window.","good");
  snap.playlist=head;drawPlaylist();await refresh();
}).catch(e=>{failure(e);$("#pl-go").disabled=false;});
$("#pl-cancel").onclick=()=>msg("playlistCancel",{url:snap.playlistUrl}).then(out=>{note(out.cancelled+" downloads cancelled.","good");return refresh();}).catch(failure);
$("#pl-choose").onclick=()=>openPanel("playlist").catch(failure);

// ---------- Channel: follow it, and its new videos download on their own ----------
const handleOf=url=>{try{const p=decodeURIComponent(new URL(url).pathname.split("/")[1]||"");return p.startsWith("@")?p:"";}catch{return "";}};
function drawChannel(){
  const box=$("#channel"), url=snap?.channel, f=snap?.following;
  box.hidden=!url||snap.blocked;if(box.hidden)return;
  const name=f?.title||handleOf(url);
  $("#ch-title").textContent=name||"YouTube channel";$("#ch-title").translate=!name; // channel/UC… addresses have no readable name yet
  const line=$("#ch-line");line.className="";
  if(!f)line.textContent="New videos download on their own, into a folder named after the channel.";
  else if(f.error){line.className="bad";line.textContent="Could not check: "+f.error;}
  else line.replaceChildren(...dots(["Following",f.lastNewAt?f.lastNew+" new on the last check":"Checked every 6 hours"]));
  $("#ch-follow").hidden=!!f;$("#ch-unfollow").hidden=!f;
}
$("#ch-follow").onclick=()=>Promise.resolve().then(async()=>{
  $("#ch-follow").disabled=true;
  snap.following=await msg("followAdd",{url:snap.channel});
  note("Following "+snap.following.title+". New videos will download on their own.","good");drawChannel();
}).catch(failure).finally(()=>{$("#ch-follow").disabled=false;});
$("#ch-unfollow").onclick=()=>msg("followRemove",{id:snap.following.id}).then(()=>{snap.following=null;note("Stopped following this channel.","good");drawChannel();}).catch(failure);
$("#ch-manage").onclick=()=>openPanel("settings").catch(failure);

// ---------- Downloads ----------
function speedLine(j){
  if(j.phase==="queued")return "Queued";
  if(j.phase==="cancelling")return "Cancelling…";
  return dots([j.stage,j.speed,j.eta?j.eta+" left":""]);
}
function jobItem(j){
  const li=el("li","job "+j.phase), row=el("div","row"), name=el("strong",null,j.title||"Video");
  if(j.title){name.title=j.title;name.translate=false;}
  row.append(name);
  if(ACTIVE.includes(j.phase)){
    const known=j.phase==="running"&&Number.isFinite(j.percent);
    if(known)row.append(el("span","pct",Math.round(j.percent)+"%"));
    if(j.phase!=="cancelling")row.append(btn("mini stop",null,()=>msg("cancel",{job:j.id}).then(refresh),"x","Cancel "+(j.title||"download")));
    const bar=el("div","bar"+(known?"":" wait")), fill=el("i");fill.style.width=(known?j.percent:30)+"%";bar.append(fill);
    const line=el("small");line.append(...[speedLine(j)].flat());li.append(row,bar,line);
  }else if(j.phase==="done"){
    if(j.file?.canReveal)row.append(btn("mini",null,()=>msg("openFile",{job:j.id}).then(()=>window.close()),"play","Open "+(j.file.name||"file")),
      btn("mini",null,()=>msg("reveal",{job:j.id}).then(()=>window.close()),"folder","Show in folder"));
    const s=el("small");s.append(el("span","ok","✓ "),j.file?.name?verbatim("span",j.file.name):"Done");li.append(row,s);
  }else{
    const r=snap?.rows.find(x=>x.id===j.media);
    if(r&&j.phase==="failed")row.append(btn("mini",null,b=>quick(r,b),"retry","Try again"));
    li.append(row,el("small",null,j.phase==="cancelled"?"Cancelled":j.stage||"Failed"));
  }
  return li;
}
function drawJobs(){
  const session=snap?.jobs||[], ids=new Set(session.map(j=>j.id));
  const active=session.filter(j=>ACTIVE.includes(j.phase)).sort((a,b)=>(a.phase==="queued")-(b.phase==="queued")||a.created-b.created);
  const done=[...session.filter(j=>FINISHED.includes(j.phase)),...history.filter(h=>!ids.has(h.id))]
    .sort((a,b)=>(b.finished||b.created)-(a.finished||a.created));
  const list=[...active.slice(0,4),...done.slice(0,Math.max(1,4-active.length))];
  $("#downloads").hidden=!list.length;
  $("#jobs").replaceChildren(...list.map(jobItem));
  if(active.length>4){const li=el("li","job");li.append(el("small",null,(active.length-4)+" more in the queue."));$("#jobs").append(li);}
}

// ---------- Quick preferences ----------
function drawDefaults(){
  const p=snap?.prefs;if(!p)return;
  for(const b of document.querySelectorAll(".seg button"))b.setAttribute("aria-checked",String(b.dataset.mode===p.mode));
  document.querySelector('.seg button[data-mode="audio"]').textContent=R.audioName(p);
  const lim=$("#limit");if(![...lim.options].some(o=>o.value===String(p.limit)))lim.add(new Option("Up to "+p.limit+"p",String(p.limit)));
  lim.value=String(p.limit);lim.disabled=p.mode==="audio";
  const site=snap.site, paused=p.hiddenSites.includes(site), pause=$("#pause-site");
  pause.hidden=!site||snap.meeting;pause.classList.toggle("on",paused);
  pause.lastChild.textContent=paused?"Resume site":"Pause site";pause.title=(paused?"Show the buttons again on ":"Hide the buttons on ")+site;
}
async function toggleSite(){
  const hs=new Set(snap.prefs.hiddenSites);
  if(hs.has(snap.site))hs.delete(snap.site);else hs.add(snap.site);
  await msg("settings",{value:{hiddenSites:[...hs]}});
  note(hs.has(snap.site)?"Buttons hidden on "+snap.site+".":"Buttons are back on "+snap.site+". Reload the page if needed.","good");
  await refresh();
}

async function refresh(){
  if(!tab)return;
  try{snap=await msg("snapshot");}
  catch{snap={rows:[],jobs:await msg("jobs").catch(()=>[]),prefs:snap?.prefs||R.prefs(),page:"",site:"",blocked:true};}
  history=await msg("history",{limit:8}).catch(()=>history);
  $("#site").textContent=snap.site||"This tab";$("#site").translate=!snap.site;
  drawPlaylist();drawChannel();drawVideos();drawJobs();drawDefaults();
}
function schedule(){if(!timer)timer=setTimeout(()=>{timer=null;refresh().catch(failure);},150);}

for(const b of document.querySelectorAll("[data-icon]"))b.prepend(icon(b.dataset.icon,b.classList.contains("icon")?18:15));
$("#open-panel").onclick=()=>openPanel("library").catch(failure);
$("#open-settings").onclick=()=>openPanel("settings").catch(failure);
$("#all-downloads").onclick=()=>openPanel("downloads").catch(failure);
for(const b of document.querySelectorAll("[data-open]"))b.addEventListener("click",()=>openPanel(b.dataset.open).catch(failure));
$("#pause-site").onclick=()=>toggleSite().catch(failure);
$("#more-videos").onclick=()=>{showAll=!showAll;drawVideos();};
$("#all-page").onclick=()=>Promise.resolve().then(async()=>{
  const ids=[...new Set(snap.rows.filter(r=>r.status==="ready"&&!r.hidden&&!r.saved&&!jobFor(r.id)).map(r=>r.id))];
  const out=await msg("start",{ids});note(out.added.length+" queued"+(out.skipped.length?" · "+out.skipped.length+" unavailable":"")+".",out.skipped.length?"bad":"good");await refresh();
}).catch(failure);
for(const b of document.querySelectorAll(".seg button"))b.addEventListener("click",()=>msg("settings",{value:{mode:b.dataset.mode}}).then(refresh).catch(failure));
$("#limit").onchange=e=>msg("settings",{value:{limit:Number(e.target.value)}}).then(refresh).catch(failure);
$("#paste").onsubmit=e=>{
  e.preventDefault();const input=$("#link"), go=$("#paste-go"), url=input.value.trim();
  if(!url){input.focus();return;}
  go.disabled=true;
  msg("pasteLink",{url}).then(out=>{input.value="";note(out.playlist?"Downloading the playlist. Videos are queued as the list is read; you can close this window.":"Queued: "+(out.choice||"pasted link")+". Follow it below.","good");return refresh();})
    .catch(failure).finally(()=>{go.disabled=false;});
};
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==="session"&&Object.keys(changes).some(k=>k.startsWith("download/")||k.startsWith("media/")||k.startsWith("playlist/"))||area==="local"&&(changes.history||changes.preferences))schedule();
});

async function tip(){
  const cmds=await chrome.commands.getAll().catch(()=>[]), quickKey=cmds.find(c=>c.name==="download-video")?.shortcut;
  const t=$("#tip");t.replaceChildren();
  if(quickKey){const k=el("kbd",null,quickKey);t.append("Tip: ",k," downloads the video on screen. ");}
  else t.append("Tip: set a keyboard shortcut to download the video on screen. ");
  t.append(btn("link",quickKey?"Change shortcuts":"Set shortcut",()=>msg("shortcuts").then(()=>window.close())));
  // Diagnostics: saves this tab's structure to a local file (in ClipSaver's diagnostics folder) so the site can be fixed.
  const d=btn("link","Something not working on this page? Create a diagnostic report",()=>{
    d.disabled=true;note("Creating diagnostic report…");
    msg("diagnose",{tab:tab.id}).then(out=>note("Diagnostic report saved to "+out.file+". Mention in the chat that you created it.","good")).catch(failure).finally(()=>{d.disabled=false;});
  });
  t.append(el("br"),d);t.hidden=false;
}
(async()=>{
  [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!tab){note("No tab available.","bad");return;}
  await refresh();void tip();
})().catch(failure);
