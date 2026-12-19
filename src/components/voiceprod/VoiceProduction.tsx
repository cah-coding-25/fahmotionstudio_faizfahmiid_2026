import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Project, Scene, Asset, ExtensionStatus } from '../../types';
import {
  Mic2,
  Play,
  Pause,
  Upload,
  RefreshCw,
  ExternalLink,
  Clock,
  Sparkles,
  Puzzle,
  FolderOpen,
  CheckCircle2,
  X,
  Volume2,
  Scissors,
} from 'lucide-react';
import { SyncEngine } from '../../services/syncEngine';
import { queueEngine } from '../../services/queueEngine';
import { storage } from '../../services/storage';
import { extensionBridge } from '../../services/extensionBridge';
import {
  importMediaFolderToProject,
  readBlobAsDataUrl,
  resolveAssetPlayableUrl,
} from '../../services/folderImporter';
import { BatchNarrationPanel } from '../audio/BatchNarrationPanel';

interface VoiceProductionProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  extensionStatus: ExtensionStatus;
  setActiveTab: (tab: string) => void;
}

export const VoiceProduction: React.FC<VoiceProductionProps> = ({
  project,
  onUpdateProject,
  extensionStatus,
  setActiveTab,
}) => {
  const [audioAssets, setAudioAssets] = useState<Asset[]>([]);
  const [playingSceneId, setPlayingSceneId] = useState<string | null>(null);
  const [selectedVoice, setSelectedVoice] = useState('Journey (Narator Dokumenter Otoritatif)');
  const [notice, setNotice] = useState<string | null>(null);
  const [isImportingFolder, setIsImportingFolder] = useState(false);
  const [showBatchPanel, setShowBatchPanel] = useState(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlsRef = useRef<Map<string, string>>(new Map());

  const loadAudioAssets = useCallback(async () => {
    const list = await storage.getAssetsByProjectId(project.id);
    setAudioAssets(list.filter((a) => a.type === 'audio' || a.type === 'music'));
  }, [project.id]);

  useEffect(() => {
    loadAudioAssets();
  }, [loadAudioAssets, project.scenes]);

  useEffect(() => {
    const unsub = extensionBridge.onAssetCollected((payload) => {
      if (payload?.type === 'audio') {
        setTimeout(() => loadAudioAssets(), 250);
      }
    });
    return () => unsub();
  }, [loadAudioAssets]);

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

  const getSceneAudioAsset = (sceneId: string, audioAssetId?: string): Asset | undefined => {
    if (audioAssetId) {
      const exact = audioAssets.find((a) => a.id === audioAssetId);
      if (exact) return exact;
    }
    const matching = audioAssets.filter((a) => a.sceneId === sceneId && a.type === 'audio');
    return matching[matching.length - 1];
  };

  const voices = [
    'Journey (Narator Dokumenter Otoritatif)',
    'Puck (Narator Sinematik Dinamis)',
    'Charon (Suara Berat & Berwibawa)',
    'Aoede (Artikulasi Alami Elegan)',
    'Kore (Modern & Jernih)',
  ];

  const handleManualAudioUpload = async (sceneId: string, e: React.ChangeEvent<HTMLInputElement>) => {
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

      await loadAudioAssets();
      onUpdateProject(synchronized);
      setNotice(`Audio "${file.name}" (${duration}d) berhasil diunggah & disinkronkan.`);
    } catch (err: any) {
      console.error('Pengukuran durasi audio gagal:', err);
      setNotice(`Gagal memproses file audio: ${err?.message || 'Format tidak didukung'}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleFolderAudioImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsImportingFolder(true);
    try {
      const res = await importMediaFolderToProject({
        files,
        mediaType: 'audio',
        project,
      });
      await loadAudioAssets();
      onUpdateProject(res.updatedProject);
      if (res.importedCount > 0) {
        setNotice(
          `Berhasil mengunggah ${res.importedCount} audio dari folder "${res.folderName}" ke website & menyinkronkan ${res.matchedSceneCount} adegan.`
        );
      } else {
        setNotice('Tidak ada file audio (.wav/.mp3/.ogg/.m4a) di folder yang dipilih.');
      }
    } catch (err: any) {
      setNotice(`Gagal mengimpor folder audio: ${err?.message || 'Kesalahan tidak diketahui'}`);
    } finally {
      setIsImportingFolder(false);
      e.target.value = '';
    }
  };

  const handleSynthesizeAll = async () => {
    queueEngine.setProject(project);
    const res = await queueEngine.startQueue();
    if (!res.started && res.error) {
      setNotice(res.error);
    } else {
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

  const extAudioFolder = extensionStatus.folders?.audioFolder || 'FAH_Studio/audio';

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#1f2230]">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>Produksi Suara AI (Google AI Studio)</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Dengarkan suara narasi asli per adegan atau unggah seluruh file audio dari folder ekstensi ({extAudioFolder}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          <label className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer shadow-md shadow-emerald-950/30 transition-colors">
            <FolderOpen className="w-4 h-4" />
            <span>{isImportingFolder ? 'Mengunggah...' : 'Ambil Semua Audio dari Folder'}</span>
            <input
              type="file"
              multiple
              // @ts-expect-error webkitdirectory supported in Chromium/modern browsers
              webkitdirectory=""
              directory=""
              accept="audio/*"
              onChange={handleFolderAudioImport}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={() => setShowBatchPanel((v) => !v)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors ${
              showBatchPanel
                ? 'bg-indigo-600 text-white border-indigo-400/50'
                : 'bg-[#161824] hover:bg-[#1e2234] text-indigo-200 border-[#2b3048]'
            }`}
          >
            <Scissors className="w-4 h-4" />
            <span>{showBatchPanel ? 'Tutup Batch ≤1.500 Kar' : 'Manual Batch ≤1.500 Kar & Whisper'}</span>
          </button>

          <button
            onClick={handleSynthesizeAll}
            className="flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-md shadow-purple-950/40"
          >
            <Sparkles className="w-4 h-4" />
            <span>Sintesis Semua Suara</span>
          </button>
        </div>
      </div>

      {showBatchPanel && (
        <BatchNarrationPanel
          project={project}
          onUpdateProject={onUpdateProject}
          extensionStatus={extensionStatus}
          onNotice={(msg) => setNotice(msg)}
        />
      )}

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

      {/* Pemilih Persona Suara & Status Ekstensi */}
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
                <span>Koneksi Google AI Studio:</span>
                <span className={extensionStatus.aiStudioReady ? 'text-emerald-400 font-extrabold' : 'text-amber-400 font-semibold'}>
                  {extensionStatus.aiStudioReady ? 'Terhubung & Siap' : 'Menunggu Tab AI Studio TTS'}
                </span>
              </div>
              <div className="text-[11px] text-zinc-400 truncate">
                Folder Audio Target: <b className="text-white font-mono">{extAudioFolder}</b> · Format WAV/MP3
              </div>
            </div>
          </div>

          <button
            onClick={() => setActiveTab('extension')}
            className="px-3 py-1.5 rounded-lg bg-[#181a26] hover:bg-[#202334] text-xs font-semibold text-zinc-200 border border-[#2c3144] flex items-center gap-1.5 self-start sm:self-auto shrink-0"
          >
            <span>Info Ekstensi</span>
            <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
          </button>
        </div>
      </div>

      {/* Kartu Narasi Suara Per Adegan */}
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
                  <span className="font-mono text-zinc-400 flex items-center gap-1">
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

              {/* Teks Naskah */}
              <div className="p-3.5 rounded-lg bg-[#141624] border border-[#222638] text-zinc-200 text-xs leading-relaxed font-sans break-words">
                "{scene.narration}"
              </div>

              {/* Pemutar Audio Nyata */}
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
                  Berkas audio belum masuk — klik "Sintesis dengan AI Studio" atau "Ambil Semua Audio dari Folder".
                </div>
              )}

              {/* Bar Aksi Audio */}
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
                      onChange={(e) => handleManualAudioUpload(scene.id, e)}
                      className="hidden"
                    />
                  </label>
                </div>

                <button
                  onClick={() => queueEngine.processSceneParallel(scene.id)}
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
  );
};
