/**
 * FAH AI Video Studio - Layanan Sinkronisasi Ketat 3 Arah:
 * Folder Lokal (audio/*.wav & gambar/*.png) <-> Ekstensi <-> Penyimpanan Website (IndexedDB)
 *
 * Aturan Ketat:
 * 1. Folder Audio: Hanya menerima berkas audio asli (.wav RIFF/WAVE atau audio/* tervalidasi magic byte & berdurasi > 0.1d).
 *    Menolak keras .htm, .html, .crdownload, .tmp, atau file gambar.
 * 2. Folder Gambar: Hanya menerima berkas gambar asli (.png, .jpg, .jpeg, .webp) berdimensi valid.
 *    Menolak keras .htm, .wav, .crdownload, atau file korup.
 * 3. Setiap berkas valid yang masuk ke folder langsung terbaca, divalidasi, diunggah ke IndexedDB website,
 *    dan memicu antrean berikutnya (unlimited).
 */

import { SyncEngine } from './syncEngine';

export interface FolderSyncStatus {
  supported: boolean;
  watching: boolean;
  audioFolderName: string | null;
  imageFolderName: string | null;
  syncedAudioCount: number;
  syncedImageCount: number;
  rejectedCount: number;
  lastEvent: string | null;
}

export interface FolderAssetEvent {
  type: 'audio' | 'image';
  filename: string;
  dataUrl: string;
  blob: Blob;
  mimeType: string;
  fileSize: number;
  duration?: number;
  sceneOrder?: number;
  folderPath: string;
}

const DB_NAME = 'fah_web_folder_handles';
const STORE_NAME = 'handles';
const AUDIO_KEY = 'fah_web_audio_dir';
const IMAGE_KEY = 'fah_web_image_dir';

class FolderSyncService {
  private audioDirHandle: FileSystemDirectoryHandle | null = null;
  private imageDirHandle: FileSystemDirectoryHandle | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isScanning = false;

  private seenSignatures: Set<string> = new Set();
  private statusListeners: Array<(status: FolderSyncStatus) => void> = [];
  private assetListeners: Array<(ev: FolderAssetEvent) => void> = [];

  private status: FolderSyncStatus = {
    supported: typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function',
    watching: false,
    audioFolderName: null,
    imageFolderName: null,
    syncedAudioCount: 0,
    syncedImageCount: 0,
    rejectedCount: 0,
    lastEvent: null,
  };

  constructor() {
    this.restoreSavedHandles();
  }

  private openHandleDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async saveHandle(key: string, handle: FileSystemDirectoryHandle | null): Promise<void> {
    try {
      const db = await this.openHandleDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (handle) store.put(handle, key);
      else store.delete(key);
    } catch {}
  }

  private async loadHandle(key: string): Promise<FileSystemDirectoryHandle | null> {
    try {
      const db = await this.openHandleDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  private async restoreSavedHandles() {
    if (typeof window === 'undefined') return;
    const [aud, img] = await Promise.all([this.loadHandle(AUDIO_KEY), this.loadHandle(IMAGE_KEY)]);
    if (aud) {
      this.audioDirHandle = aud;
      this.status.audioFolderName = aud.name;
    }
    if (img) {
      this.imageDirHandle = img;
      this.status.imageFolderName = img.name;
    }
    if (aud || img) {
      this.startWatching();
    }
    this.notifyStatus();
  }

  public getStatus(): FolderSyncStatus {
    return { ...this.status };
  }

  public subscribe(listener: (status: FolderSyncStatus) => void): () => void {
    this.statusListeners.push(listener);
    listener(this.getStatus());
    return () => {
      this.statusListeners = this.statusListeners.filter((l) => l !== listener);
    };
  }

  public onFolderAsset(listener: (ev: FolderAssetEvent) => void): () => void {
    this.assetListeners.push(listener);
    return () => {
      this.assetListeners = this.assetListeners.filter((l) => l !== listener);
    };
  }

  private notifyStatus() {
    const snap = this.getStatus();
    for (const l of this.statusListeners) {
      try {
        l(snap);
      } catch {}
    }
  }

  private async ensurePermission(handle: FileSystemDirectoryHandle, mode: 'read' | 'readwrite'): Promise<boolean> {
    try {
      const q = await (handle as any).queryPermission({ mode });
      if (q === 'granted') return true;
      const req = await (handle as any).requestPermission({ mode });
      return req === 'granted';
    } catch {
      return false;
    }
  }

  public async getWritePermissionFlags(): Promise<{ audio: boolean; image: boolean }> {
    const check = async (h: FileSystemDirectoryHandle | null) => {
      if (!h) return false;
      try {
        return (await (h as any).queryPermission({ mode: 'readwrite' })) === 'granted';
      } catch {
        return false;
      }
    };
    const [audio, image] = await Promise.all([check(this.audioDirHandle), check(this.imageDirHandle)]);
    return { audio, image };
  }

  private async getExistingSubdir(
    parent: FileSystemDirectoryHandle,
    name: string
  ): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await parent.getDirectoryHandle(name, { create: false });
    } catch {
      return null;
    }
  }

  private notifyExtensionFolderPaths(audioFolder?: string | null, imageFolder?: string | null) {
    if (typeof window === 'undefined') return;
    try {
      const payload: Record<string, any> = {
        fahSource: true,
        type: 'FAH_WEB_SET_FOLDERS',
        userCustomized: true,
      };
      if (audioFolder) payload.audioFolder = audioFolder;
      if (imageFolder) payload.imageFolder = imageFolder;
      if (audioFolder || imageFolder) {
        window.postMessage(payload, '*');
      }
    } catch {}
  }

  /**
   * Pilih folder ekstensi (mis. fah-connector-v1.4.0) atau folder FAH_Studio di dalamnya ->
   * hubungkan langsung ke subfolder FAH_Studio/audio & FAH_Studio/gambar tanpa membuat folder baru di luar ekstensi.
   */
  public async linkParentWorkspaceFolder(): Promise<{ ok: boolean; message: string }> {
    if (!this.status.supported) {
      return { ok: false, message: 'Browser tidak mendukung File System Access API (gunakan Chrome/Edge desktop).' };
    }
    try {
      const rootDir: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
        id: 'fah_studio_root',
        mode: 'readwrite',
      });
      const granted = await this.ensurePermission(rootDir, 'readwrite');
      if (!granted) {
        return { ok: false, message: 'Izin baca/tulis folder ditolak.' };
      }

      const rootLower = rootDir.name.toLowerCase();
      if (rootLower === 'audio') {
        this.audioDirHandle = rootDir;
        this.status.audioFolderName = rootDir.name;
        await this.saveHandle(AUDIO_KEY, rootDir);
      } else if (rootLower === 'gambar' || rootLower === 'images') {
        this.imageDirHandle = rootDir;
        this.status.imageFolderName = rootDir.name;
        await this.saveHandle(IMAGE_KEY, rootDir);
      } else {
        const innerStudio = await this.getExistingSubdir(rootDir, 'FAH_Studio');
        let workspaceDir: FileSystemDirectoryHandle | null = null;
        let displayPrefix = rootDir.name;

        if (innerStudio) {
          workspaceDir = innerStudio;
          displayPrefix = `${rootDir.name}/FAH_Studio`;
        } else if (rootLower === 'fah_studio') {
          workspaceDir = rootDir;
          displayPrefix = rootDir.name;
        } else {
          const existingAudio = await this.getExistingSubdir(rootDir, 'audio');
          const existingImage = await this.getExistingSubdir(rootDir, 'gambar');
          if (existingAudio && existingImage) {
            workspaceDir = rootDir;
            displayPrefix = rootDir.name;
          }
        }

        if (!workspaceDir) {
          return {
            ok: false,
            message:
              'Folder FAH_Studio tidak ditemukan di folder ini. Pilih folder hasil ekstrak ekstensi (fah-motionforge-v1.4.0) atau folder FAH_Studio di dalamnya agar tidak membuat folder baru.',
          };
        }

        const audioSub =
          (await this.getExistingSubdir(workspaceDir, 'audio')) ||
          (await workspaceDir.getDirectoryHandle('audio', { create: true }));
        const imageSub =
          (await this.getExistingSubdir(workspaceDir, 'gambar')) ||
          (await workspaceDir.getDirectoryHandle('gambar', { create: true }));

        this.audioDirHandle = audioSub;
        this.imageDirHandle = imageSub;
        this.status.audioFolderName = `${displayPrefix}/audio`;
        this.status.imageFolderName = `${displayPrefix}/gambar`;
        await this.saveHandle(AUDIO_KEY, audioSub);
        await this.saveHandle(IMAGE_KEY, imageSub);
        if (displayPrefix.includes('/FAH_Studio')) {
          this.notifyExtensionFolderPaths(this.status.audioFolderName, this.status.imageFolderName);
        }
      }

      this.status.lastEvent = `Folder tersinkron: ${this.status.audioFolderName || '-'} & ${this.status.imageFolderName || '-'}`;
      this.startWatching();
      await this.scanNow();
      this.notifyStatus();
      return { ok: true, message: this.status.lastEvent };
    } catch (err: any) {
      if (err?.name === 'AbortError') return { ok: false, message: 'Pemilihan folder dibatalkan.' };
      return { ok: false, message: err?.message || 'Gagal membuka folder lokal.' };
    }
  }

  public async linkAudioFolder(): Promise<{ ok: boolean; message: string }> {
    if (!this.status.supported) {
      return { ok: false, message: 'Browser tidak mendukung File System Access API.' };
    }
    try {
      const dir: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
        id: 'fah_web_audio',
        mode: 'readwrite',
      });
      const granted = await this.ensurePermission(dir, 'readwrite');
      if (!granted) return { ok: false, message: 'Izin folder audio ditolak.' };

      let targetDir = dir;
      let displayName = dir.name;
      const innerStudio = await this.getExistingSubdir(dir, 'FAH_Studio');
      if (innerStudio) {
        targetDir =
          (await this.getExistingSubdir(innerStudio, 'audio')) ||
          (await innerStudio.getDirectoryHandle('audio', { create: true }));
        displayName = `${dir.name}/FAH_Studio/audio`;
        this.notifyExtensionFolderPaths(displayName, undefined);
      } else if (dir.name.toLowerCase() === 'fah_studio') {
        targetDir =
          (await this.getExistingSubdir(dir, 'audio')) ||
          (await dir.getDirectoryHandle('audio', { create: true }));
        displayName = 'FAH_Studio/audio';
      }

      this.audioDirHandle = targetDir;
      this.status.audioFolderName = displayName;
      await this.saveHandle(AUDIO_KEY, targetDir);
      this.status.lastEvent = `Folder Audio (.wav) terhubung: ${displayName}`;
      this.startWatching();
      await this.scanNow();
      this.notifyStatus();
      return { ok: true, message: this.status.lastEvent };
    } catch (err: any) {
      if (err?.name === 'AbortError') return { ok: false, message: 'Pemilihan folder audio dibatalkan.' };
      return { ok: false, message: err?.message || 'Gagal memilih folder audio.' };
    }
  }

  public async linkImageFolder(): Promise<{ ok: boolean; message: string }> {
    if (!this.status.supported) {
      return { ok: false, message: 'Browser tidak mendukung File System Access API.' };
    }
    try {
      const dir: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
        id: 'fah_web_image',
        mode: 'readwrite',
      });
      const granted = await this.ensurePermission(dir, 'readwrite');
      if (!granted) return { ok: false, message: 'Izin folder gambar ditolak.' };

      let targetDir = dir;
      let displayName = dir.name;
      const innerStudio = await this.getExistingSubdir(dir, 'FAH_Studio');
      if (innerStudio) {
        targetDir =
          (await this.getExistingSubdir(innerStudio, 'gambar')) ||
          (await innerStudio.getDirectoryHandle('gambar', { create: true }));
        displayName = `${dir.name}/FAH_Studio/gambar`;
        this.notifyExtensionFolderPaths(undefined, displayName);
      } else if (dir.name.toLowerCase() === 'fah_studio') {
        targetDir =
          (await this.getExistingSubdir(dir, 'gambar')) ||
          (await dir.getDirectoryHandle('gambar', { create: true }));
        displayName = 'FAH_Studio/gambar';
      }

      this.imageDirHandle = targetDir;
      this.status.imageFolderName = displayName;
      await this.saveHandle(IMAGE_KEY, targetDir);
      this.status.lastEvent = `Folder Gambar terhubung: ${displayName}`;
      this.startWatching();
      await this.scanNow();
      this.notifyStatus();
      return { ok: true, message: this.status.lastEvent };
    } catch (err: any) {
      if (err?.name === 'AbortError') return { ok: false, message: 'Pemilihan folder gambar dibatalkan.' };
      return { ok: false, message: err?.message || 'Gagal memilih folder gambar.' };
    }
  }

  public async unlinkFolders(): Promise<void> {
    this.stopWatching();
    this.audioDirHandle = null;
    this.imageDirHandle = null;
    this.status.audioFolderName = null;
    this.status.imageFolderName = null;
    this.status.lastEvent = 'Koneksi folder lokal diputus.';
    await Promise.all([this.saveHandle(AUDIO_KEY, null), this.saveHandle(IMAGE_KEY, null)]);
    this.notifyStatus();
  }

  public startWatching() {
    if (this.pollTimer) return;
    if (!this.audioDirHandle && !this.imageDirHandle) return;
    this.status.watching = true;
    this.notifyStatus();
    this.pollTimer = setInterval(() => {
      this.scanNow();
    }, 1600);
  }

  public stopWatching() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.status.watching = false;
    this.notifyStatus();
  }

  private parseSceneOrderFromFilename(name: string): number | undefined {
    const m = name.match(/(?:scene|adegan)[_\-\s]*(\d+)/i);
    if (m && m[1]) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > 0) return n;
    }
    return undefined;
  }

  private blobToDataUrl(blob: Blob, overrideMime?: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const targetBlob =
        overrideMime && (!blob.type || blob.type === 'application/octet-stream')
          ? new Blob([blob], { type: overrideMime })
          : blob;
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(targetBlob);
    });
  }

  private async verifyAudioFileStrict(file: File): Promise<{ valid: boolean; mime: string; duration?: number }> {
    const lower = file.name.toLowerCase();
    if (
      lower.endsWith('.htm') ||
      lower.endsWith('.html') ||
      lower.endsWith('.crdownload') ||
      lower.endsWith('.tmp') ||
      lower.endsWith('.txt') ||
      file.size < 512
    ) {
      return { valid: false, mime: '' };
    }
    if (
      !lower.endsWith('.wav') &&
      !lower.endsWith('.mp3') &&
      !lower.endsWith('.ogg') &&
      !lower.endsWith('.flac')
    ) {
      return { valid: false, mime: '' };
    }

    try {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      if (head.length < 12) return { valid: false, mime: '' };

      let mime = '';
      // RIFF....WAVE
      if (
        head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
        head[8] === 0x57 && head[9] === 0x41 && head[10] === 0x56 && head[11] === 0x45
      ) {
        mime = 'audio/wav';
      } else if (
        (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) ||
        (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)
      ) {
        mime = 'audio/mpeg';
      } else if (head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53) {
        mime = 'audio/ogg';
      } else if (head[0] === 0x66 && head[1] === 0x4c && head[2] === 0x61 && head[3] === 0x43) {
        mime = 'audio/flac';
      }

      if (!mime) return { valid: false, mime: '' };

      const duration = await SyncEngine.measureAudioDuration(file);
      if (!duration || duration <= 0.1) {
        return { valid: false, mime: '' };
      }
      return { valid: true, mime, duration };
    } catch {
      return { valid: false, mime: '' };
    }
  }

  private async verifyImageFileStrict(file: File): Promise<{ valid: boolean; mime: string }> {
    const lower = file.name.toLowerCase();
    if (
      lower.endsWith('.htm') ||
      lower.endsWith('.html') ||
      lower.endsWith('.crdownload') ||
      lower.endsWith('.tmp') ||
      lower.endsWith('.txt') ||
      file.size < 256
    ) {
      return { valid: false, mime: '' };
    }
    if (
      !lower.endsWith('.png') &&
      !lower.endsWith('.jpg') &&
      !lower.endsWith('.jpeg') &&
      !lower.endsWith('.webp')
    ) {
      return { valid: false, mime: '' };
    }

    try {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      let mime = '';
      if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
        mime = 'image/png';
      } else if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
        mime = 'image/jpeg';
      } else if (
        head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
        head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
      ) {
        mime = 'image/webp';
      }

      if (!mime) return { valid: false, mime: '' };

      // Verifikasi bisa didekode sebagai gambar asli
      const url = URL.createObjectURL(file);
      const okDims = await new Promise<boolean>((resolve) => {
        const img = new Image();
        const t = setTimeout(() => resolve(false), 3000);
        img.onload = () => {
          clearTimeout(t);
          resolve(img.naturalWidth > 0 && img.naturalHeight > 0);
        };
        img.onerror = () => {
          clearTimeout(t);
          resolve(false);
        };
        img.src = url;
      });
      URL.revokeObjectURL(url);
      return okDims ? { valid: true, mime } : { valid: false, mime: '' };
    } catch {
      return { valid: false, mime: '' };
    }
  }

  public async scanNow(): Promise<void> {
    if (this.isScanning) return;
    if (!this.audioDirHandle && !this.imageDirHandle) return;
    this.isScanning = true;

    try {
      if (this.audioDirHandle) {
        const q = await (this.audioDirHandle as any).queryPermission({ mode: 'read' });
        if (q === 'granted') {
          for await (const entry of (this.audioDirHandle as any).values()) {
            if (entry.kind !== 'file') continue;
            const file: File = await entry.getFile();
            const sig = `audio:${file.name}:${file.size}:${file.lastModified}`;
            if (this.seenSignatures.has(sig)) continue;
            this.seenSignatures.add(sig);

            // Abaikan file instruksi teks resmi
            if (file.name.toLowerCase() === 'aturan_folder_audio.txt' || file.name === '.gitkeep') {
              continue;
            }

            const check = await this.verifyAudioFileStrict(file);
            if (!check.valid) {
              this.status.rejectedCount += 1;
              this.status.lastEvent = `Ditolak aturan audio: ${file.name} (bukan WAV/audio valid)`;
              this.notifyStatus();
              continue;
            }

            const dataUrl = await this.blobToDataUrl(file, check.mime);
            const ev: FolderAssetEvent = {
              type: 'audio',
              filename: file.name,
              dataUrl,
              blob: file,
              mimeType: check.mime,
              fileSize: file.size,
              duration: check.duration,
              sceneOrder: this.parseSceneOrderFromFilename(file.name),
              folderPath: `${this.status.audioFolderName || 'audio'}/${file.name}`,
            };

            this.status.syncedAudioCount += 1;
            this.status.lastEvent = `Audio WAV terbaca dari folder: ${file.name} (${check.duration}d)`;
            this.notifyStatus();
            this.emitAsset(ev);
          }
        }
      }

      if (this.imageDirHandle) {
        const q = await (this.imageDirHandle as any).queryPermission({ mode: 'read' });
        if (q === 'granted') {
          for await (const entry of (this.imageDirHandle as any).values()) {
            if (entry.kind !== 'file') continue;
            const file: File = await entry.getFile();
            const sig = `image:${file.name}:${file.size}:${file.lastModified}`;
            if (this.seenSignatures.has(sig)) continue;
            this.seenSignatures.add(sig);

            if (file.name.toLowerCase() === 'aturan_folder_gambar.txt' || file.name === '.gitkeep') {
              continue;
            }

            const check = await this.verifyImageFileStrict(file);
            if (!check.valid) {
              this.status.rejectedCount += 1;
              this.status.lastEvent = `Ditolak aturan gambar: ${file.name} (bukan gambar valid)`;
              this.notifyStatus();
              continue;
            }

            const dataUrl = await this.blobToDataUrl(file, check.mime);
            const ev: FolderAssetEvent = {
              type: 'image',
              filename: file.name,
              dataUrl,
              blob: file,
              mimeType: check.mime,
              fileSize: file.size,
              sceneOrder: this.parseSceneOrderFromFilename(file.name),
              folderPath: `${this.status.imageFolderName || 'gambar'}/${file.name}`,
            };

            this.status.syncedImageCount += 1;
            this.status.lastEvent = `Gambar terbaca dari folder: ${file.name}`;
            this.notifyStatus();
            this.emitAsset(ev);
          }
        }
      }
    } catch (err) {
      console.warn('Error scanning linked folders:', err);
    } finally {
      this.isScanning = false;
    }
  }

  private emitAsset(ev: FolderAssetEvent) {
    for (const l of this.assetListeners) {
      try {
        l(ev);
      } catch (e) {
        console.error('Error in folder asset listener:', e);
      }
    }
  }

  /**
   * Salin aset tervalidasi dari Ekstensi ke folder lokal Website bila folder terhubung,
   * agar Website Storage <-> Folder Lokal <-> Ekstensi selalu konsisten.
   */
  public async mirrorAssetToLinkedFolder(
    type: 'audio' | 'image',
    filename: string,
    blobOrDataUrl: Blob | string
  ): Promise<boolean> {
    const dir = type === 'audio' ? this.audioDirHandle : this.imageDirHandle;
    if (!dir) return false;

    try {
      const granted = await this.ensurePermission(dir, 'readwrite');
      if (!granted) return false;

      let blob: Blob;
      if (typeof blobOrDataUrl === 'string') {
        const res = await fetch(blobOrDataUrl);
        blob = await res.blob();
      } else {
        blob = blobOrDataUrl;
      }

      // Cek apakah berkas dengan nama dan ukuran identik sudah ada
      try {
        const existingHandle = await dir.getFileHandle(filename, { create: false });
        const existingFile = await existingHandle.getFile();
        if (Math.abs(existingFile.size - blob.size) < 64) {
          this.seenSignatures.add(
            `${type}:${existingFile.name}:${existingFile.size}:${existingFile.lastModified}`
          );
          return true;
        }
      } catch {}

      const fileHandle = await dir.getFileHandle(filename, { create: true });
      const writable = await (fileHandle as any).createWritable();
      await writable.write(blob);
      await writable.close();

      const writtenFile = await fileHandle.getFile();
      this.seenSignatures.add(
        `${type}:${writtenFile.name}:${writtenFile.size}:${writtenFile.lastModified}`
      );
      this.status.lastEvent = `Tersinkron ke folder lokal: ${filename}`;
      this.notifyStatus();
      return true;
    } catch {
      return false;
    }
  }
}

export const folderSyncService = new FolderSyncService();
