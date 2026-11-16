import React, { useState, useEffect, useRef } from 'react';
import { Project, JobStatus, ExtensionStatus } from '../../types';
import {
  Play,
  Pause,
  Square,
  RefreshCw,
  Image as ImageIcon,
  Volume2,
  ExternalLink,
  Terminal,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  FolderSync,
  Settings as SettingsIcon,
  Layers,
  Infinity as InfinityIcon,
} from 'lucide-react';
import { queueEngine, QueueProgressState } from '../../services/queueEngine';
import { extensionBridge } from '../../services/extensionBridge';
import { folderSyncService, FolderSyncStatus } from '../../services/folderSyncService';

interface QueueManagerProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  setActiveTab: (tab: string) => void;
}

export const QueueManager: React.FC<QueueManagerProps> = ({
  project,
  onUpdateProject,
  setActiveTab,
}) => {
  const [progressState, setProgressState] = useState<QueueProgressState>(
    queueEngine.getProgressState()
  );
  const [extStatus, setExtStatus] = useState<ExtensionStatus>(
    extensionBridge.getStatus()
  );
  const [folderStatus, setFolderStatus] = useState<FolderSyncStatus>(
    folderSyncService.getStatus()
  );
  const [queueError, setQueueError] = useState<string | null>(null);
  const [liveStepMessage, setLiveStepMessage] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState<boolean>(true);
  const [liveLogs, setLiveLogs] = useState<string[]>(() => queueEngine.getLogs());

  const onUpdateProjectRef = useRef(onUpdateProject);
  onUpdateProjectRef.current = onUpdateProject;

  const addLog = (msg: string) => {
    queueEngine.addLog(msg);
  };

  useEffect(() => {
    queueEngine.setProject(project);
    setProgressState(queueEngine.getProgressState());
  }, [project]);

  useEffect(() => {
    const unsubLogs = queueEngine.onLogsChange((logs) => {
      setLiveLogs(logs);
    });

    queueEngine.setUpdateListener((updatedProj, prog) => {
      onUpdateProjectRef.current(updatedProj);
      setProgressState(prog);
      if (prog.quotaPausedNotice) {
        setQueueError(null);
        setLiveStepMessage(null);
      } else if (prog.lastError) {
        setQueueError(prog.lastError);
        setLiveStepMessage(null);
      } else if (!prog.isRunning) {
        setLiveStepMessage(null);
      }
    });

    const unsubExt = extensionBridge.subscribe((status) => {
      setExtStatus(status);
      if (status.connected) {
        setQueueError((prev) =>
          prev && prev.includes('belum terhubung') ? null : prev
        );
      }
    });

    const unsubFolder = folderSyncService.subscribe((fs) => {
      setFolderStatus(fs);
    });

    const unsubFolderAsset = folderSyncService.onFolderAsset((ev) => {
      addLog(
        `Folder Lokal (${ev.type === 'audio' ? 'WAV' : 'Gambar'}): ${ev.filename} terbaca & diunggah otomatis ke Website.`
      );
    });

    const unsubProgress = extensionBridge.onJobProgress((ev) => {
      setLiveStepMessage(`[Adegan #${ev.sceneOrder || 1} • ${ev.step}/${ev.totalSteps}] ${ev.message}`);
    });

    const unsubQuota = extensionBridge.onQuotaExhausted(() => {
      setLiveStepMessage(null);
      setQueueError(null);
    });

    const unsubFailed = extensionBridge.onJobFailed((ev) => {
      setLiveStepMessage(null);
      if (ev.error === 'AI_STUDIO_QUOTA_EXCEEDED' || ev.quotaExceeded) {
        setQueueError(null);
        return;
      }
      setQueueError(ev.message);
      addLog(`GAGAL Adegan #${ev.sceneOrder || 1}: ${ev.message}`);
    });

    const unsubAsset = extensionBridge.onAssetCollected((payload) => {
      const jenis =
        payload.type === 'image'
          ? `Gambar Flow (${payload.resolution || '1K'})`
          : 'Audio AI Studio (WAV)';
      addLog(
        `Diterima real-time: ${jenis} — Adegan #${payload.sceneOrder || 1} (${payload.folderPath || 'Lokal'})`
      );
    });

    extensionBridge.ping();

    return () => {
      unsubLogs();
      unsubExt();
      unsubFolder();
      unsubFolderAsset();
      unsubProgress();
      unsubQuota();
      unsubFailed();
      unsubAsset();
    };
  }, []);

  const handleStartQueue = async () => {
    setQueueError(null);
    setLiveStepMessage('Memeriksa koneksi real-time ke ekstensi FAH MotionForge...');
    addLog('Memverifikasi koneksi real-time ke ekstensi FAH MotionForge...');
    const result = await queueEngine.startQueue();
    if (!result.started && result.error) {
      setLiveStepMessage(null);
      setQueueError(result.error);
      addLog(`DIBATALKAN: ${result.error}`);
    } else if (result.started) {
      setLiveStepMessage(null);
    }
  };

  const handlePauseQueue = () => {
    queueEngine.pauseQueue();
  };

  const handleResumeQueue = () => {
    setQueueError(null);
    queueEngine.resumeQueue();
  };

  const handleStopQueue = () => {
    setLiveStepMessage(null);
    queueEngine.stopQueue();
  };

  const handleToggleAutoChain = () => {
    const next = !progressState.autoChainEnabled;
    queueEngine.setAutoChainEnabled(next);
    setProgressState(queueEngine.getProgressState());
  };

  const handleRetryScene = async (sceneId: string) => {
    setQueueError(null);
    const sc = project.scenes.find((s) => s.id === sceneId);
    addLog(`Memverifikasi ekstensi & menjalankan Adegan #${sc?.order || 1}...`);
    const ok = await queueEngine.processSceneParallel(sceneId);
    if (!ok) {
      const latest = queueEngine.getProgressState();
      if (latest.lastError) {
        setQueueError(latest.lastError);
        addLog(`GAGAL: ${latest.lastError}`);
      }
    }
    setLiveStepMessage(null);
  };

  const handleCheckConnection = async () => {
    const res = await extensionBridge.ping();
    if (res.connected) {
      setQueueError(null);
      addLog(`Terhubung real-time ke FAH MotionForge v${res.version}.`);
    } else {
      addLog('Belum ada respons dari ekstensi. Periksa Link Website di popup ekstensi.');
    }
  };

  const handleResolutionChange = (res: '1K' | '2K') => {
    extensionBridge.setFlowResolution(res);
    addLog(`Resolusi unduhan Google Flow diatur ke ${res}.`);
  };

  const handleLinkWorkspaceFolder = async () => {
    const res = await folderSyncService.linkParentWorkspaceFolder();
    addLog(res.message);
  };

  const scenes = [...project.scenes].sort((a, b) => a.order - b.order);
  const completedCount = scenes.filter(
    (s) => s.imageStatus === 'complete' && s.audioStatus === 'complete'
  ).length;
  const overallPercentage =
    scenes.length > 0 ? Math.round((completedCount / scenes.length) * 100) : 0;
  const flowRes = extStatus.flowResolution || '1K';

  const getStatusLabel = (status: JobStatus, isImage?: boolean) => {
    switch (status) {
      case 'complete':
        return <span className="text-emerald-400 font-medium">Selesai</span>;
      case 'processing':
        return <span className="text-indigo-300 font-medium">Memproses Tab</span>;
      case 'downloading':
        return (
          <span className="text-purple-300 font-medium">
            {isImage ? `Unduh ${flowRes}` : 'Unduh WAV'}
          </span>
        );
      case 'validating':
        return (
          <span className="text-amber-300 font-medium">
            {isImage ? 'Menunggu Audio' : 'Validasi'}
          </span>
        );
      case 'failed':
        return <span className="text-rose-400 font-medium">Gagal</span>;
      case 'queued':
        return <span className="text-amber-300 font-medium">Antrean</span>;
      default:
        return <span className="text-zinc-500">Menunggu</span>;
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
      {/* Header & Kontrol Antrean */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#1d202e]">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Antrean Produksi</h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Komunikasi dua arah real-time wajib aktif: Audio AI Studio masuk dulu, lalu gambar Google Flow menyesuaikan durasi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              progressState.sessionLimitEnabled
                ? 'bg-purple-950/50 border-purple-500/40 text-purple-200 hover:bg-purple-900/50'
                : 'bg-[#151826] border-[#272b3d] text-zinc-300 hover:bg-[#1b1f30]'
            }`}
            title="Atur Batas Adegan per Sesi atau Mode Unlimited di Pengaturan"
          >
            {progressState.sessionLimitEnabled ? (
              <>
                <Layers className="w-3.5 h-3.5 text-purple-400" />
                <span>Sesi: Maks {progressState.scenesPerSession} Adegan</span>
              </>
            ) : (
              <>
                <InfinityIcon className="w-3.5 h-3.5 text-emerald-400" />
                <span>Mode: Unlimited</span>
              </>
            )}
            <SettingsIcon className="w-3 h-3 opacity-70" />
          </button>

          <button
            type="button"
            onClick={handleToggleAutoChain}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              progressState.autoChainEnabled
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                : 'bg-[#151826] border-[#272b3d] text-zinc-400'
            }`}
          >
            Auto-Lanjut: {progressState.autoChainEnabled ? 'AKTIF' : 'OFF'}
          </button>

          {!progressState.isRunning ? (
            <button
              onClick={handleStartQueue}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold transition-colors"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>
                {progressState.sessionLimitEnabled && completedCount < scenes.length
                  ? progressState.sessionReachedLimit
                    ? `Lanjutkan Sesi Berikutnya (${Math.min(progressState.scenesPerSession, scenes.length - completedCount)} Adegan)`
                    : completedCount > 0
                      ? `Lanjutkan Sesi (${Math.min(progressState.scenesPerSession, scenes.length - completedCount)} / ${scenes.length - completedCount} Sisa)`
                      : `Mulai Sesi (${Math.min(progressState.scenesPerSession, scenes.length)} dari ${scenes.length} Adegan)`
                  : completedCount > 0 && completedCount < scenes.length
                    ? `Lanjutkan Antrean (${scenes.length - completedCount} Sisa)`
                    : 'Mulai Antrean'}
              </span>
            </button>
          ) : progressState.isPaused ? (
            <button
              onClick={handleResumeQueue}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>Lanjutkan</span>
            </button>
          ) : (
            <button
              onClick={handlePauseQueue}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Jeda</span>
            </button>
          )}

          {progressState.isRunning && (
            <button
              onClick={handleStopQueue}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#191418] hover:bg-rose-950 text-rose-300 text-xs font-semibold border border-rose-900/40"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Hentikan</span>
            </button>
          )}
        </div>
      </div>

      {/* Info Batas Sesi Tercapai */}
      {!progressState.isRunning &&
        progressState.sessionReachedLimit &&
        completedCount < scenes.length && (
          <div className="p-3.5 rounded-xl bg-indigo-950/40 border border-indigo-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-bold text-indigo-200 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-indigo-400" />
                <span>
                  Batas Sesi Tercapai ({progressState.sessionProcessedCount}/{progressState.scenesPerSession} Adegan Sesi Ini Selesai)
                </span>
              </div>
              <p className="text-indigo-200/80 text-[11px]">
                Masih tersisa {scenes.length - completedCount} adegan yang belum diproses. Klik lanjutkan untuk menjalankan sesi berikutnya atau ubah ke Unlimited di Pengaturan.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="px-3 py-1.5 rounded-lg bg-[#151826] hover:bg-[#1e2236] text-zinc-200 border border-[#2b3048] font-medium"
              >
                Atur Batas / Unlimited
              </button>
              <button
                type="button"
                onClick={handleStartQueue}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
              >
                <Play className="w-3 h-3 fill-white" />
                <span>Lanjutkan Sesi Berikutnya</span>
              </button>
            </div>
          </div>
        )}

      {/* Peringatan Kuota Harian AI Studio Habis -> Berhenti Aman Tanpa Error */}
      {!progressState.isRunning && progressState.quotaPausedNotice && (
        <div className="p-3.5 rounded-xl bg-amber-950/35 border border-amber-500/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold text-amber-200">
                Kuota Harian Google AI Studio Habis — Antrean Berhenti Sementara (Aman Tanpa Error)
              </div>
              <div className="text-amber-200/85 text-[11px] leading-relaxed">
                {progressState.quotaPausedNotice} Progres adegan tetap tersimpan rapi; lanjutkan kapan saja setelah kuota reset atau ganti akun Google.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href="https://aistudio.google.com/generate-speech?model=gemini-3.8-flash-tts"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#151826] hover:bg-[#1e2236] text-amber-200 border border-amber-500/30 font-medium"
            >
              <span>Buka AI Studio</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={handleResumeQueue}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold"
            >
              <Play className="w-3 h-3 fill-zinc-950" />
              <span>Lanjutkan Antrean</span>
            </button>
          </div>
        </div>
      )}

      {/* Peringatan Jujur Jika Ekstensi Belum Terhubung atau Ada Error Real-Time */}
      {queueError && !progressState.quotaPausedNotice && (
        <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Antrean Membutuhkan Koneksi Real-Time Ekstensi</div>
              <div className="text-rose-300/90 mt-0.5">{queueError}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleCheckConnection}
              className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 border border-rose-400/30 font-medium"
            >
              Cek Koneksi
            </button>
            <button
              onClick={() => setActiveTab('extension')}
              className="px-3 py-1.5 rounded-lg bg-white text-zinc-900 font-semibold"
            >
              Buka Ekstensi
            </button>
          </div>
        </div>
      )}

      {/* Baris Koneksi Ekstensi & Resolusi Flow */}
      <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e] flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                extStatus.connected ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            <span className="font-semibold text-zinc-200">
              {extStatus.connected
                ? `FAH MotionForge v${extStatus.version || '1.4.0'} Terhubung Real-Time`
                : 'Ekstensi Belum Terhubung (Wajib Terhubung untuk Antrean)'}
            </span>
          </div>

          <span className="text-zinc-600 hidden sm:inline">|</span>

          <div className="flex items-center gap-1.5">
            <span className="text-zinc-400">Resolusi Flow:</span>
            <div className="inline-flex rounded-md bg-[#0a0b10] border border-[#1d202e] p-0.5">
              <button
                type="button"
                onClick={() => handleResolutionChange('1K')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  flowRes === '1K'
                    ? 'bg-purple-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                1K (Default)
              </button>
              <button
                type="button"
                onClick={() => handleResolutionChange('2K')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  flowRes === '2K'
                    ? 'bg-purple-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                2K
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCheckConnection}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#151826] hover:bg-[#1c2033] text-zinc-200 border border-[#24283d] font-medium transition-colors"
          >
            <RefreshCw className="w-3 h-3 text-purple-400" />
            <span>Sinkron Ulang</span>
          </button>

          <a
            href="https://aistudio.google.com/generate-speech?model=gemini-3.8-flash-tts"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#151826] hover:bg-[#1c2033] text-purple-300 border border-[#24283d] font-medium transition-colors"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>AI Studio TTS</span>
            <ExternalLink className="w-3 h-3 text-zinc-500" />
          </a>

          <a
            href="https://flow.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#151826] hover:bg-[#1c2033] text-indigo-300 border border-[#24283d] font-medium transition-colors"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Google Flow</span>
            <ExternalLink className="w-3 h-3 text-zinc-500" />
          </a>

          <button
            onClick={() => setActiveTab('extension')}
            className="px-2.5 py-1.5 rounded-lg bg-[#151826] hover:bg-[#1c2033] text-zinc-300 border border-[#24283d] font-medium transition-colors"
          >
            Atur Ekstensi
          </button>
        </div>
      </div>

      {/* Sinkronisasi Folder Lokal 3 Arah (Audio WAV & Gambar) */}
      <div className="px-3.5 py-2.5 rounded-xl bg-[#0d1018] border border-[#1d202e] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-zinc-300">
          <FolderSync className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-medium">Jalur Folder Lokal:</span>
          {folderStatus.audioFolderName || folderStatus.imageFolderName ? (
            <span className="text-emerald-300 font-mono text-[11px]">
              Audio ({folderStatus.audioFolderName || '—'}) · Gambar ({folderStatus.imageFolderName || '—'})
            </span>
          ) : (
            <span className="text-zinc-400 text-[11px]">
              Belum ditautkan — hubungkan folder FAH_Studio agar file .wav & gambar tersinkron langsung.
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(folderStatus.audioFolderName || folderStatus.imageFolderName) && (
            <button
              type="button"
              onClick={() => folderSyncService.scanNow()}
              className="px-2.5 py-1 rounded-lg bg-[#151826] hover:bg-[#1c2033] text-zinc-200 border border-[#24283d] text-[11px] font-medium"
            >
              Pindai Folder
            </button>
          )}
          <button
            type="button"
            onClick={handleLinkWorkspaceFolder}
            className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold"
          >
            {folderStatus.audioFolderName || folderStatus.imageFolderName
              ? 'Ganti Folder FAH_Studio'
              : 'Hubungkan Folder FAH_Studio'}
          </button>
        </div>
      </div>

      {/* Progres Langkah Real-Time dari Tab Google */}
      {liveStepMessage && (
        <div className="px-4 py-2.5 rounded-xl bg-purple-950/30 border border-purple-500/30 text-xs text-purple-200 font-medium">
          {liveStepMessage}
        </div>
      )}

      {/* Ringkasan 4 Metrik & Bar Progres */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="text-xs text-zinc-400">Total Adegan</div>
          <div className="text-xl font-bold text-white tabular-nums mt-0.5">{scenes.length}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="text-xs text-zinc-400">Selesai & Sinkron</div>
          <div className="text-xl font-bold text-emerald-400 tabular-nums mt-0.5">{completedCount}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="text-xs text-zinc-400">Sedang Diproses</div>
          <div className="text-xl font-bold text-indigo-300 tabular-nums mt-0.5">
            {progressState.activeAudioJobs + progressState.activeImageJobs}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="text-xs text-zinc-400">Gagal</div>
          <div className="text-xl font-bold text-rose-400 tabular-nums mt-0.5">
            {progressState.failedJobs}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-zinc-400 tabular-nums">
          <span>Progres Antrean</span>
          <span>
            {completedCount}/{scenes.length} adegan ({overallPercentage}%)
          </span>
        </div>
        <div className="w-full bg-[#151824] h-1.5 rounded-full overflow-hidden">
          <div
            className="bg-purple-500 h-full rounded-full transition-all duration-300"
            style={{ width: `${overallPercentage}%` }}
          />
        </div>
      </div>

      {/* Daftar Adegan Antrean (Urutan: Audio dulu -> Gambar menyesuaikan) */}
      <div className="rounded-xl bg-[#10121b] border border-[#1d202e] overflow-hidden">
        <div className="px-4 py-2.5 bg-[#131521] border-b border-[#1d202e] flex items-center justify-between text-xs font-medium text-zinc-400">
          <span>Daftar Antrean Adegan</span>
          <span className="hidden sm:inline">Urutan: 1. Audio TTS → 2. Gambar Flow → Sinkronisasi</span>
        </div>

        {scenes.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            Belum ada adegan dalam antrean.
          </div>
        ) : (
          <div className="divide-y divide-[#171a26]">
            {scenes.map((scene) => {
              const isFullyDone =
                scene.imageStatus === 'complete' && scene.audioStatus === 'complete';
              return (
                <div
                  key={scene.id}
                  className="px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs hover:bg-[#131521] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 max-w-md">
                    <span className="font-mono tabular-nums text-purple-400 font-semibold w-7 shrink-0">
                      #{String(scene.order).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-100 truncate">{scene.title}</div>
                      <div className="text-[11px] text-zinc-500 tabular-nums">
                        Target {scene.targetDuration}d · Audio:{' '}
                        {scene.actualAudioDuration ? `${scene.actualAudioDuration}d` : '—'}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-[11px] pl-10 md:pl-0">
                    <div>
                      <span className="text-zinc-500 mr-1.5">1. Audio:</span>
                      {getStatusLabel(scene.audioStatus, false)}
                    </div>
                    <div>
                      <span className="text-zinc-500 mr-1.5">2. Gambar:</span>
                      {getStatusLabel(scene.imageStatus, true)}
                    </div>
                    <div>
                      <span className="text-zinc-500 mr-1.5">Sinkron:</span>
                      {isFullyDone ? (
                        <span className="text-emerald-400 font-medium">Tersinkron</span>
                      ) : scene.audioStatus === 'complete' ? (
                        <span className="text-amber-300 font-medium">Menyesuaikan Gambar</span>
                      ) : (
                        <span className="text-zinc-500">Menunggu Audio</span>
                      )}
                    </div>
                  </div>

                  <div className="pl-10 md:pl-0 shrink-0">
                    <button
                      onClick={() => handleRetryScene(scene.id)}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#161824] hover:bg-[#1e2130] text-zinc-200 border border-[#272b3d] text-[11px] font-medium transition-colors"
                    >
                      <RefreshCw className="w-3 h-3 text-purple-400" />
                      <span>Jalankan</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Catatan Komunikasi Real-Time */}
      <div className="rounded-xl bg-[#0b0c12] border border-[#1d202e] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowLogs(!showLogs)}
          className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors"
        >
          <span className="flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-purple-400" />
            <span>Catatan Komunikasi Real-Time ({liveLogs.length})</span>
          </span>
          {showLogs ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showLogs && (
          <div className="px-4 pb-3 pt-1 border-t border-[#171a26] space-y-1 font-mono text-[11px] text-zinc-400 max-h-44 overflow-y-auto">
            {liveLogs.map((log, i) => (
              <div key={i} className="leading-relaxed">
                {log}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
