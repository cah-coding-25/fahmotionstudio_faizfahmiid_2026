import React, { useState, useEffect, useRef } from 'react';
import { Project, JobStatus, ExtensionStatus } from '../../types';
import {
  Play,
  Pause,
  Square,
  RefreshCw,
  Image as ImageIcon,
  ExternalLink,
  Terminal,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  FolderSync,
  Settings as SettingsIcon,
  Layers,
  Infinity as InfinityIcon,
  Scissors,
  Volume2,
  Upload,
} from 'lucide-react';
import { queueEngine, QueueProgressState, BatchAudioQueueItem } from '../../services/queueEngine';
import { extensionBridge } from '../../services/extensionBridge';
import { folderSyncService, FolderSyncStatus } from '../../services/folderSyncService';
import {
  buildNarrationBatches,
  MAX_AI_STUDIO_NARRATION_CHARS,
} from '../../services/batchNarrationService';

type BatteryTone = 'cyan' | 'yellow' | 'orange' | 'lime' | 'pink' | 'violet' | 'rainbow';

const BATTERY_CELL_TONES: Record<Exclude<BatteryTone, 'rainbow'>, string> = {
  cyan: 'bg-[#00e5ff]',
  yellow: 'bg-[#ffe500]',
  orange: 'bg-[#ff6b2b]',
  lime: 'bg-[#a3e635]',
  pink: 'bg-[#ff3d8b]',
  violet: 'bg-[#8b5cf6]',
};

const RAINBOW_CELL_PALETTE = [
  'bg-[#ff3d8b]',
  'bg-[#ff6b2b]',
  'bg-[#ffe500]',
  'bg-[#a3e635]',
  'bg-[#00e5ff]',
  'bg-[#8b5cf6]',
];

const BrutalBatteryBar: React.FC<{
  percent: number;
  tone?: BatteryTone;
  isActive?: boolean;
  cells?: number;
  size?: 'sm' | 'md';
}> = ({ percent, tone = 'cyan', isActive = false, cells = 18, size = 'md' }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filledCount = clamped === 0 ? 0 : Math.max(1, Math.round((clamped / 100) * cells));
  const activePulseIndex =
    isActive && clamped < 100 ? Math.min(cells - 1, filledCount > 0 ? filledCount : 0) : -1;
  const heightCls = size === 'sm' ? 'h-4' : 'h-5';

  return (
    <div
      className="flex items-center w-full select-none"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="flex-1 flex items-center gap-1 p-1 bg-[#0b0e1a] light:bg-white border-2 border-slate-300 light:border-[#0d0f17] rounded-[4px] shadow-[3px_3px_0px_#000000] light:shadow-[3px_3px_0px_#0d0f17]">
        {Array.from({ length: cells }).map((_, idx) => {
          const isFilled = idx < filledCount;
          const isPulseCell = idx === activePulseIndex;
          let fillClass = 'bg-[#1a2038] light:bg-[#f1f5f9]';
          if (isFilled || isPulseCell) {
            if (tone === 'rainbow') {
              fillClass = RAINBOW_CELL_PALETTE[Math.floor((idx / cells) * RAINBOW_CELL_PALETTE.length)];
            } else {
              fillClass = BATTERY_CELL_TONES[tone];
            }
          }
          return (
            <div
              key={idx}
              className={`flex-1 ${heightCls} border-[1.5px] border-[#090b10] rounded-[2px] transition-colors duration-200 ${fillClass} ${
                isPulseCell ? 'nb-battery-cell-charging ring-1 ring-white/80 light:ring-[#0d0f17]' : ''
              }`}
            />
          );
        })}
      </div>
      {/* Terminal Kutub Baterai Neo-Brutalis */}
      <div
        aria-hidden="true"
        className={`${
          size === 'sm' ? 'h-3 w-1.5' : 'h-4 w-2'
        } bg-slate-300 light:bg-[#0d0f17] border-y-2 border-r-2 border-[#090b10] rounded-r-[2px] shrink-0`}
      />
    </div>
  );
};

const BrutalSceneConveyor: React.FC<{
  percent: number;
  completedCount: number;
  totalCount: number;
  isActive?: boolean;
}> = ({ percent, completedCount, totalCount, isActive = false }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const blockCount = Math.max(8, Math.min(16, totalCount || 12));
  const filledBlocks = clamped === 0 ? 0 : Math.max(1, Math.round((clamped / 100) * blockCount));
  const headIndex = isActive && clamped < 100 ? Math.min(blockCount - 1, filledBlocks) : -1;

  return (
    <div
      className="w-full border-2 border-slate-300 light:border-[#0d0f17] rounded-[6px] bg-[#0b0e1a] light:bg-white shadow-[3px_3px_0px_#000000] light:shadow-[3px_3px_0px_#0d0f17] overflow-hidden select-none"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      {/* Rel Konveyor Bergaris Aktif */}
      <div
        className={`h-2 w-full border-b-2 border-[#090b10] ${
          isActive
            ? 'nb-cinema-stripes'
            : 'bg-gradient-to-r from-[#ff3d8b] via-[#ffe500] to-[#00e5ff]'
        }`}
      />
      <div className="p-1.5 flex items-center gap-1.5">
        {Array.from({ length: blockCount }).map((_, idx) => {
          const isDone = idx < filledBlocks;
          const isHead = idx === headIndex;
          const slotTone = isHead
            ? 'bg-[#ffe500] text-[#090b10] nb-conveyor-beat ring-1 ring-white light:ring-[#0d0f17]'
            : isDone
              ? `${RAINBOW_CELL_PALETTE[idx % RAINBOW_CELL_PALETTE.length]} text-[#090b10]`
              : 'bg-[#181e34] light:bg-[#f1f5f9] text-zinc-500 light:text-slate-500';
          return (
            <div
              key={idx}
              className={`flex-1 h-6 border-[1.5px] border-[#090b10] rounded-[3px] flex items-center justify-center font-mono text-[10px] font-black transition-colors duration-200 ${slotTone}`}
            >
              {blockCount === totalCount ? idx + 1 : isHead ? '▶' : isDone ? '✓' : '·'}
            </div>
          );
        })}
        <div className="px-2 h-6 bg-[#ffe500] text-[#090b10] border-[1.5px] border-[#090b10] rounded-[3px] flex items-center justify-center font-mono text-[10px] font-black tabular-nums shrink-0">
          {completedCount}/{totalCount}
        </div>
      </div>
    </div>
  );
};

type ProcessShapeKind =
  | 'audio-tts'
  | 'whisper'
  | 'cutting'
  | 'flow-process'
  | 'download'
  | 'validate'
  | 'complete'
  | 'failed'
  | 'queued'
  | 'idle';

const BrutalProcessBadge: React.FC<{
  kind: ProcessShapeKind;
  label: string;
}> = ({ kind, label }) => {
  const styleByKind: Record<ProcessShapeKind, string> = {
    'audio-tts':
      'bg-[#00e5ff] text-[#090b10] border-[#090b10] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]',
    whisper:
      'bg-[#ffe500] text-[#090b10] border-[#090b10] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]',
    cutting:
      'bg-[#ff6b2b] text-[#090b10] border-[#090b10] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]',
    'flow-process':
      'bg-[#7c3aed] text-white border-white/80 light:border-[#0d0f17] shadow-[2px_2px_0px_#00e5ff] light:shadow-[2px_2px_0px_#0d0f17]',
    download:
      'bg-[#ff3d8b] text-white border-white/80 light:border-[#0d0f17] shadow-[2px_2px_0px_#ffe500] light:shadow-[2px_2px_0px_#0d0f17]',
    validate:
      'bg-[#ffe500] text-[#090b10] border-[#090b10] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]',
    complete:
      'bg-[#a3e635] text-[#090b10] border-[#090b10] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]',
    failed:
      'bg-[#ff3d8b] text-white border-[#090b10] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]',
    queued:
      'bg-[#1e243d] text-yellow-300 border-yellow-400/70 light:bg-[#fef3c7] light:text-[#0d0f17] light:border-[#0d0f17]',
    idle:
      'bg-[#131728] text-zinc-400 border-slate-600 light:bg-white light:text-slate-600 light:border-[#0d0f17]',
  };

  const renderShape = () => {
    switch (kind) {
      case 'audio-tts':
        return (
          <span aria-hidden="true" className="inline-flex items-end gap-[2px] h-3 w-3 shrink-0">
            <span className="w-[3px] h-3 bg-[#090b10] nb-eq-bar-1" />
            <span className="w-[3px] h-3 bg-[#090b10] nb-eq-bar-2" />
            <span className="w-[3px] h-3 bg-[#090b10] nb-eq-bar-3" />
          </span>
        );
      case 'whisper':
      case 'flow-process':
        return (
          <span
            aria-hidden="true"
            className={`inline-block w-2.5 h-2.5 border-[1.5px] shrink-0 nb-geo-spin ${
              kind === 'whisper'
                ? 'bg-[#090b10] border-[#090b10]'
                : 'bg-[#ffe500] border-[#090b10]'
            }`}
          />
        );
      case 'cutting':
        return <Scissors aria-hidden="true" className="w-3 h-3 shrink-0 nb-snip-pulse" />;
      case 'download':
        return (
          <span aria-hidden="true" className="inline-flex flex-col items-center justify-center w-3 h-3 shrink-0">
            <span className="w-1.5 h-1.5 bg-current nb-dl-bounce" />
            <span className="w-2.5 h-[2px] bg-current mt-[1px]" />
          </span>
        );
      case 'validate':
        return (
          <span
            aria-hidden="true"
            className="inline-block w-2.5 h-2.5 bg-[#090b10] nb-battery-cell-charging shrink-0"
          />
        );
      case 'complete':
        return (
          <span
            aria-hidden="true"
            className="inline-flex items-center justify-center w-3 h-3 bg-[#090b10] text-[#a3e635] text-[8px] font-black leading-none shrink-0"
          >
            ✓
          </span>
        );
      case 'failed':
        return (
          <span
            aria-hidden="true"
            className="inline-flex items-center justify-center w-3 h-3 bg-[#090b10] text-[#ff3d8b] text-[8px] font-black leading-none shrink-0"
          >
            !
          </span>
        );
      case 'queued':
        return (
          <span
            aria-hidden="true"
            className="inline-block w-2 h-2 bg-current rotate-45 shrink-0"
          />
        );
      default:
        return (
          <span
            aria-hidden="true"
            className="inline-block w-2 h-2 border border-current shrink-0 opacity-75"
          />
        );
    }
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-1 border-2 rounded-[4px] text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap ${styleByKind[kind]}`}
    >
      {renderShape()}
      <span>{label}</span>
    </span>
  );
};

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

  const [isImportingBatchWav, setIsImportingBatchWav] = useState<boolean>(false);
  const batchFileInputRef = useRef<HTMLInputElement | null>(null);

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
      } else {
        if (prog.isRunning) {
          setQueueError(null);
        }
        if (!prog.isRunning) {
          setLiveStepMessage(null);
        }
      }
    });

    const unsubExt = extensionBridge.subscribe((status) => {
      setExtStatus(status);
      if (status.connected) {
        setQueueError((prev) =>
          prev && (prev.includes('belum terhubung') || prev.includes('terputus')) ? null : prev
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
      if (ev?.isBatch) return;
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
    const result = await queueEngine.startQueue(undefined, progressState.executionMode);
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
    const rowMode =
      progressState.audioStrategy === 'batch-whisper' &&
      progressState.executionMode === 'both'
        ? 'images-only'
        : progressState.executionMode;
    addLog(
      rowMode === 'images-only'
        ? `Memproses Gambar Flow Adegan #${sc?.order || 1}...`
        : `Memverifikasi ekstensi & menjalankan Adegan #${sc?.order || 1}...`
    );
    const ok = await queueEngine.processSceneParallel(sceneId, rowMode);
    if (!ok) {
      const latest = queueEngine.getProgressState();
      if (latest.lastError) {
        setQueueError(latest.lastError);
        addLog(`GAGAL: ${latest.lastError}`);
      }
    }
    setLiveStepMessage(null);
  };

  const handleStartBatchAudioOnly = async () => {
    setQueueError(null);
    const res = await queueEngine.startBatchAudioTrackOnly();
    if (!res.started && res.error) {
      setQueueError(res.error);
      addLog(`GAGAL Audio Batch: ${res.error}`);
    } else if (res.error) {
      setQueueError(res.error);
    }
  };

  const handleImportBatchAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQueueError(null);
    setIsImportingBatchWav(true);
    addLog(`Memuat file batch audio "${file.name}" ke Whisper Auto-Potong...`);
    try {
      const res = await queueEngine.importAndSplitBatchAudioFile(file);
      if (!res.ok) {
        const msg = res.error || `Gagal memotong file batch "${file.name}".`;
        setQueueError(msg);
        addLog(`GAGAL Impor Batch WAV: ${msg}`);
      } else {
        addLog(`Berhasil memotong ${res.clipCount} klip audio adegan dari "${file.name}".`);
      }
    } finally {
      setIsImportingBatchWav(false);
    }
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
  const isBatchMode = progressState.audioStrategy === 'batch-whisper';

  // Hitung daftar antrean Audio Jamaah (menggabungkan rencana batch dari naskah dengan status live queueEngine)
  const batchPlanSummary = isBatchMode
    ? buildNarrationBatches(scenes, {
        maxChars: MAX_AI_STUDIO_NARRATION_CHARS,
        format: project.productionSettings?.batchNarrationFormat || 'paragraph',
        onlyMissingAudio: false,
      })
    : null;

  const liveBatchById = new Map<string, BatchAudioQueueItem>(
    (progressState.batchQueue || []).map((b) => [b.batchId, b])
  );

  const displayedBatches: BatchAudioQueueItem[] =
    progressState.batchQueue && progressState.batchQueue.length > 0
      ? progressState.batchQueue
      : (batchPlanSummary?.batches || []).map((b) => {
          const live = liveBatchById.get(b.id);
          if (live) return live;
          const allDone = b.allScenesHaveAudio;
          const firstOrd = b.sceneOrders[0] ?? 1;
          const lastOrd = b.sceneOrders[b.sceneOrders.length - 1] ?? firstOrd;
          return {
            batchId: b.id,
            batchNumber: b.batchNumber,
            sceneIds: b.sceneIds,
            sceneOrders: b.sceneOrders,
            charCount: b.charCount,
            wordCount: b.wordCount,
            status: allDone ? 'complete' : 'queued',
            statusMessage: allDone
              ? `${b.sceneOrders.length} klip WAV tersinkron`
              : `Siap dikirim (Adegan #${firstOrd}-#${lastOrd} · ${b.charCount}/1.500 kar)`,
            progressPct: allDone ? 100 : 0,
            error: null,
          };
        });

  const sceneToBatchNumber = new Map<string, number>();
  displayedBatches.forEach((b) => {
    b.sceneIds.forEach((sid) => sceneToBatchNumber.set(sid, b.batchNumber));
  });

  const getStatusLabel = (status: JobStatus, isImage?: boolean) => {
    switch (status) {
      case 'complete':
        return <BrutalProcessBadge kind="complete" label="Selesai" />;
      case 'processing':
        return (
          <BrutalProcessBadge
            kind={isImage ? 'flow-process' : 'audio-tts'}
            label={isImage ? 'Proses Flow' : 'AI Studio TTS'}
          />
        );
      case 'downloading':
        return (
          <BrutalProcessBadge
            kind="download"
            label={isImage ? `Unduh ${flowRes}` : 'Unduh WAV'}
          />
        );
      case 'validating':
        return (
          <BrutalProcessBadge
            kind="validate"
            label={isImage ? 'Menyimpan' : 'Validasi'}
          />
        );
      case 'failed':
        return <BrutalProcessBadge kind="failed" label="Gagal" />;
      case 'queued':
        return <BrutalProcessBadge kind="queued" label="Antrean" />;
      default:
        return <BrutalProcessBadge kind="idle" label="Menunggu" />;
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
      {/* Header & Kontrol Antrean Full-Color Neo-Brutalism */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b-2 border-slate-700 light:border-[#0d0f17]">
        <div>
          <h1 className="nb-display text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            Antrean Produksi
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5 font-medium">
            {progressState.audioStrategy === 'batch-whisper'
              ? '1 Klik Terpadu: Narasi gabungan ≤1.500 karakter otomatis ke Google AI Studio & dipotong Whisper, paralel saat Google Flow membuat gambar.'
              : 'Mode Sendiri-Sendiri: Audio Google AI Studio diproses per adegan lalu Gambar Google Flow menyesuaikan durasi audio adegan tersebut.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`nb-btn flex items-center gap-1.5 px-3 py-2 text-xs font-extrabold ${
              progressState.sessionLimitEnabled
                ? 'nb-fill-violet'
                : 'bg-[#151828] hover:bg-[#1e233a] text-zinc-100'
            }`}
            title="Atur Batas Adegan per Sesi atau Mode Unlimited di Pengaturan"
          >
            {progressState.sessionLimitEnabled ? (
              <>
                <Layers className="w-3.5 h-3.5" />
                <span>Sesi: Maks {progressState.scenesPerSession} Adegan</span>
              </>
            ) : (
              <>
                <InfinityIcon className="w-3.5 h-3.5 text-cyan-400 light:text-cyan-700" />
                <span>Mode: Unlimited</span>
              </>
            )}
            <SettingsIcon className="w-3 h-3 opacity-80" />
          </button>

          <button
            type="button"
            onClick={handleToggleAutoChain}
            className={`nb-btn px-3 py-2 text-xs font-extrabold ${
              progressState.autoChainEnabled
                ? 'nb-fill-lime'
                : 'bg-[#151828] hover:bg-[#1e233a] text-zinc-300'
            }`}
          >
            Auto-Lanjut: {progressState.autoChainEnabled ? 'AKTIF' : 'OFF'}
          </button>

          {!progressState.isRunning ? (
            <button
              onClick={handleStartQueue}
              className="fah-rgb-btn flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-extrabold"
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
              className="nb-btn nb-fill-lime flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Lanjutkan</span>
            </button>
          ) : (
            <button
              onClick={handlePauseQueue}
              className="nb-btn nb-fill-yellow flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Jeda</span>
            </button>
          )}

          {progressState.isRunning && (
            <button
              onClick={handleStopQueue}
              className="nb-btn nb-fill-pink flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Hentikan</span>
            </button>
          )}
        </div>
      </div>

      {/* Ringkasan Read-Only: Aturan Anda */}
      <div className="nb-card-cyan bg-[#111423] light:bg-[#ecfeff] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
          <span className="nb-fill-cyan px-2 py-0.5 rounded border font-extrabold uppercase tracking-wider text-[10px]">
            Aturan Anda
          </span>
          <span className="text-zinc-200 font-medium">
            Strategi:{' '}
            <b className="text-yellow-300 light:text-purple-800">
              {progressState.audioStrategy === 'batch-whisper'
                ? 'Gabung ≤1.500 Kar + Whisper (Paralel)'
                : 'Per Adegan (Saling Tunggu)'}
            </b>
          </span>
          <span className="text-zinc-600 hidden sm:inline">•</span>
          <span className="text-zinc-200 font-medium">
            Target:{' '}
            <b className="text-cyan-300 light:text-indigo-800">
              {progressState.executionMode === 'images-only'
                ? 'Gambar Saja'
                : progressState.executionMode === 'audio-only'
                  ? 'Audio Saja'
                  : 'Semua (Audio + Gambar)'}
            </b>
          </span>
          <span className="text-zinc-600 hidden sm:inline">•</span>
          <span className="text-zinc-200 font-medium">
            Resolusi Flow: <b className="text-white">{flowRes}</b>
          </span>
          <span className="text-zinc-600 hidden sm:inline">•</span>
          <span className="flex items-center gap-1.5 text-zinc-200 font-medium">
            <span
              className={`w-2.5 h-2.5 border border-black inline-block ${
                extStatus.connected ? 'bg-[#a3e635]' : 'bg-[#ff3d8b]'
              }`}
            />
            <span>
              Ekstensi:{' '}
              <b className={extStatus.connected ? 'text-lime-300 light:text-emerald-800' : 'text-pink-300 light:text-red-700'}>
                {extStatus.connected
                  ? `Terhubung v${extStatus.version || '1.4.0'}`
                  : 'Belum Terhubung'}
              </b>
            </span>
          </span>
        </div>
      </div>

      {/* Banner Status DIJEDA Real-Time (Ekstensi Menahan Unduhan AI Studio & Google Flow) */}
      {progressState.isRunning && progressState.isPaused && (
        <div className="nb-card-yellow bg-amber-950/50 light:bg-[#fef08a] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Pause className="w-4 h-4 text-yellow-300 light:text-[#090b10] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-extrabold text-yellow-200 light:text-[#090b10]">
                ANTREAN DIJEDA — Ekstensi Menahan Unduhan Otomatis
              </div>
              <p className="text-amber-100/90 light:text-[#1e293b] text-[11px] font-medium">
                Google AI Studio &amp; Google Flow tidak akan mengunduh atau memproses lanjutan selama dijeda, meskipun tombol Download sudah muncul. Klik <b>Lanjutkan</b> untuk langsung mengunduh &amp; meneruskan antrean.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResumeQueue}
              className="nb-btn nb-fill-lime flex items-center gap-1.5 px-3.5 py-1.5 font-extrabold"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Lanjutkan Antrean</span>
            </button>
          </div>
        </div>
      )}

      {/* Info Batas Sesi Tercapai */}
      {!progressState.isRunning &&
        progressState.sessionReachedLimit &&
        completedCount < scenes.length && (
          <div className="nb-card-violet p-3.5 bg-indigo-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-extrabold text-indigo-200 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-indigo-400" />
                <span>
                  Batas Sesi Tercapai ({progressState.sessionProcessedCount}/{progressState.scenesPerSession} Adegan Sesi Ini Selesai)
                </span>
              </div>
              <p className="text-indigo-200/85 text-[11px]">
                Masih tersisa {scenes.length - completedCount} adegan yang belum diproses. Klik lanjutkan untuk menjalankan sesi berikutnya atau ubah ke Unlimited di Pengaturan.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="nb-btn px-3 py-1.5 bg-[#151826] hover:bg-[#1e2236] text-zinc-200 font-bold"
              >
                Atur Batas / Unlimited
              </button>
              <button
                type="button"
                onClick={handleStartQueue}
                className="nb-btn nb-fill-cyan flex items-center gap-1.5 px-3.5 py-1.5 font-extrabold"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Lanjutkan Sesi Berikutnya</span>
              </button>
            </div>
          </div>
        )}

      {/* Peringatan Kuota Harian AI Studio Habis -> Berhenti Aman Tanpa Error */}
      {!progressState.isRunning && progressState.quotaPausedNotice && (
        <div className="nb-card-yellow p-3.5 bg-amber-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-extrabold text-amber-200">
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
              className="nb-btn flex items-center gap-1.5 px-3 py-1.5 bg-[#151826] hover:bg-[#1e2236] text-amber-200 font-bold"
            >
              <span>Buka AI Studio</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={handleResumeQueue}
              className="nb-btn nb-fill-yellow flex items-center gap-1.5 px-3.5 py-1.5 font-extrabold"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Lanjutkan Antrean</span>
            </button>
          </div>
        </div>
      )}

      {/* Peringatan Jujur Jika Ekstensi Belum Terhubung atau Ada Error Real-Time */}
      {queueError && !progressState.quotaPausedNotice && (
        <div className="nb-card-pink p-3.5 bg-rose-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-extrabold">Antrean Membutuhkan Koneksi Real-Time Ekstensi</div>
              <div className="text-rose-300/90 mt-0.5 font-medium">{queueError}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleCheckConnection}
              className="nb-btn px-3 py-1.5 bg-[#151828] text-rose-100 font-bold"
            >
              Cek Koneksi
            </button>
            <button
              onClick={() => setActiveTab('extension')}
              className="nb-btn nb-fill-yellow px-3 py-1.5 font-extrabold"
            >
              Buka Ekstensi
            </button>
          </div>
        </div>
      )}

      {/* Sinkronisasi Folder Lokal 3 Arah (Audio WAV & Gambar) */}
      <div className="nb-card-sm px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-zinc-200">
          <FolderSync className="w-4 h-4 text-lime-400 light:text-emerald-700 shrink-0" />
          <span className="font-bold">Jalur Folder Lokal:</span>
          {folderStatus.audioFolderName || folderStatus.imageFolderName ? (
            <span className="text-lime-300 light:text-emerald-800 font-mono font-bold text-[11px]">
              Audio ({folderStatus.audioFolderName || '—'}) · Gambar ({folderStatus.imageFolderName || '—'})
            </span>
          ) : (
            <span className="text-zinc-400 text-[11px]">
              Belum ditautkan — hubungkan folder FAH_Studio agar file .wav &amp; gambar tersinkron langsung.
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(folderStatus.audioFolderName || folderStatus.imageFolderName) && (
            <button
              type="button"
              onClick={() => folderSyncService.scanNow()}
              className="nb-btn px-2.5 py-1 bg-[#151828] hover:bg-[#1e233a] text-zinc-100 text-[11px] font-bold"
            >
              Pindai Folder
            </button>
          )}
          <button
            type="button"
            onClick={handleLinkWorkspaceFolder}
            className="nb-btn nb-fill-lime px-3 py-1 text-[11px] font-extrabold"
          >
            {folderStatus.audioFolderName || folderStatus.imageFolderName
              ? 'Ganti Folder FAH_Studio'
              : 'Hubungkan Folder FAH_Studio'}
          </button>
        </div>
      </div>

      {/* Progres Langkah Real-Time Paralel (Audio Batch+Whisper & Gambar Flow) */}
      {(progressState.batchProgressMessage || liveStepMessage) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {progressState.batchProgressMessage && (
            <div className="nb-card-cyan px-4 py-2.5 bg-indigo-950/35 text-xs text-cyan-200 font-bold flex items-center gap-2">
              <Scissors className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>{progressState.batchProgressMessage}</span>
            </div>
          )}
          {liveStepMessage && (
            <div className="nb-card-violet px-4 py-2.5 bg-purple-950/30 text-xs text-purple-200 font-bold flex items-center gap-2">
              <ImageIcon className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              <span>{liveStepMessage}</span>
            </div>
          )}
        </div>
      )}

      {/* Ringkasan 4 Metrik Full-Color Neo-Brutalism */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="nb-card-violet bg-[#111423] light:bg-white overflow-hidden">
          <div className="h-2 bg-[#8b5cf6] border-b-2 border-[#0d0f17]" />
          <div className="p-3.5">
            <div className="text-xs font-extrabold uppercase tracking-wide text-violet-300 light:text-[#0d0f17]">
              Total Adegan
            </div>
            <div className="nb-display text-2xl font-extrabold text-white tabular-nums mt-1">
              {scenes.length}
            </div>
          </div>
        </div>
        <div className="nb-card-lime bg-[#111423] light:bg-white overflow-hidden">
          <div className="h-2 bg-[#a3e635] border-b-2 border-[#0d0f17]" />
          <div className="p-3.5">
            <div className="text-xs font-extrabold uppercase tracking-wide text-lime-300 light:text-[#0d0f17]">
              Selesai &amp; Sinkron
            </div>
            <div className="nb-display text-2xl font-extrabold text-lime-400 light:text-emerald-700 tabular-nums mt-1">
              {completedCount}
            </div>
          </div>
        </div>
        <div className="nb-card-cyan bg-[#111423] light:bg-white overflow-hidden">
          <div className="h-2 bg-[#00e5ff] border-b-2 border-[#0d0f17]" />
          <div className="p-3.5">
            <div className="text-xs font-extrabold uppercase tracking-wide text-cyan-300 light:text-[#0d0f17]">
              Sedang Diproses
            </div>
            <div className="nb-display text-2xl font-extrabold text-cyan-300 light:text-cyan-800 tabular-nums mt-1">
              {progressState.activeAudioBatches > 0
                ? progressState.activeImageJobs + progressState.activeAudioBatches
                : progressState.activeAudioJobs + progressState.activeImageJobs}
            </div>
          </div>
        </div>
        <div className="nb-card-pink bg-[#111423] light:bg-white overflow-hidden">
          <div className="h-2 bg-[#ff3d8b] border-b-2 border-[#0d0f17]" />
          <div className="p-3.5">
            <div className="text-xs font-extrabold uppercase tracking-wide text-pink-300 light:text-[#0d0f17]">
              Gagal
            </div>
            <div className="nb-display text-2xl font-extrabold text-pink-400 light:text-red-700 tabular-nums mt-1">
              {progressState.failedJobs}
            </div>
          </div>
        </div>
      </div>

      {/* Konveyor Adegan Chunky Neo-Brutalis */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs font-extrabold text-zinc-200 light:text-[#0d0f17] tabular-nums">
          <span>Progres Antrean</span>
          <span>
            {completedCount}/{scenes.length} adegan ({overallPercentage}%)
          </span>
        </div>
        <BrutalSceneConveyor
          percent={overallPercentage}
          completedCount={completedCount}
          totalCount={scenes.length}
          isActive={progressState.isRunning && !progressState.isPaused}
        />
      </div>

      {/* LAJUR 1 (KHUSUS MODE BATCH WHISPER): ANTREAN AUDIO JAMAAH TERPISAH */}
      {isBatchMode && progressState.executionMode !== 'images-only' && (
        <div className="nb-card-cyan overflow-hidden">
          <div className="px-4 py-2.5 bg-[#12192e] light:bg-[#cffafe] border-b-2 border-slate-700 light:border-[#0d0f17] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-extrabold text-cyan-200 light:text-[#0d0f17]">
              <Volume2 className="w-4 h-4 text-cyan-400 light:text-cyan-800 shrink-0" />
              <span>Antrean Audio Jamaah (AI Studio ≤1.500 Kar + Whisper Auto-Potong)</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={batchFileInputRef}
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.ogg"
                onChange={handleImportBatchAudioFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={isImportingBatchWav}
                onClick={() => batchFileInputRef.current?.click()}
                className="nb-btn flex items-center gap-1.5 px-2.5 py-1 bg-[#161e36] hover:bg-[#1e294a] light:bg-white light:hover:bg-[#ffe500] text-cyan-200 light:text-[#0d0f17] text-[11px] font-bold disabled:opacity-60"
                title="Jika file Batch_01_Adegan_1-8.wav sudah terunduh di komputer, klik untuk langsung dipotong Whisper"
              >
                <Upload className="w-3 h-3" />
                <span>{isImportingBatchWav ? 'Memotong Whisper...' : 'Impor WAV Batch → Whisper'}</span>
              </button>
              <button
                type="button"
                disabled={progressState.isRunning}
                onClick={handleStartBatchAudioOnly}
                className="nb-btn nb-fill-cyan flex items-center gap-1.5 px-3 py-1 text-[11px] font-extrabold disabled:opacity-60"
              >
                <Scissors className="w-3 h-3" />
                <span>Jalankan Audio Batch Saja</span>
              </button>
            </div>
          </div>

          {displayedBatches.length === 0 ? (
            <div className="p-4 text-xs text-zinc-400 font-medium">
              Belum ada teks narasi adegan untuk digabungkan ke antrean Audio Jamaah.
            </div>
          ) : (
            <div className="divide-y-2 divide-[#1d2236] light:divide-[#0d0f17]">
              {displayedBatches.map((batch) => {
                const firstOrd = batch.sceneOrders[0] ?? 1;
                const lastOrd = batch.sceneOrders[batch.sceneOrders.length - 1] ?? firstOrd;
                const batchShapeKind: ProcessShapeKind =
                  batch.status === 'complete'
                    ? 'complete'
                    : batch.status === 'failed'
                      ? 'failed'
                      : batch.status === 'cutting'
                        ? 'cutting'
                        : batch.status === 'transcribing'
                          ? 'whisper'
                          : batch.status === 'downloaded'
                            ? 'download'
                            : batch.status === 'generating'
                              ? 'audio-tts'
                              : 'queued';
                const statusLabel =
                  batch.status === 'complete'
                    ? `Selesai (${batch.progressPct}%)`
                    : batch.status === 'failed'
                      ? 'Gagal'
                      : batch.status === 'cutting'
                        ? `Potong Klip (${batch.progressPct}%)`
                        : batch.status === 'transcribing'
                          ? `Whisper (${batch.progressPct}%)`
                          : batch.status === 'downloaded'
                            ? `WAV Siap (${batch.progressPct}%)`
                            : batch.status === 'generating'
                              ? `AI Studio TTS (${batch.progressPct}%)`
                              : 'Menunggu';
                const batteryTone: BatteryTone =
                  batch.status === 'failed'
                    ? 'pink'
                    : batch.status === 'complete'
                      ? 'lime'
                      : batch.status === 'cutting'
                        ? 'orange'
                        : batch.status === 'transcribing'
                          ? 'yellow'
                          : 'cyan';
                const isBatchActive =
                  batch.status === 'generating' ||
                  batch.status === 'downloaded' ||
                  batch.status === 'transcribing' ||
                  batch.status === 'cutting';
                return (
                  <div key={batch.batchId} className="px-4 py-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="font-mono tabular-nums px-2 py-0.5 rounded-[4px] bg-[#0891b2] text-white border-2 border-black font-extrabold">
                          Batch #{String(batch.batchNumber).padStart(2, '0')}
                        </span>
                        <span className="font-bold text-zinc-100 light:text-[#0d0f17]">
                          Adegan #{firstOrd}–#{lastOrd} ({batch.sceneOrders.length} adegan · {batch.charCount}/1.500 kar)
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <BrutalProcessBadge kind={batchShapeKind} label={statusLabel} />
                      </div>
                    </div>
                    <div className="text-[11px] text-zinc-300 light:text-slate-700 font-semibold">
                      {batch.statusMessage}
                    </div>
                    <BrutalBatteryBar
                      percent={batch.progressPct}
                      tone={batteryTone}
                      isActive={isBatchActive && !progressState.isPaused}
                      cells={18}
                      size="sm"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* LAJUR 2: DAFTAR ANTREAN GAMBAR FLOW (ATAU SALING TUNGGU PER ADEGAN) — SIMETRIS NON-ZIGZAG */}
      <div className="nb-card overflow-hidden">
        <div className="px-4 py-2.5 bg-[#15192b] light:bg-[#fef08a] border-b-2 border-slate-700 light:border-[#0d0f17] flex items-center justify-between text-xs font-extrabold text-zinc-200 light:text-[#0d0f17]">
          <span>
            {isBatchMode
              ? 'Daftar Antrean Gambar Google Flow (Per Adegan)'
              : 'Daftar Antrean Adegan (Saling Tunggu)'}
          </span>
          <span className="hidden sm:inline font-semibold">
            {isBatchMode
              ? 'Independen: Gambar #01 → #02 jalan terus • Audio diantrekan di Lajur Audio Jamaah'
              : 'Sendiri-Sendiri: Audio AI Studio & Gambar Flow saling tunggu per adegan'}
          </span>
        </div>

        {scenes.length > 0 && (
          <div className="hidden md:grid md:grid-cols-[minmax(0,1.25fr)_172px_172px_215px_142px] md:items-center md:gap-3 px-4 py-2 bg-[#0f1322] light:bg-[#f8fafc] border-b-2 border-[#1d2236] light:border-[#0d0f17] text-[10px] font-extrabold uppercase tracking-wider text-zinc-400 light:text-slate-700">
            <div>Adegan</div>
            <div>{isBatchMode ? 'Gambar Flow' : '1. Audio'}</div>
            <div>{isBatchMode ? 'Klip Audio' : '2. Gambar'}</div>
            <div>Sinkron</div>
            <div className="text-right">Aksi</div>
          </div>
        )}

        {scenes.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500 font-medium">
            Belum ada adegan dalam antrean.
          </div>
        ) : (
          <div className="divide-y-2 divide-[#1d2236] light:divide-[#0d0f17]">
            {scenes.map((scene) => {
              const isFullyDone =
                scene.imageStatus === 'complete' && scene.audioStatus === 'complete';
              const assignedBatch = sceneToBatchNumber.get(scene.id);

              const batchAudioBadge =
                scene.audioStatus === 'complete' ? (
                  <BrutalProcessBadge
                    kind="complete"
                    label={`Siap (${scene.actualAudioDuration ? `${scene.actualAudioDuration}d` : 'WAV'})`}
                  />
                ) : scene.audioStatus === 'processing' ? (
                  <BrutalProcessBadge kind="audio-tts" label={`Batch #${assignedBatch || 1}`} />
                ) : scene.audioStatus === 'downloading' ? (
                  <BrutalProcessBadge kind="download" label="Unduh WAV" />
                ) : scene.audioStatus === 'validating' ? (
                  <BrutalProcessBadge kind="cutting" label="Potong Whisper" />
                ) : scene.audioStatus === 'failed' ? (
                  <BrutalProcessBadge kind="failed" label="Gagal" />
                ) : assignedBatch ? (
                  <BrutalProcessBadge kind="queued" label={`Batch #${assignedBatch}`} />
                ) : (
                  <BrutalProcessBadge kind="idle" label="Tanpa Narasi" />
                );

              const syncBadge = isFullyDone ? (
                <BrutalProcessBadge kind="complete" label="Tersinkron" />
              ) : scene.audioStatus === 'complete' ? (
                <BrutalProcessBadge kind="flow-process" label="Audio Siap · Tunggu Gambar" />
              ) : scene.imageStatus === 'complete' ? (
                <BrutalProcessBadge kind="audio-tts" label="Gambar Siap · Audio Menyusul" />
              ) : (
                <BrutalProcessBadge kind="idle" label="Menunggu" />
              );

              return (
                <div
                  key={scene.id}
                  className="px-4 py-3 grid grid-cols-1 md:grid-cols-[minmax(0,1.25fr)_172px_172px_215px_142px] md:items-center gap-3 text-xs hover:bg-[#171b2e] light:hover:bg-[#fef9c3] transition-colors"
                >
                  {/* Kolom 1: Nomor & Judul Fleksibel (Bisa 2 baris tanpa mendorong kolom tengah) */}
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="font-mono tabular-nums px-2 py-0.5 mt-0.5 rounded-[4px] bg-[#7c3aed] text-white border-2 border-black font-extrabold shrink-0">
                      #{String(scene.order).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-zinc-100 light:text-[#0d0f17] leading-snug line-clamp-2 break-words">
                        {scene.title}
                      </div>
                      <div className="text-[11px] text-zinc-400 light:text-slate-600 tabular-nums font-semibold mt-0.5">
                        Target {scene.targetDuration}d · Klip Audio:{' '}
                        {scene.actualAudioDuration ? `${scene.actualAudioDuration}d` : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Kolom 2: Gambar Flow / 1. Audio (Sejajar Lurus) */}
                  <div className="flex items-center gap-2 md:block pl-11 md:pl-0">
                    <span className="md:hidden text-[10px] font-bold uppercase text-zinc-500 w-24 shrink-0">
                      {isBatchMode ? 'Gambar Flow:' : '1. Audio:'}
                    </span>
                    {isBatchMode
                      ? getStatusLabel(scene.imageStatus, true)
                      : getStatusLabel(scene.audioStatus, false)}
                  </div>

                  {/* Kolom 3: Klip Audio / 2. Gambar (Sejajar Lurus) */}
                  <div className="flex items-center gap-2 md:block pl-11 md:pl-0">
                    <span className="md:hidden text-[10px] font-bold uppercase text-zinc-500 w-24 shrink-0">
                      {isBatchMode ? 'Klip Audio:' : '2. Gambar:'}
                    </span>
                    {isBatchMode ? batchAudioBadge : getStatusLabel(scene.imageStatus, true)}
                  </div>

                  {/* Kolom 4: Sinkron (Sejajar Lurus) */}
                  <div className="flex items-center gap-2 md:block pl-11 md:pl-0">
                    <span className="md:hidden text-[10px] font-bold uppercase text-zinc-500 w-24 shrink-0">
                      Sinkron:
                    </span>
                    {syncBadge}
                  </div>

                  {/* Kolom 5: Tombol Jalankan (Kontras Tinggi Dark & Light) */}
                  <div className="pl-11 md:pl-0 flex md:justify-end shrink-0">
                    <button
                      onClick={() => handleRetryScene(scene.id)}
                      className="nb-btn flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#161a2c] hover:bg-[#1f2540] light:bg-white light:hover:bg-[#ffe500] text-zinc-100 light:text-[#0d0f17] text-[11px] font-extrabold whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3 text-cyan-400 light:text-purple-700" />
                      <span>
                        {isBatchMode && progressState.executionMode !== 'audio-only'
                          ? 'Jalankan Gambar'
                          : 'Jalankan'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Catatan Komunikasi Real-Time */}
      <div className="nb-card overflow-hidden">
        <button
          type="button"
          onClick={() => setShowLogs(!showLogs)}
          className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-extrabold text-zinc-200 hover:bg-[#171b2e] light:hover:bg-[#fef3c7] transition-colors"
        >
          <span className="flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-yellow-400 light:text-purple-700" />
            <span>Catatan Komunikasi Real-Time ({liveLogs.length})</span>
          </span>
          {showLogs ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showLogs && (
          <div className="px-4 pb-3 pt-2 border-t-2 border-[#1d2236] light:border-[#0d0f17] space-y-1 font-mono text-[11px] text-zinc-300 max-h-44 overflow-y-auto">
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
