/**
 * FAH AI Video Studio - Strict Real-Time Unlimited Queue & Audio-First Sync Engine
 * Enforces mandatory live two-way communication with FAH Connector extension:
 * 1. Audio AI Studio wajib masuk dan terukur dulu -> lalu Gambar Google Flow diproses & menyesuaikan durasi.
 * 2. Menolak keras aset kosong / palsu (dataUrl kosong atau ukuran 0 byte).
 * 3. Ketika Audio & Gambar suatu adegan sudah tersedia di website -> otomatis memicu adegan berikutnya
 *    secara berkelanjutan tanpa batas (unlimited: ratusan / ribuan adegan) hingga adegan terakhir tuntas.
 * 4. Jika ekstensi benar-benar putus (3x gagal ping) atau sakelar otomasi dimatikan -> antrean berhenti jujur.
 */

import { Project, Scene, Asset, AudioProductionStrategy, QueueTargetMode } from '../types';
import { storage } from './storage';
import { extensionBridge } from './extensionBridge';
import { SyncEngine } from './syncEngine';
import { folderSyncService, FolderAssetEvent } from './folderSyncService';
import { detectProjectAspectRatio, measureImageDimensions } from './aspectRatioDetector';
import {
  NarrationBatch,
  MAX_AI_STUDIO_NARRATION_CHARS,
  buildNarrationBatches,
} from './batchNarrationService';
import {
  transcribeAndSplitAudioForScenes,
  applySplitClipsToProject,
} from './audioSceneSplitter';
import { SubtitleTranscriptionSession, prewarmWhisperModel } from './subtitleEngine';

export type QueueExecutionMode = QueueTargetMode;

export interface BatchAudioQueueItem {
  batchId: string;
  batchNumber: number;
  sceneIds: string[];
  sceneOrders: number[];
  charCount: number;
  wordCount: number;
  status: 'queued' | 'generating' | 'downloaded' | 'transcribing' | 'cutting' | 'complete' | 'failed';
  statusMessage: string;
  progressPct: number;
  error?: string | null;
}

export interface QueueProgressState {
  totalScenes: number;
  completedScenes: number;
  pendingScenes: number;
  activeImageJobs: number;
  activeAudioJobs: number;
  activeAudioBatches: number;
  failedJobs: number;
  isPaused: boolean;
  isRunning: boolean;
  autoChainEnabled: boolean;
  executionMode: QueueExecutionMode;
  audioStrategy: AudioProductionStrategy;
  batchProgressMessage?: string | null;
  batchQueue: BatchAudioQueueItem[];
  lastError?: string | null;
  quotaPausedNotice?: string | null;
  sessionLimitEnabled: boolean;
  scenesPerSession: number;
  sessionProcessedCount: number;
  sessionReachedLimit: boolean;
}

const AUTO_RECOVER_KEY = 'fah_queue_autorecover';
const AUTO_CHAIN_KEY = 'fah_queue_auto_chain';
const QUEUE_MODE_KEY = 'fah_queue_target_mode_v2';
const AUDIO_STRATEGY_KEY = 'fah_queue_audio_strategy';

export class QueueEngine {
  private project: Project | null = null;
  private isRunning: boolean = false;
  private isPaused: boolean = false;
  private userStoppedManually: boolean = false;
  private autoChainEnabled: boolean = true;
  private executionMode: QueueExecutionMode = 'both';
  private audioStrategy: AudioProductionStrategy = 'batch-whisper';
  private batchProgressMessage: string | null = null;
  private batchQueue: BatchAudioQueueItem[] = [];
  private activeAudioBatches: number = 0;
  private isImageTrackActive: boolean = false;
  private isAudioBatchTrackActive: boolean = false;
  private activeWhisperSession: SubtitleTranscriptionSession | null = null;
  private lastError: string | null = null;
  private quotaPausedNotice: string | null = null;
  private lastProgressAt: number = 0;
  private sessionProcessedCount: number = 0;
  private sessionReachedLimit: boolean = false;

  private onUpdateCallback?: (project: Project, progress: QueueProgressState) => void;
  private logListeners: Array<(logs: string[]) => void> = [];
  private logs: string[] = [];
  private autoContinueTimer: ReturnType<typeof setTimeout> | null = null;
  private pauseWaiters: Array<() => void> = [];

  private processedBatchSignatures: Set<string> = new Set();
  private batchSplitPromiseChain: Promise<void> = Promise.resolve();

  private pendingAssetResolvers: Map<
    string,
    { resolve: (asset: Asset) => void; reject: (err: any) => void; promise: Promise<Asset> }
  > = new Map();

  private pendingBatchAudioResolvers: Map<
    string,
    {
      resolve: (res: { dataUrl: string; filename: string; duration: number; blob: Blob }) => void;
      reject: (err: any) => void;
    }
  > = new Map();

  constructor() {
    try {
      const savedAutoChain = localStorage.getItem(AUTO_CHAIN_KEY);
      if (savedAutoChain === 'false') {
        this.autoChainEnabled = false;
      }
      const savedMode = localStorage.getItem(QUEUE_MODE_KEY);
      if (savedMode === 'images-only' || savedMode === 'audio-only' || savedMode === 'both') {
        this.executionMode = savedMode;
      }
      const savedStrategy = localStorage.getItem(AUDIO_STRATEGY_KEY);
      if (savedStrategy === 'batch-whisper' || savedStrategy === 'per-scene') {
        this.audioStrategy = savedStrategy;
      }
    } catch {}

    this.addLog(
      'Siap menjalankan antrean terpadu: Narasi gabungan <=1500 karakter otomatis ke AI Studio & dipotong Whisper bersamaan paralel saat Google Flow membuat gambar.'
    );

    extensionBridge.onAssetCollected((payload) => {
      this.lastProgressAt = Date.now();
      this.handleCollectedAssetFromExtension(payload);
    });

    folderSyncService.onFolderAsset((ev) => {
      this.lastProgressAt = Date.now();
      this.handleFolderAssetDetected(ev);
    });

    extensionBridge.onJobProgress((ev) => {
      this.lastProgressAt = Date.now();
      if (ev?.message) {
        if (ev.isBatch) {
          this.batchProgressMessage = `Audio Batch #${ev.batchNumber || 1} (${ev.step}/${ev.totalSteps}): ${ev.message}`;
          if (ev.batchId) {
            this.updateBatchItemState(ev.batchId, {
              status: 'generating',
              statusMessage: ev.message,
              progressPct: Math.min(45, Math.round((ev.step / Math.max(1, ev.totalSteps)) * 45)),
            });
          }
          this.addLog(`[Audio Batch #${ev.batchNumber || 1} · ${ev.step}/${ev.totalSteps}] ${ev.message}`);
          this.notify();
        } else {
          if (ev.jobType === 'image' && ev.sceneId && typeof ev.step === 'number') {
            const existingScene = this.project?.scenes.find((s) => s.id === ev.sceneId);
            if (existingScene && existingScene.imageStatus !== 'complete') {
              const nextImgStatus = ev.step >= 4 ? 'downloading' : 'processing';
              if (existingScene.imageStatus !== nextImgStatus) {
                this.updateSceneStatus(ev.sceneId, { imageStatus: nextImgStatus });
              }
            }
          }
          this.addLog(`[Adegan #${ev.sceneOrder || 1} · ${ev.step}/${ev.totalSteps}] ${ev.message}`);
        }
      }
    });

    // Tangkap sinyal kuota harian gratis Google AI Studio habis -> jeda aman tanpa error
    extensionBridge.onQuotaExhausted((ev) => {
      this.handleQuotaExhaustedPause(ev?.message, ev?.detail);
    });

    // Tangkap error real-time langsung dari tab Google AI Studio / Google Flow
    extensionBridge.onJobFailed((ev) => {
      if (!ev?.jobType) return;
      if (ev.error === 'QUEUE_STOPPED' || ev.error === 'QUEUE_PAUSED') {
        return;
      }
      if (ev.error === 'AI_STUDIO_QUOTA_EXCEEDED' || ev.quotaExceeded) {
        this.handleQuotaExhaustedPause(ev.message, ev.detail);
        return;
      }
      if (ev.isBatch && ev.batchId) {
        const batchPending = this.pendingBatchAudioResolvers.get(ev.batchId);
        if (batchPending) {
          this.pendingBatchAudioResolvers.delete(ev.batchId);
          batchPending.reject(new Error(ev.message || 'Gagal memproses batch audio AI Studio.'));
        }
        return;
      }
      if (!ev.sceneId) return;
      const key = `${ev.jobType}-${ev.sceneId}`;
      const pending = this.pendingAssetResolvers.get(key);
      if (pending) {
        this.pendingAssetResolvers.delete(key);
        pending.reject(new Error(ev.message || `Gagal memproses ${ev.jobType} di ekstensi.`));
      }
    });

    // Pantau status ekstensi: hanya hentikan jika benar-benar putus keras atau sakelar otomasi dimatikan.
    // Jika koneksi pulih & ada sesi antrean yang tertunda, lanjutkan otomatis.
    extensionBridge.subscribe((status) => {
      if (this.isRunning) {
        if (extensionBridge.isHardDisconnected()) {
          this.abortAllPendingJobs('Koneksi ke ekstensi FAH MotionForge terputus saat antrean berjalan.');
        } else if (status.automationEnabled === false) {
          this.setAutoRecoverFlag(false);
          this.abortAllPendingJobs('Otomasi di ekstensi dimatikan saat antrean berjalan.');
        }
        return;
      }

      if (
        status.connected &&
        status.automationEnabled !== false &&
        this.autoChainEnabled &&
        !this.isPaused &&
        !this.quotaPausedNotice &&
        !this.userStoppedManually &&
        this.getAutoRecoverFlag() &&
        this.project &&
        this.getNextIncompleteScene()
      ) {
        this.scheduleAutoContinueIfNeeded(undefined, 'Koneksi ekstensi tersambung kembali, melanjutkan antrean otomatis...');
      }
    });
  }

  private setAutoRecoverFlag(active: boolean) {
    try {
      localStorage.setItem(AUTO_RECOVER_KEY, active ? 'true' : 'false');
    } catch {}
  }

  private getAutoRecoverFlag(): boolean {
    try {
      return localStorage.getItem(AUTO_RECOVER_KEY) === 'true';
    } catch {
      return false;
    }
  }

  public isAutoChainEnabled(): boolean {
    return this.autoChainEnabled;
  }

  public setAutoChainEnabled(enabled: boolean) {
    this.autoChainEnabled = Boolean(enabled);
    try {
      localStorage.setItem(AUTO_CHAIN_KEY, this.autoChainEnabled ? 'true' : 'false');
    } catch {}
    this.addLog(
      this.autoChainEnabled
        ? 'Mode Auto-Lanjut Unlimited DIAKTIFKAN (otomatis lanjut ke adegan berikutnya sampai selesai).'
        : 'Mode Auto-Lanjut Unlimited DINONAKTIFKAN.'
    );
    this.notify();
  }

  public getLogs(): string[] {
    return [...this.logs];
  }

  public onLogsChange(cb: (logs: string[]) => void): () => void {
    this.logListeners.push(cb);
    cb(this.getLogs());
    return () => {
      this.logListeners = this.logListeners.filter((l) => l !== cb);
    };
  }

  public addLog(msg: string) {
    const formatted = `[${new Date().toLocaleTimeString()}] ${msg}`;
    this.logs = [formatted, ...this.logs.slice(0, 99)];
    for (const l of this.logListeners) {
      try {
        l(this.getLogs());
      } catch {}
    }
  }

  public getExecutionMode(): QueueExecutionMode {
    return this.executionMode;
  }

  public setExecutionMode(mode: QueueExecutionMode) {
    this.executionMode = mode;
    try {
      localStorage.setItem(QUEUE_MODE_KEY, mode);
    } catch {}
    const label =
      mode === 'images-only'
        ? 'Gambar Saja (Google Flow)'
        : mode === 'audio-only'
          ? 'Audio Saja (AI Studio TTS)'
          : 'Semua (Audio & Gambar)';
    this.addLog(`Target antrean diatur ke: ${label}.`);
    this.notify();
  }

  public getAudioStrategy(): AudioProductionStrategy {
    return this.project?.productionSettings?.audioStrategy || this.audioStrategy || 'batch-whisper';
  }

  public setAudioStrategy(strategy: AudioProductionStrategy) {
    this.audioStrategy = strategy;
    try {
      localStorage.setItem(AUDIO_STRATEGY_KEY, strategy);
    } catch {}
    if (this.project) {
      this.project = {
        ...this.project,
        productionSettings: {
          sessionLimitEnabled: Boolean(this.project.productionSettings?.sessionLimitEnabled),
          scenesPerSession: this.project.productionSettings?.scenesPerSession || 10,
          ...this.project.productionSettings,
          audioStrategy: strategy,
        },
      };
    }
    this.addLog(
      strategy === 'batch-whisper'
        ? 'Strategi Antrean: Gabung Narasi (Maks 1.500 Kar) + Whisper Auto-Potong berjalan paralel bersama Gambar Flow.'
        : 'Strategi Antrean: Sendiri-Sendiri Per Adegan (Audio AI Studio masuk dulu, lalu Gambar Flow menunggu).'
    );
    this.notify();
  }

  public getProject(): Project | null {
    return this.project;
  }

  private sceneNeedsWork(s: Scene, mode: QueueExecutionMode = this.executionMode): boolean {
    if (s.isLocked) return false;
    if (mode === 'images-only') return s.imageStatus !== 'complete';
    if (mode === 'audio-only') return s.audioStatus !== 'complete';
    return s.imageStatus !== 'complete' || s.audioStatus !== 'complete';
  }

  private getNextIncompleteScene(
    preferredSceneId?: string,
    mode: QueueExecutionMode = this.executionMode
  ): Scene | undefined {
    if (!this.project) return undefined;
    const sorted = [...this.project.scenes].sort((a, b) => a.order - b.order);
    if (preferredSceneId) {
      const preferred = sorted.find(
        (s) => s.id === preferredSceneId && this.sceneNeedsWork(s, mode)
      );
      if (preferred) return preferred;
    }
    return sorted.find((s) => this.sceneNeedsWork(s, mode));
  }

  private getSessionConfig(): { enabled: boolean; limit: number } {
    const ps = this.project?.productionSettings;
    const enabled = Boolean(ps?.sessionLimitEnabled);
    const limit = Math.max(1, Math.floor(Number(ps?.scenesPerSession) || 10));
    return { enabled, limit };
  }

  private scheduleAutoContinueIfNeeded(completedSceneOrder?: number, customMessage?: string) {
    if (
      this.isRunning ||
      this.isPaused ||
      this.quotaPausedNotice ||
      this.userStoppedManually ||
      this.sessionReachedLimit ||
      !this.autoChainEnabled ||
      !this.project
    ) {
      return;
    }

    const nextScene = this.getNextIncompleteScene();
    if (!nextScene) {
      this.setAutoRecoverFlag(false);
      return;
    }

    const extStatus = extensionBridge.getStatus();
    if (!extStatus.connected || extStatus.automationEnabled === false) {
      return;
    }

    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
    }

    const logMsg =
      customMessage ||
      (completedSceneOrder
        ? `Adegan #${completedSceneOrder} lengkap (Audio + Gambar tersinkron). Otomatis memicu Adegan #${nextScene.order}...`
        : `Melanjutkan antrean otomatis ke Adegan #${nextScene.order}...`);
    this.addLog(logMsg);

    this.autoContinueTimer = setTimeout(() => {
      this.autoContinueTimer = null;
      if (!this.isRunning && !this.isPaused && !this.userStoppedManually && this.autoChainEnabled) {
        this.startQueue(nextScene.id);
      }
    }, 900);
  }

  private updateBatchItemState(batchId: string, patch: Partial<BatchAudioQueueItem>) {
    let changed = false;
    this.batchQueue = this.batchQueue.map((item) => {
      if (item.batchId !== batchId) return item;
      changed = true;
      return { ...item, ...patch };
    });
    return changed;
  }

  private parseBatchRangeFromFilename(filename: string): {
    batchNumber?: number;
    startOrder?: number;
    endOrder?: number;
  } {
    const batchMatch = filename.match(/batch[_\s-]*(\d+)/i);
    const rangeMatch = filename.match(/(?:adegan|scene)[_\s-]*(\d+)\s*[-–_to]+\s*(\d+)/i);
    return {
      batchNumber: batchMatch ? parseInt(batchMatch[1], 10) : undefined,
      startOrder: rangeMatch ? parseInt(rangeMatch[1], 10) : undefined,
      endOrder: rangeMatch ? parseInt(rangeMatch[2], 10) : undefined,
    };
  }

  private isBatchAudioFilename(filename: string): boolean {
    const clean = (filename || '').trim();
    return (
      /^batch[_\s-]*\d+/i.test(clean) ||
      /(?:adegan|scene)[_\s-]*\d+\s*[-–]+\s*\d+/i.test(clean)
    );
  }

  private async handleBatchAudioCandidate(
    blob: Blob,
    filename: string,
    dataUrl?: string,
    duration?: number,
    metadata?: {
      batchId?: string;
      batchNumber?: number;
      sceneIds?: string[];
      sceneOrders?: number[];
    },
    fromLocalFolder = false
  ): Promise<{ handled: boolean; clipCount: number; error?: string }> {
    if (!this.project || !blob || blob.size < 256) {
      return { handled: false, clipCount: 0 };
    }

    // 1. Jika ada promise batch aktif yang sedang menunggu unduhan dari AI Studio, selesaikan langsung!
    let matchedPendingKey: string | undefined;
    if (metadata?.batchId && this.pendingBatchAudioResolvers.has(metadata.batchId)) {
      matchedPendingKey = metadata.batchId;
    } else if (this.pendingBatchAudioResolvers.size > 0) {
      const parsed = this.parseBatchRangeFromFilename(filename);
      for (const key of this.pendingBatchAudioResolvers.keys()) {
        if (
          parsed.batchNumber !== undefined &&
          key.startsWith(`batch-${parsed.batchNumber}-`)
        ) {
          matchedPendingKey = key;
          break;
        }
      }
      if (!matchedPendingKey && this.pendingBatchAudioResolvers.size === 1) {
        matchedPendingKey = this.pendingBatchAudioResolvers.keys().next().value;
      }
    }

    if (matchedPendingKey) {
      const resolver = this.pendingBatchAudioResolvers.get(matchedPendingKey);
      if (resolver) {
        const finalDataUrl = dataUrl || (await this.blobToDataUrl(blob));
        const dur =
          duration && duration > 0.1
            ? duration
            : await SyncEngine.measureAudioDuration(blob).catch(() => 0);
        this.processedBatchSignatures.add(`${filename}:${blob.size}`);
        this.pendingBatchAudioResolvers.delete(matchedPendingKey);
        resolver.resolve({
          dataUrl: finalDataUrl,
          blob,
          filename,
          duration: dur || 0,
        });
        return { handled: true, clipCount: 0 };
      }
    }

    // 2. Tangkap otomatis file Batch WAV yang baru terunduh (baik dari folder FAH_Studio/audio atau post-timeout ekstensi)
    const sig = `${filename}:${blob.size}`;
    if (this.processedBatchSignatures.has(sig) && !metadata?.sceneIds?.length) {
      return { handled: false, clipCount: 0 };
    }

    const sortedScenes = [...this.project.scenes].sort((a, b) => a.order - b.order);
    let targetScenes: Scene[] = [];

    if (metadata?.sceneIds && metadata.sceneIds.length > 0) {
      const idSet = new Set(metadata.sceneIds);
      targetScenes = sortedScenes.filter((s) => idSet.has(s.id) && s.audioStatus !== 'complete');
    } else if (metadata?.sceneOrders && metadata.sceneOrders.length > 0) {
      const ordSet = new Set(metadata.sceneOrders);
      targetScenes = sortedScenes.filter((s) => ordSet.has(s.order) && s.audioStatus !== 'complete');
    } else {
      const parsed = this.parseBatchRangeFromFilename(filename);
      if (parsed.startOrder !== undefined && parsed.endOrder !== undefined) {
        targetScenes = sortedScenes.filter(
          (s) =>
            s.order >= parsed.startOrder! &&
            s.order <= parsed.endOrder! &&
            s.audioStatus !== 'complete' &&
            s.narration.trim().length > 0
        );
      }
      if (targetScenes.length === 0) {
        const missingBatches = buildNarrationBatches(sortedScenes, {
          maxChars: MAX_AI_STUDIO_NARRATION_CHARS,
          format: this.project.productionSettings?.batchNarrationFormat || 'paragraph',
          onlyMissingAudio: true,
        });
        const chosenBatch =
          (parsed.batchNumber
            ? missingBatches.batches.find((b) => b.batchNumber === parsed.batchNumber)
            : undefined) || missingBatches.batches[0];
        if (chosenBatch) {
          targetScenes = chosenBatch.scenes;
        }
      }
    }

    if (targetScenes.length === 0) {
      return { handled: false, clipCount: 0 };
    }

    this.processedBatchSignatures.add(sig);

    let splitClipCount = 0;
    let splitError: string | undefined;

    const runSplit = async () => {
      if (!this.project) return;
      const ps = this.project.productionSettings;
      const modelId = ps?.whisperModel || 'Xenova/whisper-base';
      const language = ps?.whisperLanguage || 'id';
      const firstOrder = targetScenes[0].order;
      const lastOrder = targetScenes[targetScenes.length - 1].order;

      this.activeAudioBatches = Math.max(1, this.activeAudioBatches);
      this.batchProgressMessage = `File ${filename} terdeteksi! Whisper otomatis mentranskrip & memotong Adegan #${firstOrder}-#${lastOrder}...`;
      this.addLog(
        `[Pemulihan Batch WAV] ${filename} terbaca otomatis (${fromLocalFolder ? 'Folder FAH_Studio/audio' : 'Ekstensi'}). Menjalankan Whisper untuk memotong ${targetScenes.length} adegan...`
      );
      if (metadata?.batchId) {
        this.updateBatchItemState(metadata.batchId, {
          status: 'transcribing',
          statusMessage: 'Whisper mentranskrip audio batch...',
          progressPct: 55,
        });
      }
      this.notify();

      try {
        const sessionHolder: { current: SubtitleTranscriptionSession | null } = { current: null };
        const splitResult = await transcribeAndSplitAudioForScenes({
          audioSource: blob,
          filename,
          targetScenes,
          modelId,
          language,
          onProgress: (prog) => {
            this.activeWhisperSession = sessionHolder.current;
            this.batchProgressMessage = `Whisper (${filename}) ${prog.pct}%: ${prog.message}`;
            if (metadata?.batchId) {
              this.updateBatchItemState(metadata.batchId, {
                status: prog.phase === 'slicing' ? 'cutting' : 'transcribing',
                statusMessage: prog.message,
                progressPct: Math.max(50, Math.min(98, prog.pct)),
              });
            }
            this.notify();
          },
          sessionRef: sessionHolder,
        });
        this.activeWhisperSession = null;

        if (!this.project) return;
        const updatedProject = await applySplitClipsToProject(
          () => this.project!,
          splitResult.clips
        );
        this.project = updatedProject;
        splitClipCount = splitResult.clips.length;

        if (metadata?.batchId) {
          this.updateBatchItemState(metadata.batchId, {
            status: 'complete',
            statusMessage: `${splitClipCount} adegan terpotong rapi & tersinkron`,
            progressPct: 100,
            error: null,
          });
        }
        this.addLog(
          `✓ [Whisper Auto-Potong Selesai] ${splitClipCount} audio adegan dari ${filename} berhasil dipotong rapi, disimpan ke Pustaka Aset & disinkronkan!`
        );
        this.lastError = null;
      } catch (err: any) {
        this.activeWhisperSession = null;
        splitError = err?.message || `Gagal mentranskrip & memotong ${filename}.`;
        this.addLog(`GAGAL Auto-Potong Whisper (${filename}): ${splitError}`);
        if (metadata?.batchId) {
          this.updateBatchItemState(metadata.batchId, {
            status: 'failed',
            statusMessage: splitError,
            error: splitError,
          });
        }
      } finally {
        if (!this.isAudioBatchTrackActive) {
          this.activeAudioBatches = 0;
          this.batchProgressMessage = null;
        }
        this.notify();
      }
    };

    const nextChain = this.batchSplitPromiseChain.then(runSplit, runSplit);
    this.batchSplitPromiseChain = nextChain;
    await nextChain;

    return {
      handled: splitClipCount > 0,
      clipCount: splitClipCount,
      error: splitError,
    };
  }

  public async importAndSplitBatchAudioFile(
    file: File
  ): Promise<{ ok: boolean; clipCount: number; error?: string }> {
    if (!this.project) {
      return { ok: false, clipCount: 0, error: 'Tidak ada proyek aktif.' };
    }
    const sorted = [...this.project.scenes].sort((a, b) => a.order - b.order);
    const parsed = this.parseBatchRangeFromFilename(file.name);
    let targets = sorted.filter((s) => s.audioStatus !== 'complete' && s.narration.trim().length > 0);
    if (parsed.startOrder !== undefined && parsed.endOrder !== undefined) {
      const ranged = sorted.filter(
        (s) =>
          s.order >= parsed.startOrder! &&
          s.order <= parsed.endOrder! &&
          s.narration.trim().length > 0
      );
      if (ranged.length > 0) targets = ranged;
    }
    if (targets.length === 0) {
      targets = sorted.filter((s) => s.narration.trim().length > 0);
    }
    if (targets.length === 0) {
      return { ok: false, clipCount: 0, error: 'Tidak ada adegan bernarasi untuk dipotong.' };
    }

    this.processedBatchSignatures.delete(`${file.name}:${file.size}`);
    const res = await this.handleBatchAudioCandidate(
      file,
      file.name,
      undefined,
      undefined,
      { sceneIds: targets.map((t) => t.id), sceneOrders: targets.map((t) => t.order) },
      false
    );
    return { ok: res.handled, clipCount: res.clipCount, error: res.error };
  }

  /**
   * Menangani berkas WAV atau Gambar yang terbaca langsung dari folder lokal terhubung.
   * Mematuhi aturan ketat: audio hanya untuk folder audio, gambar hanya untuk folder gambar.
   */
  private async handleFolderAssetDetected(ev: FolderAssetEvent) {
    if (!this.project) return;
    // Jika berkas adalah gabungan Audio Batch (mis. Batch_01_Adegan_1-8.wav), serahkan langsung ke penangkap Batch + Whisper Auto-Potong!
    if (ev.type === 'audio' && this.isBatchAudioFilename(ev.filename || '')) {
      await this.handleBatchAudioCandidate(
        ev.blob,
        ev.filename,
        ev.dataUrl,
        ev.duration,
        undefined,
        true
      );
      return;
    }
    const sortedScenes = [...this.project.scenes].sort((a, b) => a.order - b.order);

    // 1. Cari adegan yang sedang menunggu penyelesaian antrean untuk tipe ini
    let targetScene: Scene | undefined;
    for (const sc of sortedScenes) {
      if (this.pendingAssetResolvers.has(`${ev.type}-${sc.id}`)) {
        if (!ev.sceneOrder || ev.sceneOrder === sc.order) {
          targetScene = sc;
          break;
        }
      }
    }

    // 2. Cocokkan berdasarkan nomor adegan pada nama berkas (mis. scene_1_...)
    if (!targetScene && ev.sceneOrder) {
      targetScene = sortedScenes.find((s) => s.order === ev.sceneOrder);
    }

    // 2b. Cocokkan berdasarkan judul adegan pada nama berkas (mis. "Generasi yang Kehilangan Fokus.wav")
    if (!targetScene && ev.filename) {
      const stripName = (raw: string) =>
        raw
          .replace(/\.[a-z0-9]+$/i, '')
          .replace(/[\s_]*\((?:1k|2k|4k)\)$/i, '')
          .replace(/[\s_]+(?:1k|2k|4k)$/i, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();
      const baseSlug = stripName(ev.filename);
      if (baseSlug.length >= 4) {
        targetScene =
          sortedScenes.find((s) => stripName(s.title) === baseSlug) ||
          sortedScenes.find((s) => {
            const st = stripName(s.title);
            return st.length >= 4 && (baseSlug.includes(st) || st.includes(baseSlug));
          });
      }
    }

    // 3. Jika belum ada, cocokkan adegan berikutnya yang membutuhkan tipe aset ini (tanpa blokir audio!)
    if (!targetScene) {
      if (ev.type === 'audio') {
        targetScene = sortedScenes.find((s) => s.audioStatus !== 'complete');
      } else {
        targetScene = sortedScenes.find((s) => s.imageStatus !== 'complete');
      }
    }

    if (!targetScene) return;

    // Hindari menimpa adegan yang sudah selesai bila bukan job aktif yang diminta ulang
    const isPendingJob = this.pendingAssetResolvers.has(`${ev.type}-${targetScene.id}`);
    if (!isPendingJob) {
      if (ev.type === 'audio' && targetScene.audioStatus === 'complete' && targetScene.audioAssetId) {
        return;
      }
      if (ev.type === 'image' && targetScene.imageStatus === 'complete' && targetScene.imageAssetId) {
        return;
      }
    }

    await this.handleCollectedAssetFromExtension({
      type: ev.type,
      sceneId: targetScene.id,
      sceneOrder: targetScene.order,
      filename: ev.filename,
      dataUrl: ev.dataUrl,
      duration: ev.duration,
      fromLocalFolder: true,
    });
  }

  private async handleQuotaExhaustedPause(message?: string, detail?: string) {
    const notice =
      message ||
      'Kuota harian gratis Google AI Studio sudah habis. Antrean audio berhenti sementara secara aman tanpa error.';

    const keepImagesRunning = this.isRunning && this.isImageTrackActive;
    const alreadyPausedSameNotice =
      Boolean(this.quotaPausedNotice) &&
      (keepImagesRunning || (this.isPaused && !this.isRunning));

    this.quotaPausedNotice = notice;
    this.lastError = null;
    this.activeAudioBatches = 0;
    this.batchProgressMessage = null;

    if (!keepImagesRunning) {
      this.isRunning = false;
      this.isPaused = true;
      this.userStoppedManually = true;
      this.setAutoRecoverFlag(false);
    }

    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }

    const pauseErr: any = new Error(notice);
    pauseErr.code = 'AI_STUDIO_QUOTA_EXCEEDED';

    for (const [key, p] of Array.from(this.pendingAssetResolvers.entries())) {
      if (!keepImagesRunning || key.startsWith('audio-')) {
        this.pendingAssetResolvers.delete(key);
        try {
          p.reject(pauseErr);
        } catch {}
      }
    }

    this.pendingBatchAudioResolvers.forEach((p) => {
      try {
        p.reject(pauseErr);
      } catch {}
    });
    this.pendingBatchAudioResolvers.clear();

    if (this.project) {
      let changed = false;
      const updatedProject: Project = {
        ...this.project,
        scenes: this.project.scenes.map((s): Scene => {
          if (
            s.audioStatus === 'processing' ||
            s.audioStatus === 'queued' ||
            s.audioStatus === 'downloading' ||
            s.audioStatus === 'validating'
          ) {
            changed = true;
            return { ...s, audioStatus: 'idle', syncStatus: 'waiting' };
          }
          return s;
        }),
      };
      this.project = updatedProject;
      if (changed) {
        await storage.saveProject(updatedProject);
      }
    }

    if (!alreadyPausedSameNotice) {
      const detailSuffix = detail ? ` (${detail.slice(0, 120)})` : '';
      this.addLog(
        keepImagesRunning
          ? `KUOTA AI STUDIO HABIS: Track audio dijeda aman, pembuatan gambar Google Flow tetap berlanjut.${detailSuffix}`
          : `BERHENTI SEMENTARA (KUOTA HABIS): ${notice}${detailSuffix}`
      );
    }
    this.notify();
  }

  private abortAllPendingJobs(reason: string) {
    this.lastError = reason;
    this.isRunning = false;
    this.isImageTrackActive = false;
    this.isAudioBatchTrackActive = false;
    this.activeAudioBatches = 0;
    this.batchProgressMessage = null;
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    try {
      this.activeWhisperSession?.cancel();
    } catch {}
    this.activeWhisperSession = null;
    this.batchQueue = this.batchQueue.map((item) =>
      item.status === 'complete'
        ? item
        : { ...item, status: 'failed', statusMessage: reason, error: reason }
    );
    this.pendingAssetResolvers.forEach((p) => {
      try {
        p.reject(new Error(reason));
      } catch {}
    });
    this.pendingAssetResolvers.clear();
    this.pendingBatchAudioResolvers.forEach((p) => {
      try {
        p.reject(new Error(reason));
      } catch {}
    });
    this.pendingBatchAudioResolvers.clear();
    this.resetInProgressSceneStatuses();
    this.addLog(`DIHENTIKAN: ${reason}`);
    this.notify();
  }

  private async handleCollectedAssetFromExtension(payload: any) {
    // Tangani hasil audio batch gabungan (<= 1500 karakter) dari ekstensi AI Studio
    if (payload?.type === 'audio' && payload?.isBatch) {
      try {
        let blob: Blob | undefined;
        let dataUrl: string | undefined = payload.dataUrl;
        if (dataUrl && dataUrl.startsWith('data:')) {
          const res = await fetch(dataUrl);
          blob = await res.blob();
        } else if (
          payload.assetUrl &&
          typeof payload.assetUrl === 'string' &&
          payload.assetUrl.startsWith('http')
        ) {
          const res = await fetch(payload.assetUrl);
          if (res.ok) {
            blob = await res.blob();
            dataUrl = await this.blobToDataUrl(blob);
          }
        }
        const batchKey = payload.batchId || '';
        const batchResolver = batchKey ? this.pendingBatchAudioResolvers.get(batchKey) : undefined;
        if (!blob || blob.size < 256 || !dataUrl) {
          if (batchResolver && batchKey) {
            this.pendingBatchAudioResolvers.delete(batchKey);
            batchResolver.reject(new Error('File audio batch dari AI Studio kosong atau gagal ditangkap.'));
          }
          return;
        }
        const fname = payload.filename || `${batchKey || 'Batch_01'}.wav`;
        const duration =
          payload.duration && payload.duration > 0.1
            ? payload.duration
            : await SyncEngine.measureAudioDuration(blob).catch(() => 0);

        if (!payload.fromLocalFolder) {
          folderSyncService.mirrorAssetToLinkedFolder('audio', fname, blob).catch(() => {});
        }

        await this.handleBatchAudioCandidate(
          blob,
          fname,
          dataUrl,
          duration,
          {
            batchId: batchKey,
            batchNumber: payload.batchNumber,
            sceneIds: payload.sceneIds,
            sceneOrders: payload.sceneOrders,
          },
          false
        );
      } catch (err: any) {
        const batchKey = payload.batchId || '';
        const batchResolver = batchKey ? this.pendingBatchAudioResolvers.get(batchKey) : undefined;
        if (batchResolver && batchKey) {
          this.pendingBatchAudioResolvers.delete(batchKey);
          batchResolver.reject(
            err instanceof Error ? err : new Error('Gagal membaca audio batch dari ekstensi.')
          );
        }
      }
      return;
    }

    if (!this.project || !payload?.sceneId) return;
    const scene = this.project.scenes.find((s) => s.id === payload.sceneId);
    if (!scene) return;

    const resolverKey = `${payload.type}-${payload.sceneId}`;
    const pending = this.pendingAssetResolvers.get(resolverKey);

    try {
      let blob: Blob | undefined;
      let dataUrl: string | undefined = payload.dataUrl;

      if (dataUrl && dataUrl.startsWith('data:')) {
        const res = await fetch(dataUrl);
        blob = await res.blob();
      } else if (payload.assetUrl && typeof payload.assetUrl === 'string' && payload.assetUrl.startsWith('http')) {
        try {
          const res = await fetch(payload.assetUrl);
          if (res.ok) {
            blob = await res.blob();
            dataUrl = await this.blobToDataUrl(blob);
          }
        } catch {}
      }

      const hasValidBlob = Boolean(blob && blob.size > 256);
      const hasValidDataUrl = Boolean(
        dataUrl &&
          (dataUrl.startsWith('data:image/') || dataUrl.startsWith('data:audio/')) &&
          dataUrl.length > 200
      );
      const hasValidHttpAsset = Boolean(payload.assetUrl && payload.assetUrl.startsWith('http'));

      if (!hasValidBlob && !hasValidDataUrl && !hasValidHttpAsset) {
        const emptyErr = new Error(
          `Aset ${payload.type === 'audio' ? 'WAV AI Studio' : 'gambar Flow'} Adegan #${scene.order} kosong / gagal ditangkap oleh ekstensi.`
        );
        if (pending) {
          this.pendingAssetResolvers.delete(resolverKey);
          pending.reject(emptyErr);
        }
        return;
      }

      let measuredDuration = payload.duration;
      if (payload.type === 'audio' && (!measuredDuration || measuredDuration <= 0.1)) {
        const measureTarget = blob || dataUrl || payload.assetUrl;
        if (measureTarget) {
          try {
            measuredDuration = await SyncEngine.measureAudioDuration(measureTarget);
          } catch {}
        }
      }

      if (payload.type === 'audio' && (!measuredDuration || measuredDuration <= 0.1)) {
        const badDurErr = new Error(
          `Audio Adegan #${scene.order} gagal terukur sebagai berkas WAV asli yang dapat diputar.`
        );
        if (pending) {
          this.pendingAssetResolvers.delete(resolverKey);
          pending.reject(badDurErr);
        }
        return;
      }

      const rawMime = blob?.type || (payload.type === 'image' ? 'image/png' : 'audio/wav');
      const normalizedMime =
        payload.type === 'audio' && (!rawMime || rawMime === 'application/octet-stream' || rawMime.includes('l16'))
          ? 'audio/wav'
          : rawMime;

      let imageDims: { width: number; height: number } | null = null;
      if (payload.type === 'image') {
        imageDims = await measureImageDimensions(blob || dataUrl || payload.assetUrl);
      }

      const assetId = `ext-${payload.type}-${scene.id}-${Date.now()}`;
      const asset: Asset = {
        id: assetId,
        projectId: scene.projectId,
        sceneId: scene.id,
        type: payload.type,
        filename:
          payload.filename ||
          `scene_${scene.order}_${payload.type === 'image' ? 'flow.png' : 'aistudio_suara.wav'}`,
        mimeType: normalizedMime,
        fileSize: blob?.size || (dataUrl ? Math.round((dataUrl.length * 3) / 4) : 0),
        dataUrl: dataUrl || payload.assetUrl,
        blob,
        duration: payload.type === 'audio' ? measuredDuration : undefined,
        width: imageDims?.width,
        height: imageDims?.height,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      };

      await storage.saveAsset(asset);

      // Sinkronkan aset ke folder lokal terhubung bila belum berasal dari folder watcher
      if (!payload.fromLocalFolder && (blob || dataUrl)) {
        folderSyncService.mirrorAssetToLinkedFolder(
          payload.type,
          asset.filename,
          blob || (dataUrl as string)
        );
      }

      if (pending) {
        if (payload.type === 'image') {
          this.updateSceneStatus(scene.id, { imageStatus: 'validating' });
        } else if (payload.type === 'audio') {
          this.updateSceneStatus(scene.id, { audioStatus: 'validating' });
        }
        pending.resolve(asset);
        this.pendingAssetResolvers.delete(resolverKey);
        return;
      }

      // Aset masuk di luar antrean aktif -> simpan & sinkronkan langsung tanpa memblokir urutan gambar/audio!
      if (payload.type === 'audio') {
        const duration = asset.duration || scene.targetDuration;
        this.updateSceneStatus(scene.id, {
          audioAssetId: asset.id,
          audioStatus: 'complete',
          actualAudioDuration: duration,
          syncStatus: scene.imageStatus === 'complete' ? 'in_sync' : 'waiting',
        });
        this.project = SyncEngine.synchronizeProject(this.project);
        await storage.saveProject(this.project);
        this.notify();

        const updatedAfterAudio = this.project.scenes.find((s) => s.id === scene.id);
        if (
          updatedAfterAudio &&
          updatedAfterAudio.audioStatus === 'complete' &&
          updatedAfterAudio.imageStatus === 'complete'
        ) {
          this.scheduleAutoContinueIfNeeded(updatedAfterAudio.order);
        }
      } else if (payload.type === 'image') {
        const latestScene = this.project.scenes.find((s) => s.id === payload.sceneId);
        this.updateSceneStatus(scene.id, {
          imageAssetId: asset.id,
          imageStatus: 'complete',
          syncStatus: latestScene?.audioStatus === 'complete' ? 'in_sync' : 'waiting',
        });
        const allProjectAssets = await storage.getAssetsByProjectId(this.project.id);
        const detectedRatio = detectProjectAspectRatio(
          this.project,
          allProjectAssets,
          asset.width && asset.height ? { width: asset.width, height: asset.height } : null
        );
        this.project = SyncEngine.synchronizeProject({
          ...this.project,
          aspectRatio: detectedRatio,
        });
        await storage.saveProject(this.project);
        this.notify();
        if (latestScene) {
          this.scheduleAutoContinueIfNeeded(latestScene.order);
        }
      }
    } catch (err: any) {
      console.error('Gagal memproses aset unduhan dari ekstensi:', err);
      if (pending) {
        this.pendingAssetResolvers.delete(resolverKey);
        pending.reject(err instanceof Error ? err : new Error('Gagal memproses aset dari ekstensi.'));
      }
    }
  }

  private blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  public setProject(incomingProject: Project) {
    // Lindungi state progres aktif agar re-render React lama tidak menimpa adegan yang baru selesai
    if (this.isRunning && this.project && this.project.id === incomingProject.id) {
      const activeSceneMap = new Map(this.project.scenes.map((s) => [s.id, s]));
      const mergedScenes = incomingProject.scenes.map((incScene) => {
        const cur = activeSceneMap.get(incScene.id);
        if (!cur) return incScene;
        const preserveAudio =
          cur.audioStatus === 'complete' ||
          cur.audioStatus === 'processing' ||
          cur.audioStatus === 'downloading' ||
          cur.audioStatus === 'validating';
        const preserveImage =
          cur.imageStatus === 'complete' ||
          cur.imageStatus === 'processing' ||
          cur.imageStatus === 'downloading' ||
          cur.imageStatus === 'validating';

        return {
          ...incScene,
          audioStatus: preserveAudio ? cur.audioStatus : incScene.audioStatus,
          audioAssetId: preserveAudio ? cur.audioAssetId : incScene.audioAssetId,
          actualAudioDuration: preserveAudio ? cur.actualAudioDuration : incScene.actualAudioDuration,
          imageStatus: preserveImage ? cur.imageStatus : incScene.imageStatus,
          imageAssetId: preserveImage ? cur.imageAssetId : incScene.imageAssetId,
          syncStatus:
            cur.audioStatus === 'complete' && cur.imageStatus === 'complete'
              ? cur.syncStatus
              : incScene.syncStatus,
          syncMetadata:
            cur.audioStatus === 'complete' && cur.imageStatus === 'complete'
              ? cur.syncMetadata
              : incScene.syncMetadata,
        };
      });
      this.project = {
        ...incomingProject,
        scenes: mergedScenes,
      };
      return;
    }

    this.project = incomingProject;
    if (incomingProject.productionSettings?.audioStrategy) {
      this.audioStrategy = incomingProject.productionSettings.audioStrategy;
    }
    if (incomingProject.productionSettings?.queueTargetMode) {
      this.executionMode = incomingProject.productionSettings.queueTargetMode;
    }

    // Jika sesi antrean sebelumnya belum tuntas (misal setelah refresh tab), lanjutkan otomatis begitu ekstensi siap
    if (
      !this.isRunning &&
      !this.isPaused &&
      !this.userStoppedManually &&
      this.autoChainEnabled &&
      this.getAutoRecoverFlag() &&
      this.getNextIncompleteScene()
    ) {
      const extStatus = extensionBridge.getStatus();
      if (extStatus.connected && extStatus.automationEnabled !== false) {
        this.scheduleAutoContinueIfNeeded(undefined, 'Melanjutkan sisa antrean unlimited secara otomatis...');
      }
    }
  }

  public setUpdateListener(cb: (project: Project, progress: QueueProgressState) => void) {
    this.onUpdateCallback = cb;
  }

  private notify() {
    if (!this.project || !this.onUpdateCallback) return;
    const progress = this.getProgressState();
    this.onUpdateCallback(this.project, progress);
  }

  public getProgressState(): QueueProgressState {
    const { enabled: sessionLimitEnabled, limit: scenesPerSession } = this.getSessionConfig();
    const strategy = this.getAudioStrategy();

    if (!this.project) {
      return {
        totalScenes: 0,
        completedScenes: 0,
        pendingScenes: 0,
        activeImageJobs: 0,
        activeAudioJobs: 0,
        activeAudioBatches: this.activeAudioBatches,
        failedJobs: 0,
        isPaused: this.isPaused,
        isRunning: this.isRunning,
        autoChainEnabled: this.autoChainEnabled,
        executionMode: this.executionMode,
        audioStrategy: strategy,
        batchProgressMessage: this.batchProgressMessage,
        batchQueue: this.batchQueue.map((b) => ({ ...b })),
        lastError: this.lastError,
        quotaPausedNotice: this.quotaPausedNotice,
        sessionLimitEnabled,
        scenesPerSession,
        sessionProcessedCount: this.sessionProcessedCount,
        sessionReachedLimit: this.sessionReachedLimit,
      };
    }

    const total = this.project.scenes.length;
    let completed = 0;
    let pending = 0;
    let activeImages = 0;
    let activeAudio = 0;
    let failed = 0;

    for (const sc of this.project.scenes) {
      const isComplete = sc.imageStatus === 'complete' && sc.audioStatus === 'complete';
      if (isComplete) completed++;
      else pending++;

      if (
        sc.imageStatus === 'processing' ||
        sc.imageStatus === 'queued' ||
        sc.imageStatus === 'downloading' ||
        sc.imageStatus === 'validating'
      ) {
        activeImages++;
      }
      if (
        sc.audioStatus === 'processing' ||
        sc.audioStatus === 'queued' ||
        sc.audioStatus === 'downloading' ||
        sc.audioStatus === 'validating'
      ) {
        activeAudio++;
      }
      if (strategy === 'batch-whisper') {
        if (sc.imageStatus === 'failed') failed++;
      } else if (sc.imageStatus === 'failed' || sc.audioStatus === 'failed') {
        failed++;
      }
    }

    if (strategy === 'batch-whisper') {
      const failedBatches = this.batchQueue.filter((b) => b.status === 'failed').length;
      failed += failedBatches;
    }

    return {
      totalScenes: total,
      completedScenes: completed,
      pendingScenes: pending,
      activeImageJobs: activeImages,
      activeAudioJobs: activeAudio,
      activeAudioBatches: this.activeAudioBatches,
      failedJobs: failed,
      isPaused: this.isPaused,
      isRunning: this.isRunning,
      autoChainEnabled: this.autoChainEnabled,
      executionMode: this.executionMode,
      audioStrategy: strategy,
      batchProgressMessage: this.batchProgressMessage,
      batchQueue: this.batchQueue.map((b) => ({ ...b })),
      lastError: this.lastError,
      quotaPausedNotice: this.quotaPausedNotice,
      sessionLimitEnabled,
      scenesPerSession,
      sessionProcessedCount: this.sessionProcessedCount,
      sessionReachedLimit: this.sessionReachedLimit,
    };
  }

  /**
   * Verifikasi ketat komunikasi dua arah website <-> ekstensi sebelum memproses antrean.
   */
  public async verifyRealExtensionConnection(): Promise<{ ok: boolean; error?: string }> {
    const liveStatus = await extensionBridge.ping();
    if (!liveStatus.installed || !liveStatus.connected) {
      return {
        ok: false,
        error:
          'Ekstensi FAH MotionForge belum terhubung ke website ini. Pastikan ekstensi aktif di chrome://extensions dan klik "Hubungkan Link" di popup ekstensi.',
      };
    }
    if (liveStatus.automationEnabled === false) {
      return {
        ok: false,
        error:
          'Sakelar Otomasi di ekstensi sedang NONAKTIF. Aktifkan terlebih dahulu sebelum menjalankan antrean.',
      };
    }
    return { ok: true };
  }

  /**
   * Jalankan track Audio Batch (<= 1500 karakter per batch -> AI Studio TTS -> Whisper auto-potong per adegan)
   * secara terpisah ("jamaah") dan paralel tanpa menghentikan track Gambar Flow.
   */
  private async runBatchAudioAndWhisperLoop(targetScenes: Scene[]): Promise<{ ok: boolean; error?: string }> {
    if (!this.project) return { ok: true };
    const ps = this.project.productionSettings;
    const format = ps?.batchNarrationFormat || 'paragraph';
    const modelId = ps?.whisperModel || 'Xenova/whisper-base';
    const language = ps?.whisperLanguage || 'id';

    const summary = buildNarrationBatches(targetScenes, {
      maxChars: MAX_AI_STUDIO_NARRATION_CHARS,
      format,
      onlyMissingAudio: true,
    });

    if (summary.batches.length === 0) {
      return { ok: true };
    }

    this.isAudioBatchTrackActive = true;
    this.batchQueue = summary.batches.map((b) => {
      const firstOrd = b.sceneOrders[0] ?? 1;
      const lastOrd = b.sceneOrders[b.sceneOrders.length - 1] ?? firstOrd;
      return {
        batchId: b.id,
        batchNumber: b.batchNumber,
        sceneIds: b.sceneIds,
        sceneOrders: b.sceneOrders,
        charCount: b.charCount,
        wordCount: b.wordCount,
        status: 'queued',
        statusMessage: `Antre (Adegan #${firstOrd}-#${lastOrd} · ${b.charCount} kar)`,
        progressPct: 0,
        error: null,
      };
    });
    this.notify();

    this.addLog(
      `[Audio Batch Jamaah] Menggabungkan ${summary.totalScenesConsidered} adegan menjadi ${summary.totalBatches} batch (maks 1.500 karakter/batch) untuk Google AI Studio + Whisper.`
    );

    // Hangatkan model Whisper di latar belakang saat AI Studio mulai menyintesis Batch #1
    prewarmWhisperModel(modelId);

    try {
      for (const batch of summary.batches) {
        if (this.isPaused && this.isRunning && !this.userStoppedManually) {
          const okResume = await this.waitWhilePaused();
          if (!okResume) break;
        }
        if (!this.isRunning || this.userStoppedManually || this.quotaPausedNotice || !this.project) {
          break;
        }

        const firstOrder = batch.sceneOrders[0] ?? 1;
        const lastOrder = batch.sceneOrders[batch.sceneOrders.length - 1] ?? firstOrder;

        this.activeAudioBatches = 1;
        this.batchProgressMessage = `Audio Batch ${batch.batchNumber}/${summary.totalBatches} (Adegan #${firstOrder}-#${lastOrder} · ${batch.charCount} kar): Mengirim teks ke Google AI Studio...`;
        this.updateBatchItemState(batch.id, {
          status: 'generating',
          statusMessage: 'Mengirim teks gabungan ke AI Studio...',
          progressPct: 15,
          error: null,
        });

        const batchIdSet = new Set(batch.sceneIds);
        this.project = {
          ...this.project,
          scenes: this.project.scenes.map((s) =>
            batchIdSet.has(s.id) && s.audioStatus !== 'complete'
              ? { ...s, audioStatus: 'processing' }
              : s
          ),
        };
        this.notify();

        let batchSuccess = false;
        let lastBatchErr = '';

        for (let attempt = 1; attempt <= 2; attempt++) {
          if (!this.isRunning || this.userStoppedManually || this.quotaPausedNotice || !this.project) {
            break;
          }
          try {
            if (attempt > 1) {
              this.updateBatchItemState(batch.id, {
                status: 'generating',
                statusMessage: 'Mencoba ulang batch audio AI Studio...',
                progressPct: 12,
                error: null,
              });
              this.notify();
            }

            const wavResult = await this.dispatchBatchAudioAndWait(batch, batch.text, 600000);
            if (this.isPaused && this.isRunning && !this.userStoppedManually) {
              const okResumeAfterDl = await this.waitWhilePaused();
              if (!okResumeAfterDl) break;
            }
            if (!this.isRunning || this.userStoppedManually || !this.project) {
              break;
            }

            this.updateBatchItemState(batch.id, {
              status: 'downloaded',
              statusMessage: `WAV diterima (${wavResult.duration}d) — menyiapkan Whisper...`,
              progressPct: 50,
            });
            this.batchProgressMessage = `Audio Batch ${batch.batchNumber}/${summary.totalBatches} (${wavResult.duration}d): Whisper gratis membaca & memotong per adegan...`;
            this.addLog(
              `[Audio Batch #${batch.batchNumber}] WAV (${wavResult.duration}d) diterima! Whisper sedang membaca & memotong ${batch.scenes.length} adegan (sementara gambar Flow tetap berjalan)...`
            );
            this.notify();

            const sessionHolder: { current: SubtitleTranscriptionSession | null } = { current: null };
            const splitResult = await transcribeAndSplitAudioForScenes({
              audioSource: wavResult.blob,
              filename: wavResult.filename,
              targetScenes: batch.scenes,
              modelId,
              language,
              onProgress: (prog) => {
                this.activeWhisperSession = sessionHolder.current;
                this.batchProgressMessage = `Audio Batch ${batch.batchNumber}/${summary.totalBatches} · Whisper ${prog.pct}%: ${prog.message}`;
                this.updateBatchItemState(batch.id, {
                  status: prog.phase === 'slicing' ? 'cutting' : 'transcribing',
                  statusMessage: prog.message,
                  progressPct: Math.max(52, Math.min(98, prog.pct)),
                });
                this.notify();
              },
              sessionRef: sessionHolder,
            });
            this.activeWhisperSession = null;

            if (!this.project) break;

            const updatedProject = await applySplitClipsToProject(
              () => this.project!,
              splitResult.clips
            );
            this.project = updatedProject;
            this.updateBatchItemState(batch.id, {
              status: 'complete',
              statusMessage: `${splitResult.clips.length} klip WAV terpotong rapi & tersinkron`,
              progressPct: 100,
              error: null,
            });
            this.addLog(
              `✓ [Audio Batch #${batch.batchNumber}] Selesai! ${splitResult.clips.length} klip audio adegan terpotong presisi & disinkronkan ke proyek.`
            );
            folderSyncService.scanNow().catch(() => {});
            this.notify();
            batchSuccess = true;
            break;
          } catch (err: any) {
            this.activeWhisperSession = null;
            const msg = err?.message || `Gagal memproses Audio Batch #${batch.batchNumber}.`;
            lastBatchErr = msg;
            if (err?.code === 'AI_STUDIO_QUOTA_EXCEEDED' || this.quotaPausedNotice) {
              this.updateBatchItemState(batch.id, {
                status: 'queued',
                statusMessage: 'Dijeda sementara (kuota harian AI Studio habis)',
              });
              this.activeAudioBatches = 0;
              this.batchProgressMessage = null;
              this.notify();
              return { ok: false, error: msg };
            }
            if (this.userStoppedManually || this.isPaused) {
              this.activeAudioBatches = 0;
              this.batchProgressMessage = null;
              this.notify();
              return { ok: false, error: msg };
            }

            const isRetryable =
              attempt === 1 &&
              this.isRunning &&
              !this.isPaused &&
              !this.userStoppedManually &&
              !extensionBridge.isHardDisconnected();
            if (isRetryable) {
              this.addLog(`[Audio Batch #${batch.batchNumber}] Gangguan sementara (${msg}). Mencoba ulang dalam 2.5 detik...`);
              await new Promise((r) => setTimeout(r, 2500));
              continue;
            }
          }
        }

        if (!batchSuccess && !this.userStoppedManually && !this.isPaused && !this.quotaPausedNotice) {
          // PENTING: Jangan menandai semua 8 baris adegan sebagai 'failed' agar antrean gambar Flow tetap bersih & independen!
          if (this.project) {
            this.project = {
              ...this.project,
              scenes: this.project.scenes.map((s) =>
                batchIdSet.has(s.id) && s.audioStatus !== 'complete'
                  ? { ...s, audioStatus: 'idle' }
                  : s
              ),
            };
            await storage.saveProject(this.project);
          }
          this.updateBatchItemState(batch.id, {
            status: 'failed',
            statusMessage: lastBatchErr || `Batch #${batch.batchNumber} gagal`,
            error: lastBatchErr || `Gagal memproses Audio Batch #${batch.batchNumber}.`,
          });
          this.activeAudioBatches = 0;
          this.batchProgressMessage = null;
          this.addLog(`GAGAL [Audio Batch #${batch.batchNumber}]: ${lastBatchErr}`);
          this.notify();
          return { ok: false, error: lastBatchErr };
        }

        if (batch.batchNumber < summary.batches.length && this.isRunning && !this.isPaused) {
          await new Promise((r) => setTimeout(r, 700));
        }
      }

      this.activeAudioBatches = 0;
      this.batchProgressMessage = null;
      this.notify();
      return { ok: true };
    } finally {
      this.isAudioBatchTrackActive = false;
    }
  }

  /**
   * Jalankan ulang HANYA antrean Audio Batch Jamaah (<= 1500 kar + Whisper) tanpa mengganggu antrean gambar.
   */
  public async startBatchAudioTrackOnly(): Promise<{ started: boolean; error?: string }> {
    if (!this.project || this.isRunning) {
      return { started: false };
    }
    const check = await this.verifyRealExtensionConnection();
    if (!check.ok) {
      this.lastError = check.error || 'Ekstensi tidak terhubung.';
      this.notify();
      return { started: false, error: this.lastError };
    }

    if (folderSyncService.getStatus().audioFolderName) {
      await folderSyncService.scanNow().catch(() => {});
      await this.batchSplitPromiseChain.catch(() => {});
    }

    const targets = [...this.project.scenes]
      .sort((a, b) => a.order - b.order)
      .filter((s) => !s.isLocked && s.audioStatus !== 'complete' && s.narration.trim().length > 0);
    if (targets.length === 0) {
      this.batchQueue = this.batchQueue.filter((b) => b.status === 'complete');
      this.addLog('Semua adegan bernarasi sudah memiliki audio klip.');
      this.notify();
      return { started: true };
    }

    this.lastError = null;
    this.quotaPausedNotice = null;
    this.userStoppedManually = false;
    this.isRunning = true;
    this.isPaused = false;
    await extensionBridge.setQueueControlState('running');

    const res = await this.runBatchAudioAndWhisperLoop(targets);
    this.activeAudioBatches = 0;
    this.batchProgressMessage = null;
    if (!res.ok && !this.quotaPausedNotice && !this.userStoppedManually && !this.isPaused) {
      this.lastError = res.error || 'Gagal menjalankan batch audio.';
    }
    if (this.project) {
      this.project = SyncEngine.synchronizeProject(this.project);
      await storage.saveProject(this.project);
    }
    this.isRunning = false;
    this.notify();
    return { started: true, error: res.error };
  }

  /**
   * Jalankan track Gambar Google Flow secara berurutan tanpa memblokir menunggu audio selesai.
   */
  private async runImageTrackLoop(targetSceneIds: string[]): Promise<{ ok: boolean; processed: number; error?: string }> {
    this.isImageTrackActive = true;
    let processed = 0;
    try {
      for (const scId of targetSceneIds) {
        if (this.isPaused && this.isRunning && !this.userStoppedManually) {
          const okResume = await this.waitWhilePaused();
          if (!okResume) break;
        }
        if (!this.isRunning || this.userStoppedManually || !this.project) {
          break;
        }
        const currentScene = this.project.scenes.find((s) => s.id === scId);
        if (!currentScene || currentScene.isLocked || currentScene.imageStatus === 'complete') {
          continue;
        }

        this.addLog(`[Gambar Flow] Memproses Adegan #${currentScene.order}: ${currentScene.title}...`);
        let ok = await this.processSceneInternal(scId, 'images-only');

        if (!ok && this.isRunning && !this.isPaused && !this.userStoppedManually) {
          const stillLive = await extensionBridge.ping();
          const errText = ((this.lastError as string | null) || '').toLowerCase();
          const isDisabledErr =
            errText.includes('dimatikan') ||
            errText.includes('terputus') ||
            errText.includes('dihentikan');
          if (stillLive.connected && stillLive.automationEnabled !== false && !isDisabledErr) {
            const isFlowAntiBot =
              errText.includes('unusual activity') ||
              errText.includes('aktivitas tidak biasa') ||
              errText.includes('menolak generasi');
            const retryCooldownMs = isFlowAntiBot ? 6500 : 2500;
            this.addLog(
              isFlowAntiBot
                ? `[Gambar Flow] Deteksi batas aktivitas wajar di Adegan #${currentScene.order}. Mendinginkan jeda 6.5 detik sebelum mencoba ulang...`
                : `[Gambar Flow] Mencoba ulang Adegan #${currentScene.order} dalam 2.5 detik...`
            );
            await new Promise((r) => setTimeout(r, retryCooldownMs));
            if (this.isPaused && this.isRunning && !this.userStoppedManually) {
              await this.waitWhilePaused();
            }
            if (this.isRunning && !this.isPaused && !this.userStoppedManually) {
              ok = await this.processSceneInternal(scId, 'images-only');
            }
          }
        }

        if (!ok) {
          if (this.userStoppedManually) {
            return { ok: true, processed };
          }
          const errMsg = this.lastError || `Gagal membuat gambar Adegan #${currentScene.order}.`;
          return { ok: false, processed, error: errMsg };
        }

        processed += 1;
        this.sessionProcessedCount = processed;
        folderSyncService.scanNow().catch(() => {});
        this.notify();

        if (this.isRunning && !this.userStoppedManually) {
          const naturalPauseMs = 1750 + Math.floor(Math.random() * 850);
          await new Promise((r) => setTimeout(r, naturalPauseMs));
          if (this.isPaused && this.isRunning && !this.userStoppedManually) {
            const okResumeAfterScene = await this.waitWhilePaused();
            if (!okResumeAfterScene) break;
          }
        }
      }
      return { ok: true, processed };
    } finally {
      this.isImageTrackActive = false;
    }
  }

  /**
   * Jalankan antrean terpadu sesuai pengaturan awal strategi:
   * - 'batch-whisper' (default): 1 klik langsung mengirim narasi gabungan <= 1500 kar ke AI Studio + Whisper auto-potong
   *   BERSAMAAN PARALEL dengan pembuatan gambar Google Flow agar sangat efisien.
   * - 'per-scene': Audio per adegan selesai dulu -> lalu gambar Google Flow menyesuaikan (saling tunggu).
   */
  public async startQueue(
    preferredSceneId?: string,
    overrideMode?: QueueExecutionMode
  ): Promise<{ started: boolean; error?: string }> {
    if (!this.project || this.isRunning) {
      return { started: false };
    }

    const activeMode: QueueExecutionMode = overrideMode || this.executionMode;
    if (overrideMode && overrideMode !== this.executionMode) {
      this.executionMode = overrideMode;
    }
    const strategy = this.getAudioStrategy();

    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }

    this.lastError = null;
    this.quotaPausedNotice = null;
    this.batchProgressMessage = null;
    this.activeAudioBatches = 0;
    this.userStoppedManually = false;
    this.sessionProcessedCount = 0;
    this.sessionReachedLimit = false;

    const check = await this.verifyRealExtensionConnection();
    if (!check.ok) {
      this.lastError = check.error || 'Ekstensi tidak terhubung.';
      this.notify();
      return { started: false, error: this.lastError };
    }

    if (strategy === 'batch-whisper' && activeMode !== 'images-only' && folderSyncService.getStatus().audioFolderName) {
      await folderSyncService.scanNow().catch(() => {});
      await this.batchSplitPromiseChain.catch(() => {});
    }

    const firstCandidate = this.getNextIncompleteScene(preferredSceneId, activeMode);
    if (!firstCandidate) {
      this.setAutoRecoverFlag(false);
      this.addLog('Tidak ada adegan tersisa pada target antrean yang dipilih.');
      this.notify();
      return { started: true };
    }

    this.isRunning = true;
    this.isPaused = false;
    this.lastProgressAt = Date.now();
    this.setAutoRecoverFlag(true);
    await extensionBridge.setQueueControlState('running');

    const startSessionCfg = this.getSessionConfig();

    // ALUR 1 (DEFAULT / REKOMENDASI): GABUNG NARASI <= 1500 KAR + WHISPER PARALEL BERSAMA GAMBAR FLOW
    if (strategy === 'batch-whisper' && activeMode !== 'images-only') {
      const sortedScenes = [...this.project.scenes].sort((a, b) => a.order - b.order);
      let candidateScenes = sortedScenes.filter((s) => this.sceneNeedsWork(s, activeMode));

      if (preferredSceneId) {
        const prefIdx = candidateScenes.findIndex((s) => s.id === preferredSceneId);
        if (prefIdx > 0) {
          candidateScenes = [
            ...candidateScenes.slice(prefIdx),
            ...candidateScenes.slice(0, prefIdx),
          ];
        }
      }

      if (startSessionCfg.enabled && candidateScenes.length > startSessionCfg.limit) {
        candidateScenes = candidateScenes.slice(0, startSessionCfg.limit);
      }

      const audioTargets =
        activeMode === 'both' || activeMode === 'audio-only'
          ? candidateScenes
              .filter((s) => s.audioStatus !== 'complete' && s.narration.trim().length > 0)
              .sort((a, b) => a.order - b.order)
          : [];

      const imageTargetIds =
        activeMode === 'both'
          ? candidateScenes
              .filter((s) => s.imageStatus !== 'complete')
              .map((s) => s.id)
          : [];

      if (audioTargets.length === 0) {
        this.batchQueue = this.batchQueue.filter((b) => b.status === 'complete');
      }

      this.addLog(
        activeMode === 'both'
          ? `Memulai antrean TERPADU (${candidateScenes.length} adegan): Track Audio Batch Jamaah <=1.500 kar (AI Studio + Whisper) berjalan terpisah & paralel dengan ${imageTargetIds.length} gambar Google Flow!`
          : `Memulai antrean Audio Batch Jamaah (${audioTargets.length} adegan, maks 1.500 kar/batch + auto-potong Whisper)...`
      );
      this.notify();

      const [audioTrackRes, imageTrackRes] = await Promise.all([
        this.runBatchAudioAndWhisperLoop(audioTargets),
        imageTargetIds.length > 0
          ? this.runImageTrackLoop(imageTargetIds)
          : Promise.resolve<{ ok: boolean; processed: number; error?: string }>({ ok: true, processed: 0 }),
      ]);

      this.activeAudioBatches = 0;
      this.batchProgressMessage = null;

      if (this.project) {
        this.project = SyncEngine.synchronizeProject(this.project);
        await storage.saveProject(this.project);
      }

      const combinedError = !imageTrackRes.ok
        ? imageTrackRes.error
        : !audioTrackRes.ok && !this.quotaPausedNotice
          ? audioTrackRes.error
          : null;

      if (combinedError && !this.userStoppedManually && !this.isPaused) {
        this.lastError = combinedError;
      }

      const remainingAny = this.getNextIncompleteScene(undefined, activeMode);
      if (!remainingAny && !this.quotaPausedNotice) {
        this.setAutoRecoverFlag(false);
        this.addLog(
          `SELESAI: Seluruh narasi batch & gambar Flow pada ${this.project?.scenes.length || 0} adegan tuntas tersinkronisasi!`
        );
      } else if (
        startSessionCfg.enabled &&
        candidateScenes.length >= startSessionCfg.limit &&
        remainingAny &&
        !this.quotaPausedNotice &&
        !combinedError
      ) {
        this.sessionReachedLimit = true;
        this.setAutoRecoverFlag(false);
        this.addLog(
          `BATAS SESI TERCAPAI (${candidateScenes.length} adegan sesi ini diproses). Klik "Lanjutkan Sesi Berikutnya" untuk sisa adegan.`
        );
      }

      this.isRunning = false;
      this.notify();
      return { started: true };
    }

    // ALUR 2: SENDIRI-SENDIRI PER ADEGAN (AUDIO <-> GAMBAR SALING TUNGGU) ATAU GAMBAR SAJA
    const initialPending = this.project.scenes.filter((s) => this.sceneNeedsWork(s, activeMode)).length;
    const modeNote =
      activeMode === 'images-only'
        ? 'Gambar Saja (Flow)'
        : activeMode === 'audio-only'
          ? 'Audio Saja (Per Adegan)'
          : 'Sendiri-Sendiri (Audio dulu → Gambar saling tunggu)';
    this.addLog(
      startSessionCfg.enabled
        ? `Memulai sesi antrean [${modeNote}] (maks ${startSessionCfg.limit} adegan/sesi · ${initialPending} adegan belum selesai)...`
        : `Memulai antrean [${modeNote}] (${initialPending} adegan tersisa)...`
    );
    this.notify();

    let nextPreferredId = preferredSceneId;
    let processedCount = 0;

    while (this.isRunning && !this.userStoppedManually && this.project) {
      if (this.isPaused) {
        const okResume = await this.waitWhilePaused();
        if (!okResume) break;
      }

      const scene = this.getNextIncompleteScene(nextPreferredId, activeMode);
      nextPreferredId = undefined;

      if (!scene) {
        this.setAutoRecoverFlag(false);
        this.addLog(
          `SELESAI: Seluruh target antrean [${modeNote}] pada ${this.project.scenes.length} adegan tuntas.`
        );
        break;
      }

      this.addLog(`Memproses Adegan #${scene.order}: ${scene.title}...`);

      let ok = await this.processSceneInternal(scene.id, activeMode);
      if (this.quotaPausedNotice) {
        this.addLog(`Antrean dijeda sementara pada Adegan #${scene.order} karena kuota AI Studio habis.`);
        break;
      }
      if (this.userStoppedManually || !this.isRunning) {
        break;
      }
      if (this.isPaused) {
        const okResume = await this.waitWhilePaused();
        if (!okResume) break;
      }

      if (!ok && this.isRunning && !this.isPaused) {
        const stillLive = await extensionBridge.ping();
        const errText = ((this.lastError as string | null) || '').toLowerCase();
        const isDisabledErr =
          errText.includes('dimatikan') ||
          errText.includes('terputus') ||
          errText.includes('dihentikan');

        if (stillLive.connected && stillLive.automationEnabled !== false && !isDisabledErr) {
          this.addLog(`Mencoba ulang otomatis Adegan #${scene.order} dalam 2.5 detik...`);
          await new Promise((r) => setTimeout(r, 2500));
          if (this.isPaused && this.isRunning && !this.userStoppedManually) {
            await this.waitWhilePaused();
          }
          if (this.isRunning && !this.isPaused && !this.quotaPausedNotice && !this.userStoppedManually) {
            ok = await this.processSceneInternal(scene.id, activeMode);
          }
        }
      }

      if (!ok) {
        if (this.quotaPausedNotice || this.userStoppedManually || !this.isRunning) {
          break;
        }
        if (!this.lastError) {
          const stillLive = await extensionBridge.ping();
          this.lastError = !stillLive.connected
            ? 'Koneksi ke ekstensi terputus di tengah antrean.'
            : `Adegan #${scene.order} gagal diproses oleh ekstensi. Antrean dihentikan.`;
        }
        this.addLog(`Antrean berhenti pada Adegan #${scene.order}: ${this.lastError}`);
        break;
      }

      processedCount += 1;
      this.sessionProcessedCount = processedCount;
      if (!this.isRunning || this.userStoppedManually) break;

      folderSyncService.scanNow().catch(() => {});

      const upcoming = this.getNextIncompleteScene(undefined, activeMode);
      if (!upcoming) {
        this.setAutoRecoverFlag(false);
        this.addLog(
          `SELESAI (${processedCount} adegan diproses sesi ini): Seluruh target antrean tuntas!`
        );
        break;
      }

      const activeSessionCfg = this.getSessionConfig();
      if (activeSessionCfg.enabled && processedCount >= activeSessionCfg.limit) {
        this.sessionReachedLimit = true;
        this.setAutoRecoverFlag(false);
        this.addLog(
          `BATAS SESI TERCAPAI (${processedCount}/${activeSessionCfg.limit} adegan diproses). Masih ada adegan tersisa — klik "Lanjutkan Sesi Berikutnya" atau matikan batas di Pengaturan.`
        );
        break;
      }

      this.addLog(
        `Adegan #${scene.order} selesai. Melanjutkan ke Adegan #${upcoming.order}...`
      );
      await new Promise((r) => setTimeout(r, 900));
    }

    this.isRunning = false;
    this.notify();
    return { started: true };
  }

  private resolveAllPauseWaiters() {
    if (this.pauseWaiters.length === 0) return;
    const waiters = [...this.pauseWaiters];
    this.pauseWaiters = [];
    waiters.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  }

  private async waitWhilePaused(): Promise<boolean> {
    while (this.isPaused && this.isRunning && !this.userStoppedManually && !this.quotaPausedNotice) {
      await new Promise<void>((resolve) => {
        this.pauseWaiters.push(resolve);
      });
    }
    return this.isRunning && !this.userStoppedManually && !this.quotaPausedNotice;
  }

  private resetInProgressSceneStatuses() {
    if (!this.project) return;
    const isActiveStatus = (st?: string) =>
      st === 'processing' || st === 'downloading' || st === 'queued' || st === 'validating';
    let changed = false;
    this.project = {
      ...this.project,
      scenes: this.project.scenes.map((s) => {
        const resetAud = isActiveStatus(s.audioStatus);
        const resetImg = isActiveStatus(s.imageStatus);
        if (!resetAud && !resetImg) return s;
        changed = true;
        return {
          ...s,
          audioStatus: resetAud ? 'idle' : s.audioStatus,
          imageStatus: resetImg ? 'idle' : s.imageStatus,
        };
      }),
    };
    if (changed) {
      storage.saveProject(this.project).catch(() => {});
    }
  }

  public pauseQueue() {
    this.isPaused = true;
    this.sessionReachedLimit = false;
    this.setAutoRecoverFlag(false);
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    extensionBridge.setQueueControlState('paused');
    this.addLog(
      'Antrean dijeda — sinyal Jeda dikirim ke Ekstensi (menahan unduhan otomatis di AI Studio & Google Flow sampai Anda klik Lanjutkan).'
    );
    this.notify();
  }

  public resumeQueue() {
    this.isPaused = false;
    this.quotaPausedNotice = null;
    this.userStoppedManually = false;
    this.sessionReachedLimit = false;
    this.lastProgressAt = Date.now();
    extensionBridge.setQueueControlState('running');
    this.resolveAllPauseWaiters();
    this.addLog(
      'Antrean dilanjutkan — Ekstensi diizinkan melanjutkan & langsung mengunduh jika hasil sudah siap.'
    );
    if (!this.isRunning) {
      this.startQueue();
      return;
    }
    this.notify();
  }

  public stopQueue() {
    this.isRunning = false;
    this.isPaused = false;
    this.isImageTrackActive = false;
    this.isAudioBatchTrackActive = false;
    this.quotaPausedNotice = null;
    this.userStoppedManually = true;
    this.sessionReachedLimit = false;
    this.activeAudioBatches = 0;
    this.batchProgressMessage = null;
    this.setAutoRecoverFlag(false);
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    extensionBridge.setQueueControlState('stopped');
    this.resolveAllPauseWaiters();
    try {
      this.activeWhisperSession?.cancel();
    } catch {}
    this.activeWhisperSession = null;
    this.batchQueue = this.batchQueue.map((item) =>
      item.status === 'complete'
        ? item
        : {
            ...item,
            status: 'queued',
            statusMessage: 'Dihentikan pengguna — siap dijalankan ulang',
          }
    );
    this.pendingAssetResolvers.forEach((p) => {
      try {
        p.reject(new Error('Antrean dihentikan oleh pengguna.'));
      } catch {}
    });
    this.pendingAssetResolvers.clear();
    this.pendingBatchAudioResolvers.forEach((p) => {
      try {
        p.reject(new Error('Antrean dihentikan oleh pengguna.'));
      } catch {}
    });
    this.pendingBatchAudioResolvers.clear();
    this.resetInProgressSceneStatuses();
    this.addLog('Antrean dihentikan penuh & sinyal Hentikan dikirim ke Ekstensi (tidak akan mengunduh).');
    this.notify();
  }

  public stopAndClear() {
    this.isRunning = false;
    this.isPaused = false;
    this.isImageTrackActive = false;
    this.isAudioBatchTrackActive = false;
    this.quotaPausedNotice = null;
    this.userStoppedManually = true;
    this.sessionProcessedCount = 0;
    this.sessionReachedLimit = false;
    this.activeAudioBatches = 0;
    this.batchProgressMessage = null;
    this.batchQueue = [];
    this.lastError = null;
    this.setAutoRecoverFlag(false);
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    extensionBridge.setQueueControlState('stopped');
    this.resolveAllPauseWaiters();
    try {
      this.activeWhisperSession?.cancel();
    } catch {}
    this.activeWhisperSession = null;
    this.pendingAssetResolvers.forEach((p) => {
      try {
        p.reject(new Error('Antrean dihentikan dan dibersihkan.'));
      } catch {}
    });
    this.pendingAssetResolvers.clear();
    this.pendingBatchAudioResolvers.forEach((p) => {
      try {
        p.reject(new Error('Antrean dihentikan dan dibersihkan.'));
      } catch {}
    });
    this.pendingBatchAudioResolvers.clear();
    this.logs = [];
    this.project = null;
    this.logListeners.forEach((cb) => {
      try {
        cb([]);
      } catch {}
    });
    this.notify();
  }

  /**
   * Mengirim 1 teks narasi batch gabungan (<= 1500 karakter) ke Google AI Studio via Ekstensi
   * lalu menunggu audio WAV panjang utuh untuk diteruskan ke pemotongan otomatis Whisper.
   */
  public async dispatchBatchAudioAndWait(
    batch: NarrationBatch,
    customText?: string,
    timeoutMs = 600000
  ): Promise<{ dataUrl: string; filename: string; duration: number; blob: Blob }> {
    const check = await this.verifyRealExtensionConnection();
    if (!check.ok) {
      throw new Error(check.error || 'Ekstensi tidak terhubung.');
    }

    const finalText = (customText ?? batch.text).trim();
    if (!finalText) {
      throw new Error('Teks narasi batch kosong.');
    }
    if (finalText.length > 1500) {
      throw new Error(`Teks batch melebihi batas maksimal 1500 karakter (${finalText.length} karakter).`);
    }

    const firstOrder = batch.sceneOrders[0] ?? 1;
    const lastOrder = batch.sceneOrders[batch.sceneOrders.length - 1] ?? firstOrder;

    const waitPromise = new Promise<{
      dataUrl: string;
      filename: string;
      duration: number;
      blob: Blob;
    }>((resolve, reject) => {
      let activeElapsedMs = 0;
      let lastTickAt = Date.now();
      const timer = setInterval(() => {
        const now = Date.now();
        if (!this.isPaused) {
          activeElapsedMs += now - lastTickAt;
        }
        lastTickAt = now;
        if (activeElapsedMs >= timeoutMs) {
          clearInterval(timer);
          this.pendingBatchAudioResolvers.delete(batch.id);
          reject(new Error('Timeout menunggu Google AI Studio mengunduh audio batch.'));
        }
      }, 2000);

      this.pendingBatchAudioResolvers.set(batch.id, {
        resolve: (res) => {
          clearInterval(timer);
          resolve(res);
        },
        reject: (err) => {
          clearInterval(timer);
          reject(err);
        },
      });
    });

    this.addLog(
      `Mengirim Batch #${batch.batchNumber} (Adegan #${firstOrder}-#${lastOrder}, ${finalText.length} karakter) ke Google AI Studio...`
    );

    await extensionBridge.setQueueControlState('running');
    await extensionBridge.dispatchAudioJob({
      id: `batch-aud-${batch.id}-${Date.now()}`,
      sceneId: batch.sceneIds[0] || batch.id,
      sceneOrder: firstOrder,
      sceneTitle: `Batch_${String(batch.batchNumber).padStart(2, '0')}_Adegan_${firstOrder}-${lastOrder}`,
      narration: finalText,
      isBatch: true,
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      sceneIds: batch.sceneIds,
      sceneOrders: batch.sceneOrders,
    });

    return await waitPromise;
  }

  /**
   * Dipanggil tombol "Jalankan" pada baris adegan:
   * Jika Auto-Lanjut aktif -> otomatis memproses adegan ini LALU terus lanjut ke semua adegan berikutnya sampai tuntas!
   */
  public async processSceneParallel(
    sceneId: string,
    overrideMode?: QueueExecutionMode
  ): Promise<boolean> {
    if (!this.project) return false;
    const requestedMode = overrideMode || this.executionMode;
    const effectiveMode: QueueExecutionMode =
      this.getAudioStrategy() === 'batch-whisper' && requestedMode === 'both'
        ? 'images-only'
        : requestedMode;
    this.userStoppedManually = false;
    await extensionBridge.setQueueControlState('running');

    if (this.autoChainEnabled && !this.isRunning && !overrideMode) {
      const target = this.project.scenes.find((s) => s.id === sceneId);
      if (target && this.sceneNeedsWork(target, requestedMode)) {
        const res = await this.startQueue(sceneId, requestedMode);
        return Boolean(res.started);
      }
      const next = this.getNextIncompleteScene(undefined, requestedMode);
      if (next) {
        const res = await this.startQueue(next.id, requestedMode);
        return Boolean(res.started);
      }
    }

    const ok = await this.processSceneInternal(sceneId, effectiveMode);
    if (ok && this.autoChainEnabled && !this.isRunning && !this.userStoppedManually) {
      this.scheduleAutoContinueIfNeeded(
        this.project.scenes.find((s) => s.id === sceneId)?.order
      );
    }
    return ok;
  }

  /**
   * Memproses 1 adegan secara fleksibel sesuai mode:
   * - Gambar Flow dapat dibuat duluan walau audio belum ada (audio menyusul via Batch Whisper).
   * - Bila audio sudah ada (termasuk hasil auto-split Whisper), Flow otomatis memakai durasi audio tersebut.
   */
  private async processSceneInternal(
    sceneId: string,
    mode: QueueExecutionMode = this.executionMode
  ): Promise<boolean> {
    if (!this.project) return false;

    const scene = this.project.scenes.find((s) => s.id === sceneId);
    if (!scene) return false;

    const check = await this.verifyRealExtensionConnection();
    if (!check.ok) {
      this.lastError = check.error || 'Ekstensi tidak terhubung.';
      this.updateSceneStatus(sceneId, {
        audioStatus: scene.audioStatus === 'complete' ? 'complete' : mode === 'images-only' ? scene.audioStatus : 'failed',
        imageStatus: scene.imageStatus === 'complete' ? 'complete' : mode === 'audio-only' ? scene.imageStatus : 'failed',
      });
      await storage.saveProject(this.project);
      this.notify();
      return false;
    }

    this.lastError = null;
    const shouldDoAudio = mode !== 'images-only';
    const shouldDoImage = mode !== 'audio-only';

    // 1. Proses Audio AI Studio jika diminta & belum selesai
    if (shouldDoAudio && scene.audioStatus !== 'complete') {
      this.updateSceneStatus(sceneId, {
        audioStatus: 'processing',
        syncStatus: 'waiting',
      });
      try {
        const audioRes = await this.runAudioViaExtension(scene);
        await storage.saveAsset(audioRes.asset);
        const latestScene = this.project.scenes.find((s) => s.id === sceneId);
        this.updateSceneStatus(sceneId, {
          audioStatus: 'complete',
          audioAssetId: audioRes.asset.id,
          actualAudioDuration: audioRes.duration,
          syncStatus: latestScene?.imageStatus === 'complete' ? 'in_sync' : 'waiting',
        });
        this.project = SyncEngine.synchronizeProject(this.project);
        await storage.saveProject(this.project);
        this.notify();
      } catch (err: any) {
        if (err?.code === 'AI_STUDIO_QUOTA_EXCEEDED' || this.quotaPausedNotice) {
          this.lastError = null;
          this.updateSceneStatus(sceneId, { audioStatus: 'idle', syncStatus: 'waiting' });
          if (this.project) {
            await storage.saveProject(this.project);
          }
          this.notify();
          return false;
        }
        this.lastError = err?.message || `Gagal membuat audio Adegan #${scene.order}`;
        this.updateSceneStatus(sceneId, { audioStatus: 'failed' });
        await storage.saveProject(this.project);
        this.notify();
        return false;
      }
    }

    if (this.isPaused || (!this.isRunning && this.lastError)) {
      return false;
    }

    // 2. Proses Gambar Google Flow (diizinkan berjalan meski audio belum masuk!)
    let latestImageDims: { width: number; height: number } | null = null;
    const updatedScene = this.project.scenes.find((s) => s.id === sceneId);
    if (shouldDoImage && updatedScene && updatedScene.imageStatus !== 'complete') {
      this.updateSceneStatus(sceneId, {
        imageStatus: 'processing',
      });
      try {
        const imageAsset = await this.runImageViaExtension(updatedScene);
        if (imageAsset.width && imageAsset.height) {
          latestImageDims = { width: imageAsset.width, height: imageAsset.height };
        }
        await storage.saveAsset(imageAsset);
        this.updateSceneStatus(sceneId, {
          imageStatus: 'complete',
          imageAssetId: imageAsset.id,
        });
      } catch (err: any) {
        this.lastError = err?.message || `Gagal membuat gambar Adegan #${updatedScene.order}`;
        this.updateSceneStatus(sceneId, { imageStatus: 'failed' });
        await storage.saveProject(this.project);
        this.notify();
        return false;
      }
    }

    // 3. Sinkronisasi & Deteksi Rasio Otomatis
    const latestScene = this.project.scenes.find((s) => s.id === sceneId);
    if (latestScene) {
      const bothReady =
        latestScene.audioStatus === 'complete' && latestScene.imageStatus === 'complete';
      this.updateSceneStatus(sceneId, {
        syncStatus: bothReady ? 'in_sync' : 'waiting',
      });
      const allProjectAssets = await storage.getAssetsByProjectId(this.project.id);
      const detectedRatio = detectProjectAspectRatio(
        this.project,
        allProjectAssets,
        latestImageDims
      );
      this.project = SyncEngine.synchronizeProject({
        ...this.project,
        aspectRatio: detectedRatio,
      });
      await storage.saveProject(this.project);
      this.notify();

      if (mode === 'images-only' && latestScene.imageStatus === 'complete') return true;
      if (mode === 'audio-only' && latestScene.audioStatus === 'complete') return true;
      return bothReady;
    }

    return false;
  }

  private waitForExtensionAsset(
    sceneId: string,
    type: 'image' | 'audio',
    timeoutMs: number = 210000
  ): Promise<Asset> {
    this.lastProgressAt = Date.now();
    const key = `${type}-${sceneId}`;
    let resolveFn!: (asset: Asset) => void;
    let rejectFn!: (err: any) => void;
    const promise = new Promise<Asset>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const cleanup = () => {
      clearInterval(timer);
      clearInterval(watchdog);
    };

    let activeElapsedMs = 0;
    let lastTickAt = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      if (!this.isPaused) {
        activeElapsedMs += now - lastTickAt;
      }
      lastTickAt = now;
      if (activeElapsedMs >= timeoutMs) {
        cleanup();
        this.pendingAssetResolvers.delete(key);
        rejectFn(new Error(`Timeout ${Math.round(timeoutMs / 1000)}d menunggu aset ${type} dari ekstensi.`));
      }
    }, 2000);

    const watchdog = setInterval(async () => {
      if (!this.pendingAssetResolvers.has(key)) {
        cleanup();
        return;
      }
      if (this.isPaused) {
        this.lastProgressAt = Date.now();
        return;
      }
      const live = await extensionBridge.ping();
      if (extensionBridge.isHardDisconnected() || live.automationEnabled === false) {
        cleanup();
        this.pendingAssetResolvers.delete(key);
        rejectFn(
          new Error(
            live.automationEnabled === false
              ? 'Otomasi di ekstensi dimatikan saat memproses tugas.'
              : 'Koneksi ke ekstensi FAH MotionForge terputus saat memproses tugas.'
          )
        );
        return;
      }
      if (Date.now() - this.lastProgressAt > 180000) {
        cleanup();
        this.pendingAssetResolvers.delete(key);
        rejectFn(
          new Error(
            `Ekstensi tidak mengirim pembaruan progres selama 180 detik (${type === 'audio' ? 'AI Studio' : 'Google Flow'} macet).`
          )
        );
      }
    }, 6000);

    this.pendingAssetResolvers.set(key, {
      promise,
      resolve: (asset: Asset) => {
        cleanup();
        resolveFn(asset);
      },
      reject: (err: any) => {
        cleanup();
        rejectFn(err);
      },
    });

    return promise;
  }

  private async runImageViaExtension(scene: Scene): Promise<Asset> {
    const key = `image-${scene.id}`;
    if (this.pendingAssetResolvers.has(key)) {
      return await this.pendingAssetResolvers.get(key)!.promise;
    }
    const jobId = `img-job-${scene.id}-${Date.now()}`;
    this.updateSceneStatus(scene.id, { imageStatus: 'processing' });
    const resolution = extensionBridge.getStatus().flowResolution || '1K';
    const waitPromise = this.waitForExtensionAsset(scene.id, 'image', 420000);
    await extensionBridge.dispatchImageJob({
      id: jobId,
      sceneId: scene.id,
      sceneOrder: scene.order,
      sceneTitle: scene.title,
      prompt: scene.imagePrompt,
      resolution,
    });
    return await waitPromise;
  }

  private async runAudioViaExtension(
    scene: Scene
  ): Promise<{ asset: Asset; duration: number }> {
    const key = `audio-${scene.id}`;
    let realAsset: Asset;
    if (this.pendingAssetResolvers.has(key)) {
      realAsset = await this.pendingAssetResolvers.get(key)!.promise;
    } else {
      const jobId = `aud-job-${scene.id}-${Date.now()}`;
      this.updateSceneStatus(scene.id, { audioStatus: 'processing' });
      const waitPromise = this.waitForExtensionAsset(scene.id, 'audio', 600000);
      await extensionBridge.dispatchAudioJob({
        id: jobId,
        sceneId: scene.id,
        sceneOrder: scene.order,
        sceneTitle: scene.title,
        narration: scene.narration,
      });
      this.updateSceneStatus(scene.id, { audioStatus: 'downloading' });
      realAsset = await waitPromise;
    }
    const duration = realAsset.duration || scene.targetDuration;
    return { asset: realAsset, duration };
  }

  private updateSceneStatus(sceneId: string, updates: Partial<Scene>) {
    if (!this.project) return;
    this.project = {
      ...this.project,
      scenes: this.project.scenes.map((s) =>
        s.id === sceneId ? { ...s, ...updates } : s
      ),
    };
    this.notify();
  }
}

export const queueEngine = new QueueEngine();
