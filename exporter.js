/**
 * 纯浏览器 WebCodecs + mp4-muxer 硬件加速导出引擎
 * 直出抖音标准 1080x1920 30fps H.264 High + AAC MP4，以及 1080x1920 独立封面 JPG
 */
(function (global) {
  function waitSeek(videoEl, targetSec) {
    return new Promise((resolve, reject) => {
      const clamped = Math.min(Math.max(0, videoEl.duration - 0.001), Math.max(0, targetSec));
      if (!videoEl.seeking && videoEl.readyState >= 2 && Math.abs(videoEl.currentTime-clamped) < .001) return resolve();
      const complete = () => {
        clearTimeout(timer);
        videoEl.removeEventListener("error", failed);
        videoEl.removeEventListener("seeked", complete);
        resolve();
      };
      const failed = () => { reject(new Error("读取视频帧失败，请尝试 H.264 MP4 素材。")); complete(); };
      const timer = setTimeout(failed, 15000);
      videoEl.addEventListener("error", failed);
      videoEl.addEventListener("seeked", complete);
      videoEl.currentTime = clamped;
    });
  }

  async function primingPackets(config) {
    // Some platform AAC encoders report a first timestamp of zero even
    // when they prepend silence. Measure the delay with a local impulse.
    if (typeof AudioDecoder === "undefined") return 0;
    let count = 0, peak = 0, peakAt = 0, failed = false;
    const error = () => { failed = true; };
    const decoder = new AudioDecoder({error, output(frame) {
      try {
        const plane = new Float32Array(frame.numberOfFrames);
        frame.copyTo(plane, {format:"f32-planar",planeIndex:0});
        for (let i=0; i<plane.length; i++) {
          if (Math.abs(plane[i]) > peak) {
            peak = Math.abs(plane[i]);
            peakAt = count + i;
          }
        }
        count += plane.length;
      } finally { frame.close(); }
    }});
    const encoder = new AudioEncoder({error, output(chunk, meta) {
      try {
        if (meta?.decoderConfig) decoder.configure(meta.decoderConfig);
        decoder.decode(chunk);
      } catch { failed = true; }
    }});
    try {
      encoder.configure(config);
      const samples = new Float32Array(8192);
      samples[1024] = samples[5120] = .9;
      const frame = new AudioData({format:"f32-planar",sampleRate:config.sampleRate,
        numberOfFrames:4096,numberOfChannels:2,timestamp:0,data:samples});
      encoder.encode(frame);
      frame.close();
      await encoder.flush();
      await decoder.flush();
      const delay = peakAt - 1024;
      return !failed && peak > .05 && delay > 0 && delay <= 4096 ? Math.floor(delay/1024) : 0;
    } catch { return 0; }
    finally {
      if (encoder.state !== "closed") encoder.close();
      if (decoder.state !== "closed") decoder.close();
    }
  }

  async function encodeAudioTrack(audioFileOrVideoFile, totalDur, videoStart, useVideoAudio, muxer) {
    if (typeof AudioEncoder === "undefined" || !(await AudioEncoder.isConfigSupported({
      codec: "mp4a.40.2", sampleRate: 44100, numberOfChannels: 2, bitrate: 192000
    })).supported) throw new Error("当前浏览器没有可用的 AAC 编码器，请使用桌面版 Chrome 或 Edge。");
    const buf = await audioFileOrVideoFile.arrayBuffer();
    const actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 });
    let audioBuf;
    try {
      audioBuf = await actx.decodeAudioData(buf);
    } finally {
      await actx.close();
    }

    const sampleRate = audioBuf.sampleRate;
    const numberOfChannels = 2;
    const startSample = useVideoAudio ? Math.floor(videoStart * sampleRate) : 0;
    const maxSamples = Math.min(audioBuf.length - startSample, Math.ceil(totalDur * sampleRate));
    if (maxSamples <= 0) throw new Error("没有可用音轨，请另选音频。");

    const config = {codec: "mp4a.40.2", sampleRate, numberOfChannels, bitrate: 192000};
    let skip = await primingPackets(config);
    let audioError, audioChunks = 0, initialMeta;
    const limit = Math.ceil(maxSamples / 1024);
    const aEncoder = new AudioEncoder({
      output(chunk, meta) {
        if (meta?.decoderConfig) initialMeta = meta;
        if (skip > 0) { skip--; return; }
        if (audioChunks >= limit || audioError) return;
        try {
          muxer.addAudioChunk(chunk, audioChunks === 0 ? initialMeta || meta : meta);
          audioChunks++;
        } catch (err) { audioError = err; }
      },
      error: e => {audioError=e;},
    });
    try {
    aEncoder.configure(config);
    const chunkFrames = 1024;
    for (let offset = 0; offset < maxSamples; offset += chunkFrames) {
      const len = Math.min(chunkFrames, maxSamples - offset);
      // AudioData f32-planar: 先放左声道 len 样本，再放右声道 len 样本
      const data = new Float32Array(len * numberOfChannels);
      for (let ch = 0; ch < numberOfChannels; ch++) {
        const src = audioBuf.getChannelData(Math.min(ch, audioBuf.numberOfChannels - 1));
        data.set(src.subarray(startSample + offset, startSample + offset + len), ch * len);
      }
      const ad = new AudioData({
        format: "f32-planar",
        sampleRate,
        numberOfFrames: len,
        numberOfChannels,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data,
      });
      aEncoder.encode(ad);
      ad.close();
      // Flushing mid-stream can insert another encoder delay.
      while (aEncoder.encodeQueueSize > 32 && !audioError) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      if (audioError) throw audioError;
    }
    await aEncoder.flush();
    } finally { if (aEncoder.state !== "closed") aEncoder.close(); }
    if (audioError) throw audioError;
    if (!audioChunks) throw new Error("未编码出音轨，请更换音频格式。");
    return true;
  }

  async function exportCoverJpg(state) {
    const W = 1080, H = 1920;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    if (state.videoEl && state.videoEl.src) {
      state.videoEl.pause();
      await waitSeek(state.videoEl, global.LyricEdit.frameAt(state.plan, .25).time);
    }
    global.LyricRenderer.drawFrame(ctx, W, H, 0.25, state, { coverOnly: true });

    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.94);
    });
  }

  async function exportMp4(state, audioFile, videoFile, onProgress) {
    if (typeof VideoEncoder === "undefined" || typeof Mp4Muxer === "undefined") {
      throw new Error("当前浏览器不支持 WebCodecs 硬件编码，请使用最新版 Chrome 或 Edge 浏览器！");
    }

    const W = 1080, H = 1920, FPS = 30;
    const totalDur = state.totalDur;
    const totalFrames = Math.ceil(totalDur * FPS);
    const hasAudioSource = !!(audioFile || videoFile);

    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: "avc", width: W, height: H },
      audio: hasAudioSource ? { codec: "aac", numberOfChannels: 2, sampleRate: 44100 } : undefined,
      fastStart: "in-memory",
      firstTimestampBehavior: "offset",
    });

    if (onProgress) onProgress(2, "正在编码 AAC 音轨...");
    if (hasAudioSource) {
      try {
        await encodeAudioTrack(audioFile || videoFile, totalDur, state.videoStart || 0, !audioFile, muxer);
      } catch (e) {
        throw new Error("声音编码失败，请确认素材有声或改用独立音频。" + e.message);
      }
    }

    const vidEl = state.videoEl;
    vidEl?.pause();
    const hasVideo = !!(videoFile && vidEl && state.plan.spans.length);
    let reader = hasVideo && global.LyricFrames ? global.LyricFrames.create(videoFile,vidEl,state.plan.start) : null;
    let mode = hasVideo ? "高速导出" : "直接绘制";
    let videoError;
    const vEncoder = new VideoEncoder({
      output(chunk,meta) {
        try { muxer.addVideoChunk(chunk,meta); }
        catch (e) { videoError=e; }
      },
      error: e => { videoError = e; },
    });
    try {
      vEncoder.configure({
        codec: "avc1.640028", width: W, height: H, bitrate: 6_000_000, framerate: FPS,
      });
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      for (let i = 0; i < totalFrames; i++) {
        const t = i / FPS;
        if (videoError) throw videoError;
        if (hasVideo) {
          const targetTime = global.LyricEdit.frameAt(state.plan,t).time;
          let sample = reader && await reader.read(targetTime);
          if (sample) {
            try {
              global.LyricRenderer.drawFrame(ctx,W,H,t,state,{sample});
            } catch (err) {
              // A GPU may accept a decoder configuration but reject a frame on draw.
              console.info("画面改用兼容模式",err.message);
              sample=null;
            }
          }
          if (!sample) {
            reader?.close();
            reader=null;
            mode="兼容导出";
            // Retry the same frame before encoding it, preserving all muxed timestamps.
            await waitSeek(vidEl,targetTime);
            global.LyricRenderer.drawFrame(ctx,W,H,t,state);
          }
        } else {
          global.LyricRenderer.drawFrame(ctx,W,H,t,state);
        }
        const frame = new VideoFrame(canvas, {
          timestamp: Math.round(t * 1_000_000),
          duration: Math.round((1 / FPS) * 1_000_000),
        });
        try { vEncoder.encode(frame, { keyFrame: i % 60 === 0 }); }
        finally { frame.close(); }
        // Resume as soon as the encoder frees a slot, instead of sleeping 15ms each time.
        while (vEncoder.encodeQueueSize > 8 && !videoError) {
          await new Promise(resolve => {
            const resume=()=>{
              clearTimeout(timer);
              vEncoder.removeEventListener("dequeue",resume);
              resolve();
            };
            const timer=setTimeout(resume,50);
            vEncoder.addEventListener("dequeue",resume,{once:true});
          });
        }
        if (i%5===0 && onProgress) {
          const pct=Math.min(98,Math.round(5+(i/totalFrames)*93));
          onProgress(pct,mode+" · 1080×1920 MP4（"+(i+1)+"/"+totalFrames+" 帧）",mode);
        }
      }
      if (onProgress) onProgress(99,"正在封装 MP4 文件...",mode);
      await vEncoder.flush();
    } finally {
      reader?.close();
      if (vEncoder.state !== "closed") vEncoder.close();
    }
    if (videoError) throw videoError;
    muxer.finalize();
    return new Blob([target.buffer], { type: "video/mp4" });
  }

  global.LyricExporter = {
    exportCoverJpg,
    exportMp4,
  };
})(window);
