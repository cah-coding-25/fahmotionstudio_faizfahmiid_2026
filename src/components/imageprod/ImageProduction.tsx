import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Project, Asset, ExtensionStatus } from '../../types';
import {
  Image as ImageIcon,
  Sparkles,
  RefreshCw,
  Upload,
  ExternalLink,
  Puzzle,
  FolderOpen,
  Eye,
  X,
  CheckCircle2,
} from 'lucide-react';
import { queueEngine } from '../../services/queueEngine';
import { storage } from '../../services/storage';
import { extensionBridge } from '../../services/extensionBridge';
import {
  importMediaFolderToProject,
  readBlobAsDataUrl,
  resolveAssetPlayableUrl,
} from '../../services/folderImporter';
import {
  detectProjectAspectRatio,
  measureImageDimensions,
} from '../../services/aspectRatioDetector';

interface ImageProductionProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  extensionStatus: ExtensionStatus;
  setActiveTab: (tab: string) => void;
}

export const ImageProduction: React.FC<ImageProductionProps> = ({
  project,
  onUpdateProject,
  extensionStatus,
  setActiveTab,
}) => {
  const [imageAssets, setImageAssets] = useState<Asset[]>([]);
  const [previewModal, setPreviewModal] = useState<{ url: string; title: string } | null>(null);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);
  const [isImportingFolder, setIsImportingFolder] = useState(false);
  const objectUrlsRef = useRef<Map<string, string>>(new Map());

  const loadImageAssets = useCallback(async () => {
    const list = await storage.getAssetsByProjectId(project.id);
    setImageAssets(list.filter((a) => a.type === 'image'));
  }, [project.id]);

  useEffect(() => {
    loadImageAssets();
  }, [loadImageAssets, project.scenes]);

  useEffect(() => {
    const unsub = extensionBridge.onAssetCollected((payload) => {
      if (payload?.type === 'image') {
        setTimeout(() => loadImageAssets(), 250);
      }
    });
    return () => unsub();
  }, [loadImageAssets]);

  useEffect(() => {
    const cache = objectUrlsRef.current;
    return () => {
      cache.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      });
      cache.clear();
    };
  }, []);

  const getSceneImageAsset = (sceneId: string, imageAssetId?: string): Asset | undefined => {
    if (imageAssetId) {
      const exact = imageAssets.find((a) => a.id === imageAssetId);
      if (exact) return exact;
    }
    const matching = imageAssets.filter((a) => a.sceneId === sceneId);
    return matching[matching.length - 1];
  };

  const styleEnhancers = [
    { label: '35mm Anamorfik', suffix: 'Diambil dengan lensa anamorfik 35mm, Kodak Vision3 500T, bokeh sinematik, film grain halus.' },
    { label: '8k Octane Render', suffix: 'Hiperrealistik, pencahayaan global raytraced, render octane, resolusi 8k, mahakarya fotorealistik.' },
    { label: 'Cyberpunk Neon', suffix: 'Pencahayaan neon ungu dan toska berpendar, kabut volumetrik atmosferik, estetika teknologi futuristik.' },
    { label: 'Sinematik Gelap', suffix: 'Pencahayaan chiaroscuro dramatis, bayangan pekat, grading warna film bioskop, atmosfer memukau.' },
    { label: 'Studio Minimalis', suffix: 'Garis geometris bersih, pencahayaan siang hari lembut alami, fotografi arsitektur editorial elegan.' },
  ];

  const handleAppendStyle = (sceneId: string, suffix: string) => {
    const updatedScenes = project.scenes.map((s) => {
      if (s.id === sceneId) {
        return {
          ...s,
          imagePrompt: `${s.imagePrompt.replace(/\.\s*$/, '')}. ${suffix}`,
        };
      }
      return s;
    });
    onUpdateProject({ ...project, scenes: updatedScenes });
  };

  const handleManualImageUpload = async (sceneId: string, e: React.ChangeEvent<HTMLInputElement>) => {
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
        ? {
            ...s,
            imageAssetId: assetId,
            imageStatus: 'complete' as const,
          }
        : s
    );

    const updatedAssets = await storage.getAssetsByProjectId(project.id);
    setImageAssets(updatedAssets.filter((a) => a.type === 'image'));
    const provisionalProject = { ...project, scenes: updated };
    const detectedRatio = detectProjectAspectRatio(provisionalProject, updatedAssets, imgDims);
    onUpdateProject({ ...provisionalProject, aspectRatio: detectedRatio });
    if (imgDims) {
      setFolderNotice(`Gambar "${file.name}" (${imgDims.width}×${imgDims.height}) terpasang · Rasio video otomatis: ${detectedRatio}.`);
    }
    e.target.value = '';
  };

  const handleFolderImageImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsImportingFolder(true);
    try {
      const res = await importMediaFolderToProject({
        files,
        mediaType: 'image',
        project,
      });
      await loadImageAssets();
      onUpdateProject(res.updatedProject);
      if (res.importedCount > 0) {
        setFolderNotice(
          `Berhasil mengunggah ${res.importedCount} gambar dari folder "${res.folderName}" ke website (${res.matchedSceneCount} adegan terhubung).`
        );
      } else {
        setFolderNotice('Tidak ada file gambar (.png/.jpg/.webp) yang ditemukan di folder tersebut.');
      }
    } catch (err: any) {
      setFolderNotice(`Gagal mengimpor folder gambar: ${err?.message || 'Kesalahan tidak diketahui'}`);
    } finally {
      setIsImportingFolder(false);
      e.target.value = '';
    }
  };

  const handleGenerateAllImages = async () => {
    queueEngine.setProject(project);
    for (const sc of project.scenes) {
      if (sc.imageStatus !== 'complete') {
        await queueEngine.processSceneParallel(sc.id);
      }
    }
  };

  const extImageFolder = extensionStatus.folders?.imageFolder || 'FAH_Studio/gambar';

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#1f2230]">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>Produksi Gambar AI (Google Flow)</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Lihat hasil gambar Google Flow secara langsung atau unggah seluruh isi folder gambar pilihan ekstensi ({extImageFolder}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          <label className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer shadow-md shadow-emerald-950/30 transition-colors">
            <FolderOpen className="w-4 h-4" />
            <span>{isImportingFolder ? 'Mengunggah...' : 'Ambil Semua Gambar dari Folder'}</span>
            <input
              type="file"
              multiple
              // @ts-expect-error webkitdirectory supported in Chromium/modern browsers
              webkitdirectory=""
              directory=""
              accept="image/*"
              onChange={handleFolderImageImport}
              className="hidden"
            />
          </label>

          <button
            onClick={handleGenerateAllImages}
            className="flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-md shadow-purple-950/40"
          >
            <Sparkles className="w-4 h-4" />
            <span>Generate Gambar Tertunda</span>
          </button>
        </div>
      </div>

      {folderNotice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{folderNotice}</span>
          </div>
          <button onClick={() => setFolderNotice(null)} className="text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Banner status ekstensi Flow */}
      <div
        className={`p-3.5 sm:p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
          extensionStatus.flowReady
            ? 'bg-emerald-950/20 border-emerald-600/30 text-emerald-300'
            : 'bg-[#151724] border-[#252a3c] text-zinc-300'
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
              <span>Status Google Flow:</span>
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

        <button
          onClick={() => setActiveTab('extension')}
          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white font-semibold flex items-center gap-1.5 self-start sm:self-auto shrink-0"
        >
          <span>Pengaturan Ekstensi</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Grid Adegan Gambar */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
        {project.scenes.map((scene) => {
          const asset = getSceneImageAsset(scene.id, scene.imageAssetId);
          const playableUrl = resolveAssetPlayableUrl(asset, objectUrlsRef.current);

          return (
            <div
              key={scene.id}
              className="rounded-2xl bg-[#10121b] border border-[#202436] p-4 flex flex-col justify-between space-y-4 hover:border-indigo-500/40 transition-all min-w-0"
            >
              {/* Bar Atas */}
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

              {/* Thumbnail Visual Nyata */}
              <div className="aspect-video w-full rounded-xl bg-[#090a10] border border-[#1a1c28] overflow-hidden flex items-center justify-center relative group">
                {playableUrl ? (
                  <>
                    <img
                      src={playableUrl}
                      alt={scene.title}
                      className="w-full h-full object-cover cursor-pointer"
                      onClick={() => setPreviewModal({ url: playableUrl, title: `Adegan #${scene.order}: ${scene.title}` })}
                    />
                    <div className="absolute top-2 right-2 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewModal({ url: playableUrl, title: `Adegan #${scene.order}: ${scene.title}` })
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

                {/* Tombol Hover Unggah / Ganti Manual */}
                <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                  <label className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{playableUrl ? 'Ganti Gambar' : 'Unggah Gambar'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleManualImageUpload(scene.id, e)}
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

              {/* Editor Superprompt */}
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

              {/* Peningkat Gaya Cepat */}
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

              {/* Aksi Bar Bawah */}
              <div className="pt-2 border-t border-[#1a1d2c] flex items-center justify-between text-xs">
                <button
                  onClick={() => queueEngine.processSceneParallel(scene.id)}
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

      {/* Modal Pratinjau Gambar Penuh */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="max-w-4xl w-full bg-[#10121b] border border-[#252a3c] rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1f2230]">
              <div className="text-xs font-bold text-white truncate">{previewModal.title}</div>
              <button
                onClick={() => setPreviewModal(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[78vh] overflow-hidden">
              <img src={previewModal.url} alt={previewModal.title} className="max-h-[78vh] w-auto object-contain" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
