// Export only. A bounded decoder queue feeds one current sample and one lookahead.
// Presentation times, not frame numbers, determine which image to use for VFR and retiming.
(function (global) {
  const timeoutMs = 8000;
  async function bounded(promise) {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error("等待解码超时")),timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }

  function create(file, video, start) {
    let input, iterator, current, next, ended=false, closed=false, previous=-Infinity;
    const lib=global.Mediabunny;
    function close() {
      if (closed) return;
      closed=true;
      current?.close();
      next?.close();
      current=next=null;
      iterator?.return().catch(()=>{});
      input?.dispose();
    }
    async function open() {
      input=new lib.Input({
        source:new lib.BlobSource(file,{maxCacheSize:8*1024*1024}),
        formats:[lib.MP4, lib.QTFF, lib.WEBM]
      });
      const tracks=await input.getVideoTracks();
      if (tracks.length!==1) throw Error("视频轨道不唯一");
      const track=tracks[0];
      const [supported,hdr,first,width,height]=await Promise.all([
        track.canDecode(),track.hasHighDynamicRange(),track.getFirstTimestamp(),
        track.getDisplayWidth(),track.getDisplayHeight()
      ]);
      // Let the browser's media player handle colour conversion or ambiguous edit lists.
      if (!supported || hdr || Math.abs(first)>.001 ||
          width!==video.videoWidth || height!==video.videoHeight) {
        throw Error("改用浏览器原生视频轨道");
      }
      if (!closed) iterator=new lib.VideoSampleSink(track).samples(start);
    }
    async function advance() {
      const result=await iterator.next();
      if (closed) {result.value?.close();return;}
      ended=result.done;
      next=result.value;
      if (!ended && (!Number.isFinite(next.timestamp) ||
          (current && next.timestamp<current.timestamp) ||
          next.displayWidth!==video.videoWidth || next.displayHeight!==video.videoHeight)) {
        throw Error("视频帧参数有变化");
      }
    }
    async function read(time) {
      if (closed || !lib || !global.VideoDecoder) return null;
      try {
        if (time<previous) throw Error("时间轴需要向前跳转");
        previous=time;
        if (!iterator) await bounded(open());
        if (!current) await bounded(advance());
        // Allow for the microsecond rounding of VideoFrame timestamps.
        while (next && next.timestamp<=time+.000001) {
          current?.close();
          current=next;
          next=null;
          if (!ended) await bounded(advance());
        }
        if (!current || (ended && time>current.timestamp+current.duration+.05))
          throw Error("没有对应的画面");
        return current;
      } catch (e) {
        close();
        console.info("已切换至兼容取帧",e.message);
        return null;
      }
    }
    return {read,close};
  }
  global.LyricFrames={create};
})(window);
