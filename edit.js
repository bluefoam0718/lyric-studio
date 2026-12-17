// Source seconds are absolute. Output seconds always follow the unmodified audio.
(function(global){
  function plan(start, end, cuts) {
    const spans = [];
    let from = start, elapsed = 0;
    function append(to, rate) {
      if (to <= from) return;
      const duration = (to-from)/rate;
      spans.push({from,to,rate,at:elapsed,until:elapsed+duration});
      elapsed += duration;
      from = to;
    }
    let previous = 0;
    for (const c of [...cuts].sort((a,b)=>a.start-b.start)) {
      if (![c.start,c.end,c.rate].every(Number.isFinite) || c.start<0 || c.start>=c.end || c.end>end)
        throw Error("请在原视频范围内设置起止时间，结束要晚于开始。");
      if (c.rate<.25 || c.rate>4) throw Error("倍速须在 0.25 到 4 之间。");
      if (c.start<previous) throw Error("与已有片段重叠，请调整起止时间。");
      previous = c.end;
      append(c.start,1);
      append(c.end,c.rate);
    }
    append(end,1);
    return {spans,duration:elapsed,start,end};
  }
  function frameAt(map, time) {
    const t = Math.max(0,time);
    const part = map.spans.find(s=>t<s.until);
    const last = Math.max(map.start,map.end-.001);
    if (!part) return {time:last,rate:0};
    return {time:Math.min(last,part.from+(t-part.at)*part.rate),rate:part.rate};
  }
  function outputAt(map, source) {
    if (source<=map.start) return 0;
    const part = map.spans.find(s=>source<s.to);
    return part ? part.at+(source-part.from)/part.rate : map.duration;
  }
  function songName(manual, title, audio, video) {
    const stem = file => (file?.name||"").replace(/\.[^.]+$/u,"");
    for (const part of [manual,title,stem(audio),stem(video)]) {
      if (!part) continue;
      const clean = part.normalize("NFC").replace(/[<>:"/\\|?*\x00-\x1f]/gu,"").trim();
      // Bound both Windows character counts and UTF-8 byte length for sharing.
      let name = [...clean].slice(0,75).join("").replace(/[. ]+$/u,"");
      while (new TextEncoder().encode(name).length>240) name=[...name].slice(0,-1).join("");
      name = name.replace(/[. ]+$/u,"");
      if (!name) continue;
      if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu.test(name)) name="_"+name;
      return name;
    }
    return "lyric";
  }
  global.LyricEdit = {plan,frameAt,outputAt,songName};
})(window);
