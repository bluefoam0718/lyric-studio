// Font changes inspect the requested layer without inserting sample text into the project.
const byId = id => document.getElementById(id);
const layers = [
  ["title","封面歌名"],["credit","封面署名"],
  ["background","燃系铺底大字","emotion_big"],["horizontal","燃系横排歌词","emotion_big"],
  ["vertical","燃系竖排歌词","emotion_big"],["hk","港风歌词","hk_minimal"],
  ["badge","港风右上角标","hk_minimal"]
];
function inspectSize(key) {
  const cover = key==="title" || key==="credit";
  if (cover && isPlaying) togglePreviewPlay();
  if (isPlaying) {renderPreviewFrame();return;}
  clearInspection(cover);
  const sample = {};
  if (cover || key==="badge") {
    if (!state.title && key!=="credit") sample.title="歌名";
    if (!state.original && key==="credit") sample.original="原唱";
  }
  if (!cover) {
    const layout = key==="vertical" ? "v" : key==="horizontal" ? "h" : null;
    const rows = state.timeline.filter(row=>row.start<Math.min(row.end,state.totalDur) && (!layout || row.layout===layout));
    const active = rows.find(row=>row.start+.08<=currentTime && currentTime<row.end-.06);
    if (!active && rows.length) {
      const row = rows.find(r=>r.start>=currentTime) || rows[0];
      currentTime = row.start + Math.min(1.3,.78*(Math.min(row.end,state.totalDur)-row.start));
    } else if (!active && key!=="badge") {
      const text = layout==="v" ? "风起时" : "风吹过辽阔的山海";
      sample.timeline=LyricRenderer.buildTimeline([{text,start:0,end:3}],3,0,state.styleMode);
      sample.time=1.5;
    }
    if (key==="badge" && !rows.length && currentTime<1.7) {
      sample.timeline=[];
      sample.time=1.7;
    }
  }
  if (Object.keys(sample).length) inspection={sample,hint:"字号示例 · 仅预览"};
  syncVideoToTime(currentTime,true);
  renderPreviewFrame();
}
for (const [key,label,mode] of layers) {
  const pixels=key==="hk";
  const base=pixels ? LyricRenderer.HK_BASE_PX : 100;
  const min=base/2, max=base*2;
  const bounds=`min="${min}" max="${max}" value="${base}"`;
  const row=document.createElement("div");
  row.className="control-line";
  if (mode) {row.dataset.sizeMode=mode;row.hidden=mode!==state.styleMode;}
  row.innerHTML='<label for="size-'+key+'">'+label+'</label>'+
    `<input type="range" id="size-${key}" ${bounds}>`+
    `<div class="size-number"><input type="number" aria-label="${label}${pixels?"像素":"百分比"}" ${bounds}>${pixels?"px":"%"}</div>`;
  const [slider,number]=row.querySelectorAll("input");
  function update(value) {
    const n=Math.round(Math.max(min,Math.min(max,value)));
    slider.value=number.value=n;
    state.sizes[key]=n/base;
    inspectSize(key);
  }
  slider.oninput=()=>update(slider.valueAsNumber);
  number.oninput=()=>{if(number.validity.valid && number.value!=="") update(number.valueAsNumber);};
  number.onchange=()=>update(number.value===""?slider.valueAsNumber:number.valueAsNumber);
  byId("sizeRows").append(row);
}
byId("resetSizes").onclick=()=>{
  state.sizes={};
  byId("sizeRows").querySelectorAll("input").forEach(input=>input.value=input.defaultValue);
  renderPreviewFrame();
};

let editing = null;
const cutForm=byId("cutForm");
const cutFields=[["cutStart","startRange"],["cutEnd","endRange"],["cutRate","rateRange"]];
const seconds=n=>n.toFixed(2)+" 秒";
function closeCutForm() {
  editing=null;
  cutForm.hidden=true;
  byId("addCut").hidden=false;
  byId("exportMp4Btn").disabled=false;
  byId("exportCoverBtn").disabled=false;
}
function paintTrack(map,chosen=null) {
  const track=byId("cutTrack");
  track.replaceChildren();
  const span=map.end-map.start;
  if (span<=0) return;
  for(const cut of [...cuts.filter(c=>c!==editing),...(chosen?[chosen]:[])]) {
    if (cut.end<=map.start) continue;
    const node=document.createElement("span");
    const a=Math.max(cut.start,map.start);
    node.className=cut===chosen?"selected":cut.rate>1?"fast":"";
    node.style.left=100*(a-map.start)/span+"%";
    node.style.width=100*(cut.end-a)/span+"%";
    track.append(node);
  }
}
function describe(map) {
  const diff=state.totalDur-map.duration;
  const tail=diff>.005 ? "末帧定格 "+seconds(diff) : diff<-.005 ? "按音轨截去 "+seconds(-diff) : "音画等长";
  return "变速后 "+seconds(map.duration)+"　·　成片 "+seconds(state.totalDur)+"　·　"+tail;
}
function refreshCuts() {
  const map=state.plan;
  const loaded=map.spans.length>0;
  byId("cutControls").hidden=!loaded;
  byId("resetCuts").disabled=!cuts.length;
  byId("cutSummary").textContent=loaded?describe(map):"选好背景视频后，可给一段或多段画面设置倍速。";
  if(!loaded) return;
  byId("sourceBegin").textContent=seconds(map.start);
  byId("sourceEnd").textContent=seconds(map.end);
  const list=byId("cutList");
  list.replaceChildren();
  for (const cut of cuts) {
    const row=document.createElement("div");
    row.className="cut-row row spread";
    const desc=document.createElement("span");
    desc.textContent=cut.start.toFixed(2)+" – "+seconds(cut.end)+(cut.end<=map.start?"（起点前）":cut.start<map.start?"（部分生效）":"");
    const rate=document.createElement("strong");
    rate.textContent=cut.rate+"×";
    rate.className=cut.rate>1?"fast":"";
    const buttons=document.createElement("div");buttons.className="row";
    for(const [name,fn] of [["定位",()=>seekPreview(LyricEdit.outputAt(map,cut.start))],["编辑",()=>openCut(cut)],["删除",()=>applyCuts(cuts.filter(c=>c!==cut))]]) {
      const b=document.createElement("button");
      b.className="btn sm"; b.textContent=name;b.onclick=fn;
      b.disabled=!cutForm.hidden && name!=="定位";
      buttons.append(b);
    }
    row.append(desc,rate,buttons);list.append(row);
  }
  if (cutForm.hidden) paintTrack(map);
  else reviewCut();
}
function candidate() {
  return {start:byId("cutStart").valueAsNumber,end:byId("cutEnd").valueAsNumber,rate:byId("cutRate").valueAsNumber};
}
function newCuts(cut) {
  return [...cuts.filter(c=>c!==editing),cut].sort((a,b)=>a.start-b.start);
}
function reviewCut(field) {
  const c=candidate(), info=byId("cutInfo");
  const save=byId("saveCut");
  try {
    const next=LyricEdit.plan(state.videoStart,state.plan.end,newCuts(c));
    if (cutFields.some(([id])=>byId(id).validity.stepMismatch)) throw Error("请保留最多两位小数。");
    if (c.start<state.videoStart) throw Error("片段不能早于已选视频起点。");
    info.textContent="应用后 "+seconds(next.duration)+" · 此段 "+seconds((c.end-c.start)/c.rate);
    save.disabled=false;
    paintTrack(next,c);
  } catch (err) {
    info.textContent=err.message;
    save.disabled=true;
    paintTrack(state.plan);
  }
  info.classList.toggle("invalid",save.disabled);
  if (field==="cutStart" || field==="cutEnd") {
    const time=field==="cutStart"?c.start:c.end;
    if (Number.isFinite(time) && time>=state.videoStart && time<=state.plan.end) {
      if (isPlaying) togglePreviewPlay();
      clearInspection();
      inspection={hint:"原视频 "+seconds(time),sample:{time:0,timeline:[],title:"",original:"",cover:""}};
      srcVideo.currentTime=Math.min(time,state.plan.end-.001);
      renderPreviewFrame();
    }
  }
}
function openCut(cut) {
  if (isPlaying) togglePreviewPlay();
  const map=state.plan;
  let left=map.start, right=map.end;
  if (!cut) {
    const parts=map.spans.filter(s=>!cuts.some(c=>c.end>s.from && c.start<s.to));
    const cursor=LyricEdit.frameAt(map,currentTime).time;
    const free=parts.find(s=>s.from<=cursor && s.to>cursor)
        || parts.sort((a,b)=>(b.to-b.from)-(a.to-a.from))[0];
    if (!free) {
      byId("cutSummary").textContent="可用画面已全部分段，请编辑或删除已有片段。";
      return;
    }
    left=free.from;right=free.to;
  }
  editing=cut;
  cutForm.hidden=false;
  byId("addCut").hidden=true;
  byId("exportMp4Btn").disabled=byId("exportCoverBtn").disabled=true;
  const values=cut?[Math.max(cut.start,map.start),cut.end,cut.rate]:[left,left+(right-left)/2,.5];
  cutFields.forEach(([number,slider],i)=>{
    const input=byId(number), range=byId(slider);
    if(i!==2) {
      input.min=range.min=map.start;
      input.max=range.max=Math.floor(map.end*100)/100;
    }
    input.value=range.value=Math.min(Number(input.max),Number(values[i].toFixed(2)));
  });
  refreshCuts();
  reviewCut("cutStart");
}
function applyCuts(next) {
  if (isPlaying) togglePreviewPlay();
  cuts=next;
  closeCutForm();
  syncStateFromUI();
  seekPreview(currentTime);
}
for (const [number,slider] of cutFields) {
  const input=byId(number), range=byId(slider);
  input.oninput=()=>{range.value=input.value;reviewCut(number);};
  range.oninput=()=>{input.value=range.value;reviewCut(number);};
}
byId("addCut").onclick=()=>openCut(null);
byId("saveCut").onclick=()=>{
  const c=candidate();
  applyCuts(newCuts(c));
  seekPreview(LyricEdit.outputAt(state.plan,c.start));
};
byId("cancelCut").onclick=()=>applyCuts(cuts);
byId("resetCuts").onclick=()=>applyCuts([]);
refreshFontSelects();
const fontsReady=loadBuiltinFonts();
