import { Scene } from '../types';

export const MAX_AI_STUDIO_NARRATION_CHARS = 1500;

export type NarrationBatchFormat = 'paragraph' | 'lines';

export interface NarrationBatch {
  id: string;
  batchNumber: number;
  sceneIds: string[];
  sceneOrders: number[];
  scenes: Scene[];
  text: string;
  charCount: number;
  wordCount: number;
  format: NarrationBatchFormat;
  allScenesHaveAudio: boolean;
  completedAudioCount: number;
  estimatedDurationSec: number;
}

export interface BatchNarrationSummary {
  batches: NarrationBatch[];
  totalScenesConsidered: number;
  totalBatches: number;
  savedRequests: number;
  totalChars: number;
  maxCharsPerBatch: number;
}

export interface BuildNarrationBatchesOptions {
  maxChars?: number;
  format?: NarrationBatchFormat;
  onlyMissingAudio?: boolean;
}

/**
 * Menormalkan teks narasi per adegan dan memastikan ada tanda baca akhir kalimat
 * agar Google AI Studio memberi jeda napas alami saat membacakan gabungan adegan.
 */
export function cleanNarrationSegment(raw: string, ensureTerminalPunctuation = true): string {
  const collapsed = (raw || '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (!ensureTerminalPunctuation) return collapsed;
  if (/[.!?…:;]$/.test(collapsed)) return collapsed;
  return `${collapsed}.`;
}

/**
 * Memecah 1 adegan yang sangat panjang (> maxChars) menjadi beberapa sub-potongan
 * di batas kalimat atau kata agar batas keras <= 1500 karakter tidak pernah dilanggar.
 */
function splitOversizedSegment(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];

  const chunks: string[] = [];
  const sentences = text.split(/(?<=[.!?…])\s+/);
  let current = '';

  const pushWordSplit = (longSentence: string) => {
    const words = longSentence.split(/\s+/).filter(Boolean);
    let buf = '';
    for (const w of words) {
      if (w.length > maxChars) {
        if (buf) {
          chunks.push(buf.trim());
          buf = '';
        }
        for (let i = 0; i < w.length; i += maxChars) {
          chunks.push(w.slice(i, i + maxChars));
        }
        continue;
      }
      const next = buf ? `${buf} ${w}` : w;
      if (next.length > maxChars) {
        if (buf) chunks.push(buf.trim());
        buf = w;
      } else {
        buf = next;
      }
    }
    if (buf) chunks.push(buf.trim());
  };

  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s) continue;
    if (s.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      pushWordSplit(s);
      continue;
    }
    const candidate = current ? `${current} ${s}` : s;
    if (candidate.length > maxChars) {
      if (current) chunks.push(current.trim());
      current = s;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

/**
 * Menggabungkan narasi adegan secara berurutan ke dalam batch dengan batas KETAT <= 1500 karakter
 * (dijamin selalu <= maxChars, tidak pernah melebihi 1500 karakter).
 */
export function buildNarrationBatches(
  scenes: Scene[],
  options: BuildNarrationBatchesOptions = {}
): BatchNarrationSummary {
  const maxChars = Math.min(
    MAX_AI_STUDIO_NARRATION_CHARS,
    Math.max(200, Math.floor(options.maxChars ?? MAX_AI_STUDIO_NARRATION_CHARS))
  );
  const format: NarrationBatchFormat = options.format === 'lines' ? 'lines' : 'paragraph';
  const separator = format === 'lines' ? '\n' : ' ';
  const onlyMissingAudio = Boolean(options.onlyMissingAudio);

  const sortedScenes = [...(scenes || [])].sort((a, b) => a.order - b.order);
  const eligibleScenes = sortedScenes.filter((s) => {
    const clean = cleanNarrationSegment(s.narration, true);
    if (!clean) return false;
    if (onlyMissingAudio && s.audioStatus === 'complete' && s.audioAssetId) {
      return false;
    }
    return true;
  });

  if (eligibleScenes.length === 0) {
    return {
      batches: [],
      totalScenesConsidered: 0,
      totalBatches: 0,
      savedRequests: 0,
      totalChars: 0,
      maxCharsPerBatch: maxChars,
    };
  }

  interface Entry {
    scene: Scene;
    text: string;
  }

  const expandedEntries: Entry[] = [];
  for (const sc of eligibleScenes) {
    const clean = cleanNarrationSegment(sc.narration, true);
    const parts = splitOversizedSegment(clean, maxChars);
    for (const part of parts) {
      expandedEntries.push({ scene: sc, text: part });
    }
  }

  const batches: NarrationBatch[] = [];
  let currentEntries: Entry[] = [];
  let currentText = '';

  const flushBatch = () => {
    if (currentEntries.length === 0 || !currentText) return;
    const uniqueScenes: Scene[] = [];
    const seenIds = new Set<string>();
    for (const e of currentEntries) {
      if (!seenIds.has(e.scene.id)) {
        seenIds.add(e.scene.id);
        uniqueScenes.push(e.scene);
      }
    }

    const safeText = currentText.length > maxChars ? currentText.slice(0, maxChars).trimEnd() : currentText;
    const wordCount = safeText.split(/\s+/).filter(Boolean).length;
    const completedAudioCount = uniqueScenes.filter(
      (s) => s.audioStatus === 'complete' && Boolean(s.audioAssetId)
    ).length;

    const batchNumber = batches.length + 1;
    batches.push({
      id: `batch-${batchNumber}-${uniqueScenes.map((s) => s.order).join('-')}`,
      batchNumber,
      sceneIds: uniqueScenes.map((s) => s.id),
      sceneOrders: uniqueScenes.map((s) => s.order),
      scenes: uniqueScenes,
      text: safeText,
      charCount: safeText.length,
      wordCount,
      format,
      allScenesHaveAudio: uniqueScenes.length > 0 && completedAudioCount === uniqueScenes.length,
      completedAudioCount,
      estimatedDurationSec: Math.max(2, Math.round((wordCount / 2.35) * 10) / 10),
    });

    currentEntries = [];
    currentText = '';
  };

  for (const entry of expandedEntries) {
    const candidate = currentText ? `${currentText}${separator}${entry.text}` : entry.text;
    if (candidate.length <= maxChars) {
      currentEntries.push(entry);
      currentText = candidate;
    } else {
      flushBatch();
      currentEntries = [entry];
      currentText = entry.text;
    }
  }
  flushBatch();

  const totalChars = batches.reduce((acc, b) => acc + b.charCount, 0);
  return {
    batches,
    totalScenesConsidered: eligibleScenes.length,
    totalBatches: batches.length,
    savedRequests: Math.max(0, eligibleScenes.length - batches.length),
    totalChars,
    maxCharsPerBatch: maxChars,
  };
}
