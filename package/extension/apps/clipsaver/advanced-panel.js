(() => {
  "use strict";
  const scope=$("#ap-scope"), pos=$("#ap-position"), size=$("#ap-size"), alpha=$("#ap-alpha");
  function sample(){
    $("#ap-size-label").textContent=size.value+" px";$("#ap-alpha-label").textContent=alpha.value+"%";
    const glyph=$("#ap-glyph"),preview=$("#ap-preview");
    glyph.style.setProperty("--chip-size",size.value+"px");glyph.style.opacity=Number(alpha.value)/100;
    preview.dataset.position=pos.value;
  }
  function appearance(){
    if(!state)return;
    const site=$("#ap-site");site.disabled=!R.publicUrl(state.page);
    site.textContent=state.site?"Only on "+state.site:"Only on this site";
    if(site.disabled)scope.value="global";
    const local=scope.value==="site",look=local?R.appearance(state.prefs,state.site):state.prefs.appearance;
    size.value=look.size;alpha.value=look.opacity;pos.value=look.position;
    $("#ap-reset").hidden=!local||!Object.hasOwn(state.prefs.siteStyles,state.site);
    sample();
  }
  scope.onchange=appearance;
  $("#appearance").addEventListener("input",sample);
  async function saveAppearance(reset){
    const local=scope.value==="site",look={size:Number(size.value),opacity:Number(alpha.value),position:pos.value};
    await msg("settings",local?{styleSite:state.site,style:reset?null:look}:{value:{appearance:look}});
    await load();appearance();note(reset?"This site is back to the global default.":"Appearance saved.");
  }
  $("#appearance").onsubmit=e=>{e.preventDefault();void action(()=>saveAppearance(false));};
  $("#ap-reset").onclick=()=>action(()=>saveAppearance(true));

  const url=$("#pl-url"), query=$("#pl-filter"), list=$("#pl-items"), pick=$("#pl-select");
  let catalogue=null, revKey="",request=0, tabKey="", picked=new Set(), matches=[], limit=100, queueing=false;
  function selection(){
    const count=matches.reduce((n,v)=>n+Number(picked.has(v.videoId)),0);
    pick.checked=!!matches.length&&count===matches.length;pick.indeterminate=count>0&&count<matches.length;
    $("#pl-count").textContent=matches.length+(matches.length===1?" result":" results");
    $("#pl-queue").textContent=picked.size?"Download selected ("+picked.size+")":"Download selected";
    $("#pl-queue").disabled=queueing||!picked.size;
    // The whole list can start before it is read: videos are queued page by page as they arrive.
    $("#pl-all").disabled=queueing||!R.youtubePlaylist(url.value);
  }
  function draw(){
    const p=catalogue;
    $("#pl-stop").hidden=p?.phase!=="reading";
    const same=R.youtubePlaylist(url.value)===p?.url;
    $("#pl-read").disabled=!!(same&&p?.phase==="reading");
    $("#pl-read").textContent=same&&["paused","failed"].includes(p?.phase)?"Resume loading":"Load videos";
    $("#pl-library").hidden=!p?.items.length;
    if(!p){$("#pl-info").textContent="";list.replaceChildren();return;}
    const status={reading:"Loading playlist…",complete:"Finished loading",paused:"Loading paused",failed:"Loading failed"};
    $("#pl-info").replaceChildren(...dots([p.title&&verbatim("span",p.title),status[p.phase],p.available+" available",p.skipped?p.skipped+" unavailable":"",p.duplicates?p.duplicates+(p.duplicates===1?" duplicate":" duplicates"):"",p.error]));
    const filter=query.value.trim().toLocaleLowerCase("en-US");
    matches=p.items.filter(v=>!filter||v.title.toLocaleLowerCase("en-US").includes(filter));
    const visible=matches.slice(0,limit).map(v=>{
      const row=node("label","pl-item"),box=node("input"),title=verbatim("span",v.title);
      box.type="checkbox";box.checked=picked.has(v.videoId);
      box.onchange=()=>{if(box.checked)picked.add(v.videoId);else picked.delete(v.videoId);selection();};
      row.append(box,node("small","",String(v.number)),title);return row;
    });
    list.replaceChildren(...visible);$("#pl-more").hidden=matches.length<=limit;selection();
  }
  function playlist(){
    if(!state||view!=="playlist")return;
    const tab=String(current),head=state.playlist, key=JSON.stringify([tab,head?.url,head?.rev]);
    if(tab!==tabKey){tabKey=tab;picked.clear();catalogue=null;limit=100;query.value="";url.value=head?.url||state.playlistUrl||"";}
    if(!url.value && state.playlistUrl)url.value=state.playlistUrl;
    if(key===revKey)return;
    const seq=++request;revKey=key;
    if(!head){catalogue=null;picked.clear();draw();return;}
    void action(async()=>{
      try{
        const next=await msg("playlistState");
        if(current!==Number(tab)||seq!==request)return;
        if(catalogue?.url!==next?.url){picked.clear();limit=100;query.value="";}
        catalogue=next;draw();
      }catch(e){if(seq===request)revKey="";throw e;}
    });
  }
  url.addEventListener("input",draw);
  $("#pl-form").onsubmit=e=>{e.preventDefault();void action(async()=>{await msg("playlistRead",{url:url.value});revKey="";await load();});};
  $("#pl-stop").onclick=()=>action(async()=>{await msg("playlistStop");await load();});
  query.addEventListener("input",()=>{limit=100;draw();});
  pick.onchange=()=>{for(const v of matches)if(pick.checked)picked.add(v.videoId);else picked.delete(v.videoId);draw();};
  $("#pl-more").onclick=()=>{limit+=100;draw();};
  async function queue(all){
    if(queueing||!catalogue)return;
    queueing=true;selection();
    try{
      const out=await msg("playlistQueue",{url:catalogue.url,all,ids:all?[]:[...picked],numbered:$("#pl-number").checked});
      note(out.skipped.length?[out.added.length+" queued. "+out.skipped.length+" unavailable."," ",out.skipped[0].error]:out.added.length+" queued.",!!out.skipped.length);
      if(out.added.length){changeView("downloads");await load();}
    }finally{queueing=false;selection();}
  }
  async function queueAll(){
    if(queueing)return;
    queueing=true;selection();
    try{
      await msg("playlistAuto",{url:url.value,numbered:$("#pl-number").checked});
      note("Downloading the playlist. Videos are queued as the list is read, into a folder named after the playlist.");
      revKey="";changeView("downloads");await load();
    }finally{queueing=false;selection();}
  }
  $("#pl-queue").onclick=()=>action(()=>queue(false));$("#pl-all").onclick=()=>action(queueAll);
  globalThis.ClipSaverPanel={appearance,playlist};
})();
