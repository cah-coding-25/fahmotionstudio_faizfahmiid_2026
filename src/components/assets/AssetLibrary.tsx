import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Project, Scene, Asset, ExtensionStatus } from '../../types';
import {
  FolderOpen,
  Upload,
  Trash2,
  CheckCircle2,
  HardDrive,
  Volume2,
  Eye,
  X,
  Image as ImageIcon,
  Sparkles,
  RefreshCw,
  ExternalLink,
  Puzzle,
  Mic2,
  Play,
  Pause,
  Clock,
} from 'lucide-react';
import { storage } from '../../services/storage';
import { extensionBridge } from '../../services/extensionBridge';
import { queueEngine } from '../../services/queueEngine';
import { SyncEngine } from '../../services/syncEngine';
import { BatchNarrationPanel } from '../audio/BatchNarrationPanel';
import {
  importMediaFolderToProject,
  readBlobAsDataUrl,
  resolveAssetPlayableUrl,
} from '../../services/folderImporter';
import {
  detectProjectAspectRatio,
  measureImageDimensions,
} from '../../services/aspectRatioDetector';

interface AssetLibraryProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  extensionStatus: ExtensionStatus;
  setActiveTab: (tab: string) => void;
  initialFilter?: 'all' | 'image' | 'audio' | 'music';
}

export const AssetLibrary: React.FC<AssetLibraryProps> = ({
  project,
  onUpdateProject,
  extensionStatus,
  setActiveTab,
  initialFilter = 'all',
}) => {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [activeFilter, setActiveFilter] = useState<'all' | 'image' | 'audio' | 'music'>(initialFilter);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [isImportingFolder, setIsImportingFolder] = useState(false);

  // Audio Narasi (Suara TTS) state
  const [playingSceneId, setPlayingSceneId] = useState<string | null>(null);
  const [selectedVoice, setSelectedVoice] = useState('Journey (Narator Dokumenter Otoritatif)');
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const objectUrlsRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    setActiveFilter(initialFilter);
  }, [initialFilter]);

  const loadAssets = useCallback(async () => {
    const list = await storage.getAssetsByProjectId(project.id);
    setAssets(list);
  }, [project.id]);

  useEffect(() => {
    loadAssets();
  }, [loadAssets, project.scenes]);

  useEffect(() => {
    const unsub = extensionBridge.onAssetCollected(() => {
      setTimeout(() => loadAssets(), 250);
    });
    return () => unsub();
  }, [loadAssets]);

  useEffect(() => {
    const cache = objectUrlsRef.current;
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
      cache.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      });
      cache.clear();
    };
  }, []);

  // --- VAULT UPLOAD HANDLERS ---
  const handleManualUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    type: 'image' | 'audio' | 'music'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const dataUrl = await readBlobAsDataUrl(file);
    let duration: number | undefined;
    let imgDims: { width: number; height: number } | null = null;
    if (type === 'audio' || type === 'music') {
      try {
        duration = await SyncEngine.measureAudioDuration(file);
      } catch {
        duration = undefined;
      }
    } else if (type === 'image') {
      imgDims = await measureImageDimensions(file);
    }

    const assetId = `asset-${type}-${Date.now()}`;
    const newAsset: Asset = {
      id: assetId,
      projectId: project.id,
      type,
      filename: file.name,
      mimeType: file.type || (type === 'image' ? 'image/png' : 'audio/wav'),
      fileSize: file.size,
      duration,
      width: imgDims?.width,
      height: imgDims?.height,
      blob: file,
      dataUrl,
      validationStatus: 'valid',
      createdAt: new Date().toISOString(),
    };

    await storage.saveAsset(newAsset);
    const updatedAssets = await storage.getAssetsByProjectId(project.id);
    setAssets(updatedAssets);

    if (type === 'image') {
      const detectedRatio = detectProjectAspectRatio(project, updatedAssets, imgDims);
      if (detectedRatio !== project.aspectRatio) {
        onUpdateProject({ ...project, aspectRatio: detectedRatio });
      }
      setNotice(
        `Berkas "${file.name}"${imgDims ? ` (${imgDims.width}×${imgDims.height}, rasio ${detectedRatio})` : ''} berhasil disimpan ke brankas media.`
      );
    } else if (type === 'music' && !project.bgMusic?.assetId) {
      onUpdateProject(
        SyncEngine.synchronizeProject({
          ...project,
          bgMusic: {
            ...project.bgMusic,
            assetId,
            title: file.name,
            loop: true,
          },
          exportSettings: {
            ...project.exportSettings,
            includeMusic: true,
          },
        })
      );
      setNotice(`Musik latar "${file.name}" disimpan dan langsung dipasang sebagai Musik 1 Video Utuh.`);
    } else {
      setNotice(`Berkas "${file.name}" berhasil disimpan ke brankas media.`);
    }
    e.target.value = '';
  };

  const handleFolderUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    mediaType: 'image' | 'audio'
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsImportingFolder(true);
    try {
      const res = await importMediaFolderToProject({
        files,
        mediaType,
        project,
      });
      await loadAssets();
      onUpdateProject(res.updatedProject);
      if (res.importedCount > 0) {
        setNotice(
          `Berhasil mengunggah ${res.importedCount} berkas ${
            mediaType === 'image' ? 'gambar' : 'audio'
          } dari folder "${res.folderName}" (${res.matchedSceneCount} adegan terhubung).`
        );
      } else {
        setNotice(
          `Tidak ditemukan berkas ${mediaType === 'image' ? 'gambar' : 'audio'} di folder tersebut.`
        );
      }
    } catch (err: any) {
      setNotice(`Gagal mengimpor folder: ${err?.message || 'Kesalahan tidak diketahui'}`);
    } finally {
      setIsImportingFolder(false);
      e.target.value = '';
    }
  };

  const handleDelete = async (id: string) => {
    await storage.deleteAsset(id);
    await loadAssets();
  };

  // --- GAMBAR FLOW (GAMBAR VISUAL) HANDLERS ---
  const imageAssets = assets.filter((a) => a.type === 'image');
  const audioAssets = assets.filter((a) => a.type === 'audio' || a.type === 'music');

  const getSceneImageAsset = (sceneId: string, imageAssetId?: string): Asset | undefined => {
    if (imageAssetId) {
      const exact = imageAssets.find((a) => a.id === imageAssetId);
      if (exact) return exact;
    }
    const matching = imageAssets.filter((a) => a.sceneId === sceneId);
    return matching[matching.length - 1];
  };

  const styleEnhancers = [
    {
      label: '35mm Anamorfik',
      suffix: 'Diambil dengan lensa anamorfik 35mm, Kodak Vision3 500T, bokeh sinematik, film grain halus.',
    },
    {
      label: '8k Octane Render',
      suffix: 'Hiperrealistik, pencahayaan global raytraced, render octane, resolusi 8k, mahakarya fotorealistik.',
    },
    {
      label: 'Cyberpunk Neon',
      suffix: 'Pencahayaan neon ungu dan toska berpendar, kabut volumetrik atmosferik, estetika teknologi futuristik.',
    },
    {
      label: 'Sinematik Gelap',
      suffix: 'Pencahayaan chiaroscuro dramatis, bayangan pekat, grading warna film bioskop, atmosfer memukau.',
    },
    {
      label: 'Studio Minimalis',
      suffix: 'Garis geometris bersih, pencahayaan siang hari lembut alami, fotografi arsitektur editorial elegan.',
    },
  ];

  const handleAppendStyle = (sceneId: string, suffix: string) => {
    const updatedScenes = project.scenes.map((s) =>
      s.id === sceneId
        ? { ...s, imagePrompt: `${s.imagePrompt.replace(/\.\s*$/, '')}. ${suffix}` }
        : s
    );
    onUpdateProject({ ...project, scenes: updatedScenes });
  };

  const handleManualSceneImageUpload = async (
    sceneId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const dataUrl = await readBlobAsDataUrl(file);
    const imgDims = await measureImageDimensions(file);
    const assetId = `asset-img-${sceneId}-${Date.now()}`;

    await storage.saveAsset({
      id: assetId,
      projectId: project.id,
      sceneId,
      type: 'image',
      filename: file.name,
      mimeType: file.type || 'image/png',
      fileSize: file.size,
      width: imgDims?.width,
      height: imgDims?.height,
      blob: file,
      dataUrl,
      validationStatus: 'valid',
      createdAt: new Date().toISOString(),
    });

    const updated = project.scenes.map((s) =>
      s.id === sceneId
        ? { ...s, imageAssetId: assetId, imageStatus: 'complete' as const }
        : s
    );

    const updatedAssets = await storage.getAssetsByProjectId(project.id);
    setAssets(updatedAssets);
    const provisionalProject = { ...project, scenes: updated };
    const detectedRatio = detectProjectAspectRatio(provisionalProject, updatedAssets, imgDims);
    onUpdateProject({ ...provisionalProject, aspectRatio: detectedRatio });
    setNotice(
      `Gambar adegan "${file.name}" berhasil disimpan.${imgDims ? ` Rasio video otomatis disesuaikan: ${detectedRatio} (${imgDims.width}×${imgDims.height}).` : ''}`
    );
    e.target.value = '';
  };

  const handleGenerateAllImages = async () => {
    queueEngine.setProject(project);
    const res = await queueEngine.startQueue(undefined, 'images-only');
    if (!res.started && res.error) {
      setNotice(res.error);
    } else if (res.started) {
      setNotice('Antrean pembuatan gambar Google Flow (Gambar Dulu) sedang berjalan.');
    }
  };

  // --- SUARA TTS (AUDIO NARASI) HANDLERS ---
  const voices = [
    'Journey (Narator Dokumenter Otoritatif)',
    'Puck (Narator Sinematik Dinamis)',
    'Charon (Suara Berat & Berwibawa)',
    'Aoede (Artikulasi Alami Elegan)',
    'Kore (Modern & Jernih)',
  ];

  const getSceneAudioAsset = (sceneId: string, audioAssetId?: string): Asset | undefined => {
    if (audioAssetId) {
      const exact = audioAssets.find((a) => a.id === audioAssetId);
      if (exact) return exact;
    }
    const matching = audioAssets.filter((a) => a.sceneId === sceneId && a.type === 'audio');
    return matching[matching.length - 1];
  };

  const handleManualSceneAudioUpload = async (
    sceneId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const [duration, dataUrl] = await Promise.all([
        SyncEngine.measureAudioDuration(file),
        readBlobAsDataUrl(file),
      ]);
      const assetId = `asset-aud-${sceneId}-${Date.now()}`;

      await storage.saveAsset({
        id: assetId,
        projectId: project.id,
        sceneId,
        type: 'audio',
        filename: file.name,
        mimeType: file.type || 'audio/wav',
        fileSize: file.size,
        duration,
        blob: file,
        dataUrl,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      });

      const updatedScenes = project.scenes.map((s) =>
        s.id === sceneId
          ? {
              ...s,
              audioAssetId: assetId,
              actualAudioDuration: duration,
              audioStatus: 'complete' as const,
              syncStatus: 'in_sync' as const,
            }
          : s
      );

      const synchronized = SyncEngine.synchronizeProject({
        ...project,
        scenes: updatedScenes,
      });

      await loadAssets();
      onUpdateProject(synchronized);
      setNotice(`Audio "${file.name}" (${duration}d) berhasil diunggah & disinkronkan.`);
    } catch (err: any) {
      setNotice(`Gagal memproses file audio: ${err?.message || 'Format tidak didukung'}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleSynthesizeAll = async () => {
    queueEngine.setProject(project);
    const res = await queueEngine.startQueue(undefined, 'audio-only');
    if (!res.started && res.error) {
      setNotice(res.error);
    } else if (res.started) {
      setNotice('Antrean produksi audio AI Studio & sinkronisasi otomatis sedang berjalan.');
    }
  };

  const handlePlayAudio = (scene: Scene, playableUrl: string | null) => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }

    if (playingSceneId === scene.id) {
      setPlayingSceneId(null);
      return;
    }

    if (!playableUrl) {
      setNotice(
        `Audio Adegan #${scene.order} belum tersedia di brankas lokal. Sintesis lewat AI Studio atau klik "Ambil Semua Audio dari Folder".`
      );
      return;
    }

    const audio = new Audio(playableUrl);
    audioElRef.current = audio;
    setPlayingSceneId(scene.id);

    audio.onended = () => {
      setPlayingSceneId((current) => (current === scene.id ? null : current));
      audioElRef.current = null;
    };
    audio.onerror = () => {
      setPlayingSceneId(null);
      audioElRef.current = null;
      setNotice(`File audio Adegan #${scene.order} tidak dapat diputar.`);
    };
    audio.play().catch((err) => {
      setPlayingSceneId(null);
      setNotice(`Gagal memutar audio: ${err?.message || 'Diblokir browser'}`);
    });
  };

  const filteredAssets = assets.filter((a) => activeFilter === 'all' || a.type === activeFilter);
  const totalBytes = assets.reduce((acc, a) => acc + (a.fileSize || 0), 0);
  const totalMb = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;

  const extImageFolder = extensionStatus.folders?.imageFolder || 'FAH_Studio/gambar';
  const extAudioFolder = extensionStatus.folders?.audioFolder || 'FAH_Studio/audio';

  const filterLabels: Record<string, string> = {
    all: 'Semua Media',
    image: 'Gambar Visual (Flow)',
    audio: 'Audio Narasi (TTS)',
    music: 'Musik Latar',
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-[#1f2230]">
        <div className="min-w-0">
          <div className="text-[11px] font-bold text-violet-400 tracking-wider uppercase">
            Pustaka Aset & Produksi Media
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>Pustaka Aset, Gambar Flow & Suara TTS</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Kelola seluruh gambar Google Flow, audio narasi Google AI Studio TTS, dan brankas media proyek dalam satu tempat.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer transition-colors">
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{isImportingFolder ? 'Mengunggah...' : 'Ambil Folder Gambar'}</span>
            <input
              type="file"
              multiple
              // @ts-expect-error webkitdirectory supported in Chromium/modern browsers
              webkitdirectory=""
              directory=""
              accept="image/*"
              onChange={(e) => handleFolderUpload(e, 'image')}
              className="hidden"
            />
          </label>

          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold cursor-pointer transition-colors">
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{isImportingFolder ? 'Mengunggah...' : 'Ambil Folder Audio'}</span>
            <input
              type="file"
              multiple
              // @ts-expect-error webkitdirectory supported in Chromium/modern browsers
              webkitdirectory=""
              directory=""
              accept="audio/*"
              onChange={(e) => handleFolderUpload(e, 'audio')}
              className="hidden"
            />
          </label>

          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141624] hover:bg-[#1c2032] text-zinc-300 text-xs font-semibold border border-[#272b3e] cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5 text-zinc-400" />
            <span>+ Gambar</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleManualUpload(e, 'image')}
              className="hidden"
            />
          </label>

          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141624] hover:bg-[#1c2032] text-zinc-300 text-xs font-semibold border border-[#272b3e] cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5 text-zinc-400" />
            <span>+ Audio / Musik</span>
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => handleManualUpload(e, 'audio')}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {notice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button onClick={() => setNotice(null)} className="text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Tabs & Storage Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#10121b] p-3 rounded-xl border border-[#1e2230] text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(['all', 'image', 'audio', 'music'] as const).map((filter) => (
            <button
              key={filter}
              onClick={() => setActiveFilter(filter)}
              className={`px-3.5 py-1.5 rounded-full font-semibold text-xs transition-colors ${
                activeFilter === filter
                  ? 'bg-purple-600 text-white'
                  : 'bg-[#171a28] text-zinc-400 hover:text-white'
              }`}
            >
              {filterLabels[filter]} ({assets.filter((a) => filter === 'all' || a.type === filter).length})
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-zinc-400 font-mono text-[11px] tabular-nums">
          <HardDrive className="w-3.5 h-3.5 text-purple-400" />
          <span>
            IndexedDB: <b className="text-white">{totalMb} MB</b> ({assets.length} berkas)
          </span>
        </div>
      </div>

      {/* SECTION KHUSUS GAMBAR VISUAL: SELURUH PENGATURAN GAMBAR GOOGLE FLOW */}
      {activeFilter === 'image' && (
        <div className="space-y-4">
          {/* Banner Status Google Flow + Tombol Aksi */}
          <div
            className={`p-4 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs ${
              extensionStatus.flowReady
                ? 'bg-emerald-950/20 border-emerald-600/30 text-emerald-300'
                : 'bg-[#11131b] border-[#252a3c] text-zinc-300'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`p-2 rounded-lg shrink-0 ${
                  extensionStatus.flowReady ? 'bg-emerald-900/40 text-emerald-400' : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                <Puzzle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold flex items-center gap-2 flex-wrap">
                  <span>Pengaturan & Status Google Flow:</span>
                  <span className={extensionStatus.flowReady ? 'text-emerald-400 font-extrabold' : 'text-amber-400 font-semibold'}>
                    {extensionStatus.flowReady ? 'Siap & Terhubung Otomatis' : 'Menunggu Tab Google Flow'}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400 truncate">
                  Folder Target: <b className="text-white font-mono">{extImageFolder}</b> · Resolusi:{' '}
                  <b className="text-white">{extensionStatus.flowResolution || '1K'}</b>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={handleGenerateAllImages}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Generate Gambar Tertunda</span>
              </button>
              <button
                onClick={() => setActiveTab('extension')}
                className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white font-semibold flex items-center gap-1.5"
              >
                <span>Pengaturan Ekstensi</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Grid Adegan Gambar Flow */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {project.scenes.map((scene) => {
              const asset = getSceneImageAsset(scene.id, scene.imageAssetId);
              const playableUrl = resolveAssetPlayableUrl(asset, objectUrlsRef.current);

              return (
                <div
                  key={scene.id}
                  className="rounded-2xl bg-[#10121b] border border-[#202436] p-4 flex flex-col justify-between space-y-4 hover:border-indigo-500/40 transition-all min-w-0"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-indigo-400 bg-indigo-950/60 px-2 py-0.5 rounded border border-indigo-800/40">
                      ADEGAN #{String(scene.order).padStart(2, '0')}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        scene.imageStatus === 'complete'
                          ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/40'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {scene.imageStatus === 'complete' ? 'SELESAI' : scene.imageStatus.toUpperCase()}
                    </span>
                  </div>

                  <div
                    className={`${
                      project.aspectRatio === '9:16'
                        ? 'aspect-[9/16] max-h-[300px] mx-auto'
                        : project.aspectRatio === '1:1'
                          ? 'aspect-square max-h-[280px] mx-auto'
                          : 'aspect-video w-full'
                    } rounded-xl bg-[#090a10] border border-[#1a1c28] overflow-hidden flex items-center justify-center relative group`}
                  >
                    {playableUrl ? (
                      <>
                        <img
                          src={playableUrl}
                          alt={scene.title}
                          className="w-full h-full object-cover cursor-pointer"
                          onClick={() => setPreviewImage({ url: playableUrl, title: `Adegan #${scene.order}: ${scene.title}` })}
                        />
                        <div className="absolute top-2 right-2 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImage({ url: playableUrl, title: `Adegan #${scene.order}: ${scene.title}` })
                            }
                            className="p-1.5 rounded-lg bg-black/75 hover:bg-black text-white border border-white/15"
                            title="Lihat Ukuran Penuh"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="text-center p-4">
                        <ImageIcon className="w-8 h-8 text-indigo-400/50 mx-auto mb-1" />
                        <div className="text-[11px] font-bold text-zinc-300 truncate max-w-[200px]">{scene.title}</div>
                        <div className="text-[10px] text-zinc-500 font-mono mt-0.5">
                          {scene.imageStatus === 'complete'
                            ? 'Gambar belum dimuat — unggah gambar atau ambil dari folder'
                            : `${project.aspectRatio} // ${project.resolution}`}
                        </div>
                      </div>
                    )}

                    <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                      <label className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer flex items-center gap-1.5">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{playableUrl ? 'Ganti Gambar' : 'Unggah Gambar'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleManualSceneImageUpload(scene.id, e)}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {asset && (
                    <div className="text-[10px] font-mono text-zinc-400 truncate -mt-2">
                      Berkas: <span className="text-indigo-300">{asset.filename}</span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center justify-between">
                      <span>Superprompt Google Flow:</span>
                      <span className="text-indigo-400 font-mono">{scene.motion}</span>
                    </div>
                    <textarea
                      rows={3}
                      value={scene.imagePrompt}
                      onChange={(e) => {
                        const updated = project.scenes.map((s) =>
                          s.id === scene.id ? { ...s, imagePrompt: e.target.value } : s
                        );
                        onUpdateProject({ ...project, scenes: updated });
                      }}
                      className="w-full p-2.5 rounded-lg bg-[#141624] border border-[#23273a] text-zinc-200 text-xs font-mono outline-none focus:border-indigo-500 resize-none break-words"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="text-[10px] text-zinc-500 font-semibold">Peningkat Gaya Cepat:</div>
                    <div className="flex flex-wrap gap-1">
                      {styleEnhancers.map((enh, i) => (
                        <button
                          key={i}
                          onClick={() => handleAppendStyle(scene.id, enh.suffix)}
                          className="text-[10px] px-2 py-0.5 rounded bg-[#171a28] hover:bg-indigo-900/40 text-zinc-400 hover:text-indigo-300 transition-colors border border-[#252a3c]"
                        >
                          + {enh.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[#1a1d2c] flex items-center justify-between text-xs">
                    <button
                      onClick={() => queueEngine.processSceneParallel(scene.id, 'images-only')}
                      className="flex items-center gap-1.5 text-indigo-400 hover:text-indigo-300 font-semibold"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Generate Adegan Ini</span>
                    </button>

                    <span className="text-[10px] text-zinc-500">{scene.motion}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION KHUSUS AUDIO NARASI: PENGATURAN SUARA TTS GOOGLE AI STUDIO & BATCH WHISPER */}
      {activeFilter === 'audio' && (
        <div className="space-y-4">
          <BatchNarrationPanel
            project={project}
            onUpdateProject={onUpdateProject}
            extensionStatus={extensionStatus}
            onAssetsApplied={loadAssets}
            onNotice={setNotice}
          />

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
            <div className="p-4 rounded-xl bg-[#11131b] border border-[#1f2230] space-y-2">
              <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                <Mic2 className="w-4 h-4 text-purple-400 shrink-0" />
                <span>Persona Karakter Suara TTS</span>
              </label>
              <select
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-xs text-white outline-none focus:border-purple-500"
              >
                {voices.map((v, i) => (
                  <option key={i} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 p-4 rounded-xl bg-[#11131b] border border-[#1f2230] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`p-2 rounded-lg shrink-0 ${
                    extensionStatus.aiStudioReady ? 'bg-emerald-950 text-emerald-400' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  <Puzzle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>Koneksi Google AI Studio TTS:</span>
                    <span className={extensionStatus.aiStudioReady ? 'text-emerald-400 font-extrabold' : 'text-amber-400 font-semibold'}>
                      {extensionStatus.aiStudioReady ? 'Terhubung & Siap' : 'Menunggu Tab AI Studio TTS'}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate">
                    Folder Audio Target: <b className="text-white font-mono">{extAudioFolder}</b> · Format WAV/MP3
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={handleSynthesizeAll}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Sintesis Semua Suara</span>
                </button>
                <button
                  onClick={() => setActiveTab('extension')}
                  className="px-3 py-2 rounded-lg bg-[#181a26] hover:bg-[#202334] text-xs font-semibold text-zinc-200 border border-[#2c3144] flex items-center gap-1.5"
                >
                  <span>Info Ekstensi</span>
                  <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-3 sm:space-y-4">
            {project.scenes.map((scene) => {
              const asset = getSceneAudioAsset(scene.id, scene.audioAssetId);
              const playableUrl = resolveAssetPlayableUrl(asset, objectUrlsRef.current);

              return (
                <div
                  key={scene.id}
                  className="p-4 sm:p-5 rounded-xl bg-[#10121b] border border-[#1f2230] space-y-3 hover:border-purple-500/40 transition-all min-w-0"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-xs font-bold text-purple-400 bg-purple-950/60 px-2 py-0.5 rounded border border-purple-800/40 shrink-0">
                        ADEGAN #{String(scene.order).padStart(2, '0')}
                      </span>
                      <span className="text-sm font-bold text-white truncate">{scene.title}</span>
                    </div>

                    <div className="flex items-center gap-3 text-xs shrink-0">
                      <span className="font-mono text-zinc-400 flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5 text-purple-400" />
                        <span>
                          Durasi: <b className="text-white">{scene.actualAudioDuration || scene.targetDuration}d</b>
                        </span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                          scene.audioStatus === 'complete'
                            ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/40'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {scene.audioStatus === 'complete' ? 'SELESAI' : scene.audioStatus.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#141624] border border-[#222638] text-zinc-200 text-xs leading-relaxed font-sans break-words">
                    "{scene.narration}"
                  </div>

                  {playableUrl ? (
                    <div className="p-3 rounded-lg bg-[#0b0d15] border border-purple-500/25 space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-zinc-400">
                        <span className="flex items-center gap-1.5 font-mono truncate">
                          <Volume2 className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                          <span className="text-purple-300 truncate">{asset?.filename || `adegan_${scene.order}.wav`}</span>
                        </span>
                        <span className="font-mono shrink-0 text-emerald-400">Siap Didengar</span>
                      </div>
                      <audio
                        key={asset?.id || scene.id}
                        controls
                        preload="auto"
                        src={playableUrl}
                        className="w-full h-9"
                      />
                    </div>
                  ) : (
                    <div className="px-3 py-2 rounded-lg bg-[#141622] border border-dashed border-[#272b3e] text-[11px] text-zinc-500">
                      Berkas audio belum masuk — klik "Sintesis dengan AI Studio" atau "Ambil Folder Audio".
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => handlePlayAudio(scene, playableUrl)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all ${
                          playingSceneId === scene.id
                            ? 'bg-purple-600 text-white'
                            : 'bg-[#181b29] hover:bg-[#23273a] text-zinc-200 border border-[#292e42]'
                        }`}
                      >
                        {playingSceneId === scene.id ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                        <span>{playingSceneId === scene.id ? 'Hentikan Audio' : 'Putar Audio Asli'}</span>
                      </button>

                      <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181b29] hover:bg-[#23273a] text-zinc-300 border border-[#292e42] cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-zinc-400" />
                        <span>Unggah File Audio</span>
                        <input
                          type="file"
                          accept="audio/*"
                          onChange={(e) => handleManualSceneAudioUpload(scene.id, e)}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <button
                      onClick={() => queueEngine.processSceneParallel(scene.id, 'audio-only')}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 font-semibold border border-purple-500/30"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-purple-400" />
                      <span>Sintesis dengan AI Studio</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Brankas Aset Media (Seluruh Berkas Tersimpan) */}
      <div className="space-y-3">
        {(activeFilter === 'image' || activeFilter === 'audio') && filteredAssets.length > 0 && (
          <div className="text-xs font-bold text-zinc-300 pt-2 border-t border-[#1c2030]">
            Arsip Berkas {activeFilter === 'image' ? 'Gambar' : 'Audio'} Tersimpan di IndexedDB ({filteredAssets.length})
          </div>
        )}

        {filteredAssets.length === 0 ? (
          activeFilter !== 'image' && activeFilter !== 'audio' ? (
            <div className="p-12 text-center rounded-2xl bg-[#0f111a] border border-[#202436] space-y-2">
              <FolderOpen className="w-10 h-10 text-zinc-600 mx-auto" />
              <div className="text-sm font-bold text-zinc-400">Belum ada aset media dalam kategori ini</div>
              <p className="text-xs text-zinc-500">
                Aset yang diperoleh melalui Antrean Produksi Ekstensi atau diambil lewat tombol Folder Gambar / Audio akan langsung tampil di sini.
              </p>
            </div>
          ) : null
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {filteredAssets.map((asset) => {
              const sizeKb = Math.round((asset.fileSize / 1024) * 10) / 10;
              const playableUrl = resolveAssetPlayableUrl(asset, objectUrlsRef.current);

              return (
                <div
                  key={asset.id}
                  className="rounded-xl bg-[#11131c] border border-[#1e2230] p-3.5 flex flex-col justify-between space-y-3"
                >
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-500 mb-2">
                      <span className="font-mono uppercase font-bold text-purple-400">
                        {asset.type === 'image' ? 'Gambar' : asset.type === 'audio' ? 'Narasi' : 'Musik'}
                      </span>
                      <span className="tabular-nums">
                        {asset.duration ? `${asset.duration}d · ` : ''}
                        {sizeKb} KB
                      </span>
                    </div>

                    {asset.type === 'image' && playableUrl && (
                      <div
                        className="aspect-video w-full rounded-lg bg-black overflow-hidden mb-2 relative group cursor-pointer"
                        onClick={() => setPreviewImage({ url: playableUrl, title: asset.filename })}
                      >
                        <img src={playableUrl} alt={asset.filename} className="w-full h-full object-cover" />
                        <div className="absolute top-1.5 right-1.5 p-1 rounded bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                          <Eye className="w-3.5 h-3.5" />
                        </div>
                      </div>
                    )}

                    {(asset.type === 'audio' || asset.type === 'music') && playableUrl && (
                      <div className="rounded-lg bg-[#090b12] border border-[#1d2236] p-2 mb-2 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[10px] text-purple-300 font-semibold">
                          <Volume2 className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                          <span>Putar Audio</span>
                        </div>
                        <audio controls preload="metadata" src={playableUrl} className="w-full h-8" />
                      </div>
                    )}

                    <div className="text-xs font-semibold text-white truncate" title={asset.filename}>
                      {asset.filename}
                    </div>
                    <div className="text-[10px] text-zinc-500 font-mono truncate">{asset.mimeType}</div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#1a1c28]">
                    <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-semibold">
                      <CheckCircle2 className="w-3 h-3" /> Tervalidasi
                    </span>
                    <button
                      onClick={() => handleDelete(asset.id)}
                      className="p-1 rounded text-zinc-500 hover:text-red-400 transition-colors"
                      title="Hapus Aset"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {previewImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="max-w-4xl w-full bg-[#10121b] border border-[#252a3c] rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1f2230]">
              <div className="text-xs font-bold text-white truncate">{previewImage.title}</div>
              <button
                onClick={() => setPreviewImage(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[78vh] overflow-hidden">
              <img src={previewImage.url} alt={previewImage.title} className="max-h-[78vh] w-auto object-contain" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
