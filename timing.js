(() => {
  const $ = id => document.getElementById(id);
  const draft = $("draft"), cues = $("cues"), desk = $("desk");
  let rows = [], cursor = 0, stopping = null, meta = [], undo = [], playing = false;
  const cs = sec => Math.round(sec * 100);
  const fmt = n => [Math.floor(n / 6000), Math.floor(n / 100) % 60, n % 100]
    .map(v => String(v).padStart(2,"0")).join(":").replace(/:(\d\d)$/, ".$1");
  const say = text => $("note").textContent = text;
  const player = () => audioFile ? srcAudio : srcVideo;
  const applyTimingVolume = bindVolume("timingVolume", player);
  const base = () => audioFile ? 0 : state.videoStart;
  const position = () => Math.max(0,cs(player().currentTime - base()));
  const duration = () => Number.isFinite(player().duration) ? Math.max(0,cs(player().duration - base())) : 0;
  function seek(n) {
    if (duration()) player().currentTime = base() + Math.max(0,Math.min(n,duration())) / 100;
  }
  function pause() {
    playing = false;
    srcAudio.pause();
    srcVideo.pause();
    $("listen").textContent = "▶ 播放";
  }
  function switchPane(video) {
    if (isPlaying) togglePreviewPlay();
    pause();
    clearInspection();
    $("movie").hidden = !video;
    $("timing").hidden = video;
    $("videoTab").setAttribute("aria-pressed", String(video));
    $("lyricsTab").setAttribute("aria-pressed", String(!video));
    srcVideo.playbackRate = srcAudio.playbackRate = video ? 1 : Number($("speed").value);
    if (video) {
      applyPreviewVolume();
      currentTime = 0;
      if (videoFile) srcVideo.currentTime = state.videoStart;
      if (audioFile) srcAudio.currentTime = 0;
      syncStateFromUI();
      renderPreviewFrame();
    } else {
      applyTimingVolume();
      if (!audioFile && videoFile && srcVideo.readyState) srcVideo.currentTime = base() + currentTime;
      tick();
      draw();
    }
  }
  $("videoTab").onclick = () => switchPane(true);
  $("lyricsTab").onclick = () => switchPane(false);
  function tick() {
    const t = position(), max = duration();
    $("clock").textContent = fmt(t) + " / " + fmt(max);
    $("scrub").max = max / 100;
    $("scrub").value = t / 100;
    $("listen").disabled = $("rewind").disabled = $("scrub").disabled = !max;
    $("stamp").disabled = !max || cursor >= rows.length;
    $("finish").disabled = !max || !cursor;
    $("sourceNote").textContent = max ? (audioFile ? "独立音频" : "背景视频原声") + " · " + fmt(max) :
      "只做歌词时，选一条音频或视频即可。";
    const live = rows.findLastIndex(r => r.t != null && r.t <= t);
    const next = live >= 0 && (stopping == null || t < stopping) ? cues.children[live] : null;
    const prev = cues.querySelector(".live");
    if (prev !== next) {
      prev?.classList.remove("live");
      next?.classList.add("live");
      if (playing && (next && next.offsetTop >= 0) && cursor === rows.length) center(next);
    }
  }
  function center(node) {
    if (node) cues.scrollTop = node.offsetTop - cues.clientHeight * .36;
  }
  function draw() {
    cues.replaceChildren();
    rows.forEach((r,i) => {
      const button = document.createElement("button");
      button.className = "cue" + (i === cursor ? " active" : "");
      button.title = "定位并从这句重打";
      for (const [tag,text] of [["small",String(i+1).padStart(2,"0")],["time",r.t == null ? "—" : fmt(r.t)],["span",r.text]]) {
        const child = document.createElement(tag);
        child.textContent = text;
        button.append(child);
      }
      button.onclick = () => {
        pause();
        cursor = i;
        if (r.t != null) seek(r.t - 150);
        draw(); focusDesk();
      };
      cues.append(button);
    });
    if (!rows.length) {
      const hint = document.createElement("div");
      hint.className = "empty";
      hint.innerHTML = '<svg width="96" height="48" viewBox="0 0 96 48" aria-hidden="true"><path d="M6 21v6m9-14v22m9-17v12M33 9v30M42 4v40m9-30v20m9-16v12M69 8v32m9-26v20m9-14v8" stroke="#ce805d" stroke-width="4" stroke-linecap="round"/></svg>在歌词框粘贴片段<br>播放时，每唱一句按一次空格';
      cues.append(hint);
    }
    center(cues.children[cursor]);
    const done = rows.filter(r => r.t != null).length;
    $("counts").textContent = done + " / " + rows.length + " 句已标记" + (stopping == null ? "" : " · 结束 " + fmt(stopping));
    $("toVideo").disabled = $("saveLrc").disabled = !done;
    $("undo").disabled = !undo.length;
    tick();
  }
  function parse() {
    rows = []; meta = []; stopping = null;
    if (!manualTitle) $("draftTitle").value = LyricRenderer.parseLrc(draft.value).meta.title;
    for (const raw of draft.value.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (/^\[[a-z]+:.*\]$/i.test(line)) { meta.push(line); continue; }
      const parsed = LyricRenderer.parseLrc(line).entries;
      const blank = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]$/);
      if (blank) {stopping = cs(Number(blank[1])*60+Number(blank[2]));continue;}
      stopping = null;
      if (parsed.length) {
        for (const e of parsed) rows.push({t:cs(e.start),text:e.text});
        if (parsed.at(-1).end != null) stopping = cs(parsed.at(-1).end);
      } else rows.push({t:null,text:line});
    }
    if (rows.every(r=>r.t!=null)) rows.sort((a,b)=>a.t-b.t);
    cursor = rows.findIndex(r=>r.t==null);
    if (cursor === -1) cursor = rows.length;
    draw();
  }
  function textOf(lines) {
    const text = lines.map(r => (r.t == null ? "" : "[" + fmt(r.t) + "]") + r.text);
    if (stopping != null && lines.length && stopping > lines.at(-1).t) text.push("[" + fmt(stopping) + "]");
    return [...meta,...text].join("\n");
  }
  function snapshot() {
    undo.push({text:draft.value, cursor, t:position()});
    if (undo.length > 60) undo.shift();
  }
  function update(message) {
    draft.value = textOf(rows);
    draw();
    say(message);
  }
  function openDraft(text) {
    pause();
    snapshot();
    draft.value = text;
    parse();
    say("点击任意一行可从该句重打，或直接修改左侧时间码。");
  }
  draft.oninput = () => { undo = []; parse(); say("可直接改字、删行，点击歌词行可重新打点。"); };
  function focusDesk() { desk.focus({preventScroll:true}); }
  function stamp() {
    if ($("stamp").disabled) return;
    const t = position();
    if (t >= duration()) return say("请在音频结束前打点。");
    if (cursor && rows[cursor-1].t == null) return say("请从第一句未打点的歌词开始。");
    if (cursor && t <= rows[cursor-1].t) return say("打点时间要晚于上一句。");
    snapshot();
    rows[cursor++].t = t;
    if (stopping != null && t >= stopping) stopping = null;
    update(cursor === rows.length ? "已记录最后一句，唱完可点「在此结束」。" : "下一句 · " + rows[cursor].text);
    focusDesk();
  }
  $("stamp").onclick = stamp;
  $("finish").onclick = () => {
    const t = position();
    if (!cursor || rows[cursor-1].t == null || t <= rows[cursor-1].t) return say("请先打点，再播放至这一句的末尾。");
    snapshot(); pause(); rows = rows.slice(0,cursor); stopping = t;
    update("已保留前 " + cursor + " 句，可撤销或带入视频。");
  };
  $("undo").onclick = () => {
    const prev = undo.pop();
    if (!prev) return;
    draft.value = prev.text; parse(); cursor = prev.cursor;
    seek(prev.t-300); draw(); focusDesk(); say("已撤销并回退 3 秒。");
  };
  $("clearTimes").onclick = () => {
    snapshot(); rows.forEach(r=>r.t=null); cursor=0;stopping=null;
    update("已保留歌词，等待重新打点。");
  };
  function shift(delta) {
    if (!Number.isFinite(delta) || !rows.some(r=>r.t!=null)) return say("请先输入有效时间码和位移。");
    if (rows.some(r=>r.t!=null && r.t+delta<0)) return say("位移后起点早于 0 秒，请删掉未唱的前段再试。");
    snapshot(); rows.forEach(r=>{if (r.t!=null) r.t+=delta;});
    if(stopping!=null) stopping+=delta;
    update("已整体位移 " + (delta/100).toFixed(2) + " 秒。");
  }
  $("early").onclick = () => shift(-10);
  $("late").onclick = () => shift(10);
  $("shift").onclick = () => shift(cs($("delta").valueAsNumber));
  $("alignFirst").onclick = () => {
    if (!duration() || rows[0]?.t==null) return say("请先载入带时间码的歌词和音源。");
    shift(position()-rows[0].t);
  };
  $("listen").onclick = async () => {
    focusDesk();
    if (playing) return pause();
    const el = player();
    if (el.ended || el.currentTime < base()) seek(0);
    applyTimingVolume();
    el.muted = false;
    el.playbackRate = Number($("speed").value);
    try { await el.play(); playing = true; $("listen").textContent="Ⅱ 暂停"; }
    catch { pause(); say("无法播放，请换用浏览器可播放的音频或视频。"); }
  };
  $("speed").onchange = () => {player().playbackRate=Number($("speed").value); focusDesk();};
  $("scrub").oninput = () => seek(cs(Number($("scrub").value)));
  $("scrub").onchange = focusDesk;
  $("timingVolume").onpointerup = focusDesk;
  $("rewind").onclick = () => {seek(position()-300); focusDesk();};
  desk.onkeydown = e => {
    if (e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.target !== desk) return;
    if ([" ","Enter","Backspace"].includes(e.key)) {
      e.preventDefault();
      if (e.key==="Backspace") $("undo").click(); else stamp();
    }
  };
  for(const el of [srcAudio,srcVideo]) {
    for(const event of ["timeupdate","loadedmetadata","seeked","emptied"]) el.addEventListener(event,()=>{if (!$("timing").hidden) tick();});
    el.addEventListener("ended",()=>{if(playing && player()===el)pause();});
    el.addEventListener("error",()=>{$("sourceNote").textContent="无法解码素材，请尝试 H.264 视频或 WAV / MP3 音频。";});
  }
  for(const id of ["videoInput","audioInput"]) $(id).addEventListener("change",()=>{
    pause();
    $("removeAudio").hidden=!audioFile;
    tick();
  });
  $("removeAudio").onclick = () => {
    $("audioInput").value="";
    $("audioInput").dispatchEvent(new Event("change"));
  };
  $("loadLrc").onclick = ()=>$("draftFile").click();
  $("draftFile").onchange = async e=>{
    if(e.target.files[0]) openDraft(await e.target.files[0].text());
    e.target.value="";
  };
  function output() {
    const timed = rows.filter(r=>r.t!=null);
    if(!timed.length || timed.some((r,i)=>i && r.t<=timed[i-1].t)){
      say("请检查时间码，后一行要晚于前一行。");return;
    }
    if(stopping!=null && stopping<=timed.at(-1).t){say("末句结束点必须晚于歌词起点。");return;}
    say("共 "+timed.length+" 句，忽略未打点行。");
    const text = textOf(timed);
    if (!manualTitle) return text;
    return "[ti:" + manualTitle.replace(/[\[\]]/g,"") + "]\n" + text.replace(/^\[ti:.*?\]\n?/gim,"");
  }
  $("saveLrc").onclick = ()=>{
    const text=output();
    if (text) triggerDownload(new Blob([text.replace(/\n/g,"\r\n")+"\r\n"],{type:"text/plain;charset=utf-8"}),exportName(text)+".lrc");
  };
  $("toVideo").onclick = ()=>{
    const text=output();
    if(!text) return;
    $("lrcInput").value=text;
    resetOffset(); parseLrcInputBox(true); switchPane(true);
  };
  $("toTiming").onclick = ()=>{
    if (!$("lrcInput").value.trim()) return;
    openDraft($("lrcInput").value);
    if(globalOffset)shift(cs(globalOffset));
    switchPane(false);
  };
  parse();
})();
