/**
 * FAH AI Video Studio - Layanan Penyimpanan Persisten IndexedDB
 * Menyimpan seluruh proyek, adegan, dan aset media biner (gambar, audio, video).
 */

import { Project, Asset, GenerationJob, Scene, TimelineTrack } from '../types';

const DB_NAME = 'fah_ai_video_studio_db';
const DB_VERSION = 1;

class StorageService {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private async getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;

          if (!db.objectStoreNames.contains('projects')) {
            db.createObjectStore('projects', { keyPath: 'id' });
          }

          if (!db.objectStoreNames.contains('assets')) {
            const assetStore = db.createObjectStore('assets', { keyPath: 'id' });
            assetStore.createIndex('projectId', 'projectId', { unique: false });
            assetStore.createIndex('sceneId', 'sceneId', { unique: false });
          }

          if (!db.objectStoreNames.contains('jobs')) {
            const jobStore = db.createObjectStore('jobs', { keyPath: 'id' });
            jobStore.createIndex('projectId', 'projectId', { unique: false });
          }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return this.dbPromise;
  }

  // --- PROYEK ---

  async getAllProjects(): Promise<Project[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readonly');
      const store = tx.objectStore('projects');
      const request = store.getAll();
      request.onsuccess = () => {
        const list = (request.result || []) as Project[];
        resolve(list.map((p) => normalizeProjectTracks(p)));
      };
      request.onerror = () => reject(request.error);
    });
  }

  async getProject(id: string): Promise<Project | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readonly');
      const store = tx.objectStore('projects');
      const request = store.get(id);
      request.onsuccess = () => {
        const res = (request.result as Project) || null;
        resolve(res ? normalizeProjectTracks(res) : null);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async saveProject(project: Project): Promise<void> {
    const db = await this.getDB();
    project.updatedAt = new Date().toISOString();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const request = store.put(project);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async deleteProject(id: string): Promise<void> {
    const db = await this.getDB();
    await this.deleteAssetsByProjectId(id);
    return new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // --- ASET MEDIA (Gambar, Audio, Video Blobs) ---

  async saveAsset(asset: Asset): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('assets', 'readwrite');
      const store = tx.objectStore('assets');
      const request = store.put(asset);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async getAsset(id: string): Promise<Asset | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('assets', 'readonly');
      const store = tx.objectStore('assets');
      const request = store.get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async getAssetsByProjectId(projectId: string): Promise<Asset[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('assets', 'readonly');
      const store = tx.objectStore('assets');
      const index = store.index('projectId');
      const request = index.getAll(projectId);
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async deleteAsset(id: string): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('assets', 'readwrite');
      const store = tx.objectStore('assets');
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async deleteAssetsByProjectId(projectId: string): Promise<void> {
    const assets = await this.getAssetsByProjectId(projectId);
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('assets', 'readwrite');
      const store = tx.objectStore('assets');
      for (const asset of assets) {
        store.delete(asset.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- ANTREAN TUGAS GENERASI ---

  async saveJob(job: GenerationJob): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite');
      const store = tx.objectStore('jobs');
      const request = store.put(job);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async getJobsByProjectId(projectId: string): Promise<GenerationJob[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('jobs', 'readonly');
      const store = tx.objectStore('jobs');
      const index = store.index('projectId');
      const request = index.getAll(projectId);
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  // --- BERSIHKAN / RESET DATABASE TOTAL ---

  async clearAllData(): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['projects', 'assets', 'jobs'], 'readwrite');
      tx.objectStore('projects').clear();
      tx.objectStore('assets').clear();
      tx.objectStore('jobs').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- CADANGKAN & PULIHKAN DATA (EKSPOR & IMPOR JSON) ---

  private blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(reader.error || new Error('Gagal membaca blob aset'));
      reader.readAsDataURL(blob);
    });
  }

  private async serializeAssetForJson(asset: Asset): Promise<Omit<Asset, 'blob'>> {
    let dataUrl = asset.dataUrl || '';
    if (!dataUrl && asset.blob instanceof Blob) {
      try {
        dataUrl = await this.blobToDataUrl(asset.blob);
      } catch {
        dataUrl = '';
      }
    }
    const { blob: _omitBlob, ...rest } = asset;
    return {
      ...rest,
      dataUrl: dataUrl || undefined,
    };
  }

  private sanitizeImportedAsset(rawAsset: any, fallbackProjectId?: string): Asset | null {
    if (!rawAsset || !rawAsset.id || !rawAsset.type) return null;
    const { blob: maybeBlob, ...rest } = rawAsset;
    const validBlob = typeof Blob !== 'undefined' && maybeBlob instanceof Blob ? maybeBlob : undefined;
    return {
      ...rest,
      projectId: rest.projectId || fallbackProjectId || '',
      validationStatus: rest.validationStatus || 'valid',
      ...(validBlob ? { blob: validBlob } : {}),
    } as Asset;
  }

  async exportProjectJSON(projectId: string): Promise<string> {
    const project = await this.getProject(projectId);
    if (!project) throw new Error('Proyek tidak ditemukan untuk diekspor');
    const rawAssets = await this.getAssetsByProjectId(projectId);
    const serializedAssets = await Promise.all(rawAssets.map((a) => this.serializeAssetForJson(a)));
    const payload = {
      app: 'FAH MOTIONFORGE',
      version: '2.0',
      exportedAt: new Date().toISOString(),
      type: 'FAH_PROJECT_BACKUP',
      project,
      assets: serializedAssets,
    };
    return JSON.stringify(payload, null, 2);
  }

  async importProjectJSON(jsonContent: string): Promise<Project> {
    const data = JSON.parse(jsonContent);

    // Mendukung berkas FAH_FULL_BACKUP (multi proyek) maupun FAH_PROJECT_BACKUP (1 proyek)
    if (Array.isArray(data?.projects) && data.projects.length > 0) {
      let firstNormalized: Project | null = null;
      const allAssets = Array.isArray(data.assets) ? data.assets : [];

      for (const rawProj of data.projects) {
        if (!rawProj?.id || !rawProj?.title || !Array.isArray(rawProj?.scenes)) continue;
        const normalizedProj = normalizeProjectTracks({
          ...rawProj,
          scenes: [...rawProj.scenes]
            .sort((a: Scene, b: Scene) => (a.order || 0) - (b.order || 0))
            .map((s: Scene, idx: number) => ({ ...s, order: idx + 1, projectId: rawProj.id })),
        });
        await this.saveProject(normalizedProj);
        if (!firstNormalized) firstNormalized = normalizedProj;
      }

      for (const rawAsset of allAssets) {
        const cleanAsset = this.sanitizeImportedAsset(rawAsset, firstNormalized?.id);
        if (cleanAsset && cleanAsset.projectId) {
          await this.saveAsset(cleanAsset);
        }
      }

      if (!firstNormalized) {
        throw new Error('Tidak ada proyek valid yang ditemukan di berkas cadangan');
      }
      return firstNormalized;
    }

    const rawProject: Project = data.project || data;
    if (!rawProject.id || !rawProject.title || !Array.isArray(rawProject.scenes)) {
      throw new Error('Format berkas cadangan proyek tidak valid');
    }

    const normalizedProject = normalizeProjectTracks({
      ...rawProject,
      scenes: [...rawProject.scenes]
        .sort((a, b) => (a.order || 0) - (b.order || 0))
        .map((s, idx) => ({ ...s, order: idx + 1, projectId: rawProject.id })),
    });

    await this.saveProject(normalizedProject);

    if (Array.isArray(data.assets)) {
      for (const rawAsset of data.assets) {
        const cleanAsset = this.sanitizeImportedAsset(rawAsset, normalizedProject.id);
        if (cleanAsset) {
          await this.saveAsset(cleanAsset);
        }
      }
    }
    return normalizedProject;
  }

  async exportAllDataJSON(): Promise<string> {
    const projects = await this.getAllProjects();
    const assetLists = await Promise.all(projects.map((p) => this.getAssetsByProjectId(p.id)));
    const flatAssets = assetLists.flat();
    const serializedAssets = await Promise.all(flatAssets.map((a) => this.serializeAssetForJson(a)));
    const payload = {
      app: 'FAH MOTIONFORGE',
      version: '2.0',
      exportedAt: new Date().toISOString(),
      type: 'FAH_FULL_BACKUP',
      projects,
      assets: serializedAssets,
    };
    return JSON.stringify(payload, null, 2);
  }

  async importAllDataJSON(jsonContent: string): Promise<number> {
    const data = JSON.parse(jsonContent);
    const projects: Project[] = data.projects || (data.project ? [data.project] : []);
    if (!Array.isArray(projects) || projects.length === 0) {
      throw new Error('Tidak ada data proyek yang valid dalam berkas cadangan');
    }
    let importedCount = 0;
    for (const proj of projects) {
      if (!proj?.id || !Array.isArray(proj?.scenes)) continue;
      const normalizedProj = normalizeProjectTracks({
        ...proj,
        scenes: [...proj.scenes]
          .sort((a, b) => (a.order || 0) - (b.order || 0))
          .map((s, idx) => ({ ...s, order: idx + 1, projectId: proj.id })),
      });
      await this.saveProject(normalizedProj);
      importedCount++;
    }
    if (Array.isArray(data.assets)) {
      for (const rawAsset of data.assets) {
        const cleanAsset = this.sanitizeImportedAsset(rawAsset);
        if (cleanAsset && cleanAsset.projectId) {
          await this.saveAsset(cleanAsset);
        }
      }
    }
    return importedCount;
  }
}

export const storage = new StorageService();

/**
 * Membuat track timeline bawaan
 */
export function createDefaultTimelineTracks(): TimelineTrack[] {
  return [
    { id: 'v1', name: 'Visual Utama', label: 'V1', type: 'video', muted: false, volume: 1.0, clips: [] },
    { id: 'a1', name: 'Narasi Suara (TTS)', label: 'A1', type: 'narration', muted: false, volume: 1.0, clips: [] },
    { id: 'a2', name: 'Musik Latar (BGM)', label: 'A2', type: 'music', muted: false, volume: 0.25, clips: [] },
    { id: 'a3', name: 'Efek & Audio (SFX)', label: 'A3', type: 'sfx', muted: false, volume: 0.85, clips: [] },
    { id: 't1', name: 'Subtitle Teks', label: 'T1', type: 'subtitles', muted: false, volume: 1.0, clips: [] },
  ];
}

export function normalizeProjectTracks(project: Project): Project {
  if (!project) return project;
  const rawProd = project.productionSettings;
  const normalizedProd = {
    sessionLimitEnabled: Boolean(rawProd?.sessionLimitEnabled),
    scenesPerSession: Math.max(1, Math.floor(Number(rawProd?.scenesPerSession) || 10)),
  };
  const needsProdPatch =
    !rawProd ||
    rawProd.sessionLimitEnabled !== normalizedProd.sessionLimitEnabled ||
    rawProd.scenesPerSession !== normalizedProd.scenesPerSession;

  if (!project?.timeline?.tracks) {
    return needsProdPatch ? { ...project, productionSettings: normalizedProd } : project;
  }

  const filtered = project.timeline.tracks.filter((t) => t.id !== 'v2' && t.type !== 'overlay');
  const hasA3 = filtered.some((t) => t.id === 'a3' || t.type === 'sfx');
  if (hasA3 && filtered.length === project.timeline.tracks.length) {
    return needsProdPatch ? { ...project, productionSettings: normalizedProd } : project;
  }

  let nextTracks = filtered;
  if (!hasA3) {
    const a3Default: TimelineTrack = {
      id: 'a3',
      name: 'Efek & Audio (SFX)',
      label: 'A3',
      type: 'sfx',
      muted: false,
      volume: 0.85,
      clips: [],
    };
    const t1Idx = nextTracks.findIndex((t) => t.id === 't1' || t.type === 'subtitles');
    if (t1Idx >= 0) {
      nextTracks = [...nextTracks.slice(0, t1Idx), a3Default, ...nextTracks.slice(t1Idx)];
    } else {
      nextTracks = [...nextTracks, a3Default];
    }
  }
  return {
    ...project,
    productionSettings: normalizedProd,
    timeline: {
      ...project.timeline,
      tracks: nextTracks,
    },
  };
}

/**
 * Membuat proyek awal dengan naskah dan adegan berbahasa Indonesia lengkap
 */
export function createInitialProject(title = 'Masa Depan Kecerdasan Buatan: Era Baru AI Multimodal'): Project {
  const projectId = 'proj-' + Math.random().toString(36).substring(2, 9);
  
  const initialManuscript = `# Masa Depan Kecerdasan Buatan: Era Baru AI Multimodal

### Pengantar
Di era revolusi komputasi modern, peradaban manusia berada di ambang transformasi terbesar sepanjang sejarah. Apa yang bermula dari gerbang logika silikon sederhana kini telah berevolusi menjadi jaringan saraf tiruan cerdas yang mampu belajar, bernalar, dan memahami dunia.

### Fajar Jaringan Sinapsis Digital
Di dalam pusat data berkecepatan tinggi, triliunan parameter bekerja selaras bagaikan rasi bintang matematika. Informasi bukan lagi sekadar disimpan atau dicari, melainkan dipahami, disintesis, dan dirumuskan ulang dalam ruang berdimensi tinggi secara instan.

### Penyatuan Persepsi Visual dan Suara
Kini penglihatan komputer dan pemahaman suara menyatu tanpa sekat. Melalui kecerdasan multimodal, sistem buatan mampu menangkap ekspresi, nada akustik, serta keindahan visual layaknya persepsi manusia yang mendalam.

### Kolaborasi Tanpa Batas
Masa depan bukanlah persaingan antara manusia dan mesin, melainkan simbiosis harmonis. Kreator, arsitek, dan ilmuwan kini bermitra dengan kecerdasan generatif untuk membuka fajar keemasan kreativitas tanpa batas.`;

  const scenes: Scene[] = [
    {
      id: 'sc-101',
      projectId,
      order: 1,
      title: 'Fajar Silikon Digital',
      imagePrompt: 'Establishing wide shot sinematik fotorealistik cluster superkomputer kuantum berpendar cahaya ungu indigo, kabel serat optik berpendar, kabut volumetrik, resolusi 8k, pencahayaan dramatis lensa 35mm.',
      narration: 'Di era revolusi komputasi modern, peradaban manusia berada di ambang transformasi terbesar. Logika silikon kini bertransformasi menjadi kesadaran digital.',
      targetDuration: 8.0,
      actualAudioDuration: 7.8,
      imageStatus: 'complete',
      audioStatus: 'complete',
      syncStatus: 'in_sync',
      transition: 'crossfade',
      transitionDuration: 0.6,
      motion: 'ken-burns-in',
      isLocked: false,
      syncMetadata: {
        audioStart: 0,
        audioEnd: 7.8,
        imageDisplayDuration: 8.4,
        introDelay: 0.2,
        holdEnding: 0.4,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'sc-102',
      projectId,
      order: 2,
      title: 'Rasi Bintang Sinapsis',
      imagePrompt: 'Perspektif makro dari jalur saraf digital bercahaya, sinapsis kristal memancarkan gelombang energi biru toska dan keemasan, geometri fraktal matematis, kedalaman bidang sinematik fokus tajam.',
      narration: 'Di dalam pusat data berkecepatan tinggi, triliunan parameter berdenyut harmonis bagaikan rasi bintang. Logika berkembang menjadi intuisi.',
      targetDuration: 8.5,
      actualAudioDuration: 8.2,
      imageStatus: 'complete',
      audioStatus: 'complete',
      syncStatus: 'in_sync',
      transition: 'zoom-in',
      transitionDuration: 0.6,
      motion: 'pan-left',
      isLocked: false,
      syncMetadata: {
        audioStart: 8.4,
        audioEnd: 16.6,
        imageDisplayDuration: 8.8,
        introDelay: 0.2,
        holdEnding: 0.4,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'sc-103',
      projectId,
      order: 3,
      title: 'Penyatuan Visual dan Suara',
      imagePrompt: 'Visualisasi artistik penggabungan sensor optik kamera dan iris mata manusia, spektrum audio holografik bercampur berkas cahaya, antarmuka masa depan di studio kaca gelap, nuansa neon cyan dan ungu.',
      narration: 'Penglihatan dan suara kini menyatu. Melalui kecerdasan multimodal, mesin belajar memahami dunia dengan kepekaan alami layaknya manusia.',
      targetDuration: 7.5,
      actualAudioDuration: 7.2,
      imageStatus: 'complete',
      audioStatus: 'complete',
      syncStatus: 'in_sync',
      transition: 'crossfade',
      transitionDuration: 0.5,
      motion: 'ken-burns-out',
      isLocked: false,
      syncMetadata: {
        audioStart: 17.2,
        audioEnd: 24.4,
        imageDisplayDuration: 7.7,
        introDelay: 0.2,
        holdEnding: 0.3,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'sc-104',
      projectId,
      order: 4,
      title: 'Simbiosis Masa Depan',
      imagePrompt: 'Kreator manusia dan wujud AI luminescent berdiri berdampingan menatap cakrawala kota metropolitan futuristik saat fajar, sinar matahari keemasan berpadu langit aurora ungu, inspiratif sinematik fotorealistik.',
      narration: 'Masa depan bukanlah persaingan, melainkan kolaborasi harmonis. Bersama kecerdasan buatan, kita melangkah ke era baru kreasi tanpa batas.',
      targetDuration: 8.0,
      actualAudioDuration: 7.9,
      imageStatus: 'complete',
      audioStatus: 'complete',
      syncStatus: 'in_sync',
      transition: 'fade',
      transitionDuration: 0.7,
      motion: 'ken-burns-in',
      isLocked: false,
      syncMetadata: {
        audioStart: 24.9,
        audioEnd: 32.8,
        imageDisplayDuration: 8.6,
        introDelay: 0.2,
        holdEnding: 0.5,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  const wordCount = initialManuscript.trim().split(/\s+/).length;

  return {
    id: projectId,
    title,
    description: 'Sekuens video dokumenter eksplorasi kecerdasan buatan multimodal generasi masa depan.',
    aspectRatio: '16:9',
    resolution: '1080p',
    fps: 30,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    manuscript: {
      documentTitle: title,
      content: initialManuscript,
      sections: [
        { id: 'sec-1', title: 'Pengantar', type: 'intro', content: 'Di era revolusi komputasi modern, peradaban manusia berada di ambang transformasi terbesar sepanjang sejarah.', order: 1 },
        { id: 'sec-2', title: 'Fajar Sinapsis', type: 'main', content: 'Di dalam pusat data berkecepatan tinggi, triliunan parameter bekerja selaras bagaikan rasi bintang matematika.', order: 2 },
        { id: 'sec-3', title: 'Penyatuan Persepsi', type: 'argument', content: 'Kini penglihatan komputer dan pemahaman suara menyatu tanpa sekat melalui kecerdasan multimodal.', order: 3 },
        { id: 'sec-4', title: 'Simbiosis Kreatif', type: 'conclusion', content: 'Masa depan bukanlah persaingan antara manusia dan mesin, melainkan simbiosis harmonis menuju kreasi tanpa batas.', order: 4 },
      ],
      wordCount,
      characterCount: initialManuscript.length,
      estimatedDurationSeconds: Math.ceil((wordCount / 140) * 60),
      lastSavedAt: new Date().toISOString(),
      history: [
        {
          id: 'hist-1',
          timestamp: new Date().toISOString(),
          title: 'Draf Awal Naskah',
          content: initialManuscript,
          wordCount,
        }
      ],
    },
    scenes,
    timeline: {
      tracks: createDefaultTimelineTracks(),
      playhead: 0,
      zoom: 1.0,
      snapToGrid: true,
    },
    subtitles: {
      settings: {
        enabled: true,
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 28,
        color: '#FFFFFF',
        outlineColor: '#000000',
        outlineWidth: 3,
        bgColor: '#000000',
        bgOpacity: 0.65,
        position: 'bottom',
        animation: 'fade',
      },
      cues: [
        { id: 'cue-1', sceneId: 'sc-101', startTime: 0.2, endTime: 7.8, text: 'Di era revolusi komputasi modern, peradaban manusia berada di ambang transformasi terbesar.' },
        { id: 'cue-2', sceneId: 'sc-102', startTime: 8.6, endTime: 16.6, text: 'Di dalam pusat data berkecepatan tinggi, triliunan parameter berdenyut harmonis.' },
        { id: 'cue-3', sceneId: 'sc-103', startTime: 17.4, endTime: 24.4, text: 'Penglihatan dan suara kini menyatu melalui kecerdasan multimodal alami.' },
        { id: 'cue-4', sceneId: 'sc-104', startTime: 25.1, endTime: 32.8, text: 'Masa depan adalah kolaborasi harmonis menuju era baru kreasi tanpa batas.' },
      ],
    },
    bgMusic: {
      title: 'Cakrawala Sinematik (Ambient Synth)',
      volume: 0.2,
      ducking: 0.35,
      fadeIn: 1.5,
      fadeOut: 2.0,
      loop: true,
    },
    productionSettings: {
      sessionLimitEnabled: false,
      scenesPerSession: 10,
      audioStrategy: 'batch-whisper',
      queueTargetMode: 'both',
      batchNarrationFormat: 'paragraph',
      whisperModel: 'Xenova/whisper-base',
      whisperLanguage: 'id',
    },
    exportSettings: {
      format: 'mp4',
      codec: 'h264',
      audioCodec: 'aac',
      resolution: '1080p',
      fps: 30,
      bitrateMbps: 8,
      burnSubtitles: true,
      includeMusic: true,
    },
  };
}

/**
 * Membuat proyek baru yang bersih 100% tanpa adegan pra-isi, siap untuk produksi baru
 */
export function createCleanEmptyProject(title = 'Proyek Video Baru'): Project {
  const projectId = 'proj-' + Math.random().toString(36).substring(2, 9);
  return {
    id: projectId,
    title,
    description: '',
    aspectRatio: '16:9',
    resolution: '1080p',
    fps: 30,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    manuscript: {
      documentTitle: title,
      content: '',
      sections: [],
      wordCount: 0,
      characterCount: 0,
      estimatedDurationSeconds: 0,
      lastSavedAt: new Date().toISOString(),
      history: [],
    },
    scenes: [],
    timeline: {
      tracks: createDefaultTimelineTracks(),
      playhead: 0,
      zoom: 1.0,
      snapToGrid: true,
    },
    subtitles: {
      settings: {
        enabled: true,
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 38,
        fontWeight: '700',
        color: '#FFFFFF',
        activeWordColor: '#FACC15',
        accentColor: '#A855F7',
        outlineColor: '#000000',
        outlineWidth: 3,
        bgColor: '#000000',
        bgOpacity: 0.65,
        position: 'bottom',
        animation: 'fade',
        wordSyncMode: 'line',
        stylePreset: 'clean',
      },
      cues: [],
    },
    bgMusic: {
      title: '',
      volume: 0.2,
      ducking: 0.35,
      fadeIn: 1.5,
      fadeOut: 2.0,
      loop: true,
    },
    productionSettings: {
      sessionLimitEnabled: false,
      scenesPerSession: 10,
      audioStrategy: 'batch-whisper',
      queueTargetMode: 'both',
      batchNarrationFormat: 'paragraph',
      whisperModel: 'Xenova/whisper-base',
      whisperLanguage: 'id',
    },
    exportSettings: {
      format: 'mp4',
      codec: 'h264',
      audioCodec: 'aac',
      resolution: '1080p',
      fps: 30,
      bitrateMbps: 8,
      burnSubtitles: true,
      includeMusic: true,
    },
  };
}
