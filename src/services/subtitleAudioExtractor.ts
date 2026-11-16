import { Project, Scene, SubtitleWord } from '../types';
import { storage } from './storage';

export const WHISPER_SAMPLE_RATE = 16000;
export const CHUNK_WINDOW_SECONDS = 28;
export const CHUNK_STRIDE_SECONDS = 24; // 4 seconds overlap

export interface AudioChunkSlice {
  index: number;
  startSec: number;
  endSec: number;
  samples: Float32Array;
}

export interface ExtractedAudioResult {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
  sourceLabel: string;
  sceneAudioCount?: number;
}

export interface TimelineAudioSlotInfo {
  scene: Scene;
  sceneIndex: number;
  start: number;
  end: number;
  dur: number;
  audioStart: number;
  expectedAudioDur: number;
}

export interface SceneAudioSlot16k {
  scene: Scene;
  sceneIndex: number;
  startSec: number;
  endSec: number;
  audioStartSec: number;
  audioDurationSec: number;
  samples: Float32Array;
  sampleRate: number;
  sourceLabel: string;
}

export interface ExtractedSceneSlotsResult {
  sceneSlots: SceneAudioSlot16k[];
  allSlots: TimelineAudioSlotInfo[];
  skippedScenes: Scene[];
  usedGlobalNarrationFallback: boolean;
}

/**
 * Computes exact timeline visual & narration audio start slots matching TimelineEditor and VideoRenderEngine.
 */
export function computeProjectTimelineAudioSlots(project: Project): TimelineAudioSlotInfo[] {
  const scenes = [...project.scenes].sort((a, b) => a.order - b.order);
  let cursor = 0;
  return scenes.map((sc, idx) => {
    const dur = Math.max(1.0, sc.syncMetadata?.imageDisplayDuration || sc.targetDuration || 6);
    const transDur = Math.min(dur * 0.4, sc.transitionDuration || 0.6);
    const overlap = idx < scenes.length - 1 && sc.transition === 'crossfade' ? transDur : 0;
    const start =
      typeof sc.syncMetadata?.customStartTime === 'number'
        ? Math.max(0, sc.syncMetadata.customStartTime)
        : cursor;
    const end = start + dur;
    cursor = Math.max(0, end - overlap);

    const introDelay = sc.syncMetadata?.introDelay ?? 0.2;
    const audioStart =
      typeof sc.syncMetadata?.customAudioStart === 'number'
        ? Math.max(0, sc.syncMetadata.customAudioStart)
        : start + introDelay;
    const expectedAudioDur = sc.actualAudioDuration && sc.actualAudioDuration > 0 ? sc.actualAudioDuration : dur;

    return {
      scene: sc,
      sceneIndex: idx,
      start,
      end,
      dur,
      audioStart,
      expectedAudioDur,
    };
  });
}

/**
 * Extracts isolated 16kHz mono Float32Array audio buffers per scene (either all scenes or selected sceneIds).
 * Falls back cleanly to slicing project.globalNarration if a scene does not have its own audio file.
 */
export async function extractSceneAudioSlots16k(
  project: Project,
  targetSceneIds?: string[]
): Promise<ExtractedSceneSlotsResult> {
  const allSlots = computeProjectTimelineAudioSlots(project);
  if (allSlots.length === 0) {
    throw new Error('Tidak ada adegan di timeline proyek untuk diekstrak audionya.');
  }

  const targetSet =
    targetSceneIds && targetSceneIds.length > 0 ? new Set(targetSceneIds) : null;
  const requestedSlots = targetSet
    ? allSlots.filter((s) => targetSet.has(s.scene.id))
    : allSlots;

  if (requestedSlots.length === 0) {
    throw new Error('Tidak ada adegan terpilih yang cocok di timeline proyek.');
  }

  const allAssets = await storage.getAssetsByProjectId(project.id);
  const assetById = new Map(allAssets.map((a) => [a.id, a]));

  const findSceneAudio = (scene: Scene) => {
    if (scene.audioAssetId && assetById.has(scene.audioAssetId)) {
      return assetById.get(scene.audioAssetId) || null;
    }
    const candidates = allAssets
      .filter((a) => a.sceneId === scene.id && a.type === 'audio')
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return candidates[0] || null;
  };

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();

  const sceneSlots: SceneAudioSlot16k[] = [];
  const skippedScenes: Scene[] = [];
  let decodedGlobalNarration: AudioBuffer | null = null;
  let usedGlobalNarrationFallback = false;

  const ensureGlobalNarrationDecoded = async (): Promise<AudioBuffer | null> => {
    if (decodedGlobalNarration) return decodedGlobalNarration;
    const gId = project.globalNarration?.assetId;
    if (!gId || !assetById.has(gId)) return null;
    const gAsset = assetById.get(gId);
    if (!gAsset) return null;
    let arrBuf: ArrayBuffer | null = null;
    if (gAsset.blob instanceof Blob && gAsset.blob.size > 0) {
      arrBuf = await gAsset.blob.arrayBuffer();
    } else if (gAsset.dataUrl) {
      const resp = await fetch(gAsset.dataUrl);
      arrBuf = await resp.arrayBuffer();
    }
    if (!arrBuf || arrBuf.byteLength < 64) return null;
    try {
      decodedGlobalNarration = await decodeCtx.decodeAudioData(arrBuf.slice(0));
      return decodedGlobalNarration;
    } catch {
      return null;
    }
  };

  try {
    for (const slot of requestedSlots) {
      const audioAsset = findSceneAudio(slot.scene);
      let decoded: AudioBuffer | null = null;
      let clipOffset = 0;
      let clipDur = slot.dur;
      let audioStartSec = slot.audioStart;

      if (audioAsset) {
        let arrBuf: ArrayBuffer | null = null;
        if (audioAsset.blob instanceof Blob && audioAsset.blob.size > 0) {
          arrBuf = await audioAsset.blob.arrayBuffer();
        } else if (audioAsset.dataUrl) {
          const resp = await fetch(audioAsset.dataUrl);
          arrBuf = await resp.arrayBuffer();
        }
        if (arrBuf && arrBuf.byteLength >= 64) {
          try {
            decoded = await decodeCtx.decodeAudioData(arrBuf.slice(0));
            clipOffset = 0;
            clipDur = Math.max(0.2, decoded.duration);
          } catch {
            decoded = null;
          }
        }
      }

      if (!decoded) {
        const globalBuf = await ensureGlobalNarrationDecoded();
        if (globalBuf) {
          const gStart = Math.max(0, project.globalNarration?.startTime ?? 0);
          const localOffset = slot.start - gStart;
          if (localOffset < globalBuf.duration && slot.end > gStart) {
            const safeOffset = Math.max(0, localOffset);
            const avail = Math.min(slot.dur, globalBuf.duration - safeOffset);
            if (avail > 0.2) {
              decoded = globalBuf;
              clipOffset = safeOffset;
              clipDur = avail;
              audioStartSec = Math.max(slot.start, gStart);
              usedGlobalNarrationFallback = true;
            }
          }
        }
      }

      if (!decoded || clipDur <= 0.15) {
        skippedScenes.push(slot.scene);
        continue;
      }

      const targetSamples = Math.max(
        WHISPER_SAMPLE_RATE,
        Math.ceil(clipDur * WHISPER_SAMPLE_RATE)
      );
      const offlineCtx = new OfflineAudioContext(1, targetSamples, WHISPER_SAMPLE_RATE);
      const src = offlineCtx.createBufferSource();
      src.buffer = decoded;
      src.connect(offlineCtx.destination);
      src.start(0, clipOffset, clipDur);
      const rendered = await offlineCtx.startRendering();
      const samples = new Float32Array(rendered.getChannelData(0));

      sceneSlots.push({
        scene: slot.scene,
        sceneIndex: slot.sceneIndex,
        startSec: slot.start,
        endSec: slot.end,
        audioStartSec,
        audioDurationSec: clipDur,
        samples,
        sampleRate: WHISPER_SAMPLE_RATE,
        sourceLabel: `Adegan #${slot.scene.order}: ${slot.scene.title}`,
      });
    }

    return {
      sceneSlots,
      allSlots,
      skippedScenes,
      usedGlobalNarrationFallback,
    };
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}

/**
 * Mixes all scene audio WAV/MP3 files from the project timeline into a single 16kHz mono Float32Array
 * aligned to the exact timeline slot timings used by the Timeline preview and VideoRenderEngine.
 */
export async function extractProjectTimelineAudio16k(
  project: Project
): Promise<ExtractedAudioResult> {
  const slots = computeProjectTimelineAudioSlots(project);
  if (slots.length === 0) {
    throw new Error('Tidak ada adegan di timeline proyek untuk diekstrak audionya.');
  }

  const maxAudioEnd = slots.reduce((m, s) => {
    return Math.max(m, s.scene.actualAudioDuration ? s.audioStart + s.scene.actualAudioDuration : 0);
  }, 0);
  const totalDuration = Math.max(slots[slots.length - 1]?.end || 0, maxAudioEnd, 1);
  const allAssets = await storage.getAssetsByProjectId(project.id);
  const assetById = new Map(allAssets.map((a) => [a.id, a]));

  const findSceneAudio = (scene: Scene) => {
    if (scene.audioAssetId && assetById.has(scene.audioAssetId)) {
      return assetById.get(scene.audioAssetId) || null;
    }
    const candidates = allAssets
      .filter((a) => a.sceneId === scene.id && a.type === 'audio')
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return candidates[0] || null;
  };

  const totalSamples = Math.max(
    WHISPER_SAMPLE_RATE,
    Math.ceil(totalDuration * WHISPER_SAMPLE_RATE)
  );
  const offlineCtx = new OfflineAudioContext(1, totalSamples, WHISPER_SAMPLE_RATE);

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();
  let sceneAudioCount = 0;

  try {
    if (project.globalNarration?.assetId && assetById.has(project.globalNarration.assetId)) {
      const globalAsset = assetById.get(project.globalNarration.assetId);
      if (globalAsset) {
        let arrBuf: ArrayBuffer | null = null;
        if (globalAsset.blob instanceof Blob && globalAsset.blob.size > 0) {
          arrBuf = await globalAsset.blob.arrayBuffer();
        } else if (globalAsset.dataUrl) {
          const resp = await fetch(globalAsset.dataUrl);
          arrBuf = await resp.arrayBuffer();
        }
        if (arrBuf && arrBuf.byteLength >= 64) {
          try {
            const decoded = await decodeCtx.decodeAudioData(arrBuf.slice(0));
            const src = offlineCtx.createBufferSource();
            src.buffer = decoded;
            const gStart = Math.max(0, project.globalNarration.startTime ?? 0);
            const playDur = Math.min(decoded.duration, Math.max(0.1, totalDuration - gStart));
            src.connect(offlineCtx.destination);
            src.start(gStart, 0, playDur);
            sceneAudioCount++;
          } catch {}
        }
      }
    }

    for (const slot of slots) {
      const audioAsset = findSceneAudio(slot.scene);
      if (!audioAsset) continue;

      let arrBuf: ArrayBuffer | null = null;
      if (audioAsset.blob instanceof Blob && audioAsset.blob.size > 0) {
        arrBuf = await audioAsset.blob.arrayBuffer();
      } else if (audioAsset.dataUrl) {
        const resp = await fetch(audioAsset.dataUrl);
        arrBuf = await resp.arrayBuffer();
      }
      if (!arrBuf || arrBuf.byteLength < 64) continue;

      try {
        const decoded = await decodeCtx.decodeAudioData(arrBuf.slice(0));
        const src = offlineCtx.createBufferSource();
        src.buffer = decoded;
        const introDelay = slot.scene.syncMetadata?.introDelay ?? 0.2;
        const startAt =
          typeof slot.scene.syncMetadata?.customAudioStart === 'number'
            ? Math.max(0, slot.scene.syncMetadata.customAudioStart)
            : slot.start + introDelay;
        if (startAt >= totalDuration) continue;
        const maxDur = Math.max(0.2, totalDuration - startAt);
        const playDur = Math.min(decoded.duration, maxDur);
        src.connect(offlineCtx.destination);
        src.start(startAt, 0, playDur);
        sceneAudioCount++;
      } catch {
        // Skip unreadable individual asset without crashing whole timeline
      }
    }

    if (sceneAudioCount === 0) {
      throw new Error(
        'Belum ada audio narasi (WAV/MP3) di adegan timeline proyek ini. Hasilkan atau unggah audio terlebih dahulu, atau pilih berkas video/audio lokal.'
      );
    }

    const rendered = await offlineCtx.startRendering();
    const samples = new Float32Array(rendered.getChannelData(0));
    return {
      samples,
      sampleRate: WHISPER_SAMPLE_RATE,
      duration: totalDuration,
      sourceLabel: `Audio Timeline (${sceneAudioCount} adegan)`,
      sceneAudioCount,
    };
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}

/**
 * Extracts and resamples audio from an uploaded File (MP4, WebM, WAV, MP3, M4A, etc.)
 * into mono 16,000 Hz Float32Array via Web Audio API.
 */
export async function extractFileAudio16k(file: File): Promise<ExtractedAudioResult> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Browser Anda tidak mendukung Web Audio API untuk ekstraksi audio.');
  }

  const audioCtx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      throw new Error('Berkas kosong atau tidak dapat dibaca.');
    }

    let decoded: AudioBuffer;
    try {
      decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    } catch {
      throw new Error(
        `Gagal mendekode trek audio dari "${file.name}". Pastikan berkas memiliki trek audio yang valid (MP4/WebM/WAV/MP3).`
      );
    }

    const duration = decoded.duration;
    if (!isFinite(duration) || duration <= 0.05) {
      throw new Error('Durasi audio terlalu pendek atau tidak valid.');
    }

    const targetSamples = Math.max(
      WHISPER_SAMPLE_RATE,
      Math.ceil(duration * WHISPER_SAMPLE_RATE)
    );
    const offlineCtx = new OfflineAudioContext(1, targetSamples, WHISPER_SAMPLE_RATE);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);

    const monoBuffer = await offlineCtx.startRendering();
    const samples = new Float32Array(monoBuffer.getChannelData(0));

    return {
      samples,
      sampleRate: WHISPER_SAMPLE_RATE,
      duration,
      sourceLabel: file.name,
    };
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

/**
 * Slices 16kHz mono Float32Array into 28-second overlapping chunks with 24-second stride (4s overlap).
 */
export function sliceAudioIntoChunks(
  samples: Float32Array,
  sampleRate: number = WHISPER_SAMPLE_RATE,
  windowSeconds: number = CHUNK_WINDOW_SECONDS,
  strideSeconds: number = CHUNK_STRIDE_SECONDS
): AudioChunkSlice[] {
  const totalSec = samples.length / sampleRate;
  if (totalSec <= windowSeconds) {
    return [
      {
        index: 0,
        startSec: 0,
        endSec: totalSec,
        samples,
      },
    ];
  }

  const chunks: AudioChunkSlice[] = [];
  const windowSamples = Math.round(windowSeconds * sampleRate);
  const strideSamples = Math.round(strideSeconds * sampleRate);
  let offset = 0;
  let index = 0;

  while (offset < samples.length) {
    const endOffset = Math.min(samples.length, offset + windowSamples);
    const slice = samples.slice(offset, endOffset);
    chunks.push({
      index,
      startSec: offset / sampleRate,
      endSec: endOffset / sampleRate,
      samples: slice,
    });
    if (endOffset >= samples.length) break;
    offset += strideSamples;
    index++;
  }

  return chunks;
}

export interface RawWhisperChunk {
  text: string;
  timestamp: [number | null, number | null];
}

function normalizeTokenForMatch(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
}

/**
 * Converts a Whisper chunk output (word-level or segment-level) into global timeline SubtitleWord[]
 * and cleanly deduplicates words inside the 4-second chunk overlap boundaries.
 */
export function normalizeAndMergeChunkWords(
  existingWords: SubtitleWord[],
  rawChunks: RawWhisperChunk[],
  fallbackText: string,
  chunkStartSec: number,
  chunkEndSec: number
): SubtitleWord[] {
  const chunkWords: SubtitleWord[] = [];
  const chunkDur = Math.max(0.2, chunkEndSec - chunkStartSec);

  const validRaw = (rawChunks || []).filter((c) => c && String(c.text || '').trim().length > 0);

  if (validRaw.length === 0 && fallbackText.trim()) {
    const tokens = fallbackText.trim().split(/\s+/).filter(Boolean);
    const step = chunkDur / Math.max(1, tokens.length);
    tokens.forEach((tok, idx) => {
      const start = Math.max(0, chunkStartSec + idx * step);
      const end = Math.max(start + 0.08, chunkStartSec + (idx + 1) * step);
      chunkWords.push({
        id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: tok,
        start,
        end,
        index: 0,
      });
    });
  } else {
    for (let i = 0; i < validRaw.length; i++) {
      const item = validRaw[i];
      const text = String(item.text || '').trim();
      if (!text) continue;

      const rawStart =
        Array.isArray(item.timestamp) && typeof item.timestamp[0] === 'number' && isFinite(item.timestamp[0])
          ? item.timestamp[0]
          : i === 0
            ? 0
            : (validRaw[i - 1]?.timestamp?.[1] ?? 0);
      const rawEnd =
        Array.isArray(item.timestamp) && typeof item.timestamp[1] === 'number' && isFinite(item.timestamp[1])
          ? item.timestamp[1]
          : rawStart + 0.35;

      const clampedRawStart = Math.max(0, Math.min(chunkDur - 0.06, rawStart));
      const clampedRawEnd = Math.min(chunkDur, Math.max(clampedRawStart + 0.06, rawEnd));
      const absStart = Math.max(chunkStartSec, chunkStartSec + clampedRawStart);
      const absEnd = Math.min(chunkEndSec, Math.max(absStart + 0.06, chunkStartSec + clampedRawEnd));

      // If chunk returned a multi-word segment instead of individual words, subdivide proportionally
      const subTokens = text.split(/\s+/).filter(Boolean);
      if (subTokens.length <= 1) {
        chunkWords.push({
          id: `w-${Math.random().toString(36).slice(2, 9)}`,
          text: subTokens[0] || text,
          start: absStart,
          end: absEnd,
          index: 0,
        });
      } else {
        const totalChars = Math.max(
          1,
          subTokens.reduce((acc, s) => acc + s.length, 0)
        );
        const segDur = Math.max(0.1 * subTokens.length, absEnd - absStart);
        let cur = absStart;
        subTokens.forEach((tok, idx) => {
          const sliceDur = (tok.length / totalChars) * segDur;
          const wStart = cur;
          const wEnd = idx === subTokens.length - 1 ? Math.max(wStart + 0.06, absEnd) : wStart + sliceDur;
          cur = wEnd;
          chunkWords.push({
            id: `w-${Math.random().toString(36).slice(2, 9)}`,
            text: tok,
            start: wStart,
            end: Math.max(wStart + 0.06, wEnd),
            index: 0,
          });
        });
      }
    }
  }

  // Deduplicate against tail of existingWords in the overlap window
  const merged = [...existingWords];
  if (merged.length === 0) {
    return repairWordTimeline(chunkWords);
  }

  const tailWindowStart = Math.max(0, chunkStartSec - 0.8);
  const existingTail = merged.filter((w) => w.end >= tailWindowStart);

  let skipCount = 0;
  if (existingTail.length > 0 && chunkWords.length > 0) {
    // Find longest overlap match or time-cutoff boundary
    const maxOverlapCheck = Math.min(existingTail.length, chunkWords.length, 16);
    for (let overlapLen = maxOverlapCheck; overlapLen >= 1; overlapLen--) {
      const tailSlice = existingTail.slice(-overlapLen);
      const headSlice = chunkWords.slice(0, overlapLen);
      let matches = 0;
      for (let j = 0; j < overlapLen; j++) {
        const a = normalizeTokenForMatch(tailSlice[j].text);
        const b = normalizeTokenForMatch(headSlice[j].text);
        const closeInTime = Math.abs(tailSlice[j].start - headSlice[j].start) < 1.8;
        if (a && a === b && closeInTime) matches++;
      }
      if (matches >= Math.ceil(overlapLen * 0.75)) {
        skipCount = overlapLen;
        break;
      }
    }

    if (skipCount === 0) {
      const lastExistingEnd = merged[merged.length - 1].end;
      const maxOverlapSkipCutoff = Math.min(lastExistingEnd - 0.15, chunkStartSec + 4.0);
      while (
        skipCount < chunkWords.length &&
        chunkWords[skipCount].start < maxOverlapSkipCutoff
      ) {
        skipCount++;
      }
    }
  }

  const toAppend = chunkWords.slice(skipCount);
  merged.push(...toAppend);
  return repairWordTimeline(merged);
}

/**
 * Ensures strictly non-negative, monotonic, non-overlapping timestamps and updates sequential word indexes.
 */
export function repairWordTimeline(words: SubtitleWord[]): SubtitleWord[] {
  const sorted = [...words]
    .filter((w) => w.text && w.text.trim().length > 0)
    .sort((a, b) => a.start - b.start);

  const repaired: SubtitleWord[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const prev = repaired[repaired.length - 1];
    let start = isFinite(sorted[i].start) ? Math.max(0, sorted[i].start) : prev ? prev.end + 0.02 : 0;
    if (prev && start < prev.end) {
      start = prev.end + 0.005;
    }
    let end = isFinite(sorted[i].end) ? sorted[i].end : start + 0.25;
    if (end <= start + 0.04) {
      end = start + 0.12;
    }
    repaired.push({
      ...sorted[i],
      text: sorted[i].text.trim(),
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      index: i,
    });
  }
  return repaired;
}
