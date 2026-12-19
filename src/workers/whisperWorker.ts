import { pipeline, env } from '@huggingface/transformers';

env.allowLocalModels = false;
env.useBrowserCache = true;

type AsrPipeline = Awaited<ReturnType<typeof pipeline<'automatic-speech-recognition'>>>;

const modelCache = new Map<string, AsrPipeline>();
const loadingModels = new Map<string, Promise<AsrPipeline>>();
let isCancelled = false;

interface PreloadRequest {
  type: 'preload';
  jobId: string;
  modelId: string;
}

interface TranscribeRequest {
  type: 'transcribe';
  jobId: string;
  modelId: string;
  language: string;
  chunks: Array<{
    index: number;
    startSec: number;
    endSec: number;
    samples: Float32Array;
  }>;
}

interface CancelRequest {
  type: 'cancel';
}

type WorkerMessage = PreloadRequest | TranscribeRequest | CancelRequest;

function mapWhisperLanguage(lang: string): string | undefined {
  if (!lang || lang === 'auto') return undefined;
  const map: Record<string, string> = {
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
  return map[lang] || lang;
}

async function getOrLoadModel(modelId: string, jobId: string): Promise<AsrPipeline> {
  const cached = modelCache.get(modelId);
  if (cached) {
    self.postMessage({
      type: 'model_progress',
      jobId,
      status: 'ready',
      progress: 100,
      file: modelId,
    });
    return cached;
  }

  let inFlight = loadingModels.get(modelId);
  if (!inFlight) {
    inFlight = pipeline('automatic-speech-recognition', modelId, {
      dtype: 'q8',
      progress_callback: (info: any) => {
        self.postMessage({
          type: 'model_progress',
          jobId,
          status: info?.status || 'progress',
          file: info?.file || '',
          progress: typeof info?.progress === 'number' ? info.progress : 0,
          loaded: info?.loaded || 0,
          total: info?.total || 0,
        });
      },
    })
      .then((pipe) => {
        modelCache.set(modelId, pipe);
        loadingModels.delete(modelId);
        return pipe;
      })
      .catch((err) => {
        loadingModels.delete(modelId);
        throw err;
      });
    loadingModels.set(modelId, inFlight);
  }

  return await inFlight;
}

self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'cancel') {
    isCancelled = true;
    return;
  }

  if (data.type === 'preload') {
    try {
      await getOrLoadModel(data.modelId, data.jobId);
      self.postMessage({ type: 'preloaded', jobId: data.jobId, modelId: data.modelId });
    } catch (err: any) {
      self.postMessage({
        type: 'preload_error',
        jobId: data.jobId,
        error: err?.message || String(err),
      });
    }
    return;
  }

  if (data.type === 'transcribe') {
    isCancelled = false;
    const { jobId, modelId, language, chunks } = data;

    try {
      self.postMessage({
        type: 'phase',
        jobId,
        phase: 'loading_model',
        message: `Memuat model ${modelId}...`,
      });

      const transcriber = await getOrLoadModel(modelId, jobId);
      if (isCancelled) {
        self.postMessage({ type: 'cancelled', jobId });
        return;
      }

      const mappedLang = mapWhisperLanguage(language);
      const totalChunks = chunks.length;

      self.postMessage({
        type: 'phase',
        jobId,
        phase: 'transcribing',
        message: `Mentranskripsi ${totalChunks} bagian audio...`,
      });

      for (let i = 0; i < totalChunks; i++) {
        if (isCancelled) {
          self.postMessage({ type: 'cancelled', jobId });
          return;
        }

        const chunk = chunks[i];
        let output: any;
        try {
          output = await transcriber(chunk.samples, {
            ...(mappedLang ? { language: mappedLang } : {}),
            task: 'transcribe',
            return_timestamps: 'word',
          });
        } catch (wordErr) {
          // Fallback to segment timestamps if model build doesn't expose cross-attention DTW heads
          output = await transcriber(chunk.samples, {
            ...(mappedLang ? { language: mappedLang } : {}),
            task: 'transcribe',
            return_timestamps: true,
          });
        }

        self.postMessage({
          type: 'chunk_result',
          jobId,
          chunkIndex: chunk.index,
          totalChunks,
          chunkStartSec: chunk.startSec,
          chunkEndSec: chunk.endSec,
          text: output?.text || '',
          chunks: Array.isArray(output?.chunks) ? output.chunks : [],
        });
      }

      self.postMessage({
        type: 'complete',
        jobId,
      });
    } catch (err: any) {
      self.postMessage({
        type: 'error',
        jobId,
        error: err?.message || String(err) || 'Terjadi kesalahan pada mesin Whisper AI.',
      });
    }
  }
};
