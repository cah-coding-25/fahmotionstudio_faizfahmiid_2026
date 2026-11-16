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
  step: number;
  totalSteps: number;
  message: string;
}

export interface JobFailedEvent {
  jobType: 'image' | 'audio';
  sceneId: string;
  sceneOrder?: number;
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
        this.status.installed = true;
        this.status.version = event.data.version || '1.4.0';
        this.notify();
        this.ping();
      }

      if (event.data.type === 'FAH_PING_REPLY') {
        const {
          installed,
          connected,
          version,
          flowReady,
          aiStudioReady,
          downloadPermission,
          folders,
          automationEnabled,
          flowResolution,
        } = event.data;
        if (connected) {
          this.consecutivePingFailures = 0;
        }
        this.status = {
          installed: Boolean(installed),
          connected: Boolean(connected),
          version: version || '1.4.0',
          flowReady: Boolean(flowReady),
          aiStudioReady: Boolean(aiStudioReady),
          downloadPermission: Boolean(downloadPermission),
          automationEnabled: automationEnabled !== undefined ? Boolean(automationEnabled) : true,
          flowResolution: flowResolution === '2K' ? '2K' : '1K',
          folders: folders || this.status.folders || {
            imageFolder: 'fah-motionforge-v1.4.0/FAH_Studio/gambar',
            audioFolder: 'fah-motionforge-v1.4.0/FAH_Studio/audio',
          },
          lastPing: Date.now(),
        };
        this.syncWebsiteFolderPermissions();
        this.notify();
      }

      if (event.data.type === 'FAH_TAB_STATUS') {
        this.consecutivePingFailures = 0;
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
        for (const l of this.failedListeners) {
          try {
            l(event.data.payload);
          } catch {}
        }
      }

      if (event.data.type === 'FAH_QUOTA_EXHAUSTED') {
        this.consecutivePingFailures = 0;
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
        this.status.connected = true;
        this.status.lastPing = Date.now();
        const payload = event.data.payload;
        if (payload) {
          this.handleAssetCollected(payload);
        }
      }

      if (event.data.type === 'FAH_JOB_DISPATCH_REPLY') {
        const cb = this.jobCallbacks.get(event.data.jobId);
        if (cb) {
          cb(event.data.response);
          this.jobCallbacks.delete(event.data.jobId);
        }
      }
    });

    // Heartbeat real-time setiap 2.5 detik + saat tab difokuskan kembali
    this.ping();
    this.heartbeatTimer = setInterval(() => {
      this.ping();
    }, 2500);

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

  public isHardDisconnected(): boolean {
    return !this.status.connected && this.consecutivePingFailures >= 3;
  }

  public resetConnection(): void {
    this.consecutivePingFailures = 0;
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
    return new Promise((resolve) => {
      if (typeof window === 'undefined') {
        resolve(this.status);
        return;
      }

      const isInstalled = Boolean(
        (window as any).__FAH_CONNECTOR_INSTALLED__ ||
          document.documentElement.getAttribute('data-fah-connector-installed') === 'true'
      );

      let settled = false;

      const onReply = (event: MessageEvent) => {
        if (event.data?.fahSource && event.data?.type === 'FAH_PING_REPLY') {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          window.removeEventListener('message', onReply);
          const isOk = Boolean(event.data.connected);
          if (isOk) {
            this.consecutivePingFailures = 0;
            this.status.connected = true;
            this.status.lastPing = Date.now();
          } else {
            this.consecutivePingFailures += 1;
            if (this.consecutivePingFailures >= 3) {
              this.status.connected = false;
            }
          }
          this.status.installed = true;
          this.status.version = event.data.version || this.status.version;
          this.status.flowReady = Boolean(event.data.flowReady);
          this.status.aiStudioReady = Boolean(event.data.aiStudioReady);
          if (event.data.folders) this.status.folders = event.data.folders;
          if (event.data.flowResolution) {
            this.status.flowResolution = event.data.flowResolution === '2K' ? '2K' : '1K';
          }
          if (event.data.automationEnabled !== undefined) {
            this.status.automationEnabled = Boolean(event.data.automationEnabled);
          }
          this.notify();
          resolve(this.status);
        }
      };

      // Toleransi 3.8 detik & butuh 3x gagal beruntun sebelum menyatakan putus (anti throttling tab Chrome)
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onReply);
        this.status.installed = isInstalled;
        this.consecutivePingFailures += 1;
        if (!isInstalled || this.consecutivePingFailures >= 3) {
          this.status.connected = false;
        }
        this.notify();
        resolve(this.status);
      }, 3800);

      window.addEventListener('message', onReply);

      window.postMessage(
        {
          fahSource: true,
          type: 'FAH_WEB_PING',
        },
        '*'
      );
    });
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
