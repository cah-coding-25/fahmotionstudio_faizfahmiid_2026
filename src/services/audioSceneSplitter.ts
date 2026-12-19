import { Asset, Project, Scene, SubtitleWhisperModel, SubtitleWord } from '../types';
import { storage } from './storage';
import { SyncEngine } from './syncEngine';
import { folderSyncService } from './folderSyncService';
import { readBlobAsDataUrl } from './folderImporter';
import { SubtitleTranscriptionSession, TranscriptionProgress } from './subtitleEngine';
import { WHISPER_SAMPLE_RATE } from './subtitleAudioExtractor';

export interface SplitSceneBoundary {
  sceneId: string;
  sceneOrder: number;
  sceneTitle: string;
  narration: string;
  startSec: number;
  endSec: number;
  matchedTranscript: string;
  confidence: 'high' | 'medium' | 'estimated';
}

export interface SplitSceneAudioClip extends SplitSceneBoundary {
  durationSec: number;
  wavBlob: Blob;
  dataUrl: string;
  filename: string;
}

export interface SplitAudioSessionResult {
  sourceFilename: string;
  totalDurationSec: number;
  whisperText: string;
  whisperWords: SubtitleWord[];
  audioBuffer: AudioBuffer;
  clips: SplitSceneAudioClip[];
}

export interface AudioSplitProgress {
  phase: 'decoding' | 'loading_model' | 'transcribing' | 'aligning' | 'slicing' | 'complete';
  message: string;
  pct: number;
}

function normalizeToken(tok: string): string {
  return (tok || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
}

function tokenizeNormalized(text: string): string[] {
  return (text || '')
    .split(/\s+/)
    .map(normalizeToken)
    .filter(Boolean);
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  const prev = new Array<number>(bl + 1);
  const curr = new Array<number>(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= bl; j++) prev[j] = curr[j];
  }
  return prev[bl];
}

function scoreTokenPair(expectedTok: string, asrTok: string): number {
  if (!expectedTok || !asrTok) return -1;
  if (expectedTok === asrTok) return 4;
  if (
    expectedTok.length >= 4 &&
    asrTok.length >= 4 &&
    (expectedTok.startsWith(asrTok) || asrTok.startsWith(expectedTok))
  ) {
    return 2.2;
  }
  const maxLen = Math.max(expectedTok.length, asrTok.length);
  if (maxLen >= 4) {
    const dist = editDistance(expectedTok, asrTok);
    if (dist === 1) return 2.0;
    if (maxLen >= 7 && dist === 2) return 1.2;
  }
  return -1.5;
}

/**
 * Mengkodekan irisan [startSec, endSec] dari AudioBuffer menjadi file RIFF/WAVE PCM 16-bit asli
 * dengan ramp fade-in / fade-out 5ms agar bebas bunyi klik saat dipotong.
 */
export function sliceAudioBufferToWavBlob(
  audioBuffer: AudioBuffer,
  startSec: number,
  endSec: number
): { blob: Blob; durationSec: number } {
  const sampleRate = audioBuffer.sampleRate || 24000;
  const numChannels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels || 1));
  const totalFrames = audioBuffer.length;

  const safeStartSec = Math.max(0, Math.min(audioBuffer.duration - 0.1, startSec));
  const safeEndSec = Math.max(safeStartSec + 0.15, Math.min(audioBuffer.duration, endSec));

  const startFrame = Math.max(0, Math.floor(safeStartSec * sampleRate));
  const endFrame = Math.min(totalFrames, Math.ceil(safeEndSec * sampleRate));
  const frameCount = Math.max(Math.floor(sampleRate * 0.15), endFrame - startFrame);
  const actualCount = Math.min(frameCount, totalFrames - startFrame);

  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = actualCount * blockAlign;
  const wavBuf = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuf);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(off + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  const fadeFrames = Math.min(Math.floor(sampleRate * 0.006), Math.floor(actualCount / 4));
  let offset = 44;

  for (let i = 0; i < actualCount; i++) {
    let gain = 1;
    if (fadeFrames > 0) {
      if (i < fadeFrames) gain = i / fadeFrames;
      else if (i >= actualCount - fadeFrames) gain = (actualCount - 1 - i) / fadeFrames;
    }
    const srcIdx = startFrame + i;
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, (channels[c][srcIdx] || 0) * gain));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  const durationSec = Math.round((actualCount / sampleRate) * 100) / 100;
  return {
    blob: new Blob([wavBuf], { type: 'audio/wav' }),
    durationSec,
  };
}

/**
 * Mencari titik lembah hening (RMS paling senyap) di sekitar kandidat waktu potong
 * agar pemotongan antarkalimat tidak pernah memotong suku kata.
 */
function findQuietestSilenceCut(
  audioBuffer: AudioBuffer,
  windowStartSec: number,
  windowEndSec: number,
  preferredSec: number
): number {
  const sr = audioBuffer.sampleRate || 24000;
  const ch0 = audioBuffer.getChannelData(0);
  const startSec = Math.max(0, windowStartSec);
  const endSec = Math.min(audioBuffer.duration, Math.max(startSec + 0.02, windowEndSec));

  const frameSec = 0.01; // 10ms frame resolution
  const frameLen = Math.max(32, Math.floor(sr * frameSec));
  const firstFrame = Math.floor(startSec / frameSec);
  const lastFrame = Math.max(firstFrame, Math.floor(endSec / frameSec) - 1);

  if (lastFrame <= firstFrame) {
    return Math.round(preferredSec * 1000) / 1000;
  }

  const energies: number[] = [];
  for (let f = firstFrame; f <= lastFrame; f++) {
    const sIdx = f * frameLen;
    const eIdx = Math.min(ch0.length, sIdx + frameLen);
    if (eIdx <= sIdx) {
      energies.push(0);
      continue;
    }
    let sumSq = 0;
    for (let i = sIdx; i < eIdx; i++) {
      const v = ch0[i];
      sumSq += v * v;
    }
    energies.push(Math.sqrt(sumSq / (eIdx - sIdx)));
  }

  // Smooth over 3 frames and add slight bias towards center / preferred cut
  let bestFrameIdx = 0;
  let bestScore = Infinity;
  const totalSpan = Math.max(0.05, endSec - startSec);

  for (let idx = 0; idx < energies.length; idx++) {
    const prevE = idx > 0 ? energies[idx - 1] : energies[idx];
    const nextE = idx < energies.length - 1 ? energies[idx + 1] : energies[idx];
    const smoothRms = (prevE + energies[idx] * 2 + nextE) / 4;
    const t = (firstFrame + idx + 0.5) * frameSec;
    const distBias = (Math.abs(t - preferredSec) / totalSpan) * 0.0025;
    const score = smoothRms + distBias;
    if (score < bestScore) {
      bestScore = score;
      bestFrameIdx = idx;
    }
  }

  const chosenTime = (firstFrame + bestFrameIdx + 0.5) * frameSec;
  return Math.round(Math.max(startSec, Math.min(endSec, chosenTime)) * 1000) / 1000;
}

/**
 * Penyelarasan sekuens monotonik berbasis Dynamic Programming antara kata hasil transkripsi Whisper
 * dengan daftar kata naskah tiap adegan secara berurutan -> menghasilkan titik potong tepat per adegan.
 */
export function alignWhisperWordsToScenes(
  whisperWords: SubtitleWord[],
  targetScenes: Scene[],
  audioBuffer: AudioBuffer
): SplitSceneBoundary[] {
  const orderedScenes = [...targetScenes].sort((a, b) => a.order - b.order);
  const totalDuration = Math.max(0.5, audioBuffer.duration);

  if (orderedScenes.length === 0) return [];
  if (orderedScenes.length === 1) {
    const sc = orderedScenes[0];
    return [
      {
        sceneId: sc.id,
        sceneOrder: sc.order,
        sceneTitle: sc.title,
        narration: sc.narration,
        startSec: 0,
        endSec: Math.round(totalDuration * 1000) / 1000,
        matchedTranscript: whisperWords.map((w) => w.text).join(' '),
        confidence: whisperWords.length > 0 ? 'high' : 'estimated',
      },
    ];
  }

  // Fallback murni proporsional bila audio sangat singkat/hening dan Whisper tak mengembalikan kata
  if (!whisperWords || whisperWords.length === 0) {
    const weights = orderedScenes.map((s) => Math.max(8, (s.narration || '').trim().length));
    const sumW = weights.reduce((a, b) => a + b, 0);
    let cursor = 0;
    return orderedScenes.map((sc, idx) => {
      const startSec = idx === 0 ? 0 : cursor;
      const rawEnd =
        idx === orderedScenes.length - 1
          ? totalDuration
          : startSec + (weights[idx] / sumW) * totalDuration;
      const endSec =
        idx === orderedScenes.length - 1
          ? totalDuration
          : findQuietestSilenceCut(audioBuffer, Math.max(startSec + 0.25, rawEnd - 0.5), Math.min(totalDuration - 0.25, rawEnd + 0.5), rawEnd);
      cursor = endSec;
      return {
        sceneId: sc.id,
        sceneOrder: sc.order,
        sceneTitle: sc.title,
        narration: sc.narration,
        startSec: Math.round(startSec * 1000) / 1000,
        endSec: Math.round(endSec * 1000) / 1000,
        matchedTranscript: '',
        confidence: 'estimated',
      };
    });
  }

  // Bangun daftar token ekspektasi gabungan dengan indeks adegan
  interface ExpectedToken {
    token: string;
    sceneIdx: number;
  }
  const expectedTokens: ExpectedToken[] = [];
  const sceneExpectedCounts: number[] = [];

  orderedScenes.forEach((sc, sceneIdx) => {
    const toks = tokenizeNormalized(sc.narration);
    const safeToks = toks.length > 0 ? toks : [`adegan`, String(sc.order)];
    sceneExpectedCounts.push(safeToks.length);
    safeToks.forEach((t) => expectedTokens.push({ token: t, sceneIdx }));
  });

  const asrTokens = whisperWords.map((w) => ({
    word: w,
    norm: normalizeToken(w.text),
  }));

  const E = expectedTokens.length;
  const A = asrTokens.length;

  // Dynamic Programming global (Needleman-Wunsch dengan skip penalty ringan agar kuat terhadap kesalahan eja ASR)
  const GAP_E = -0.8;
  const GAP_A = -0.7;
  const dp = new Float32Array((E + 1) * (A + 1));
  const dir = new Uint8Array((E + 1) * (A + 1)); // 1=diag, 2=up(skip E), 3=left(skip A)

  for (let i = 1; i <= E; i++) {
    dp[i * (A + 1)] = dp[(i - 1) * (A + 1)] + GAP_E;
    dir[i * (A + 1)] = 2;
  }
  for (let j = 1; j <= A; j++) {
    dp[j] = dp[j - 1] + GAP_A;
    dir[j] = 3;
  }

  for (let i = 1; i <= E; i++) {
    const expTok = expectedTokens[i - 1].token;
    const rowOff = i * (A + 1);
    const prevRowOff = (i - 1) * (A + 1);
    for (let j = 1; j <= A; j++) {
      const diag = dp[prevRowOff + (j - 1)] + scoreTokenPair(expTok, asrTokens[j - 1].norm);
      const up = dp[prevRowOff + j] + GAP_E;
      const left = dp[rowOff + (j - 1)] + GAP_A;

      if (diag >= up && diag >= left) {
        dp[rowOff + j] = diag;
        dir[rowOff + j] = 1;
      } else if (up >= left) {
        dp[rowOff + j] = up;
        dir[rowOff + j] = 2;
      } else {
        dp[rowOff + j] = left;
        dir[rowOff + j] = 3;
      }
    }
  }

  // Backtrack untuk memetakan tiap indeks kata ASR ke sceneIdx
  const sceneWordRanges = orderedScenes.map(() => ({
    firstWordIdx: Infinity,
    lastWordIdx: -1,
    exactMatches: 0,
    expectedTotal: 0,
  }));
  orderedScenes.forEach((_, idx) => {
    sceneWordRanges[idx].expectedTotal = sceneExpectedCounts[idx];
  });

  const wordToSceneIdx = new Int32Array(A).fill(-1);
  let i = E;
  let j = A;
  while (i > 0 || j > 0) {
    const code = dir[i * (A + 1) + j];
    if (i > 0 && j > 0 && code === 1) {
      const sIdx = expectedTokens[i - 1].sceneIdx;
      const wIdx = j - 1;
      const pairScore = scoreTokenPair(expectedTokens[i - 1].token, asrTokens[wIdx].norm);
      if (pairScore > 0) {
        wordToSceneIdx[wIdx] = sIdx;
        if (wIdx < sceneWordRanges[sIdx].firstWordIdx) sceneWordRanges[sIdx].firstWordIdx = wIdx;
        if (wIdx > sceneWordRanges[sIdx].lastWordIdx) sceneWordRanges[sIdx].lastWordIdx = wIdx;
        sceneWordRanges[sIdx].exactMatches += 1;
      }
      i--;
      j--;
    } else if (i > 0 && (code === 2 || j === 0)) {
      i--;
    } else {
      j--;
    }
  }

  // Hitung titik potong antar-adegan (jumlah = N - 1)
  const N = orderedScenes.length;
  const cutTimes = new Array<number>(N + 1);
  cutTimes[0] = 0;
  cutTimes[N] = Math.round(totalDuration * 1000) / 1000;

  for (let b = 1; b < N; b++) {
    // Cari kata akhir terakhir dari adegan <= b-1 dan kata awal pertama dari adegan >= b
    let prevLastWordIdx = -1;
    for (let s = b - 1; s >= 0; s--) {
      if (sceneWordRanges[s].lastWordIdx >= 0) {
        prevLastWordIdx = sceneWordRanges[s].lastWordIdx;
        break;
      }
    }

    let nextFirstWordIdx = Infinity;
    for (let s = b; s < N; s++) {
      if (sceneWordRanges[s].firstWordIdx < Infinity) {
        nextFirstWordIdx = sceneWordRanges[s].firstWordIdx;
        break;
      }
    }

    let candidateCut: number;
    let searchMin: number;
    let searchMax: number;

    if (prevLastWordIdx >= 0 && nextFirstWordIdx < Infinity && prevLastWordIdx < nextFirstWordIdx) {
      const tPrevEnd = whisperWords[prevLastWordIdx].end;
      const tNextStart = whisperWords[nextFirstWordIdx].start;
      if (tNextStart > tPrevEnd) {
        const gap = tNextStart - tPrevEnd;
        const margin = Math.min(0.06, gap * 0.2);
        candidateCut = (tPrevEnd + tNextStart) / 2;
        searchMin = Math.max(0, tPrevEnd + margin);
        searchMax = Math.min(totalDuration, Math.max(searchMin + 0.02, tNextStart - margin));
      } else {
        candidateCut = (tPrevEnd + tNextStart) / 2;
        searchMin = Math.max(0, candidateCut - 0.28);
        searchMax = Math.min(totalDuration, candidateCut + 0.28);
      }
    } else {
      // Interpolasi berdasarkan bobot kata adegan yang belum cocok penuh
      const prevAnchorTime = prevLastWordIdx >= 0 ? whisperWords[prevLastWordIdx].end : 0;
      const nextAnchorTime =
        nextFirstWordIdx < Infinity ? whisperWords[nextFirstWordIdx].start : totalDuration;

      let leftWeight = 0;
      let rightWeight = 0;
      let startS = b - 1;
      while (startS >= 0 && sceneWordRanges[startS].lastWordIdx < 0) startS--;
      let endS = b;
      while (endS < N && sceneWordRanges[endS].firstWordIdx === Infinity) endS++;

      for (let s = Math.max(0, startS + 1); s < b; s++) leftWeight += Math.max(1, sceneExpectedCounts[s]);
      for (let s = b; s < Math.min(N, endS); s++) rightWeight += Math.max(1, sceneExpectedCounts[s]);
      if (leftWeight === 0) leftWeight = Math.max(1, sceneExpectedCounts[b - 1]);
      if (rightWeight === 0) rightWeight = Math.max(1, sceneExpectedCounts[b]);

      const ratio = leftWeight / Math.max(1, leftWeight + rightWeight);
      candidateCut = prevAnchorTime + (nextAnchorTime - prevAnchorTime) * ratio;
      searchMin = Math.max(prevAnchorTime, candidateCut - 0.45);
      searchMax = Math.min(nextAnchorTime, candidateCut + 0.45);
    }

    const minAllowed = cutTimes[b - 1] + 0.25;
    const maxAllowed = totalDuration - (N - b) * 0.25;
    const clampedMin = Math.max(minAllowed, Math.min(maxAllowed, searchMin));
    const clampedMax = Math.max(clampedMin + 0.02, Math.min(maxAllowed, searchMax));
    const clampedPreferred = Math.max(clampedMin, Math.min(clampedMax, candidateCut));

    cutTimes[b] = findQuietestSilenceCut(audioBuffer, clampedMin, clampedMax, clampedPreferred);
  }

  return orderedScenes.map((sc, idx) => {
    const startSec = Math.round(cutTimes[idx] * 1000) / 1000;
    const endSec = Math.round(cutTimes[idx + 1] * 1000) / 1000;
    const matchedWords = whisperWords.filter(
      (w) => (w.start + w.end) / 2 >= startSec - 0.05 && (w.start + w.end) / 2 <= endSec + 0.05
    );
    const matchRatio =
      sceneWordRanges[idx].expectedTotal > 0
        ? sceneWordRanges[idx].exactMatches / sceneWordRanges[idx].expectedTotal
        : 0;
    const confidence: 'high' | 'medium' | 'estimated' =
      matchRatio >= 0.45 ? 'high' : matchRatio > 0 ? 'medium' : 'estimated';

    return {
      sceneId: sc.id,
      sceneOrder: sc.order,
      sceneTitle: sc.title,
      narration: sc.narration,
      startSec,
      endSec,
      matchedTranscript: matchedWords.map((w) => w.text).join(' '),
      confidence,
    };
  });
}

/**
 * Mengiris ulang AudioBuffer asli menggunakan batas waktu baru (tanpa perlu menjalankan ulang Whisper).
 */
export async function resliceAudioBufferFromBoundaries(
  audioBuffer: AudioBuffer,
  boundaries: SplitSceneBoundary[]
): Promise<SplitSceneAudioClip[]> {
  return Promise.all(
    boundaries.map(async (b) => {
      const { blob, durationSec } = sliceAudioBufferToWavBlob(audioBuffer, b.startSec, b.endSec);
      const dataUrl = await readBlobAsDataUrl(blob);
      const padOrder = String(b.sceneOrder).padStart(2, '0');
      const cleanTitle = (b.sceneTitle || '')
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
        .replace(/\s+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
      const filename = cleanTitle
        ? `adegan_${padOrder}_${cleanTitle}.wav`
        : `adegan_${padOrder}_suara.wav`;

      return {
        ...b,
        durationSec,
        wavBlob: blob,
        dataUrl,
        filename,
      };
    })
  );
}

/**
 * Mendekode audio gabungan menjadi AudioBuffer asli + Float32Array 16kHz untuk Whisper.
 */
async function decodeCombinedAudio(
  audioInput: File | Blob | string,
  fallbackName = 'batch_narasi_aistudio.wav'
): Promise<{ audioBuffer: AudioBuffer; samples16k: Float32Array; filename: string }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Browser Anda tidak mendukung Web Audio API untuk memproses audio.');
  }

  let arrayBuffer: ArrayBuffer;
  let filename = fallbackName;

  if (typeof audioInput === 'string') {
    const resp = await fetch(audioInput);
    arrayBuffer = await resp.arrayBuffer();
  } else {
    if (audioInput instanceof File && audioInput.name) {
      filename = audioInput.name;
    }
    arrayBuffer = await audioInput.arrayBuffer();
  }

  if (!arrayBuffer || arrayBuffer.byteLength < 128) {
    throw new Error('Berkas audio kosong atau terlalu kecil untuk diproses.');
  }

  const decodeCtx = new AudioCtx();
  try {
    const audioBuffer = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
    if (!audioBuffer || !isFinite(audioBuffer.duration) || audioBuffer.duration < 0.25) {
      throw new Error('Durasi audio terlalu pendek atau tidak dapat didekode.');
    }

    const targetSamples = Math.max(
      WHISPER_SAMPLE_RATE,
      Math.ceil(audioBuffer.duration * WHISPER_SAMPLE_RATE)
    );
    const offlineCtx = new OfflineAudioContext(1, targetSamples, WHISPER_SAMPLE_RATE);
    const src = offlineCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(offlineCtx.destination);
    src.start(0);
    const rendered = await offlineCtx.startRendering();
    const samples16k = new Float32Array(rendered.getChannelData(0));

    return { audioBuffer, samples16k, filename };
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}

/**
 * Alur Utama:
 * 1. Dekode audio gabungan dari Google AI Studio
 * 2. Jalankan transkripsi GRATIS lokal via Whisper (@huggingface/transformers)
 * 3. Cocokkan timestamp per-kata dengan teks narasi tiap adegan secara berurutan + snap lembah hening
 * 4. Potong audio WAV secara otomatis per adegan siap pakai
 */
export async function transcribeAndSplitAudioForScenes(params: {
  audioSource: File | Blob | string;
  filename?: string;
  targetScenes: Scene[];
  modelId: SubtitleWhisperModel;
  language: string;
  onProgress: (prog: AudioSplitProgress) => void;
  sessionRef?: { current: SubtitleTranscriptionSession | null };
}): Promise<SplitAudioSessionResult> {
  const { audioSource, filename, targetScenes, modelId, language, onProgress, sessionRef } = params;
  const orderedScenes = [...targetScenes].sort((a, b) => a.order - b.order);

  if (orderedScenes.length === 0) {
    throw new Error('Pilih minimal 1 adegan target untuk pemotongan audio otomatis.');
  }

  onProgress({
    phase: 'decoding',
    message: 'Mendekode audio gabungan & menyiapkan sampel 16kHz untuk Whisper...',
    pct: 8,
  });

  const decoded = await decodeCombinedAudio(audioSource, filename || 'batch_aistudio.wav');

  const session = new SubtitleTranscriptionSession();
  if (sessionRef) sessionRef.current = session;

  let whisperWords: SubtitleWord[] = [];
  try {
    const result = await session.transcribeSamples(
      decoded.samples16k,
      WHISPER_SAMPLE_RATE,
      {
        modelId,
        language: language || 'id',
        settings: {},
      },
      (wp: TranscriptionProgress) => {
        if (wp.phase === 'loading_model') {
          const pct = Math.round(10 + (wp.modelProgressPct / 100) * 35);
          onProgress({
            phase: 'loading_model',
            message: wp.message || `Menyiapkan model Whisper gratis (${wp.modelProgressPct}%)...`,
            pct,
          });
        } else if (wp.phase === 'transcribing') {
          const pct = Math.round(45 + (wp.transcriptionPct / 100) * 40);
          onProgress({
            phase: 'transcribing',
            message: wp.message || `Mentranskripsi narasi dengan Whisper (${wp.wordCount} kata)...`,
            pct,
          });
        }
      }
    );
    whisperWords = result.words;
  } finally {
    session.dispose();
    if (sessionRef) sessionRef.current = null;
  }

  onProgress({
    phase: 'aligning',
    message: `Menyelaraskan ${whisperWords.length} kata Whisper ke ${orderedScenes.length} adegan berurutan...`,
    pct: 88,
  });

  const boundaries = alignWhisperWordsToScenes(whisperWords, orderedScenes, decoded.audioBuffer);

  onProgress({
    phase: 'slicing',
    message: `Memotong & mengemas ${boundaries.length} berkas audio WAV per adegan...`,
    pct: 94,
  });

  const clips = await resliceAudioBufferFromBoundaries(decoded.audioBuffer, boundaries);

  onProgress({
    phase: 'complete',
    message: `Selesai! ${clips.length} audio WAV adegan siap disinkronkan.`,
    pct: 100,
  });

  return {
    sourceFilename: decoded.filename,
    totalDurationSec: Math.round(decoded.audioBuffer.duration * 100) / 100,
    whisperText: whisperWords.map((w) => w.text).join(' ').trim(),
    whisperWords,
    audioBuffer: decoded.audioBuffer,
    clips,
  };
}

/**
 * Menyimpan seluruh potongan audio WAV ke IndexedDB, menyalin ke folder lokal FAH_Studio/audio bila terhubung,
 * lalu menempelkan & menyinkronkan ke adegan proyek beserta durasinya.
 */
export async function applySplitClipsToProject(
  projectOrGetter: Project | (() => Project),
  clips: SplitSceneAudioClip[]
): Promise<Project> {
  const initialProject =
    typeof projectOrGetter === 'function' ? projectOrGetter() : projectOrGetter;
  if (!clips || clips.length === 0) return initialProject;

  const clipBySceneId = new Map<string, { assetId: string; clip: SplitSceneAudioClip }>();
  const batchStamp = Date.now();

  await Promise.all(
    clips.map(async (clip) => {
      const assetId = `split-aud-${clip.sceneId}-${batchStamp}-${clip.sceneOrder}`;
      const asset: Asset = {
        id: assetId,
        projectId: initialProject.id,
        sceneId: clip.sceneId,
        type: 'audio',
        filename: clip.filename,
        mimeType: 'audio/wav',
        fileSize: clip.wavBlob.size,
        duration: clip.durationSec,
        blob: clip.wavBlob,
        dataUrl: clip.dataUrl,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      };

      await storage.saveAsset(asset);
      folderSyncService
        .mirrorAssetToLinkedFolder('audio', clip.filename, clip.wavBlob)
        .catch(() => {});

      clipBySceneId.set(clip.sceneId, { assetId, clip });
    })
  );

  const latestProject =
    typeof projectOrGetter === 'function' ? projectOrGetter() : projectOrGetter;

  const updatedScenes: Scene[] = latestProject.scenes.map((sc) => {
    const entry = clipBySceneId.get(sc.id);
    if (!entry) return sc;
    return {
      ...sc,
      audioAssetId: entry.assetId,
      actualAudioDuration: entry.clip.durationSec,
      audioStatus: 'complete',
      syncStatus: sc.imageStatus === 'complete' ? 'in_sync' : 'waiting',
    };
  });

  const synchronized = SyncEngine.synchronizeProject({
    ...latestProject,
    scenes: updatedScenes,
  });

  await storage.saveProject(synchronized);
  return synchronized;
}
