import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Project,
  ExtensionStatus,
  SubtitleWhisperModel,
} from '../../types';
import {
  Copy,
  Check,
  ExternalLink,
  Upload,
  Scissors,
  Sparkles,
  Play,
  Pause,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  X,
  FileAudio,
  Sliders,
} from 'lucide-react';
import {
  MAX_AI_STUDIO_NARRATION_CHARS,
  NarrationBatch,
  NarrationBatchFormat,
  buildNarrationBatches,
} from '../../services/batchNarrationService';
import {
  AudioSplitProgress,
  SplitAudioSessionResult,
  SplitSceneAudioClip,
  SplitSceneBoundary,
  applySplitClipsToProject,
  resliceAudioBufferFromBoundaries,
  transcribeAndSplitAudioForScenes,
} from '../../services/audioSceneSplitter';
import { WHISPER_LANGUAGES, WHISPER_MODELS, SubtitleTranscriptionSession } from '../../services/subtitleEngine';
import { queueEngine } from '../../services/queueEngine';

interface BatchNarrationPanelProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  extensionStatus: ExtensionStatus;
  onAssetsApplied?: () => void;
  onNotice?: (msg: string) => void;
}

const AI_STUDIO_TTS_URL = 'https://aistudio.google.com/generate-speech?model=gemini-3.8-flash-tts';

export const BatchNarrationPanel: React.FC<BatchNarrationPanelProps> = ({
  project,
  onUpdateProject,
  extensionStatus,
  onAssetsApplied,
  onNotice,
}) => {
  const [format, setFormat] = useState<NarrationBatchFormat>(
    () => project.productionSettings?.batchNarrationFormat || 'paragraph'
  );
  const [onlyMissingAudio, setOnlyMissingAudio] = useState<boolean>(false);
  const [selectedBatchIdx, setSelectedBatchIdx] = useState<number>(0);
  const [editedTexts, setEditedTexts] = useState<Record<string, string>>({});
  const [copiedBatchId, setCopiedBatchId] = useState<string | null>(null);

  // Whisper & Auto-Split states
  const [whisperModel, setWhisperModel] = useState<SubtitleWhisperModel>(
    () => project.productionSettings?.whisperModel || 'Xenova/whisper-base'
  );
  const [whisperLang, setWhisperLang] = useState<string>(
    () => project.productionSettings?.whisperLanguage || 'id'
  );
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isDispatchingExt, setIsDispatchingExt] = useState<boolean>(false);
  const [splitProgress, setSplitProgress] = useState<AudioSplitProgress | null>(null);
  const [splitError, setSplitError] = useState<string | null>(null);
  const [splitSession, setSplitSession] = useState<SplitAudioSessionResult | null>(null);
  const [appliedClipBatchId, setAppliedClipBatchId] = useState<string | null>(null);
  const [playingClipSceneId, setPlayingClipSceneId] = useState<string | null>(null);
  const [isApplyingEdits, setIsApplyingEdits] = useState<boolean>(false);

  const sessionRef = useRef<SubtitleTranscriptionSession | null>(null);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const summary = useMemo(
    () =>
      buildNarrationBatches(project.scenes, {
        maxChars: MAX_AI_STUDIO_NARRATION_CHARS,
        format,
        onlyMissingAudio,
      }),
    [project.scenes, format, onlyMissingAudio]
  );

  const safeBatchIdx = Math.min(selectedBatchIdx, Math.max(0, summary.batches.length - 1));
  const activeBatch: NarrationBatch | undefined = summary.batches[safeBatchIdx];

  useEffect(() => {
    return () => {
      if (audioPreviewRef.current) {
        audioPreviewRef.current.pause();
        audioPreviewRef.current = null;
      }
    };
  }, []);

  const getBatchText = (batch: NarrationBatch): string => {
    const edited = editedTexts[batch.id];
    if (typeof edited === 'string') {
      return edited.slice(0, MAX_AI_STUDIO_NARRATION_CHARS);
    }
    return batch.text;
  };

  const handleCopyBatch = async (batch: NarrationBatch) => {
    const text = getBatchText(batch);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBatchId(batch.id);
      onNotice?.(
        `Teks Batch #${batch.batchNumber} (${text.length}/1500 karakter) disalin. Siap ditempel ke Google AI Studio.`
      );
      setTimeout(() => {
        setCopiedBatchId((cur) => (cur === batch.id ? null : cur));
      }, 2200);
    } catch {
      onNotice?.('Gagal menyalin ke clipboard — salin manual dari kotak teks batch.');
    }
  };

  const runWhisperSplitForAudio = async (
    audioSource: File | Blob | string,
    filename: string,
    batch: NarrationBatch
  ) => {
    setIsProcessing(true);
    setSplitError(null);
    setAppliedClipBatchId(null);
    setSplitProgress({
      phase: 'decoding',
      message: `Memproses "${filename}" untuk ${batch.scenes.length} adegan...`,
      pct: 5,
    });

    try {
      const result = await transcribeAndSplitAudioForScenes({
        audioSource,
        filename,
        targetScenes: batch.scenes,
        modelId: whisperModel,
        language: whisperLang,
        onProgress: (p) => setSplitProgress(p),
        sessionRef,
      });

      setSplitSession(result);
      const updatedProject = await applySplitClipsToProject(
        () => queueEngine.getProject() || project,
        result.clips
      );
      onUpdateProject(updatedProject);
      onAssetsApplied?.();
      setAppliedClipBatchId(batch.id);
      onNotice?.(
        `Whisper berhasil memotong ${result.clips.length} audio adegan dari "${filename}" dan menyinkronkannya ke timeline.`
      );
    } catch (err: any) {
      const msg = err?.message || 'Gagal mengekstrak & memotong audio dengan Whisper.';
      setSplitError(msg);
      setSplitProgress(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeBatch) return;
    await runWhisperSplitForAudio(file, file.name, activeBatch);
  };

  const handleDispatchBatchViaExtension = async () => {
    if (!activeBatch || isDispatchingExt || isProcessing) return;
    const textToSend = getBatchText(activeBatch);
    if (!textToSend.trim()) return;

    setIsDispatchingExt(true);
    setSplitError(null);
    try {
      queueEngine.setProject(project);
      const result = await queueEngine.dispatchBatchAudioAndWait(activeBatch, textToSend);
      setIsDispatchingExt(false);
      await runWhisperSplitForAudio(result.blob, result.filename, activeBatch);
    } catch (err: any) {
      setIsDispatchingExt(false);
      setSplitError(
        err?.message ||
          'Gagal menjalankan Batch TTS lewat ekstensi. Anda bisa menyalin teks lalu mengunggah file unduhan AI Studio secara manual di sini.'
      );
    }
  };

  const handleCancelWhisper = () => {
    sessionRef.current?.cancel();
    setIsProcessing(false);
    setSplitProgress(null);
  };

  const handlePlayClip = (clip: SplitSceneAudioClip) => {
    if (audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      audioPreviewRef.current = null;
    }
    if (playingClipSceneId === clip.sceneId) {
      setPlayingClipSceneId(null);
      return;
    }
    const audio = new Audio(clip.dataUrl);
    audioPreviewRef.current = audio;
    setPlayingClipSceneId(clip.sceneId);
    audio.onended = () => {
      setPlayingClipSceneId((cur) => (cur === clip.sceneId ? null : cur));
      audioPreviewRef.current = null;
    };
    audio.play().catch(() => setPlayingClipSceneId(null));
  };

  const handleNudgeBoundary = async (clipIdx: number, edge: 'start' | 'end', deltaSec: number) => {
    if (!splitSession) return;
    const updatedBounds: SplitSceneBoundary[] = splitSession.clips.map((c) => ({
      sceneId: c.sceneId,
      sceneOrder: c.sceneOrder,
      sceneTitle: c.sceneTitle,
      narration: c.narration,
      startSec: c.startSec,
      endSec: c.endSec,
      matchedTranscript: c.matchedTranscript,
      confidence: c.confidence,
    }));

    const cur = updatedBounds[clipIdx];
    if (!cur) return;
    const maxDur = splitSession.totalDurationSec;

    if (edge === 'start') {
      const minStart = clipIdx > 0 ? updatedBounds[clipIdx - 1].startSec + 0.25 : 0;
      const maxStart = cur.endSec - 0.25;
      const nextStart = Math.round(Math.max(minStart, Math.min(maxStart, cur.startSec + deltaSec)) * 100) / 100;
      cur.startSec = nextStart;
      if (clipIdx > 0) {
        updatedBounds[clipIdx - 1].endSec = nextStart;
      }
    } else {
      const minEnd = cur.startSec + 0.25;
      const maxEnd =
        clipIdx < updatedBounds.length - 1 ? updatedBounds[clipIdx + 1].endSec - 0.25 : maxDur;
      const nextEnd = Math.round(Math.max(minEnd, Math.min(maxEnd, cur.endSec + deltaSec)) * 100) / 100;
      cur.endSec = nextEnd;
      if (clipIdx < updatedBounds.length - 1) {
        updatedBounds[clipIdx + 1].startSec = nextEnd;
      }
    }

    const resliced = await resliceAudioBufferFromBoundaries(splitSession.audioBuffer, updatedBounds);
    setSplitSession({
      ...splitSession,
      clips: resliced,
    });
    setAppliedClipBatchId(null);
  };

  const handleReapplyAdjustedClips = async () => {
    if (!splitSession || !activeBatch) return;
    setIsApplyingEdits(true);
    try {
      const updatedProject = await applySplitClipsToProject(
        () => queueEngine.getProject() || project,
        splitSession.clips
      );
      onUpdateProject(updatedProject);
      onAssetsApplied?.();
      setAppliedClipBatchId(activeBatch.id);
      onNotice?.(
        `Penyesuaian batas potong (${splitSession.clips.length} adegan) berhasil diterapkan ke proyek & timeline.`
      );
    } finally {
      setIsApplyingEdits(false);
    }
  };

  const handleFormatChange = (nextFmt: NarrationBatchFormat) => {
    setFormat(nextFmt);
    setEditedTexts({});
    setSelectedBatchIdx(0);
    onUpdateProject({
      ...project,
      productionSettings: {
        sessionLimitEnabled: Boolean(project.productionSettings?.sessionLimitEnabled),
        scenesPerSession: project.productionSettings?.scenesPerSession || 10,
        ...project.productionSettings,
        batchNarrationFormat: nextFmt,
      },
    });
  };

  if (project.scenes.length === 0) {
    return (
      <div className="p-6 rounded-xl bg-[#10121b] border border-[#1f2230] text-center space-y-2">
        <FileAudio className="w-8 h-8 text-zinc-500 mx-auto" />
        <div className="text-sm font-semibold text-white">Belum ada adegan di storyboard</div>
        <p className="text-xs text-zinc-400">
          Tambahkan adegan terlebih dahulu agar website menggabungkan seluruh narasi otomatis (maks 1.500 karakter/batch).
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-[#10121b] border border-[#1f2230] overflow-hidden">
      {/* Header */}
      <div className="p-4 sm:p-5 border-b border-[#1d202e] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Scissors className="w-4 h-4 text-purple-400 shrink-0" />
            <span>Gabung Narasi (Maks 1.500 Karakter) &amp; Auto-Potong Whisper</span>
          </h2>
          <p className="text-xs text-zinc-400">
            Hemat kuota harian Google AI Studio: {summary.totalScenesConsidered} adegan digabung menjadi{' '}
            <span className="font-mono font-semibold text-white tabular-nums">{summary.totalBatches} batch</span>{' '}
            {summary.savedRequests > 0 && (
              <span className="text-emerald-400 font-medium">
                (hemat {summary.savedRequests} kuota render)
              </span>
            )}
            {' · '}lalu Whisper gratis memotong audio otomatis tepat per adegan.
          </p>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#151824] border border-[#24283a]">
            <button
              type="button"
              onClick={() => handleFormatChange('paragraph')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                format === 'paragraph'
                  ? 'bg-purple-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Satu Paragraf
            </button>
            <button
              type="button"
              onClick={() => handleFormatChange('lines')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                format === 'lines'
                  ? 'bg-purple-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Per Baris
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#151824] border border-[#24283a]">
            <button
              type="button"
              onClick={() => {
                setOnlyMissingAudio(false);
                setSelectedBatchIdx(0);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                !onlyMissingAudio
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Semua Adegan
            </button>
            <button
              type="button"
              onClick={() => {
                setOnlyMissingAudio(true);
                setSelectedBatchIdx(0);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                onlyMissingAudio
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Belum Ada Audio
            </button>
          </div>
        </div>
      </div>

      {summary.batches.length === 0 ? (
        <div className="p-6 text-center text-xs text-zinc-400">
          {onlyMissingAudio
            ? 'Semua adegan sudah memiliki audio narasi. Pilih "Semua Adegan" bila ingin menggabungkan ulang.'
            : 'Tidak ada teks narasi yang dapat digabungkan pada adegan saat ini.'}
        </div>
      ) : (
        <div className="p-4 sm:p-5 space-y-5">
          {/* Batch Selector Strip */}
          <div className="flex flex-wrap items-center gap-2">
            {summary.batches.map((b, idx) => {
              const isSelected = idx === safeBatchIdx;
              const firstOrder = b.sceneOrders[0];
              const lastOrder = b.sceneOrders[b.sceneOrders.length - 1];
              const rangeLabel =
                firstOrder === lastOrder ? `#${firstOrder}` : `#${firstOrder}–#${lastOrder}`;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBatchIdx(idx)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap flex items-center gap-2 ${
                    isSelected
                      ? 'bg-purple-600/20 border-purple-500 text-white'
                      : 'bg-[#151824] border-[#252a3c] text-zinc-400 hover:text-white'
                  }`}
                >
                  <span>Batch {String(b.batchNumber).padStart(2, '0')}</span>
                  <span className="text-[11px] font-mono opacity-80 tabular-nums">{rangeLabel}</span>
                  {b.allScenesHaveAudio && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          {activeBatch && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Kiri (7 col): Teks Gabungan <= 1500 Karakter */}
              <div className="lg:col-span-7 space-y-3">
                {(() => {
                  const text = getBatchText(activeBatch);
                  const charCount = text.length;
                  const firstOrder = activeBatch.sceneOrders[0];
                  const lastOrder = activeBatch.sceneOrders[activeBatch.sceneOrders.length - 1];
                  const isSafe = charCount <= MAX_AI_STUDIO_NARRATION_CHARS;

                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="text-zinc-300 font-semibold">
                          Gabungan Adegan{' '}
                          <span className="font-mono text-purple-300">
                            {firstOrder === lastOrder
                              ? `#${firstOrder}`
                              : `#${firstOrder} sampai #${lastOrder}`}
                          </span>{' '}
                          <span className="text-zinc-500 font-normal">
                            · {activeBatch.scenes.length} adegan · ~{activeBatch.estimatedDurationSec}d
                          </span>
                        </div>
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            isSafe ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {charCount.toLocaleString('id-ID')} / {MAX_AI_STUDIO_NARRATION_CHARS.toLocaleString('id-ID')} karakter
                        </div>
                      </div>

                      <textarea
                        rows={7}
                        maxLength={MAX_AI_STUDIO_NARRATION_CHARS}
                        value={text}
                        onChange={(e) => {
                          const clamped = e.target.value.slice(0, MAX_AI_STUDIO_NARRATION_CHARS);
                          setEditedTexts((prev) => ({ ...prev, [activeBatch.id]: clamped }));
                        }}
                        className="w-full p-3.5 rounded-xl bg-[#0c0e16] border border-[#24283c] text-zinc-100 text-xs sm:text-sm leading-relaxed outline-none focus:border-purple-500 resize-y"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopyBatch(activeBatch)}
                            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold whitespace-nowrap transition-colors"
                          >
                            {copiedBatchId === activeBatch.id ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>Tersalin ({charCount} Kar)</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Salin Teks Batch</span>
                              </>
                            )}
                          </button>

                          <a
                            href={AI_STUDIO_TTS_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161926] hover:bg-[#1e2234] text-zinc-200 border border-[#2a2f44] text-xs font-semibold whitespace-nowrap transition-colors"
                          >
                            <span>Buka AI Studio TTS</span>
                            <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                          </a>

                          {editedTexts[activeBatch.id] !== undefined && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditedTexts((prev) => {
                                  const next = { ...prev };
                                  delete next[activeBatch.id];
                                  return next;
                                })
                              }
                              className="flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs text-zinc-400 hover:text-white"
                              title="Kembalikan ke gabungan otomatis"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reset</span>
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={handleDispatchBatchViaExtension}
                          disabled={
                            isDispatchingExt ||
                            isProcessing ||
                            !extensionStatus.connected ||
                            !extensionStatus.aiStudioReady
                          }
                          title={
                            !extensionStatus.connected
                              ? 'Ekstensi FAH MotionForge belum terhubung'
                              : !extensionStatus.aiStudioReady
                                ? 'Buka tab Google AI Studio TTS terlebih dahulu'
                                : 'Tempel otomatis 1 batch ke AI Studio, tunggu unduh, lalu potong otomatis dengan Whisper'
                          }
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold whitespace-nowrap transition-colors"
                        >
                          {isDispatchingExt ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>AI Studio Berjalan...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>Kirim &amp; Potong via Ekstensi</span>
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Kanan (5 col): Whisper Gratis Ekstraksi & Auto-Potong Audio Per Adegan */}
              <div className="lg:col-span-5 space-y-3 p-4 rounded-xl bg-[#0c0e16] border border-[#202436]">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-white flex items-center justify-between gap-2">
                    <span>Auto-Potong Audio via Whisper (Gratis)</span>
                    <span className="font-mono text-[11px] text-emerald-400">100% Lokal</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Unggah file WAV/MP3 hasil unduhan Batch #{activeBatch.batchNumber} dari Google AI Studio. Whisper menyelaraskan kata &amp; memotong audio berurutan untuk Adegan #{activeBatch.sceneOrders.join(', #')}.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-zinc-400">Model Whisper</label>
                    <select
                      value={whisperModel}
                      disabled={isProcessing}
                      onChange={(e) => setWhisperModel(e.target.value as SubtitleWhisperModel)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#141724] border border-[#262b3f] text-xs text-white outline-none focus:border-purple-500"
                    >
                      {WHISPER_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.sizeLabel})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-zinc-400">Bahasa Narasi</label>
                    <select
                      value={whisperLang}
                      disabled={isProcessing}
                      onChange={(e) => setWhisperLang(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#141724] border border-[#262b3f] text-xs text-white outline-none focus:border-purple-500"
                    >
                      {WHISPER_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.wav,.mp3,.m4a,.ogg"
                  onChange={handleFileChange}
                  className="hidden"
                />

                {!isProcessing ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isDispatchingExt}
                    className="w-full py-3 px-4 rounded-xl border border-dashed border-purple-500/50 bg-purple-950/20 hover:bg-purple-950/35 text-xs font-semibold text-purple-200 flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4 text-purple-400 shrink-0" />
                    <span>Unggah Audio Batch (.WAV / .MP3) &amp; Potong Otomatis</span>
                  </button>
                ) : (
                  <div className="nb-card-yellow p-3.5 bg-[#121629] light:bg-white space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-yellow-200 light:text-[#0d0f17] font-extrabold truncate">
                        {splitProgress?.message || 'Memproses Whisper & Memotong Audio...'}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2 py-0.5 bg-[#ffe500] text-[#090b10] border-2 border-[#090b10] rounded-[4px] font-mono text-[11px] font-black tabular-nums">
                          {Math.round(Math.max(4, splitProgress?.pct || 10))}%
                        </span>
                        <button
                          type="button"
                          onClick={handleCancelWhisper}
                          className="nb-btn p-1 bg-[#ff3d8b] text-white shrink-0"
                          title="Batalkan"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Spektrum Equalizer Audio Whisper Live (Pengganti Garis Tipis) */}
                    <div
                      className="flex items-end gap-1 h-10 p-1.5 bg-[#080a12] light:bg-[#fff8e7] border-2 border-slate-300 light:border-[#0d0f17] rounded-[6px] shadow-[3px_3px_0px_#000] light:shadow-[3px_3px_0px_#0d0f17]"
                      role="progressbar"
                      aria-valuenow={Math.round(splitProgress?.pct || 10)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      {Array.from({ length: 24 }).map((_, idx) => {
                        const pct = Math.max(6, Math.min(100, splitProgress?.pct || 10));
                        const thresholdIdx = Math.round((pct / 100) * 24);
                        const isPassed = idx < thresholdIdx;
                        const isCutter = idx === Math.min(23, thresholdIdx);
                        const barColors = [
                          'bg-[#00e5ff]',
                          'bg-[#a3e635]',
                          'bg-[#ffe500]',
                          'bg-[#ff3d8b]',
                          'bg-[#8b5cf6]',
                        ];
                        const delayMs = `${(idx % 6) * 110}ms`;
                        const baseHeights = ['h-3', 'h-5', 'h-7', 'h-4', 'h-6', 'h-7'];
                        return (
                          <div
                            key={idx}
                            style={{ animationDelay: delayMs }}
                            className={`flex-1 rounded-[2px] border border-[#090b10] ${baseHeights[idx % baseHeights.length]} ${
                              isCutter
                                ? 'bg-[#ff6b2b] h-full nb-snip-pulse ring-1 ring-white'
                                : isPassed
                                  ? `${barColors[idx % barColors.length]} nb-wave-bar`
                                  : 'bg-[#1c233d] light:bg-[#e2e8f0] nb-wave-bar opacity-65'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}

                {splitError && (
                  <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-800/50 text-[11px] text-rose-200 flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    <span>{splitError}</span>
                  </div>
                )}

                {appliedClipBatchId === activeBatch.id && splitSession && (
                  <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-800/50 text-[11px] text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>
                      {splitSession.clips.length} audio WAV adegan berhasil dipotong &amp; disinkronkan ke proyek.
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Review & Fine-Tune Potongan Per Adegan */}
          {splitSession && splitSession.clips.length > 0 && (
            <div className="pt-4 border-t border-[#1d202e] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    <Sliders className="w-3.5 h-3.5 text-purple-400" />
                    <span>
                      Hasil Pemotongan Otomatis: {splitSession.sourceFilename}
                    </span>
                    <span className="font-mono text-zinc-400 font-normal tabular-nums">
                      ({splitSession.totalDurationSec}d total)
                    </span>
                  </div>
                  {splitSession.whisperText && (
                    <p className="text-[11px] text-zinc-400 line-clamp-1">
                      Transkrip Whisper: &ldquo;{splitSession.whisperText}&rdquo;
                    </p>
                  )}
                </div>

                {appliedClipBatchId !== activeBatch?.id && (
                  <button
                    type="button"
                    onClick={handleReapplyAdjustedClips}
                    disabled={isApplyingEdits}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    {isApplyingEdits ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>Terapkan Perubahan Potongan ke Adegan</span>
                  </button>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#1f2230]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#0c0e16] text-[11px] text-zinc-400 border-b border-[#1f2230]">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Adegan</th>
                      <th className="px-3 py-2 font-semibold">Naskah &amp; Transkrip Whisper</th>
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">Rentang Potong</th>
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">Sesuaikan Batas</th>
                      <th className="px-3 py-2 font-semibold text-right">Putar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1a1d2a]">
                    {splitSession.clips.map((clip, idx) => (
                      <tr key={clip.sceneId} className="hover:bg-[#141724]/50">
                        <td className="px-3 py-2.5 align-top whitespace-nowrap">
                          <div className="font-mono font-bold text-purple-300">
                            #{String(clip.sceneOrder).padStart(2, '0')}
                          </div>
                          <div className="text-[11px] text-zinc-400 max-w-[140px] truncate">
                            {clip.sceneTitle}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top max-w-md space-y-1">
                          <div className="text-zinc-200 line-clamp-2">{clip.narration}</div>
                          {clip.matchedTranscript && (
                            <div className="text-[11px] text-zinc-400 line-clamp-1">
                              Whisper: &ldquo;{clip.matchedTranscript}&rdquo;
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top whitespace-nowrap font-mono tabular-nums">
                          <div className="text-white">
                            {clip.startSec.toFixed(2)}s – {clip.endSec.toFixed(2)}s
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            {clip.durationSec.toFixed(2)}d ·{' '}
                            <span
                              className={
                                clip.confidence === 'high'
                                  ? 'text-emerald-400'
                                  : clip.confidence === 'medium'
                                    ? 'text-amber-300'
                                    : 'text-zinc-400'
                              }
                            >
                              {clip.confidence === 'high'
                                ? 'Cocok Akurat'
                                : clip.confidence === 'medium'
                                  ? 'Cocok Sebagian'
                                  : 'Estimasi'}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top whitespace-nowrap">
                          <div className="flex items-center gap-1 font-mono text-[11px]">
                            <button
                              type="button"
                              onClick={() => handleNudgeBoundary(idx, 'start', -0.1)}
                              disabled={idx === 0}
                              className="px-1.5 py-0.5 rounded bg-[#161926] border border-[#262b3e] text-zinc-300 hover:text-white disabled:opacity-30"
                              title="Geser awal -0.1 detik"
                            >
                              ← 0.1s
                            </button>
                            <button
                              type="button"
                              onClick={() => handleNudgeBoundary(idx, 'start', 0.1)}
                              disabled={idx === 0}
                              className="px-1.5 py-0.5 rounded bg-[#161926] border border-[#262b3e] text-zinc-300 hover:text-white disabled:opacity-30"
                              title="Geser awal +0.1 detik"
                            >
                              0.1s →
                            </button>
                            <span className="text-zinc-600 px-0.5">/</span>
                            <button
                              type="button"
                              onClick={() => handleNudgeBoundary(idx, 'end', -0.1)}
                              disabled={idx === splitSession.clips.length - 1}
                              className="px-1.5 py-0.5 rounded bg-[#161926] border border-[#262b3e] text-zinc-300 hover:text-white disabled:opacity-30"
                              title="Geser akhir -0.1 detik"
                            >
                              ← 0.1s
                            </button>
                            <button
                              type="button"
                              onClick={() => handleNudgeBoundary(idx, 'end', 0.1)}
                              disabled={idx === splitSession.clips.length - 1}
                              className="px-1.5 py-0.5 rounded bg-[#161926] border border-[#262b3e] text-zinc-300 hover:text-white disabled:opacity-30"
                              title="Geser akhir +0.1 detik"
                            >
                              0.1s →
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handlePlayClip(clip)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition-colors ${
                              playingClipSceneId === clip.sceneId
                                ? 'bg-purple-600 text-white'
                                : 'bg-[#161926] border border-[#262b3e] text-zinc-200 hover:text-white'
                            }`}
                          >
                            {playingClipSceneId === clip.sceneId ? (
                              <>
                                <Pause className="w-3 h-3" />
                                <span>Stop</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3 h-3 fill-current" />
                                <span>Dengar</span>
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
