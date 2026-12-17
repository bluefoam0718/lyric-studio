/**
 * 纯浏览器双模板歌词视频 Canvas 渲染引擎 (1080x1920 9:16)
 * 支持：
 *   1. emotion_big（情绪大字 · 燃系卡点）：双层血红铺底大字 + 橙白横竖动态 + 白色冲击波 + 电影暖暗调色
 *   2. hk_minimal （港风抒情 · 极简字幕）：底部居中港风长宋繁体白字 + 片头封面短暂停留 + 右上角常驻两行角标
 */
(function (global) {
  const TIME_RE = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
  const RANGE_RE = /^\s*\[\s*(\d+(?:\.\d+)?)s?\s*[-–—]\s*(\d+(?:\.\d+)?)s?\s*\]\s*(.+?)\s*$/;
  const STOP_CHARS = new Set("的了呢啊呀吧吗着过在是和与也就都把被让给这那我你他她它".split(""));

  function parseLrc(rawText) {
    const meta = { title: "", artist: "" };
    const entries = [];
    if (!rawText) return { meta, entries };

    for (const rawLn of rawText.replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const ln = rawLn.trim();
      if (!ln) continue;
      const tiM = ln.match(/^\[ti:([^\]]+)\]$/i);
      if (tiM) { meta.title = tiM[1].trim(); continue; }
      const arM = ln.match(/^\[ar:([^\]]+)\]$/i);
      if (arM) { meta.artist = arM[1].trim(); continue; }
      if (/^\[[a-zA-Z]+:[^\]]*\]$/.test(ln)) continue;

      // 兼容 "[1.79 - 6.01] 歌词" 格式
      const rm = ln.match(RANGE_RE);
      if (rm) {
        entries.push({ start: parseFloat(rm[1]), end: parseFloat(rm[2]), text: rm[3].trim() });
        continue;
      }

      TIME_RE.lastIndex = 0;
      const times = [];
      let m;
      while ((m = TIME_RE.exec(ln)) !== null) {
        times.push(parseInt(m[1], 10) * 60 + parseFloat(m[2]));
      }
      const txt = ln.replace(TIME_RE, "").trim();
      if (!txt && times.length && entries.length && times[0] > entries.at(-1).start) {
        entries.at(-1).end = times[0];
      }
      if (!txt || !times.length) continue;
      for (const t of times) {
        entries.push({ start: t, end: null, text: txt });
      }
    }

    entries.sort((a, b) => a.start - b.start);
    return { meta, entries };
  }

  function pickBgKeyword(text) {
    const clean = text.replace(/\s+/g, "");
    if (clean.length <= 4) return clean;
    const core = [...clean].filter(ch => !STOP_CHARS.has(ch)).join("");
    if (core.length >= 4) return core.slice(-4);
    if (core.length >= 2) return core.slice(-2);
    return clean.slice(-4);
  }

  function splitTwoLines(text) {
    const clean = text.trim();
    if (clean.includes(" ")) {
      const parts = clean.split(/\s+/).filter(Boolean);
      if (parts.length === 2) return parts;
    }
    if (clean.length <= 5) return [clean];
    const mid = Math.ceil(clean.length / 2);
    return [clean.slice(0, mid), clean.slice(mid)];
  }

  // Detect sudden increases in bass energy, with 10 ms time resolution.
  function detectBeats(samples, rate) {
    const hop = Math.round(rate * .01);
    const gain = 1 - Math.exp(-2 * Math.PI * 170 / rate);
    let low = 0, prev = 0, baseline = 0;
    const beats = [];
    for (let start = 0; start < samples.length; start += hop) {
      let sum = 0;
      for (let j=start; j<Math.min(start+hop,samples.length); j++) {
        low += gain * (samples[j] - low);
        sum += low * low;
      }
      const energy = Math.sqrt(sum / hop);
      const t = start / rate;
      if (energy > Math.max(.015, baseline*1.7, prev*1.4) &&
          (!beats.length || t - beats.at(-1) >= .10)) beats.push(t);
      baseline = baseline*.92 + energy*.08;
      prev = energy;
    }
    return beats;
  }

  function charTimes(item, beats) {
    const n = [...item.text.replace(/\s+/g, "")].length;
    const step = Math.min(.24, (item.end-item.start) / Math.max(1,n));
    const times = [item.start];
    for (let i=1; i<n; i++) {
      const ideal = item.start + step*i;
      const lower = times[i-1] + step*.5;
      const upper = Math.min(times[i-1]+.24, item.end-step*.5);
      let chosen = Math.min(ideal,upper), distance = .040001;
      for (const beat of beats) {
        if (beat > ideal+.04) break;
        if (beat >= lower && beat <= upper && Math.abs(beat-ideal)<distance) {
          chosen = beat;
          distance = Math.abs(beat-ideal);
        }
      }
      times.push(chosen);
    }
    return times;
  }

  /**
   * 将解析后的 LRC 条目结合全局位移、总时长和模板样式构建可渲染的时间轴片段。
   */
  function buildTimeline(entries, totalDur, offsetSec, styleMode, beats = []) {
    const items = entries
      .map(e => ({
        start: Math.max(0, +(e.start + offsetSec).toFixed(3)),
        rawEnd: e.end != null ? Math.max(0, +(e.end + offsetSec).toFixed(3)) : null,
        text: e.text,
      }))
      .filter(e => e.text);

    const gapPad = styleMode === "hk_minimal" ? 0.06 : 0.02;
    for (let i = 0; i < items.length; i++) {
      const cur = items[i];
      if (cur.rawEnd != null && cur.rawEnd > cur.start) {
        cur.end = cur.rawEnd;
      } else if (i + 1 < items.length) {
        const nxtSt = items[i + 1].start;
        cur.end = Math.max(cur.start, nxtSt - Math.min(gapPad, (nxtSt - cur.start) / 4));
      } else {
        cur.end = Math.max(cur.start + 1.5, totalDur || (cur.start + 3.0));
      }
      // 燃系模板元数据
      const plainLen = cur.text.replace(/\s+/g, "").length;
      cur.bg = pickBgKeyword(cur.text);
      cur.layout = styleMode === "emotion_big" && plainLen <= 5 && items[i-1]?.layout !== "v" ? "v" : "h";
      if (cur.layout === "v") cur.charTimes = charTimes(cur,beats);
      cur.accentColor = i % 2 === 0 ? "#EF8B2C" : "#A80E0E";
      cur.echo = (cur.layout === "v") || (i % 2 === 0);
      cur.lines = splitTwoLines(cur.text);
    }

    // 港风模式末句自然停留至视频结尾
    if (styleMode === "hk_minimal" && items.length && items.at(-1).rawEnd == null && totalDur > items.at(-1).end) {
      items[items.length - 1].end = totalDur;
    }
    return items;
  }

  function maybeTrad(text, fontObj, toTrad) {
    if (!text || !toTrad) return text;
    if (fontObj && fontObj.isGbTrad) return text; // GB 繁体字库直接喂简体，防缺字回退
    return global.toHKTrad ? global.toHKTrad(text) : text;
  }

  function buildCreditText(original, cover) {
    const orig = (original || "").trim();
    const cov = (cover || "").trim() || "我";
    if (!orig) return "";
    if (orig === "我" || orig === "白止" || orig.includes("白止")) return "原唱：我";
    return `原唱：${orig}  /  翻唱：${cov}`;
  }

  function buildBadgeLines(title, original, cover, toTrad) {
    const ti = (title || "").trim();
    const orig = (original || "").trim();
    const cov = (cover || "").trim() || "我";
    const conv = s => (toTrad && global.toHKTrad ? global.toHKTrad(s) : s);
    if (orig && (orig === "我" || orig === "白止" || orig.includes("白止"))) {
      return [conv(ti), conv("原唱：我")];
    }
    if (orig) {
      return [ti ? `${conv(ti)}-${conv(orig)}` : conv(orig), conv(`翻唱：${cov}`)];
    }
    if (ti) {
      return [conv(ti), conv(`翻唱：${cov}`)];
    }
    return ["", ""];
  }

  function drawCoverVideo(ctx, videoEl, W, H, grade, sample) {
    ctx.fillStyle = "#18120e";
    ctx.fillRect(0, 0, W, H);
    if (sample || (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth && videoEl.videoHeight)) {
      const vw = sample ? sample.displayWidth : videoEl.videoWidth;
      const vh = sample ? sample.displayHeight : videoEl.videoHeight;
      const scale = Math.max(W / vw, H / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      const dx = (W - dw) / 2;
      const dy = (H - dh) / 2;
      ctx.save();
      if (grade) {
        ctx.filter = "brightness(0.84) contrast(1.14) saturate(1.08) sepia(0.14)";
      }
      try {
        if (sample) sample.draw(ctx, dx, dy, dw, dh);
        else ctx.drawImage(videoEl, dx, dy, dw, dh);
      } finally { ctx.restore(); }
    }
    if (grade) {
      // 电影暖暗角
      const grad = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.25, W * 0.5, H * 0.5, H * 0.68);
      grad.addColorStop(0, "rgba(25, 10, 4, 0.05)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0.55)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawShadowedText(ctx, text, x, y, fill, shadowBlur, sx, sy, shadowAlpha) {
    ctx.save();
    ctx.shadowColor = `rgba(0, 0, 0, ${shadowAlpha})`;
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetX = sx;
    ctx.shadowOffsetY = sy;
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawTitleCard(ctx, W, H, t, tEnd, state, coverOnly) {
    const title = (state.title || "").trim();
    const credit = buildCreditText(state.original, state.cover);
    if (!title && !credit) return;

    let alpha = 1.0;
    if (!coverOnly) {
      if (t < 0.12) alpha = t / 0.12;
      else if (t > tEnd - 0.22) alpha = Math.max(0, (tEnd - t) / 0.22);
    }
    if (alpha <= 0.01) return;

    const s = Math.min(W / 1080, H / 1920);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (title) {
      const fBg = state.fontBgObj;
      const fit = Math.min(1.0, 3.6 / Math.max(1, title.length));
      const fs = Math.round(255 * s * (state.sizes?.title ?? 1) * (fBg ? fBg.fgScale : 1.18) * fit);
      ctx.font = `400 ${fs}px "${fBg ? fBg.family : "sans-serif"}", serif`;
      drawShadowedText(ctx, title, W * 0.5, H * 0.49, "#F7F7F7", 14 * s, 6 * s, 8 * s, 0.72);
    }

    if (credit) {
      const fTi = state.fontTitleObj;
      const creditTxt = maybeTrad(credit, fTi, state.toTraditional);
      const fs = Math.round(40 * s * (state.sizes?.credit ?? 1));
      const weight = (fTi && fTi.isExtraLight) ? "600" : "500";
      ctx.font = `${weight} ${fs}px "${fTi ? fTi.family : "serif"}", serif`;
      drawShadowedText(ctx, creditTxt, W * 0.5, H * (0.60 + Math.max(0,(state.sizes?.title ?? 1)-1)*.08), "#F5F5F5", 6 * s, 2 * s, 3 * s, 0.75);
    }
    ctx.restore();
  }

  function drawHkMinimal(ctx, W, H, t, state, items, introEnd) {
    const s = Math.min(W / 1080, H / 1920);

    // 1. 右上角常驻两行角标（在片头封面淡出后顺滑淡入）
    if (t >= introEnd) {
      const [line1, line2] = buildBadgeLines(state.title, state.original, state.cover, state.toTraditional);
      if (line1 || line2) {
        const bAlpha = introEnd > 0 ? Math.min(1, (t - introEnd) / 0.22) : 1;
        ctx.save();
        ctx.globalAlpha = bAlpha;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const fs = Math.round(35 * s * (state.sizes?.badge ?? 1));
        ctx.font = `400 ${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
        const width = Math.max(ctx.measureText(line1).width,ctx.measureText(line2).width);
        const x = Math.max(W*.5,Math.min(W*.855,W*.975-width/2));
        if (line1) drawShadowedText(ctx, line1, x, H * 0.152, "#FFFFFF", 5 * s, 1 * s, 2 * s, 0.65);
        if (line2) drawShadowedText(ctx, line2, x, H * 0.152 + fs * 1.1, "#FFFFFF", 5 * s, 1 * s, 2 * s, 0.65);
        ctx.restore();
      }
    }

    // 2. 底部居中单行港风长宋白字
    const active = items.find(it => t >= it.start && t <= it.end);
    if (!active) return;

    const dt = t - active.start;
    const rem = active.end - t;
    let alpha = 1;
    if (dt < 0.055) alpha = dt / 0.055;
    else if (rem < 0.055) alpha = Math.max(0, rem / 0.055);

    const fFg = state.fontFgObj;
    const txt = maybeTrad(active.text, fFg, state.toTraditional);
    const fit = Math.min(1.0, 8.2 / Math.max(1, txt.length));
    const fs = Math.round(98 * s * fit * (state.sizes?.hk ?? 1));
    const isNoto = fFg && fFg.family.includes("NotoSerif");
    const weight = (fFg && fFg.isExtraLight) ? "600" : "500";

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(W * 0.5, H * 0.745);
    if (isNoto) ctx.scale(0.86, 1.10);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `${weight} ${fs}px "${fFg ? fFg.family : "serif"}", serif`;
    drawShadowedText(ctx, txt, 0, 0, "#FFFFFF", 10 * s, 2 * s, 3 * s, 0.70);
    ctx.restore();
  }

  function drawEmotionBig(ctx, W, H, t, state, items) {
    const active = items.find(it => t >= it.start && t <= it.end);
    if (!active) return;

    const s = Math.min(W / 1080, H / 1920);
    const dt = Math.max(0, t - active.start);
    const dur = Math.max(0.2, active.end - active.start);
    const rem = active.end - t;
    const fadeOut = rem < 0.07 ? Math.max(0, rem / 0.07) : 1;

    const fBg = state.fontBgObj;
    const fFg = state.fontFgObj;

    // --- Layer 0: 深血红铺底超大书法字（出画框 + 纵深拉伸 + 弹性砸入） ---
    const bgChars = [...active.bg];
    if (bgChars.length) {
      let bgAlpha = 0.90 * fadeOut;
      let scX = 1.0, scY = 1.24;
      if (dt < 0.085) {
        const p = dt / 0.085;
        bgAlpha *= p;
        scX = 1.18 - 0.20 * p;
        scY = (1.18 - 0.20 * p) * 1.24;
      } else if (dt < 0.15) {
        const p = (dt - 0.085) / 0.065;
        scX = 0.98 + 0.02 * p;
        scY = (0.98 + 0.02 * p) * 1.24;
      } else {
        const p = Math.min(1, (dt - 0.15) / dur);
        scX = 1.0 + 0.06 * p;
        scY = (1.0 + 0.06 * p) * 1.24;
      }

      const bgScale = (fBg ? fBg.bgScale : 1.15) * (state.sizes?.background ?? 1);
      let placements = [];
      if (bgChars.length === 4) {
        const fs = Math.round(920 * s * bgScale);
        const coords = [[0.16, 0.19], [0.84, 0.19], [0.16, 0.81], [0.84, 0.81]];
        placements = bgChars.map((ch, i) => [ch, W * coords[i][0], H * coords[i][1], fs]);
      } else {
        const n = bgChars.length;
        const fs = Math.round((n === 1 ? 1020 : n === 2 ? 920 : 660) * s * bgScale);
        const ys = n === 1 ? [0.5] : n === 2 ? [0.29, 0.71] : [0.20, 0.50, 0.80];
        placements = bgChars.map((ch, i) => [ch, W * 0.5, H * ys[i], fs]);
      }

      ctx.save();
      ctx.globalAlpha = bgAlpha;
      ctx.fillStyle = "#660707";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const [ch, px, py, fs] of placements) {
        ctx.save();
        ctx.translate(px, py);
        ctx.scale(scX, scY);
        ctx.font = `400 ${fs}px "${fBg ? fBg.family : "serif"}", serif`;
        ctx.fillText(ch, 0, 0);
        ctx.restore();
      }
      ctx.restore();
    }

    // --- Layer 1 & 2: 前景动态歌词 ---
    const fgScale = fFg ? fFg.fgScale : 1.18;
    const fgFont = fFg ? fFg.family : "serif";

    if (active.layout === "v") {
      const chars = [...active.text.replace(/\s+/g, "")];
      const fs = Math.round(148 * s * fgScale * (state.sizes?.vertical ?? 1) * (chars.length <= 4 ? 1.15 : 1.02));
      const stepY = fs * 0.84;
      const y0 = H * 0.49 - (stepY * (chars.length - 1)) / 2;


      for (let i = 0; i < chars.length; i++) {
        const cDt = t - active.charTimes[i];
        if (cDt < 0) continue;
        let sc = 1.0, a = fadeOut;
        if (cDt < 0.045) {
          const p = cDt / 0.045;
          sc = 1.48 - 0.53 * p;
          a *= p;
        } else if (cDt < 0.105) {
          const p = (cDt - 0.045) / 0.06;
          sc = 0.95 + 0.05 * p;
        }
        const py = y0 + i * stepY;

        // 白色冲击波扩散
        if (active.echo && cDt < 0.22) {
          const ep = cDt / 0.22;
          ctx.save();
          ctx.globalAlpha = (1 - ep) * 0.55;
          ctx.translate(W * 0.5, py);
          ctx.scale(1.05 + 0.53 * ep, 1.05 + 0.53 * ep);
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.font = `400 ${fs}px "${fgFont}", serif`;
          ctx.fillStyle = "#F5F5F5";
          ctx.fillText(chars[i], 0, 0);
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(W * 0.5, py);
        ctx.scale(sc, sc);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `400 ${fs}px "${fgFont}", serif`;
        drawShadowedText(ctx, chars[i], 0, 0, active.accentColor, 10 * s, 4.5 * s, 5.5 * s, 0.72);
        ctx.restore();
      }
    } else {
      const lines = active.lines;
      const maxLen = Math.max(...lines.map(l => l.length));
      const fit = Math.min(1.0, 7.6 / Math.max(1, maxLen));
      const fs = Math.round(154 * s * fgScale * fit * (state.sizes?.horizontal ?? 1));
      const gap = fs * (fFg ? fFg.gap : 0.84);
      const y0 = H * 0.49 - (gap * (lines.length - 1)) / 2;
      const stagger = Math.min(0.16, (dur * 0.28) / Math.max(1, lines.length));

      for (let i = 0; i < lines.length; i++) {
        const lDt = dt - i * stagger;
        if (lDt < 0) continue;
        let sc = 1.0, a = fadeOut;
        if (lDt < 0.045) {
          const p = lDt / 0.045;
          sc = 1.38 - 0.42 * p;
          a *= p;
        } else if (lDt < 0.105) {
          const p = (lDt - 0.045) / 0.06;
          sc = 0.96 + 0.04 * p;
        }
        const py = y0 + i * gap;
        const col = (i === lines.length - 1 && lines.length > 1) ? "#EF8B2C" : "#F7F7F7";

        if (active.echo && lDt < 0.22) {
          const ep = lDt / 0.22;
          ctx.save();
          ctx.globalAlpha = (1 - ep) * 0.48;
          ctx.translate(W * 0.5, py);
          ctx.scale(1.05 + 0.50 * ep, 1.05 + 0.50 * ep);
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.font = `400 ${fs}px "${fgFont}", serif`;
          ctx.fillStyle = "#F5F5F5";
          ctx.fillText(lines[i], 0, 0);
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(W * 0.5, py);
        ctx.scale(sc, sc);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `400 ${fs}px "${fgFont}", serif`;
        drawShadowedText(ctx, lines[i], 0, 0, col, 10 * s, 4.5 * s, 5.5 * s, 0.72);
        ctx.restore();
      }
    }
  }

  /**
   * 绘制单帧（预览与导出 MP4 / 封面 JPG 100% 共用此函数，确保像素级所见即所得）
   */
  function drawFrame(ctx, W, H, t, state, opts) {
    const coverOnly = !!(opts && opts.coverOnly);
    const items = state.timeline || [];
    drawCoverVideo(ctx, state.videoEl, W, H, state.grade, opts?.sample);

    const firstSt = items.length ? items[0].start : 1.5;
    const introEnd = firstSt >= 0.6 ? Math.min(firstSt - 0.08, 2.8) : 0;

    if (coverOnly) {
      drawTitleCard(ctx, W, H, 0.5, 2.0, state, true);
      return;
    }

    if (introEnd > 0 && t < introEnd) {
      drawTitleCard(ctx, W, H, t, introEnd, state, false);
    }

    if (state.styleMode === "hk_minimal") {
      drawHkMinimal(ctx, W, H, t, state, items, introEnd);
    } else {
      drawEmotionBig(ctx, W, H, t, state, items);
    }
  }

  global.LyricRenderer = {
    detectBeats,
    parseLrc,
    buildTimeline,
    drawFrame,
  };
})(window);
