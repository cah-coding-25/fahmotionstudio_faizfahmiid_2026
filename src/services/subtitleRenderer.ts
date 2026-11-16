import {
  SubtitleCue,
  SubtitleSettings,
  SubtitleStylePreset,
  SubtitleWord,
} from '../types';

export const SUBTITLE_STYLE_PRESETS: Record<
  SubtitleStylePreset,
  {
    label: string;
    description: string;
    patch: Partial<SubtitleSettings>;
  }
> = {
  viral: {
    label: 'Viral',
    description: 'Tebal, kontras tinggi, sorotan kata aktif kuning dengan efek pop dinamis.',
    patch: {
      stylePreset: 'viral',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: '800',
      fontSize: 44,
      color: '#FFFFFF',
      activeWordColor: '#FACC15',
      accentColor: '#FACC15',
      outlineColor: '#000000',
      outlineWidth: 5,
      bgColor: '#000000',
      bgOpacity: 0.35,
      shadowBlur: 12,
      shadowColor: 'rgba(0,0,0,0.85)',
      wordSpacing: 6,
      animation: 'pop',
    },
  },
  karaoke: {
    label: 'Karaoke',
    description: 'Sapuan warna progresif mengikuti ucap kata demi kata secara presisi.',
    patch: {
      stylePreset: 'karaoke',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: '700',
      fontSize: 40,
      color: '#E2E8F0',
      activeWordColor: '#38BDF8',
      accentColor: '#A855F7',
      outlineColor: '#0F172A',
      outlineWidth: 4,
      bgColor: '#090A10',
      bgOpacity: 0.65,
      shadowBlur: 8,
      shadowColor: 'rgba(0,0,0,0.7)',
      wordSpacing: 5,
      animation: 'fade',
    },
  },
  minimal: {
    label: 'Minimal',
    description: 'Tipis, bersih, dan tenang untuk video dokumenter atau edukasi modern.',
    patch: {
      stylePreset: 'minimal',
      fontFamily: 'DM Sans',
      fontWeight: '600',
      fontSize: 32,
      color: '#F8FAFC',
      activeWordColor: '#FFFFFF',
      accentColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 2,
      bgColor: '#000000',
      bgOpacity: 0.28,
      shadowBlur: 6,
      shadowColor: 'rgba(0,0,0,0.6)',
      wordSpacing: 3,
      animation: 'fade',
    },
  },
  neon: {
    label: 'Neon',
    description: 'Pendar cahaya elektrik bercahaya lembut dengan kata kunci menyala.',
    patch: {
      stylePreset: 'neon',
      fontFamily: 'Outfit',
      fontWeight: '800',
      fontSize: 42,
      color: '#F8FAFC',
      activeWordColor: '#22D3EE',
      accentColor: '#C084FC',
      outlineColor: '#0F172A',
      outlineWidth: 3,
      bgColor: '#090A10',
      bgOpacity: 0.45,
      shadowBlur: 20,
      shadowColor: '#22D3EE',
      wordSpacing: 5,
      animation: 'pop',
    },
  },
  clean: {
    label: 'Clean',
    description: 'Kotak latar sinematik klasik dengan keterbacaan maksimal di semua warna latar.',
    patch: {
      stylePreset: 'clean',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: '700',
      fontSize: 36,
      color: '#FFFFFF',
      activeWordColor: '#FFFFFF',
      accentColor: '#10B981',
      outlineColor: '#000000',
      outlineWidth: 2,
      bgColor: '#000000',
      bgOpacity: 0.78,
      shadowBlur: 0,
      shadowColor: 'rgba(0,0,0,0)',
      wordSpacing: 3,
      animation: 'none',
    },
  },
};

export function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '#000000').replace('#', '').trim();
  const clampedAlpha = Math.max(0, Math.min(1, alpha));
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
  }
  return `rgba(0, 0, 0, ${clampedAlpha})`;
}

export function normalizeSubtitleSettings(raw?: Partial<SubtitleSettings>): SubtitleSettings {
  return {
    enabled: raw?.enabled ?? true,
    fontFamily: raw?.fontFamily || 'Plus Jakarta Sans',
    fontSize: raw?.fontSize ?? 38,
    fontWeight: raw?.fontWeight || '700',
    color: raw?.color || '#FFFFFF',
    activeWordColor: raw?.activeWordColor || '#FACC15',
    accentColor: raw?.accentColor || '#A855F7',
    outlineColor: raw?.outlineColor || '#000000',
    outlineWidth: raw?.outlineWidth ?? 3,
    bgColor: raw?.bgColor || '#000000',
    bgOpacity: raw?.bgOpacity ?? 0.65,
    position: raw?.position || 'bottom',
    horizontalOffset: raw?.horizontalOffset ?? 0,
    verticalOffset:
      raw?.verticalOffset ??
      (raw?.position === 'top' ? 14 : raw?.position === 'middle' ? 50 : 85),
    wordSpacing: raw?.wordSpacing ?? 4,
    shadowBlur: raw?.shadowBlur ?? 6,
    shadowColor: raw?.shadowColor || 'rgba(0,0,0,0.8)',
    animation: raw?.animation || 'fade',
    wordSyncMode: raw?.wordSyncMode || 'line',
    stylePreset: raw?.stylePreset || 'clean',
    whisperModel: raw?.whisperModel || 'Xenova/whisper-tiny',
    language: raw?.language || 'auto',
    globalTimeShift: raw?.globalTimeShift ?? 0,
    wordsPerLinePreset: raw?.wordsPerLinePreset || '4-5',
    maxWordsPerLine: raw?.maxWordsPerLine ?? 5,
    maxCharsPerLine: raw?.maxCharsPerLine ?? 42,
    maxCueDuration: raw?.maxCueDuration ?? 4.5,
    minCueGap: raw?.minCueGap ?? 0.06,
    pauseThreshold: raw?.pauseThreshold ?? 0.45,
  };
}

interface PositionedToken {
  word: SubtitleWord;
  width: number;
  isActive: boolean;
  isSpoken: boolean;
  wordProgress: number;
  bubbleScale: number;
}

function deriveRenderWords(cue: SubtitleCue): SubtitleWord[] {
  if (cue.words && cue.words.length > 0) {
    return cue.words;
  }
  const tokens = cue.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalDur = Math.max(0.2, cue.endTime - cue.startTime);
  const totalChars = Math.max(
    1,
    tokens.reduce((acc, t) => acc + t.length, 0)
  );
  let cursor = cue.startTime;
  return tokens.map((tok, idx) => {
    const share = (tok.length / totalChars) * totalDur;
    const start = cursor;
    const end = idx === tokens.length - 1 ? cue.endTime : Math.min(cue.endTime, cursor + share);
    cursor = end;
    return {
      id: `${cue.id}-w-${idx}`,
      text: tok,
      start,
      end: Math.max(start + 0.05, end),
      index: idx,
      segmentId: cue.segmentId,
    };
  });
}

function wrapTokensIntoLines(
  ctx: CanvasRenderingContext2D,
  tokens: SubtitleWord[],
  maxWidth: number,
  spacePx: number
): SubtitleWord[][] {
  const lines: SubtitleWord[][] = [];
  let currentLine: SubtitleWord[] = [];
  let currentWidth = 0;

  for (const tok of tokens) {
    const wordW = ctx.measureText(tok.text).width;
    const nextW = currentLine.length === 0 ? wordW : currentWidth + spacePx + wordW;
    if (nextW <= maxWidth || currentLine.length === 0) {
      currentLine.push(tok);
      currentWidth = nextW;
    } else {
      lines.push(currentLine);
      currentLine = [tok];
      currentWidth = wordW;
    }
  }

  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  return lines.slice(0, 3);
}

/**
 * Shared canvas subtitle renderer used by Timeline Preview, Subtitle Modal Preview, and MP4 Render Engine.
 */
export function drawStyledSubtitle(
  ctx: CanvasRenderingContext2D,
  subtitles: { settings?: Partial<SubtitleSettings>; cues: SubtitleCue[] } | undefined,
  width: number,
  height: number,
  currentTime: number,
  isTrackMuted: boolean = false
) {
  if (!subtitles || isTrackMuted) return;
  const settings = normalizeSubtitleSettings(subtitles.settings);
  if (!settings.enabled) return;

  const cues = subtitles.cues || [];
  const activeCue = cues.find((c) => currentTime >= c.startTime && currentTime <= c.endTime);
  if (!activeCue || !activeCue.text?.trim()) return;

  const words = deriveRenderWords(activeCue);
  if (words.length === 0) return;

  const cueDuration = Math.max(0.1, activeCue.endTime - activeCue.startTime);
  const elapsedInCue = Math.max(0, currentTime - activeCue.startTime);
  const remainingInCue = Math.max(0, activeCue.endTime - currentTime);
  const wordSyncMode = settings.wordSyncMode || 'line';

  // Enter / exit animation factors
  let animAlpha = 1;
  let animScale = 1;
  let visibleWordRatio = 1;

  if (settings.animation === 'fade') {
    const fadeDur = Math.min(0.18, cueDuration * 0.25);
    const fadeIn = fadeDur > 0 ? Math.min(1, elapsedInCue / fadeDur) : 1;
    const fadeOut = fadeDur > 0 ? Math.min(1, remainingInCue / fadeDur) : 1;
    animAlpha = Math.max(0, Math.min(fadeIn, fadeOut));
  } else if (settings.animation === 'pop') {
    const popDur = Math.min(0.14, cueDuration * 0.22);
    const p = popDur > 0 ? Math.min(1, elapsedInCue / popDur) : 1;
    animScale = wordSyncMode === 'line' && p < 1 ? 0.88 + 0.14 * Math.sin(p * (Math.PI / 2)) : 1;
    const fadeOut = Math.min(1, remainingInCue / 0.1);
    animAlpha = Math.max(0, Math.min(1, p * 1.4, fadeOut));
  } else if (settings.animation === 'typewriter') {
    const revealDur = Math.max(0.12, cueDuration * 0.72);
    visibleWordRatio = Math.max(0.08, Math.min(1, elapsedInCue / revealDur));
  }

  ctx.save();
  ctx.globalAlpha = animAlpha;

  // Scale relative to 1080p short edge so 16:9, 9:16, and 1:1 previews match final MP4 proportionally
  const scaleFactor = Math.min(width, height) / 1080;
  const fontSize = Math.max(10, Math.round((settings.fontSize || 38) * scaleFactor));
  const fontWeight = settings.fontWeight || '700';
  const fontFamily = settings.fontFamily || 'Plus Jakarta Sans';
  ctx.font = `${fontWeight} ${fontSize}px "${fontFamily}", "Plus Jakarta Sans", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const baseSpaceW = ctx.measureText(' ').width;
  const extraWordSpacing = (settings.wordSpacing ?? 4) * scaleFactor;
  const spacePx = Math.max(baseSpaceW * 0.85, baseSpaceW + extraWordSpacing);

  const safeMarginX = Math.round(width * 0.06);
  const maxTextWidth = Math.max(120, width - safeMarginX * 2);

  // Pilih kata yang tampil berdasarkan mode ucapan per kata ("blub-blub") atau baris penuh
  let visibleWords: SubtitleWord[] = words;
  if (wordSyncMode === 'bubble-single') {
    const activeMatch = words.find((w) => currentTime >= w.start && currentTime <= w.end);
    let latestStarted = words[0];
    for (const w of words) {
      if (w.start <= currentTime) latestStarted = w;
    }
    visibleWords = [activeMatch || latestStarted];
  } else if (wordSyncMode === 'bubble-progressive') {
    const started = words.filter((w) => w.start <= currentTime);
    visibleWords = started.length > 0 ? started : [words[0]];
  } else if (settings.animation === 'typewriter') {
    const visibleCount = Math.max(1, Math.ceil(words.length * visibleWordRatio));
    visibleWords = words.slice(0, visibleCount);
  }

  const rawLines = wrapTokensIntoLines(ctx, visibleWords, maxTextWidth, spacePx);
  const lineHeight = Math.round(fontSize * 1.32);

  const lineTokenData: {
    tokens: PositionedToken[];
    totalWidth: number;
  }[] = rawLines.map((lineWords) => {
    const tokens: PositionedToken[] = lineWords.map((w) => {
      const tokenW = ctx.measureText(w.text).width;
      const isActive = currentTime >= w.start && currentTime <= w.end;
      const isSpoken = currentTime > w.end;
      const wordDur = Math.max(0.05, w.end - w.start);
      const wordProgress = isSpoken
        ? 1
        : isActive
          ? Math.max(0, Math.min(1, (currentTime - w.start) / wordDur))
          : 0;

      // Hitung efek pantulan "blub-blub" per kata saat kata diucapkan
      let bubbleScale = 1;
      if (wordSyncMode === 'bubble-progressive' || wordSyncMode === 'bubble-single') {
        const popAge = Math.max(0, currentTime - w.start);
        if (currentTime >= w.start && popAge < 0.24) {
          const p = popAge / 0.24;
          bubbleScale = 0.65 + 0.52 * Math.sin(p * Math.PI * 0.72);
        } else if (isActive) {
          bubbleScale = 1.07;
        }
      } else if (settings.animation === 'pop' && isActive) {
        const popAge = Math.max(0, currentTime - w.start);
        if (popAge < 0.16) {
          bubbleScale = 1 + 0.12 * Math.sin((popAge / 0.16) * Math.PI);
        } else {
          bubbleScale = 1.05;
        }
      }

      return {
        word: w,
        width: tokenW,
        isActive,
        isSpoken,
        wordProgress,
        bubbleScale,
      };
    });
    const totalWidth =
      tokens.reduce((sum, t) => sum + t.width, 0) +
      Math.max(0, tokens.length - 1) * spacePx;
    return { tokens, totalWidth };
  });

  const maxLineWidth = Math.max(40, ...lineTokenData.map((l) => l.totalWidth));
  const totalTextHeight = lineTokenData.length * lineHeight;
  const padX = Math.round(24 * scaleFactor);
  const padY = Math.round(13 * scaleFactor);
  const boxW = Math.min(width - 16, maxLineWidth + padX * 2);
  const boxH = totalTextHeight + padY * 2;

  // Position calculation + strict bounds clamping
  const horizontalPct = (settings.horizontalOffset ?? 0) / 100;
  let anchorX = width / 2 + horizontalPct * width;
  const minCenterX = boxW / 2 + 8;
  const maxCenterX = width - boxW / 2 - 8;
  anchorX = Math.max(minCenterX, Math.min(maxCenterX, anchorX));

  const verticalPct =
    typeof settings.verticalOffset === 'number'
      ? settings.verticalOffset
      : settings.position === 'top'
        ? 14
        : settings.position === 'middle'
          ? 50
          : 85;
  let anchorY = (verticalPct / 100) * height;
  const minCenterY = boxH / 2 + 8;
  const maxCenterY = height - boxH / 2 - 8;
  anchorY = Math.max(minCenterY, Math.min(maxCenterY, anchorY));

  ctx.translate(anchorX, anchorY);
  if (animScale !== 1) {
    ctx.scale(animScale, animScale);
  }

  // Background box
  if ((settings.bgOpacity ?? 0) > 0.01 && settings.bgColor) {
    ctx.fillStyle = hexToRgba(settings.bgColor, settings.bgOpacity);
    ctx.beginPath();
    ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, Math.round(12 * scaleFactor));
    ctx.fill();
  }

  const preset = settings.stylePreset || 'clean';
  const strokeW = Math.max(0, (settings.outlineWidth ?? 0) * 2 * scaleFactor);
  const shadowBlur = Math.max(0, (settings.shadowBlur ?? 0) * scaleFactor);
  const shadowColor = settings.shadowColor || 'rgba(0,0,0,0.85)';

  const startY = -totalTextHeight / 2 + lineHeight / 2;

  lineTokenData.forEach((line, lineIdx) => {
    const ly = startY + lineIdx * lineHeight;
    let cursorX = -line.totalWidth / 2;

    line.tokens.forEach((tok) => {
      const wordCenterX = cursorX + tok.width / 2;
      const isBubbleMode =
        wordSyncMode === 'bubble-progressive' || wordSyncMode === 'bubble-single';

      // Sorotan pill di belakang kata aktif (aktif untuk preset Viral atau mode Blub-Blub)
      if ((preset === 'viral' || isBubbleMode) && tok.isActive) {
        ctx.save();
        ctx.fillStyle = hexToRgba(settings.accentColor || '#A855F7', isBubbleMode ? 0.35 : 0.25);
        const hPad = Math.round(7 * scaleFactor);
        const vPad = Math.round(4 * scaleFactor);
        ctx.beginPath();
        ctx.roundRect(
          cursorX - hPad,
          ly - fontSize * 0.58 - vPad,
          tok.width + hPad * 2,
          fontSize * 1.16 + vPad * 2,
          Math.round(9 * scaleFactor)
        );
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(wordCenterX, ly);
      if (tok.bubbleScale !== 1) {
        ctx.scale(tok.bubbleScale, tok.bubbleScale);
      } else if (preset === 'viral' && tok.isActive) {
        ctx.scale(1.07, 1.07);
      }

      if (shadowBlur > 0) {
        ctx.shadowBlur = preset === 'neon' && tok.isActive ? shadowBlur * 1.5 : shadowBlur;
        ctx.shadowColor =
          preset === 'neon' && tok.isActive
            ? settings.activeWordColor || '#22D3EE'
            : shadowColor;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = preset === 'neon' ? 0 : Math.round(2 * scaleFactor);
      }

      const drawX = -tok.width / 2;
      if (strokeW > 0 && settings.outlineColor) {
        ctx.lineWidth = strokeW;
        ctx.strokeStyle = settings.outlineColor;
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeText(tok.word.text, drawX, 0);
      }

      // Base text color
      let fill = settings.color || '#FFFFFF';
      if ((preset === 'viral' || isBubbleMode) && tok.isActive) {
        fill = settings.activeWordColor || '#FACC15';
      } else if (preset === 'neon' && tok.isActive) {
        fill = settings.activeWordColor || '#22D3EE';
      } else if (preset === 'karaoke' && tok.isSpoken) {
        fill = settings.activeWordColor || '#38BDF8';
      }

      ctx.fillStyle = fill;
      ctx.fillText(tok.word.text, drawX, 0);

      // Karaoke progressive horizontal wipe clip on active word
      if (preset === 'karaoke' && tok.isActive && tok.wordProgress > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(drawX, -fontSize, tok.width * tok.wordProgress, fontSize * 2);
        ctx.clip();
        ctx.fillStyle = settings.activeWordColor || '#38BDF8';
        ctx.fillText(tok.word.text, drawX, 0);
        ctx.restore();
      }

      ctx.restore();
      cursorX += tok.width + spacePx;
    });
  });

  ctx.restore();
}
