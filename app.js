/**
 * 纯网页歌词视频生成器 · 交互控制与 60fps 实时预览
 */
const BUILTIN_FONTS = [
  { family: "MaShanZheng", label: "马善政楷书（燃系默认）", file: "fonts/MaShanZheng.ttf", bgScale: 1.15, fgScale: 1.18, gap: 0.84, role: "emotion" },
  { family: "TsangerZhouke", label: "仓耳周珂正大榜书（雄浑厚重）", file: "fonts/TsangerZhoukeZhengdabangshu.ttf", bgScale: 1.15, fgScale: 1.15, gap: 0.86, role: "emotion" },
  { family: "ZhiMangXing", label: "钟齐志莽行书（行草）", file: "fonts/ZhiMangXing.ttf", bgScale: 1.15, fgScale: 1.15, gap: 0.86, role: "emotion" },
  { family: "NotoSerifSemiBold", label: "思源宋体 SemiBold（港风默认）", file: "fonts/NotoSerifCJKsc-SemiBold.otf", bgScale: 1.15, fgScale: 1.15, gap: 0.88, role: "hk" },
];

const fontRegistry = [...BUILTIN_FONTS];
const previewCanvas = document.getElementById("previewCanvas");
const previewCtx = previewCanvas.getContext("2d");
const srcVideo = document.getElementById("srcVideo");
const srcAudio = document.getElementById("srcAudio");

let videoFile = null;
let audioFile = null;
let parsedLrcEntries = [];
let globalOffset = 0;
let isPlaying = false;
let beats = [], analysisId = 0;
const beatCheck = document.getElementById("beatCheck");
const beatNote = document.getElementById("beatNote");
async function analyseBeats() {
  const id = ++analysisId, source = audioFile || videoFile;
  beats = [];
  beatNote.textContent = "";
  syncStateFromUI();
  renderPreviewFrame();
  if (!beatCheck.checked || !source) return;
  beatNote.textContent = "正在本机分析鼓点…";
  try {
    const ctx = new OfflineAudioContext(1, 1, 22050);
    const data = await ctx.decodeAudioData(await source.arrayBuffer());
    if (id !== analysisId) return;
    beats = LyricRenderer.detectBeats(data.getChannelData(0), data.sampleRate);
    beatNote.textContent = "检测到 " + beats.length + " 个候选鼓点，首字固定，其余最多微调 40 毫秒。";
    syncStateFromUI();
    renderPreviewFrame();
  } catch {
    if (id === analysisId) beatNote.textContent = "无法分析鼓点，保留原有逐字节奏。";
  }
}
beatCheck.onchange = analyseBeats;
let isCoverPreview = false, inspection = null;
let manualTitle = "", cuts = [];
const titleBox = document.getElementById("titleInput");
const draftTitleBox = document.getElementById("draftTitle");
for (const box of [titleBox,draftTitleBox]) {
  box.addEventListener("input",()=>{
    manualTitle = box.value.trim();
    const other = box===titleBox ? draftTitleBox : titleBox;
    other.value = manualTitle || LyricRenderer.parseLrc(document.getElementById(other===titleBox?"lrcInput":"draft").value).meta.title;
    inspection = null;
    syncStateFromUI();
    renderPreviewFrame();
  });
}
let currentTime = 0;
let lastRafTs = 0, previewRequest = 0;

const state = {
  styleMode: "emotion_big",
  title: "",
  original: "",
  cover: "",
  grade: true,
  toTraditional: false,
  videoStart: 0,
  totalDur: 15,
  videoEl: srcVideo,
  fontBgObj: fontRegistry[0],
  fontFgObj: fontRegistry[0],
  fontTitleObj: fontRegistry[3],
  timeline: [],
  sizes: {},
  plan: LyricEdit.plan(0,0,[]),
};

async function loadBuiltinFonts() {
  let ok = 0;
  for (const f of BUILTIN_FONTS) {
    try {
      const face = new FontFace(f.family, `url(${window.fontSources?.[f.file] || f.file})`);
      await face.load();
      document.fonts.add(face);
      ok++;
    } catch (e) {
      console.warn("字体加载失败:", f.file, e);
    }
  }
  refreshFontSelects();
  document.getElementById("fontTip").textContent = `已加载 ${ok} 款内置免费商用字体；也可选择本机字体。`;
  renderPreviewFrame();
}

function refreshFontSelects(selectCustomBg, selectCustomFg) {
  const prevBg = selectCustomBg || document.getElementById("fontBgSel").value || "MaShanZheng";
  const prevFg = selectCustomFg || document.getElementById("fontFgSel").value || (state.styleMode === "hk_minimal" ? "NotoSerifSemiBold" : "MaShanZheng");
  const prevTi = document.getElementById("fontTitleSel").value || "NotoSerifSemiBold";

  [
    ["fontBgSel", prevBg],
    ["fontFgSel", prevFg],
    ["fontTitleSel", prevTi],
  ].forEach(([id, val]) => {
    const sel = document.getElementById(id);
    sel.innerHTML = "";
    for (const f of fontRegistry) {
      const opt = document.createElement("option");
      opt.value = f.family;
      opt.textContent = f.label;
      sel.appendChild(opt);
    }
    if ([...sel.options].some(o => o.value === val)) sel.value = val;
  });
  syncStateFromUI();
}

document.getElementById("customFontInput").addEventListener("change", async (e) => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  let lastEmotion = null, lastHk = null;
  for (const file of files) {
    const stem = file.name.replace(/\.[^.]+$/, "");
    const fam = "CustomFont_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    try {
      const buf = await file.arrayBuffer();
      const face = new FontFace(fam, buf);
      await face.load();
      document.fonts.add(face);
      const isHanyi = /汉仪|迪升|HYDiSheng/i.test(stem);
      const isGbTrad = /方正粗宋|粗雅宋|FZYaSong|港风繁体/i.test(stem);
      const isHk = isGbTrad || /宋|明|Serif/i.test(stem);
      const entry = {
        family: fam,
        label: `${stem}（💻 已加载本地字体）`,
        bgScale: isHanyi ? 1.50 : 1.16,
        fgScale: isHanyi ? 1.45 : 1.16,
        gap: isHanyi ? 0.72 : 0.86,
        isGbTrad,
        role: isHk ? "hk" : "emotion",
      };
      fontRegistry.unshift(entry);
      if (isHk) lastHk = fam; else lastEmotion = fam;
    } catch (err) {
      alert(`字体 ${file.name} 加载失败：${err.message}`);
    }
  }
  refreshFontSelects(
    lastEmotion || undefined,
    state.styleMode === "hk_minimal" ? (lastHk || lastEmotion || undefined) : (lastEmotion || undefined)
  );
  if (lastHk) {
    document.getElementById("fontTitleSel").value = lastHk;
    syncStateFromUI();
  }
  document.getElementById("fontTip").textContent = `✅ 已即时加载 ${files.length} 个自定义字体（仅本次打开有效）！`;
  renderPreviewFrame();
});

function setStyleMode(mode) {
  clearInspection();
  state.styleMode = mode;
  document.querySelectorAll("[data-size-mode]").forEach(row=>{
    row.hidden = row.dataset.sizeMode!==mode;
  });
  syncVideoToTime(currentTime);
  document.querySelectorAll(".style-opt").forEach(el => {
    el.classList.toggle("active", el.dataset.mode === mode);
  });
  const isHk = mode === "hk_minimal";
  document.getElementById("fontBgLabel").textContent = isHk ? "封面大字字体（与燃系封面一致）" : "铺底超大字 / 封面大字字体";
  document.getElementById("fontFgLabel").textContent = isHk ? "正片歌词字体（港风长宋推荐）" : "前景动态歌词字体";
  document.getElementById("gradeCheck").checked = !isHk;
  document.getElementById("beatWrap").hidden = beatNote.hidden = isHk;
  document.getElementById("tradWrap").style.display = isHk ? "flex" : "none";
  document.getElementById("tradCheck").checked = isHk;

  const fgSel = document.getElementById("fontFgSel");
  const pref = fontRegistry.find(f => f.role === (isHk ? "hk" : "emotion"));
  if (pref) fgSel.value = pref.family;

  syncStateFromUI();
  renderPreviewFrame();
}

function syncStateFromUI() {
  state.title = document.getElementById("titleInput").value.trim();
  state.original = document.getElementById("origInput").value.trim();
  state.cover = document.getElementById("coverInput").value.trim();
  state.grade = document.getElementById("gradeCheck").checked;
  state.toTraditional = document.getElementById("tradCheck").checked;
  state.fontBgObj = fontRegistry.find(f => f.family === document.getElementById("fontBgSel").value) || fontRegistry[0];
  state.fontFgObj = fontRegistry.find(f => f.family === document.getElementById("fontFgSel").value) || fontRegistry[0];
  state.fontTitleObj = fontRegistry.find(f => f.family === document.getElementById("fontTitleSel").value) || fontRegistry[0];

  // 计算总时长：有独立音频以音频为准，否则以底图视频可用时长或最后一句歌词为准
  let dur = 15;
  if (audioFile && srcAudio.duration && !isNaN(srcAudio.duration)) {
    dur = srcAudio.duration;
  } else if (videoFile && srcVideo.duration && !isNaN(srcVideo.duration)) {
    dur = Math.max(0, srcVideo.duration - state.videoStart);
  } else if (parsedLrcEntries.length) {
    dur = Math.max(10, parsedLrcEntries[parsedLrcEntries.length - 1].start + 4);
  }
  state.totalDur = dur;
  currentTime = Math.min(currentTime,dur);
  const videoDur = videoFile && Number.isFinite(srcVideo.duration) ? srcVideo.duration : 0;
  state.plan = LyricEdit.plan(state.videoStart,videoDur,videoDur ? cuts : []);
  refreshCuts();
  if (!document.getElementById("movie").hidden && (videoFile || audioFile)) {
    document.getElementById("sourceNote").textContent=(audioFile?"独立音频":"背景视频原声")+" · "+dur.toFixed(2)+" 秒";
  }
  document.getElementById("seekSlider").max = dur.toFixed(2);
  state.timeline = LyricRenderer.buildTimeline(parsedLrcEntries, dur, globalOffset, state.styleMode,
    audioFile ? beats : beats.map(t => t-state.videoStart));
}

function parseLrcInputBox(autoFillMeta) {
  const { meta, entries } = LyricRenderer.parseLrc(document.getElementById("lrcInput").value);
  parsedLrcEntries = entries;
  if (autoFillMeta) {
    if (!manualTitle) titleBox.value = meta.title;
    clearInspection();
    syncVideoToTime(currentTime);
    if (meta.artist && !document.getElementById("origInput").value.trim()) {
      document.getElementById("origInput").value = meta.artist;
    }
  }
  syncStateFromUI();
  renderPreviewFrame();
}

["titleInput", "origInput", "coverInput", "fontBgSel", "fontFgSel", "fontTitleSel", "gradeCheck", "tradCheck"].forEach(id => {
  document.getElementById(id).addEventListener("input", () => { syncStateFromUI(); renderPreviewFrame(); });
  document.getElementById(id).addEventListener("change", () => { syncStateFromUI(); renderPreviewFrame(); });
});

document.getElementById("lrcInput").addEventListener("input", () => parseLrcInputBox(true));
document.getElementById("lrcFileInput").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  document.getElementById("lrcInput").value = await f.text();
  e.target.value = "";
  resetOffset();
  parseLrcInputBox(true);
});

function addOffset(d) {
  globalOffset = +(globalOffset + d).toFixed(2);
  document.getElementById("offsetDisp").textContent = `${globalOffset >= 0 ? "+" : ""}${globalOffset.toFixed(2)}s`;
  syncStateFromUI();
  renderPreviewFrame();
}
function resetOffset() {
  globalOffset = 0;
  document.getElementById("offsetDisp").textContent = "0.00s";
  syncStateFromUI();
  renderPreviewFrame();
}

document.getElementById("videoInput").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (isPlaying) togglePreviewPlay();
  originalSound.removeAttribute("src");
  originalSound.load();
  clearInspection();
  cuts = [];
  closeCutForm();
  state.videoStart = 0;
  if (srcVideo.src) URL.revokeObjectURL(srcVideo.src);
  currentTime = 0;
  videoFile = f;
  if (!audioFile) analyseBeats();
  srcVideo.src = URL.createObjectURL(f);
  srcVideo.onloadedmetadata = () => {
    const dur = Math.max(0.1, srcVideo.duration || 10);
    const sl = document.getElementById("videoStartSlider");
    sl.max = Math.max(0,dur - 0.05).toFixed(2);
    sl.value = "0";
    state.videoStart = 0;
    document.getElementById("videoStartRow").style.display = "block";
    document.getElementById("videoStartDisp").textContent = "0.00s";
    srcVideo.currentTime = 0;
    syncStateFromUI();
  };
  srcVideo.onloadeddata = () => renderPreviewFrame();
  srcVideo.onseeked = () => { if (!isPlaying && !document.getElementById("movie").inert) renderPreviewFrame(); };
});

document.getElementById("videoStartSlider").addEventListener("input", (e) => {
  state.videoStart = parseFloat(e.target.value) || 0;
  document.getElementById("videoStartDisp").textContent = `${state.videoStart.toFixed(2)}s`;
  closeCutForm();
  clearInspection();
  if (!audioFile) currentTime = 0;
  syncStateFromUI();
  if (document.getElementById("movie").hidden) {
    if (srcVideo.readyState>=1) srcVideo.currentTime = state.videoStart;
  } else {
    seekPreview(currentTime);
  }
  renderPreviewFrame();
});

document.getElementById("audioInput").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (isPlaying) togglePreviewPlay();
  if (srcAudio.src) URL.revokeObjectURL(srcAudio.src);
  currentTime = 0;
  clearInspection();
  audioFile = f || null;
  analyseBeats();
  if (!f) {
    if (videoFile && srcVideo.readyState) srcVideo.currentTime=state.videoStart;
    srcAudio.removeAttribute("src");
    srcAudio.load();
    syncStateFromUI();
    renderPreviewFrame();
    return;
  }
  srcAudio.src = URL.createObjectURL(f);
  srcAudio.onloadedmetadata = () => {
    syncStateFromUI();
    if (!document.getElementById("movie").hidden) syncVideoToTime(0,true);
    renderPreviewFrame();
  };
});

// Keep a separate, normal-speed clock even when the sound comes from the video.
const originalSound = document.createElement("video");
originalSound.playsInline = true;
function previewClock() { return audioFile ? srcAudio : originalSound; }
// The two panes can share srcAudio. Restore each slider on playback and pane switches.
function bindVolume(id, getPlayer) {
  const slider = document.getElementById(id);
  const output = document.querySelector(`output[for="${id}"]`);
  function apply() {
    getPlayer().volume = slider.valueAsNumber / 100;
    output.value = slider.value + "%";
    slider.setAttribute("aria-valuetext", output.value);
  }
  slider.addEventListener("input", apply);
  return apply;
}
const applyPreviewVolume = bindVolume("previewVolume", previewClock);
function seekClock() {
  const clock = previewClock();
  if (clock.src) clock.currentTime = currentTime + (audioFile ? 0 : state.videoStart);
}
function syncVideoToTime(t, force=false) {
  if (!videoFile || !srcVideo.duration || !state.plan.spans.length) return;
  const frame = LyricEdit.frameAt(state.plan, isCoverPreview ? .25 : t);
  const running = isPlaying && frame.rate>0;
  if (!running) srcVideo.pause();
  srcVideo.muted = true;
  if (running && srcVideo.playbackRate!==frame.rate) {
    srcVideo.playbackRate = frame.rate;
    force = true;
  }
  if (Math.abs(srcVideo.currentTime-frame.time) > (running && !force ? .075 : .0005)) {
    srcVideo.currentTime = frame.time;
  }
  if (running && srcVideo.paused && !srcVideo.ended) srcVideo.play().catch(()=>{});
}

function renderPreviewFrame() {
  const hint = document.getElementById("previewHint");
  const sample = inspection?.sample;
  hint.textContent = inspection?.hint || (videoFile && currentTime>=state.plan.duration && !isCoverPreview ? "尾帧定格" : "");
  hint.hidden = !hint.textContent;
  LyricRenderer.drawFrame(previewCtx, previewCanvas.width, previewCanvas.height, sample?.time ?? currentTime,
    sample ? {...state,...sample} : state, {coverOnly:isCoverPreview});
  const fmt = s => {
    const cs = Math.round(s*100);
    return String(Math.floor(cs/6000)).padStart(2,"0")+":"+((cs%6000)/100).toFixed(2).padStart(5,"0");
  };
  document.getElementById("playTimeDisp").textContent = fmt(currentTime)+" / "+fmt(state.totalDur);
  document.getElementById("seekSlider").value = currentTime.toFixed(2);
}
function clearInspection(cover=false) {
  inspection = null;
  isCoverPreview = cover;
  document.getElementById("coverPrevBtn").setAttribute("aria-pressed",String(cover));
}
function toggleCoverPreview() {
  if (isPlaying) togglePreviewPlay();
  clearInspection(!isCoverPreview);
  syncVideoToTime(currentTime,true);
  renderPreviewFrame();
}
function seekPreview(t) {
  clearInspection();
  currentTime = Math.max(0,Math.min(t,state.totalDur));
  if (isPlaying) seekClock();
  syncVideoToTime(currentTime,true);
  renderPreviewFrame();
}
function togglePreviewPlay() {
  clearInspection();
  cancelAnimationFrame(previewRequest);
  isPlaying = !isPlaying;
  document.getElementById("playBtn").textContent = isPlaying ? "⏸ 暂停预览" : "▶ 播放预览";
  if (!isPlaying) {
    srcAudio.pause();
    originalSound.pause();
    srcVideo.pause();
    syncVideoToTime(currentTime,true);
    renderPreviewFrame();
    return;
  }
  if (currentTime >= state.totalDur-.005) currentTime = 0;
  if (audioFile || videoFile) {
    if (!audioFile && originalSound.src !== srcVideo.src) originalSound.src = srcVideo.src;
    const clock = previewClock();
    applyPreviewVolume();
    clock.playbackRate = 1;
    seekClock();
    clock.play().catch(err=>{
      if (!isPlaying || err.name==="AbortError") return;
      togglePreviewPlay();
      document.getElementById("exportStatus").textContent="无法播放音源，请检查素材或选择独立音频。";
    });
  }
  syncVideoToTime(currentTime,true);
  lastRafTs = performance.now();
  previewRequest = requestAnimationFrame(previewLoop);
}
function previewLoop(now) {
  if (!isPlaying) return;
  if (audioFile || videoFile) {
    const clock = previewClock();
    currentTime = clock.ended ? state.totalDur : Math.max(0,clock.currentTime - (audioFile ? 0 : state.videoStart));
  } else {
    currentTime += (now-lastRafTs)/1000;
  }
  lastRafTs = now;
  if (currentTime>=state.totalDur) {
    currentTime=state.totalDur;
    togglePreviewPlay();
    return;
  }
  syncVideoToTime(currentTime);
  renderPreviewFrame();
  previewRequest = requestAnimationFrame(previewLoop);
}
document.getElementById("seekSlider").oninput=e=>seekPreview(Number(e.target.value));

function triggerDownload(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function exportName(text=document.getElementById("lrcInput").value) {
  return LyricEdit.songName(manualTitle,LyricRenderer.parseLrc(text).meta.title,audioFile,videoFile);
}

function lockEditor(locked) {
  for (const el of document.querySelectorAll("header, #sources, #movie")) el.inert = locked;
}

async function runExportCover() {
  if (isPlaying) togglePreviewPlay();
  inspection=null;
  lockEditor(true);
  await fontsReady;
  syncStateFromUI();
  const status = document.getElementById("exportStatus");
  status.textContent = "正在生成 1080×1920 高清封面 JPG...";
  try {
    const blob = await LyricExporter.exportCoverJpg(state);
    const name = exportName() + ".jpg";
    triggerDownload(blob, name);
    status.textContent = `✅ 封面已导出：${name}`;
  } catch (e) {
    status.textContent = `❌ 导出封面失败：${e.message}`;
  } finally { lockEditor(false); syncVideoToTime(currentTime); }
}

async function runExportMp4() {
  if (!videoFile && !audioFile) {
    alert("请先至少上传底图视频或翻唱音频！");
    return;
  }
  if (isPlaying) togglePreviewPlay();
  clearInspection();
  syncStateFromUI();

  const btn = document.getElementById("exportMp4Btn");
  const bar = document.getElementById("progBar");
  const fill = document.getElementById("progFill");
  const status = document.getElementById("exportStatus");

  if ((videoFile && srcVideo.readyState < 2) || (audioFile && srcAudio.readyState < 2)) {
    status.textContent = "素材还没载入或浏览器无法解码，请先确认可以播放。"; return;
  }
  if (!state.timeline.some(row => row.start < state.totalDur)) {
    status.textContent = "请导入有效 LRC，确保至少一句在音源时长内。"; return;
  }
  lockEditor(true);
  btn.disabled = true;
  bar.style.display = "block";
  fill.style.width = "2%";
  status.textContent = "正在初始化硬件编码器...";

  try {
    await fontsReady;
    const started=performance.now();
    let engine="";
    const blob = await LyricExporter.exportMp4({...state}, audioFile, videoFile, (pct, msg, mode) => {
      if (mode) engine=mode;
      fill.style.width = `${pct}%`;
      status.textContent = msg;
    });
    const name = exportName() + ".mp4";
    triggerDownload(blob, name);
    fill.style.width = "100%";
    const elapsed=((performance.now()-started)/1000).toFixed(2);
    status.textContent = `✅ ${name} · ${engine} ${elapsed} 秒 · 1080×1920 30fps H.264/AAC`;
  } catch (e) {
    status.textContent = `❌ 导出失败：${e.message}`;
  } finally {
    lockEditor(false);
    syncVideoToTime(currentTime);
    btn.disabled = false;
  }
}


