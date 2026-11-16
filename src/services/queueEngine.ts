/**
 * FAH AI Video Studio - Strict Real-Time Unlimited Queue & Audio-First Sync Engine
 * Enforces mandatory live two-way communication with FAH Connector extension:
 * 1. Audio AI Studio wajib masuk dan terukur dulu -> lalu Gambar Google Flow diproses & menyesuaikan durasi.
 * 2. Menolak keras aset kosong / palsu (dataUrl kosong atau ukuran 0 byte).
 * 3. Ketika Audio & Gambar suatu adegan sudah tersedia di website -> otomatis memicu adegan berikutnya
 *    secara berkelanjutan tanpa batas (unlimited: ratusan / ribuan adegan) hingga adegan terakhir tuntas.
 * 4. Jika ekstensi benar-benar putus (3x gagal ping) atau sakelar otomasi dimatikan -> antrean berhenti jujur.
 */

import { Project, Scene, Asset } from '../types';
import { storage } from './storage';
import { extensionBridge } from './extensionBridge';
import { SyncEngine } from './syncEngine';
import { folderSyncService, FolderAssetEvent } from './folderSyncService';
import { detectProjectAspectRatio, measureImageDimensions } from './aspectRatioDetector';

export interface QueueProgressState {
  totalScenes: number;
  completedScenes: number;
  pendingScenes: number;
  activeImageJobs: number;
  activeAudioJobs: number;
  failedJobs: number;
  isPaused: boolean;
  isRunning: boolean;
  autoChainEnabled: boolean;
  lastError?: string | null;
  quotaPausedNotice?: string | null;
  sessionLimitEnabled: boolean;
  scenesPerSession: number;
  sessionProcessedCount: number;
  sessionReachedLimit: boolean;
}

const AUTO_RECOVER_KEY = 'fah_queue_autorecover';
const AUTO_CHAIN_KEY = 'fah_queue_auto_chain';

export class QueueEngine {
  private project: Project | null = null;
  private isRunning: boolean = false;
  private isPaused: boolean = false;
  private userStoppedManually: boolean = false;
  private autoChainEnabled: boolean = true;
  private lastError: string | null = null;
  private quotaPausedNotice: string | null = null;
  private lastProgressAt: number = 0;
  private sessionProcessedCount: number = 0;
  private sessionReachedLimit: boolean = false;

  private onUpdateCallback?: (project: Project, progress: QueueProgressState) => void;
  private logListeners: Array<(logs: string[]) => void> = [];
  private logs: string[] = [];
  private autoContinueTimer: ReturnType<typeof setTimeout> | null = null;

  private pendingAssetResolvers: Map<
    string,
    { resolve: (asset: Asset) => void; reject: (err: any) => void; promise: Promise<Asset> }
  > = new Map();

  private bufferedImageAssets: Map<string, Asset> = new Map();

  constructor() {
    try {
      const savedAutoChain = localStorage.getItem(AUTO_CHAIN_KEY);
      if (savedAutoChain === 'false') {
        this.autoChainEnabled = false;
      }
    } catch {}

    this.addLog(
      'Siap menjalankan antrean unlimited (Audio AI Studio WAV masuk dulu → Gambar Flow menyesuaikan → otomatis lanjut sampai adegan terakhir).'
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
        this.addLog(`[Adegan #${ev.sceneOrder || 1} · ${ev.step}/${ev.totalSteps}] ${ev.message}`);
      }
    });

    // Tangkap sinyal kuota harian gratis Google AI Studio habis -> jeda aman tanpa error
    extensionBridge.onQuotaExhausted((ev) => {
      this.handleQuotaExhaustedPause(ev?.message, ev?.detail);
    });

    // Tangkap error real-time langsung dari tab Google AI Studio / Google Flow
    extensionBridge.onJobFailed((ev) => {
      if (!ev?.sceneId || !ev?.jobType) return;
      if (ev.error === 'AI_STUDIO_QUOTA_EXCEEDED' || ev.quotaExceeded) {
        this.handleQuotaExhaustedPause(ev.message, ev.detail);
        return;
      }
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

  private getNextIncompleteScene(preferredSceneId?: string): Scene | undefined {
    if (!this.project) return undefined;
    const sorted = [...this.project.scenes].sort((a, b) => a.order - b.order);
    if (preferredSceneId) {
      const preferred = sorted.find(
        (s) =>
          s.id === preferredSceneId &&
          !s.isLocked &&
          (s.imageStatus !== 'complete' || s.audioStatus !== 'complete')
      );
      if (preferred) return preferred;
    }
    return sorted.find(
      (s) => !s.isLocked && (s.imageStatus !== 'complete' || s.audioStatus !== 'complete')
    );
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

  /**
   * Menangani berkas WAV atau Gambar yang terbaca langsung dari folder lokal terhubung.
   * Mematuhi aturan ketat: audio hanya untuk folder audio, gambar hanya untuk folder gambar.
   */
  private async handleFolderAssetDetected(ev: FolderAssetEvent) {
    if (!this.project) return;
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

    // 3. Jika belum ada, cocokkan adegan berikutnya yang membutuhkan tipe aset ini
    if (!targetScene) {
      if (ev.type === 'audio') {
        targetScene = sortedScenes.find((s) => s.audioStatus !== 'complete');
      } else {
        targetScene =
          sortedScenes.find((s) => s.audioStatus === 'complete' && s.imageStatus !== 'complete') ||
          sortedScenes.find((s) => s.imageStatus !== 'complete');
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
      'Kuota harian gratis Google AI Studio sudah habis. Antrean website berhenti sementara secara aman tanpa error.';

    const alreadyPausedSameNotice = Boolean(this.quotaPausedNotice) && this.isPaused && !this.isRunning;

    this.quotaPausedNotice = notice;
    this.lastError = null;
    this.isRunning = false;
    this.isPaused = true;
    this.userStoppedManually = true;
    this.setAutoRecoverFlag(false);

    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }

    const pauseErr: any = new Error(notice);
    pauseErr.code = 'AI_STUDIO_QUOTA_EXCEEDED';

    this.pendingAssetResolvers.forEach((p) => {
      try {
        p.reject(pauseErr);
      } catch {}
    });
    this.pendingAssetResolvers.clear();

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
      this.addLog(`BERHENTI SEMENTARA (KUOTA HABIS): ${notice}${detailSuffix}`);
    }
    this.notify();
  }

  private abortAllPendingJobs(reason: string) {
    this.lastError = reason;
    this.isRunning = false;
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    this.pendingAssetResolvers.forEach((p) => {
      try {
        p.reject(new Error(reason));
      } catch {}
    });
    this.pendingAssetResolvers.clear();
    this.addLog(`DIHENTIKAN: ${reason}`);
    this.notify();
  }

  private async handleCollectedAssetFromExtension(payload: any) {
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

      // Aset masuk di luar antrean aktif (misalnya dari folder lokal atau trigger manual) ->
      // tetap patuhi aturan audio masuk dulu lalu gambar, dan picu adegan berikutnya jika lengkap!
      if (payload.type === 'audio') {
        const duration = asset.duration || scene.targetDuration;
        this.updateSceneStatus(scene.id, {
          audioAssetId: asset.id,
          audioStatus: 'complete',
          actualAudioDuration: duration,
          syncStatus: 'waiting',
        });

        const bufferedImage = this.bufferedImageAssets.get(scene.id);
        if (bufferedImage) {
          this.bufferedImageAssets.delete(scene.id);
          this.updateSceneStatus(scene.id, {
            imageAssetId: bufferedImage.id,
            imageStatus: 'complete',
            syncStatus: 'in_sync',
          });
          this.project = SyncEngine.synchronizeProject(this.project);
        } else if (scene.imageStatus === 'complete') {
          this.updateSceneStatus(scene.id, { syncStatus: 'in_sync' });
          this.project = SyncEngine.synchronizeProject(this.project);
        }

        await storage.saveProject(this.project);
        this.notify();

        const updatedAfterAudio = this.project.scenes.find((s) => s.id === scene.id);
        if (
          updatedAfterAudio &&
          updatedAfterAudio.audioStatus === 'complete' &&
          updatedAfterAudio.imageStatus === 'complete'
        ) {
          this.scheduleAutoContinueIfNeeded(updatedAfterAudio.order);
        } else if (
          updatedAfterAudio &&
          updatedAfterAudio.audioStatus === 'complete' &&
          updatedAfterAudio.imageStatus !== 'complete' &&
          !this.isRunning &&
          this.autoChainEnabled &&
          !this.userStoppedManually
        ) {
          // Audio masuk terlebih dahulu -> langsung picu pembuatan gambar Flow untuk adegan ini lalu lanjut terus!
          this.scheduleAutoContinueIfNeeded(
            undefined,
            `Audio WAV Adegan #${updatedAfterAudio.order} masuk -> memicu Gambar Google Flow & antrean lanjut...`
          );
        }
      } else if (payload.type === 'image') {
        const latestScene = this.project.scenes.find((s) => s.id === payload.sceneId);
        if (latestScene && latestScene.audioStatus === 'complete') {
          this.updateSceneStatus(scene.id, {
            imageAssetId: asset.id,
            imageStatus: 'complete',
            syncStatus: 'in_sync',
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
          this.scheduleAutoContinueIfNeeded(latestScene.order);
        } else {
          this.bufferedImageAssets.set(scene.id, asset);
          this.updateSceneStatus(scene.id, {
            imageStatus: 'validating',
          });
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

    if (!this.project) {
      return {
        totalScenes: 0,
        completedScenes: 0,
        pendingScenes: 0,
        activeImageJobs: 0,
        activeAudioJobs: 0,
        failedJobs: 0,
        isPaused: this.isPaused,
        isRunning: this.isRunning,
        autoChainEnabled: this.autoChainEnabled,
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
      if (sc.imageStatus === 'failed' || sc.audioStatus === 'failed') failed++;
    }

    return {
      totalScenes: total,
      completedScenes: completed,
      pendingScenes: pending,
      activeImageJobs: activeImages,
      activeAudioJobs: activeAudio,
      failedJobs: failed,
      isPaused: this.isPaused,
      isRunning: this.isRunning,
      autoChainEnabled: this.autoChainEnabled,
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
   * Jalankan antrean berurutan DINAMIS (unlimited: ratusan / ribuan adegan):
   * Terus mengambil adegan berikutnya yang belum lengkap sampai SELURUH adegan selesai (0 tersisa).
   */
  public async startQueue(preferredSceneId?: string): Promise<{ started: boolean; error?: string }> {
    if (!this.project || this.isRunning) {
      return { started: false };
    }

    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }

    this.lastError = null;
    this.quotaPausedNotice = null;
    this.userStoppedManually = false;
    this.sessionProcessedCount = 0;
    this.sessionReachedLimit = false;

    const check = await this.verifyRealExtensionConnection();
    if (!check.ok) {
      this.lastError = check.error || 'Ekstensi tidak terhubung.';
      this.notify();
      return { started: false, error: this.lastError };
    }

    const firstCandidate = this.getNextIncompleteScene(preferredSceneId);
    if (!firstCandidate) {
      this.setAutoRecoverFlag(false);
      this.addLog('Seluruh adegan sudah selesai & tersinkron. Tidak ada antrean tersisa.');
      this.notify();
      return { started: true };
    }

    this.isRunning = true;
    this.isPaused = false;
    this.lastProgressAt = Date.now();
    this.setAutoRecoverFlag(true);

    const initialPending = this.project.scenes.filter(
      (s) => !s.isLocked && (s.imageStatus !== 'complete' || s.audioStatus !== 'complete')
    ).length;
    const startSessionCfg = this.getSessionConfig();
    this.addLog(
      startSessionCfg.enabled
        ? `Memulai sesi antrean (maks ${startSessionCfg.limit} adegan/sesi · ${initialPending} adegan belum selesai)...`
        : `Memulai mesin antrean UNLIMITED (${initialPending} adegan tersisa — memproses semua tanpa batas)...`
    );
    this.notify();

    let nextPreferredId = preferredSceneId;
    let processedCount = 0;

    while (this.isRunning && !this.isPaused && this.project) {
      const scene = this.getNextIncompleteScene(nextPreferredId);
      nextPreferredId = undefined;

      if (!scene) {
        // Semua adegan telah selesai 100%!
        this.setAutoRecoverFlag(false);
        this.addLog(
          `SELESAI PENUH: Seluruh ${this.project.scenes.length} adegan sudah terisi Audio WAV & Gambar Flow tersinkron.`
        );
        break;
      }

      this.addLog(`Memproses Adegan #${scene.order}: ${scene.title}...`);

      let ok = await this.processSceneInternal(scene.id);
      if (this.quotaPausedNotice || this.isPaused) {
        this.addLog(`Antrean dijeda sementara pada Adegan #${scene.order} karena kuota AI Studio habis.`);
        break;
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
          if (this.isRunning && !this.isPaused && !this.quotaPausedNotice) {
            ok = await this.processSceneInternal(scene.id);
          }
        }
      }

      if (!ok) {
        if (this.quotaPausedNotice || this.isPaused) {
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
      if (this.isPaused || !this.isRunning) break;

      // Sinkronkan folder lokal FAH_Studio jika terhubung
      folderSyncService.scanNow().catch(() => {});

      const upcoming = this.getNextIncompleteScene();
      if (!upcoming) {
        this.setAutoRecoverFlag(false);
        this.addLog(
          `SELESAI PENUH (${processedCount} adegan diproses sesi ini): Seluruh antrean telah tuntas!`
        );
        break;
      }

      const activeSessionCfg = this.getSessionConfig();
      if (activeSessionCfg.enabled && processedCount >= activeSessionCfg.limit) {
        this.sessionReachedLimit = true;
        this.setAutoRecoverFlag(false);
        this.addLog(
          `BATAS SESI TERCAPAI (${processedCount}/${activeSessionCfg.limit} adegan diproses). Masih ada adegan tersisa — klik "Lanjutkan Sesi Berikutnya" atau matikan batas di Pengaturan untuk mode Unlimited.`
        );
        break;
      }

      this.addLog(
        `Adegan #${scene.order} tuntas (Audio + Gambar tersinkron). Melanjutkan ke Adegan #${upcoming.order}...`
      );
      // Jeda singkat agar tab Google AI Studio & Google Flow stabil untuk ratusan/ribuan adegan
      await new Promise((r) => setTimeout(r, 900));
    }

    this.isRunning = false;
    this.notify();
    return { started: true };
  }

  public pauseQueue() {
    this.isPaused = true;
    this.userStoppedManually = true;
    this.sessionReachedLimit = false;
    this.setAutoRecoverFlag(false);
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    this.addLog('Antrean dijeda oleh pengguna.');
    this.notify();
  }

  public resumeQueue() {
    this.isPaused = false;
    this.quotaPausedNotice = null;
    this.userStoppedManually = false;
    this.sessionReachedLimit = false;
    this.startQueue();
  }

  public stopQueue() {
    this.isRunning = false;
    this.isPaused = false;
    this.quotaPausedNotice = null;
    this.userStoppedManually = true;
    this.sessionReachedLimit = false;
    this.setAutoRecoverFlag(false);
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    this.pendingAssetResolvers.forEach((p) => {
      try {
        p.reject(new Error('Antrean dihentikan oleh pengguna.'));
      } catch {}
    });
    this.pendingAssetResolvers.clear();
    this.addLog('Antrean dihentikan oleh pengguna.');
    this.notify();
  }

  public stopAndClear() {
    this.isRunning = false;
    this.isPaused = false;
    this.quotaPausedNotice = null;
    this.userStoppedManually = true;
    this.sessionProcessedCount = 0;
    this.sessionReachedLimit = false;
    this.lastError = null;
    this.setAutoRecoverFlag(false);
    if (this.autoContinueTimer) {
      clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    this.pendingAssetResolvers.forEach((p) => {
      try {
        p.reject(new Error('Antrean dihentikan dan dibersihkan.'));
      } catch {}
    });
    this.pendingAssetResolvers.clear();
    this.bufferedImageAssets.clear();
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
   * Dipanggil tombol "Jalankan" pada baris adegan:
   * Jika Auto-Lanjut aktif -> otomatis memproses adegan ini LALU terus lanjut ke semua adegan berikutnya sampai tuntas!
   */
  public async processSceneParallel(sceneId: string): Promise<boolean> {
    if (!this.project) return false;

    if (this.autoChainEnabled && !this.isRunning) {
      const target = this.project.scenes.find((s) => s.id === sceneId);
      if (target && (target.audioStatus !== 'complete' || target.imageStatus !== 'complete')) {
        const res = await this.startQueue(sceneId);
        return Boolean(res.started);
      }
      // Jika adegan target sudah lengkap dan ada adegan lain yang belum selesai -> lanjut ke antrean berikutnya
      const next = this.getNextIncompleteScene();
      if (next) {
        const res = await this.startQueue(next.id);
        return Boolean(res.started);
      }
    }

    const ok = await this.processSceneInternal(sceneId);
    if (ok && this.autoChainEnabled && !this.isRunning && !this.userStoppedManually) {
      this.scheduleAutoContinueIfNeeded(
        this.project.scenes.find((s) => s.id === sceneId)?.order
      );
    }
    return ok;
  }

  /**
   * Memproses 1 adegan secara KETAT BERURUTAN:
   * 1. Audio AI Studio wajib selesai, tersimpan WAV asli, dan terukur durasinya terlebih dahulu.
   * 2. Jika audio gagal -> langsung berhenti (jangan jalankan Google Flow).
   * 3. Hanya setelah audio masuk -> Google Flow membuat gambar, mengunduh 1K/2K, & menyesuaikan durasi.
   */
  private async processSceneInternal(sceneId: string): Promise<boolean> {
    if (!this.project) return false;

    const scene = this.project.scenes.find((s) => s.id === sceneId);
    if (!scene) return false;

    const check = await this.verifyRealExtensionConnection();
    if (!check.ok) {
      this.lastError = check.error || 'Ekstensi tidak terhubung.';
      this.updateSceneStatus(sceneId, {
        audioStatus: scene.audioStatus === 'complete' ? 'complete' : 'failed',
        imageStatus: scene.imageStatus === 'complete' ? 'complete' : 'failed',
      });
      await storage.saveProject(this.project);
      this.notify();
      return false;
    }

    this.lastError = null;

    // 1. WAJIB PROSES & MASUKKAN AUDIO TERLEBIH DAHULU
    if (scene.audioStatus !== 'complete') {
      this.updateSceneStatus(sceneId, {
        audioStatus: 'processing',
        syncStatus: 'waiting',
      });
      try {
        const audioRes = await this.runAudioViaExtension(scene);
        await storage.saveAsset(audioRes.asset);
        this.updateSceneStatus(sceneId, {
          audioStatus: 'complete',
          audioAssetId: audioRes.asset.id,
          actualAudioDuration: audioRes.duration,
          syncStatus: 'waiting',
        });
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

    // 2. BARU PROSES GAMBAR GOOGLE FLOW & SESUAIKAN DURASI KE AUDIO
    let latestImageDims: { width: number; height: number } | null = null;
    const updatedScene = this.project.scenes.find((s) => s.id === sceneId);
    if (updatedScene && updatedScene.imageStatus !== 'complete') {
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

    // 3. SINKRONISASI FINAL & DETEKSI RASIO GAMBAR OTOMATIS
    const latestScene = this.project.scenes.find((s) => s.id === sceneId);
    if (
      latestScene &&
      latestScene.audioStatus === 'complete' &&
      latestScene.imageStatus === 'complete'
    ) {
      this.updateSceneStatus(sceneId, { syncStatus: 'in_sync' });
      const allProjectAssets = await storage.getAssetsByProjectId(this.project.id);
      const detectedRatio = detectProjectAspectRatio(this.project, allProjectAssets, latestImageDims);
      this.project = SyncEngine.synchronizeProject({
        ...this.project,
        aspectRatio: detectedRatio,
      });
      await storage.saveProject(this.project);
      this.notify();
      return true;
    }

    await storage.saveProject(this.project);
    this.notify();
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
      clearTimeout(timer);
      clearInterval(watchdog);
    };

    const timer = setTimeout(() => {
      cleanup();
      this.pendingAssetResolvers.delete(key);
      rejectFn(new Error(`Timeout ${Math.round(timeoutMs / 1000)}d menunggu aset ${type} dari ekstensi.`));
    }, timeoutMs);

    const watchdog = setInterval(async () => {
      if (!this.pendingAssetResolvers.has(key)) {
        cleanup();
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
    this.updateSceneStatus(scene.id, { imageStatus: 'downloading' });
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
