/**
 * FAH AI Video Studio - Real-Time Two-Way Chrome Extension Bridge v1.4.0
 * Auto-identifies FAH Studio website tab, maintains real-time heartbeat & port relay,
 * tracks tab readiness, step-by-step extension progress, and error signals.
 */

import JSZip from 'jszip';
import { ExtensionStatus } from '../types';
import { folderSyncService } from './folderSyncService';

export interface JobProgressEvent {
  jobType: 'image' | 'audio';
  sceneId: string;
  sceneOrder?: number;
  isBatch?: boolean;
  batchId?: string;
  batchNumber?: number;
  step: number;
  totalSteps: number;
  message: string;
}

export interface JobFailedEvent {
  jobType: 'image' | 'audio';
  sceneId: string;
  sceneOrder?: number;
  isBatch?: boolean;
  batchId?: string;
  batchNumber?: number;
  error?: string;
  message: string;
  quotaExceeded?: boolean;
  detail?: string;
}

export interface QuotaExhaustedEvent {
  source?: string;
  message: string;
  detail?: string;
  timestamp?: number;
}

export class ExtensionBridge {
  private status: ExtensionStatus = {
    installed: false,
    connected: false,
    version: '1.4.0',
    flowReady: false,
    aiStudioReady: false,
    downloadPermission: false,
    automationEnabled: true,
    flowResolution: '1K',
    folders: {
      imageFolder: 'fah-motionforge-v1.4.0/FAH_Studio/gambar',
      audioFolder: 'fah-motionforge-v1.4.0/FAH_Studio/audio',
    },
    lastPing: 0,
  };

  private listeners: Array<(status: ExtensionStatus) => void> = [];
  private jobCallbacks: Map<string, (response: any) => void> = new Map();
  private assetListeners: Array<(payload: any) => void> = [];
  private progressListeners: Array<(ev: JobProgressEvent) => void> = [];
  private failedListeners: Array<(ev: JobFailedEvent) => void> = [];
  private quotaListeners: Array<(ev: QuotaExhaustedEvent) => void> = [];
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private consecutivePingFailures = 0;
  private lastConnectedAt = 0;
  private inFlightPing: Promise<ExtensionStatus> | null = null;
  private queueControlState: 'running' | 'paused' | 'stopped' = 'stopped';

  constructor() {
    this.initMessageListener();
    if (typeof window !== 'undefined') {
      folderSyncService.subscribe(() => {
        this.syncWebsiteFolderPermissions();
      });
    }
  }

  public async syncWebsiteFolderPermissions(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      const flags = await folderSyncService.getWritePermissionFlags();
      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_SET_WEBSITE_FOLDER_SYNC',
          audio: flags.audio,
          image: flags.image,
        },
        '*'
      );
    } catch {}
  }

  private initMessageListener() {
    if (typeof window === 'undefined') return;

    try {
      document.documentElement.setAttribute('data-fah-studio-app', 'true');
    } catch {}

    if (
      typeof document !== 'undefined' &&
      document.documentElement.getAttribute('data-fah-connector-installed') === 'true'
    ) {
      this.status.installed = true;
      const ver = document.documentElement.getAttribute('data-fah-connector-version');
      if (ver) this.status.version = ver;
    }

    window.addEventListener('message', (event) => {
      if (!event.data || !event.data.fahSource) return;

      if (event.data.type === 'FAH_CONNECTOR_READY') {
        this.consecutivePingFailures = 0;
        this.lastConnectedAt = Date.now();
        this.status.installed = true;
        this.status.version = event.data.version || '1.4.0';
        this.notify();
        this.ping();
      }

      if (event.data.type === 'FAH_PING_REPLY') {
        if (Boolean(event.data.connected)) {
          this.applyPingSuccess(event.data);
        } else {
          this.applyPingFailure(Boolean(event.data.installed), Boolean(event.data.transient));
        }
      }

      if (event.data.type === 'FAH_TAB_STATUS') {
        this.consecutivePingFailures = 0;
        this.lastConnectedAt = Date.now();
        this.status.connected = true;
        this.status.lastPing = Date.now();
        if (event.data.flowReady !== undefined) {
          this.status.flowReady = Boolean(event.data.flowReady);
        }
        if (event.data.aiStudioReady !== undefined) {
          this.status.aiStudioReady = Boolean(event.data.aiStudioReady);
        }
        this.notify();
      }

      if (event.data.type === 'FAH_AUTOMATION_SWITCH_CHANGED') {
        this.status.automationEnabled = Boolean(event.data.enabled);
        this.notify();
      }

      if (event.data.type === 'FAH_FLOW_RESOLUTION_CHANGED') {
        this.status.flowResolution = event.data.resolution === '2K' ? '2K' : '1K';
        this.notify();
      }

      if (event.data.type === 'FAH_FOLDERS_UPDATED') {
        if (event.data.folders) {
          this.status.folders = event.data.folders;
          this.notify();
        }
      }

      if (event.data.type === 'FAH_JOB_PROGRESS' && event.data.payload) {
        this.consecutivePingFailures = 0;
        this.lastConnectedAt = Date.now();
        this.status.connected = true;
        this.status.lastPing = Date.now();
        for (const l of this.progressListeners) {
          try {
            l(event.data.payload);
          } catch {}
        }
      }

      if (event.data.type === 'FAH_JOB_FAILED' && event.data.payload) {
        this.consecutivePingFailures = 0;
        this.lastConnectedAt = Date.now();
        for (const l of this.failedListeners) {
          try {
            l(event.data.payload);
          } catch {}
        }
      }

      if (event.data.type === 'FAH_QUOTA_EXHAUSTED') {
        this.consecutivePingFailures = 0;
        this.lastConnectedAt = Date.now();
        const quotaEv: QuotaExhaustedEvent = {
          source: event.data.source || 'aistudio',
          message:
            event.data.message ||
            'Kuota harian gratis Google AI Studio sudah habis. Website berhenti sementara dengan aman.',
          detail: event.data.detail || '',
          timestamp: event.data.timestamp || Date.now(),
        };
        for (const l of this.quotaListeners) {
          try {
            l(quotaEv);
          } catch {}
        }
      }

      if (event.data.type === 'FAH_ASSET_COLLECTED') {
        this.consecutivePingFailures = 0;
        this.lastConnectedAt = Date.now();
        this.status.connected = true;
        this.status.lastPing = Date.now();
        const payload = event.data.payload;
        if (payload) {
          this.handleAssetCollected(payload);
        }
      }

      if (event.data.type === 'FAH_JOB_DISPATCH_REPLY') {
        this.consecutivePingFailures = 0;
        this.lastConnectedAt = Date.now();
        const cb = this.jobCallbacks.get(event.data.jobId);
        if (cb) {
          cb(event.data.response);
          this.jobCallbacks.delete(event.data.jobId);
        }
      }
    });

    // Heartbeat stabil setiap 4 detik (single-flight, tidak tumpang tindih dengan timeout ping)
    this.ping();
    this.heartbeatTimer = setInterval(() => {
      this.ping();
    }, 4000);

    window.addEventListener('focus', () => this.ping());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.ping();
    });
  }

  public onAssetCollected(listener: (payload: any) => void): () => void {
    this.assetListeners.push(listener);
    return () => {
      this.assetListeners = this.assetListeners.filter((l) => l !== listener);
    };
  }

  public onJobProgress(listener: (ev: JobProgressEvent) => void): () => void {
    this.progressListeners.push(listener);
    return () => {
      this.progressListeners = this.progressListeners.filter((l) => l !== listener);
    };
  }

  public onJobFailed(listener: (ev: JobFailedEvent) => void): () => void {
    this.failedListeners.push(listener);
    return () => {
      this.failedListeners = this.failedListeners.filter((l) => l !== listener);
    };
  }

  public onQuotaExhausted(listener: (ev: QuotaExhaustedEvent) => void): () => void {
    this.quotaListeners.push(listener);
    return () => {
      this.quotaListeners = this.quotaListeners.filter((l) => l !== listener);
    };
  }

  private handleAssetCollected(payload: any) {
    for (const listener of this.assetListeners) {
      try {
        listener(payload);
      } catch (err) {
        console.error('Error in onAssetCollected listener:', err);
      }
    }
  }

  public setFolders(imageFolder: string, audioFolder: string, userCustomized = true): void {
    const cleanImg = imageFolder.trim() || 'fah-motionforge-v1.4.0/FAH_Studio/gambar';
    const cleanAud = audioFolder.trim() || 'fah-motionforge-v1.4.0/FAH_Studio/audio';
    this.status.folders = { imageFolder: cleanImg, audioFolder: cleanAud };
    this.notify();

    if (typeof window !== 'undefined') {
      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_SET_FOLDERS',
          imageFolder: cleanImg,
          audioFolder: cleanAud,
          userCustomized: Boolean(userCustomized),
        },
        '*'
      );
    }
  }

  public setFlowResolution(resolution: '1K' | '2K'): void {
    const normalized: '1K' | '2K' = resolution === '2K' ? '2K' : '1K';
    this.status.flowResolution = normalized;
    this.notify();

    if (typeof window !== 'undefined') {
      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_SET_FLOW_RESOLUTION',
          resolution: normalized,
        },
        '*'
      );
    }
  }

  public setAutomationEnabled(enabled: boolean): void {
    this.status.automationEnabled = Boolean(enabled);
    this.notify();

    if (typeof window !== 'undefined') {
      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_SET_AUTOMATION_SWITCH',
          enabled: Boolean(enabled),
        },
        '*'
      );
    }
  }

  public getQueueControlState(): 'running' | 'paused' | 'stopped' {
    return this.queueControlState;
  }

  public setQueueControlState(state: 'running' | 'paused' | 'stopped'): Promise<boolean> {
    const normalized: 'running' | 'paused' | 'stopped' =
      state === 'paused' ? 'paused' : state === 'stopped' ? 'stopped' : 'running';
    this.queueControlState = normalized;

    if (typeof window === 'undefined') {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onReply);
        resolve(false);
      }, 900);

      const onReply = (event: MessageEvent) => {
        if (event.data?.fahSource && event.data?.type === 'FAH_QUEUE_CONTROL_REPLY') {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          window.removeEventListener('message', onReply);
          resolve(Boolean(event.data.success !== false));
        }
      };

      window.addEventListener('message', onReply);
      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_SET_QUEUE_CONTROL',
          state: normalized,
          timestamp: Date.now(),
        },
        '*'
      );
    });
  }

  public subscribe(listener: (status: ExtensionStatus) => void): () => void {
    this.listeners.push(listener);
    listener(this.status);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) {
      listener({ ...this.status });
    }
  }

  public getStatus(): ExtensionStatus {
    return { ...this.status };
  }

  private applyPingSuccess(data: any) {
    this.consecutivePingFailures = 0;
    this.lastConnectedAt = Date.now();
    this.status = {
      installed: data?.installed !== undefined ? Boolean(data.installed) : true,
      connected: true,
      version: data?.version || this.status.version || '1.4.0',
      flowReady: Boolean(data?.flowReady),
      aiStudioReady: Boolean(data?.aiStudioReady),
      downloadPermission:
        data?.downloadPermission !== undefined
          ? Boolean(data.downloadPermission)
          : this.status.downloadPermission,
      automationEnabled:
        data?.automationEnabled !== undefined
          ? Boolean(data.automationEnabled)
          : this.status.automationEnabled,
      flowResolution:
        data?.flowResolution === '2K'
          ? '2K'
          : data?.flowResolution === '1K'
            ? '1K'
            : this.status.flowResolution || '1K',
      folders: data?.folders || this.status.folders || {
        imageFolder: 'fah-motionforge-v1.4.0/FAH_Studio/gambar',
        audioFolder: 'fah-motionforge-v1.4.0/FAH_Studio/audio',
      },
      lastPing: Date.now(),
    };
    this.syncWebsiteFolderPermissions();
    this.notify();
  }

  private applyPingFailure(isInstalledFlag: boolean, isTransient = false) {
    this.consecutivePingFailures += 1;
    this.status.installed = isInstalledFlag || this.status.installed;
    const elapsedSinceOk = this.lastConnectedAt > 0 ? Date.now() - this.lastConnectedAt : Infinity;
    const hardLost =
      !this.status.installed ||
      (this.consecutivePingFailures >= 4 && elapsedSinceOk >= 15000);
    if (hardLost && (!isTransient || this.consecutivePingFailures >= 4)) {
      this.status.connected = false;
    }
    this.notify();
  }

  public isHardDisconnected(): boolean {
    const elapsedSinceOk = this.lastConnectedAt > 0 ? Date.now() - this.lastConnectedAt : Infinity;
    return !this.status.connected && this.consecutivePingFailures >= 4 && elapsedSinceOk >= 15000;
  }

  public resetConnection(): void {
    this.consecutivePingFailures = 0;
    this.lastConnectedAt = 0;
    this.inFlightPing = null;
    this.status = {
      installed: false,
      connected: false,
      version: '1.4.0',
      flowReady: false,
      aiStudioReady: false,
      downloadPermission: false,
      automationEnabled: true,
      flowResolution: '1K',
      folders: {
        imageFolder: 'fah-motionforge-v1.4.0/FAH_Studio/gambar',
        audioFolder: 'fah-motionforge-v1.4.0/FAH_Studio/audio',
      },
      lastPing: 0,
    };
    this.jobCallbacks.clear();
    if (typeof window !== 'undefined') {
      try {
        (window as any).__FAH_CONNECTOR_INSTALLED__ = false;
        window.postMessage(
          {
            fahSource: true,
            type: 'FAH_WEB_RESET_CONNECTION',
          },
          '*'
        );
      } catch {}
    }
    this.notify();
  }

  public ping(): Promise<ExtensionStatus> {
    if (typeof window === 'undefined') {
      return Promise.resolve(this.status);
    }
    if (this.inFlightPing) {
      return this.inFlightPing;
    }

    const p = new Promise<ExtensionStatus>((resolve) => {
      const isInstalled = Boolean(
        (window as any).__FAH_CONNECTOR_INSTALLED__ ||
          document.documentElement.getAttribute('data-fah-connector-installed') === 'true'
      );

      let settled = false;
      const finish = () => {
        if (this.inFlightPing === p) {
          this.inFlightPing = null;
        }
        resolve(this.status);
      };

      const onReply = (event: MessageEvent) => {
        if (event.data?.fahSource && event.data?.type === 'FAH_PING_REPLY') {
          if (Boolean(event.data.connected)) {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            window.removeEventListener('message', onReply);
            this.applyPingSuccess(event.data);
            finish();
            return;
          }

          // Jika balasan berasal dari transien SW wakeup & port sedang menyambung ulang, tunggu sebentar jika ada balasan port
          if (event.data.transient && event.data.portReconnecting) {
            return;
          }

          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          window.removeEventListener('message', onReply);
          this.applyPingFailure(Boolean(event.data.installed) || isInstalled, Boolean(event.data.transient));
          finish();
        }
      };

      // Toleransi 3.2 detik + wajib 4x gagal beruntun & >=15 detik sebelum putus (anti SW sleep flicker)
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onReply);
        this.applyPingFailure(isInstalled, false);
        finish();
      }, 3200);

      window.addEventListener('message', onReply);

      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_PING',
        },
        '*'
      );
    });

    this.inFlightPing = p;
    return p;
  }

  public async dispatchImageJob(job: {
    id: string;
    sceneId: string;
    sceneOrder?: number;
    sceneTitle?: string;
    prompt: string;
    resolution?: '1K' | '2K';
  }): Promise<any> {
    await this.syncWebsiteFolderPermissions();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.jobCallbacks.delete(job.id);
        reject(
          new Error(
            'TIMEOUT: Ekstensi belum merespons tugas gambar ke Google Flow. Periksa koneksi ekstensi di Chrome.'
          )
        );
      }, 30000);

      this.jobCallbacks.set(job.id, (res) => {
        clearTimeout(timeout);
        if (res && res.success) {
          resolve(res);
        } else {
          reject(
            new Error(res?.message || res?.error || 'Gagal mengirim tugas prompt gambar ke Google Flow.')
          );
        }
      });

      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_DISPATCH_JOB',
          jobType: 'image',
          job: {
            ...job,
            resolution: job.resolution || this.status.flowResolution || '1K',
          },
        },
        '*'
      );
    });
  }

  public async dispatchAudioJob(job: {
    id: string;
    sceneId: string;
    sceneOrder?: number;
    sceneTitle?: string;
    narration: string;
    isBatch?: boolean;
    batchId?: string;
    batchNumber?: number;
    sceneIds?: string[];
    sceneOrders?: number[];
  }): Promise<any> {
    await this.syncWebsiteFolderPermissions();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.jobCallbacks.delete(job.id);
        reject(
          new Error(
            'TIMEOUT: Ekstensi belum merespons tugas suara ke Google AI Studio. Periksa koneksi ekstensi di Chrome.'
          )
        );
      }, 30000);

      this.jobCallbacks.set(job.id, (res) => {
        clearTimeout(timeout);
        if (res && res.success) {
          resolve(res);
        } else {
          reject(
            new Error(res?.message || res?.error || 'Gagal mengirim tugas narasi suara ke Google AI Studio.')
          );
        }
      });

      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_DISPATCH_JOB',
          jobType: 'audio',
          job,
        },
        '*'
      );
    });
  }

  public async downloadExtensionZip(): Promise<void> {
    const zip = new JSZip();

    const textFiles = [
      'manifest.json',
      'background.js',
      'bridge.js',
      'content_flow.js',
      'content_aistudio.js',
      'popup.html',
      'popup.js',
      'sidepanel.html',
      'sidepanel.js',
      'FAH_Studio/audio/ATURAN_FOLDER_AUDIO.txt',
      'FAH_Studio/gambar/ATURAN_FOLDER_GAMBAR.txt',
    ];

    const binaryFiles = [
      'icons/icon16.png',
      'icons/icon48.png',
      'icons/icon128.png',
    ];

    for (const file of textFiles) {
      try {
        const resp = await fetch(`/extension/${file}`);
        if (resp.ok) {
          const content = await resp.text();
          zip.file(file, content);
        }
      } catch (e) {
        console.warn(`Gagal memuat /extension/${file} untuk zip:`, e);
      }
    }

    for (const file of binaryFiles) {
      try {
        const resp = await fetch(`/extension/${file}`);
        if (resp.ok) {
          const buffer = await resp.arrayBuffer();
          zip.file(file, buffer);
        }
      } catch (e) {
        console.warn(`Gagal memuat ikon biner /extension/${file} untuk zip:`, e);
      }
    }

    const readme = `# PANDUAN EKSTENSI FAH MOTIONFORGE v1.4.0 — STEALTH SIDE PANEL & SINKRONISASI KETAT 3 ARAH

Ekstensi FAH MotionForge menghubungkan Website FAH MotionForge secara real-time dengan Google AI Studio TTS (WAV) dan Google Flow (1K/2K), dilengkapi Chrome Native Side Panel (zero modifikasi DOM pada halaman Google) serta folder kerja terstruktur di dalam paket ekstensi:
- FAH_Studio/audio/  -> khusus berkas .wav (RIFF/WAVE)
- FAH_Studio/gambar/ -> khusus berkas gambar (.png / .jpg / .webp)

## CARA PASANG & SINKRONISASI:
1. Ekstrak seluruh isi file ZIP ini ke satu folder (mis. Downloads/fah-motionforge-v1.4.0). Di dalamnya sudah tersedia folder FAH_Studio/audio dan FAH_Studio/gambar.
2. Buka chrome://extensions di Google Chrome -> aktifkan Developer mode -> klik Load unpacked -> pilih folder hasil ekstrak.
3. Tanpa perlu membuat folder baru, hasil unduhan otomatis masuk ke folder FAH_Studio di dalam paket ekstensi yang diekstrak (termasuk nama folder otomatis seperti fah-motionforge-v1.4.0 (2)). Anda juga bisa klik "Hubungkan Folder FAH_Studio" di Website atau di Side Panel Chrome agar langsung tersinkron dua arah.
4. Buka Google AI Studio TTS & Google Flow, buka Side Panel ekstensi jika perlu memantau log, lalu klik "Mulai Antrean". Bila kuota harian gratis AI Studio habis, antrean berhenti otomatis dengan aman tanpa error.
`;
    zip.file('PETUNJUK_PEMASANGAN.txt', readme);

    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fah-motionforge-v1.4.0.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}

export const extensionBridge = new ExtensionBridge();
