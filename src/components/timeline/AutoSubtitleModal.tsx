import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Project,
  Scene,
  SubtitleCue,
  SubtitleProjectSnapshot,
  SubtitleSettings,
  SubtitleStylePreset,
  SubtitleWord,
  SubtitleWordSyncMode,
  SubtitleWordsPerLinePreset,
} from '../../types';
import {
  X,
  Wand2,
  FileText,
  BookOpen,
  Palette,
  Download,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Undo2,
  Redo2,
  Plus,
  Trash2,
  Scissors,
  Merge,
  ArrowUpDown,
  Search,
  Save,
  FolderOpen,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Film,
  RefreshCw,
} from 'lucide-react';
import {
  DEFAULT_CORRECTION_RULES_TEXT,
  SubtitleTranscriptionSession,
  TranscriptionProgress,
  WHISPER_LANGUAGES,
  WHISPER_MODELS,
  analyzeSceneSubtitleCoverage,
  applyCorrectionDictionary,
  applyGlobalTimeShiftToCues,
  assignSceneIdsToCues,
  checkWhisperModelCached,
  exportCuesToASS,
  exportCuesToJSON,
  exportCuesToSRT,
  exportCuesToTXT,
  exportCuesToVTT,
  findAndReplaceInCues,
  loadSavedCorrectionRulesText,
  mergeCueWithNext,
  mergeRegeneratedSceneCues,
  redistributeWordsWithinBounds,
  resolveCueCollisions,
  resolveSceneIdForCue,
  saveCorrectionRulesText,
  segmentWordsIntoCues,
  splitCueAtWordIndex,
  subtitleSnapshotStore,
} from '../../services/subtitleEngine';
import {
  computeProjectTimelineAudioSlots,
  extractProjectTimelineAudio16k,
  extractSceneAudioSlots16k,
} from '../../services/subtitleAudioExtractor';
import {
  SUBTITLE_STYLE_PRESETS,
  drawStyledSubtitle,
  normalizeSubtitleSettings,
} from '../../services/subtitleRenderer';
import { getPreviewCanvasLayout } from '../../services/aspectRatioDetector';

export type SubtitleModalTab = 'transcribe' | 'editor' | 'dictionary' | 'style' | 'export';

export interface TimelinePreviewSlot {
  scene: Scene;
  index: number;
  start: number;
  end: number;
  dur: number;
  transDur: number;
}

interface AutoSubtitleModalProps {
  isOpen: boolean;
  initialTab: SubtitleModalTab;
  autoStartSignal: number;
  preselectedSceneIds?: string[];
  sceneSelectSignal?: number;
  project: Project;
  slots: TimelinePreviewSlot[];
  totalDuration: number;
  sceneImages: Map<string, HTMLImageElement>;
  sceneAudioUrls: Map<string, string>;
  onUpdateProject: (p: Project) => void;
  onQuickRender: () => void;
  onSeekTimeline?: (time: number) => void;
  onClose: () => void;
}

interface HistorySnapshot {
  cues: SubtitleCue[];
  words: SubtitleWord[];
}

const FONT_FAMILIES = [
  'Plus Jakarta Sans',
  'DM Sans',
  'Outfit',
  'Manrope',
  'Oswald',
  'Playfair Display',
  'JetBrains Mono',
];

function downloadTextFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const AutoSubtitleModal: React.FC<AutoSubtitleModalProps> = ({
  isOpen,
  initialTab,
  autoStartSignal,
  preselectedSceneIds,
  sceneSelectSignal = 0,
  project,
  slots,
  totalDuration,
  sceneImages,
  sceneAudioUrls,
  onUpdateProject,
  onQuickRender,
  onSeekTimeline,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SubtitleModalTab>(initialTab);
  const [modelCacheMap, setModelCacheMap] = useState<Record<string, boolean>>({});

  // Per-scene or Full-project scope selection
  const [transcriptionScope, setTranscriptionScope] = useState<'all' | 'selected'>('all');
  const [selectedSceneIds, setSelectedSceneIds] = useState<string[]>([]);
  const [editorSceneFilter, setEditorSceneFilter] = useState<string>('all');

  // Transcription state
  const sessionRef = useRef<SubtitleTranscriptionSession | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transProgress, setTransProgress] = useState<TranscriptionProgress>({
    phase: 'idle',
    message: '',
    modelProgressPct: 0,
    currentChunk: 0,
    totalChunks: 0,
    transcriptionPct: 0,
    wordCount: 0,
  });

  // Master word list + Undo/Redo stack
  const [masterWords, setMasterWords] = useState<SubtitleWord[]>(() => {
    const words: SubtitleWord[] = [];
    (project.subtitles?.cues || []).forEach((c) => {
      if (c.words && c.words.length > 0) words.push(...c.words);
    });
    return words;
  });
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  // Editor & Dictionary tools
  const [globalShiftInput, setGlobalShiftInput] = useState<number>(0);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitiveSearch, setCaseSensitiveSearch] = useState(false);
  const [expandedCueId, setExpandedCueId] = useState<string | null>(null);
  const [editorNotice, setEditorNotice] = useState<string>('');

  const [rulesText, setRulesText] = useState<string>(() => loadSavedCorrectionRulesText());
  const [quickWrong, setQuickWrong] = useState('');
  const [quickRight, setQuickRight] = useState('');
  const [dictNotice, setDictNotice] = useState('');

  // Modal Preview player state (Timeline Project)
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const activePreviewSceneRef = useRef<string | null>(null);
  const previewTimeRef = useRef<number>(0);

  // IndexedDB Snapshots
  const [snapshots, setSnapshots] = useState<SubtitleProjectSnapshot[]>([]);
  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotNotice, setSnapshotNotice] = useState('');

  const lastAutoSignalRef = useRef<number>(0);
  const lastSceneSignalRef = useRef<number>(0);

  const settings = useMemo(
    () => normalizeSubtitleSettings(project.subtitles?.settings),
    [project.subtitles?.settings]
  );
  const cues = project.subtitles?.cues || [];
  const previewLayout = useMemo(
    () => getPreviewCanvasLayout(project.aspectRatio),
    [project.aspectRatio]
  );

  const timelineAudioSlots = useMemo(
    () => computeProjectTimelineAudioSlots(project),
    [project]
  );

  const sceneCoverageList = useMemo(
    () =>
      analyzeSceneSubtitleCoverage(
        timelineAudioSlots,
        cues,
        Boolean(project.globalNarration?.assetId)
      ),
    [timelineAudioSlots, cues, project.globalNarration?.assetId]
  );

  const attentionSceneIds = useMemo(
    () =>
      sceneCoverageList
        .filter((item) => item.status === 'missing' || item.status === 'incomplete')
        .map((item) => item.scene.id),
    [sceneCoverageList]
  );

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSnapshotName(`${project.title.slice(0, 32)} · Subtitle`);
      refreshModelCacheStatus();
      loadSnapshots();
    } else {
      setPreviewPlaying(false);
      previewAudioRef.current?.pause();
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (
      isOpen &&
      sceneSelectSignal > 0 &&
      sceneSelectSignal !== lastSceneSignalRef.current &&
      preselectedSceneIds &&
      preselectedSceneIds.length > 0
    ) {
      lastSceneSignalRef.current = sceneSelectSignal;
      setTranscriptionScope('selected');
      setSelectedSceneIds(preselectedSceneIds);
      setActiveTab('transcribe');
    }
  }, [isOpen, sceneSelectSignal, preselectedSceneIds]);

  const refreshModelCacheStatus = async () => {
    const next: Record<string, boolean> = {};
    for (const m of WHISPER_MODELS) {
      next[m.id] = await checkWhisperModelCached(m.id);
    }
    setModelCacheMap(next);
  };

  const loadSnapshots = async () => {
    try {
      const list = await subtitleSnapshotStore.getAllSnapshots();
      setSnapshots(list);
    } catch {}
  };

  const updateSettings = useCallback(
    (patch: Partial<SubtitleSettings>) => {
      const merged = normalizeSubtitleSettings({ ...settings, ...patch });
      const updatedTracks =
        typeof patch.enabled === 'boolean'
          ? project.timeline.tracks.map((t) =>
              t.id === 't1' || t.type === 'subtitles' ? { ...t, muted: !patch.enabled } : t
            )
          : project.timeline.tracks;

      onUpdateProject({
        ...project,
        timeline: {
          ...project.timeline,
          tracks: updatedTracks,
        },
        subtitles: {
          ...project.subtitles,
          settings: merged,
        },
        exportSettings: {
          ...project.exportSettings,
          burnSubtitles: merged.enabled,
        },
      });
    },
    [onUpdateProject, project, settings]
  );

  const commitCuesWithHistory = useCallback(
    (nextCues: SubtitleCue[], nextWords?: SubtitleWord[]) => {
      setUndoStack((prev) => [
        ...prev.slice(-39),
        { cues: project.subtitles?.cues || [], words: masterWords },
      ]);
      setRedoStack([]);
      const resolvedWords = nextWords ?? masterWords;
      if (nextWords) setMasterWords(nextWords);

      const t1Clips = nextCues.map((c, idx) => ({
        id: `t1-clip-${c.id}`,
        trackId: 't1',
        sceneId: c.sceneId,
        title: c.text.slice(0, 32) || `Sub #${idx + 1}`,
        startTime: c.startTime,
        duration: Math.max(0.15, c.endTime - c.startTime),
        type: 'subtitle' as const,
      }));

      onUpdateProject({
        ...project,
        timeline: {
          ...project.timeline,
          tracks: project.timeline.tracks.map((t) =>
            t.id === 't1' || t.type === 'subtitles' ? { ...t, clips: t1Clips } : t
          ),
        },
        subtitles: {
          ...project.subtitles,
          settings: { ...settings, enabled: true },
          cues: nextCues,
        },
        exportSettings: {
          ...project.exportSettings,
          burnSubtitles: true,
        },
      });
    },
    [masterWords, onUpdateProject, project, settings]
  );

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, { cues, words: masterWords }]);
    setUndoStack((u) => u.slice(0, -1));
    setMasterWords(prev.words);
    onUpdateProject({
      ...project,
      subtitles: { ...project.subtitles, cues: prev.cues },
    });
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, { cues, words: masterWords }]);
    setRedoStack((r) => r.slice(0, -1));
    setMasterWords(next.words);
    onUpdateProject({
      ...project,
      subtitles: { ...project.subtitles, cues: next.cues },
    });
  };

  // --- REAL WHISPER TRANSCRIPTION (FULL PROJECT OR SELECTED SCENES) ---
  const handleStartTranscription = useCallback(
    async (overrideOpts?: { scope?: 'all' | 'selected'; sceneIds?: string[] }) => {
      if (isTranscribing) return;
      const scope = overrideOpts?.scope ?? transcriptionScope;
      const targetSceneIds =
        overrideOpts?.sceneIds ??
        (scope === 'selected' ? selectedSceneIds : undefined);

      if (scope === 'selected' && (!targetSceneIds || targetSceneIds.length === 0)) {
        setTransProgress((prev) => ({
          ...prev,
          phase: 'error',
          message: 'Pilih minimal 1 adegan yang ingin dibuat ulang subtitlenya.',
          error: 'Belum ada adegan yang dicentang pada mode Buat Ulang Per Scene.',
        }));
        return;
      }

      setIsTranscribing(true);
      setEditorNotice('');
      setTransProgress({
        phase: 'extracting_audio',
        message:
          scope === 'selected' && targetSceneIds
            ? `Mengekstrak audio ${targetSceneIds.length} adegan terpilih ke Mono 16kHz...`
            : 'Mengekstrak & menyiapkan audio per adegan ke Mono 16kHz...',
        modelProgressPct: 0,
        currentChunk: 0,
        totalChunks: 0,
        transcriptionPct: 0,
        wordCount: 0,
      });

      const session = new SubtitleTranscriptionSession();
      sessionRef.current = session;

      try {
        const extracted = await extractSceneAudioSlots16k(
          project,
          scope === 'selected' ? targetSceneIds : undefined
        );

        if (extracted.sceneSlots.length === 0) {
          if (scope === 'all' && project.globalNarration?.assetId) {
            const globalExtracted = await extractProjectTimelineAudio16k(project);
            const result = await session.transcribeSamples(
              globalExtracted.samples,
              globalExtracted.sampleRate,
              {
                modelId: settings.whisperModel || 'Xenova/whisper-tiny',
                language: settings.language || 'auto',
                settings,
              },
              (prog) => setTransProgress(prog)
            );
            const taggedCues = assignSceneIdsToCues(result.cues, extracted.allSlots);
            setMasterWords(result.words);
            commitCuesWithHistory(taggedCues, result.words);
            refreshModelCacheStatus();
            setEditorNotice(
              `Berhasil membuat ${taggedCues.length} baris subtitle (${result.words.length} kata presisi) dari ${globalExtracted.sourceLabel}.`
            );
            return;
          }
          throw new Error(
            'Adegan yang dipilih belum memiliki berkas suara (WAV/MP3). Pastikan audio sudah dibuat atau diunggah terlebih dahulu.'
          );
        }

        const result = await session.transcribeSceneSlots(
          extracted.sceneSlots,
          {
            modelId: settings.whisperModel || 'Xenova/whisper-tiny',
            language: settings.language || 'auto',
            settings,
          },
          (prog) => setTransProgress(prog)
        );

        if (scope === 'selected' && targetSceneIds && targetSceneIds.length > 0) {
          const regenIds = extracted.sceneSlots.map((s) => s.scene.id);
          const merged = mergeRegeneratedSceneCues(
            cues,
            result.cues,
            regenIds,
            extracted.allSlots,
            settings.minCueGap ?? 0.04
          );
          setMasterWords(merged.words);
          commitCuesWithHistory(merged.cues, merged.words);
          refreshModelCacheStatus();
          const skippedInfo =
            extracted.skippedScenes.length > 0
              ? ` (${extracted.skippedScenes.length} adegan tanpa audio dilewati)`
              : '';
          setEditorNotice(
            `Berhasil membuat ulang subtitle untuk ${regenIds.length} adegan terpilih (+${result.cues.length} baris baru, total ${merged.cues.length} baris)${skippedInfo}.`
          );
        } else {
          setMasterWords(result.words);
          commitCuesWithHistory(result.cues, result.words);
          refreshModelCacheStatus();
          const skippedInfo =
            extracted.skippedScenes.length > 0
              ? ` · ${extracted.skippedScenes.length} adegan tanpa audio dilewati`
              : '';
          setEditorNotice(
            `Berhasil membuat ${result.cues.length} baris subtitle (${result.words.length} kata presisi) dari ${extracted.sceneSlots.length} adegan${skippedInfo}.`
          );
        }
      } catch (err: any) {
        const msg = err?.message || String(err) || 'Gagal melakukan transkripsi audio.';
        setTransProgress((prev) => ({
          ...prev,
          phase: /dibatalkan/i.test(msg) ? 'cancelled' : 'error',
          message: msg,
          error: msg,
        }));
      } finally {
        session.dispose();
        sessionRef.current = null;
        setIsTranscribing(false);
      }
    },
    [
      commitCuesWithHistory,
      cues,
      isTranscribing,
      project,
      selectedSceneIds,
      settings,
      transcriptionScope,
    ]
  );

  useEffect(() => {
    if (isOpen && autoStartSignal > 0 && autoStartSignal !== lastAutoSignalRef.current) {
      lastAutoSignalRef.current = autoStartSignal;
      setTranscriptionScope('all');
      setActiveTab('transcribe');
      const timer = setTimeout(() => {
        handleStartTranscription({ scope: 'all' });
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [isOpen, autoStartSignal, handleStartTranscription]);

  const handleCancelTranscription = () => {
    sessionRef.current?.cancel();
  };

  // --- PREVIEW CANVAS RENDERER (TIMELINE PROJECT) ---
  const renderModalPreviewFrame = useCallback(
    (time: number) => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const width = canvas.width;
      const height = canvas.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#08090d';
      ctx.fillRect(0, 0, width, height);

      if (slots.length > 0) {
        const slot = slots.find((s) => time >= s.start && time < s.end) || slots[slots.length - 1];
        const img = sceneImages.get(slot.scene.id);
        if (img && img.naturalWidth > 0) {
          const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
          const canvasRatio = width / Math.max(1, height);
          let dw = width;
          let dh = height;
          if (imgRatio > canvasRatio) {
            dh = height;
            dw = height * imgRatio;
          } else {
            dw = width;
            dh = width / imgRatio;
          }
          ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
        } else {
          ctx.fillStyle = '#141624';
          ctx.fillRect(0, 0, width, height);
          ctx.fillStyle = '#a1a1aa';
          ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`Adegan #${slot.scene.order}: ${slot.scene.title}`, width / 2, height / 2);
        }
      }

      const subTrack = project.timeline.tracks.find((t) => t.id === 't1' || t.type === 'subtitles');
      drawStyledSubtitle(
        ctx,
        { settings, cues },
        width,
        height,
        time,
        Boolean(subTrack?.muted)
      );
    },
    [cues, project.timeline.tracks, sceneImages, settings, slots]
  );

  const syncModalAudio = useCallback(
    (time: number, playing: boolean) => {
      if (!previewAudioRef.current) previewAudioRef.current = new Audio();
      const audioEl = previewAudioRef.current;
      audioEl.playbackRate = playbackSpeed;
      if (!playing || slots.length === 0) {
        if (!audioEl.paused) audioEl.pause();
        return;
      }

      const activeSlot = slots.find((s) => time >= s.start && time < s.end);
      if (!activeSlot) {
        if (!audioEl.paused) audioEl.pause();
        return;
      }
      const introDelay = activeSlot.scene.syncMetadata?.introDelay ?? 0.2;
      const offset = time - (activeSlot.start + introDelay);
      const url = sceneAudioUrls.get(activeSlot.scene.id);
      if (!url || offset < 0) {
        if (!audioEl.paused) audioEl.pause();
        return;
      }

      if (activePreviewSceneRef.current !== activeSlot.scene.id || audioEl.src !== url) {
        activePreviewSceneRef.current = activeSlot.scene.id;
        audioEl.src = url;
        audioEl.currentTime = Math.max(0, offset);
        audioEl.play().catch(() => {});
      } else {
        const targetEnd = activeSlot.scene.actualAudioDuration || activeSlot.dur;
        if (offset < targetEnd) {
          if (Math.abs((audioEl.currentTime || 0) - offset) > 0.4) {
            audioEl.currentTime = Math.max(0, offset);
          }
          if (audioEl.paused && !audioEl.ended) audioEl.play().catch(() => {});
        } else if (!audioEl.paused) {
          audioEl.pause();
        }
      }
    },
    [playbackSpeed, sceneAudioUrls, slots]
  );

  useEffect(() => {
    if (!isOpen || activeTab !== 'style') return;
    if (!previewPlaying) {
      syncModalAudio(previewTimeRef.current, false);
      renderModalPreviewFrame(previewTimeRef.current);
      return;
    }

    let rafId = 0;
    let lastPerf = performance.now();
    let lastUi = performance.now();
    syncModalAudio(previewTimeRef.current, true);

    const tick = (now: number) => {
      const dt = ((now - lastPerf) / 1000) * playbackSpeed;
      lastPerf = now;
      const nextTime = previewTimeRef.current + dt;
      if (nextTime >= totalDuration) {
        previewTimeRef.current = 0;
        setPreviewTime(0);
        setPreviewPlaying(false);
        renderModalPreviewFrame(0);
        syncModalAudio(0, false);
        return;
      }
      previewTimeRef.current = nextTime;
      renderModalPreviewFrame(nextTime);
      syncModalAudio(nextTime, true);
      if (now - lastUi > 90) {
        setPreviewTime(nextTime);
        lastUi = now;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    isOpen,
    activeTab,
    previewPlaying,
    playbackSpeed,
    totalDuration,
    renderModalPreviewFrame,
    syncModalAudio,
  ]);

  useEffect(() => {
    if (isOpen && activeTab === 'style' && !previewPlaying) {
      renderModalPreviewFrame(previewTime);
    }
  }, [isOpen, activeTab, previewTime, previewPlaying, settings, cues, renderModalPreviewFrame]);

  const seekPreviewTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(totalDuration, sec));
    previewTimeRef.current = clamped;
    setPreviewTime(clamped);
    onSeekTimeline?.(clamped);
    renderModalPreviewFrame(clamped);
  };

  const jumpToAdjacentCue = (dir: -1 | 1) => {
    if (cues.length === 0) return;
    const t = previewTimeRef.current;
    if (dir === -1) {
      const prev = [...cues].reverse().find((c) => c.startTime < t - 0.15);
      seekPreviewTo(prev ? prev.startTime : cues[0].startTime);
    } else {
      const next = cues.find((c) => c.startTime > t + 0.15);
      seekPreviewTo(next ? next.startTime : cues[cues.length - 1].startTime);
    }
  };

  // --- SEGMENTATION & EDITOR ACTIONS ---
  const handleResegment = () => {
    const sourceWords: SubtitleWord[] =
      masterWords.length > 0
        ? masterWords
        : cues.flatMap((c) => {
            const ownerScene = resolveSceneIdForCue(c, timelineAudioSlots);
            const rawWords =
              c.words && c.words.length > 0
                ? c.words
                : redistributeWordsWithinBounds(undefined, c.startTime, c.endTime, c.text);
            return rawWords.map((w) => ({
              ...w,
              ...(ownerScene ? { sceneId: ownerScene } : {}),
            }));
          });
    if (sourceWords.length === 0) {
      setEditorNotice('Belum ada kata subtitle untuk disegmentasi ulang.');
      return;
    }
    const nextCues = segmentWordsIntoCues(sourceWords, settings);
    commitCuesWithHistory(nextCues, sourceWords);
    setEditorNotice(`Segmentasi diperbarui menjadi ${nextCues.length} baris subtitle.`);
  };

  const handleApplyGlobalShift = (delta: number) => {
    if (!delta) return;
    const shifted = applyGlobalTimeShiftToCues(cues, delta);
    const shiftedMaster = masterWords.map((w) => {
      const dur = Math.max(0.04, w.end - w.start);
      const ws = Math.max(0, w.start + delta);
      return { ...w, start: ws, end: Math.max(ws + dur, w.end + delta) };
    });
    commitCuesWithHistory(shifted, shiftedMaster);
    updateSettings({ globalTimeShift: 0 });
    setGlobalShiftInput(0);
    setEditorNotice(
      `Pergeseran waktu ${delta > 0 ? '+' : ''}${delta.toFixed(2)} detik diterapkan ke seluruh baris.`
    );
  };

  const handleCueChange = (cueId: string, patch: { startTime?: number; endTime?: number; text?: string }) => {
    const next = cues.map((c) => {
      if (c.id !== cueId) return c;
      const startTime = Math.max(0, patch.startTime ?? c.startTime);
      const endTime = Math.max(startTime + 0.12, patch.endTime ?? c.endTime);
      const text = patch.text ?? c.text;
      const words = redistributeWordsWithinBounds(c.words, startTime, endTime, text);
      return { ...c, startTime, endTime, text, words };
    });
    commitCuesWithHistory(resolveCueCollisions(next, 0.02));
  };

  const handleWordDurationAdjust = (cueId: string, wordId: string, deltaSec: number) => {
    const next = cues.map((c) => {
      if (c.id !== cueId || !c.words) return c;
      const nextWords = c.words.map((w) => {
        if (w.id !== wordId) return w;
        const nextEnd = Math.max(w.start + 0.08, w.end + deltaSec);
        return { ...w, end: Math.round(nextEnd * 1000) / 1000 };
      });
      const lastEnd = nextWords[nextWords.length - 1]?.end ?? c.endTime;
      return {
        ...c,
        endTime: Math.max(c.endTime, lastEnd),
        words: nextWords,
      };
    });
    commitCuesWithHistory(resolveCueCollisions(next, 0.02));
  };

  const handleApplyDictionary = () => {
    saveCorrectionRulesText(rulesText);
    const { cues: corrected, replacementCount } = applyCorrectionDictionary(cues, rulesText);
    if (replacementCount > 0) {
      commitCuesWithHistory(corrected);
    }
    setDictNotice(
      replacementCount > 0
        ? `Berhasil menerapkan ${replacementCount} perbaikan kata dari kamus.`
        : 'Tidak ada kata yang cocok dengan aturan kamus saat ini.'
    );
  };

  const handleAddQuickRule = () => {
    if (!quickWrong.trim() || !quickRight.trim()) return;
    const line = `${quickWrong.trim()} => ${quickRight.trim()}`;
    const updated = rulesText.trim() ? `${rulesText.trim()}\n${line}` : line;
    setRulesText(updated);
    saveCorrectionRulesText(updated);
    setQuickWrong('');
    setQuickRight('');
    setDictNotice(`Aturan "${line}" ditambahkan dan disimpan.`);
  };

  const handleSaveSnapshot = async () => {
    const title = snapshotName.trim() || `${project.title} (${new Date().toLocaleTimeString()})`;
    const snap: SubtitleProjectSnapshot = {
      id: `subsnap-${Date.now()}`,
      projectId: project.id,
      name: title,
      sourceType: 'timeline',
      durationSeconds: totalDuration,
      settings,
      cues,
      words: masterWords,
      correctionRulesText: rulesText,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await subtitleSnapshotStore.saveSnapshot(snap);
    await loadSnapshots();
    setSnapshotNotice(`Proyek subtitle "${title}" tersimpan di IndexedDB.`);
  };

  const handleLoadSnapshot = (snap: SubtitleProjectSnapshot) => {
    setRulesText(snap.correctionRulesText || DEFAULT_CORRECTION_RULES_TEXT);
    saveCorrectionRulesText(snap.correctionRulesText || DEFAULT_CORRECTION_RULES_TEXT);
    setMasterWords(snap.words || []);
    onUpdateProject({
      ...project,
      subtitles: {
        settings: normalizeSubtitleSettings(snap.settings),
        cues: snap.cues || [],
      },
      exportSettings: {
        ...project.exportSettings,
        burnSubtitles: snap.settings?.enabled ?? true,
      },
    });
    setSnapshotNotice(`Proyek "${snap.name}" dimuat (${snap.cues?.length || 0} baris).`);
    setActiveTab('editor');
  };

  if (!isOpen) return null;

  const sceneWithAudioCount = project.scenes.filter((s) => Boolean(s.audioAssetId)).length;
  const totalWordCount =
    masterWords.length ||
    cues.reduce((acc, c) => acc + (c.words?.length || c.text.trim().split(/\s+/).filter(Boolean).length), 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl max-h-[92vh] bg-[#0b0d14] border border-[#23273a] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-zinc-100">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-[#10131e] border-b border-[#1f2335] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-purple-400 shrink-0" />
              <span className="truncate">Mesin Subtitle Otomatis AI (Audio Timeline Video)</span>
            </h2>
            <div className="text-xs text-zinc-400 flex items-center gap-2 mt-0.5 tabular-nums">
              <span>{cues.length} baris subtitle</span>
              <span aria-hidden="true">·</span>
              <span>{totalWordCount} kata terdeteksi</span>
              <span aria-hidden="true">·</span>
              <span>{totalDuration.toFixed(1)} detik</span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Toggle Gunakan / Tanpa Subtitle */}
            <button
              onClick={() => updateSettings({ enabled: !settings.enabled })}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors flex items-center gap-2 whitespace-nowrap ${
                settings.enabled
                  ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300 hover:bg-emerald-900/70'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
              }`}
              title="Aktifkan atau matikan subtitle di video hasil akhir"
            >
              {settings.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{settings.enabled ? 'Beri Subtitle: Aktif' : 'Tanpa Subtitle'}</span>
            </button>

            <button
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="p-2 rounded-lg bg-[#161928] border border-[#252a40] text-zinc-300 hover:text-white disabled:opacity-35"
              title="Urungkan (Undo)"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className="p-2 rounded-lg bg-[#161928] border border-[#252a40] text-zinc-300 hover:text-white disabled:opacity-35"
              title="Ulangi (Redo)"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            <button
              onClick={handleSaveSnapshot}
              className="px-3 py-1.5 rounded-lg bg-[#161928] border border-[#272d45] hover:border-purple-500/60 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 whitespace-nowrap"
              title="Simpan state subtitle ke IndexedDB"
            >
              <Save className="w-3.5 h-3.5 text-purple-400" />
              <span>Simpan</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-[#161928] hover:bg-zinc-800 text-zinc-400 hover:text-white"
              title="Tutup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 py-2 bg-[#0d0f18] border-b border-[#1c2030] flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'transcribe', label: '1. Transkripsi AI (Whisper)', icon: Wand2 },
              { id: 'editor', label: '2. Editor & Waktu', icon: FileText },
              { id: 'dictionary', label: '3. Kamus Koreksi', icon: BookOpen },
              { id: 'style', label: '4. Gaya & Preview', icon: Palette },
              { id: 'export', label: '5. Ekspor & Proyek', icon: Download },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-purple-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#161927]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* TAB 1: TRANSKRIPSI WHISPER AI */}
          {activeTab === 'transcribe' && (
            <div className="space-y-5 max-w-4xl mx-auto">
              {/* Source Summary: Audio Timeline Video Proyek */}
              <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2.5 rounded-xl bg-purple-950/60 border border-purple-500/30 text-purple-300 shrink-0">
                    <Film className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white">Sumber Audio: Audio Timeline Video Proyek</div>
                    <div className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                      {sceneWithAudioCount}/{project.scenes.length} adegan memiliki suara WAV/MP3 · Total durasi {totalDuration.toFixed(1)} detik
                    </div>
                  </div>
                </div>
                <span className="text-xs font-semibold text-emerald-400">Tersinkronisasi dengan Timeline</span>
              </div>

              {/* Whisper Model Selection */}
              <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-zinc-300">Model Speech-to-Text AI (Whisper Lokal di Browser)</div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-zinc-400">Bahasa Ucapan:</label>
                    <select
                      value={settings.language || 'auto'}
                      onChange={(e) => updateSettings({ language: e.target.value })}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0a0c13] border border-[#262b42] text-xs text-white"
                    >
                      {WHISPER_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {WHISPER_MODELS.map((m) => {
                    const selected = (settings.whisperModel || 'Xenova/whisper-tiny') === m.id;
                    const cached = Boolean(modelCacheMap[m.id]);
                    return (
                      <button
                        key={m.id}
                        onClick={() => updateSettings({ whisperModel: m.id })}
                        className={`p-3.5 rounded-xl border text-left transition-colors ${
                          selected
                            ? 'bg-purple-950/40 border-purple-500'
                            : 'bg-[#0b0d14] border-[#202436] hover:border-zinc-600'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-white">{m.name}</span>
                          <span className="text-[11px] font-mono text-zinc-400 tabular-nums">{m.sizeLabel}</span>
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">{m.speedNote}</p>
                        <div className="mt-2 text-[11px] font-medium">
                          {cached ? (
                            <span className="text-emerald-400">Siap di cache browser</span>
                          ) : (
                            <span className="text-zinc-500">Unduh otomatis saat dijalankan</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Preset jumlah kata per baris sebelum generate */}
                <div className="pt-2 border-t border-[#1d2133] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-zinc-300">
                    <span>Pola Segmentasi Baris:</span>
                    {(
                      [
                        { id: '1-3', label: '1–3 Kata (Viral Pendek)' },
                        { id: '4-5', label: '4–5 Kata (Standar Video)' },
                        { id: 'custom', label: 'Kustom' },
                      ] as { id: SubtitleWordsPerLinePreset; label: string }[]
                    ).map((p) => (
                      <button
                        key={p.id}
                        onClick={() => updateSettings({ wordsPerLinePreset: p.id })}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                          settings.wordsPerLinePreset === p.id
                            ? 'bg-purple-600 text-white'
                            : 'bg-[#171a29] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mode muncul teks subtitle: Per Baris vs Blub-Blub Per Kata Ucapan */}
                <div className="pt-2 border-t border-[#1d2133] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                    <span>Mode Muncul Teks Ucapan:</span>
                    {(
                      [
                        { id: 'line', label: 'Baris Penuh' },
                        { id: 'bubble-progressive', label: 'Blub-Blub Per Kata (Bertahap)' },
                        { id: 'bubble-single', label: 'Blub-Blub 1 Kata Aktif' },
                      ] as { id: SubtitleWordSyncMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => updateSettings({ wordSyncMode: m.id })}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                          (settings.wordSyncMode || 'line') === m.id
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#171a29] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Target Adegan: Semua Adegan vs Buat Ulang Per Scene */}
              <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-zinc-200">
                      Cakupan Pembuatan Subtitle (Semua atau Pilih Per Scene)
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      Buat semua adegan terlebih dahulu, lalu pilih ulang hanya adegan yang kurang/terpotong tanpa mengganggu adegan lain.
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg bg-[#090b12] border border-[#252a40] p-0.5">
                    <button
                      type="button"
                      onClick={() => setTranscriptionScope('all')}
                      className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                        transcriptionScope === 'all'
                          ? 'bg-purple-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Semua Adegan ({project.scenes.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTranscriptionScope('selected');
                        if (selectedSceneIds.length === 0 && attentionSceneIds.length > 0) {
                          setSelectedSceneIds(attentionSceneIds);
                        }
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors flex items-center gap-1.5 ${
                        transcriptionScope === 'selected'
                          ? 'bg-purple-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <span>Pilih Per Scene ({selectedSceneIds.length})</span>
                      {attentionSceneIds.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded bg-amber-500/25 text-amber-300 text-[10px] font-bold">
                          {attentionSceneIds.length} perlu cek
                        </span>
                      )}
                    </button>
                  </div>
                </div>

                {transcriptionScope === 'selected' && (
                  <div className="pt-2 border-t border-[#1d2133] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-zinc-300 font-semibold">
                        Centang adegan yang ingin dibuat ulang ({selectedSceneIds.length} dipilih):
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {attentionSceneIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedSceneIds(attentionSceneIds)}
                            className="px-2.5 py-1 rounded-md bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/50 text-amber-200 text-[11px] font-bold"
                          >
                            Pilih yang Kosong / Kurang ({attentionSceneIds.length})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSceneIds(
                              sceneCoverageList
                                .filter((s) => s.status !== 'no-audio')
                                .map((s) => s.scene.id)
                            )
                          }
                          className="px-2.5 py-1 rounded-md bg-[#181c2b] hover:bg-[#22283d] text-zinc-200 text-[11px] font-semibold"
                        >
                          Pilih Semua
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSceneIds([])}
                          className="px-2.5 py-1 rounded-md bg-[#181c2b] hover:bg-[#22283d] text-zinc-400 hover:text-zinc-200 text-[11px] font-semibold"
                        >
                          Kosongkan
                        </button>
                      </div>
                    </div>

                    <div className="max-h-56 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {sceneCoverageList.map((item) => {
                        const checked = selectedSceneIds.includes(item.scene.id);
                        const disabled = item.status === 'no-audio';
                        return (
                          <label
                            key={item.scene.id}
                            className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-xs transition-colors ${
                              disabled
                                ? 'bg-[#090b10] border-[#191d2b] opacity-50 cursor-not-allowed'
                                : checked
                                  ? 'bg-purple-950/40 border-purple-500/70 cursor-pointer'
                                  : 'bg-[#0a0c13] border-[#1f2437] hover:border-zinc-600 cursor-pointer'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                disabled={disabled}
                                checked={checked}
                                onChange={() => {
                                  if (disabled) return;
                                  setSelectedSceneIds((prev) =>
                                    prev.includes(item.scene.id)
                                      ? prev.filter((id) => id !== item.scene.id)
                                      : [...prev, item.scene.id]
                                  );
                                }}
                                className="accent-purple-500 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-white truncate">
                                  #{item.scene.order} · {item.scene.title || `Adegan ${item.scene.order}`}
                                </div>
                                <div className="text-[10px] text-zinc-400 font-mono tabular-nums">
                                  {item.expectedAudioDur.toFixed(1)}d · {item.cueCount} baris subtitle
                                </div>
                              </div>
                            </div>

                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                item.status === 'no-audio'
                                  ? 'bg-zinc-800 text-zinc-400'
                                  : item.status === 'missing'
                                    ? 'bg-amber-950/80 border border-amber-600/50 text-amber-300'
                                    : item.status === 'incomplete'
                                      ? 'bg-orange-950/80 border border-orange-500/50 text-orange-300'
                                      : 'bg-emerald-950/70 border border-emerald-600/40 text-emerald-300'
                              }`}
                            >
                              {item.status === 'no-audio'
                                ? 'Tanpa Audio'
                                : item.status === 'missing'
                                  ? 'Kosong'
                                  : item.status === 'incomplete'
                                    ? `Kurang (${Math.round(item.coverageRatio * 100)}%)`
                                    : 'Lengkap'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Action & Real Progress */}
              <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-zinc-400 leading-relaxed">
                    Proses terisolasi per adegan di Web Worker (Mono 16kHz · timestamp per kata · bebas potong antar adegan).
                  </div>

                  <div className="flex items-center gap-2">
                    {isTranscribing ? (
                      <button
                        onClick={handleCancelTranscription}
                        className="px-4 py-2.5 rounded-xl bg-red-600/80 hover:bg-red-600 text-white text-xs font-bold whitespace-nowrap"
                      >
                        Batalkan Proses
                      </button>
                    ) : (
                      <button
                        onClick={() => handleStartTranscription()}
                        disabled={transcriptionScope === 'selected' && selectedSceneIds.length === 0}
                        className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-emerald-600 hover:from-purple-500 hover:to-emerald-500 disabled:opacity-45 text-white text-xs font-extrabold flex items-center gap-2 shadow-lg whitespace-nowrap"
                      >
                        <Wand2 className="w-4 h-4" />
                        <span>
                          {transcriptionScope === 'selected'
                            ? `Buat Ulang Subtitle (${selectedSceneIds.length} Adegan Terpilih)`
                            : 'Mulai Buat Subtitle Semua Adegan'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {transProgress.phase !== 'idle' && (
                  <div className="p-3.5 rounded-xl bg-[#0a0c13] border border-[#1d2234] space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-white flex items-center gap-2">
                        {isTranscribing && <Loader2 className="w-4 h-4 animate-spin text-purple-400" />}
                        {transProgress.phase === 'complete' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                        {transProgress.phase === 'error' && <AlertCircle className="w-4 h-4 text-red-400" />}
                        <span>{transProgress.message}</span>
                      </span>
                      <span className="font-mono text-zinc-400 tabular-nums">
                        {transProgress.wordCount} kata · Bagian {transProgress.currentChunk}/{transProgress.totalChunks || 1}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[11px] font-bold text-cyan-300 light:text-[#0d0f17] tabular-nums">
                        <span>Persiapan Model Whisper {transProgress.modelFile ? `(${transProgress.modelFile})` : ''}</span>
                        <span className="px-1.5 py-0.5 bg-[#00e5ff] text-[#090b10] border border-[#090b10] rounded-[3px] font-mono font-black">
                          {transProgress.modelProgressPct}%
                        </span>
                      </div>
                      {/* Paket Data Neural Chunky (Pengganti Garis Lurus) */}
                      <div
                        className="flex items-center gap-1 p-1 bg-[#080a12] light:bg-[#fff8e7] border-2 border-slate-500 light:border-[#0d0f17] rounded-[5px] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]"
                        role="progressbar"
                        aria-valuenow={transProgress.modelProgressPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        {Array.from({ length: 16 }).map((_, idx) => {
                          const pct = Math.max(0, Math.min(100, transProgress.modelProgressPct));
                          const filled = idx < Math.round((pct / 100) * 16);
                          const isTransfer = isTranscribing && pct < 100 && idx === Math.min(15, Math.round((pct / 100) * 16));
                          return (
                            <div
                              key={idx}
                              className={`flex-1 h-3 border border-[#090b10] rounded-[2px] transition-colors ${
                                isTransfer
                                  ? 'bg-[#ffe500] nb-packet-hop'
                                  : filled
                                    ? idx % 2 === 0
                                      ? 'bg-[#00e5ff]'
                                      : 'bg-[#8b5cf6]'
                                    : 'bg-[#1a2038] light:bg-[#e2e8f0]'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[11px] font-bold text-lime-300 light:text-[#0d0f17] tabular-nums">
                        <span>Progres Transkripsi Audio</span>
                        <span className="px-1.5 py-0.5 bg-[#a3e635] text-[#090b10] border border-[#090b10] rounded-[3px] font-mono font-black">
                          {transProgress.transcriptionPct}%
                        </span>
                      </div>
                      {/* Spektrum Token Suara Multi-Bar (Pengganti Garis Polos) */}
                      <div
                        className="flex items-end gap-1 h-8 p-1 bg-[#080a12] light:bg-[#fff8e7] border-2 border-slate-400 light:border-[#0d0f17] rounded-[5px] shadow-[2px_2px_0px_#000] light:shadow-[2px_2px_0px_#0d0f17]"
                        role="progressbar"
                        aria-valuenow={transProgress.transcriptionPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        {Array.from({ length: 20 }).map((_, idx) => {
                          const pct = Math.max(0, Math.min(100, transProgress.transcriptionPct));
                          const filledIdx = Math.round((pct / 100) * 20);
                          const isActive = isTranscribing && pct < 100 && idx === Math.min(19, filledIdx);
                          const barPalette = ['bg-[#a3e635]', 'bg-[#00e5ff]', 'bg-[#ffe500]', 'bg-[#ff3d8b]'];
                          return (
                            <div
                              key={idx}
                              style={{ animationDelay: `${(idx % 5) * 120}ms` }}
                              className={`flex-1 rounded-[2px] border border-[#090b10] h-full ${
                                isActive
                                  ? 'bg-[#ff6b2b] nb-wave-bar ring-1 ring-white'
                                  : idx < filledIdx
                                    ? `${barPalette[idx % barPalette.length]} ${isTranscribing ? 'nb-wave-bar' : ''}`
                                    : 'bg-[#1a2038] light:bg-[#e2e8f0] h-2 opacity-75'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {transProgress.phase === 'error' && (
                      <div className="p-3 rounded-lg bg-red-950/50 border border-red-700/50 text-xs text-red-200 flex items-center justify-between gap-3">
                        <span>{transProgress.error}</span>
                        <button
                          onClick={() => handleStartTranscription()}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold flex items-center gap-1.5 shrink-0"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Coba Lagi</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {editorNotice && (
                  <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-700/40 text-xs text-emerald-300 flex items-center justify-between gap-2">
                    <span>{editorNotice}</span>
                    <button
                      onClick={() => setActiveTab('editor')}
                      className="px-2.5 py-1 rounded bg-emerald-600 text-white font-bold shrink-0"
                    >
                      Buka Editor & Waktu
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: EDITOR & SEGMENTASI */}
          {activeTab === 'editor' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-200">Pengaturan Segmentasi Baris</span>
                    <button
                      onClick={handleResegment}
                      className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold"
                    >
                      Terapkan Segmentasi Ulang
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Preset Kata</label>
                      <select
                        value={settings.wordsPerLinePreset || '4-5'}
                        onChange={(e) =>
                          updateSettings({ wordsPerLinePreset: e.target.value as SubtitleWordsPerLinePreset })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#0a0c13] border border-[#252a40] text-white"
                      >
                        <option value="1-3">1–3 Kata</option>
                        <option value="4-5">4–5 Kata</option>
                        <option value="custom">Kustom</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Maks Kata</label>
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={settings.maxWordsPerLine ?? 5}
                        onChange={(e) =>
                          updateSettings({
                            wordsPerLinePreset: 'custom',
                            maxWordsPerLine: Math.max(1, Number(e.target.value) || 5),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#0a0c13] border border-[#252a40] text-white font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Maks Karakter</label>
                      <input
                        type="number"
                        min={12}
                        max={84}
                        value={settings.maxCharsPerLine ?? 42}
                        onChange={(e) =>
                          updateSettings({ maxCharsPerLine: Math.max(12, Number(e.target.value) || 42) })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#0a0c13] border border-[#252a40] text-white font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Maks Durasi (d)</label>
                      <input
                        type="number"
                        step={0.1}
                        min={1}
                        max={10}
                        value={settings.maxCueDuration ?? 4.5}
                        onChange={(e) =>
                          updateSettings({ maxCueDuration: Math.max(1, Number(e.target.value) || 4.5) })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#0a0c13] border border-[#252a40] text-white font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Ambang Jeda (d)</label>
                      <input
                        type="number"
                        step={0.05}
                        min={0.15}
                        max={2.0}
                        value={settings.pauseThreshold ?? 0.45}
                        onChange={(e) =>
                          updateSettings({ pauseThreshold: Math.max(0.15, Number(e.target.value) || 0.45) })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#0a0c13] border border-[#252a40] text-white font-mono tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-5 p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-zinc-200">Geser Waktu Global (Presisi 10ms)</span>
                    <span className="font-mono text-purple-300 tabular-nums">
                      {globalShiftInput > 0 ? '+' : ''}
                      {globalShiftInput.toFixed(2)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.01}
                    value={globalShiftInput}
                    onChange={(e) => setGlobalShiftInput(parseFloat(e.target.value))}
                    className="w-full accent-purple-500"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleApplyGlobalShift(globalShiftInput)}
                      disabled={globalShiftInput === 0 || cues.length === 0}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold"
                    >
                      Terapkan Pergeseran
                    </button>
                    <button
                      onClick={() => setGlobalShiftInput(0)}
                      className="px-3 py-1.5 rounded-lg bg-[#181c2b] text-zinc-300 text-xs font-semibold"
                    >
                      Reset 0.00s
                    </button>
                  </div>
                </div>
              </div>

              {/* Search & Replace + Cue Actions */}
              <div className="p-3 rounded-xl bg-[#111420] border border-[#202438] flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      placeholder="Cari teks..."
                      value={findText}
                      onChange={(e) => setFindText(e.target.value)}
                      className="pl-8 pr-2.5 py-1.5 rounded-lg bg-[#0a0c13] border border-[#24293d] text-xs text-white w-36 sm:w-44"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Ganti dengan..."
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0a0c13] border border-[#24293d] text-xs text-white w-36 sm:w-44"
                  />
                  <label className="text-[11px] text-zinc-400 flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={caseSensitiveSearch}
                      onChange={(e) => setCaseSensitiveSearch(e.target.checked)}
                    />
                    <span>Huruf Besar/Kecil</span>
                  </label>
                  <button
                    onClick={() => {
                      const res = findAndReplaceInCues(cues, findText, replaceText, caseSensitiveSearch);
                      if (res.replacementCount > 0) commitCuesWithHistory(res.cues);
                      setEditorNotice(`${res.replacementCount} kecocokan diganti.`);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#1b2033] hover:bg-[#242a44] text-xs font-bold text-zinc-100"
                  >
                    Ganti Semua
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const lastEnd = cues[cues.length - 1]?.endTime ?? 0;
                      const newCue: SubtitleCue = {
                        id: `cue-${Date.now()}`,
                        startTime: Math.round((lastEnd + 0.1) * 100) / 100,
                        endTime: Math.round((lastEnd + 2.5) * 100) / 100,
                        text: 'Baris subtitle baru',
                      };
                      newCue.words = redistributeWordsWithinBounds(
                        undefined,
                        newCue.startTime,
                        newCue.endTime,
                        newCue.text
                      );
                      commitCuesWithHistory([...cues, newCue]);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Baris</span>
                  </button>
                  <button
                    onClick={() => commitCuesWithHistory(resolveCueCollisions(cues, settings.minCueGap ?? 0.04))}
                    className="px-2.5 py-1.5 rounded-lg bg-[#171b2b] text-zinc-300 hover:text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    <span>Urutkan Waktu</span>
                  </button>
                  <button
                    onClick={() =>
                      commitCuesWithHistory(cues.filter((c) => c.text && c.text.trim().length > 0))
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#171b2b] text-zinc-300 hover:text-red-300 text-xs font-semibold"
                  >
                    Hapus Kosong
                  </button>
                </div>
              </div>

              {editorNotice && (
                <div className="px-3 py-2 rounded-lg bg-purple-950/40 border border-purple-700/40 text-xs text-purple-200">
                  {editorNotice}
                </div>
              )}

              {/* Filter Per Adegan & Buat Ulang Khusus Adegan */}
              <div className="p-3 rounded-xl bg-[#111420] border border-[#202438] flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-zinc-300">Filter Adegan:</span>
                  <select
                    value={editorSceneFilter}
                    onChange={(e) => setEditorSceneFilter(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#090b12] border border-[#252a40] text-white font-semibold max-w-xs"
                  >
                    <option value="all">Semua Adegan ({cues.length} baris)</option>
                    {sceneCoverageList.map((item) => (
                      <option key={item.scene.id} value={item.scene.id}>
                        #{item.scene.order} · {item.scene.title} ({item.cueCount} baris
                        {item.status === 'missing'
                          ? ' · Kosong'
                          : item.status === 'incomplete'
                            ? ' · Kurang'
                            : ''}
                        )
                      </option>
                    ))}
                  </select>
                </div>

                {editorSceneFilter !== 'all' ? (
                  <button
                    type="button"
                    disabled={isTranscribing}
                    onClick={() => {
                      setTranscriptionScope('selected');
                      setSelectedSceneIds([editorSceneFilter]);
                      setActiveTab('transcribe');
                      handleStartTranscription({ scope: 'selected', sceneIds: [editorSceneFilter] });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-45 text-white font-bold flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Buat Ulang Subtitle Adegan Ini</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTranscriptionScope('selected');
                      if (attentionSceneIds.length > 0) setSelectedSceneIds(attentionSceneIds);
                      setActiveTab('transcribe');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#181c2b] hover:bg-purple-600/30 border border-purple-500/40 text-purple-200 font-bold flex items-center gap-1.5"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Pilih Adegan Untuk Dibuat Ulang</span>
                  </button>
                )}
              </div>

              {/* Cues List */}
              {cues.length === 0 ? (
                <div className="p-8 rounded-xl bg-[#10131e] border border-[#1f2336] text-center space-y-2">
                  <div className="text-sm font-bold text-zinc-300">Belum ada baris subtitle</div>
                  <div className="text-xs text-zinc-500">
                    Jalankan Transkripsi AI (Whisper) dari audio timeline atau klik "Tambah Baris".
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {cues
                    .map((cue, origIndex) => ({
                      cue,
                      origIndex,
                      ownerSceneId: resolveSceneIdForCue(cue, timelineAudioSlots),
                    }))
                    .filter((row) => editorSceneFilter === 'all' || row.ownerSceneId === editorSceneFilter)
                    .map(({ cue, origIndex, ownerSceneId }) => {
                    const isExpanded = expandedCueId === cue.id;
                    const ownerScene = ownerSceneId
                      ? project.scenes.find((s) => s.id === ownerSceneId)
                      : undefined;
                    return (
                      <div
                        key={cue.id}
                        className="p-3 rounded-xl bg-[#111420] border border-[#202438] hover:border-[#343b5c] transition-colors space-y-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {ownerScene && (
                            <span
                              className="px-2 py-1 rounded bg-indigo-950/70 border border-indigo-500/40 text-[10px] font-bold text-indigo-200 shrink-0"
                              title={`Milik Adegan #${ownerScene.order}: ${ownerScene.title}`}
                            >
                              Sc #{ownerScene.order}
                            </span>
                          )}
                          <button
                            onClick={() => {
                              seekPreviewTo(cue.startTime);
                              setActiveTab('style');
                            }}
                            className="px-2 py-1 rounded bg-[#181c2c] hover:bg-purple-600 text-[11px] font-mono font-bold text-purple-300 hover:text-white tabular-nums"
                            title="Lompat preview ke waktu baris ini"
                          >
                            #{String(origIndex + 1).padStart(2, '0')} · Putar
                          </button>

                          <div className="flex items-center gap-1 text-xs font-mono tabular-nums">
                            <input
                              type="number"
                              step={0.05}
                              min={0}
                              value={Number(cue.startTime.toFixed(2))}
                              onChange={(e) =>
                                handleCueChange(cue.id, { startTime: parseFloat(e.target.value) || 0 })
                              }
                              className="w-20 px-2 py-1 rounded bg-[#090b12] border border-[#24293d] text-white text-center"
                            />
                            <span className="text-zinc-500">→</span>
                            <input
                              type="number"
                              step={0.05}
                              min={0.1}
                              value={Number(cue.endTime.toFixed(2))}
                              onChange={(e) =>
                                handleCueChange(cue.id, { endTime: parseFloat(e.target.value) || 0.2 })
                              }
                              className="w-20 px-2 py-1 rounded bg-[#090b12] border border-[#24293d] text-white text-center"
                            />
                            <span className="text-[11px] text-zinc-500 ml-1">
                              ({(cue.endTime - cue.startTime).toFixed(2)}d)
                            </span>
                          </div>

                          <input
                            type="text"
                            value={cue.text}
                            onChange={(e) => handleCueChange(cue.id, { text: e.target.value })}
                            className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[#090b12] border border-[#24293d] focus:border-purple-500 outline-none text-xs sm:text-sm text-white font-medium"
                          />

                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => commitCuesWithHistory(splitCueAtWordIndex(cues, cue.id))}
                              className="p-1.5 rounded bg-[#181c2c] hover:bg-zinc-700 text-zinc-300"
                              title="Pisah baris menjadi dua"
                            >
                              <Scissors className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => commitCuesWithHistory(mergeCueWithNext(cues, cue.id))}
                              disabled={origIndex >= cues.length - 1}
                              className="p-1.5 rounded bg-[#181c2c] hover:bg-zinc-700 text-zinc-300 disabled:opacity-30"
                              title="Gabung dengan baris berikutnya"
                            >
                              <Merge className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setExpandedCueId(isExpanded ? null : cue.id)}
                              className="p-1.5 rounded bg-[#181c2c] hover:bg-zinc-700 text-zinc-300"
                              title="Lihat & atur timestamp per kata"
                            >
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              onClick={() => commitCuesWithHistory(cues.filter((c) => c.id !== cue.id))}
                              className="p-1.5 rounded bg-[#181c2c] hover:bg-red-900/60 text-zinc-400 hover:text-red-300"
                              title="Hapus baris"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="pt-2 border-t border-[#1d2133] flex flex-wrap gap-2">
                            {(cue.words || redistributeWordsWithinBounds(undefined, cue.startTime, cue.endTime, cue.text)).map((w) => (
                              <div
                                key={w.id}
                                className="px-2.5 py-1.5 rounded-lg bg-[#0a0c14] border border-[#252a40] text-[11px] flex items-center gap-2 tabular-nums"
                              >
                                <span className="font-bold text-white">{w.text}</span>
                                <span className="font-mono text-zinc-400">
                                  {w.start.toFixed(2)}–{w.end.toFixed(2)}s
                                </span>
                                <button
                                  onClick={() => handleWordDurationAdjust(cue.id, w.id, -0.05)}
                                  className="px-1 rounded bg-[#1a1f31] hover:bg-zinc-700 text-zinc-300"
                                  title="Kurangi durasi kata 50ms"
                                >
                                  -
                                </button>
                                <button
                                  onClick={() => handleWordDurationAdjust(cue.id, w.id, 0.05)}
                                  className="px-1 rounded bg-[#1a1f31] hover:bg-zinc-700 text-zinc-300"
                                  title="Tambah durasi kata 50ms"
                                >
                                  +
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: KAMUS KOREKSI */}
          {activeTab === 'dictionary' && (
            <div className="space-y-4 max-w-4xl mx-auto">
              <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                <div className="text-xs font-bold text-zinc-200">
                  Tambah Aturan Kamus Cepat (Persisten di Browser)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Kata salah (misal: kreator lab)"
                    value={quickWrong}
                    onChange={(e) => setQuickWrong(e.target.value)}
                    className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-[#0a0c13] border border-[#24293d] text-xs text-white"
                  />
                  <span className="text-zinc-500 font-mono text-xs">=&gt;</span>
                  <input
                    type="text"
                    placeholder="Perbaikan benar (misal: Creator Labs)"
                    value={quickRight}
                    onChange={(e) => setQuickRight(e.target.value)}
                    className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-[#0a0c13] border border-[#24293d] text-xs text-white"
                  />
                  <button
                    onClick={handleAddQuickRule}
                    className="px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold"
                  >
                    Tambah Aturan
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-zinc-200">Daftar Aturan Kamus (Format: salah =&gt; benar)</div>
                    <div className="text-[11px] text-zinc-400">
                      Mendukung frasa multi-kata, pencocokan batas kata utuh, tidak peka huruf kapital, dan menjaga tanda baca asli.
                    </div>
                  </div>
                  <button
                    onClick={handleApplyDictionary}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold whitespace-nowrap"
                  >
                    Terapkan Kamus
                  </button>
                </div>

                <textarea
                  rows={10}
                  value={rulesText}
                  onChange={(e) => {
                    setRulesText(e.target.value);
                    saveCorrectionRulesText(e.target.value);
                  }}
                  className="w-full p-3 rounded-xl bg-[#090b12] border border-[#24293d] font-mono text-xs text-zinc-100 leading-relaxed focus:border-purple-500 outline-none"
                />

                {dictNotice && (
                  <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-700/40 text-xs text-emerald-300">
                    {dictNotice}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: GAYA & PREVIEW LANGSUNG */}
          {activeTab === 'style' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left: Live Video Canvas Preview */}
              <div className="lg:col-span-6 space-y-3">
                <div className="p-3 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-zinc-200">Preview Subtitle Timeline Video</span>
                    <button
                      onClick={() => updateSettings({ enabled: !settings.enabled })}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                        settings.enabled
                          ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                      }`}
                    >
                      {settings.enabled ? 'Subtitle Tampil' : 'Tanpa Subtitle'}
                    </button>
                  </div>

                  <div className={`${previewLayout.containerClass} rounded-xl overflow-hidden bg-black border border-zinc-800`}>
                    <canvas
                      ref={previewCanvasRef}
                      width={previewLayout.width}
                      height={previewLayout.height}
                      className="w-full h-full object-contain"
                    />
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.5, totalDuration)}
                    step={0.05}
                    value={Math.min(totalDuration, previewTime)}
                    onChange={(e) => seekPreviewTo(parseFloat(e.target.value))}
                    className="w-full accent-purple-500"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => jumpToAdjacentCue(-1)}
                        className="p-2 rounded-lg bg-[#181c2d] hover:bg-zinc-700 text-zinc-200"
                        title="Subtitle sebelumnya"
                      >
                        <SkipBack className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setPreviewPlaying(!previewPlaying)}
                        className="px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold flex items-center gap-1.5"
                      >
                        {previewPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>{previewPlaying ? 'Jeda' : 'Putar'}</span>
                      </button>
                      <button
                        onClick={() => jumpToAdjacentCue(1)}
                        className="p-2 rounded-lg bg-[#181c2d] hover:bg-zinc-700 text-zinc-200"
                        title="Subtitle berikutnya"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span className="text-zinc-300">
                        {previewTime.toFixed(2)}s / {totalDuration.toFixed(2)}s
                      </span>
                      <select
                        value={playbackSpeed}
                        onChange={(e) => setPlaybackSpeed(parseFloat(e.target.value))}
                        className="px-2 py-1 rounded bg-[#0a0c13] border border-[#24293d] text-white"
                        title="Kecepatan pemutaran"
                      >
                        {[0.5, 0.75, 1, 1.25, 1.5, 2].map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}x
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: Presets & Styling Controls */}
              <div className="lg:col-span-6 space-y-4">
                <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-2.5">
                  <div className="text-xs font-bold text-zinc-200">Preset Gaya Profesional</div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {(Object.keys(SUBTITLE_STYLE_PRESETS) as SubtitleStylePreset[]).map((presetKey) => {
                      const preset = SUBTITLE_STYLE_PRESETS[presetKey];
                      const active = settings.stylePreset === presetKey;
                      return (
                        <button
                          key={presetKey}
                          onClick={() => updateSettings(preset.patch)}
                          className={`p-2 rounded-lg border text-center transition-colors ${
                            active
                              ? 'bg-purple-600/25 border-purple-500 text-white'
                              : 'bg-[#0b0d14] border-[#22273a] text-zinc-400 hover:text-zinc-200'
                          }`}
                          title={preset.description}
                        >
                          <div className="text-xs font-bold">{preset.label}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Font</label>
                      <select
                        value={settings.fontFamily}
                        onChange={(e) => updateSettings({ fontFamily: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0a0c13] border border-[#24293d] text-white"
                      >
                        {FONT_FAMILIES.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Ketebalan</label>
                      <select
                        value={settings.fontWeight || '700'}
                        onChange={(e) =>
                          updateSettings({ fontWeight: e.target.value as SubtitleSettings['fontWeight'] })
                        }
                        className="w-full px-2.5 py-1.5 rounded bg-[#0a0c13] border border-[#24293d] text-white"
                      >
                        <option value="500">Medium (500)</option>
                        <option value="600">SemiBold (600)</option>
                        <option value="700">Bold (700)</option>
                        <option value="800">ExtraBold (800)</option>
                        <option value="900">Black (900)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Animasi Masuk/Keluar</label>
                      <select
                        value={settings.animation}
                        onChange={(e) =>
                          updateSettings({ animation: e.target.value as SubtitleSettings['animation'] })
                        }
                        className="w-full px-2.5 py-1.5 rounded bg-[#0a0c13] border border-[#24293d] text-white"
                      >
                        <option value="none">Tanpa Animasi</option>
                        <option value="fade">Fade Halus</option>
                        <option value="pop">Pop Dinamis</option>
                        <option value="typewriter">Ketik Kata</option>
                      </select>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#0a0c13] border border-[#24293d] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-bold text-zinc-200">
                        Mode Subtitle Mengikuti Ucapan Per Kata (Efek Blub-Blub)
                      </label>
                      <span className="text-[10px] font-mono text-emerald-400">
                        {(settings.wordSyncMode || 'line') === 'line' ? 'BARIS PENUH' : 'BLUB-BLUB AKTIF'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          {
                            id: 'line',
                            label: 'Baris Penuh',
                            desc: 'Tampil 1 baris utuh sekaligus',
                          },
                          {
                            id: 'bubble-progressive',
                            label: 'Blub-Blub Bertahap',
                            desc: 'Kata muncul satu per satu sesuai ucapan',
                          },
                          {
                            id: 'bubble-single',
                            label: 'Blub-Blub 1 Kata',
                            desc: 'Pop besar kata yang sedang diucapkan',
                          },
                        ] as { id: SubtitleWordSyncMode; label: string; desc: string }[]
                      ).map((mode) => {
                        const active = (settings.wordSyncMode || 'line') === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            onClick={() => updateSettings({ wordSyncMode: mode.id })}
                            className={`p-2 rounded-lg border text-left transition-colors ${
                              active
                                ? 'bg-emerald-600/20 border-emerald-500 text-white'
                                : 'bg-[#111420] border-[#22273a] text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <div className="text-[11px] font-bold">{mode.label}</div>
                            <div className="text-[10px] opacity-80 mt-0.5 leading-snug">{mode.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Warna Teks</label>
                      <input
                        type="color"
                        value={settings.color}
                        onChange={(e) => updateSettings({ color: e.target.value })}
                        className="w-full h-8 rounded bg-[#0a0c13] border border-[#24293d] cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Warna Kata Aktif</label>
                      <input
                        type="color"
                        value={settings.activeWordColor || '#FACC15'}
                        onChange={(e) => updateSettings({ activeWordColor: e.target.value })}
                        className="w-full h-8 rounded bg-[#0a0c13] border border-[#24293d] cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Warna Garis Tepi</label>
                      <input
                        type="color"
                        value={settings.outlineColor}
                        onChange={(e) => updateSettings({ outlineColor: e.target.value })}
                        className="w-full h-8 rounded bg-[#0a0c13] border border-[#24293d] cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Warna Latar</label>
                      <input
                        type="color"
                        value={settings.bgColor}
                        onChange={(e) => updateSettings({ bgColor: e.target.value })}
                        className="w-full h-8 rounded bg-[#0a0c13] border border-[#24293d] cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 tabular-nums">
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <span>Ukuran Font</span>
                        <span>{settings.fontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={18}
                        max={72}
                        value={settings.fontSize}
                        onChange={(e) => updateSettings({ fontSize: Number(e.target.value) })}
                        className="w-full accent-purple-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <span>Tebal Garis Tepi</span>
                        <span>{settings.outlineWidth}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={10}
                        value={settings.outlineWidth}
                        onChange={(e) => updateSettings({ outlineWidth: Number(e.target.value) })}
                        className="w-full accent-purple-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <span>Opasitas Latar</span>
                        <span>{Math.round((settings.bgOpacity ?? 0.65) * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={settings.bgOpacity}
                        onChange={(e) => updateSettings({ bgOpacity: Number(e.target.value) })}
                        className="w-full accent-purple-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <span>Spasi Antar Kata & Bayangan</span>
                        <span>{settings.wordSpacing ?? 4}px · {settings.shadowBlur ?? 6}px</span>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="range"
                          min={0}
                          max={16}
                          value={settings.wordSpacing ?? 4}
                          onChange={(e) => updateSettings({ wordSpacing: Number(e.target.value) })}
                          className="w-1/2 accent-purple-500"
                        />
                        <input
                          type="range"
                          min={0}
                          max={28}
                          value={settings.shadowBlur ?? 6}
                          onChange={(e) => updateSettings({ shadowBlur: Number(e.target.value) })}
                          className="w-1/2 accent-purple-500"
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <span>Posisi Vertikal (Atas-Bawah)</span>
                        <span>{settings.verticalOffset ?? 85}%</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={92}
                        value={settings.verticalOffset ?? 85}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          updateSettings({
                            verticalOffset: v,
                            position: v < 30 ? 'top' : v > 70 ? 'bottom' : 'middle',
                          });
                        }}
                        className="w-full accent-purple-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <span>Posisi Horizontal (Kiri-Kanan)</span>
                        <span>{settings.horizontalOffset ?? 0}%</span>
                      </div>
                      <input
                        type="range"
                        min={-35}
                        max={35}
                        value={settings.horizontalOffset ?? 0}
                        onChange={(e) => updateSettings({ horizontalOffset: Number(e.target.value) })}
                        className="w-full accent-purple-500"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: EKSPOR & PROYEK INDEXEDDB */}
          {activeTab === 'export' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-6 space-y-4">
                <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                  <div className="text-xs font-bold text-zinc-200">Ekspor Berkas Subtitle</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <button
                      onClick={() => downloadTextFile(exportCuesToSRT(cues), `${project.title || 'subtitle'}.srt`, 'text/plain')}
                      disabled={cues.length === 0}
                      className="px-3 py-2.5 rounded-lg bg-[#161a2a] hover:bg-purple-600/30 border border-[#252b42] text-xs font-bold text-white disabled:opacity-40"
                    >
                      Unduh .SRT
                    </button>
                    <button
                      onClick={() => downloadTextFile(exportCuesToVTT(cues), `${project.title || 'subtitle'}.vtt`, 'text/vtt')}
                      disabled={cues.length === 0}
                      className="px-3 py-2.5 rounded-lg bg-[#161a2a] hover:bg-purple-600/30 border border-[#252b42] text-xs font-bold text-white disabled:opacity-40"
                    >
                      Unduh .VTT
                    </button>
                    <button
                      onClick={() => downloadTextFile(exportCuesToASS(cues, settings), `${project.title || 'subtitle'}.ass`, 'text/plain')}
                      disabled={cues.length === 0}
                      className="px-3 py-2.5 rounded-lg bg-[#161a2a] hover:bg-purple-600/30 border border-[#252b42] text-xs font-bold text-white disabled:opacity-40"
                    >
                      Unduh .ASS (Gaya/Karaoke)
                    </button>
                    <button
                      onClick={() => downloadTextFile(exportCuesToTXT(cues), `${project.title || 'subtitle'}_transkrip.txt`, 'text/plain')}
                      disabled={cues.length === 0}
                      className="px-3 py-2.5 rounded-lg bg-[#161a2a] hover:bg-purple-600/30 border border-[#252b42] text-xs font-bold text-white disabled:opacity-40"
                    >
                      Unduh .TXT (Transkrip)
                    </button>
                    <button
                      onClick={() =>
                        downloadTextFile(
                          exportCuesToJSON(cues, masterWords, settings),
                          `${project.title || 'subtitle'}_words.json`,
                          'application/json'
                        )
                      }
                      disabled={cues.length === 0}
                      className="px-3 py-2.5 rounded-lg bg-[#161a2a] hover:bg-purple-600/30 border border-[#252b42] text-xs font-bold text-white disabled:opacity-40 sm:col-span-2"
                    >
                      Unduh .JSON (Timestamp Per Kata)
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-200">Ekspor Video Timeline MP4</span>
                    <span className="text-[11px] font-semibold text-zinc-400">
                      Status: {settings.enabled ? 'Dengan Subtitle Permanen' : 'Tanpa Subtitle'}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {settings.enabled
                      ? 'Seluruh gaya subtitle, sorotan kata aktif, dan animasi yang Anda atur akan dibakar permanen ke hasil akhir MP4 Timeline Video.'
                      : 'Mode Tanpa Subtitle sedang aktif — hasil render MP4 akan bersih tanpa teks subtitle.'}
                  </p>

                  <button
                    onClick={() => {
                      onClose();
                      onQuickRender();
                    }}
                    className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-emerald-600 hover:from-purple-500 hover:to-emerald-500 text-white text-xs font-extrabold flex items-center gap-2"
                  >
                    <Film className="w-4 h-4" />
                    <span>Render Video MP4 Timeline Sekarang</span>
                  </button>
                </div>
              </div>

              <div className="lg:col-span-6 p-4 rounded-xl bg-[#111420] border border-[#202438] space-y-3">
                <div className="text-xs font-bold text-zinc-200">Penyimpanan Proyek Subtitle (IndexedDB)</div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={snapshotName}
                    onChange={(e) => setSnapshotName(e.target.value)}
                    placeholder="Nama versi proyek subtitle..."
                    className="flex-1 px-3 py-2 rounded-lg bg-[#0a0c13] border border-[#24293d] text-xs text-white"
                  />
                  <button
                    onClick={handleSaveSnapshot}
                    className="px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Simpan Proyek</span>
                  </button>
                </div>

                {snapshotNotice && (
                  <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-700/40 text-xs text-emerald-300">
                    {snapshotNotice}
                  </div>
                )}

                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {snapshots.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-500 border border-dashed border-[#24293d] rounded-xl">
                      Belum ada proyek subtitle tersimpan di IndexedDB.
                    </div>
                  ) : (
                    snapshots.map((snap) => (
                      <div
                        key={snap.id}
                        className="p-3 rounded-xl bg-[#0a0c13] border border-[#1f2438] flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{snap.name}</div>
                          <div className="text-[11px] text-zinc-400 tabular-nums">
                            {snap.cues?.length || 0} baris · {snap.words?.length || 0} kata ·{' '}
                            {new Date(snap.updatedAt).toLocaleString('id-ID')}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleLoadSnapshot(snap)}
                            className="px-2.5 py-1.5 rounded bg-purple-600/25 hover:bg-purple-600 text-purple-200 hover:text-white text-[11px] font-bold flex items-center gap-1"
                          >
                            <FolderOpen className="w-3 h-3" />
                            <span>Buka</span>
                          </button>
                          <button
                            onClick={() =>
                              downloadTextFile(
                                JSON.stringify(snap, null, 2),
                                `${snap.name.replace(/[^\w\-]+/g, '_')}.json`,
                                'application/json'
                              )
                            }
                            className="px-2.5 py-1.5 rounded bg-[#181c2c] hover:bg-zinc-700 text-zinc-300 text-[11px] font-semibold"
                          >
                            Ekspor
                          </button>
                          <button
                            onClick={async () => {
                              await subtitleSnapshotStore.deleteSnapshot(snap.id);
                              await loadSnapshots();
                            }}
                            className="p-1.5 rounded bg-[#181c2c] hover:bg-red-900/60 text-zinc-400 hover:text-red-300"
                            title="Hapus"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
