import React, { useState, useRef } from 'react';
import {
  Project,
  AspectRatio,
  Resolution,
  FPS,
  AudioProductionStrategy,
  QueueTargetMode,
  SubtitleWhisperModel,
} from '../../types';
import {
  Settings as SettingsIcon,
  Volume2,
  Film,
  HardDrive,
  RotateCcw,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  ShieldAlert,
  Unplug,
  X,
  Download,
  Upload,
  Database,
  ShieldCheck,
  ServerOff,
  Layers,
  Infinity as InfinityIcon,
  Minus,
  Plus,
  Scissors,
  Zap,
} from 'lucide-react';
import { storage } from '../../services/storage';
import { queueEngine } from '../../services/queueEngine';
import { WHISPER_LANGUAGES, WHISPER_MODELS } from '../../services/subtitleEngine';

interface SettingsViewProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  onFactoryReset: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  project,
  onUpdateProject,
  onFactoryReset,
}) => {
  const bgMusic = project.bgMusic;

  // Modal State
  const [showResetModal, setShowResetModal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'info'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExportCurrentProject = async () => {
    try {
      const jsonStr = await storage.exportProjectJSON(project.id);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `FAH_MOTIONFORGE_PROYEK_${project.title.replace(/[^a-zA-Z0-9_-]/g, '_')}_cadangan.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotification({
        type: 'success',
        text: `Cadangan proyek "${project.title}" berhasil diunduh ke komputer/HP Anda!`,
      });
    } catch (err: any) {
      console.error(err);
      setNotification({ type: 'info', text: 'Gagal mengekspor berkas cadangan: ' + err.message });
    }
  };

  const handleExportAllProjects = async () => {
    try {
      const jsonStr = await storage.exportAllDataJSON();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `FAH_MOTIONFORGE_SEMUA_PROYEK_${new Date().toISOString().slice(0, 10)}_cadangan.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotification({
        type: 'success',
        text: 'Cadangan penuh seluruh proyek berhasil diekspor ke format JSON!',
      });
    } catch (err: any) {
      console.error(err);
      setNotification({ type: 'info', text: 'Gagal mengekspor seluruh proyek: ' + err.message });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const importedProj = await storage.importProjectJSON(text);
      onUpdateProject(importedProj);
      setNotification({
        type: 'success',
        text: `Proyek "${importedProj.title}" (${importedProj.scenes.length} adegan urut) berhasil dipulihkan dan siap diedit / dirender ulang!`,
      });
    } catch (err: any) {
      console.error(err);
      setNotification({ type: 'info', text: 'Gagal memulihkan cadangan: ' + err.message });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleUpdateBgMusic = (updates: Partial<typeof bgMusic>) => {
    onUpdateProject({
      ...project,
      bgMusic: {
        ...project.bgMusic,
        ...updates,
      },
    });
  };

  const sessionLimitEnabled = Boolean(project.productionSettings?.sessionLimitEnabled);
  const scenesPerSession = Math.max(
    1,
    Math.floor(Number(project.productionSettings?.scenesPerSession) || 10)
  );
  const audioStrategy: AudioProductionStrategy =
    project.productionSettings?.audioStrategy || 'batch-whisper';
  const queueTargetMode: QueueTargetMode =
    project.productionSettings?.queueTargetMode || 'both';
  const batchNarrationFormat: 'paragraph' | 'lines' =
    project.productionSettings?.batchNarrationFormat || 'paragraph';
  const whisperModel: SubtitleWhisperModel =
    project.productionSettings?.whisperModel || 'Xenova/whisper-base';
  const whisperLanguage: string =
    project.productionSettings?.whisperLanguage || 'id';

  const handleUpdateProductionSettings = (updates: {
    sessionLimitEnabled?: boolean;
    scenesPerSession?: number;
    audioStrategy?: AudioProductionStrategy;
    queueTargetMode?: QueueTargetMode;
    batchNarrationFormat?: 'paragraph' | 'lines';
    whisperModel?: SubtitleWhisperModel;
    whisperLanguage?: string;
  }) => {
    const nextEnabled =
      updates.sessionLimitEnabled !== undefined
        ? Boolean(updates.sessionLimitEnabled)
        : sessionLimitEnabled;
    const rawCount =
      updates.scenesPerSession !== undefined
        ? updates.scenesPerSession
        : scenesPerSession;
    const nextCount = Math.max(1, Math.floor(Number(rawCount) || 1));
    const nextStrategy = updates.audioStrategy ?? audioStrategy;
    const nextTargetMode = updates.queueTargetMode ?? queueTargetMode;

    if (updates.audioStrategy) {
      queueEngine.setAudioStrategy(updates.audioStrategy);
    }
    if (updates.queueTargetMode) {
      queueEngine.setExecutionMode(updates.queueTargetMode);
    }

    onUpdateProject({
      ...project,
      productionSettings: {
        sessionLimitEnabled: nextEnabled,
        scenesPerSession: nextCount,
        audioStrategy: nextStrategy,
        queueTargetMode: nextTargetMode,
        batchNarrationFormat: updates.batchNarrationFormat ?? batchNarrationFormat,
        whisperModel: updates.whisperModel ?? whisperModel,
        whisperLanguage: updates.whisperLanguage ?? whisperLanguage,
      },
    });
  };

  const executeFactoryReset = async () => {
    setIsProcessing(true);
    try {
      await onFactoryReset();
      setShowResetModal(false);
      setNotification({
        type: 'success',
        text: 'Reset Total berhasil! Seluruh antrean, teks naskah, adegan, media, subtitle, dan koneksi ekstensi sudah bersih total.',
      });
    } catch (err: any) {
      console.error('Reset error:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="pb-3 border-b-2 border-slate-700 light:border-[#0d0f17]">
        <h1 className="nb-display text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
          <span className="nb-fill-violet p-1.5 rounded-lg border-2 shadow-[2px_2px_0px_#ffe500]">
            <SettingsIcon className="w-5 h-5" />
          </span>
          <span>Pengaturan Proyek &amp; Studio</span>
        </h1>
        <p className="text-xs text-zinc-400 mt-1 font-medium">
          Atur parameter default global, dinamika audio ducking, penyimpanan IndexedDB, serta tindakan reset total dan pembersihan proyek.
        </p>
      </div>

      {/* Notifikasi Status */}
      {notification && (
        <div className="nb-card-lime p-4 bg-emerald-950/40 text-lime-300 light:text-emerald-800 text-xs font-bold flex items-center justify-between gap-2 animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notification.text}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="nb-btn p-1 bg-[#151828] text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Zona 0A: Strategi Antrean Narasi & Gambar Awal (Ikut Pengaturan Awal Saat Mulai Antrean) */}
      <div className="nb-card-cyan p-5 bg-[#0f111a] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b-2 border-[#1c2030] light:border-[#0d0f17]">
          <div>
            <div className="text-xs font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
              <Zap className="w-4 h-4 text-lime-400 light:text-emerald-700" />
              <span>Pengaturan Awal Antrean: Narasi Gabungan &amp; Gambar Flow</span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-1 font-medium">
              Menentukan cara kerja otomatis saat Anda menekan tombol <b>Mulai Antrean</b> (1 aksi terpadu).
            </p>
          </div>
          <span
            className={`self-start sm:self-auto px-3 py-1 rounded-md text-[11px] font-extrabold border-2 ${
              audioStrategy === 'batch-whisper'
                ? 'nb-fill-lime'
                : 'nb-fill-yellow'
            }`}
          >
            {audioStrategy === 'batch-whisper'
              ? 'Gabung ≤1.500 Kar + Whisper (Paralel)'
              : 'Sendiri-Sendiri (Saling Tunggu)'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleUpdateProductionSettings({ audioStrategy: 'batch-whisper' })}
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              audioStrategy === 'batch-whisper'
                ? 'bg-emerald-950/25 border-emerald-500/60 ring-1 ring-emerald-500/30'
                : 'bg-[#141724] border-[#23273a] hover:border-[#343b57]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-emerald-400" />
                <span>Gabung Narasi ≤1.500 Kar + Whisper (Paralel)</span>
              </span>
              {audioStrategy === 'batch-whisper' && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-600 text-white">
                  AKTIF
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Saat <b>Mulai Antrean</b> ditekan: teks panjang narasi gabungan (maks 1.500 kar/batch) langsung dikirim ke Google AI Studio, diunduh &amp; dipotong otomatis per adegan oleh Whisper gratis <b>bersamaan paralel</b> sementara Google Flow terus membuat gambar hingga selesai.
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleUpdateProductionSettings({ audioStrategy: 'per-scene' })}
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              audioStrategy === 'per-scene'
                ? 'bg-purple-950/30 border-purple-500/60 ring-1 ring-purple-500/30'
                : 'bg-[#141724] border-[#23273a] hover:border-[#343b57]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-purple-400" />
                <span>Sendiri-Sendiri Per Adegan (Saling Tunggu)</span>
              </span>
              {audioStrategy === 'per-scene' && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-purple-600 text-white">
                  AKTIF
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Aturan klasik per adegan: Audio AI Studio dibuat satu per satu terlebih dahulu hingga masuk, lalu Gambar Google Flow menunggu &amp; menyesuaikan durasi audio adegan demi adegan.
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1 text-xs">
          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Target Antrean</label>
            <select
              value={queueTargetMode}
              onChange={(e) =>
                handleUpdateProductionSettings({
                  queueTargetMode: e.target.value as QueueTargetMode,
                })
              }
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none focus:border-purple-500 text-xs"
            >
              <option value="both">Semua (Audio + Gambar)</option>
              <option value="images-only">Gambar Saja (Flow)</option>
              <option value="audio-only">Audio Saja (AI Studio)</option>
            </select>
          </div>
          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Format Gabung Narasi</label>
            <select
              value={batchNarrationFormat}
              onChange={(e) =>
                handleUpdateProductionSettings({
                  batchNarrationFormat: e.target.value === 'lines' ? 'lines' : 'paragraph',
                })
              }
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none focus:border-purple-500 text-xs"
            >
              <option value="paragraph">Satu Paragraf Utuh</option>
              <option value="lines">Per Adegan / Baris Baru</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Model Whisper Gratis (Auto-Potong)</label>
            <select
              value={whisperModel}
              onChange={(e) =>
                handleUpdateProductionSettings({
                  whisperModel: e.target.value as SubtitleWhisperModel,
                })
              }
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none focus:border-purple-500 text-xs"
            >
              {WHISPER_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.sizeLabel})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Bahasa Transkripsi Whisper</label>
            <select
              value={whisperLanguage}
              onChange={(e) =>
                handleUpdateProductionSettings({
                  whisperLanguage: e.target.value,
                })
              }
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none focus:border-purple-500 text-xs"
            >
              {WHISPER_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Zona 0: Kontrol Sesi Produksi & Batas Adegan Antrean (Unlimited / Custom) */}
      <div className="p-5 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#1c2030]">
          <div>
            <div className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <Layers className="w-4 h-4 text-purple-400" />
              <span>Kontrol Sesi Produksi &amp; Batas Adegan Antrean</span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Atur jumlah adegan yang diproses per sesi antrean secara fleksibel, atau matikan untuk mode Unlimited (semua adegan langsung).
            </p>
          </div>

          <span
            className={`self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border ${
              sessionLimitEnabled
                ? 'bg-purple-950/60 border-purple-500/40 text-purple-200'
                : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
            }`}
          >
            {sessionLimitEnabled ? (
              <>
                <Layers className="w-3.5 h-3.5 text-purple-400" />
                <span>Mode Sesi: Maks {scenesPerSession} Adegan / Sesi</span>
              </>
            ) : (
              <>
                <InfinityIcon className="w-3.5 h-3.5 text-emerald-400" />
                <span>Mode Aktif: UNLIMITED (Semua Adegan)</span>
              </>
            )}
          </span>
        </div>

        {/* Saklar Aktif / Mati Pembatasan per Sesi */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-[#141724] border border-[#23273a]">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-white">
              Batasi Jumlah Adegan per Sesi Antrean
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              {sessionLimitEnabled
                ? `Antrean akan memproses maksimal ${scenesPerSession} adegan dalam 1 sesi lalu berhenti aman menunggu konfirmasi "Lanjutkan Sesi Berikutnya".`
                : 'Nonaktif (Unlimited) — Antrean langsung memproses seluruh adegan (20, 50, 100+) dari awal hingga selesai tanpa jeda sesi.'}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={sessionLimitEnabled}
            onClick={() =>
              handleUpdateProductionSettings({ sessionLimitEnabled: !sessionLimitEnabled })
            }
            className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
              sessionLimitEnabled
                ? 'bg-purple-600 border-purple-400'
                : 'bg-zinc-800 border-zinc-600'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                sessionLimitEnabled ? 'translate-x-7' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Pengaturan Angka Kustom per Sesi */}
        <div
          className={`p-4 rounded-xl border transition-all space-y-3 ${
            sessionLimitEnabled
              ? 'bg-[#121420] border-purple-500/30'
              : 'bg-[#0c0e15] border-[#1c2030] opacity-65'
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <label className="text-xs font-bold text-zinc-200 block">
                Jumlah Adegan per Sesi (Kustom)
              </label>
              <span className="text-[11px] text-zinc-500">
                Ketik angka berapapun (minimal 1) atau pilih cepat. Klik angka untuk langsung mengaktifkan batas sesi.
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleUpdateProductionSettings({
                    sessionLimitEnabled: true,
                    scenesPerSession: Math.max(1, scenesPerSession - 1),
                  })
                }
                className="p-2 rounded-lg bg-[#161928] hover:bg-[#1f2438] border border-[#2a2f45] text-zinc-200 transition-colors"
                title="Kurangi 1 adegan"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>

              <input
                type="number"
                min={1}
                step={1}
                value={scenesPerSession}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  handleUpdateProductionSettings({
                    sessionLimitEnabled: true,
                    scenesPerSession: isNaN(val) ? 1 : Math.max(1, val),
                  });
                }}
                className="w-24 px-3 py-1.5 rounded-lg bg-[#090a0f] border border-[#2d324a] text-center font-mono text-sm font-bold text-white outline-none focus:border-purple-500"
              />

              <button
                type="button"
                onClick={() =>
                  handleUpdateProductionSettings({
                    sessionLimitEnabled: true,
                    scenesPerSession: scenesPerSession + 1,
                  })
                }
                className="p-2 rounded-lg bg-[#161928] hover:bg-[#1f2438] border border-[#2a2f45] text-zinc-200 transition-colors"
                title="Tambah 1 adegan"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>

              <span className="text-xs text-zinc-400 font-medium pl-1">adegan / sesi</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1e2234] text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-zinc-500 mr-1">Pilihan Cepat:</span>
              {[5, 10, 15, 20, 30, 50].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    handleUpdateProductionSettings({
                      sessionLimitEnabled: true,
                      scenesPerSession: preset,
                    })
                  }
                  className={`px-2.5 py-1 rounded-md font-mono font-semibold border transition-colors ${
                    sessionLimitEnabled && scenesPerSession === preset
                      ? 'bg-purple-600 border-purple-400 text-white'
                      : 'bg-[#161926] border-[#262b40] text-zinc-300 hover:border-purple-500/50'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  handleUpdateProductionSettings({ sessionLimitEnabled: false })
                }
                className={`px-2.5 py-1 rounded-md font-semibold border transition-colors ${
                  !sessionLimitEnabled
                    ? 'bg-emerald-600 border-emerald-400 text-white'
                    : 'bg-[#161926] border-[#262b40] text-emerald-300 hover:border-emerald-500/50'
                }`}
              >
                Unlimited (Matikan Batas)
              </button>
            </div>

            {project.scenes.length > 0 && (
              <span className="text-zinc-400">
                Proyek ini: <b className="text-white">{project.scenes.length} adegan</b>{' '}
                {sessionLimitEnabled
                  ? `(${Math.ceil(project.scenes.length / scenesPerSession)} sesi produksi)`
                  : '(1 sesi penuh tanpa batas)'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Zona 1: Audio Ducking & BGM Card */}
      <div className="p-5 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 shadow-xl">
        <div className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-purple-400" />
          <span>Parameter Audio Ducking & Pencampuran Musik Latar</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-zinc-300 font-semibold">Volume Musik Latar:</span>
              <span className="font-mono text-purple-400 font-bold">{Math.round((bgMusic.volume || 0.2) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={bgMusic.volume || 0.2}
              onChange={(e) => handleUpdateBgMusic({ volume: parseFloat(e.target.value) })}
              className="w-full accent-purple-500 cursor-pointer"
            />
            <p className="text-[10px] text-zinc-500">Tingkat kekuatan musik latar dasar saat tidak ada suara narasi.</p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-zinc-300 font-semibold">Tingkat Ducking Narasi:</span>
              <span className="font-mono text-purple-400 font-bold">{Math.round((bgMusic.ducking || 0.3) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={0.8}
              step={0.05}
              value={bgMusic.ducking || 0.3}
              onChange={(e) => handleUpdateBgMusic({ ducking: parseFloat(e.target.value) })}
              className="w-full accent-purple-500 cursor-pointer"
            />
            <p className="text-[10px] text-zinc-500">Berapa banyak musik latar diturunkan otomatis saat ada dialog vokal narasi aktif.</p>
          </div>
        </div>
      </div>

      {/* Zona 2: Video & Canvas Configuration */}
      <div className="p-5 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 shadow-xl">
        <div className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
          <Film className="w-4 h-4 text-indigo-400" />
          <span>Arsitektur Kanvas Video Bawaan</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Rasio Aspek Layar</label>
            <select
              value={project.aspectRatio}
              onChange={(e) => onUpdateProject({ ...project, aspectRatio: e.target.value as AspectRatio })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none focus:border-purple-500 text-xs"
            >
              <option value="16:9">16:9 Lanskap (1920x1080 - YouTube / PC)</option>
              <option value="9:16">9:16 Vertikal (1080x1920 - Shorts / Reels)</option>
              <option value="1:1">1:1 Persegi (1080x1080 - Feed)</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Resolusi Output</label>
            <select
              value={project.resolution}
              onChange={(e) => onUpdateProject({ ...project, resolution: e.target.value as Resolution })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none focus:border-purple-500 text-xs"
            >
              <option value="720p">720p HD</option>
              <option value="1080p">1080p Full HD</option>
              <option value="4k">4K Ultra HD</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Kecepatan Bingkai (FPS)</label>
            <select
              value={project.fps}
              onChange={(e) => onUpdateProject({ ...project, fps: Number(e.target.value) as FPS })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none focus:border-purple-500 text-xs"
            >
              <option value={24}>24 FPS (Sinematik)</option>
              <option value={30}>30 FPS (Standar Video)</option>
              <option value={60}>60 FPS (Ultra Halus)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Zona 3: Arsitektur Penyimpanan Lokal & Cadangan Data */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#1f2230] pb-3">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-emerald-400" />
              <span>Penyimpanan Lokal Persisten (IndexedDB Sandbox)</span>
            </div>
            <p className="text-xs text-zinc-400">
              Data Anda tersimpan di memori lokal peramban perangkat ini. Tidak hilang saat di-refresh atau tab ditutup.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/70 border border-emerald-700/50 text-[11px] font-bold text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Aman dari Refresh</span>
            </span>
          </div>
        </div>

        {/* Indikator Fitur & Isolasi Multi-Pengguna */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-[#141724] border border-[#23273a] space-y-1">
            <div className="font-bold text-white flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-purple-400" />
              <span>IndexedDB Sandboxed</span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Basis data biner <code className="text-purple-300">fah_ai_video_studio_db</code> menyimpan adegan, prompt, dan media tanpa batasan kuota sempit.
            </p>
          </div>

          <div className="p-3 rounded-xl bg-[#141724] border border-[#23273a] space-y-1">
            <div className="font-bold text-white flex items-center gap-1.5">
              <ServerOff className="w-3.5 h-3.5 text-blue-400" />
              <span>1 Link untuk Siapa Saja</span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Tautan publik aman dibagikan. Setiap perangkat/pengguna memiliki ruang penyimpanan lokal pribadi masing-masing (tanpa campur data).
            </p>
          </div>

          <div className="p-3 rounded-xl bg-[#141724] border border-[#23273a] space-y-1">
            <div className="font-bold text-white flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
              <span>Pemulihan Otomatis</span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Saat halaman di-reload, proyek aktif dan tab terakhir langsung dipulihkan secara instan tanpa perlu memuat ulang dari awal.
            </p>
          </div>
        </div>

        {/* Tombol Cadangkan & Pulihkan Berkas JSON */}
        <div className="pt-2 border-t border-[#1f2230] flex flex-wrap gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />

          <button
            onClick={handleExportCurrentProject}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/40 text-purple-300 text-xs font-bold transition-all hover:scale-[1.01] active:scale-95"
            title="Unduh seluruh struktur proyek yang sedang aktif ke berkas .json"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Cadangkan Proyek Aktif (.JSON)</span>
          </button>

          <button
            onClick={handleExportAllProjects}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 text-xs font-bold transition-all hover:scale-[1.01] active:scale-95"
            title="Unduh seluruh proyek yang tersimpan di IndexedDB ke satu berkas .json"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Cadangkan Semua Proyek (.JSON)</span>
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold transition-all hover:scale-[1.01] active:scale-95"
            title="Pulihkan proyek dari berkas .json cadangan Anda"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Pulihkan Proyek dari Cadangan (.JSON)</span>
          </button>
        </div>
      </div>

      {/* Zona 4: Tindakan Kritis — Reset Total Pabrik */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[#140e14] border border-red-900/40 space-y-5 shadow-2xl">
        <div className="border-b border-red-950/60 pb-3">
          <div className="text-xs font-bold text-red-400 uppercase tracking-wider flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-400" />
            <span>Zona Tindakan Kritis & Pembersihan Data</span>
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Gunakan opsi di bawah ini untuk mengosongkan seluruh antrean, teks naskah, adegan, subtitle, media, dan memutus koneksi ekstensi hingga bersih total.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4">
          {/* Kartu: Tombol Reset Total Pabrik & Putus Koneksi Ekstensi */}
          <div className="p-4 rounded-xl bg-[#0f0a10] border border-red-900/30 flex flex-col justify-between space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-300">
                <RotateCcw className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Reset Total & Kosongkan Semua Data</span>
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Menghapus bersih <b>seluruh antrean produksi, teks naskah, daftar adegan, subtitle, seluruh media biner (gambar/suara) di IndexedDB</b>, dan <b>memutuskan/mereset status koneksi ke ekstensi</b> FAH MotionForge agar website kembali kosong bersih.
              </p>
            </div>

            <button
              onClick={() => setShowResetModal(true)}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-red-700 to-rose-700 hover:from-red-600 hover:to-rose-600 text-white text-xs font-bold shadow-lg shadow-red-950/40 transition-all hover:scale-[1.01] active:scale-95"
            >
              <Unplug className="w-3.5 h-3.5" />
              <span>Reset Total & Putus Ekstensi</span>
            </button>
          </div>
        </div>
      </div>

      {/* Modal Konfirmasi 1: Reset Total Pabrik */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-[#120d14] border border-red-700/60 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-red-400">
              <div className="p-2.5 rounded-xl bg-red-950/80 border border-red-800/50">
                <AlertTriangle className="w-6 h-6 text-red-400" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-white">Konfirmasi Reset Total Pabrik</h3>
                <p className="text-[11px] text-red-300">Tindakan ini tidak dapat dibatalkan</p>
              </div>
            </div>

            <div className="text-xs text-zinc-300 space-y-2 leading-relaxed bg-[#0b080d] p-3.5 rounded-xl border border-red-950/80">
              <p>
                Anda akan melakukan reset total yang mencakup:
              </p>
              <ul className="list-disc list-inside space-y-1 text-zinc-400 text-[11px]">
                <li>Mengosongkan seluruh antrean produksi, teks naskah, adegan, dan subtitle.</li>
                <li>Menghapus semua file dan aset media biner (gambar Flow & suara AI Studio) di IndexedDB.</li>
                <li>Mengembalikan ruang kerja menjadi kosong bersih tanpa sisa data.</li>
                <li><b>Memutus dan mereset status koneksi bridge ekstensi peramban.</b></li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                disabled={isProcessing}
                onClick={() => setShowResetModal(false)}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold transition-colors"
              >
                Batal
              </button>
              <button
                disabled={isProcessing}
                onClick={executeFactoryReset}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold shadow-lg shadow-red-950/60 flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {isProcessing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Mereset...</span>
                  </>
                ) : (
                  <>
                    <Unplug className="w-3.5 h-3.5" />
                    <span>Ya, Reset Total Sekarang</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
