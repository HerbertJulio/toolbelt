// ClipSaver inside Toolbelt: runs in the core service worker (core/background.js), which provides the Hub object.
// Everything stays inside this function so it does not collide with names from other apps in the same worker.
(() => {
"use strict";
importScripts("/apps/clipsaver/sources.js","/apps/clipsaver/rules.js","/apps/clipsaver/indicator.js");
const APP="clipsaver";
const R=VideoRules, F=VideoSources, session=chrome.storage.session, local=chrome.storage.local;
const rows=new Map(), index=new Map(), jobs=new Map(), manifests=new Map(), frames=new Map(), focus=new Map();
const nativeName="app.toolbelt.bridge", ttl=20*60000, API=4;
let preferences=R.prefs(), sequence=0, activeTab=null, history=[], savedKeys=new Set();
const rowKey=(tab,page,url,entry=0)=>JSON.stringify([tab,page,F.identity(url),entry]);
const routes=new Map(), scans=new Map(),playlists=new Map(),readers=new Map(), helperTabs=new Map();
const frameKey=(id,doc)=>String(id)+"/"+String(doc);
const isUI=s=>s.url?.split(/[?#]/)[0]===chrome.runtime.getURL("apps/clipsaver/sidepanel.html");
const isPopup=s=>s.url?.split(/[?#]/)[0]===chrome.runtime.getURL("apps/clipsaver/popup.html");
const owners=new Map(), writes=new Map(), signatures=new Map();
const busy=["queued","checking","running","cancelling"], finished=["done","failed","cancelled"];
const indicator=ClipSaverIndicator.create(chrome.action,()=>[...jobs.values()],()=>readyCount());
const tell=(tab,msg,target)=>tab>=0?chrome.tabs.sendMessage(tab,msg,target).catch(()=>{}):Promise.resolve();
// An app disabled in Toolbelt counts as paused on every site.
const paused=(url)=>!Hub.isEnabled(APP) || !R.publicUrl(url) || !!R.drm(url) || preferences.hiddenSites.includes(R.hostOf(url));
const rowStore=r=>session.set({["media/"+r.id]:r});
const jobStore=j=>session.set({["download/"+j.id]:j});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const identityOf=r=>F.identity(r.share||r.url||r.sources?.[0]?.url||"");
// Interface language (core/i18n.js). Text sent to the pages stays in English (the pages translate it on screen);
// text that Chrome shows by itself (context menu, notifications, toolbar tooltip) and default titles are translated here.
const I18N=globalThis.HubI18n;
const tr=(text,values)=>I18N?I18N.t(text,values):String(text).replace(/\{(\w+)\}/g,(all,name)=>values&&name in values?values[name]:all);
function best(info){
  if(!info)return "";
  const q=info.qualities?.find(x=>x.sound)||info.qualities?.[0]||(info.height?{height:info.height,width:info.width}:null);
  return q?R.qualityName(q):"";
}
function card(r){
  return {id:r.id,site:r.site,status:r.status,error:r.error,kind:r.kind,hint:r.hint,info:r.info,share:r.share,shared:r.shared,
    hidden:r.hidden,order:r.order,readyAt:r.readyAt || 0,entry:r.entry||0,saved:savedKeys.has(identityOf(r)),best:best(r.info),visible:!!r.visible};
}
function badge(r){
  let choose=false;
  if(r.info)try{if(r.shared)R.validate(r.info,r.shared);else R.preferred(r.info,preferences);}catch{choose=true;}
  return {id:r.id,status:r.status,hidden:r.hidden,error:r.error,readyAt:r.readyAt||0,changed:r.changed||0,choose:choose||!!r.ambiguous,
    best:best(r.info),saved:savedKeys.has(identityOf(r))};
}
function updateRow(r){
  if(rows.get(r.id)!==r) return Promise.resolve();
  r.changed=Math.max(Date.now(),(r.changed||0)+1);
  void tell(r.tab,{op:"mediaUpdate",row:badge(r)});indicator.refresh();
  return rowStore(r);
}
function jobView(j){return {id:j.id,media:j.media,tab:j.tab,title:j.title,phase:j.phase,stage:j.stage,percent:j.percent,speed:j.speed||"",eta:j.eta||"",
  created:j.created,finished:j.finished||0,options:j.options,batch:j.batch||"",site:j.site||"",url:j.url||"",poster:j.poster||"",
  file:j.file && {name:j.file.name,folder:j.file.folder,canReveal:!!j.file.receipt,notice:j.file.notice}};}
function updateJob(j){
  void tell(j.tab,{op:"jobUpdate",job:jobView(j)});indicator.refresh();
  const copy=structuredClone(j), previous=writes.get(j.id)||Promise.resolve();
  const write=previous.catch(()=>{}).then(()=>jobStore(copy));
  writes.set(j.id,write);
  write.finally(()=>{if(writes.get(j.id)===write)writes.delete(j.id);}).catch(()=>{});
  return write;
}

// ---------- Persistent history ----------
let historyWrite=Promise.resolve();
function rebuildSaved(){savedKeys=new Set(history.filter(h=>h.phase==="done"&&h.url).map(h=>F.identity(h.url)));}
function remember(j){
  const entry={...jobView(j),receipt:j.file?.receipt||""};
  history=[entry,...history.filter(h=>h.id!==j.id)].slice(0,1000);
  if(j.phase==="done"&&j.url)savedKeys.add(F.identity(j.url));
  historyWrite=historyWrite.catch(()=>{}).then(()=>local.set({history}));
  return historyWrite;
}
function historyView(h){const {receipt,...rest}=h;return {...rest,file:h.file&&{...h.file,canReveal:!!receipt}};}
function findReceipt(id){const j=jobs.get(id);if(j)return j.file?.receipt||"";return history.find(h=>h.id===id)?.receipt||"";}

const cancelled=()=>Object.assign(Error("Download cancelled."),{code:"cancelled"});
function checkSignal(signal){if(signal?.aborted)throw cancelled();}
function waitShared(promise,signal){
  if(!signal)return promise;
  checkSignal(signal);
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(cancelled());
    signal.addEventListener("abort",stop,{once:true});
    promise.then(resolve,reject).finally(()=>signal.removeEventListener("abort",stop));
  });
}
function native(request,progress=()=>{},signal=null){
  return new Promise((resolve,reject)=>{
    checkSignal(signal);
    let port;
    try{port=chrome.runtime.connectNative(nativeName);}catch(e){reject(Object.assign(Error("Bridge not found. Run INSTALL.cmd from the Toolbelt package."),{code:"setup"}));return;}
    let done=false;
    const stop=()=>{try{port.postMessage({op:"cancel"});}catch{}};
    const clean=()=>signal?.removeEventListener("abort",stop);
    port.onMessage.addListener(m=>{
      if(m.event==="progress"){progress(m);return;}
      if(done || m.event!=="done")return;
      done=true;clean();
      if(m.ok)resolve(m.data);else reject(Object.assign(Error(m.error || "The local bridge reported an error."),{code:m.code}));
      port.disconnect();
    });
    port.onDisconnect.addListener(()=>{
      const d=chrome.runtime.lastError?.message || "";
      clean();if(!done)reject(Object.assign(Error(/not found|forbidden|start/i.test(d)?"Bridge not found. Run INSTALL.cmd from the latest Toolbelt package.":"The bridge disconnected. Check the local installation."),{code:"setup"}));
    });
    if(signal)signal.addEventListener("abort",stop,{once:true});
    port.postMessage(signal?{...request,controlled:true}:request);
  });
}
// The browser session goes only to the local bridge and only for the requested video's domain.
async function cookieText(url){
  try{
    if(!preferences.session || !chrome.cookies || !R.sessionSite(url))return "";
    let host=new URL(url).hostname.replace(/^www\./,"");
    if(host==="fb.watch")host="facebook.com";
    const base=host.split(".").slice(-2).join(".");
    const list=(await chrome.cookies.getAll({domain:base})).filter(c=>!/[\t\r\n]/.test(c.value+c.name));
    if(!list.length)return "";
    return "# Netscape HTTP Cookie File\n"+list.map(c=>[c.domain,c.domain.startsWith(".")?"TRUE":"FALSE",c.path,c.secure?"TRUE":"FALSE",
      c.session?0:Math.round(c.expirationDate||0),c.name,c.value].join("\t")).join("\n")+"\n";
  }catch{return "";}
}
async function withSession(request){const cookies=await cookieText(request.url);return cookies?{...request,cookies}:request;}
function pool(capacity){
  let active=0;const queue=[];
  function pump(){
    while(active<capacity && queue.length){
      const task=queue.shift();active++;
      Promise.resolve().then(task.fn).then(task.resolve,task.reject).finally(()=>{active--;pump();});
    }
  }
  return (fn,priority)=>new Promise((resolve,reject)=>{
    queue.push({fn,priority,resolve,reject});queue.sort((a,b)=>b.priority-a.priority);pump();
  });
}
const probePool=pool(2), probes=new Map(), cache=new Map();
function nativeInfo(source,referer,signal=null){
  const k=JSON.stringify([source,new URL(referer).origin]), hit=cache.get(k), now=Date.now();
  if(hit && hit.until>now) return waitShared(hit.promise,signal);
  for(const [key,v] of cache)if(v.until<=now)cache.delete(key);
  const cleanPoster=item=>({...item,poster:R.publicUrl(item.poster)||""});
  const promise=withSession({op:"inspect",url:source,referer}).then(req=>native(req,undefined,signal)).then(data=>{
    const info=cleanPoster(data);if(Array.isArray(data.entries))info.entries=data.entries.map(cleanPoster);return info;
  });
  const value={until:now+ttl,promise};
  if(!signal)cache.set(k,value);
  value.promise.catch(()=>{if(cache.get(k)===value)cache.delete(k);});
  return value.promise;
}

// ---------- Helper tab: opens the post as the user would and reads the player's source ----------
function collectSources(){
  const out=new Set();
  const add=u=>{try{const x=new URL(u,location.href);if(/^https?:$/.test(x.protocol))out.add(x.href);}catch{}};
  for(const v of document.querySelectorAll("video")){
    add(v.currentSrc||"");add(v.getAttribute("src")||"");
    for(const s of v.querySelectorAll("source[src]"))add(s.getAttribute("src"));
    for(const el of [v,v.closest("[data-sources]")].filter(Boolean)){
      try{for(const x of JSON.parse(el.getAttribute("data-sources")||"[]"))add(x.src||x.url||"");}catch{}
    }
  }
  return [...out];
}
async function harvest(url,opener){
  let tab;
  try{
    const parent=opener>=0?await chrome.tabs.get(opener).catch(()=>null):null;
    tab=await chrome.tabs.create({url,active:false,...(parent?{index:parent.index+1,windowId:parent.windowId,openerTabId:parent.id}:{})});
    const found=new Set();helperTabs.set(tab.id,found);
    chrome.tabs.update(tab.id,{muted:true}).catch(()=>{});
    const deadline=Date.now()+22000;
    let good=[];
    while(Date.now()<deadline){
      await sleep(1300);
      const res=await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},func:collectSources}).catch(()=>[]);
      for(const frame of res||[])for(const u of frame.result||[])found.add(u);
      good=[...found].filter(u=>R.publicUrl(u)&&!F.fragment(u));
      if(good.length){await sleep(700);break;}
    }
    const height=u=>Number(u.match(/(\d{3,4})p/)?.[1]||0);
    return [...new Set([...found].filter(u=>R.publicUrl(u)&&!F.fragment(u)))].sort((a,b)=>height(b)-height(a)).slice(0,4);
  }finally{if(tab){helperTabs.delete(tab.id);chrome.tabs.remove(tab.id).catch(()=>{});}}
}

function verify(r,{force=false,manual=false,signal=null}={}){
  if(r.status==="ready" && Date.now()-r.readyAt<ttl && !force)return Promise.resolve(r);
  if(probes.has(r.id))return waitShared(probes.get(r.id),signal);
  if(!force && !manual && ["failed","excluded"].includes(r.status) && Date.now()-(r.tried||0)<5*60000)return Promise.resolve(r);
  const task=async()=>{
    checkSignal(signal);
    if(!manual && (rows.get(r.id)!==r || !r.visible || paused(r.page)))return r;
    const generation=r.generation||0;
    r.status="checking";r.error="";await updateRow(r);
    let failure=Error("No video source confirmed.");
    const attempted=new Set();
    async function attempt(){
      // The DOM may reveal a new source while the permalink lookup is in progress.
      for(let src; (src=r.sources.find(candidate=>!attempted.has(candidate.url)));){
        attempted.add(src.url);
        try{
          if(force)cache.delete(JSON.stringify([src.url,new URL(r.referer).origin]));
          let data=await nativeInfo(src.url,r.referer,signal);checkSignal(signal);
          if(generation!==(r.generation||0))return "stale";
          if(data.api!==API)throw Object.assign(Error("Update the local bridge: run INSTALL.cmd from this package."),{code:"setup"});
          if(!data.video)throw Object.assign(Error("The source contains no video."),{code:"excluded"});
          if(data.entries?.length)data=await expandPost(r,src,data.entries);
          r.info={...data,width:data.width||r.hint.width,height:data.height||r.hint.height,duration:data.duration||r.hint.duration};
          r.url=src.url;r.kind=src.kind;r.readyAt=Date.now();r.status="ready";r.error="";r.retryCount=0;
          await updateRow(r);return "ok";
        }catch(e){
          if(signal?.aborted){r.status="found";r.error="";await updateRow(r);throw cancelled();}
          failure=e;
          if(e.code==="excluded" || e.code==="setup" || /DRM|protected|live or scheduled|(?:FFmpeg|yt-dlp) not found/i.test(e.message))return "stop";
        }
      }
      return "fail";
    }
    let outcome=await attempt();
    if(outcome==="ok"||outcome==="stale")return r;
    // LinkedIn post closed to visitors: open the post in a background tab, as in manual use.
    const post=r.sources.find(s=>s.kind==="post"&&/(?:^|\.)linkedin\.com$/.test(R.hostOf(s.url)));
    if(outcome==="fail" && post && !r.harvested){
      r.harvested=true;
      try{
        const urls=await harvest(post.url,r.tab);checkSignal(signal);
        if(urls.length){r.sources=[...r.sources,...urls.map(url=>({url,kind:"player"}))].filter((x,i,a)=>a.findIndex(v=>v.url===x.url)===i).slice(0,10);outcome=await attempt();}
        if(outcome==="ok"||outcome==="stale")return r;
      }catch(e){if(e.code==="cancelled")throw e;}
    }
    if(generation!==(r.generation||0))return r;
    r.status=failure.code==="excluded"?"excluded":"failed";r.error=failure.message;r.tried=Date.now();r.info=null;
    await updateRow(r);
    if(r.status==="failed" && !r.retryCount && /took too long|temporar|timed? ?out|connection reset|(?:not|n't) deliver|(?:not|n't) (?:yet )?recogni[sz]e/i.test(r.error)){
      r.retryCount=1;
      setTimeout(()=>{if(rows.get(r.id)===r && r.visible && r.status==="failed" && !paused(r.page))void verify(r,{force:true}).catch(()=>{});},6500);
    }
    return r;
  };
  if(signal)return task(); // The download has its own cancellable lookup.
  const pending=probePool(task,manual?2:1);
  probes.set(r.id,pending);
  pending.then(()=>probes.delete(r.id),()=>probes.delete(r.id));return pending;
}
function scheduleCheck(r){void verify(r).catch(()=>{});}
async function expandPost(r,src,entries){
  const duration=r.hint?.duration||0;
  const match=duration?entries.filter(x=>x.duration && Math.abs(x.duration-duration)<0.4):[];
  const choice=entries.find(x=>x.entry===(r.entry||r.hint?.itemIndex)) || (match.length===1?match[0]:entries[0]);
  const known=r.child || !!r.hint?.itemIndex || match.length===1;
  r.entry=choice.entry;r.entryUrl=src.url;
  r.gallery=entries.map(x=>({entry:x.entry,duration:x.duration||0}));
  const permalink=n=>{const u=new URL(src.url);u.searchParams.set("img_index",String(n));return R.cleanShare(u.href);};
  r.share=permalink(choice.entry);
  if(!r.child)r.ambiguous=entries.length>1 && !known;
  if(r.child || !rows.has(r.id))return choice;
  for(const item of entries){
    if(item.entry===choice.entry)continue;
    const key=rowKey(r.tab,r.page,src.url,item.entry);
    const old=rows.get(index.get(key));
    const child={...r,id:old?.id||crypto.randomUUID(),key,child:true,entry:item.entry,entryUrl:src.url,
      ambiguous:false,order:old?.order||++sequence,docs:[],watchers:{},hidden:old?.hidden||false,visible:false,
      hint:{title:item.title},shared:null,share:permalink(item.entry),sources:[src],url:src.url,kind:src.kind,status:"ready",info:item,readyAt:Date.now()};
    rows.set(child.id,child);index.set(key,child.id);await rowStore(child);
  }
  return choice;
}
function cleanInput(d){
  const types=["post","player","page","hls","dash","stream"];
  const sources=(Array.isArray(d?.items)?d.items:[]).filter(x=>types.includes(x.kind)&&R.publicUrl(x.url)&&!F.fragment(x.url)&&(x.kind!=="post"&&x.kind!=="page"||F.socialPage(x.url))).slice(0,5)
    .map(x=>({kind:x.kind,url:R.pageKey(x.url)}));
  if(!sources.length)return null;
  const num=n=>Number.isFinite(n)&&n>0?n:0;
  const raw=d.hint?.poster||"";
  const poster=R.publicUrl(raw)||(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]{24,23000}$/.test(raw)?raw:"");
  return {sources,hint:{title:String(d.hint?.title||tr("Page video")).slice(0,180),width:num(d.hint?.width),
      height:num(d.hint?.height),duration:num(d.hint?.duration),poster,itemIndex:num(d.hint?.itemIndex)},share:R.cleanShare(d.share||"")};
}
async function register(m,s,tab){
  const d=cleanInput(m.data);if(!d)return {ignored:true};
  const page=R.routeKey(tab.url), referer=R.pageKey(R.publicUrl(s.url)||R.publicUrl(m.data.referer)||page);
  if(m.route && R.routeKey(m.route)!==page)return {ignored:true};
  if(paused(page)||paused(referer))return {ignored:true};
  const source=d.sources[0], k=rowKey(tab.id,page,source.url), doc=s.documentId||String(s.frameId??0);
  let r=rows.get(index.get(k));
  if(r?.gallery && !m.weak){
    const timed=d.hint.duration ? r.gallery.filter(x=>x.duration && Math.abs(x.duration-d.hint.duration)<0.4) : [];
    const item=d.hint.itemIndex || (timed.length===1?timed[0].entry:0);
    if(item && item!==r.entry)r=rows.get(index.get(rowKey(tab.id,page,source.url,item))) || r;
  }
  if(d.hint.poster.startsWith("data:") && !r?.hint?.poster && [...rows.values()].filter(x=>x.hint?.poster?.startsWith("data:")).length>=64)d.hint.poster="";
  if(!r){
    r={id:crypto.randomUUID(),tab:tab.id,page,key:k,referer,site:R.hostOf(referer),order:++sequence,kind:source.kind,
      ...d,docs:[doc],status:"found",hidden:false,info:null,readyAt:0,error:"",visible:false};
    rows.set(r.id,r);index.set(k,r.id);
  }else{
    if(!r.docs.includes(doc))r.docs.push(doc);
    const combined=[...d.sources,...r.sources].filter((x,i,a)=>a.findIndex(v=>v.url===x.url)===i);
    const newSource=d.sources.some(x=>!r.sources.some(v=>v.url===x.url));
    if(newSource && r.status==="failed"){r.status="found";r.tried=0;r.retryCount=0;r.harvested=false;}
    r.sources=combined.slice(0,8);
    const hint={...r.hint};
    for(const [k,v] of Object.entries(d.hint))if(v && (k!=="title" || !m.weak || !hint.title))hint[k]=v;
    r.hint=hint;if(!r.entry)r.share=d.share || r.share;
  }
  r.lastUsed=Date.now();
  const shared=R.sharedOptions(tab.url);
  r.shared=shared && R.cleanShare(tab.url)===r.share?shared:null;
  const watchers=r.watchers || (r.watchers={});
  watchers[doc+"/"+String(m.instance||"").slice(0,40)]=Boolean(m.visible && tab.active);
  r.visible=Object.values(watchers).some(Boolean);
  await rowStore(r);
  if(r.visible)scheduleCheck(r);
  const latest=[...jobs.values()].reverse().find(j=>j.media===r.id);
  return {row:badge(r),job:latest?jobView(latest):null};
}
let downloadsActive=0;const readyQueue=[];
// Playlist downloads: one notification for the whole list instead of one per video.
const batches=new Map();
const batchStore=b=>session.set({["batch/"+b.id]:b});
async function batchFinished(j){
  const b=batches.get(j.batch);if(!b)return;
  // Count each job once. A job that is already "done" but still saving its history is not finished for the batch
  // yet: it is open until it is counted here, so two downloads ending together still give one notification.
  const counted=b.counted||(b.counted=[]);
  if(j.id){
    if(counted.includes(j.id))return;
    counted.push(j.id);
    if(j.phase==="done")b.done++;else if(j.phase==="failed")b.failed++;else b.cancelled++;
  }
  await batchStore(b);
  const open=[...jobs.values()].some(x=>x.batch===b.id&&!counted.includes(x.id)&&x.phase!=="cancelled");
  if(open||b.reading)return;
  batches.delete(b.id);await session.remove("batch/"+b.id);
  if(!preferences.notify||!chrome.notifications||!b.done&&!b.failed)return;
  chrome.notifications.create("batch/"+b.id,{type:"basic",iconUrl:Hub.url("apps/clipsaver/icon-128.png"),priority:0,
    title:tr(b.kind==="channel"?"New videos downloaded":"Playlist downloaded"),message:(b.title||tr("YouTube playlist")).slice(0,120)+"\n"+
      tr(b.failed?"{done} saved · {failed} failed":"{done} saved",{done:b.done,failed:b.failed})+(b.folder?"\n"+tr("Folder: {folder}",{folder:b.folder}):"")}).catch?.(()=>{});
}
async function compactJobs(){
  const done=[...jobs.values()].filter(j=>finished.includes(j.phase)).sort((a,b)=>b.created-a.created);
  const removed=done.slice(60);for(const j of removed)jobs.delete(j.id);
  if(removed.length)await session.remove(removed.map(j=>"download/"+j.id));
}
function workDownloads(){
  while(downloadsActive<2 && readyQueue.length){
    const job=readyQueue.shift();if(job.phase!=="queued")continue;
    downloadsActive++;
    runJob(job).catch(()=>{}).finally(()=>{downloadsActive--;workDownloads();});
  }
}
function notify(j){
  if(j.batch)return; // a playlist or channel gets one notification for the whole batch
  if(!preferences.notify || !chrome.notifications || j.phase==="cancelled")return;
  const ok=j.phase==="done";
  chrome.notifications.create("job/"+j.id,{type:"basic",iconUrl:Hub.url(ok?"apps/clipsaver/icon-128.png":"apps/clipsaver/downloading-128.png"),priority:0,
    title:tr(ok?"Download complete":"Download failed"),
    message:(j.title||tr("Video")).slice(0,120)+"\n"+(ok?(j.file?.name||tr("File saved")):tr(j.stage||"Failed")).slice(0,160),
    buttons:ok&&j.file?.receipt?[{title:tr("Open")},{title:tr("Show in folder")}]:[]}).catch?.(()=>{});
}
async function runJob(j){
  const controller=new AbortController(),signal=controller.signal;owners.set(j.id,controller);
  try{
    j.phase="checking";j.stage="Analyzing the video";await updateJob(j);
    checkSignal(signal);
    const r=rows.get(j.media)||j.source;
    if(r.status!=="ready" || Date.now()-r.readyAt>=ttl)await verify(r,{manual:true,force:r.status==="failed",signal});
    checkSignal(signal);
    if(r.status!=="ready")throw Error(r.error||"Video unavailable.");
    const options=j.requested ? R.validate(r.info,j.requested) : r.shared ? R.validate(r.info,r.shared) : R.preferred(r.info,j.prefs);
    if(options.mode==="audio")options.audio=preferences.audio; // file format of audio downloads (Settings)
    j.options=options;j.title=r.info.title;j.poster=R.publicUrl(r.info.poster||r.hint?.poster)||"";j.url=r.share||r.url||j.url;
    j.phase="running";j.stage="Starting";await updateJob(j);
    let last=0;
    const progress=p=>{
      if(signal.aborted)return;
      j.stage=p.stage;j.percent=Number.isFinite(p.percent)?Math.min(100,Math.max(0,p.percent)):null;j.speed=p.speed||"";j.eta=p.eta||"";
      const now=Date.now();if(now-last<250 && j.percent!==100)return;last=now;
      void updateJob(j).catch(()=>{});
    };
    const alternates=[{url:r.url,kind:r.kind},...r.sources.filter(s=>s.url!==r.url)];
    for(let n=0;n<alternates.length;n++){
      const source=alternates[n];
      try {
        checkSignal(signal);const info=n ? await nativeInfo(source.url,r.referer,signal) : r.info;
        const sourceHeightUnknown=Boolean(n && options.height && !info.qualities.length);
        R.validate(info,sourceHeightUnknown?{...options,height:0}:options);
        const request=await withSession({op:"download",url:source.url,referer:r.referer,entry:source.url===r.entryUrl?r.entry||0:0,...options,sourceHeightUnknown,order:j.order||0,
          title:r.info.title||"",subfolder:j.folder||"",embed:preferences.embed,sponsor:preferences.sponsor,bestHeight:info.qualities.find(q=>options.mode!=="full" || q.sound)?.height || 0});
        j.file=await native(request,progress,signal);
        break;
      }catch(e){
        if(signal.aborted || e.code==="excluded" || e.code==="setup" || n===alternates.length-1 || n===0 && e.code!=="source")throw e;
        progress({stage:"Trying another source for this video",percent:null});
      }
    }
    j.phase="done";j.stage="File saved";
  }catch(e){
    j.phase=e.code==="cancelled"?"cancelled":"failed";j.stage=j.phase==="cancelled"?"Cancelled":e.message;
    if(j.phase==="failed")void HubLog.add({app:APP,msg:"Download failed on "+(j.site||"a site")+": "+e.message,where:j.url||""});
  }
  owners.delete(j.id);if(signatures.get(j.signature)===j.id)signatures.delete(j.signature);
  j.percent=null;j.speed="";j.eta="";j.finished=Date.now();delete j.source;delete j.requested;delete j.prefs;
  await updateJob(j);await remember(j);notify(j);if(j.batch)await batchFinished(j);await compactJobs();
  const r=rows.get(j.media);if(r&&j.phase==="done")await updateRow(r);
  if(![...jobs.values()].some(x=>busy.includes(x.phase)))Hub.idle();
}
async function enqueue(list,options,batch=null){
  const added=[], skipped=[];let choice="";
  for(const r of list){
    try{
      if(r.status==="excluded")throw Error(r.error || "Unavailable.");
      const wanted=options || r.shared || null;
      if(r.status==="ready"){const o=wanted?R.validate(r.info,wanted):R.preferred(r.info,preferences);choice=choice||R.describeChoice(o,r.info,preferences);}
      const signature=JSON.stringify([r.id,wanted,wanted?null:preferences.mode,wanted?null:preferences.limit]);
      const prior=jobs.get(signatures.get(signature));
      if(prior && ["queued","checking","running"].includes(prior.phase)){added.push(prior.id);continue;}
      const j={id:crypto.randomUUID(),tab:r.tab,media:r.id,title:r.info?.title||r.hint.title,created:Date.now(),site:r.site||"",url:r.share||r.url||r.sources?.[0]?.url||"",
        poster:R.publicUrl(r.info?.poster||r.hint?.poster)||"",
        phase:"queued",stage:"Queued",percent:null,signature,source:structuredClone(r),requested:wanted,prefs:{mode:preferences.mode,limit:preferences.limit,subs:preferences.subs}};
      if(batch){j.batch=batch.id;j.order=batch.numbered?r.order:0;j.folder=batch.folder||"";}
      jobs.set(j.id,j);signatures.set(signature,j.id);
      try {await updateJob(j);} catch(e){jobs.delete(j.id);if(signatures.get(signature)===j.id)signatures.delete(signature);throw e;}
      added.push(j.id);readyQueue.push(j);workDownloads();
    }catch(e){skipped.push({title:r.info?.title||r.hint.title,error:e.message});}
  }
  return {added,skipped,choice};
}
async function cancelJob(j){
  if(j.phase==="cancelling" || j.phase==="cancelled")return {};
  if(j.phase==="queued"){
    if(signatures.get(j.signature)===j.id)signatures.delete(j.signature);
    j.phase="cancelled";j.stage="Cancelled before starting";j.percent=null;
    delete j.source;delete j.prefs;delete j.requested;
  }else if(["running","checking"].includes(j.phase) && owners.has(j.id)){
    j.phase="cancelling";j.stage="Cancelling…";j.percent=null;owners.get(j.id).abort();
  }else return {}; // A file that was already published is still shown as done.
  await updateJob(j);return {};
}
async function clearTab(tab,page=null){
  const remove=[];
  const all=[...rows.values()].filter(r=>r.tab===tab);
  const previous=routes.get(tab);
  if(page===null)routes.delete(tab);else routes.set(tab,page);
  if(page && previous!==page)for(const r of all)if(r.page===previous || r.page!==page && r.visible){
    if(routes.get(tab)!==page)return;
    r.visible=false;r.docs=[];r.watchers={};r.lastUsed=Date.now();await rowStore(r);
  }
  if(page && routes.get(tab)!==page)return;
  const recent=[...new Set(all.filter(r=>r.page!==page).sort((a,b)=>(b.lastUsed||0)-(a.lastUsed||0)).map(r=>r.page))].slice(0,8);
  for(const r of all)if(!page || r.page!==page && (!recent.includes(r.page) || Date.now()-(r.lastUsed||0)>2*3600000)){
    rows.delete(r.id);index.delete(r.key);remove.push("media/"+r.id);
  }
  for(const [k,f] of frames)if(f.tab===tab && (!page || f.page!==page)){frames.delete(k);manifests.delete(k);}
  if(focus.has(tab) && (!page || focus.get(tab).page!==page)){focus.delete(tab);remove.push("focus/"+tab);}
  if(remove.length)await session.remove(remove);
  indicator.refresh();
}
function readyCount(){
  if(activeTab==null)return 0;
  const page=routes.get(activeTab);
  const keys=new Set([...rows.values()].filter(r=>r.tab===activeTab&&(!page||r.page===page)&&r.status==="ready"&&!r.hidden&&!r.child).map(identityOf));
  return keys.size;
}
async function hydrate(){
  await Hub.ready;
  const [saved,config]=await Promise.all([session.get(null),local.get(["preferences","history","follows"])]);
  preferences=R.prefs(config.preferences);history=Array.isArray(config.history)?config.history:[];rebuildSaved();
  follows=Array.isArray(config.follows)?config.follows.filter(f=>f&&/^UC[\w-]{22}$/.test(f.id)&&Array.isArray(f.seen)):[];void followSchedule().catch(()=>{});
  for(const [k,v] of Object.entries(saved)){
    if(k.startsWith("media/")){v.visible=false;v.watchers={};v.page=R.routeKey(v.page);v.key=rowKey(v.tab,v.page,v.sources[0].url,v.child?v.entry:0);if(v.status==="checking" || v.status==="ready"&&v.info?.api!==API){v.status="found";v.info=null;v.readyAt=0;}rows.set(v.id,v);index.set(v.key,v.id);sequence=Math.max(sequence,v.order);}
    if(k.startsWith("playlist/")){if(v.phase==="reading")v.phase="paused";playlists.set(v.tab,v);}
    if(k.startsWith("focus/"))focus.set(Number(k.slice(6)),v);
    if(k.startsWith("batch/")){v.reading=false;batches.set(v.id,v);}
    if(k.startsWith("download/")){
      jobs.set(v.id,v);
      if(v.phase==="queued"){readyQueue.push(v);signatures.set(v.signature,v.id);}
      else if(["checking","running","cancelling"].includes(v.phase)){
        v.phase="failed";v.stage="Chrome interrupted this download. You can try again.";delete v.source;await jobStore(v);
      }
    }
  }
  const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true}).catch(()=>[]);activeTab=tab?.id??null;
  readyQueue.sort((a,b)=>a.created-b.created);workDownloads();indicator.refresh();
}
const initialized=hydrate();
chrome.tabs.onRemoved.addListener(tab=>{void initialized.then(async()=>{readers.get(tab)?.abort();readers.delete(tab);playlists.delete(tab);await session.remove("playlist/"+tab);await clearTab(tab);});});
chrome.tabs.onUpdated.addListener((tab,change)=>{if(change.url)void initialized.then(async()=>{
  await clearTab(tab,R.routeKey(change.url));void tell(tab,{op:"rescan"});
});});
chrome.tabs.onActivated.addListener(a=>{activeTab=a.tabId;indicator.refresh();});
chrome.windows.onFocusChanged.addListener(()=>{chrome.tabs.query({active:true,lastFocusedWindow:true}).then(([t])=>{if(t){activeTab=t.id;indicator.refresh();}}).catch(()=>{});});
chrome.webRequest.onResponseStarted.addListener(d=>{
  const helper=helperTabs.get(d.tabId);
  const mime=d.responseHeaders?.find(h=>h.name.toLowerCase()==="content-type")?.value||"";
  const progressive=/^video\/(?:mp4|webm)(?:;|$)/i.test(mime);
  if(helper){if((progressive||/\.(?:m3u8|mpd)(?:[?#]|$)/i.test(d.url))&&R.publicUrl(d.url)&&!F.fragment(d.url))helper.add(d.url);return;}
  const k=frameKey(d.tabId,d.documentId || String(d.frameId)), frame=frames.get(k);
  if(!frame || paused(frame.page) || R.meeting(d.initiator) || d.statusCode<200 || d.statusCode>=300 || !R.publicUrl(d.url))return;
  if(F.fragment(d.url) || /[?&](?:bytestart|byteend|range|start_byte|end_byte)=/i.test(d.url))return;
  if(!progressive && !/\.(?:m3u8|mpd)(?:[?#]|$)/i.test(d.url) && !/mpegurl|dash\+xml/i.test(mime))return;
  const old=(manifests.get(k)||[]).filter(x=>x.until>Date.now());
  if(old.some(x=>x.url===d.url))return;
  manifests.set(k,[{url:d.url,until:Date.now()+120000},...old].slice(0,12));
  void tell(d.tabId,{op:"streamAvailable",url:d.url,mediaRequest:d.type==="media"},d.documentId?{documentId:d.documentId}:{frameId:d.frameId});
},{urls:["https://*/*","http://*/*"],types:["media","xmlhttprequest","other"]},["responseHeaders"]);
async function discover(tab) {
  const page=R.routeKey(tab.url), key=tab.id+"/"+page;
  if(paused(page))return {blocked:true};
  if(scans.has(key))return scans.get(key);
  const work=(async()=>{
    await clearTab(tab.id,page);
    const data=F.pageDescriptor(tab.url,{title:tab.title});
    let pageId=null;
    if(data){
      const item=await register({data,visible:tab.active,weak:true},{url:tab.url,documentId:"page"},tab);
      pageId=item.row?.id;
    }
    let ack;
    try{ack=await chrome.tabs.sendMessage(tab.id,{op:"scanNow",page},{frameId:0});}catch{}
    if(!ack?.scanned && chrome.scripting){
      try{
        await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},files:Hub.app(APP).content[0].js});
        ack=await chrome.tabs.sendMessage(tab.id,{op:"scanNow",page},{frameId:0});
      }catch{} // The permalink lookup works even in tabs opened before the extension loaded.
    }
    void tell(tab.id,{op:"rescan",page});
    return {connected:!!ack?.scanned,pageId};
  })();
  scans.set(key,work);
  try{return await work;}finally{if(scans.get(key)===work)scans.delete(key);}
}
const previewPool=pool(1), pendingPreview=new Map();
async function previewRow(r) {
  if(pendingPreview.has(r.id))return pendingPreview.get(r.id);
  const work=previewPool(async()=>{
    if(r.status!=="ready" || Date.now()-r.readyAt>=ttl)await verify(r,{manual:true});
    if(r.status!=="ready")throw Error(r.error || "The preview is not available yet.");
    let failure=Error("The source did not provide a preview.");
    const urls=[...new Set([r.url,...r.sources.map(s=>s.url)])];
    for(const url of urls){
      try{return await native(await withSession({op:"preview",url,referer:r.referer,entry:url===r.entryUrl?r.entry||0:0}));}
      catch(e){failure=e;if(e.code!=="source")break;}
    }
    throw failure;
  },1);
  pendingPreview.set(r.id,work);
  try{return await work;}finally{pendingPreview.delete(r.id);}
}
async function saveCover(r){
  if(r.status!=="ready")await verify(r,{manual:true});
  if(r.status!=="ready")throw Error(r.error||"Video unavailable.");
  return native(await withSession({op:"thumb",url:r.url,referer:r.referer,entry:r.url===r.entryUrl?r.entry||0:0,title:r.info?.title||"",poster:R.publicUrl(r.info?.poster||r.hint?.poster)||""}));
}

// ---------- Standalone link (pasted, page link, or right-clicked link) ----------
function looseRow(raw,tab,title){
  const url=R.publicUrl(String(raw||"").trim());
  if(!url)throw Error("Paste an address that starts with https://.");
  const post=F.post(url), kind=post?"post":/\.(?:mp4|webm|m4v|mov|mkv)(?:[?#]|$)/i.test(url)?"player":"page";
  const target=post||url;
  return {id:"link/"+crypto.randomUUID(),tab:tab??-1,page:target,referer:target,site:R.hostOf(target),order:++sequence,kind,
    sources:[{url:target,kind}],hint:{title:title||R.hostOf(target)||"Link"},share:R.cleanShare(target),status:"found",visible:false,docs:[],info:null,readyAt:0,error:""};
}
const DRM_TEXT="{service} locks its videos with DRM, so no program can save them. Use the download button in the {service} app to watch offline.";
async function downloadLink(raw,tab,title){
  const service=R.drm(String(raw||"").trim());
  if(service)throw Error(tr(DRM_TEXT,{service:serviceName(service)}));
  if(R.youtubePlaylist(raw)&&/[?&]list=/.test(raw)&&!/[?&]v=/.test(raw)&&tab>=0){
    // A playlist link: the whole list is queued, as with "Download whole playlist".
    const head=await readPlaylist(tab,raw,{numbered:true,folder:true,options:null});
    return {added:[],skipped:[],choice:tr("playlist"),title:head.title,playlist:true};
  }
  const r=looseRow(raw,tab,title);
  const out=await enqueue([r],null);
  if(!out.added.length)throw Error(out.skipped[0]?.error||"The link could not be queued.");
  return {...out,title:r.hint.title};
}

// Items ClipSaver adds to Chrome's own context menu. The right-click itself opens nothing from the extension:
// the site's menu and Chrome's menu appear as usual, and these items only act when chosen.
const menuIds={video:"sc-download-video",link:"sc-download-link"};
const quiet=()=>void chrome.runtime.lastError;
const menuTitles=()=>({[menuIds.video]:tr("Download this video with ClipSaver"),[menuIds.link]:tr("Download video from this link with ClipSaver")});
async function createMenus(){
  await I18N?.ready; // the titles are created in the stored interface language
  if(!Hub.isEnabled(APP))return;
  const titles=menuTitles();
  chrome.contextMenus.create({id:menuIds.video,title:titles[menuIds.video],contexts:["video"],documentUrlPatterns:["https://*/*","http://*/*"],targetUrlPatterns:["https://*/*","http://*/*"]},quiet);
  chrome.contextMenus.create({id:menuIds.link,title:titles[menuIds.link],contexts:["link"],targetUrlPatterns:["https://*/*","http://*/*"]},quiet);
}
function removeMenus(){for(const id of Object.values(menuIds))chrome.contextMenus.remove(id,quiet);}
// The menu items outlive the service worker: give them the current language at startup and whenever it changes
// (an item that does not exist, because the app is off, only sets lastError). The toolbar tooltip follows too.
function retitleMenus(){for(const [id,title] of Object.entries(menuTitles()))chrome.contextMenus.update(id,{title},quiet);}
void Promise.resolve(I18N?.ready).then(retitleMenus);
I18N?.onChange(()=>{retitleMenus();indicator.refresh();});
// The Toolbelt core calls these hooks when the extension is installed and when the app is enabled or disabled in Apps.
// The core itself registers and unregisters the page scripts.
Hub.register(APP,{
  enable(){indicator.refresh();return createMenus();},
  disable(){removeMenus();void initialized.then(async()=>{for(const tab of new Set([...rows.values()].map(r=>r.tab)))await clearTab(tab);indicator.refresh();});},
  busy:()=>[...jobs.values()].some(j=>busy.includes(j.phase))
});
function playlistHead(s){
  return s?{url:s.url,title:s.title,phase:s.phase,error:s.error,available:s.items.length,skipped:s.skipped,duplicates:s.duplicates,rev:s.rev,
    auto:s.auto?{queued:s.auto.queued,saved:s.auto.saved,unavailable:s.auto.unavailable}:null}:null;
}
function storePlaylist(s){s.rev++;return session.set({["playlist/"+s.tab]:s});}
function serviceName(host){return ({"netflix.com":"Netflix","primevideo.com":"Prime Video","disneyplus.com":"Disney+","max.com":"Max","hbomax.com":"Max","play.max.com":"Max",
  "globoplay.globo.com":"Globoplay","tv.apple.com":"Apple TV","music.apple.com":"Apple Music","paramountplus.com":"Paramount+","starplus.com":"Star+",
  "crunchyroll.com":"Crunchyroll","spotify.com":"Spotify","deezer.com":"Deezer","tidal.com":"TIDAL","mubi.com":"MUBI","telecineplay.com.br":"Telecine"})[host]||host;}
// auto: "Download whole playlist". Each page of videos is queued as soon as it is read, into a folder named
// after the playlist, numbered in playlist order. Videos already downloaded (download history) are skipped.
async function readPlaylist(tab,raw,auto=null){
  const url=R.youtubePlaylist(raw);
  if(!url)throw Error("Use a YouTube playlist address that contains list=.");
  let s=playlists.get(tab);
  if(auto&&s?.url===url&&s.phase==="complete"){
    s.auto={...auto,queued:0,saved:0,unavailable:0,batch:null};
    await queueAuto(s,s.items);await storePlaylist(s);return playlistHead(s);
  }
  if(s?.phase==="reading" && s.url===url){
    if(auto&&!s.auto){s.auto={...auto,queued:0,saved:0,unavailable:0,batch:null};await queueAuto(s,s.items);await storePlaylist(s);}
    return playlistHead(s);
  }
  readers.get(tab)?.abort();
  if(!s || s.url!==url || s.phase==="complete")s={tab,url,title:tr("YouTube playlist"),items:[],skipped:0,duplicates:0,next:1,rev:0};
  if(auto){s.auto={...auto,queued:0,saved:0,unavailable:0,batch:null};await queueAuto(s,s.items);}
  s.phase="reading";s.error="";playlists.set(tab,s);
  const controller=new AbortController();readers.set(tab,controller);await storePlaylist(s);
  const seen=new Set(s.items.map(x=>x.videoId));
  async function pages(){
    try{
      while(s.next){
        const page=await native({op:"playlist",url:s.url,start:s.next},undefined,controller.signal);
        checkSignal(controller.signal);
        if(readers.get(tab)!==controller)return;
        const next=page.next;
        if(next!==null && (!Number.isSafeInteger(next)||next<=s.next))throw Error("The playlist did not advance to the next page.");
        s.title=page.title;
        const fresh=[];
        for(const item of page.items){
          if(!item.available){s.skipped++;continue;}
          if(seen.has(item.videoId)){s.duplicates++;continue;}
          seen.add(item.videoId);s.items.push(item);fresh.push(item);
        }
        s.next=next;
        if(s.auto)await queueAuto(s,fresh,!next);
        if(next && new URL(s.url).searchParams.get("list").startsWith("RD")){
          s.phase="paused";s.error="Dynamic mix. Continue reading to fetch more videos.";return;
        }
        await storePlaylist(s);
      }
      s.phase="complete";
    }catch(e){
      if(readers.get(tab)!==controller)return;
      s.phase=controller.signal.aborted?"paused":"failed";s.error=controller.signal.aborted?"":e.message;
      if(!controller.signal.aborted)void HubLog.add({app:APP,msg:"Playlist could not be read: "+e.message,where:s.url});
    }finally{
      if(s.auto?.batch&&batches.has(s.auto.batch)&&s.phase!=="reading"){const b=batches.get(s.auto.batch);b.reading=false;await batchStore(b);if(![...jobs.values()].some(x=>x.batch===b.id&&busy.includes(x.phase)))await batchFinished({batch:b.id,phase:"none"});}
      if(readers.get(tab)===controller){readers.delete(tab);await storePlaylist(s);}
    }
  }
  void pages().catch(()=>{});return playlistHead(s);
}
function playlistRows(tabId,s,items){
  return items.map(v=>{
    const url="https://www.youtube.com/watch?v="+v.videoId;
    return {id:"pl/"+tabId+"/"+s.url.split("list=")[1]+"/"+v.videoId,tab:tabId,page:s.url,referer:s.url,site:"youtube.com",
      sources:[{url,kind:"post"}],hint:{title:v.title,duration:v.duration},order:v.number,status:"found",visible:false,share:url,docs:[]};
  });
}
async function queueAuto(s,items,last=false){
  const a=s.auto;if(!a)return;
  if(!a.batch){
    const id=s.url+"#"+Date.now();a.batch=id;
    const b={id,title:s.title,folder:a.folder?s.title:"",done:0,failed:0,cancelled:0,reading:true};
    batches.set(id,b);await batchStore(b);
  }
  const b=batches.get(a.batch);if(b){b.title=s.title;if(a.folder)b.folder=s.title;b.reading=!last&&s.phase!=="complete";}
  const wanted=items.filter(v=>{if(savedKeys.has(F.identity("https://www.youtube.com/watch?v="+v.videoId))){a.saved++;return false;}return true;});
  if(wanted.length){
    const out=await enqueue(playlistRows(s.tab,s,wanted),a.options||null,{id:a.batch,numbered:a.numbered!==false,folder:a.folder?s.title:""});
    a.queued+=out.added.length;a.unavailable+=out.skipped.length;
  }
  if(b)await batchStore(b);
}
async function queuePlaylist(tab,m){
  const s=playlists.get(tab.id);
  if(!s||s.url!==m.url)throw Error("Load the playlist in this tab.");
  if(m.all && s.phase!=="complete")throw Error("The playlist is still being read.");
  const ids=new Set(Array.isArray(m.ids)?m.ids:[]);
  const items=s.items.filter(v=>m.all||ids.has(v.videoId));
  return enqueue(playlistRows(tab.id,s,items),m.options||null,{id:s.url,numbered:m.numbered!==false,folder:m.folder===true?s.title:""});
}
// ---------- Followed channels: new uploads download on their own ----------
// Each followed channel is checked every few hours. Videos already on the channel when it was followed are not
// downloaded; new ones go into a folder named after the channel, in the default format. Stored in "follows".
const FOLLOW_ALARM="clipsaver-follow", FOLLOW_EVERY=360, FOLLOW_SEEN=300, FOLLOW_MAX=50, FOLLOW_PER_CHECK=10;
let follows=[], followChecking=null;
const followView=f=>({id:f.id,title:f.title,url:f.url,page:f.page,added:f.added,checkedAt:f.checkedAt||0,error:f.error||"",lastNew:f.lastNew||0,lastNewAt:f.lastNewAt||0});
const followsSave=()=>local.set({follows});
const sameChannel=(f,page)=>!!page&&[f.url,f.page].some(u=>u&&u.toLowerCase()===page.toLowerCase());
async function followSchedule(){
  if(!follows.length){await chrome.alarms.clear(FOLLOW_ALARM);return;}
  const alarm=await chrome.alarms.get(FOLLOW_ALARM);
  if(alarm?.periodInMinutes!==FOLLOW_EVERY)await chrome.alarms.create(FOLLOW_ALARM,{delayInMinutes:FOLLOW_EVERY,periodInMinutes:FOLLOW_EVERY});
}
const watchUrl=id=>"https://www.youtube.com/watch?v="+id;
function channelRows(f,items){
  return items.map(v=>({id:"ch/"+f.id+"/"+v.videoId,tab:-1,page:f.url,referer:f.url,site:"youtube.com",
    sources:[{url:watchUrl(v.videoId),kind:"post"}],hint:{title:v.title,duration:v.duration},order:0,status:"found",visible:false,share:watchUrl(v.videoId),docs:[]}));
}
async function followAdd(raw){
  const page=R.youtubeChannel(raw);
  if(!page)throw Error("Open a YouTube channel page (youtube.com/@name) to follow it.");
  const known=follows.find(f=>sameChannel(f,page));if(known)return followView(known);
  if(follows.length>=FOLLOW_MAX)throw Error("You already follow "+FOLLOW_MAX+" channels. Stop following one first.");
  const r=await native({op:"channel",url:page,limit:30}).catch(e=>{
    throw e.message==="Unknown operation."?Error("Update Toolbelt to follow channels: Manage apps > Check for updates now."):e;});
  let f=follows.find(x=>x.id===r.channelId);
  if(!f){
    // What is already on the channel counts as seen: only videos published from now on are downloaded.
    f={id:r.channelId,title:r.title,url:r.url,page,seen:r.items.filter(v=>v.available).map(v=>v.videoId),added:Date.now(),checkedAt:Date.now(),error:"",lastNew:0,lastNewAt:0};
    follows.push(f);
  }else f.page=page;
  await followsSave();await followSchedule();return followView(f);
}
async function followRemove(id){follows=follows.filter(f=>f.id!==id);await followsSave();await followSchedule();return follows.map(followView);}
async function followCheckOne(f){
  const r=await native({op:"channel",url:f.url,limit:15});
  f.title=r.title||f.title;
  const seen=new Set(f.seen), fresh=[];
  for(const v of r.items){
    if(!v.available||seen.has(v.videoId))continue;
    seen.add(v.videoId);f.seen.push(v.videoId);
    if(!savedKeys.has(F.identity(watchUrl(v.videoId))))fresh.push(v);
  }
  f.seen=f.seen.slice(-FOLLOW_SEEN);
  // The list comes newest first: download oldest first, and never more than a handful per check.
  const queue=fresh.slice(0,FOLLOW_PER_CHECK).reverse();
  if(queue.length){
    const id="channel/"+f.id+"#"+Date.now();
    const b={id,kind:"channel",title:f.title,folder:f.title,done:0,failed:0,cancelled:0,reading:false};
    batches.set(id,b);await batchStore(b);
    const out=await enqueue(channelRows(f,queue),null,{id,numbered:false,folder:f.title});
    if(!out.added.length){batches.delete(id);await session.remove("batch/"+id);}
    f.lastNew=out.added.length;f.lastNewAt=Date.now();
  }
  f.checkedAt=Date.now();f.error="";
  return queue.length;
}
function followCheck(){
  if(followChecking)return followChecking;
  followChecking=(async()=>{
    let found=0;
    for(const f of [...follows]){
      if(!Hub.isEnabled(APP))break;
      try{found+=await followCheckOne(f);}
      catch(e){f.checkedAt=Date.now();f.error=e.message;void HubLog.add({app:APP,msg:"Followed channel could not be checked: "+e.message,where:f.url});}
      await followsSave();
    }
    return found;
  })().finally(()=>{followChecking=null;});
  return followChecking;
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name===FOLLOW_ALARM)void initialized.then(followCheck).catch(()=>{});});
// On a video page the channel is the owner link under the player; read only when the popup asks.
async function pageChannel(tab){
  const direct=R.youtubeChannel(tab.url);if(direct)return direct;
  try{
    const u=new URL(tab.url);if(!/(^|\.)youtube\.com$/.test(u.hostname)||u.pathname!=="/watch")return "";
    const [hit]=await Promise.race([chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
      const a=document.querySelector("ytd-watch-metadata ytd-video-owner-renderer a[href], #owner ytd-video-owner-renderer a[href], ytd-video-owner-renderer a[href]");
      return a?a.getAttribute("href"):"";}}),new Promise(r=>setTimeout(()=>r([]),1200))]);
    return R.youtubeChannel(hit?.result||"");
  }catch{return "";}
}
async function showInTab(tab,request,target={frameId:0}){
  let answer=await tell(tab.id,request,target);
  if(!answer?.opened){
    await discover(tab);answer=await tell(tab.id,request,target);
    if(!answer?.opened && target.frameId===0){
      const page=R.routeKey(tab.url);
      for(const [key,frame] of frames)if(frame.tab===tab.id&&frame.page===page){
        const doc=key.slice(key.indexOf("/")+1);if(doc==="0")continue;
        answer=await tell(tab.id,request,/^\d+$/.test(doc)?{frameId:Number(doc)}:{documentId:doc});
        if(answer?.opened)break;
      }
    }
  }
  return answer;
}
async function openNativeMenu(info,tab){
  const current=await chrome.tabs.get(tab.id);
  if(R.routeKey(current.url)!==R.routeKey(tab.url)||paused(current.url)||R.meeting(info.frameUrl))return;
  const target={frameId:info.frameId??0},request={op:"showInline",from:"context",src:R.publicUrl(info.srcUrl),frameUrl:info.frameUrl||current.url};
  const answer=await showInTab(current,request,target);
  return answer?.opened||false;
}
function alert(message){
  if(!chrome.notifications)return;
  chrome.notifications.create("info/"+Date.now(),{type:"basic",iconUrl:Hub.url("apps/clipsaver/icon-128.png"),title:"ClipSaver",message:String(message).slice(0,240),priority:0}).catch?.(()=>{});
}
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if(!Object.values(menuIds).includes(info.menuItemId))return;
  void initialized.then(async()=>{
    if(!tab || R.meeting(tab.url) || !Hub.isEnabled(APP))return;
    if(info.menuItemId===menuIds.video)return openNativeMenu(info,tab);
    if(info.menuItemId===menuIds.link){const out=await downloadLink(info.linkUrl,tab.id,info.selectionText||"");alert(tr("Queued: {item}",{item:out.title||tr("video from link")}));}
  }).catch(e=>alert(tr(e.message)));
});
chrome.commands?.onCommand.addListener((command,tab)=>{
  if(!["download-video","video-options"].includes(command))return;
  void initialized.then(async()=>{
    if(!Hub.isEnabled(APP))return;
    const [t]=tab?[tab]:await chrome.tabs.query({active:true,lastFocusedWindow:true});
    if(!t||paused(t.url))throw Error("No video available in this tab.");
    if(command==="download-video"){
      const a=await showInTab(t,{op:"quickPrimary",from:"toolbar"});
      if(!a?.opened){
        if(F.pageDescriptor(t.url))await downloadLink(t.url,t.id,t.title);
        else throw Error("No video found in this tab.");
      }
    }
    if(command==="video-options"){const a=await showInTab(t,{op:"showInline",from:"toolbar"});if(!a?.opened)throw Error("No video found in this tab.");}
  }).catch(e=>alert(tr(e.message)));
});
chrome.notifications?.onButtonClicked.addListener((id,button)=>{
  if(!id.startsWith("job/"))return;
  const receipt=findReceipt(id.slice(4));if(!receipt)return;
  void native({op:button===0?"open":"reveal",receipt}).catch(e=>alert(tr(e.message)));
  chrome.notifications.clear(id);
});
chrome.notifications?.onClicked.addListener(id=>{
  if(!id.startsWith("job/"))return;
  const receipt=findReceipt(id.slice(4));if(receipt)void native({op:"reveal",receipt}).catch(()=>{});
  chrome.notifications.clear(id);
});
async function managerView(m,opening){
  await opening;await initialized;
  const tab=await chrome.tabs.get(m.tab),page=R.routeKey(tab.url),view=["library","playlist","downloads","settings"].includes(m.view)?m.view:"library";
  const f={page,nonce:crypto.randomUUID(),view,id:m.id||null};focus.set(tab.id,f);await session.set({["focus/"+tab.id]:f});return {};
}
async function inlineInfo(m,s,tab){
  const page=R.routeKey(tab.url), doc=s.documentId||String(s.frameId??0);
  if(m.route && m.route!==page)throw Error("The video changed. Use the button on the current video.");
  let r=rows.get(m.id);
  if(!r || r.tab!==tab.id || r.page!==page || !r.docs.includes(doc))r=null;
  if(!r && m.data){const out=await register({data:m.data,visible:true,route:page,instance:m.instance},s,tab);r=rows.get(out.row?.id);}
  if(!r)throw Error("Waiting for this player's source.");
  if(m.force || r.status!=="ready" || Date.now()-r.readyAt>=ttl)await verify(r,{manual:true,force:!!m.force});
  if(r.status!=="ready")throw Error(r.error||"This video is not available yet.");
  const family=[r];
  if(r.gallery?.length>1){
    const base=F.identity(r.entryUrl||r.url);
    for(const child of rows.values())if(child!==r&&child.tab===r.tab&&child.page===r.page&&child.entryUrl&&F.identity(child.entryUrl)===base){
      if(!child.docs.includes(doc))child.docs.push(doc);family.push(child);
    }
    family.sort((a,b)=>a.entry-b.entry);
  }
  return {active:r.id,items:family.map(card),prefs:preferences,job:[...jobs.values()].reverse().filter(j=>j.media===r.id).map(jobView)[0]||null};
}
async function setPrefs(value){
  preferences=R.prefs({...preferences,...value});await local.set({preferences});
  for(const tab of await chrome.tabs.query({}))if(tab.id!=null)void tell(tab.id,{op:"settingsChanged",prefs:preferences});
  return preferences;
}
async function captureCopy(s){
  // Temporary hook in the page world: keeps the text the site would copy, without touching the clipboard.
  await chrome.scripting.executeScript({target:{tabId:s.tab.id,frameIds:[s.frameId??0]},world:"MAIN",func:()=>{
    const until=Date.now()+6000;
    if(window.__scCopy){window.__scCopy.until=until;return;}
    const state={until};window.__scCopy=state;
    const report=text=>{state.until=0;window.postMessage({__clipsaver:"copied",text:String(text||"")},"*");};
    const clip=navigator.clipboard;
    if(clip){
      const write=clip.writeText?.bind(clip), writeAll=clip.write?.bind(clip);
      clip.writeText=function(text){if(Date.now()<state.until){report(text);return Promise.resolve();}return write(text);};
      if(writeAll)clip.write=async function(items){
        if(Date.now()<state.until){
          try{for(const item of items){if(item.types.includes("text/plain")){report(await (await item.getType("text/plain")).text());return;}}}catch{}
        }
        return writeAll(items);
      };
    }
    const exec=document.execCommand.bind(document);
    document.execCommand=function(command,...rest){
      if(String(command).toLowerCase()==="copy"&&Date.now()<state.until){
        let captured="";const grab=e=>{const set=e.clipboardData?.setData?.bind(e.clipboardData);if(set)e.clipboardData.setData=(type,value)=>{if(/text/.test(type))captured=value;return set(type,value);};};
        document.addEventListener("copy",grab,{capture:true,once:true});
        const result=exec(command,...rest);
        report(captured||String(document.activeElement?.value||getSelection()||""));
        return result;
      }
      return exec(command,...rest);
    };
  }});
  return {};
}
// ---------- Post link from the site's own data ----------
// React feeds (Instagram, Facebook, new LinkedIn) keep the post identity in component props.
// Reads only the stretch between the video and the post card, in the page world, without changing anything.
function scanIdentity(token,site){
  const video=document.querySelector('[data-sc-probe="'+token+'"]');
  if(!video)return [];
  const cards='article,[role=article],[data-view-name="feed-full-update"],.feed-shared-update-v2,[data-pagelet^="FeedUnit"]';
  const out=[], seen=new WeakSet(), urn=/urn:li:(?:activity|ugcPost|share):\d{6,}/;
  const skip=new Set(["_owner","_store","_debugOwner","return","child","sibling","alternate","stateNode","ref","store","environment","client","cache","records","relayEnvironment"]);
  let budget=8000;
  const push=s=>{if(!out.includes(s))out.push(s);};
  function text(s){
    if(s.length>3000)return;
    if(site==="linkedin"){const m=s.match(urn);if(m)push(m[0]);return;}
    if(site==="instagram"){
      const m=s.match(/^(?:https?:\/\/(?:www\.)?instagram\.com)?\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]{6,})/);
      if(m)push("https://www.instagram.com/p/"+m[1]+"/");return;
    }
    if(site==="facebook"){
      const m=s.match(/^(?:https?:\/\/(?:[\w-]+\.)?facebook\.com)?(\/(?:[^?#\s]*\/(?:videos|posts|permalink)\/[\w.-]+|reel\/\d+|watch\/?\?v=\d+|(?:permalink|story)\.php\?[^#\s]*story_fbid=[\w]+[^#\s]*|share\/[vrp]\/[\w-]+)\/?)/);
      if(m)push("https://www.facebook.com"+m[1]);
    }
  }
  function look(v,depth){
    if(budget--<=0||v==null||depth>6||out.length>=4)return;
    if(typeof v==="string"){text(v);return;}
    if(typeof v!=="object"||seen.has(v))return;
    seen.add(v);
    if(v instanceof Node||v===window||v instanceof Map||v instanceof Set||v instanceof Promise)return;
    if(Array.isArray(v)){for(const x of v.slice(0,40))look(x,depth+1);return;}
    if(site==="instagram"){
      const code=typeof v.code==="string"?v.code:typeof v.shortcode==="string"?v.shortcode:"";
      if(/^[\w-]{8,16}$/.test(code)&&("pk" in v||"media_type" in v||"taken_at" in v||"product_type" in v||"shortcode" in v))push("https://www.instagram.com/p/"+code+"/");
    }
    if(site==="facebook")for(const k of ["videoID","videoId","video_id"]){const id=v[k];if(typeof id==="string"&&/^\d{8,20}$/.test(id))push("https://www.facebook.com/watch/?v="+id);}
    let keys;try{keys=Object.keys(v);}catch{return;}
    if(keys.length>200)return;
    for(const k of keys.slice(0,80)){
      if(skip.has(k))continue;
      let x;try{x=v[k];}catch{continue;}
      if(typeof x!=="function")look(x,depth+1);
    }
  }
  for(let n=video,level=0;n&&n!==document.body&&level<40;n=n.parentElement,level++){
    // Stop at a container holding more than one post (the feed): from there up, the data belongs to other posts.
    if(n!==video&&(n.querySelectorAll("video").length>1||n.querySelectorAll(cards).length>1))break;
    if(n.localName==="a")text(n.getAttribute("href")||"");
    const keys=Object.keys(n), props=keys.find(k=>k.startsWith("__reactProps$")), fiber=keys.find(k=>k.startsWith("__reactFiber$"));
    if(props)look(n[props],0);
    if(out.length)return out;
    for(let f=fiber?n[fiber]?.return:null,hops=0;f&&hops<30;f=f.return,hops++){
      if(f.tag===5||f.tag===3)break; // the next DOM element is read on the next pass
      look(f.memoizedProps,0);
      if(out.length)return out;
    }
  }
  return out;
}
async function pageIdentity(m,s){
  const token=String(m.token||"");
  if(!/^sc[a-z0-9]{6,16}$/.test(token))return {candidates:[]};
  const site=["linkedin","instagram","facebook"].includes(m.site)?m.site:"";
  if(!site)return {candidates:[]};
  const [res]=await chrome.scripting.executeScript({target:{tabId:s.tab.id,frameIds:[s.frameId??0]},world:"MAIN",func:scanIdentity,args:[token,site]}).catch(()=>[]);
  return {candidates:Array.isArray(res?.result)?res.result.filter(x=>typeof x==="string").slice(0,8):[]};
}
// ---------- Diagnostics: tab structure saved to a local file, to fix sites that changed ----------
async function diagnose(tabId){
  const tab=await chrome.tabs.get(tabId);
  let report=null;
  try{report=await chrome.tabs.sendMessage(tabId,{op:"diagnose"},{frameId:0});}catch(e){report={error:"No response from the page: "+e.message+". Press F5 in the tab and try again."};}
  const page=R.routeKey(tab.url);
  const data={version:chrome.runtime.getManifest().version,when:new Date().toISOString(),url:page,site:R.hostOf(page),prefs:preferences,
    rows:[...rows.values()].filter(r=>r.tab===tabId).slice(-30).map(r=>({page:r.page,status:r.status,kind:r.kind,sources:r.sources.map(x=>x.kind+" "+x.url),error:r.error})),
    page:report};
  return native({op:"diag",site:R.hostOf(page)||"page",report:data});
}

async function handle(m,s){
  await initialized;
  const ui=isUI(s),popup=isPopup(s),trusted=ui||popup;
  if(m.op==="tools" && trusted)return native({op:"tools"});
  if(m.op==="folder" && trusted)return native({op:"folder",...(typeof m.set==="string"?{set:m.set}:{}),pick:m.pick===true,title:tr("ClipSaver: where to save videos")});
  if(m.op==="history" && trusted)return history.slice(0,Number(m.limit)||200).map(historyView);
  if(m.op==="historyClear" && trusted){
    // Removes it from the list only: the downloaded file stays in the folder.
    const drop=j=>finished.includes(j.phase)&&(!m.id||j.id===m.id);
    history=history.filter(h=>!drop(h));
    for(const j of [...jobs.values()])if(drop(j)){jobs.delete(j.id);void session.remove("download/"+j.id).catch(()=>{});}
    rebuildSaved();await local.set({history});indicator.refresh();return {};
  }
  if(m.op==="settings" && trusted){
    if(m.styleSite){
      const page=await chrome.tabs.get(m.tab),site=R.hostOf(page.url);
      if(!site||site!==m.styleSite)throw Error("The tab changed. Open the settings for the current site.");
      const siteStyles={...preferences.siteStyles};if(m.style===null)delete siteStyles[site];else siteStyles[site]=R.buttonStyle(m.style,preferences.appearance);
      return setPrefs({siteStyles});
    }
    if(m.value)return setPrefs(m.value);
    return preferences;
  }
  if(m.op==="follows" && trusted)return follows.map(followView);
  if(m.op==="followAdd" && trusted)return followAdd(String(m.url||""));
  if(m.op==="followRemove" && trusted)return followRemove(String(m.id||""));
  if(m.op==="followCheck" && trusted){const found=await followCheck();return {found,follows:follows.map(followView)};}
  if(m.op==="pasteLink" && trusted)return downloadLink(m.url,Number.isInteger(m.tab)?m.tab:-1,"");
  if(m.op==="diagnose" && trusted){if(!Number.isInteger(m.tab))throw Error("Tab not found.");return diagnose(m.tab);}
  if(m.op==="shortcuts" && trusted){await chrome.tabs.create({url:"chrome://extensions/shortcuts"});return {};}
  if((m.op==="reveal"||m.op==="openFile") && trusted && !jobs.has(m.job)){
    const receipt=findReceipt(m.job);if(!receipt)throw Error("File unavailable.");
    return native({op:m.op==="openFile"?"open":"reveal",receipt});
  }
  const tabId=trusted?m.tab:s.tab?.id;
  if(!Number.isInteger(tabId))throw Error("Tab unavailable.");
  const tab=await chrome.tabs.get(tabId), page=R.routeKey(tab.url);
  if(m.op==="jobs" && popup)return [...jobs.values()].sort((a,b)=>b.created-a.created).map(jobView);
  if(m.op==="toolbarInline" && popup){
    if(paused(page))throw Error("No video available on this page.");
    const opened=await showInTab(tab,{op:"showInline",from:"toolbar",id:m.id||null});
    if(!opened?.opened)throw Error("No video identified in this tab.");return {};
  }
  if(m.op==="playlistRead" && ui)return readPlaylist(tabId,m.url);
  if(m.op==="playlistCancel" && trusted){
    const p=playlists.get(tabId);readers.get(tabId)?.abort();
    const batch=p?.auto?.batch;let cancelled=0;
    if(batch)for(const j of [...jobs.values()])if(j.batch===batch&&busy.includes(j.phase)){await cancelJob(j);cancelled++;}
    if(batch){batches.delete(batch);await session.remove("batch/"+batch);}
    if(p){p.auto=null;await storePlaylist(p);}
    return {cancelled};
  }
  if(m.op==="playlistAuto" && trusted)return readPlaylist(tabId,m.url||tab.url,{numbered:m.numbered!==false,folder:m.folder!==false,options:m.options||null});
  if(m.op==="playlistState" && ui){const p=playlists.get(tabId);return p?{...playlistHead(p),items:p.items}:null;}
  if(m.op==="playlistStop" && ui){readers.get(tabId)?.abort();return {};}
  if(m.op==="playlistQueue" && ui)return queuePlaylist(tab,m);
  if(m.op==="snapshot" && trusted){
    const channel=paused(page)?"":await pageChannel(tab), followed=channel?follows.find(f=>sameChannel(f,channel)):null;
    return {page,channel,following:followed?followView(followed):null,drm:R.drm(page)?serviceName(R.drm(page)):"",playlistUrl:R.youtubePlaylist(tab.url),playlist:playlistHead(playlists.get(tabId)),site:R.hostOf(page),blocked:paused(page),meeting:R.meeting(page),prefs:preferences,focus:focus.get(tabId),
      rows:paused(page)?[]:[...rows.values()].filter(r=>r.tab===tabId && r.page===page && r.status!=="excluded").map(card),
      jobs:[...jobs.values()].sort((a,b)=>b.created-a.created).map(jobView)};
  }
  if(m.op==="reveal" || m.op==="cancel" || m.op==="openFile"){
    const j=jobs.get(m.job);if(!j || !trusted && j.tab!==tabId)throw Error("Download not found.");
    if(m.op==="cancel")return cancelJob(j);
    if(j.phase!=="done"||!j.file?.receipt)throw Error("File unavailable.");
    return native({op:m.op==="openFile"?"open":"reveal",receipt:j.file.receipt});
  }
  if(m.op==="hello" && !trusted){
    const blocked=helperTabs.has(tabId)||paused(page)||R.meeting(s.url)||R.meeting(m.frame);
    const k=frameKey(tabId,s.documentId||String(s.frameId??0));
    if(!blocked)frames.set(k,{tab:tabId,page});
    return {blocked,page,site:R.hostOf(page),prefs:preferences,streams:blocked?[]:(manifests.get(k)||[]).filter(x=>x.until>Date.now()).map(x=>x.url)};
  }
  if(paused(page)||!ui && R.meeting(s.url))throw Error("Detection paused on this page.");
  if(m.op==="captureCopy" && !trusted)return captureCopy(s);
  if(m.op==="pageIdentity" && !trusted)return pageIdentity(m,s);
  if(m.op==="inlineInfo" && !trusted)return inlineInfo(m,s,tab);
  if(m.op==="inlineDefault" && !trusted){const {mode,limit,subs}=m;return setPrefs({mode,limit,subs:!!subs});}
  if(m.op==="register" && !trusted)return register(m,s,tab);
  if(m.op==="rescanPage" && trusted)return discover(tab);
  if(m.op==="addLink" && ui){
    const url=F.post(m.url)||R.publicUrl(m.url);
    if(!url)throw Error("Paste an address that starts with https://.");
    const result=await register({visible:false,data:{items:[{url,kind:F.post(url)?"post":"page"}],share:R.cleanShare(url),referer:page,hint:{title:tr("Added link")}}},
      {url:page,documentId:"sidepanel"},tab);
    if(!result.row)throw Error("This address cannot be used in this tab. Use Paste link from the extension icon.");
    const r=rows.get(result.row.id);await verify(r,{manual:true});return card(r);
  }
  const ids=Array.isArray(m.ids)&&trusted?m.ids:[m.id];
  const list=[...new Set(ids)].map(id=>rows.get(id)).filter(r=>r && r.tab===tabId && r.page===page &&
    (trusted || r.docs.includes(s.documentId||String(s.frameId??0))));
  if(!list.length)throw Error("The video left this page. Refresh the list.");
  const r=list[0];
  if(m.op==="leave" || m.op==="suppress"){
    if(r.watchers)delete r.watchers[(s.documentId||String(s.frameId??0))+"/"+String(m.instance||"").slice(0,40)];
    r.visible=Object.values(r.watchers||{}).some(Boolean);
    if(m.op==="suppress"){r.generation=(r.generation||0)+1;r.status="excluded";r.error="Live or protected player.";r.info=null;r.tried=Date.now();}
    await updateRow(r);return {};
  }
  if(m.op==="start")return enqueue(list,m.options||null);
  if(m.op==="thumb")return saveCover(r);
  if(m.op==="preview" && ui)return previewRow(r);
  if(m.op==="verify" && trusted){await verify(r,{manual:true,force:!!m.force});return card(r);}
  if(m.op==="playhead" && ui){
    const results=await Promise.allSettled(r.docs.filter(d=>d!=="sidepanel" && d!=="page").map(d=>chrome.tabs.sendMessage(tabId,{op:"playhead",id:r.id},
      /^\d+$/.test(d)?{frameId:Number(d)}:{documentId:d})));
    const available=results.filter(x=>x.status==="fulfilled" && Number.isFinite(x.value?.ms)).map(x=>x.value);
    const pos=available.find(x=>x.playing)||available[0];if(!pos)throw Error("This post's player left the screen. Type the time or go back to the video.");
    return pos.ms;
  }
  if(m.op==="hide"){r.hidden=m.hidden!==false;await updateRow(r);return badge(r);}
  throw Error("Unknown command.");
}
const known=["hello","register","snapshot","start","verify","hide","reveal","openFile","cancel","settings","openManager","inlineInfo","inlineDefault","jobs","toolbarInline",
  "playlistRead","playlistState","playlistStop","playlistQueue","playlistAuto","playlistCancel","rescanPage","leave","suppress","addLink","playhead","tools","preview","thumb","captureCopy",
  "history","historyClear","folder","pasteLink","shortcuts","pageIdentity","diagnose","follows","followAdd","followRemove","followCheck"];
chrome.runtime.onMessage.addListener((m,s,respond)=>{
  if(s.id!==chrome.runtime.id || !known.includes(m?.op))return;
  let action;
  if(m.op==="openManager"){
    if(!isPopup(s)||!Number.isInteger(m.tab)||!Number.isInteger(m.window))return;
    action=managerView(m,Hub.openPanel(APP,m.window));
  }else action=handle(m,s);
  action.then(data=>respond({ok:true,data}),err=>respond({ok:false,error:err.message}));return true;
});
})();
