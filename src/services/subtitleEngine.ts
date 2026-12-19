import {
  Scene,
  SubtitleCue,
  SubtitleProjectSnapshot,
  SubtitleSettings,
  SubtitleWhisperModel,
  SubtitleWord,
} from '../types';
import {
  AudioChunkSlice,
  RawWhisperChunk,
  SceneAudioSlot16k,
  TimelineAudioSlotInfo,
  normalizeAndMergeChunkWords,
  repairWordTimeline,
  sliceAudioIntoChunks,
} from './subtitleAudioExtractor';
import { drawStyledSubtitle, normalizeSubtitleSettings } from './subtitleRenderer';

export interface WhisperModelInfo {
  id: SubtitleWhisperModel;
  name: string;
  sizeLabel: string;
  speedNote: string;
}

export const WHISPER_MODELS: WhisperModelInfo[] = [
  {
    id: 'Xenova/whisper-tiny',
    name: 'Whisper Tiny (Multilingual)',
    sizeLabel: '~75 MB',
    speedNote: 'Sangat cepat · cocok untuk pratinjau cepat',
  },
  {
    id: 'Xenova/whisper-base',
    name: 'Whisper Base (Multilingual)',
    sizeLabel: '~145 MB',
    speedNote: 'Seimbang antara kecepatan & akurasi',
  },
  {
    id: 'Xenova/whisper-small',
    name: 'Whisper Small (Multilingual)',
    sizeLabel: '~480 MB',
    speedNote: 'Akurasi tertinggi untuk bahasa Indonesia & istilah kompleks',
  },
];

export const WHISPER_LANGUAGES = [
  { code: 'auto', label: 'Deteksi Otomatis (Auto)' },
  { code: 'id', label: 'Bahasa Indonesia (id)' },
  { code: 'en', label: 'English (en)' },
  { code: 'jv', label: 'Basa Jawa (jv)' },
  { code: 'su', label: 'Basa Sunda (su)' },
  { code: 'ms', label: 'Bahasa Melayu (ms)' },
  { code: 'ar', label: 'Arab (ar)' },
  { code: 'ja', label: 'Jepang (ja)' },
  { code: 'ko', label: 'Korea (ko)' },
  { code: 'zh', label: 'Mandarin (zh)' },
];

export const DEFAULT_CORRECTION_RULES_TEXT = [
  '# Format: kata salah => kata benar',
  'kreator lab => Creator Labs',
  'fah sorter => Fahsort',
  'ai studio => AI Studio',
  'gugel flow => Google Flow',
].join('\n');

const CORRECTION_STORAGE_KEY = 'fah_subtitle_correction_rules_v1';

export interface TranscriptionProgress {
  phase:
    | 'idle'
    | 'extracting_audio'
    | 'loading_model'
    | 'transcribing'
    | 'segmenting'
    | 'complete'
    | 'cancelled'
    | 'error';
  message: string;
  modelProgressPct: number;
  modelFile?: string;
  currentChunk: number;
  totalChunks: number;
  transcriptionPct: number;
  wordCount: number;
  partialWords?: SubtitleWord[];
  error?: string;
}

export async function checkWhisperModelCached(modelId: SubtitleWhisperModel): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const keys = await caches.keys();
    for (const key of keys) {
      if (key.includes('transformers')) {
        const cache = await caches.open(key);
        const requests = await cache.keys();
        const shortName = modelId.split('/')[1] || modelId;
        if (requests.some((r) => r.url.includes(shortName) && r.url.includes('.onnx'))) {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

let sharedWhisperWorker: Worker | null = null;

function getSharedWhisperWorker(): Worker {
  if (!sharedWhisperWorker) {
    sharedWhisperWorker = new Worker(new URL('../workers/whisperWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return sharedWhisperWorker;
}

function resetSharedWhisperWorker() {
  if (sharedWhisperWorker) {
    try {
      sharedWhisperWorker.terminate();
    } catch {}
    sharedWhisperWorker = null;
  }
}

export function prewarmWhisperModel(modelId: SubtitleWhisperModel) {
  try {
    if (typeof Worker === 'undefined') return;
    const worker = getSharedWhisperWorker();
    worker.postMessage({
      type: 'preload',
      jobId: `preload-${Date.now()}`,
      modelId,
    });
  } catch {}
}

export class SubtitleTranscriptionSession {
  private worker: Worker | null = null;
  private aborted = false;

  public cancel() {
    this.aborted = true;
    try {
      (this.worker || sharedWhisperWorker)?.postMessage({ type: 'cancel' });
    } catch {}
  }

  public dispose() {
    // Pertahankan sharedWhisperWorker agar model Whisper tetap hangat di RAM untuk batch berikutnya
    this.worker = null;
  }

  public async transcribeSamples(
    samples: Float32Array,
    sampleRate: number,
    options: {
      modelId: SubtitleWhisperModel;
      language: string;
      settings: Partial<SubtitleSettings>;
    },
    onProgress: (p: TranscriptionProgress) => void
  ): Promise<{ words: SubtitleWord[]; cues: SubtitleCue[] }> {
    this.aborted = false;
    const chunks = sliceAudioIntoChunks(samples, sampleRate, 28, 24);
    const totalChunks = chunks.length;

    const runViaWorker = () =>
      new Promise<SubtitleWord[]>((resolve, reject) => {
        let worker: Worker;
        try {
          worker = getSharedWhisperWorker();
          this.worker = worker;
        } catch (err) {
          reject(err);
          return;
        }

        const jobId = `asr-${Date.now()}`;
        let mergedWords: SubtitleWord[] = [];
        let lastModelPct = 0;

        const cleanupListeners = () => {
          worker.onmessage = null;
          worker.onerror = null;
          if (this.worker === worker) this.worker = null;
        };

        worker.onerror = (ev) => {
          cleanupListeners();
          resetSharedWhisperWorker();
          reject(new Error(ev.message || 'Gagal memuat Web Worker Whisper AI.'));
        };

        worker.onmessage = (event: MessageEvent<any>) => {
          const msg = event.data;
          if (!msg || msg.jobId !== jobId) return;

          if (msg.type === 'phase') {
            onProgress({
              phase: msg.phase === 'loading_model' ? 'loading_model' : 'transcribing',
              message: msg.message,
              modelProgressPct: lastModelPct,
              currentChunk: 0,
              totalChunks,
              transcriptionPct: 0,
              wordCount: mergedWords.length,
            });
          } else if (msg.type === 'model_progress') {
            const pct =
              typeof msg.progress === 'number' && isFinite(msg.progress)
                ? Math.min(100, Math.max(0, Math.round(msg.progress)))
                : lastModelPct;
            if (msg.status === 'ready') lastModelPct = 100;
            else lastModelPct = Math.max(lastModelPct, pct);

            onProgress({
              phase: 'loading_model',
              message:
                lastModelPct >= 100
                  ? `Model ${options.modelId} siap digunakan.`
                  : `Mengunduh / menyiapkan model AI (${lastModelPct}%)...`,
              modelProgressPct: lastModelPct,
              modelFile: msg.file || '',
              currentChunk: 0,
              totalChunks,
              transcriptionPct: 0,
              wordCount: mergedWords.length,
            });
          } else if (msg.type === 'chunk_result') {
            lastModelPct = 100;
            mergedWords = normalizeAndMergeChunkWords(
              mergedWords,
              (msg.chunks || []) as RawWhisperChunk[],
              msg.text || '',
              msg.chunkStartSec,
              msg.chunkEndSec
            );
            const doneChunks = (msg.chunkIndex ?? 0) + 1;
            const transPct = Math.round((doneChunks / Math.max(1, totalChunks)) * 100);
            onProgress({
              phase: 'transcribing',
              message: `Mentranskripsi bagian ${doneChunks} dari ${totalChunks}...`,
              modelProgressPct: 100,
              currentChunk: doneChunks,
              totalChunks,
              transcriptionPct: transPct,
              wordCount: mergedWords.length,
              partialWords: mergedWords,
            });
          } else if (msg.type === 'cancelled') {
            cleanupListeners();
            reject(new Error('Transkripsi dibatalkan oleh pengguna.'));
          } else if (msg.type === 'complete') {
            cleanupListeners();
            resolve(mergedWords);
          } else if (msg.type === 'error') {
            cleanupListeners();
            reject(new Error(msg.error || 'Gagal menjalankan Whisper AI.'));
          }
        };

        // Clone Float32Array chunks so transferable buffers stay safe
        const workerChunks = chunks.map((c) => ({
          index: c.index,
          startSec: c.startSec,
          endSec: c.endSec,
          samples: new Float32Array(c.samples),
        }));

        worker.postMessage(
          {
            type: 'transcribe',
            jobId,
            modelId: options.modelId,
            language: options.language || 'auto',
            chunks: workerChunks,
          },
          workerChunks.map((c) => c.samples.buffer)
        );
      });

    let finalWords: SubtitleWord[];
    try {
      finalWords = await runViaWorker();
    } catch (workerErr: any) {
      if (this.aborted || /dibatalkan/i.test(workerErr?.message || '')) {
        throw workerErr;
      }
      // Fallback to main-thread Transformers.js if Worker couldn't spawn
      finalWords = await this.runMainThreadFallback(
        chunks,
        options.modelId,
        options.language,
        onProgress
      );
    }

    onProgress({
      phase: 'segmenting',
      message: 'Menyusun segmentasi baris subtitle presisi...',
      modelProgressPct: 100,
      currentChunk: totalChunks,
      totalChunks,
      transcriptionPct: 100,
      wordCount: finalWords.length,
    });

    const cues = segmentWordsIntoCues(finalWords, options.settings);
    onProgress({
      phase: 'complete',
      message: `Transkripsi selesai: ${finalWords.length} kata ke dalam ${cues.length} baris subtitle.`,
      modelProgressPct: 100,
      currentChunk: totalChunks,
      totalChunks,
      transcriptionPct: 100,
      wordCount: finalWords.length,
    });

    return { words: finalWords, cues };
  }

  /**
   * Transcribes one or more isolated per-scene 16kHz audio slots using a single persistent
   * Whisper worker/model instance, guaranteeing zero cross-scene word loss and exact sceneId tagging.
   */
  public async transcribeSceneSlots(
    sceneSlots: SceneAudioSlot16k[],
    options: {
      modelId: SubtitleWhisperModel;
      language: string;
      settings: Partial<SubtitleSettings>;
    },
    onProgress: (p: TranscriptionProgress) => void
  ): Promise<{ words: SubtitleWord[]; cues: SubtitleCue[]; sceneResults: Array<{ sceneId: string; cues: SubtitleCue[]; words: SubtitleWord[] }> }> {
    this.aborted = false;
    if (sceneSlots.length === 0) {
      return { words: [], cues: [], sceneResults: [] };
    }

    // Use 20s window / 16s stride (4s overlap) so Whisper stays well below its 30s ceiling and never drops tail words
    const preparedScenes = sceneSlots.map((slot) => ({
      slot,
      chunks: sliceAudioIntoChunks(slot.samples, slot.sampleRate, 20, 16),
    }));
    const totalGlobalChunks = preparedScenes.reduce((acc, s) => acc + s.chunks.length, 0);

    let worker: Worker | null = null;
    let useMainThreadFallback = false;
    try {
      worker = getSharedWhisperWorker();
      this.worker = worker;
    } catch {
      useMainThreadFallback = true;
    }

    let globalDoneChunks = 0;
    let lastModelPct = 0;
    let allWordsAccum: SubtitleWord[] = [];
    const allCuesAccum: SubtitleCue[] = [];
    const sceneResults: Array<{ sceneId: string; cues: SubtitleCue[]; words: SubtitleWord[] }> = [];

    const runSingleSlotViaWorker = (
      activeWorker: Worker,
      slot: SceneAudioSlot16k,
      chunks: AudioChunkSlice[],
      sceneIdx: number,
      totalScenes: number
    ) =>
      new Promise<SubtitleWord[]>((resolve, reject) => {
        const jobId = `asr-sc-${sceneIdx}-${Date.now()}`;
        let sceneLocalWords: SubtitleWord[] = [];

        const cleanupListeners = () => {
          activeWorker.onmessage = null;
          activeWorker.onerror = null;
        };

        activeWorker.onerror = (ev) => {
          cleanupListeners();
          reject(new Error(ev.message || 'Gagal memuat Web Worker Whisper AI.'));
        };

        activeWorker.onmessage = (event: MessageEvent<any>) => {
          const msg = event.data;
          if (!msg || msg.jobId !== jobId) return;

          if (msg.type === 'phase') {
            onProgress({
              phase: msg.phase === 'loading_model' ? 'loading_model' : 'transcribing',
              message:
                msg.phase === 'loading_model'
                  ? msg.message
                  : `Adegan #${slot.scene.order} (${sceneIdx + 1}/${totalScenes}): ${slot.scene.title}`,
              modelProgressPct: lastModelPct,
              currentChunk: globalDoneChunks,
              totalChunks: totalGlobalChunks,
              transcriptionPct: Math.round((globalDoneChunks / Math.max(1, totalGlobalChunks)) * 100),
              wordCount: allWordsAccum.length + sceneLocalWords.length,
            });
          } else if (msg.type === 'model_progress') {
            const pct =
              typeof msg.progress === 'number' && isFinite(msg.progress)
                ? Math.min(100, Math.max(0, Math.round(msg.progress)))
                : lastModelPct;
            if (msg.status === 'ready') lastModelPct = 100;
            else lastModelPct = Math.max(lastModelPct, pct);

            onProgress({
              phase: 'loading_model',
              message:
                lastModelPct >= 100
                  ? `Model ${options.modelId} siap digunakan.`
                  : `Mengunduh / menyiapkan model AI (${lastModelPct}%)...`,
              modelProgressPct: lastModelPct,
              modelFile: msg.file || '',
              currentChunk: globalDoneChunks,
              totalChunks: totalGlobalChunks,
              transcriptionPct: Math.round((globalDoneChunks / Math.max(1, totalGlobalChunks)) * 100),
              wordCount: allWordsAccum.length + sceneLocalWords.length,
            });
          } else if (msg.type === 'chunk_result') {
            lastModelPct = 100;
            sceneLocalWords = normalizeAndMergeChunkWords(
              sceneLocalWords,
              (msg.chunks || []) as RawWhisperChunk[],
              msg.text || '',
              msg.chunkStartSec,
              msg.chunkEndSec
            );
            globalDoneChunks++;
            const transPct = Math.round((globalDoneChunks / Math.max(1, totalGlobalChunks)) * 100);
            onProgress({
              phase: 'transcribing',
              message: `Adegan #${slot.scene.order} (${sceneIdx + 1}/${totalScenes}): ${slot.scene.title}`,
              modelProgressPct: 100,
              currentChunk: globalDoneChunks,
              totalChunks: totalGlobalChunks,
              transcriptionPct: transPct,
              wordCount: allWordsAccum.length + sceneLocalWords.length,
            });
          } else if (msg.type === 'cancelled') {
            cleanupListeners();
            reject(new Error('Transkripsi dibatalkan oleh pengguna.'));
          } else if (msg.type === 'complete') {
            cleanupListeners();
            resolve(sceneLocalWords);
          } else if (msg.type === 'error') {
            cleanupListeners();
            reject(new Error(msg.error || 'Gagal menjalankan Whisper AI.'));
          }
        };

        const workerChunks = chunks.map((c) => ({
          index: c.index,
          startSec: c.startSec,
          endSec: c.endSec,
          samples: new Float32Array(c.samples),
        }));

        activeWorker.postMessage(
          {
            type: 'transcribe',
            jobId,
            modelId: options.modelId,
            language: options.language || 'auto',
            chunks: workerChunks,
          },
          workerChunks.map((c) => c.samples.buffer)
        );
      });

    try {
      for (let idx = 0; idx < preparedScenes.length; idx++) {
        if (this.aborted) {
          throw new Error('Transkripsi dibatalkan oleh pengguna.');
        }
        const { slot, chunks } = preparedScenes[idx];
        let localWords: SubtitleWord[] = [];

        if (!useMainThreadFallback && worker) {
          try {
            localWords = await runSingleSlotViaWorker(worker, slot, chunks, idx, preparedScenes.length);
          } catch (workerErr: any) {
            if (this.aborted || /dibatalkan/i.test(workerErr?.message || '')) {
              throw workerErr;
            }
            // Fallback only if worker itself failed to initialize on the first scene
            if (idx === 0) {
              useMainThreadFallback = true;
              resetSharedWhisperWorker();
              worker = null;
              this.worker = null;
              localWords = await this.runMainThreadFallback(
                chunks,
                options.modelId,
                options.language,
                (p) =>
                  onProgress({
                    ...p,
                    message: `Adegan #${slot.scene.order} (${idx + 1}/${preparedScenes.length}): ${slot.scene.title}`,
                  })
              );
              globalDoneChunks += chunks.length;
            } else {
              throw workerErr;
            }
          }
        } else {
          localWords = await this.runMainThreadFallback(
            chunks,
            options.modelId,
            options.language,
            (p) =>
              onProgress({
                ...p,
                message: `Adegan #${slot.scene.order} (${idx + 1}/${preparedScenes.length}): ${slot.scene.title}`,
                currentChunk: globalDoneChunks + p.currentChunk,
                totalChunks: totalGlobalChunks,
                transcriptionPct: Math.round(
                  ((globalDoneChunks + p.currentChunk) / Math.max(1, totalGlobalChunks)) * 100
                ),
              })
          );
          globalDoneChunks += chunks.length;
        }

        const sceneAudioEnd = slot.audioStartSec + slot.audioDurationSec;
        const shiftedWords: SubtitleWord[] = repairWordTimeline(localWords).map((w, wIdx) => {
          const absStart = Math.min(
            sceneAudioEnd - 0.05,
            Math.max(slot.audioStartSec, slot.audioStartSec + w.start)
          );
          const absEnd = Math.min(
            sceneAudioEnd + 0.05,
            Math.max(absStart + 0.06, slot.audioStartSec + w.end)
          );
          return {
            ...w,
            sceneId: slot.scene.id,
            start: Math.round(absStart * 1000) / 1000,
            end: Math.round(absEnd * 1000) / 1000,
            index: allWordsAccum.length + wIdx,
          };
        });

        const sceneCues = segmentWordsIntoCues(shiftedWords, options.settings, slot.scene.id);
        allWordsAccum = [...allWordsAccum, ...shiftedWords];
        allCuesAccum.push(...sceneCues);
        sceneResults.push({
          sceneId: slot.scene.id,
          cues: sceneCues,
          words: shiftedWords,
        });
      }

      onProgress({
        phase: 'segmenting',
        message: 'Menyusun & menyinkronkan baris subtitle per adegan...',
        modelProgressPct: 100,
        currentChunk: totalGlobalChunks,
        totalChunks: totalGlobalChunks,
        transcriptionPct: 100,
        wordCount: allWordsAccum.length,
      });

      const finalCues = resolveCueCollisions(
        allCuesAccum,
        Math.max(0.01, options.settings.minCueGap ?? 0.04)
      );

      onProgress({
        phase: 'complete',
        message: `Transkripsi selesai: ${allWordsAccum.length} kata ke dalam ${finalCues.length} baris (${sceneResults.length} adegan).`,
        modelProgressPct: 100,
        currentChunk: totalGlobalChunks,
        totalChunks: totalGlobalChunks,
        transcriptionPct: 100,
        wordCount: allWordsAccum.length,
      });

      return { words: allWordsAccum, cues: finalCues, sceneResults };
    } finally {
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
      }
      if (this.worker === worker) {
        this.worker = null;
      }
    }
  }

  private async runMainThreadFallback(
    chunks: AudioChunkSlice[],
    modelId: SubtitleWhisperModel,
    language: string,
    onProgress: (p: TranscriptionProgress) => void
  ): Promise<SubtitleWord[]> {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    env.useBrowserCache = true;

    const totalChunks = chunks.length;
    let lastPct = 0;

    onProgress({
      phase: 'loading_model',
      message: `Memuat model ${modelId} (mode langsung)...`,
      modelProgressPct: 0,
      currentChunk: 0,
      totalChunks,
      transcriptionPct: 0,
      wordCount: 0,
    });

    const transcriber = await pipeline('automatic-speech-recognition', modelId, {
      dtype: 'q8',
      progress_callback: (info: any) => {
        const pct =
          typeof info?.progress === 'number' && isFinite(info.progress)
            ? Math.min(100, Math.round(info.progress))
            : lastPct;
        lastPct = Math.max(lastPct, pct);
        onProgress({
          phase: 'loading_model',
          message: `Mengunduh model AI (${lastPct}%)...`,
          modelProgressPct: lastPct,
          modelFile: info?.file || '',
          currentChunk: 0,
          totalChunks,
          transcriptionPct: 0,
          wordCount: 0,
        });
      },
    });

    const langMap: Record<string, string> = {
      id: 'indonesian',
      en: 'english',
      jv: 'javanese',
      su: 'sundanese',
      ms: 'malay',
      ar: 'arabic',
      ja: 'japanese',
      ko: 'korean',
      zh: 'chinese',
    };
    const mappedLang = language && language !== 'auto' ? langMap[language] || language : undefined;

    let mergedWords: SubtitleWord[] = [];
    for (let i = 0; i < chunks.length; i++) {
      if (this.aborted) {
        throw new Error('Transkripsi dibatalkan oleh pengguna.');
      }
      const chunk = chunks[i];
      let output: any;
      try {
        output = await transcriber(chunk.samples, {
          ...(mappedLang ? { language: mappedLang } : {}),
          task: 'transcribe',
          return_timestamps: 'word',
        });
      } catch {
        output = await transcriber(chunk.samples, {
          ...(mappedLang ? { language: mappedLang } : {}),
          task: 'transcribe',
          return_timestamps: true,
        });
      }

      mergedWords = normalizeAndMergeChunkWords(
        mergedWords,
        (output?.chunks || []) as RawWhisperChunk[],
        output?.text || '',
        chunk.startSec,
        chunk.endSec
      );

      onProgress({
        phase: 'transcribing',
        message: `Mentranskripsi bagian ${i + 1} dari ${totalChunks}...`,
        modelProgressPct: 100,
        currentChunk: i + 1,
        totalChunks,
        transcriptionPct: Math.round(((i + 1) / totalChunks) * 100),
        wordCount: mergedWords.length,
        partialWords: mergedWords,
      });
    }

    return mergedWords;
  }
}

/**
 * Segments word-level timestamps into natural readable subtitle cues respecting:
 * - Words per line preset (1-3 or 4-5 or custom)
 * - Max characters per line
 * - Max cue duration
 * - Min gap between cues
 * - Natural speech pauses and sentence punctuation
 */
export function segmentWordsIntoCues(
  words: SubtitleWord[],
  rawSettings?: Partial<SubtitleSettings>,
  sceneIdOverride?: string
): SubtitleCue[] {
  const settings = normalizeSubtitleSettings(rawSettings);
  const cleanWords = repairWordTimeline(words);
  if (cleanWords.length === 0) return [];

  let maxWords = settings.maxWordsPerLine ?? 5;
  let maxChars = settings.maxCharsPerLine ?? 42;
  if (settings.wordsPerLinePreset === '1-3') {
    maxWords = 3;
    maxChars = Math.min(maxChars, 26);
  } else if (settings.wordsPerLinePreset === '4-5') {
    maxWords = 5;
    maxChars = Math.max(maxChars, 38);
  }

  const maxDur = Math.max(1.0, settings.maxCueDuration ?? 4.5);
  const minGap = Math.max(0.01, settings.minCueGap ?? 0.06);
  const pauseThreshold = Math.max(0.15, settings.pauseThreshold ?? 0.45);

  const cues: SubtitleCue[] = [];
  let buffer: SubtitleWord[] = [];

  const flushBuffer = () => {
    if (buffer.length === 0) return;
    const segmentId = `seg-${cues.length + 1}`;
    const cueSceneId = sceneIdOverride || buffer.find((w) => w.sceneId)?.sceneId;
    const cueWords = buffer.map((w) => ({
      ...w,
      segmentId,
      ...(cueSceneId ? { sceneId: cueSceneId } : {}),
    }));
    const startTime = Math.round(cueWords[0].start * 1000) / 1000;
    const endTime = Math.round(Math.max(startTime + 0.15, cueWords[cueWords.length - 1].end) * 1000) / 1000;
    cues.push({
      id: `cue-${Date.now()}-${cues.length + 1}-${Math.random().toString(36).slice(2, 6)}`,
      ...(cueSceneId ? { sceneId: cueSceneId } : {}),
      segmentId,
      startTime,
      endTime,
      text: cueWords.map((w) => w.text).join(' '),
      words: cueWords,
    });
    buffer = [];
  };

  for (let i = 0; i < cleanWords.length; i++) {
    const word = cleanWords[i];
    if (buffer.length === 0) {
      buffer.push(word);
      continue;
    }

    const prev = buffer[buffer.length - 1];
    const sceneChanged = Boolean(prev.sceneId && word.sceneId && prev.sceneId !== word.sceneId);
    const gapFromPrev = word.start - prev.end;
    const prospectiveText = [...buffer, word].map((w) => w.text).join(' ');
    const prospectiveDur = word.end - buffer[0].start;

    const prevEndedSentence = /[.!?…]$/.test(prev.text);
    const prevEndedClause = /[,;:]$/.test(prev.text);
    const isProperPair =
      /^[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ]+$/.test(prev.text) &&
      /^[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ]+$/.test(word.text) &&
      buffer.length <= maxWords;

    const exceedsWords = buffer.length >= maxWords;
    const exceedsChars = prospectiveText.length > maxChars;
    const exceedsDur = prospectiveDur > maxDur;
    const hitPause = gapFromPrev >= pauseThreshold;

    const shouldBreak =
      sceneChanged ||
      prevEndedSentence ||
      hitPause ||
      (prevEndedClause && buffer.length >= Math.max(2, Math.floor(maxWords * 0.6))) ||
      (exceedsWords && !isProperPair) ||
      exceedsChars ||
      exceedsDur;

    if (shouldBreak) {
      flushBuffer();
    }
    buffer.push(word);
  }
  flushBuffer();

  return resolveCueCollisions(cues, minGap);
}

/**
 * Guarantees strictly monotonic cue boundaries and prevents overlaps or negative timestamps.
 */
export function resolveCueCollisions(cues: SubtitleCue[], minGap: number = 0.04): SubtitleCue[] {
  const sorted = [...cues]
    .filter((c) => c.text && c.text.trim().length > 0)
    .sort((a, b) => a.startTime - b.startTime);

  const result: SubtitleCue[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = { ...sorted[i] };
    cur.startTime = Math.max(0, isFinite(cur.startTime) ? cur.startTime : 0);
    cur.endTime = Math.max(cur.startTime + 0.12, isFinite(cur.endTime) ? cur.endTime : cur.startTime + 1.0);

    const prev = result[result.length - 1];
    if (prev && cur.startTime < prev.endTime + minGap) {
      // Trim previous end slightly if room exists, otherwise shift current start forward
      const availableMid = (prev.endTime + cur.startTime) / 2;
      if (availableMid - prev.startTime >= 0.2 && cur.endTime - (availableMid + minGap) >= 0.2) {
        prev.endTime = Math.round(availableMid * 1000) / 1000;
        cur.startTime = Math.round((availableMid + minGap) * 1000) / 1000;
      } else {
        cur.startTime = Math.round((prev.endTime + minGap) * 1000) / 1000;
        if (cur.endTime <= cur.startTime + 0.12) {
          cur.endTime = Math.round((cur.startTime + 0.35) * 1000) / 1000;
        }
      }
    }

    if (cur.words && cur.words.length > 0) {
      cur.words = redistributeWordsWithinBounds(cur.words, cur.startTime, cur.endTime, cur.text);
    }

    result.push({
      ...cur,
      startTime: Math.round(cur.startTime * 1000) / 1000,
      endTime: Math.round(cur.endTime * 1000) / 1000,
    });
  }
  return result;
}

/**
 * Redistributes word timestamps proportionally when cue bounds or text change.
 */
export function redistributeWordsWithinBounds(
  existingWords: SubtitleWord[] | undefined,
  startTime: number,
  endTime: number,
  cueText: string
): SubtitleWord[] {
  const safeStart = Math.max(0, startTime);
  const safeEnd = Math.max(safeStart + 0.12, endTime);
  const tokens = cueText.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  if (existingWords && existingWords.length === tokens.length) {
    const oldStart = existingWords[0].start;
    const oldEnd = existingWords[existingWords.length - 1].end;
    const oldSpan = Math.max(0.05, oldEnd - oldStart);
    const newSpan = safeEnd - safeStart;

    return existingWords.map((w, idx) => {
      const relStart = (w.start - oldStart) / oldSpan;
      const relEnd = (w.end - oldStart) / oldSpan;
      const ws = safeStart + Math.max(0, Math.min(1, relStart)) * newSpan;
      const we = Math.max(ws + 0.04, safeStart + Math.max(0, Math.min(1, relEnd)) * newSpan);
      return {
        ...w,
        text: tokens[idx],
        start: Math.round(ws * 1000) / 1000,
        end: Math.round(Math.min(safeEnd, we) * 1000) / 1000,
      };
    });
  }

  const totalChars = Math.max(
    1,
    tokens.reduce((acc, t) => acc + t.length, 0)
  );
  const span = safeEnd - safeStart;
  let cursor = safeStart;

  return tokens.map((tok, idx) => {
    const share = (tok.length / totalChars) * span;
    const ws = cursor;
    const we = idx === tokens.length - 1 ? safeEnd : Math.min(safeEnd, ws + share);
    cursor = we;
    return {
      id: existingWords?.[idx]?.id || `w-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      text: tok,
      start: Math.round(ws * 1000) / 1000,
      end: Math.round(Math.max(ws + 0.04, we) * 1000) / 1000,
      index: existingWords?.[idx]?.index ?? idx,
      segmentId: existingWords?.[0]?.segmentId,
    };
  });
}

export function resolveSceneIdForCue(
  cue: SubtitleCue,
  allSlots: TimelineAudioSlotInfo[]
): string | undefined {
  if (cue.sceneId && allSlots.some((s) => s.scene.id === cue.sceneId)) {
    return cue.sceneId;
  }
  const mid = (cue.startTime + cue.endTime) / 2;
  // Prefer matching audio window first, then visual slot bounds
  const byAudio = allSlots.find((s) => {
    const winStart = Math.min(s.start, s.audioStart) - 0.05;
    const winEnd = Math.max(s.end, s.audioStart + s.expectedAudioDur) + 0.05;
    return mid >= winStart && mid < winEnd;
  });
  if (byAudio) return byAudio.scene.id;
  const byVisual = allSlots.find((s) => mid >= s.start - 0.05 && mid < s.end + 0.05);
  return byVisual?.scene.id;
}

export function assignSceneIdsToCues(
  cues: SubtitleCue[],
  allSlots: TimelineAudioSlotInfo[]
): SubtitleCue[] {
  if (allSlots.length === 0) return cues;
  return cues.map((c) => {
    const resolved = resolveSceneIdForCue(c, allSlots);
    if (!resolved) return c;
    return {
      ...c,
      sceneId: resolved,
      words: c.words?.map((w) => ({ ...w, sceneId: resolved })),
    };
  });
}

/**
 * Replaces ONLY the cues belonging to regenerated scene IDs while keeping all other scenes'
 * subtitles and manual timing/text edits completely intact.
 */
export function mergeRegeneratedSceneCues(
  existingCues: SubtitleCue[],
  regeneratedCues: SubtitleCue[],
  regeneratedSceneIds: string[],
  allSlots: TimelineAudioSlotInfo[],
  minGap: number = 0.04
): { cues: SubtitleCue[]; words: SubtitleWord[] } {
  const regenSet = new Set(regeneratedSceneIds);

  const preservedCues = existingCues.filter((cue) => {
    const ownerSceneId = resolveSceneIdForCue(cue, allSlots);
    if (ownerSceneId && regenSet.has(ownerSceneId)) {
      return false;
    }
    return true;
  });

  const normalizedPreserved = assignSceneIdsToCues(preservedCues, allSlots);
  const merged = resolveCueCollisions(
    [...normalizedPreserved, ...regeneratedCues],
    Math.max(0.01, minGap)
  );

  const mergedWords: SubtitleWord[] = [];
  merged.forEach((c) => {
    const words =
      c.words && c.words.length > 0
        ? c.words
        : redistributeWordsWithinBounds(undefined, c.startTime, c.endTime, c.text);
    words.forEach((w) => {
      mergedWords.push({
        ...w,
        ...(c.sceneId ? { sceneId: c.sceneId } : {}),
        index: mergedWords.length,
      });
    });
  });

  return { cues: merged, words: mergedWords };
}

export interface SceneSubtitleCoverageInfo {
  scene: Scene;
  slot: TimelineAudioSlotInfo;
  cues: SubtitleCue[];
  cueCount: number;
  coveredSeconds: number;
  expectedAudioDur: number;
  coverageRatio: number;
  status: 'missing' | 'incomplete' | 'ok' | 'no-audio';
}

export function analyzeSceneSubtitleCoverage(
  allSlots: TimelineAudioSlotInfo[],
  cues: SubtitleCue[],
  hasGlobalNarration: boolean = false
): SceneSubtitleCoverageInfo[] {
  return allSlots.map((slot) => {
    const sceneCues = cues.filter((c) => resolveSceneIdForCue(c, allSlots) === slot.scene.id);
    const hasAudio = Boolean(slot.scene.audioAssetId) || hasGlobalNarration;
    const expectedAudioDur = Math.max(0.5, slot.expectedAudioDur);

    let coveredSeconds = 0;
    let maxEnd = slot.audioStart;
    sceneCues.forEach((c) => {
      coveredSeconds += Math.max(0, c.endTime - c.startTime);
      if (c.endTime > maxEnd) maxEnd = c.endTime;
    });

    const audioEnd = slot.audioStart + expectedAudioDur;
    const spanCovered =
      sceneCues.length > 0 ? Math.max(0, maxEnd - Math.min(sceneCues[0].startTime, slot.audioStart)) : 0;
    const coverageRatio = expectedAudioDur > 0 ? Math.min(1, Math.max(coveredSeconds, spanCovered * 0.75) / expectedAudioDur) : 0;

    let status: SceneSubtitleCoverageInfo['status'] = 'ok';
    if (!hasAudio) {
      status = 'no-audio';
    } else if (sceneCues.length === 0) {
      status = 'missing';
    } else if (
      (expectedAudioDur >= 4 && coveredSeconds < expectedAudioDur * 0.35) ||
      (expectedAudioDur >= 6 && audioEnd - maxEnd > Math.max(5.5, expectedAudioDur * 0.35))
    ) {
      status = 'incomplete';
    }

    return {
      scene: slot.scene,
      slot,
      cues: sceneCues,
      cueCount: sceneCues.length,
      coveredSeconds,
      expectedAudioDur,
      coverageRatio,
      status,
    };
  });
}

export function applyGlobalTimeShiftToCues(cues: SubtitleCue[], deltaSeconds: number): SubtitleCue[] {
  if (!deltaSeconds) return cues;
  const shifted = cues.map((cue) => {
    const dur = Math.max(0.12, cue.endTime - cue.startTime);
    const nextStart = Math.max(0, cue.startTime + deltaSeconds);
    const nextEnd = Math.max(nextStart + dur, cue.endTime + deltaSeconds);
    return {
      ...cue,
      startTime: Math.round(nextStart * 1000) / 1000,
      endTime: Math.round(nextEnd * 1000) / 1000,
      words: cue.words?.map((w) => {
        const wDur = Math.max(0.05, w.end - w.start);
        const ws = Math.max(0, w.start + deltaSeconds);
        return {
          ...w,
          start: Math.round(ws * 1000) / 1000,
          end: Math.round(Math.max(ws + wDur, w.end + deltaSeconds) * 1000) / 1000,
        };
      }),
    };
  });
  return resolveCueCollisions(shifted, 0.02);
}

export function splitCueAtWordIndex(
  cues: SubtitleCue[],
  cueId: string,
  splitWordIndex?: number
): SubtitleCue[] {
  const idx = cues.findIndex((c) => c.id === cueId);
  if (idx === -1) return cues;
  const target = cues[idx];
  const words =
    target.words && target.words.length > 0
      ? target.words
      : redistributeWordsWithinBounds(undefined, target.startTime, target.endTime, target.text);

  if (words.length < 2) return cues;
  const pivot =
    typeof splitWordIndex === 'number' && splitWordIndex > 0 && splitWordIndex < words.length
      ? splitWordIndex
      : Math.floor(words.length / 2);

  const firstWords = words.slice(0, pivot);
  const secondWords = words.slice(pivot);

  const midTime =
    Math.round(
      ((firstWords[firstWords.length - 1].end + secondWords[0].start) / 2) * 1000
    ) / 1000;

  const cueA: SubtitleCue = {
    ...target,
    endTime: Math.max(target.startTime + 0.15, firstWords[firstWords.length - 1].end || midTime),
    text: firstWords.map((w) => w.text).join(' '),
    words: firstWords,
  };
  const cueB: SubtitleCue = {
    id: `cue-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sceneId: target.sceneId,
    segmentId: target.segmentId,
    startTime: Math.max(cueA.endTime + 0.02, secondWords[0].start || midTime + 0.02),
    endTime: Math.max(cueA.endTime + 0.25, target.endTime),
    text: secondWords.map((w) => w.text).join(' '),
    words: secondWords,
  };

  const next = [...cues];
  next.splice(idx, 1, cueA, cueB);
  return resolveCueCollisions(next, 0.02);
}

export function mergeCueWithNext(cues: SubtitleCue[], cueId: string): SubtitleCue[] {
  const idx = cues.findIndex((c) => c.id === cueId);
  if (idx === -1 || idx >= cues.length - 1) return cues;
  const a = cues[idx];
  const b = cues[idx + 1];

  const wordsA =
    a.words && a.words.length > 0
      ? a.words
      : redistributeWordsWithinBounds(undefined, a.startTime, a.endTime, a.text);
  const wordsB =
    b.words && b.words.length > 0
      ? b.words
      : redistributeWordsWithinBounds(undefined, b.startTime, b.endTime, b.text);

  const merged: SubtitleCue = {
    ...a,
    endTime: Math.max(a.endTime, b.endTime),
    text: `${a.text.trim()} ${b.text.trim()}`.trim(),
    words: [...wordsA, ...wordsB],
  };

  const next = [...cues];
  next.splice(idx, 2, merged);
  return next;
}

// --- AUTO CORRECTION DICTIONARY (KAMUS KOREKSI) ---

export function loadSavedCorrectionRulesText(): string {
  try {
    return localStorage.getItem(CORRECTION_STORAGE_KEY) || DEFAULT_CORRECTION_RULES_TEXT;
  } catch {
    return DEFAULT_CORRECTION_RULES_TEXT;
  }
}

export function saveCorrectionRulesText(text: string): void {
  try {
    localStorage.setItem(CORRECTION_STORAGE_KEY, text);
  } catch {}
}

export function parseCorrectionRules(rulesText: string): Array<{ wrong: string; right: string }> {
  const rules: Array<{ wrong: string; right: string }> = [];
  const lines = (rulesText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const sepIndex = line.indexOf('=>');
    if (sepIndex === -1) continue;
    const wrong = line.slice(0, sepIndex).trim();
    const right = line.slice(sepIndex + 2).trim();
    if (wrong.length > 0 && right.length > 0) {
      rules.push({ wrong, right });
    }
  }
  // Longer multi-word rules take precedence first
  return rules.sort((a, b) => b.wrong.length - a.wrong.length);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function applyCorrectionDictionary(
  cues: SubtitleCue[],
  rulesText: string
): { cues: SubtitleCue[]; replacementCount: number } {
  const rules = parseCorrectionRules(rulesText);
  if (rules.length === 0) return { cues, replacementCount: 0 };

  let replacementCount = 0;

  const updatedCues = cues.map((cue) => {
    let nextText = cue.text;
    for (const rule of rules) {
      const pattern = new RegExp(
        `(?<![\\p{L}\\p{N}])${escapeRegExp(rule.wrong)}(?![\\p{L}\\p{N}])`,
        'giu'
      );
      nextText = nextText.replace(pattern, () => {
        replacementCount++;
        return rule.right;
      });
    }

    if (nextText === cue.text) return cue;
    return {
      ...cue,
      text: nextText,
      words: redistributeWordsWithinBounds(cue.words, cue.startTime, cue.endTime, nextText),
    };
  });

  return { cues: updatedCues, replacementCount };
}

export function findAndReplaceInCues(
  cues: SubtitleCue[],
  search: string,
  replaceWith: string,
  caseSensitive: boolean = false
): { cues: SubtitleCue[]; replacementCount: number } {
  const query = search.trim();
  if (!query) return { cues, replacementCount: 0 };

  let replacementCount = 0;
  const flags = caseSensitive ? 'gu' : 'giu';
  const regex = new RegExp(escapeRegExp(query), flags);

  const updated = cues.map((cue) => {
    let changed = false;
    const nextText = cue.text.replace(regex, () => {
      replacementCount++;
      changed = true;
      return replaceWith;
    });
    if (!changed) return cue;
    return {
      ...cue,
      text: nextText,
      words: redistributeWordsWithinBounds(cue.words, cue.startTime, cue.endTime, nextText),
    };
  });

  return { cues: updated, replacementCount };
}

// --- MULTI-FORMAT SUBTITLE EXPORTERS ---

function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s % 1) * 1000) % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatVttTime(sec: number): string {
  return formatSrtTime(sec).replace(',', '.');
}

function formatAssTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const cs = Math.floor((s % 1) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function hexToAssColor(hex: string, opacity: number = 1): string {
  const clean = (hex || '#FFFFFF').replace('#', '').trim();
  const r = clean.slice(0, 2) || 'FF';
  const g = clean.slice(2, 4) || 'FF';
  const b = clean.slice(4, 6) || 'FF';
  const assAlpha = Math.round((1 - Math.max(0, Math.min(1, opacity))) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${assAlpha}${b.toUpperCase()}${g.toUpperCase()}${r.toUpperCase()}`;
}

export function exportCuesToSRT(cues: SubtitleCue[]): string {
  return cues
    .map(
      (c, i) =>
        `${i + 1}\n${formatSrtTime(c.startTime)} --> ${formatSrtTime(c.endTime)}\n${c.text.trim()}`
    )
    .join('\n\n');
}

export function exportCuesToVTT(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (c) =>
        `${formatVttTime(c.startTime)} --> ${formatVttTime(c.endTime)}\n${c.text.trim()}`
    )
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
}

export function exportCuesToASS(
  cues: SubtitleCue[],
  rawSettings?: Partial<SubtitleSettings>,
  width: number = 1920,
  height: number = 1080
): string {
  const settings = normalizeSubtitleSettings(rawSettings);
  const primary = hexToAssColor(settings.color, 1);
  const secondary = hexToAssColor(settings.activeWordColor || '#FACC15', 1);
  const outline = hexToAssColor(settings.outlineColor, 1);
  const back = hexToAssColor(settings.bgColor, settings.bgOpacity);
  const alignment = settings.position === 'top' ? 8 : settings.position === 'middle' ? 5 : 2;
  const marginV = settings.position === 'middle' ? 20 : 64;

  const header = `[Script Info]
Title: FAH AI Video Studio Subtitles
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${settings.fontFamily},${settings.fontSize},${primary},${secondary},${outline},${back},-1,0,0,0,100,100,${settings.wordSpacing || 0},0,1,${settings.outlineWidth},2,${alignment},40,40,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const events = cues.map((cue) => {
    const start = formatAssTime(cue.startTime);
    const end = formatAssTime(cue.endTime);
    let lineText = cue.text.trim();
    if (settings.stylePreset === 'karaoke' && cue.words && cue.words.length > 0) {
      lineText = cue.words
        .map((w) => {
          const cs = Math.max(5, Math.round((w.end - w.start) * 100));
          return `{\\kf${cs}}${w.text}`;
        })
        .join(' ');
    }
    return `Dialogue: 0,${start},${end},Default,,0,0,0,,${lineText}`;
  });

  return `${header}\n${events.join('\n')}\n`;
}

export function exportCuesToTXT(cues: SubtitleCue[]): string {
  return cues.map((c) => c.text.trim()).filter(Boolean).join('\n');
}

export function exportCuesToJSON(
  cues: SubtitleCue[],
  words: SubtitleWord[],
  settings: SubtitleSettings
): string {
  return JSON.stringify(
    {
      format: 'FAH_AI_SUBTITLES_V1',
      exportedAt: new Date().toISOString(),
      settings,
      cues,
      words,
    },
    null,
    2
  );
}

// --- INDEXEDDB SUBTITLE PROJECT SNAPSHOTS ---

const SUB_DB_NAME = 'fah_subtitle_projects_db';
const SUB_DB_VERSION = 1;
const SUB_STORE = 'subtitleProjects';

class SubtitleSnapshotStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(SUB_DB_NAME, SUB_DB_VERSION);
        req.onupgradeneeded = (ev) => {
          const db = (ev.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(SUB_STORE)) {
            const store = db.createObjectStore(SUB_STORE, { keyPath: 'id' });
            store.createIndex('projectId', 'projectId', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return this.dbPromise;
  }

  async saveSnapshot(snapshot: SubtitleProjectSnapshot): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SUB_STORE, 'readwrite');
      tx.objectStore(SUB_STORE).put({
        ...snapshot,
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllSnapshots(): Promise<SubtitleProjectSnapshot[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SUB_STORE, 'readonly');
      const req = tx.objectStore(SUB_STORE).getAll();
      req.onsuccess = () =>
        resolve(
          ((req.result || []) as SubtitleProjectSnapshot[]).sort((a, b) =>
            (b.updatedAt || '').localeCompare(a.updatedAt || '')
          )
        );
      req.onerror = () => reject(req.error);
    });
  }

  async deleteSnapshot(id: string): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SUB_STORE, 'readwrite');
      tx.objectStore(SUB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async clearAllSnapshots(): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SUB_STORE, 'readwrite');
      tx.objectStore(SUB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export const subtitleSnapshotStore = new SubtitleSnapshotStore();

// --- STANDALONE UPLOADED VIDEO FILE HARDCODED SUBTITLE EXPORTER ---

export async function exportUploadedVideoWithSubtitles(
  videoFile: File,
  cues: SubtitleCue[],
  settings: SubtitleSettings,
  onProgress: (pct: number, statusText: string) => void,
  signal?: { cancelled: boolean }
): Promise<{ blob: Blob; filename: string; mimeType: string; fileExtension: 'mp4' | 'webm' }> {
  const objectUrl = URL.createObjectURL(videoFile);
  const video = document.createElement('video');
  video.src = objectUrl;
  video.crossOrigin = 'anonymous';
  video.playsInline = true;
  video.muted = false;

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  let audioCtx: AudioContext | null = null;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () =>
        reject(new Error(`Tidak dapat membuka video "${videoFile.name}". Format video mungkin tidak didukung browser.`));
    });

    const width = Math.max(320, video.videoWidth || 1280);
    const height = Math.max(240, video.videoHeight || 720);
    const duration = Math.max(0.5, video.duration || 5);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Kanvas 2D tidak tersedia untuk merender video.');

    const candidateMimes = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = candidateMimes.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
    if (!mimeType) {
      throw new Error(
        'Browser Anda tidak mendukung perekaman MediaRecorder (MP4/WebM). Gunakan format .SRT/.ASS atau coba Chrome/Edge terbaru.'
      );
    }
    const fileExtension: 'mp4' | 'webm' = mimeType.includes('mp4') ? 'mp4' : 'webm';

    const canvasStream = canvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // Route video audio into MediaStreamDestination so audio stays crisp & non-echoing
    try {
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaElementSource(video);
      const dest = audioCtx.createMediaStreamDestination();
      source.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    } catch {
      // Fallback: video without audio track or captureStream audio
      const cap = (video as unknown as { captureStream?: () => MediaStream }).captureStream?.();
      if (cap) {
        tracks.push(...cap.getAudioTracks());
      }
    }

    const combinedStream = new MediaStream(tracks);
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 6_000_000,
    });

    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const resultBlob = await new Promise<Blob>((resolve, reject) => {
      let rafId = 0;
      const stopAll = () => {
        if (rafId) cancelAnimationFrame(rafId);
        try {
          video.pause();
        } catch {}
      };

      recorder.onerror = (ev: any) => {
        stopAll();
        reject(new Error(ev?.error?.message || 'Perekaman MediaRecorder gagal saat memproses video.'));
      };

      recorder.onstop = () => {
        stopAll();
        resolve(new Blob(chunks, { type: mimeType }));
      };

      const drawLoop = () => {
        if (signal?.cancelled) {
          try {
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {}
          stopAll();
          reject(new Error('Ekspor video dibatalkan pengguna.'));
          return;
        }

        ctx.drawImage(video, 0, 0, width, height);
        drawStyledSubtitle(
          ctx,
          { settings, cues },
          width,
          height,
          video.currentTime,
          false
        );

        const pct = Math.min(99, Math.round((video.currentTime / duration) * 100));
        onProgress(pct, `Merender subtitle ke video (${pct}%) · ${video.currentTime.toFixed(1)}s / ${duration.toFixed(1)}s`);

        if (!video.ended && video.currentTime < duration) {
          rafId = requestAnimationFrame(drawLoop);
        } else {
          if (recorder.state !== 'inactive') {
            setTimeout(() => {
              if (recorder.state !== 'inactive') recorder.stop();
            }, 250);
          }
        }
      };

      video.onended = () => {
        onProgress(99, 'Menyelesaikan berkas video...');
        setTimeout(() => {
          if (recorder.state !== 'inactive') recorder.stop();
        }, 250);
      };

      video.currentTime = 0;
      recorder.start(200);
      video
        .play()
        .then(() => {
          rafId = requestAnimationFrame(drawLoop);
        })
        .catch((playErr) => {
          stopAll();
          reject(new Error(`Gagal memutar video untuk perekaman: ${playErr?.message || 'Autoplay diblokir'}`));
        });
    });

    onProgress(100, `Video bersubtitle permanen siap diunduh (.${fileExtension})`);
    const baseName = videoFile.name.replace(/\.[^.]+$/, '');
    return {
      blob: resultBlob,
      filename: `${baseName}_subtitled.${fileExtension}`,
      mimeType,
      fileExtension,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
    if (audioCtx) {
      await audioCtx.close().catch(() => {});
    }
  }
}
