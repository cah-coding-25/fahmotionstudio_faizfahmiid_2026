import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Asset, MotionType, Project, Scene, SubtitleCue, TimelineClip, TimelineTrack } from '../../types';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Volume2,
  VolumeX,
  Clock,
  Sparkles,
  Music,
  Mic2,
  Settings,
  Wand2,
  Eye,
  EyeOff,
  SkipBack,
  SkipForward,
  Upload,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Magnet,
  Minus,
  Plus,
  Files,
  SlidersHorizontal,
  AudioLines,
  Undo2,
  Redo2,
  ImagePlus,
  Download,
  X,
} from 'lucide-react';
import { storage } from '../../services/storage';
import { resolveAssetPlayableUrl, readBlobAsDataUrl } from '../../services/folderImporter';
import { SyncEngine } from '../../services/syncEngine';
import { drawStyledSubtitle } from '../../services/subtitleRenderer';
import { getPreviewCanvasLayout } from '../../services/aspectRatioDetector';
import { AutoSubtitleModal, SubtitleModalTab } from './AutoSubtitleModal';

interface TimelineEditorProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  onQuickRender: () => void;
}

interface TimelineSlot {
  scene: Scene;
  index: number;
  start: number;
  end: number;
  dur: number;
  transDur: number;
}

type DragMode =
  | { kind: 'playhead-scrub' }
  | { kind: 'v1-move'; sceneId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'v1-left'; sceneId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'v1-right'; sceneId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'a1-move'; sceneId: string; origAudioStart: number; startX: number }
  | { kind: 'a1-global-move'; origStart: number; startX: number }
  | { kind: 'a2-move'; sceneId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'a2-left'; sceneId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'a2-right'; sceneId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'a3-move'; clipId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'a3-left'; clipId: string; origStart: number; origDur: number; startX: number }
  | { kind: 'a3-right'; clipId: string; origStart: number; origDur: number; startX: number }
  | { kind: 't1-move'; cueId: string; origStart: number; origEnd: number; startX: number }
  | { kind: 't1-left'; cueId: string; origStart: number; origEnd: number; startX: number }
  | { kind: 't1-right'; cueId: string; origStart: number; origEnd: number; startX: number };

export const TimelineEditor: React.FC<TimelineEditorProps> = ({
  project,
  onUpdateProject: externalUpdateProject,
  onQuickRender,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [isScrubbingPlayhead, setIsScrubbingPlayhead] = useState(false);
  const [zoom, setZoom] = useState(1.0);
  const [mediaTick, setMediaTick] = useState(0);
  const [loadedStats, setLoadedStats] = useState({ images: 0, audios: 0, sceneMusic: 0 });
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [subtitleModalOpen, setSubtitleModalOpen] = useState(false);
  const [subtitleModalTab, setSubtitleModalTab] = useState<SubtitleModalTab>('transcribe');
  const [autoStartSignal, setAutoStartSignal] = useState(0);
  const [subtitlePreselectedSceneIds, setSubtitlePreselectedSceneIds] = useState<string[]>([]);
  const [subtitleSceneSelectSignal, setSubtitleSceneSelectSignal] = useState(0);
  const [thumbnailModalOpen, setThumbnailModalOpen] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [audioPanelTab, setAudioPanelTab] = useState<'narration' | 'music' | 'sfx'>('narration');
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    project.scenes[0]?.id || null
  );
  const [selectedA3ClipId, setSelectedA3ClipId] = useState<string | null>(null);
  const [bgmNotice, setBgmNotice] = useState<string | null>(null);
  const [orphanGroups, setOrphanGroups] = useState<
    Array<{ sceneId: string; title: string; audioAsset?: Asset; imageAsset?: Asset; createdAt: string }>
  >([]);

  // Undo / Redo History Stack
  const projectRef = useRef<Project>(project);
  projectRef.current = project;
  const externalUpdateProjectRef = useRef(externalUpdateProject);
  externalUpdateProjectRef.current = externalUpdateProject;
  const undoStackRef = useRef<Project[]>([]);
  const redoStackRef = useRef<Project[]>([]);
  const lastCoalesceRef = useRef<{ key: string; at: number } | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  useEffect(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    lastCoalesceRef.current = null;
    setUndoCount(0);
    setRedoCount(0);
  }, [project.id]);

  const onUpdateProject = (nextProject: Project, coalesceKey?: string) => {
    const now = Date.now();
    const prev = projectRef.current;
    const isCoalesced =
      Boolean(coalesceKey) &&
      lastCoalesceRef.current?.key === coalesceKey &&
      now - (lastCoalesceRef.current?.at || 0) < 700;

    if (!isCoalesced) {
      undoStackRef.current = [...undoStackRef.current.slice(-49), prev];
      redoStackRef.current = [];
      setUndoCount(undoStackRef.current.length);
      setRedoCount(0);
    }
    lastCoalesceRef.current = coalesceKey ? { key: coalesceKey, at: now } : null;
    projectRef.current = nextProject;
    externalUpdateProjectRef.current(nextProject);
  };

  const handleUndo = () => {
    if (undoStackRef.current.length === 0) return;
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current.slice(-49), projectRef.current];
    lastCoalesceRef.current = null;
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    projectRef.current = prev;
    externalUpdateProjectRef.current(prev);
    setBgmNotice('Edit terakhir dibatalkan (Kembali / Undo).');
  };

  const handleRedo = () => {
    if (redoStackRef.current.length === 0) return;
    const next = redoStackRef.current[redoStackRef.current.length - 1];
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current.slice(-49), projectRef.current];
    lastCoalesceRef.current = null;
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    projectRef.current = next;
    externalUpdateProjectRef.current(next);
    setBgmNotice('Edit dilanjutkan kembali (Lanjutkan / Redo).');
  };

  // Live drag draft overrides (60fps smooth dragging before committing to IndexedDB)
  const [draftScenes, setDraftScenes] = useState<Scene[] | null>(null);
  const [draftCues, setDraftCues] = useState<SubtitleCue[] | null>(null);
  const [draftGlobalNarrStart, setDraftGlobalNarrStart] = useState<number | null>(null);
  const [draftA3Clips, setDraftA3Clips] = useState<TimelineClip[] | null>(null);
  const dragStateRef = useRef<DragMode | null>(null);
  const suppressNextClickSeekRef = useRef<boolean>(false);
  const draftScenesRef = useRef<Scene[] | null>(null);
  const draftCuesRef = useRef<SubtitleCue[] | null>(null);
  const draftGlobalNarrStartRef = useRef<number | null>(null);
  const draftA3ClipsRef = useRef<TimelineClip[] | null>(null);
  const trackContainerRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const renderCanvasAtTimeRef = useRef<((t: number) => void) | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const animationFrameRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const playheadStartRef = useRef<number>(0);
  const sceneImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const sceneAudioUrlsRef = useRef<Map<string, string>>(new Map());
  const sceneBgmUrlsRef = useRef<Map<string, string>>(new Map());
  const a3UrlsRef = useRef<Map<string, string>>(new Map());
  const globalBgmUrlRef = useRef<string | null>(null);
  const globalNarrUrlRef = useRef<string | null>(null);
  const objectUrlCacheRef = useRef<Map<string, string>>(new Map());

  // Multi-channel audio elements for accurate live preview matching final MP4 render
  const sceneAudioPoolRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const sceneBgmPoolRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const a3AudioPoolRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const globalNarrAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeBgmUrlRef = useRef<string | null>(null);
  const activeGlobalNarrUrlRef = useRef<string | null>(null);

  const globalNarrInputRef = useRef<HTMLInputElement>(null);
  const sceneAudioInputRef = useRef<HTMLInputElement>(null);
  const batchSceneAudioInputRef = useRef<HTMLInputElement>(null);
  const globalBgmInputRef = useRef<HTMLInputElement>(null);
  const sceneBgmInputRef = useRef<HTMLInputElement>(null);
  const a3UploadInputRef = useRef<HTMLInputElement>(null);
  const thumbnailInputRef = useRef<HTMLInputElement>(null);

  const activeScenesSource = draftScenes || project.scenes;
  const activeCuesSource = draftCues || project.subtitles?.cues || [];
  const a3TrackObj = project.timeline.tracks.find((t) => t.id === 'a3' || t.type === 'sfx');
  const activeA3Clips = draftA3Clips || a3TrackObj?.clips || [];

  const scenes = useMemo(
    () => [...activeScenesSource].sort((a, b) => a.order - b.order),
    [activeScenesSource]
  );

  useEffect(() => {
    if (scenes.length > 0 && (!selectedSceneId || !scenes.some((s) => s.id === selectedSceneId))) {
      setSelectedSceneId(scenes[0].id);
    } else if (scenes.length === 0) {
      setSelectedSceneId(null);
    }
  }, [scenes, selectedSceneId]);

  const { slots, totalDuration } = useMemo(() => {
    let cursor = 0;
    const built: TimelineSlot[] = scenes.map((sc, idx) => {
      const dur = Math.max(1.0, sc.syncMetadata?.imageDisplayDuration || sc.targetDuration || 6);
      const transDur = Math.min(dur * 0.4, sc.transitionDuration || 0.6);
      const overlap = idx < scenes.length - 1 && sc.transition === 'crossfade' ? transDur : 0;
      const start =
        typeof sc.syncMetadata?.customStartTime === 'number'
          ? Math.max(0, sc.syncMetadata.customStartTime)
          : cursor;
      const end = start + dur;
      const slot: TimelineSlot = {
        scene: sc,
        index: idx,
        start,
        end,
        dur,
        transDur,
      };
      cursor = Math.max(0, end - overlap);
      return slot;
    });

    const maxSlotEnd = built.reduce((m, s) => Math.max(m, s.end), 0);
    const maxAudioEnd = built.reduce((m, s) => {
      const hasAudio = Boolean(s.scene.audioAssetId) || (s.scene.actualAudioDuration || 0) > 0;
      if (!hasAudio) return m;
      const speechDur = s.scene.actualAudioDuration || Math.max(1, s.dur);
      const audioStart =
        typeof s.scene.syncMetadata?.customAudioStart === 'number'
          ? Math.max(0, s.scene.syncMetadata.customAudioStart)
          : s.start + (s.scene.syncMetadata?.introDelay ?? 0.2);
      return Math.max(m, audioStart + speechDur);
    }, 0);
    const maxSceneBgmEnd = built.reduce((m, s) => {
      if (!s.scene.bgMusicAssetId) return m;
      const scStart = typeof s.scene.bgMusicStartTime === 'number' ? Math.max(0, s.scene.bgMusicStartTime) : s.start;
      const scDur = typeof s.scene.bgMusicDuration === 'number' ? Math.max(0.3, s.scene.bgMusicDuration) : s.dur;
      return Math.max(m, scStart + scDur);
    }, 0);
    const effectiveGlobalNarrStart =
      draftGlobalNarrStart !== null
        ? draftGlobalNarrStart
        : Math.max(0, project.globalNarration?.startTime ?? 0);
    const globalNarrEnd =
      project.globalNarration?.assetId && project.globalNarration?.duration && !project.globalNarration?.loop
        ? effectiveGlobalNarrStart + project.globalNarration.duration
        : 0;
    const maxA3End = activeA3Clips.reduce(
      (m, c) => Math.max(m, Math.max(0, c.startTime || 0) + Math.max(0.2, c.duration || 0)),
      0
    );
    const maxCueEnd = activeCuesSource.reduce((m, c) => Math.max(m, c.endTime || 0), 0);
    return {
      slots: built,
      totalDuration: Math.max(maxSlotEnd, maxAudioEnd, maxSceneBgmEnd, maxA3End, globalNarrEnd, maxCueEnd, 5),
    };
  }, [scenes, activeCuesSource, activeA3Clips, project.globalNarration, draftGlobalNarrStart]);

  const currentTimeRef = useRef<number>(currentTime);
  const lastUiUpdateRef = useRef<number>(0);

  const a3AssetSig = (a3TrackObj?.clips || []).map((c) => `${c.id}:${c.assetId || ''}`).join(',');
  const mediaSignature = useMemo(
    () =>
      [
        project.bgMusic?.assetId || '',
        project.globalNarration?.assetId || '',
        project.thumbnail?.assetId || '',
        a3AssetSig,
        ...scenes.map(
          (s) =>
            `${s.id}:${s.imageAssetId || ''}:${s.audioAssetId || ''}:${s.bgMusicAssetId || ''}:${s.imageStatus}:${s.audioStatus}`
        ),
      ].join('|'),
    [scenes, project.bgMusic?.assetId, project.globalNarration?.assetId, project.thumbnail?.assetId, a3AssetSig]
  );

  useEffect(() => {
    let cancelled = false;
    const loadMedia = async () => {
      const allAssets = await storage.getAssetsByProjectId(project.id);
      if (cancelled) return;

      const assetById = new Map(allAssets.map((a) => [a.id, a]));
      const nextImages = new Map<string, HTMLImageElement>();
      const nextAudioUrls = new Map<string, string>();
      const nextSceneBgmUrls = new Map<string, string>();
      const nextCache = new Map<string, string>();

      const findAsset = (sc: Scene, type: 'image' | 'audio') => {
        const directId = type === 'image' ? sc.imageAssetId : sc.audioAssetId;
        if (directId && assetById.has(directId)) return assetById.get(directId) || null;
        const list = allAssets
          .filter((a) => a.sceneId === sc.id && a.type === type)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        return list[0] || null;
      };

      const promises: Promise<void>[] = [];
      let audioCount = 0;

      for (const sc of scenes) {
        const imgAsset = findAsset(sc, 'image');
        const imgUrl = resolveAssetPlayableUrl(imgAsset, nextCache);
        if (imgUrl) {
          promises.push(
            new Promise<void>((resolve) => {
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => {
                if (!cancelled && img.naturalWidth > 0) nextImages.set(sc.id, img);
                resolve();
              };
              img.onerror = () => resolve();
              img.src = imgUrl;
            })
          );
        }

        const audioAsset = findAsset(sc, 'audio');
        const audioUrl = resolveAssetPlayableUrl(audioAsset, nextCache);
        if (audioUrl) {
          nextAudioUrls.set(sc.id, audioUrl);
          audioCount++;
        }

        if (sc.bgMusicAssetId && assetById.has(sc.bgMusicAssetId)) {
          const scBgmAsset = assetById.get(sc.bgMusicAssetId) || null;
          const scBgmUrl = resolveAssetPlayableUrl(scBgmAsset, nextCache);
          if (scBgmUrl) nextSceneBgmUrls.set(sc.id, scBgmUrl);
        }
      }

      const globalBgmAsset = project.bgMusic?.assetId
        ? assetById.get(project.bgMusic.assetId) || null
        : allAssets.find((a) => a.type === 'music' && !a.sceneId) || null;
      const globalBgmUrl = resolveAssetPlayableUrl(globalBgmAsset, nextCache);

      const globalNarrAsset = project.globalNarration?.assetId
        ? assetById.get(project.globalNarration.assetId) || null
        : null;
      const globalNarrUrl = resolveAssetPlayableUrl(globalNarrAsset, nextCache);

      const nextA3Urls = new Map<string, string>();
      const a3TrackLoad = project.timeline.tracks.find((t) => t.id === 'a3' || t.type === 'sfx');
      for (const clip of a3TrackLoad?.clips || []) {
        if (clip.assetId && assetById.has(clip.assetId)) {
          const a3Url = resolveAssetPlayableUrl(assetById.get(clip.assetId) || null, nextCache);
          if (a3Url) nextA3Urls.set(clip.assetId, a3Url);
        }
      }

      const thumbAsset = project.thumbnail?.assetId ? assetById.get(project.thumbnail.assetId) || null : null;
      const nextThumbUrl = resolveAssetPlayableUrl(thumbAsset, nextCache);

      // Deteksi aset adegan tertinggal di IndexedDB (mis. batch awal sebelum penggabungan otomatis)
      const activeSceneIdSet = new Set(scenes.map((s) => s.id));
      const referencedGlobalIds = new Set<string>(
        [
          project.bgMusic?.assetId,
          project.globalNarration?.assetId,
          project.thumbnail?.assetId,
          ...(a3TrackLoad?.clips || []).map((c) => c.assetId),
          ...scenes.flatMap((s) => [s.imageAssetId, s.audioAssetId, s.bgMusicAssetId]),
        ].filter((id): id is string => Boolean(id))
      );

      const orphanMap = new Map<
        string,
        { sceneId: string; title: string; audioAsset?: Asset; imageAsset?: Asset; createdAt: string }
      >();
      const stripMediaExt = (name: string) =>
        name
          .replace(/\s*\((?:1k|2k|4k)\)(?=\.[a-z0-9]+$)/i, '')
          .replace(/\.(?:wav|mp3|ogg|flac|m4a|png|jpe?g|webp)$/i, '')
          .trim();

      for (const a of allAssets) {
        if (a.type !== 'audio' && a.type !== 'image') continue;
        if (!a.sceneId || activeSceneIdSet.has(a.sceneId) || referencedGlobalIds.has(a.id)) continue;
        const prev = orphanMap.get(a.sceneId) || {
          sceneId: a.sceneId,
          title: stripMediaExt(a.filename || '') || 'Adegan Pulihan',
          createdAt: a.createdAt || '',
        };
        if (a.type === 'audio' && !prev.audioAsset) {
          prev.audioAsset = a;
          const clean = stripMediaExt(a.filename || '');
          if (clean) prev.title = clean;
        }
        if (a.type === 'image' && !prev.imageAsset) {
          prev.imageAsset = a;
          if (!prev.audioAsset) {
            const clean = stripMediaExt(a.filename || '');
            if (clean) prev.title = clean;
          }
        }
        if (a.createdAt && (!prev.createdAt || a.createdAt < prev.createdAt)) {
          prev.createdAt = a.createdAt;
        }
        orphanMap.set(a.sceneId, prev);
      }

      const detectedOrphans = Array.from(orphanMap.values()).sort((a, b) =>
        (a.createdAt || '').localeCompare(b.createdAt || '')
      );

      await Promise.all(promises);
      if (cancelled) {
        nextCache.forEach((u) => {
          if (u.startsWith('blob:')) URL.revokeObjectURL(u);
        });
        return;
      }

      objectUrlCacheRef.current.forEach((u) => {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      });

      objectUrlCacheRef.current = nextCache;
      sceneImagesRef.current = nextImages;
      sceneAudioUrlsRef.current = nextAudioUrls;
      sceneBgmUrlsRef.current = nextSceneBgmUrls;
      a3UrlsRef.current = nextA3Urls;
      globalBgmUrlRef.current = globalBgmUrl;
      globalNarrUrlRef.current = globalNarrUrl;
      setOrphanGroups(detectedOrphans);
      setThumbnailUrl(nextThumbUrl || null);
      setLoadedStats({
        images: nextImages.size,
        audios: audioCount,
        sceneMusic: nextSceneBgmUrls.size,
      });
      setMediaTick((v) => v + 1);
    };

    loadMedia().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [project.id, mediaSignature]);

  useEffect(() => {
    return () => {
      sceneAudioPoolRef.current.forEach((el) => {
        el.pause();
        el.src = '';
      });
      sceneAudioPoolRef.current.clear();
      sceneBgmPoolRef.current.forEach((el) => {
        el.pause();
        el.src = '';
      });
      sceneBgmPoolRef.current.clear();
      a3AudioPoolRef.current.forEach((el) => {
        el.pause();
        el.src = '';
      });
      a3AudioPoolRef.current.clear();
      if (globalNarrAudioRef.current) {
        globalNarrAudioRef.current.pause();
        globalNarrAudioRef.current.src = '';
      }
      if (bgmAudioRef.current) {
        bgmAudioRef.current.pause();
        bgmAudioRef.current.src = '';
      }
      objectUrlCacheRef.current.forEach((u) => {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      });
      objectUrlCacheRef.current.clear();
    };
  }, []);

  const seekPlayheadToClientX = (clientX: number) => {
    const container = trackContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const target = Math.round(ratio * totalDuration * 100) / 100;
    currentTimeRef.current = target;
    setCurrentTime(target);
    renderCanvasAtTimeRef.current?.(target);
  };

  const startPlayheadScrub = (clientX: number) => {
    if (isPlaying) setIsPlaying(false);
    setIsScrubbingPlayhead(true);
    suppressNextClickSeekRef.current = true;
    dragStateRef.current = { kind: 'playhead-scrub' };
    seekPlayheadToClientX(clientX);
  };

  // --- KEYBOARD SHORTCUTS FOR UNDO / REDO (CTRL+Z / CTRL+Y) ---
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
        } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // --- POINTER DRAG & RESIZE FOR PLAYHEAD & CAPCUT-STYLE TRACK TIMELINE ---
  useEffect(() => {
    const handlePointerMove = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      const container = trackContainerRef.current;
      if (!drag || !container) return;

      if (drag.kind === 'playhead-scrub') {
        const rect = container.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        const target = Math.round(ratio * totalDuration * 100) / 100;
        currentTimeRef.current = target;
        setCurrentTime(target);
        renderCanvasAtTimeRef.current?.(target);
        return;
      }

      const width = Math.max(1, container.clientWidth);
      const deltaPx = ev.clientX - drag.startX;
      const deltaSec = Math.round(((deltaPx / width) * totalDuration) * 10) / 10;

      if (drag.kind === 'a1-global-move') {
        const nextStart = Math.max(0, Math.round((drag.origStart + deltaSec) * 10) / 10);
        draftGlobalNarrStartRef.current = nextStart;
        setDraftGlobalNarrStart(nextStart);
        return;
      }

      if (drag.kind === 'a3-move' || drag.kind === 'a3-left' || drag.kind === 'a3-right') {
        const baseA3 =
          draftA3ClipsRef.current ||
          project.timeline.tracks.find((t) => t.id === 'a3' || t.type === 'sfx')?.clips ||
          [];
        const nextA3 = baseA3.map((clip) => {
          if (clip.id !== drag.clipId) return clip;
          if (drag.kind === 'a3-move') {
            return {
              ...clip,
              startTime: Math.max(0, Math.round((drag.origStart + deltaSec) * 10) / 10),
            };
          }
          if (drag.kind === 'a3-right') {
            return {
              ...clip,
              duration: Math.max(0.2, Math.round((drag.origDur + deltaSec) * 10) / 10),
            };
          }
          // a3-left
          const maxShift = drag.origDur - 0.2;
          const appliedShift = Math.max(-drag.origStart, Math.min(maxShift, deltaSec));
          const nextStart = Math.round((drag.origStart + appliedShift) * 10) / 10;
          const nextDur = Math.max(0.2, Math.round((drag.origDur - appliedShift) * 10) / 10);
          return {
            ...clip,
            startTime: nextStart,
            duration: nextDur,
          };
        });
        draftA3ClipsRef.current = nextA3;
        setDraftA3Clips(nextA3);
        return;
      }

      if (
        drag.kind === 'v1-move' ||
        drag.kind === 'v1-left' ||
        drag.kind === 'v1-right' ||
        drag.kind === 'a1-move' ||
        drag.kind === 'a2-move' ||
        drag.kind === 'a2-left' ||
        drag.kind === 'a2-right'
      ) {
        const base = draftScenesRef.current || project.scenes;
        const nextScenes = base.map((sc) => {
          if (sc.id !== drag.sceneId) return sc;
          const intro = sc.syncMetadata?.introDelay ?? 0.2;
          const speechDur = sc.actualAudioDuration || sc.targetDuration || 6;

          if (drag.kind === 'v1-move') {
            const nextStart = Math.max(0, Math.round((drag.origStart + deltaSec) * 10) / 10);
            const effAudioStart =
              typeof sc.syncMetadata?.customAudioStart === 'number'
                ? sc.syncMetadata.customAudioStart
                : nextStart + intro;
            return {
              ...sc,
              syncMetadata: {
                ...sc.syncMetadata,
                customStartTime: nextStart,
                audioStart: Math.round(effAudioStart * 100) / 100,
                audioEnd: Math.round((effAudioStart + speechDur) * 100) / 100,
              },
            };
          }
          if (drag.kind === 'v1-right') {
            const nextDur = Math.max(1.0, Math.round((drag.origDur + deltaSec) * 10) / 10);
            return {
              ...sc,
              targetDuration: nextDur,
              syncMetadata: {
                ...sc.syncMetadata,
                customStartTime: drag.origStart,
                imageDisplayDuration: nextDur,
              },
            };
          }
          if (drag.kind === 'v1-left') {
            const maxShift = drag.origDur - 1.0;
            const appliedShift = Math.max(-drag.origStart, Math.min(maxShift, deltaSec));
            const nextStart = Math.round((drag.origStart + appliedShift) * 10) / 10;
            const nextDur = Math.max(1.0, Math.round((drag.origDur - appliedShift) * 10) / 10);
            const effAudioStart =
              typeof sc.syncMetadata?.customAudioStart === 'number'
                ? sc.syncMetadata.customAudioStart
                : nextStart + intro;
            return {
              ...sc,
              targetDuration: nextDur,
              syncMetadata: {
                ...sc.syncMetadata,
                customStartTime: nextStart,
                imageDisplayDuration: nextDur,
                audioStart: Math.round(effAudioStart * 100) / 100,
                audioEnd: Math.round((effAudioStart + speechDur) * 100) / 100,
              },
            };
          }
          if (drag.kind === 'a1-move') {
            // Geser bebas audio suara per adegan ke kiri/kanan di seluruh timeline
            const nextAudioStart = Math.max(0, Math.round((drag.origAudioStart + deltaSec) * 10) / 10);
            return {
              ...sc,
              syncMetadata: {
                ...sc.syncMetadata,
                customAudioStart: nextAudioStart,
                audioStart: nextAudioStart,
                audioEnd: Math.round((nextAudioStart + speechDur) * 100) / 100,
              },
            };
          }
          if (drag.kind === 'a2-move') {
            const nextBgmStart = Math.max(0, Math.round((drag.origStart + deltaSec) * 10) / 10);
            return {
              ...sc,
              bgMusicStartTime: nextBgmStart,
              bgMusicDuration: sc.bgMusicDuration ?? drag.origDur,
            };
          }
          if (drag.kind === 'a2-right') {
            const nextDur = Math.max(0.5, Math.round((drag.origDur + deltaSec) * 10) / 10);
            return {
              ...sc,
              bgMusicStartTime: sc.bgMusicStartTime ?? drag.origStart,
              bgMusicDuration: nextDur,
            };
          }
          // a2-left
          const maxShift = drag.origDur - 0.5;
          const appliedShift = Math.max(-drag.origStart, Math.min(maxShift, deltaSec));
          const nextStart = Math.round((drag.origStart + appliedShift) * 10) / 10;
          const nextDur = Math.max(0.5, Math.round((drag.origDur - appliedShift) * 10) / 10);
          return {
            ...sc,
            bgMusicStartTime: nextStart,
            bgMusicDuration: nextDur,
          };
        });
        draftScenesRef.current = nextScenes;
        setDraftScenes(nextScenes);
      } else {
        const baseCues = draftCuesRef.current || project.subtitles?.cues || [];
        const nextCues = baseCues.map((cue) => {
          if (cue.id !== drag.cueId) return cue;
          const cueDur = Math.max(0.25, drag.origEnd - drag.origStart);
          if (drag.kind === 't1-move') {
            const nextStart = Math.max(0, Math.round((drag.origStart + deltaSec) * 10) / 10);
            return {
              ...cue,
              startTime: nextStart,
              endTime: Math.round((nextStart + cueDur) * 10) / 10,
            };
          }
          if (drag.kind === 't1-left') {
            const nextStart = Math.max(0, Math.min(drag.origEnd - 0.25, Math.round((drag.origStart + deltaSec) * 10) / 10));
            return { ...cue, startTime: nextStart };
          }
          const nextEnd = Math.max(drag.origStart + 0.25, Math.round((drag.origEnd + deltaSec) * 10) / 10);
          return { ...cue, endTime: nextEnd };
        });
        draftCuesRef.current = nextCues;
        setDraftCues(nextCues);
      }
    };

    const handlePointerUp = () => {
      if (!dragStateRef.current) return;
      const finishedKind = dragStateRef.current.kind;
      dragStateRef.current = null;

      if (finishedKind === 'playhead-scrub') {
        setIsScrubbingPlayhead(false);
        return;
      }

      const finalScenes = draftScenesRef.current;
      const finalCues = draftCuesRef.current;
      const finalGlobalNarrStart = draftGlobalNarrStartRef.current;
      const finalA3Clips = draftA3ClipsRef.current;
      draftScenesRef.current = null;
      draftCuesRef.current = null;
      draftGlobalNarrStartRef.current = null;
      draftA3ClipsRef.current = null;
      setDraftScenes(null);
      setDraftCues(null);
      setDraftGlobalNarrStart(null);
      setDraftA3Clips(null);

      if (finalScenes || finalCues || finalGlobalNarrStart !== null || finalA3Clips) {
        suppressNextClickSeekRef.current = true;
        const nextTracks = finalA3Clips
          ? project.timeline.tracks.map((t) =>
              t.id === 'a3' || t.type === 'sfx' ? { ...t, clips: finalA3Clips } : t
            )
          : project.timeline.tracks;

        const updatedProject = SyncEngine.synchronizeProject({
          ...project,
          timeline: {
            ...project.timeline,
            tracks: nextTracks,
          },
          ...(finalScenes ? { scenes: finalScenes } : {}),
          ...(finalGlobalNarrStart !== null && project.globalNarration
            ? {
                globalNarration: {
                  ...project.globalNarration,
                  startTime: finalGlobalNarrStart,
                },
              }
            : {}),
          ...(finalCues
            ? {
                subtitles: {
                  ...project.subtitles,
                  cues: finalCues,
                },
              }
            : {}),
        });
        onUpdateProject(updatedProject);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [project, totalDuration]);

  const drawSlot = (
    ctx: CanvasRenderingContext2D,
    slot: TimelineSlot,
    width: number,
    height: number,
    progress: number,
    alpha: number = 1
  ) => {
    const sc = slot.scene;
    const realImg = sceneImagesRef.current.get(sc.id);

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let scale = 1.02;
    let dx = 0;
    const smoothP = Math.max(0, Math.min(1, progress));

    if (sc.motion === 'ken-burns-in') scale = 1.02 + smoothP * 0.1;
    else if (sc.motion === 'ken-burns-out') scale = 1.12 - smoothP * 0.1;
    else if (sc.motion === 'pan-left') {
      scale = 1.1;
      dx = (0.5 - smoothP) * (width * 0.045);
    } else if (sc.motion === 'pan-right') {
      scale = 1.1;
      dx = (smoothP - 0.5) * (width * 0.045);
    }

    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();

    ctx.translate(width / 2 + dx, height / 2);
    ctx.scale(scale, scale);

    if (realImg && realImg.naturalWidth > 0) {
      const imgRatio = realImg.naturalWidth / Math.max(1, realImg.naturalHeight);
      const canvasRatio = width / Math.max(1, height);
      let drawW = width;
      let drawH = height;
      if (imgRatio > canvasRatio) {
        drawH = height;
        drawW = height * imgRatio;
      } else {
        drawW = width;
        drawH = width / imgRatio;
      }
      ctx.drawImage(realImg, -drawW / 2, -drawH / 2, drawW, drawH);
    } else {
      ctx.translate(-width / 2, -height / 2);
      const colorCombos = [
        ['#1e1b4b', '#312e81'],
        ['#0f172a', '#1e293b'],
        ['#18181b', '#27272a'],
        ['#13101c', '#2c1654'],
      ];
      const colors = colorCombos[(sc.order - 1) % colorCombos.length];
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, colors[0]);
      grad.addColorStop(0.5, colors[1]);
      grad.addColorStop(1, '#07080c');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.strokeRect(30, 20, width - 60, height - 40);

      ctx.fillStyle = '#c084fc';
      ctx.font = 'bold 13px "JetBrains Mono", monospace';
      ctx.fillText(`ADEGAN 0${sc.order} // ${sc.motion.toUpperCase()}`, 40, 50);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(sc.title, 40, 80);
    }

    ctx.restore();
  };

  const syncTimelineAudioAtTime = (time: number, playing: boolean) => {
    if (!bgmAudioRef.current) bgmAudioRef.current = new Audio();
    if (!globalNarrAudioRef.current) globalNarrAudioRef.current = new Audio();

    const bgmEl = bgmAudioRef.current;
    const globalNarrEl = globalNarrAudioRef.current;

    const a1Track = project.timeline.tracks.find((t) => t.id === 'a1' || t.type === 'narration');
    const a2Track = project.timeline.tracks.find((t) => t.id === 'a2' || t.type === 'music');
    const a3Track = project.timeline.tracks.find((t) => t.id === 'a3' || t.type === 'sfx');

    if (!playing || slots.length === 0) {
      sceneAudioPoolRef.current.forEach((el) => {
        if (!el.paused) el.pause();
      });
      sceneBgmPoolRef.current.forEach((el) => {
        if (!el.paused) el.pause();
      });
      a3AudioPoolRef.current.forEach((el) => {
        if (!el.paused) el.pause();
      });
      if (!globalNarrEl.paused) globalNarrEl.pause();
      if (!bgmEl.paused) bgmEl.pause();
      return;
    }

    // 1. TRACK A1: Audio Suara/Narasi (Global 1 Video Utuh + Audio Per Adegan)
    const a1Master = a1Track?.muted ? 0 : Math.max(0, Math.min(1.5, a1Track?.volume ?? 1.0));
    let isNarrationSpeaking = false;

    // 1A) Audio Suara 1 Video Utuh (Global)
    const gNarrUrl = globalNarrUrlRef.current;
    const gNarrStart =
      draftGlobalNarrStartRef.current !== null
        ? draftGlobalNarrStartRef.current
        : Math.max(0, project.globalNarration?.startTime ?? 0);
    const gNarrVol = Math.max(0, Math.min(1, a1Master * (project.globalNarration?.volume ?? 1.0)));
    const gNarrLoop = Boolean(project.globalNarration?.loop);
    const gNarrDur = project.globalNarration?.duration || totalDuration;
    const gNarrOffset = time - gNarrStart;
    const gNarrActive =
      Boolean(gNarrUrl) &&
      a1Master > 0 &&
      gNarrVol > 0 &&
      gNarrOffset >= 0 &&
      time < totalDuration &&
      (gNarrLoop || gNarrOffset < gNarrDur);

    if (!gNarrActive || !gNarrUrl) {
      if (!globalNarrEl.paused) globalNarrEl.pause();
    } else {
      isNarrationSpeaking = true;
      globalNarrEl.volume = gNarrVol;
      globalNarrEl.loop = gNarrLoop;
      globalNarrEl.playbackRate = playbackSpeed;
      if (activeGlobalNarrUrlRef.current !== gNarrUrl || globalNarrEl.src !== gNarrUrl) {
        activeGlobalNarrUrlRef.current = gNarrUrl;
        globalNarrEl.src = gNarrUrl;
        globalNarrEl.onloadedmetadata = () => {
          if (isFinite(globalNarrEl.duration) && globalNarrEl.duration > 0.1) {
            globalNarrEl.currentTime = gNarrLoop
              ? gNarrOffset % globalNarrEl.duration
              : Math.min(globalNarrEl.duration - 0.05, gNarrOffset);
          }
        };
        globalNarrEl.play().catch(() => {});
      } else {
        const dur = isFinite(globalNarrEl.duration) && globalNarrEl.duration > 0.1 ? globalNarrEl.duration : gNarrDur;
        const expected = gNarrLoop ? gNarrOffset % dur : gNarrOffset;
        if (Math.abs((globalNarrEl.currentTime || 0) - expected) > 0.4) {
          globalNarrEl.currentTime = Math.max(0, expected);
        }
        if (globalNarrEl.paused && (!globalNarrEl.ended || gNarrLoop)) {
          globalNarrEl.play().catch(() => {});
        }
      }
    }

    // 1B) Audio Suara Per Adegan (bisa digeser bebas di timeline & punya volume sendiri)
    for (const slot of slots) {
      const scUrl = sceneAudioUrlsRef.current.get(slot.scene.id);
      let el = sceneAudioPoolRef.current.get(slot.scene.id);

      const introDelay = slot.scene.syncMetadata?.introDelay ?? 0.2;
      const absStart =
        typeof slot.scene.syncMetadata?.customAudioStart === 'number'
          ? Math.max(0, slot.scene.syncMetadata.customAudioStart)
          : slot.start + introDelay;
      const speechDur = slot.scene.actualAudioDuration || slot.dur;
      const offset = time - absStart;
      const scVol = Math.max(0, Math.min(1, a1Master * (slot.scene.audioVolume ?? 1.0)));

      if (!scUrl || a1Master <= 0 || scVol <= 0 || offset < 0 || offset >= speechDur || time >= totalDuration) {
        if (el && !el.paused) el.pause();
        continue;
      }

      isNarrationSpeaking = true;
      if (!el) {
        el = new Audio();
        sceneAudioPoolRef.current.set(slot.scene.id, el);
      }
      el.volume = scVol;
      el.playbackRate = playbackSpeed;
      if (el.src !== scUrl) {
        el.src = scUrl;
        el.currentTime = Math.max(0, offset);
        el.play().catch(() => {});
      } else {
        if (Math.abs((el.currentTime || 0) - offset) > 0.4) {
          el.currentTime = Math.max(0, offset);
        }
        if (el.paused && !el.ended) {
          el.play().catch(() => {});
        }
      }
    }

    // 2. TRACK A2: Musik Latar (Per Adegan + 1 Video Utuh — bisa digabung jadi satu)
    const bgmTrackMuted = Boolean(a2Track?.muted) || project.exportSettings?.includeMusic === false;
    const ducking = Math.max(0, Math.min(0.85, project.bgMusic?.ducking ?? 0.35));
    const duckMult = isNarrationSpeaking ? Math.max(0.15, 1 - ducking) : 1;
    const mixWithSceneMusic = project.bgMusic?.mixWithSceneMusic !== false;

    let anySceneBgmActive = false;

    for (const slot of slots) {
      const scBgmUrl = sceneBgmUrlsRef.current.get(slot.scene.id);
      let el = sceneBgmPoolRef.current.get(slot.scene.id);
      const scStart =
        typeof slot.scene.bgMusicStartTime === 'number'
          ? Math.max(0, slot.scene.bgMusicStartTime)
          : slot.start;
      const scDur =
        typeof slot.scene.bgMusicDuration === 'number'
          ? Math.max(0.3, slot.scene.bgMusicDuration)
          : slot.dur;
      const scVol = Math.max(0, Math.min(1, slot.scene.bgMusicVolume ?? 0.35));
      const offset = time - scStart;

      if (bgmTrackMuted || !scBgmUrl || scVol <= 0 || offset < 0 || offset >= scDur || time >= totalDuration) {
        if (el && !el.paused) el.pause();
        continue;
      }

      anySceneBgmActive = true;
      if (!el) {
        el = new Audio();
        sceneBgmPoolRef.current.set(slot.scene.id, el);
      }
      el.volume = Math.max(0, Math.min(1, scVol * duckMult));
      el.loop = true;
      el.playbackRate = playbackSpeed;

      if (el.src !== scBgmUrl) {
        el.src = scBgmUrl;
        el.onloadedmetadata = () => {
          if (isFinite(el!.duration) && el!.duration > 0.2) {
            el!.currentTime = offset % el!.duration;
          }
        };
        el.play().catch(() => {});
      } else {
        if (isFinite(el.duration) && el.duration > 0.2) {
          const expected = offset % el.duration;
          if (Math.abs((el.currentTime || 0) - expected) > 0.5) {
            el.currentTime = expected;
          }
        }
        if (el.paused) el.play().catch(() => {});
      }
    }

    const globalBgmUrl = globalBgmUrlRef.current;
    const globalBgmVol = Math.max(0, Math.min(1, project.bgMusic?.volume ?? 0.25));
    const shouldPlayGlobalBgm =
      !bgmTrackMuted &&
      Boolean(globalBgmUrl) &&
      globalBgmVol > 0 &&
      time < totalDuration &&
      (mixWithSceneMusic || !anySceneBgmActive);

    if (!shouldPlayGlobalBgm || !globalBgmUrl) {
      if (!bgmEl.paused) bgmEl.pause();
    } else {
      bgmEl.volume = Math.max(0, Math.min(1, globalBgmVol * duckMult));
      bgmEl.loop = true;
      bgmEl.playbackRate = playbackSpeed;

      if (activeBgmUrlRef.current !== globalBgmUrl || bgmEl.src !== globalBgmUrl) {
        activeBgmUrlRef.current = globalBgmUrl;
        bgmEl.src = globalBgmUrl;
        bgmEl.onloadedmetadata = () => {
          if (isFinite(bgmEl.duration) && bgmEl.duration > 0.2) {
            bgmEl.currentTime = time % bgmEl.duration;
          }
        };
        bgmEl.play().catch(() => {});
      } else {
        if (isFinite(bgmEl.duration) && bgmEl.duration > 0.2) {
          const expectedPos = time % bgmEl.duration;
          if (Math.abs((bgmEl.currentTime || 0) - expectedPos) > 0.5) {
            bgmEl.currentTime = expectedPos;
          }
        }
        if (bgmEl.paused) {
          bgmEl.play().catch(() => {});
        }
      }
    }

    // 3. TRACK A3: Efek Suara & Audio Tambahan Fleksibel (SFX / A3)
    const a3Master = a3Track?.muted ? 0 : Math.max(0, Math.min(1.5, a3Track?.volume ?? 0.85));
    const liveA3Clips = draftA3ClipsRef.current || a3Track?.clips || [];
    for (const clip of liveA3Clips) {
      const a3Url = clip.assetId ? a3UrlsRef.current.get(clip.assetId) : undefined;
      let el = a3AudioPoolRef.current.get(clip.id);
      const cStart = Math.max(0, clip.startTime || 0);
      const cDur = Math.max(0.2, clip.duration || 1);
      const offset = time - cStart;
      const cVol = Math.max(0, Math.min(1, a3Master * (clip.volume ?? 1.0)));

      if (!a3Url || a3Master <= 0 || cVol <= 0 || offset < 0 || offset >= cDur || time >= totalDuration) {
        if (el && !el.paused) el.pause();
        continue;
      }

      if (!el) {
        el = new Audio();
        a3AudioPoolRef.current.set(clip.id, el);
      }
      el.volume = cVol;
      el.loop = Boolean(clip.loop);
      el.playbackRate = playbackSpeed;
      if (el.src !== a3Url) {
        el.src = a3Url;
        el.onloadedmetadata = () => {
          if (isFinite(el!.duration) && el!.duration > 0.1) {
            el!.currentTime = el!.loop ? offset % el!.duration : Math.min(el!.duration - 0.05, offset);
          }
        };
        el.play().catch(() => {});
      } else {
        const dur = isFinite(el.duration) && el.duration > 0.1 ? el.duration : cDur;
        if (!el.loop && offset >= dur) {
          if (!el.paused) el.pause();
        } else {
          const exp = el.loop ? offset % dur : offset;
          if (Math.abs((el.currentTime || 0) - exp) > 0.45) el.currentTime = Math.max(0, exp);
          if (el.paused) el.play().catch(() => {});
        }
      }
    }
  };

  const renderCanvasAtTime = (time: number) => {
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

    if (slots.length === 0) return;

    const overlapping: TimelineSlot[] = [];
    for (const s of slots) {
      if (time >= s.start && time < s.end) overlapping.push(s);
    }

    const maxSlotEnd = slots.reduce((m, s) => Math.max(m, s.end), 0);
    if (overlapping.length === 0) {
      if (time >= maxSlotEnd) {
        overlapping.push(slots[slots.length - 1]);
      } else {
        const subTrack = project.timeline.tracks.find((t) => t.id === 't1' || t.type === 'subtitles');
        drawStyledSubtitle(ctx, project.subtitles, width, height, time, Boolean(subTrack?.muted));
        return;
      }
    }

    if (overlapping.length >= 2) {
      const prevSlot = overlapping[0];
      const currSlot = overlapping[1];
      const prevP = Math.max(0, Math.min(1, (time - prevSlot.start) / prevSlot.dur));
      const currP = Math.max(0, Math.min(1, (time - currSlot.start) / currSlot.dur));
      const overlapDur = Math.max(0.05, prevSlot.end - currSlot.start);
      const alpha = Math.max(0, Math.min(1, (time - currSlot.start) / overlapDur));

      drawSlot(ctx, prevSlot, width, height, prevP, 1);
      drawSlot(ctx, currSlot, width, height, currP, alpha);
    } else {
      const slot = overlapping[0];
      const sceneTime = Math.max(0, time - slot.start);
      const sceneProgress = Math.max(0, Math.min(1, sceneTime / slot.dur));
      drawSlot(ctx, slot, width, height, sceneProgress, 1);

      if (sceneTime < (slot.transDur || 0.6) && slot.scene.transition === 'fade') {
        const fadeProgress = 1 - sceneTime / (slot.transDur || 0.6);
        ctx.fillStyle = `rgba(0,0,0,${fadeProgress})`;
        ctx.fillRect(0, 0, width, height);
      }
    }

    const subTrack = project.timeline.tracks.find((t) => t.id === 't1' || t.type === 'subtitles');
    drawStyledSubtitle(
      ctx,
      { ...project.subtitles, cues: activeCuesSource },
      width,
      height,
      time,
      Boolean(subTrack?.muted)
    );
  };

  useEffect(() => {
    if (isPlaying) {
      startTimeRef.current = performance.now();
      playheadStartRef.current = currentTimeRef.current;
      lastUiUpdateRef.current = performance.now();
      syncTimelineAudioAtTime(currentTimeRef.current, true);

      const loop = (time: number) => {
        const elapsed = ((time - startTimeRef.current) / 1000) * playbackSpeed;
        const newTime = playheadStartRef.current + elapsed;
        currentTimeRef.current = newTime;

        if (newTime >= totalDuration) {
          currentTimeRef.current = 0;
          setCurrentTime(0);
          renderCanvasAtTime(0);
          syncTimelineAudioAtTime(0, false);
          setIsPlaying(false);
        } else {
          renderCanvasAtTime(newTime);
          syncTimelineAudioAtTime(newTime, true);

          if (time - lastUiUpdateRef.current > 80) {
            setCurrentTime(newTime);
            lastUiUpdateRef.current = time;
          }

          animationFrameRef.current = requestAnimationFrame(loop);
        }
      };

      animationFrameRef.current = requestAnimationFrame(loop);
    } else {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      syncTimelineAudioAtTime(currentTimeRef.current, false);
      renderCanvasAtTime(currentTimeRef.current);
    }

    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [isPlaying, playbackSpeed, totalDuration, slots, project.subtitles, project.timeline, project.bgMusic, project.globalNarration, mediaTick]);

  renderCanvasAtTimeRef.current = renderCanvasAtTime;

  const previewLayout = useMemo(
    () => getPreviewCanvasLayout(project.aspectRatio),
    [project.aspectRatio]
  );

  useEffect(() => {
    if (!isPlaying) {
      currentTimeRef.current = currentTime;
      renderCanvasAtTime(currentTime);
    }
  }, [currentTime, slots, mediaTick, draftScenes, draftCues, project.aspectRatio, project.subtitles]);

  const formatTimecode = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 100);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragStateRef.current || suppressNextClickSeekRef.current) {
      suppressNextClickSeekRef.current = false;
      return;
    }
    const container = trackContainerRef.current || e.currentTarget;
    const rect = container.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, clickX / Math.max(1, rect.width)));
    const target = Math.round(ratio * totalDuration * 100) / 100;
    currentTimeRef.current = target;
    setCurrentTime(target);
    renderCanvasAtTime(target);
  };

  const handleUploadThumbnail = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const dataUrl = await readBlobAsDataUrl(file);
      const dims = await new Promise<{ width: number; height: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
        img.onerror = () => resolve({ width: 0, height: 0 });
        img.src = dataUrl;
      });

      const assetId = `asset-thumbnail-${Date.now()}`;
      const newAsset: Asset = {
        id: assetId,
        projectId: project.id,
        sceneId: 'thumbnail',
        type: 'image',
        filename: file.name,
        mimeType: file.type || 'image/png',
        fileSize: file.size,
        width: dims.width || undefined,
        height: dims.height || undefined,
        blob: file,
        dataUrl,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      };
      await storage.saveAsset(newAsset);

      onUpdateProject({
        ...project,
        thumbnail: {
          assetId,
          filename: file.name,
          width: dims.width || undefined,
          height: dims.height || undefined,
          includeAsIntro: project.thumbnail?.includeAsIntro ?? false,
          introDuration: project.thumbnail?.introDuration ?? 0.5,
          updatedAt: new Date().toISOString(),
        },
      });
      setBgmNotice(`Thumbnail "${file.name}" berhasil diunggah.`);
    } catch (err) {
      setBgmNotice(`Gagal mengunggah thumbnail: ${(err as Error)?.message || 'kesalahan berkas'}`);
    }
  };

  const handleRemoveThumbnail = () => {
    onUpdateProject({
      ...project,
      thumbnail: undefined,
    });
    setBgmNotice('Gambar thumbnail dihapus (opsional).');
  };

  const handleDownloadThumbnail = () => {
    if (!thumbnailUrl) return;
    const a = document.createElement('a');
    a.href = thumbnailUrl;
    a.download =
      project.thumbnail?.filename ||
      `${project.title.replace(/[^\w\s-]/g, '').replace(/\s+/g, '_')}_thumbnail.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  // --- GLOBAL & PER-SCENE AUDIO UPLOAD, BATCH, POSITION & VOLUME HANDLERS ---
  const handleUploadGlobalNarration = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const dataUrl = await readBlobAsDataUrl(file);
      let dur = 0;
      try {
        dur = await SyncEngine.measureAudioDuration(file);
      } catch {}

      const assetId = `asset-narr-global-${Date.now()}`;
      const newAsset: Asset = {
        id: assetId,
        projectId: project.id,
        type: 'audio',
        filename: file.name,
        mimeType: file.type || 'audio/mpeg',
        fileSize: file.size,
        duration: dur || undefined,
        blob: file,
        dataUrl,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      };
      await storage.saveAsset(newAsset);

      const updated = SyncEngine.synchronizeProject({
        ...project,
        globalNarration: {
          assetId,
          title: file.name,
          volume: project.globalNarration?.volume ?? 1.0,
          startTime: project.globalNarration?.startTime ?? 0,
          duration: dur || undefined,
          loop: project.globalNarration?.loop ?? false,
        },
      });
      onUpdateProject(updated);
      setBgmNotice(`Audio suara 1 video utuh "${file.name}" berhasil dipasang dan siap digabung ke MP4.`);
    } catch (err) {
      setBgmNotice(`Gagal mengunggah audio suara utuh: ${(err as Error)?.message || 'kesalahan berkas'}`);
    }
  };

  const handleRemoveGlobalNarration = () => {
    const updated = SyncEngine.synchronizeProject({
      ...project,
      globalNarration: undefined,
    });
    onUpdateProject(updated);
    setBgmNotice('Audio suara 1 video utuh dihapus.');
  };

  const handleUploadSceneAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedSceneId) return;

    try {
      const dataUrl = await readBlobAsDataUrl(file);
      let dur = 0;
      try {
        dur = await SyncEngine.measureAudioDuration(file);
      } catch {}

      const assetId = `asset-audio-sc-${selectedSceneId}-${Date.now()}`;
      const newAsset: Asset = {
        id: assetId,
        projectId: project.id,
        sceneId: selectedSceneId,
        type: 'audio',
        filename: file.name,
        mimeType: file.type || 'audio/mpeg',
        fileSize: file.size,
        duration: dur || undefined,
        blob: file,
        dataUrl,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      };
      await storage.saveAsset(newAsset);

      const nextScenes = project.scenes.map((s) => {
        if (s.id !== selectedSceneId) return s;
        const nextDur = dur > 0 ? dur : s.actualAudioDuration;
        return {
          ...s,
          audioAssetId: assetId,
          audioStatus: 'complete' as const,
          actualAudioDuration: nextDur || null,
          targetDuration: nextDur && nextDur > s.targetDuration ? Math.ceil(nextDur * 10) / 10 : s.targetDuration,
          audioVolume: s.audioVolume ?? 1.0,
          syncMetadata: {
            ...s.syncMetadata,
            imageDisplayDuration:
              nextDur && nextDur > (s.syncMetadata?.imageDisplayDuration || s.targetDuration)
                ? Math.ceil(nextDur * 10) / 10
                : s.syncMetadata?.imageDisplayDuration || s.targetDuration,
          },
        };
      });

      const updated = SyncEngine.synchronizeProject({ ...project, scenes: nextScenes });
      onUpdateProject(updated);
      setBgmNotice(`Audio suara "${file.name}" dipasang ke Adegan #${scenes.find((s) => s.id === selectedSceneId)?.order || ''}.`);
    } catch (err) {
      setBgmNotice(`Gagal mengunggah audio adegan: ${(err as Error)?.message || 'kesalahan berkas'}`);
    }
  };

  const handleBatchSceneAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0 || scenes.length === 0) return;

    try {
      const sortedFiles = [...fileList].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      );
      const startIndex = Math.max(0, scenes.findIndex((s) => s.id === selectedSceneId));
      const updatesBySceneId = new Map<string, { assetId: string; dur: number; filename: string }>();

      for (let i = 0; i < sortedFiles.length; i++) {
        const file = sortedFiles[i];
        // Cek apakah nama file mengandung nomor adegan (misal: adegan_3.mp3, 03.wav, scene-2.mp3)
        const numMatch = file.name.match(/(?:scene|adegan|sc)?[\s_-]*(\d{1,3})\b/i);
        let targetScene = scenes[startIndex + i];
        if (numMatch) {
          const parsedOrder = parseInt(numMatch[1], 10);
          const byOrder = scenes.find((s) => s.order === parsedOrder);
          if (byOrder && !updatesBySceneId.has(byOrder.id)) {
            targetScene = byOrder;
          }
        }
        if (!targetScene) continue;

        const dataUrl = await readBlobAsDataUrl(file);
        let dur = 0;
        try {
          dur = await SyncEngine.measureAudioDuration(file);
        } catch {}

        const assetId = `asset-audio-batch-${targetScene.id}-${Date.now()}-${i}`;
        const newAsset: Asset = {
          id: assetId,
          projectId: project.id,
          sceneId: targetScene.id,
          type: 'audio',
          filename: file.name,
          mimeType: file.type || 'audio/mpeg',
          fileSize: file.size,
          duration: dur || undefined,
          blob: file,
          dataUrl,
          validationStatus: 'valid',
          createdAt: new Date().toISOString(),
        };
        await storage.saveAsset(newAsset);
        updatesBySceneId.set(targetScene.id, { assetId, dur, filename: file.name });
      }

      if (updatesBySceneId.size === 0) {
        setBgmNotice('Tidak ada adegan target tersisa untuk berkas yang dipilih.');
        return;
      }

      const nextScenes = project.scenes.map((s) => {
        const up = updatesBySceneId.get(s.id);
        if (!up) return s;
        const nextDur = up.dur > 0 ? up.dur : s.actualAudioDuration;
        return {
          ...s,
          audioAssetId: up.assetId,
          audioStatus: 'complete' as const,
          actualAudioDuration: nextDur || null,
          targetDuration: nextDur && nextDur > s.targetDuration ? Math.ceil(nextDur * 10) / 10 : s.targetDuration,
          audioVolume: s.audioVolume ?? 1.0,
          syncMetadata: {
            ...s.syncMetadata,
            imageDisplayDuration:
              nextDur && nextDur > (s.syncMetadata?.imageDisplayDuration || s.targetDuration)
                ? Math.ceil(nextDur * 10) / 10
                : s.syncMetadata?.imageDisplayDuration || s.targetDuration,
          },
        };
      });

      onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
      setBgmNotice(`${updatesBySceneId.size} audio suara adegan berhasil diunggah sekaligus!`);
    } catch (err) {
      setBgmNotice(`Gagal unggah batch audio adegan: ${(err as Error)?.message || 'kesalahan berkas'}`);
    }
  };

  const handleRemoveSceneAudio = (sceneId: string) => {
    const nextScenes = project.scenes.map((s) =>
      s.id === sceneId
        ? {
            ...s,
            audioAssetId: undefined,
            audioStatus: 'idle' as const,
            actualAudioDuration: null,
            syncMetadata: { ...s.syncMetadata, customAudioStart: undefined },
          }
        : s
    );
    onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
    setBgmNotice('Audio suara adegan dihapus.');
  };

  const handleUploadGlobalBgm = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const dataUrl = await readBlobAsDataUrl(file);
      let dur = 0;
      try {
        dur = await SyncEngine.measureAudioDuration(file);
      } catch {}

      const assetId = `asset-music-global-${Date.now()}`;
      const newAsset: Asset = {
        id: assetId,
        projectId: project.id,
        type: 'music',
        filename: file.name,
        mimeType: file.type || 'audio/mpeg',
        fileSize: file.size,
        duration: dur || undefined,
        blob: file,
        dataUrl,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      };
      await storage.saveAsset(newAsset);

      const updated = SyncEngine.synchronizeProject({
        ...project,
        bgMusic: {
          ...project.bgMusic,
          assetId,
          title: file.name,
          loop: true,
          mixWithSceneMusic: project.bgMusic?.mixWithSceneMusic ?? true,
        },
        exportSettings: {
          ...project.exportSettings,
          includeMusic: true,
        },
      });
      onUpdateProject(updated);
      setBgmNotice(`Musik latar 1 video utuh "${file.name}" berhasil dipasang (auto-loop & auto-potong di akhir video).`);
    } catch (err) {
      setBgmNotice(`Gagal mengunggah musik latar: ${(err as Error)?.message || 'kesalahan berkas'}`);
    }
  };

  const handleRemoveGlobalBgm = () => {
    const updated = SyncEngine.synchronizeProject({
      ...project,
      bgMusic: {
        ...project.bgMusic,
        assetId: undefined,
        title: 'Belum ada musik latar',
      },
    });
    onUpdateProject(updated);
    setBgmNotice('Musik latar 1 video utuh dihapus.');
  };

  const handleUploadSceneBgm = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedSceneId) return;

    try {
      const dataUrl = await readBlobAsDataUrl(file);
      let dur = 0;
      try {
        dur = await SyncEngine.measureAudioDuration(file);
      } catch {}

      const assetId = `asset-music-sc-${selectedSceneId}-${Date.now()}`;
      const newAsset: Asset = {
        id: assetId,
        projectId: project.id,
        sceneId: selectedSceneId,
        type: 'music',
        filename: file.name,
        mimeType: file.type || 'audio/mpeg',
        fileSize: file.size,
        duration: dur || undefined,
        blob: file,
        dataUrl,
        validationStatus: 'valid',
        createdAt: new Date().toISOString(),
      };
      await storage.saveAsset(newAsset);

      const currentSlot = slots.find((sl) => sl.scene.id === selectedSceneId);
      const nextScenes = project.scenes.map((s) =>
        s.id === selectedSceneId
          ? {
              ...s,
              bgMusicAssetId: assetId,
              bgMusicTitle: file.name,
              bgMusicVolume: s.bgMusicVolume ?? 0.35,
              bgMusicStartTime: s.bgMusicStartTime ?? currentSlot?.start,
              bgMusicDuration: s.bgMusicDuration ?? (dur > 0 ? Math.min(dur, currentSlot?.dur || dur) : currentSlot?.dur),
            }
          : s
      );
      const updated = SyncEngine.synchronizeProject({
        ...project,
        scenes: nextScenes,
        exportSettings: {
          ...project.exportSettings,
          includeMusic: true,
        },
      });
      onUpdateProject(updated);
      setBgmNotice(`Musik khusus adegan "${file.name}" berhasil ditambahkan.`);
    } catch (err) {
      setBgmNotice(`Gagal mengunggah musik adegan: ${(err as Error)?.message || 'kesalahan berkas'}`);
    }
  };

  const handleRemoveSceneBgm = (sceneId: string) => {
    const nextScenes = project.scenes.map((s) =>
      s.id === sceneId
        ? {
            ...s,
            bgMusicAssetId: undefined,
            bgMusicTitle: undefined,
            bgMusicStartTime: undefined,
            bgMusicDuration: undefined,
          }
        : s
    );
    onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
    setBgmNotice('Musik khusus adegan dihapus.');
  };

  const updateNarrationVolume = (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    const nextTracks = project.timeline.tracks.map((t) =>
      t.id === 'a1' || t.type === 'narration' ? { ...t, volume: clamped } : t
    );
    onUpdateProject(
      {
        ...project,
        timeline: { ...project.timeline, tracks: nextTracks },
      },
      'a1-master-vol'
    );
  };

  const updateGlobalBgmVolume = (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    const nextTracks = project.timeline.tracks.map((t) =>
      t.id === 'a2' || t.type === 'music' ? { ...t, volume: clamped } : t
    );
    onUpdateProject(
      {
        ...project,
        bgMusic: { ...project.bgMusic, volume: clamped },
        timeline: { ...project.timeline, tracks: nextTracks },
      },
      'a2-global-vol'
    );
  };

  const updateBgmDucking = (duck: number) => {
    const clamped = Math.max(0, Math.min(0.8, duck));
    onUpdateProject(
      {
        ...project,
        bgMusic: { ...project.bgMusic, ducking: clamped },
      },
      'bgm-ducking'
    );
  };

  const toggleMixWithSceneMusic = () => {
    const nextMix = !(project.bgMusic?.mixWithSceneMusic !== false);
    onUpdateProject({
      ...project,
      bgMusic: { ...project.bgMusic, mixWithSceneMusic: nextMix },
    });
  };

  // --- TRACK A3: EFEK SUARA / MUSIK TAMBAHAN FLEKSIBEL (TAMBAH DI MANAPUN & GESER BEBAS) ---
  const handleUploadA3Clips = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    try {
      const existingA3 = project.timeline.tracks.find((t) => t.id === 'a3' || t.type === 'sfx');
      const existingClips = existingA3?.clips || [];
      let cursorTime = Math.max(0, Math.round(currentTimeRef.current * 10) / 10);
      const newClips: TimelineClip[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const dataUrl = await readBlobAsDataUrl(file);
        let dur = 0;
        try {
          dur = await SyncEngine.measureAudioDuration(file);
        } catch {}
        const clipDur = Math.max(0.5, Math.round((dur > 0 ? dur : 3.0) * 10) / 10);
        const assetId = `asset-sfx-a3-${Date.now()}-${i}`;
        const newAsset: Asset = {
          id: assetId,
          projectId: project.id,
          type: 'sfx',
          filename: file.name,
          mimeType: file.type || 'audio/mpeg',
          fileSize: file.size,
          duration: clipDur,
          blob: file,
          dataUrl,
          validationStatus: 'valid',
          createdAt: new Date().toISOString(),
        };
        await storage.saveAsset(newAsset);

        const clipId = `a3-clip-${Date.now()}-${i}`;
        newClips.push({
          id: clipId,
          trackId: 'a3',
          assetId,
          title: file.name,
          startTime: cursorTime,
          duration: clipDur,
          type: 'sfx',
          volume: 1.0,
          loop: false,
        });
        cursorTime = Math.round((cursorTime + Math.min(clipDur, 2.0)) * 10) / 10;
      }

      const mergedClips = [...existingClips, ...newClips];
      let hasA3 = false;
      let nextTracks = project.timeline.tracks
        .filter((t) => t.id !== 'v2' && t.type !== 'overlay')
        .map((t) => {
          if (t.id === 'a3' || t.type === 'sfx') {
            hasA3 = true;
            return { ...t, id: 'a3', type: 'sfx' as const, clips: mergedClips };
          }
          return t;
        });

      if (!hasA3) {
        const a3Default: TimelineTrack = {
          id: 'a3',
          name: 'Efek & Audio (SFX)',
          label: 'A3',
          type: 'sfx',
          muted: false,
          volume: 0.85,
          clips: mergedClips,
        };
        const t1Idx = nextTracks.findIndex((t) => t.id === 't1' || t.type === 'subtitles');
        nextTracks =
          t1Idx >= 0
            ? [...nextTracks.slice(0, t1Idx), a3Default, ...nextTracks.slice(t1Idx)]
            : [...nextTracks, a3Default];
      }

      onUpdateProject(
        SyncEngine.synchronizeProject({
          ...project,
          timeline: { ...project.timeline, tracks: nextTracks },
        })
      );
      if (newClips.length > 0) {
        setSelectedA3ClipId(newClips[0].id);
        setAudioPanelTab('sfx');
      }
      setBgmNotice(
        `${newClips.length} audio/efek A3 ditambahkan pada ${newClips[0]?.startTime.toFixed(1)}d & siap ikut ter-render ke MP4.`
      );
    } catch (err) {
      setBgmNotice(`Gagal mengunggah audio A3: ${(err as Error)?.message || 'kesalahan berkas'}`);
    }
  };

  const updateA3Clip = (clipId: string, patch: Partial<TimelineClip>) => {
    const nextTracks = project.timeline.tracks.map((t) => {
      if (t.id !== 'a3' && t.type !== 'sfx') return t;
      return {
        ...t,
        clips: (t.clips || []).map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
      };
    });
    onUpdateProject(
      SyncEngine.synchronizeProject({
        ...project,
        timeline: { ...project.timeline, tracks: nextTracks },
      })
    );
  };

  const handleDeleteA3Clip = (clipId: string) => {
    const nextTracks = project.timeline.tracks.map((t) => {
      if (t.id !== 'a3' && t.type !== 'sfx') return t;
      return {
        ...t,
        clips: (t.clips || []).filter((c) => c.id !== clipId),
      };
    });
    if (selectedA3ClipId === clipId) setSelectedA3ClipId(null);
    onUpdateProject(
      SyncEngine.synchronizeProject({
        ...project,
        timeline: { ...project.timeline, tracks: nextTracks },
      })
    );
    setBgmNotice('Klip audio A3 dihapus.');
  };

  const updateA3TrackVolume = (vol: number) => {
    const clamped = Math.max(0, Math.min(1.5, vol));
    const nextTracks = project.timeline.tracks.map((t) =>
      t.id === 'a3' || t.type === 'sfx' ? { ...t, volume: clamped } : t
    );
    onUpdateProject({
      ...project,
      timeline: { ...project.timeline, tracks: nextTracks },
    });
  };

  // --- SCENE CLIP TOOLBAR ACTIONS ---
  const selectedSlot = slots.find((s) => s.scene.id === selectedSceneId) || slots[0] || null;
  const selectedScene = selectedSlot?.scene || null;
  const selectedA3Clip =
    activeA3Clips.find((c) => c.id === selectedA3ClipId) || activeA3Clips[0] || null;

  const handleSwapSceneOrder = (dir: -1 | 1) => {
    if (!selectedScene) return;
    const idx = scenes.findIndex((s) => s.id === selectedScene.id);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= scenes.length) return;

    const reordered = [...scenes];
    const temp = reordered[idx];
    reordered[idx] = reordered[targetIdx];
    reordered[targetIdx] = temp;
    const normalized = reordered.map((s, i) => ({
      ...s,
      order: i + 1,
      syncMetadata: { ...s.syncMetadata, customStartTime: undefined },
    }));
    onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: normalized }));
  };

  const handleAdjustSelectedDuration = (delta: number) => {
    if (!selectedScene || !selectedSlot) return;
    const nextDur = Math.max(1.0, Math.round((selectedSlot.dur + delta) * 10) / 10);
    const nextScenes = project.scenes.map((s) =>
      s.id === selectedScene.id
        ? {
            ...s,
            targetDuration: nextDur,
            syncMetadata: { ...s.syncMetadata, imageDisplayDuration: nextDur },
          }
        : s
    );
    onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
  };

  const handleAutoSnapTimeline = () => {
    const snapped = project.scenes.map((s) => ({
      ...s,
      syncMetadata: {
        ...s.syncMetadata,
        customStartTime: undefined,
      },
    }));
    onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: snapped }));
  };

  const a1Track = project.timeline.tracks.find((t) => t.id === 'a1' || t.type === 'narration');
  const a2Track = project.timeline.tracks.find((t) => t.id === 'a2' || t.type === 'music');
  const a3Track = project.timeline.tracks.find((t) => t.id === 'a3' || t.type === 'sfx');
  const narrationVolPct = Math.round((a1Track?.muted ? 0 : a1Track?.volume ?? 1.0) * 100);
  const bgmVolPct = Math.round((a2Track?.muted ? 0 : project.bgMusic?.volume ?? 0.25) * 100);
  const a3MasterVolPct = Math.round((a3Track?.muted ? 0 : a3Track?.volume ?? 0.85) * 100);
  const duckingPct = Math.round((project.bgMusic?.ducking ?? 0.35) * 100);

  // Hapus baris V2 & pastikan baris A3 tersedia di tampilan timeline
  const tracks: TimelineTrack[] = useMemo(() => {
    const filtered = project.timeline.tracks.filter((t) => t.id !== 'v2' && t.type !== 'overlay');
    if (filtered.some((t) => t.id === 'a3' || t.type === 'sfx')) return filtered;
    const a3Default: TimelineTrack = {
      id: 'a3',
      name: 'Efek & Audio (SFX)',
      label: 'A3',
      type: 'sfx',
      muted: false,
      volume: 0.85,
      clips: [],
    };
    const t1Idx = filtered.findIndex((t) => t.id === 't1' || t.type === 'subtitles');
    return t1Idx >= 0
      ? [...filtered.slice(0, t1Idx), a3Default, ...filtered.slice(t1Idx)]
      : [...filtered, a3Default];
  }, [project.timeline.tracks]);

  const handleRecoverOrphanScenes = () => {
    if (orphanGroups.length === 0) return;
    const motions: MotionType[] = ['ken-burns-in', 'ken-burns-out', 'pan-left', 'pan-right'];
    const recoveredScenes: Scene[] = orphanGroups.map((g, idx) => {
      const audDur = g.audioAsset?.duration && g.audioAsset.duration > 0 ? g.audioAsset.duration : null;
      const targetDur = audDur ? Math.max(2, Math.round(audDur * 10) / 10) : 6.0;
      return {
        id: g.sceneId,
        projectId: project.id,
        order: idx + 1,
        title: g.title || `Adegan Pulihan ${idx + 1}`,
        imagePrompt: `Visual adegan: ${g.title}`,
        narration: g.title,
        targetDuration: targetDur,
        actualAudioDuration: audDur,
        imageAssetId: g.imageAsset?.id,
        audioAssetId: g.audioAsset?.id,
        imageStatus: g.imageAsset ? 'complete' : 'idle',
        audioStatus: g.audioAsset ? 'complete' : 'idle',
        syncStatus: g.imageAsset && g.audioAsset ? 'in_sync' : 'waiting',
        transition: 'crossfade',
        transitionDuration: 0.5,
        motion: motions[idx % motions.length],
        isLocked: false,
        syncMetadata: {
          audioStart: 0,
          audioEnd: audDur || targetDur,
          imageDisplayDuration: (audDur || targetDur) + 0.5,
          introDelay: 0.2,
          holdEnding: 0.3,
        },
        createdAt: g.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });

    const earliestExisting = scenes.reduce(
      (min, s) => (s.createdAt && (!min || s.createdAt < min) ? s.createdAt : min),
      ''
    );
    const earliestOrphan = recoveredScenes[0]?.createdAt || '';
    const mergedRaw =
      earliestOrphan && earliestExisting && earliestOrphan < earliestExisting
        ? [...recoveredScenes, ...scenes]
        : [...scenes, ...recoveredScenes];

    const unified = mergedRaw.map((s, idx) => ({
      ...s,
      order: idx + 1,
      syncMetadata: {
        ...s.syncMetadata,
        customStartTime: undefined,
      },
    }));

    const synchronized = SyncEngine.synchronizeProject({
      ...project,
      scenes: unified,
    });
    onUpdateProject(synchronized);
    setOrphanGroups([]);
    setBgmNotice(
      `Berhasil menggabungkan ${recoveredScenes.length} adegan dari Pustaka Aset (total sekarang: ${unified.length} adegan urut #1..#${unified.length}).`
    );
  };

  const trackMinWidthPx = slots.length > 6 ? Math.round(slots.length * 140 * zoom) : 0;
  const minClipPct = slots.length > 25 ? Math.max(0.04, 50 / slots.length) : 2;
  const minCuePct = slots.length > 25 ? Math.max(0.03, 40 / slots.length) : 1.5;

  const rulerTicks = useMemo(() => {
    const baseTicks = Math.round(8 * zoom);
    const widthTicks = trackMinWidthPx > 0 ? Math.round(trackMinWidthPx / 110) : baseTicks;
    const targetTicks = Math.max(4, Math.min(140, Math.max(baseTicks, widthTicks)));
    const rawStep = totalDuration / targetTicks;
    const niceSteps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = niceSteps.find((s) => s >= rawStep) || Math.ceil(rawStep / 60) * 60;
    const ticks: number[] = [];
    for (let t = 0; t <= totalDuration + 0.001; t += step) {
      ticks.push(Math.round(t * 10) / 10);
    }
    return ticks;
  }, [totalDuration, zoom, trackMinWidthPx]);

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-5 overflow-x-hidden">
      {/* Header Atas */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#1f2230]">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>Timeline Video Non-Linear</span>
            <span className="text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full bg-purple-950 text-purple-300 border border-purple-700/40">
              {scenes.length} Adegan · {loadedStats.images}/{scenes.length} Gambar · {loadedStats.audios}/{scenes.length} Audio WAV
            </span>
            {orphanGroups.length > 0 && (
              <button
                type="button"
                onClick={handleRecoverOrphanScenes}
                className="text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full bg-emerald-950/80 hover:bg-emerald-900 text-emerald-200 border border-emerald-500/60 font-bold transition-colors"
                title="Gabungkan audio & gambar adegan sebelumnya yang ada di Pustaka Aset ke dalam 1 Timeline berurutan"
              >
                + Gabungkan {orphanGroups.length} Adegan Aset Tertinggal ke Timeline
              </button>
            )}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          {/* Tombol Upload Gambar Thumbnail Manual (Opsional) */}
          <input
            ref={thumbnailInputRef}
            type="file"
            accept="image/*,.png,.jpg,.jpeg,.webp"
            onChange={handleUploadThumbnail}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => setThumbnailModalOpen(true)}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors whitespace-nowrap ${
              thumbnailUrl
                ? 'bg-indigo-950/70 border-indigo-500/60 text-indigo-200 hover:bg-indigo-900/70'
                : 'bg-[#141624] border-[#262b40] text-zinc-300 hover:text-white hover:border-purple-500/50'
            }`}
            title="Unggah Gambar Thumbnail Manual (Opsional — boleh iya atau tidak)"
          >
            {thumbnailUrl ? (
              <img
                src={thumbnailUrl}
                alt="Thumbnail"
                className="w-5 h-3.5 rounded object-cover border border-indigo-400/60 shrink-0"
              />
            ) : (
              <ImagePlus className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            )}
            <span>{thumbnailUrl ? 'Thumbnail Aktif' : 'Thumbnail (Opsional)'}</span>
          </button>

          {/* Saklar Toggle Aktif / Nonaktif Subtitle */}
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(project.subtitles?.settings?.enabled)}
            onClick={() => {
              const nextEnabled = !(project.subtitles?.settings?.enabled ?? true);
              const updatedTracks = project.timeline.tracks.map((t) =>
                t.id === 't1' || t.type === 'subtitles' ? { ...t, muted: !nextEnabled } : t
              );
              onUpdateProject({
                ...project,
                timeline: { ...project.timeline, tracks: updatedTracks },
                subtitles: {
                  ...project.subtitles,
                  settings: { ...project.subtitles.settings, enabled: nextEnabled },
                },
                exportSettings: {
                  ...project.exportSettings,
                  burnSubtitles: nextEnabled,
                },
              });
            }}
            className={`flex items-center gap-2.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors whitespace-nowrap ${
              project.subtitles?.settings?.enabled
                ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-200 hover:bg-emerald-900/60'
                : 'bg-[#141624] border-[#262b40] text-zinc-400 hover:text-zinc-200'
            }`}
            title="Saklar ON/OFF: Pilih apakah video memakai subtitle atau tanpa subtitle"
          >
            {project.subtitles?.settings?.enabled ? (
              <Eye className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <EyeOff className="w-3.5 h-3.5 text-zinc-500" />
            )}
            <span>
              {project.subtitles?.settings?.enabled ? 'Beri Subtitle: YA' : 'Beri Subtitle: TIDAK'}
            </span>
            <span
              className={`w-8 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                project.subtitles?.settings?.enabled ? 'bg-emerald-500 justify-end' : 'bg-zinc-700 justify-start'
              }`}
            >
              <span className="w-3 h-3 rounded-full bg-white shadow" />
            </span>
          </button>

          {/* Tombol Subtitle Otomatis + Ikon Pengaturan (Gear) */}
          <div className="flex items-center rounded-xl bg-[#151828] border border-purple-500/40 overflow-hidden shadow-md">
            <button
              onClick={() => {
                setIsPlaying(false);
                setSubtitleModalTab('transcribe');
                setSubtitleModalOpen(true);
                setAutoStartSignal((n) => n + 1);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 hover:bg-purple-600/30 text-purple-200 hover:text-white text-xs font-bold transition-colors whitespace-nowrap"
              title="Buat subtitle otomatis dari suara di timeline menggunakan Whisper AI"
            >
              <Wand2 className="w-3.5 h-3.5 text-purple-400" />
              <span>Subtitle Otomatis</span>
            </button>
            <button
              onClick={() => {
                setIsPlaying(false);
                setSubtitleModalTab('style');
                setSubtitleModalOpen(true);
              }}
              className="px-2.5 py-2 border-l border-purple-500/30 hover:bg-purple-600/30 text-zinc-300 hover:text-white transition-colors"
              title="Pengaturan Mesin Subtitle AI (Model, Bahasa, Gaya, Kamus, Editor, Ekspor)"
              aria-label="Pengaturan Subtitle Otomatis"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={() => {
              setIsPlaying(false);
              onQuickRender();
            }}
            className="flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-emerald-600 hover:from-purple-500 hover:to-emerald-500 text-white text-xs font-bold shadow-md shadow-purple-950/40 whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            <span>Gabungkan & Render Video Sekarang</span>
          </button>
        </div>
      </div>

      {/* Monitor Preview & Kontrol Pemutar + Musik Latar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        <div className="lg:col-span-7 rounded-2xl bg-[#090a10] border border-[#202436] p-3 sm:p-4 flex flex-col items-center justify-center relative shadow-2xl overflow-hidden min-w-0">
          <div className={`${previewLayout.containerClass} rounded-xl overflow-hidden bg-black shadow-2xl relative border border-zinc-800`}>
            <canvas
              ref={previewCanvasRef}
              width={previewLayout.width}
              height={previewLayout.height}
              className="w-full h-full object-contain"
            />
          </div>

          <div className="w-full flex items-center justify-between mt-3 px-1 text-xs text-zinc-400 font-mono">
            <span className="flex items-center gap-1.5 font-bold text-white">
              <Clock className="w-3.5 h-3.5 text-purple-400" />
              <span>{formatTimecode(currentTime)}</span>
              <span className="text-zinc-600">/</span>
              <span className="text-zinc-500">{formatTimecode(totalDuration)}</span>
            </span>

            <span className="text-[11px] text-zinc-500 font-sans truncate">
              Profil: <b className="text-zinc-300">{project.resolution}</b> ({project.aspectRatio}) @ {project.fps}fps
            </span>
          </div>
        </div>

        {/* Panel Kontrol Transport, Mixer Volume & Unggah Musik Latar */}
        <div className="lg:col-span-5 rounded-2xl bg-[#0f111a] border border-[#202436] p-4 space-y-4 min-w-0">
          <div>
            <div className="text-xs font-bold text-zinc-300 mb-2.5 flex items-center justify-between">
              <span>Kontrol Pemutar Gabungan</span>
              <span className="font-mono text-[10px] text-purple-400">PLAYHEAD: {currentTime.toFixed(2)}d</span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 p-2.5 rounded-xl bg-[#141624] border border-[#23273c]">
              <button
                onClick={() => {
                  currentTimeRef.current = 0;
                  setCurrentTime(0);
                }}
                className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
                title="Rewind ke Awal"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                onClick={() => {
                  const cues = activeCuesSource;
                  const prev = [...cues].reverse().find((c) => c.startTime < currentTimeRef.current - 0.15);
                  if (prev) {
                    currentTimeRef.current = prev.startTime;
                    setCurrentTime(prev.startTime);
                  }
                }}
                className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
                title="Subtitle Sebelumnya"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                onClick={() => setIsPlaying(!isPlaying)}
                className="p-3 rounded-full bg-purple-600 hover:bg-purple-500 text-white shadow-lg shadow-purple-950/50 transition-all hover:scale-105"
                title={isPlaying ? 'Jeda' : 'Putar'}
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white ml-0.5" />}
              </button>

              <button
                onClick={() => {
                  const cues = activeCuesSource;
                  const next = cues.find((c) => c.startTime > currentTimeRef.current + 0.15);
                  if (next) {
                    currentTimeRef.current = next.startTime;
                    setCurrentTime(next.startTime);
                  }
                }}
                className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
                title="Subtitle Berikutnya"
              >
                <SkipForward className="w-4 h-4" />
              </button>

              <button
                onClick={() => {
                  setIsPlaying(false);
                  currentTimeRef.current = 0;
                  setCurrentTime(0);
                }}
                className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
                title="Hentikan (Stop)"
              >
                <Square className="w-4 h-4" />
              </button>

              <select
                value={playbackSpeed}
                onChange={(e) => setPlaybackSpeed(parseFloat(e.target.value))}
                className="px-2 py-1.5 rounded-lg bg-zinc-800 border border-zinc-700 text-xs font-mono text-zinc-200"
                title="Kecepatan Pemutaran"
              >
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((sp) => (
                  <option key={sp} value={sp}>
                    {sp}x
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Mixer Audio Interaktif (Master + Gabung Utuh & Per Adegan) */}
          <div className="space-y-2.5 pt-3 border-t border-[#1c2030] text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-zinc-200 flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-purple-400" />
                <span>Mixer Master Audio & Penggabungan</span>
              </span>
              <button
                type="button"
                onClick={toggleMixWithSceneMusic}
                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors ${
                  project.bgMusic?.mixWithSceneMusic !== false
                    ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
                    : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                }`}
                title="Jika AKTIF: Musik 1 Video Utuh & Musik Per Adegan diputar bersamaan jadi satu di MP4"
              >
                {project.bgMusic?.mixWithSceneMusic !== false ? 'Mix Utuh+Adegan: YA' : 'Adegan Gantikan Utuh'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400 flex items-center gap-1 text-[11px]">
                    <Mic2 className="w-3 h-3 text-purple-400" />
                    <span>Master Suara (A1)</span>
                  </span>
                  <span className="font-mono text-white font-bold tabular-nums text-[11px]">{narrationVolPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={narrationVolPct}
                  onChange={(e) => updateNarrationVolume(Number(e.target.value) / 100)}
                  className="w-full accent-purple-500 cursor-pointer h-1.5"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400 flex items-center gap-1 text-[11px]">
                    <Music className="w-3 h-3 text-emerald-400" />
                    <span>Musik Utuh (A2)</span>
                  </span>
                  <span className="font-mono text-white font-bold tabular-nums text-[11px]">{bgmVolPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={bgmVolPct}
                  onChange={(e) => updateGlobalBgmVolume(Number(e.target.value) / 100)}
                  className="w-full accent-emerald-500 cursor-pointer h-1.5"
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400 text-[11px]">Redam Musik Saat Narasi Berbicara (Ducking)</span>
                <span className="font-mono text-zinc-200 font-bold text-[11px] tabular-nums">{duckingPct}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={80}
                step={5}
                value={duckingPct}
                onChange={(e) => updateBgmDucking(Number(e.target.value) / 100)}
                className="w-full accent-indigo-500 cursor-pointer h-1.5"
              />
            </div>
          </div>

          {/* Panel Fleksibel Audio: Tab Narasi/Suara (A1) & Musik/Audio Latar (A2) */}
          <div className="space-y-2.5 pt-3 border-t border-[#1c2030] text-xs">
            <input
              ref={globalNarrInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
              onChange={handleUploadGlobalNarration}
              className="hidden"
            />
            <input
              ref={sceneAudioInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
              onChange={handleUploadSceneAudio}
              className="hidden"
            />
            <input
              ref={batchSceneAudioInputRef}
              type="file"
              multiple
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
              onChange={handleBatchSceneAudioUpload}
              className="hidden"
            />
            <input
              ref={globalBgmInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
              onChange={handleUploadGlobalBgm}
              className="hidden"
            />
            <input
              ref={sceneBgmInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
              onChange={handleUploadSceneBgm}
              className="hidden"
            />
            <input
              ref={a3UploadInputRef}
              type="file"
              multiple
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
              onChange={handleUploadA3Clips}
              className="hidden"
            />

            {/* Tab Switcher: Audio Suara (A1) vs Musik Latar (A2) vs Efek & Audio (A3) */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0b0d14] border border-[#21253a]">
              <button
                type="button"
                onClick={() => setAudioPanelTab('narration')}
                className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[10px] sm:text-[11px] font-bold transition-colors ${
                  audioPanelTab === 'narration'
                    ? 'bg-purple-600 text-white shadow'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Mic2 className="w-3 h-3 shrink-0" />
                <span className="truncate">Suara (A1)</span>
              </button>
              <button
                type="button"
                onClick={() => setAudioPanelTab('music')}
                className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[10px] sm:text-[11px] font-bold transition-colors ${
                  audioPanelTab === 'music'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Music className="w-3 h-3 shrink-0" />
                <span className="truncate">Musik (A2)</span>
              </button>
              <button
                type="button"
                onClick={() => setAudioPanelTab('sfx')}
                className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[10px] sm:text-[11px] font-bold transition-colors ${
                  audioPanelTab === 'sfx'
                    ? 'bg-cyan-600 text-white shadow'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <AudioLines className="w-3 h-3 shrink-0" />
                <span className="truncate">Efek (A3)</span>
              </button>
            </div>

            {audioPanelTab === 'narration' ? (
              <div className="space-y-2.5">
                {/* 1A. Audio Suara 1 Video Utuh */}
                <div className="p-2.5 rounded-xl bg-[#131624] border border-[#23283d] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-fuchsia-300">Audio Suara 1 Video Utuh</div>
                      <div className="text-[10px] text-zinc-400 truncate">
                        {project.globalNarration?.assetId
                          ? project.globalNarration?.title || 'Audio utuh terpasang'
                          : 'Opsional: 1 file suara penuh untuk seluruh video'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => globalNarrInputRef.current?.click()}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-[11px] font-bold whitespace-nowrap"
                      >
                        <Upload className="w-3 h-3" />
                        <span>{project.globalNarration?.assetId ? 'Ganti' : 'Unggah'}</span>
                      </button>
                      {project.globalNarration?.assetId && (
                        <button
                          type="button"
                          onClick={handleRemoveGlobalNarration}
                          className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-800/40"
                          title="Hapus Audio Suara Utuh"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {project.globalNarration?.assetId && (
                    <div className="space-y-1.5 pt-1 border-t border-[#1e2235]">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-zinc-400 whitespace-nowrap">Vol Utuh:</span>
                        <input
                          type="range"
                          min={0}
                          max={150}
                          step={5}
                          value={Math.round((project.globalNarration.volume ?? 1.0) * 100)}
                          onChange={(e) => {
                            const v = Number(e.target.value) / 100;
                            onUpdateProject({
                              ...project,
                              globalNarration: { ...project.globalNarration!, volume: v },
                            });
                          }}
                          className="flex-1 accent-fuchsia-500 cursor-pointer h-1.5"
                        />
                        <span className="text-[10px] font-mono text-white font-bold w-9 text-right tabular-nums">
                          {Math.round((project.globalNarration.volume ?? 1.0) * 100)}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <div className="flex items-center gap-1">
                          <span className="text-zinc-400">Mulai:</span>
                          <button
                            type="button"
                            onClick={() => {
                              const cur = project.globalNarration?.startTime ?? 0;
                              onUpdateProject({
                                ...project,
                                globalNarration: { ...project.globalNarration!, startTime: Math.max(0, Math.round((cur - 0.5) * 10) / 10) },
                              });
                            }}
                            className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                          >
                            -0.5d
                          </button>
                          <span className="font-mono text-fuchsia-300 font-bold px-1">
                            {(project.globalNarration.startTime ?? 0).toFixed(1)}d
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const cur = project.globalNarration?.startTime ?? 0;
                              onUpdateProject({
                                ...project,
                                globalNarration: { ...project.globalNarration!, startTime: Math.round((cur + 0.5) * 10) / 10 },
                              });
                            }}
                            className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                          >
                            +0.5d
                          </button>
                        </div>
                        <label className="flex items-center gap-1 text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(project.globalNarration.loop)}
                            onChange={(e) =>
                              onUpdateProject({
                                ...project,
                                globalNarration: { ...project.globalNarration!, loop: e.target.checked },
                              })
                            }
                            className="accent-fuchsia-500"
                          />
                          <span>Ulangi</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* 1B. Audio Suara Per Adegan (Fleksibel sebagian / semua + geser + volume sendiri) */}
                <div className="p-2.5 rounded-xl bg-[#131624] border border-[#23283d] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-purple-300 whitespace-nowrap">
                      Audio Per Adegan:
                    </span>
                    <select
                      value={selectedScene?.id || ''}
                      onChange={(e) => setSelectedSceneId(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[#0d0f18] border border-[#262b42] text-[11px] text-zinc-200 truncate"
                    >
                      {scenes.map((s) => {
                        const hasAud = Boolean(s.audioAssetId) || sceneAudioUrlsRef.current.has(s.id);
                        return (
                          <option key={s.id} value={s.id}>
                            #{s.order} {hasAud ? '●' : '○'} {s.title}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {selectedScene && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => sceneAudioInputRef.current?.click()}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold whitespace-nowrap"
                        >
                          <Upload className="w-3 h-3" />
                          <span>
                            {selectedScene.audioAssetId || sceneAudioUrlsRef.current.has(selectedScene.id)
                              ? 'Ganti Suara Adegan'
                              : 'Unggah Suara Adegan'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => batchSceneAudioInputRef.current?.click()}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-950/70 hover:bg-indigo-900/70 text-indigo-200 border border-indigo-600/40 text-[10px] font-bold whitespace-nowrap"
                          title="Unggah banyak file audio sekaligus untuk beberapa atau semua adegan"
                        >
                          <Files className="w-3 h-3" />
                          <span>Unggah Banyak</span>
                        </button>

                        {(selectedScene.audioAssetId || sceneAudioUrlsRef.current.has(selectedScene.id)) && (
                          <button
                            type="button"
                            onClick={() => handleRemoveSceneAudio(selectedScene.id)}
                            className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-800/40"
                            title="Hapus Audio Adegan Ini"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {(selectedScene.audioAssetId || sceneAudioUrlsRef.current.has(selectedScene.id)) && (
                        <div className="space-y-1.5 pt-1 border-t border-[#1e2235]">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-zinc-400 whitespace-nowrap">Vol Suara #{selectedScene.order}:</span>
                            <input
                              type="range"
                              min={0}
                              max={150}
                              step={5}
                              value={Math.round((selectedScene.audioVolume ?? 1.0) * 100)}
                              onChange={(e) => {
                                const v = Number(e.target.value) / 100;
                                const nextScenes = project.scenes.map((s) =>
                                  s.id === selectedScene.id ? { ...s, audioVolume: v } : s
                                );
                                onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                              }}
                              className="flex-1 accent-purple-500 cursor-pointer h-1.5"
                            />
                            <span className="text-[10px] font-mono text-white font-bold w-9 text-right tabular-nums">
                              {Math.round((selectedScene.audioVolume ?? 1.0) * 100)}%
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <div className="flex items-center gap-1">
                              <span className="text-zinc-400">Posisi A1:</span>
                              <button
                                type="button"
                                onClick={() => {
                                  const slotStart = selectedSlot?.start ?? 0;
                                  const cur =
                                    typeof selectedScene.syncMetadata?.customAudioStart === 'number'
                                      ? selectedScene.syncMetadata.customAudioStart
                                      : slotStart + (selectedScene.syncMetadata?.introDelay ?? 0.2);
                                  const nextStart = Math.max(0, Math.round((cur - 0.5) * 10) / 10);
                                  const nextScenes = project.scenes.map((s) =>
                                    s.id === selectedScene.id
                                      ? { ...s, syncMetadata: { ...s.syncMetadata, customAudioStart: nextStart } }
                                      : s
                                  );
                                  onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                -0.5d
                              </button>
                              <span className="font-mono text-purple-300 font-bold px-1">
                                {(typeof selectedScene.syncMetadata?.customAudioStart === 'number'
                                  ? selectedScene.syncMetadata.customAudioStart
                                  : (selectedSlot?.start ?? 0) + (selectedScene.syncMetadata?.introDelay ?? 0.2)
                                ).toFixed(1)}
                                d
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const slotStart = selectedSlot?.start ?? 0;
                                  const cur =
                                    typeof selectedScene.syncMetadata?.customAudioStart === 'number'
                                      ? selectedScene.syncMetadata.customAudioStart
                                      : slotStart + (selectedScene.syncMetadata?.introDelay ?? 0.2);
                                  const nextStart = Math.round((cur + 0.5) * 10) / 10;
                                  const nextScenes = project.scenes.map((s) =>
                                    s.id === selectedScene.id
                                      ? { ...s, syncMetadata: { ...s.syncMetadata, customAudioStart: nextStart } }
                                      : s
                                  );
                                  onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                +0.5d
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const nextScenes = project.scenes.map((s) =>
                                  s.id === selectedScene.id
                                    ? { ...s, syncMetadata: { ...s.syncMetadata, customAudioStart: undefined } }
                                    : s
                                );
                                onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                              }}
                              className="text-zinc-400 hover:text-white underline"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : audioPanelTab === 'music' ? (
              <div className="space-y-2.5">
                {/* 2A. Musik 1 Video Utuh (Auto-Loop & Auto-Potong) */}
                <div className="p-2.5 rounded-xl bg-[#131624] border border-[#23283d] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-emerald-300">Musik Latar 1 Video Utuh</div>
                      <div className="text-[10px] text-zinc-400 truncate">
                        {project.bgMusic?.assetId
                          ? project.bgMusic?.title || 'Musik terpasang'
                          : 'Belum ada lagu diunggah (MP3/WAV)'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => globalBgmInputRef.current?.click()}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold whitespace-nowrap"
                      >
                        <Upload className="w-3 h-3" />
                        <span>{project.bgMusic?.assetId ? 'Ganti' : 'Unggah'}</span>
                      </button>
                      {project.bgMusic?.assetId && (
                        <button
                          type="button"
                          onClick={handleRemoveGlobalBgm}
                          className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-800/40"
                          title="Hapus Musik Video Utuh"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    Otomatis berulang dari awal jika lagu selesai duluan & terpotong di akhir video.
                  </div>
                </div>

                {/* 2B. Musik / Audio Khusus Per Adegan */}
                <div className="p-2.5 rounded-xl bg-[#131624] border border-[#23283d] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-teal-300 whitespace-nowrap">
                      Musik Per Adegan:
                    </span>
                    <select
                      value={selectedScene?.id || ''}
                      onChange={(e) => setSelectedSceneId(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[#0d0f18] border border-[#262b42] text-[11px] text-zinc-200 truncate"
                    >
                      {scenes.map((s) => (
                        <option key={s.id} value={s.id}>
                          #{s.order} {s.bgMusicAssetId ? '●' : '○'} {s.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedScene && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-zinc-400 truncate">
                          {selectedScene.bgMusicAssetId
                            ? selectedScene.bgMusicTitle || 'Musik adegan aktif'
                            : 'Belum ada musik khusus adegan ini'}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => sceneBgmInputRef.current?.click()}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-bold whitespace-nowrap"
                          >
                            <Upload className="w-3 h-3" />
                            <span>{selectedScene.bgMusicAssetId ? 'Ganti' : 'Unggah Lagu'}</span>
                          </button>
                          {selectedScene.bgMusicAssetId && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSceneBgm(selectedScene.id)}
                              className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-800/40"
                              title="Hapus Musik Khusus Adegan Ini"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {selectedScene.bgMusicAssetId && (
                        <div className="space-y-1.5 pt-1 border-t border-[#1e2235]">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-zinc-400 whitespace-nowrap">Vol Musik #{selectedScene.order}:</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={Math.round((selectedScene.bgMusicVolume ?? 0.35) * 100)}
                              onChange={(e) => {
                                const v = Number(e.target.value) / 100;
                                const nextScenes = project.scenes.map((s) =>
                                  s.id === selectedScene.id ? { ...s, bgMusicVolume: v } : s
                                );
                                onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                              }}
                              className="flex-1 accent-teal-500 cursor-pointer h-1.5"
                            />
                            <span className="text-[10px] font-mono text-white font-bold w-9 text-right tabular-nums">
                              {Math.round((selectedScene.bgMusicVolume ?? 0.35) * 100)}%
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                            <div className="flex items-center gap-1">
                              <span className="text-zinc-400">Mulai:</span>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = selectedScene.bgMusicStartTime ?? selectedSlot?.start ?? 0;
                                  const nextStart = Math.max(0, Math.round((cur - 0.5) * 10) / 10);
                                  const nextScenes = project.scenes.map((s) =>
                                    s.id === selectedScene.id ? { ...s, bgMusicStartTime: nextStart } : s
                                  );
                                  onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                -0.5d
                              </button>
                              <span className="font-mono text-teal-300 font-bold">
                                {(selectedScene.bgMusicStartTime ?? selectedSlot?.start ?? 0).toFixed(1)}d
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = selectedScene.bgMusicStartTime ?? selectedSlot?.start ?? 0;
                                  const nextStart = Math.round((cur + 0.5) * 10) / 10;
                                  const nextScenes = project.scenes.map((s) =>
                                    s.id === selectedScene.id ? { ...s, bgMusicStartTime: nextStart } : s
                                  );
                                  onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                +0.5d
                              </button>
                            </div>

                            <div className="flex items-center gap-1">
                              <span className="text-zinc-400">Durasi:</span>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = selectedScene.bgMusicDuration ?? selectedSlot?.dur ?? 5;
                                  const nextDur = Math.max(0.5, Math.round((cur - 0.5) * 10) / 10);
                                  const nextScenes = project.scenes.map((s) =>
                                    s.id === selectedScene.id ? { ...s, bgMusicDuration: nextDur } : s
                                  );
                                  onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                -0.5d
                              </button>
                              <span className="font-mono text-teal-300 font-bold">
                                {(selectedScene.bgMusicDuration ?? selectedSlot?.dur ?? 5).toFixed(1)}d
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = selectedScene.bgMusicDuration ?? selectedSlot?.dur ?? 5;
                                  const nextDur = Math.round((cur + 0.5) * 10) / 10;
                                  const nextScenes = project.scenes.map((s) =>
                                    s.id === selectedScene.id ? { ...s, bgMusicDuration: nextDur } : s
                                  );
                                  onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                +0.5d
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                const nextScenes = project.scenes.map((s) =>
                                  s.id === selectedScene.id
                                    ? { ...s, bgMusicStartTime: undefined, bgMusicDuration: undefined }
                                    : s
                                );
                                onUpdateProject(SyncEngine.synchronizeProject({ ...project, scenes: nextScenes }));
                              }}
                              className="text-zinc-400 hover:text-white underline"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* 3. Track A3: Efek Suara / Audio Latar Tambahan di Titik Mana Pun */}
                <div className="p-2.5 rounded-xl bg-[#131624] border border-[#23283d] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-cyan-300">Efek Suara & Audio Tambahan (Track A3)</div>
                      <div className="text-[10px] text-zinc-400">
                        Ditambahkan tepat di Playhead ({currentTime.toFixed(1)}d) & bebas digeser ke mana saja.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => a3UploadInputRef.current?.click()}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah Audio A3</span>
                    </button>
                  </div>

                  {/* Master Volume A3 */}
                  <div className="flex items-center gap-2 pt-1 border-t border-[#1e2235]">
                    <span className="text-[10px] text-zinc-400 whitespace-nowrap">Master A3:</span>
                    <input
                      type="range"
                      min={0}
                      max={150}
                      step={5}
                      value={a3MasterVolPct}
                      onChange={(e) => updateA3TrackVolume(Number(e.target.value) / 100)}
                      className="flex-1 accent-cyan-500 cursor-pointer h-1.5"
                    />
                    <span className="text-[10px] font-mono text-white font-bold w-9 text-right tabular-nums">
                      {a3MasterVolPct}%
                    </span>
                  </div>
                </div>

                {/* Daftar & Pengaturan Klip A3 Terpilih */}
                <div className="p-2.5 rounded-xl bg-[#131624] border border-[#23283d] space-y-2">
                  {activeA3Clips.length === 0 ? (
                    <div className="text-[11px] text-zinc-500 text-center py-2">
                      Belum ada efek suara/audio di Track A3. Klik <b className="text-cyan-300">+ Tambah Audio A3</b> atau ikon <b className="text-cyan-300">+</b> di baris A3.
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-cyan-300 whitespace-nowrap">Klip A3 ({activeA3Clips.length}):</span>
                        <select
                          value={selectedA3Clip?.id || ''}
                          onChange={(e) => setSelectedA3ClipId(e.target.value)}
                          className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[#0d0f18] border border-[#262b42] text-[11px] text-zinc-200 truncate"
                        >
                          {activeA3Clips.map((c, idx) => (
                            <option key={c.id} value={c.id}>
                              #{idx + 1} · {c.title} ({c.startTime.toFixed(1)}d)
                            </option>
                          ))}
                        </select>
                        {selectedA3Clip && (
                          <button
                            type="button"
                            onClick={() => handleDeleteA3Clip(selectedA3Clip.id)}
                            className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-800/40 shrink-0"
                            title="Hapus Klip A3 Terpilih"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {selectedA3Clip && (
                        <div className="space-y-1.5 pt-1 border-t border-[#1e2235]">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-zinc-400 whitespace-nowrap">Vol Klip:</span>
                            <input
                              type="range"
                              min={0}
                              max={150}
                              step={5}
                              value={Math.round((selectedA3Clip.volume ?? 1.0) * 100)}
                              onChange={(e) =>
                                updateA3Clip(selectedA3Clip.id, { volume: Number(e.target.value) / 100 })
                              }
                              className="flex-1 accent-cyan-500 cursor-pointer h-1.5"
                            />
                            <span className="text-[10px] font-mono text-white font-bold w-9 text-right tabular-nums">
                              {Math.round((selectedA3Clip.volume ?? 1.0) * 100)}%
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                            <div className="flex items-center gap-1">
                              <span className="text-zinc-400">Mulai:</span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateA3Clip(selectedA3Clip.id, {
                                    startTime: Math.max(0, Math.round((selectedA3Clip.startTime - 0.5) * 10) / 10),
                                  })
                                }
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                -0.5d
                              </button>
                              <span className="font-mono text-cyan-300 font-bold">
                                {selectedA3Clip.startTime.toFixed(1)}d
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateA3Clip(selectedA3Clip.id, {
                                    startTime: Math.round((selectedA3Clip.startTime + 0.5) * 10) / 10,
                                  })
                                }
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                +0.5d
                              </button>
                            </div>

                            <div className="flex items-center gap-1">
                              <span className="text-zinc-400">Durasi:</span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateA3Clip(selectedA3Clip.id, {
                                    duration: Math.max(0.2, Math.round((selectedA3Clip.duration - 0.5) * 10) / 10),
                                  })
                                }
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                -0.5d
                              </button>
                              <span className="font-mono text-cyan-300 font-bold">
                                {selectedA3Clip.duration.toFixed(1)}d
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateA3Clip(selectedA3Clip.id, {
                                    duration: Math.round((selectedA3Clip.duration + 0.5) * 10) / 10,
                                  })
                                }
                                className="px-1.5 py-0.5 rounded bg-[#1b1f33] border border-[#2a304c] text-zinc-200 font-mono"
                              >
                                +0.5d
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px]">
                            <button
                              type="button"
                              onClick={() =>
                                updateA3Clip(selectedA3Clip.id, {
                                  startTime: Math.max(0, Math.round(currentTime * 10) / 10),
                                })
                              }
                              className="px-2 py-0.5 rounded bg-cyan-950/70 hover:bg-cyan-900/70 text-cyan-200 border border-cyan-600/40 font-semibold"
                            >
                              Pindah ke Playhead ({currentTime.toFixed(1)}d)
                            </button>

                            <label className="flex items-center gap-1 text-zinc-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedA3Clip.loop)}
                                onChange={(e) =>
                                  updateA3Clip(selectedA3Clip.id, { loop: e.target.checked })
                                }
                                className="accent-cyan-500"
                              />
                              <span>Ulangi (Loop)</span>
                            </label>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {bgmNotice && (
              <div className="text-[11px] text-emerald-300 bg-emerald-950/40 border border-emerald-700/40 px-2.5 py-1.5 rounded-lg">
                {bgmNotice}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Workspace Multi-Track Timeline Fleksibel ala CapCut */}
      <div className="rounded-2xl bg-[#0b0c12] border border-[#202436] shadow-2xl overflow-hidden flex flex-col min-w-0">
        {/* Toolbar Undo/Redo + Klip Terpilih + Zoom */}
        <div className="p-3 bg-[#11131c] border-b border-[#1c2030] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-bold text-zinc-300 uppercase tracking-wider text-[11px]">Track Timeline</span>
            <span className="text-zinc-400 font-mono text-[11px] tabular-nums">TOTAL: {totalDuration.toFixed(1)}d</span>

            {/* Tombol Kembali (Undo) & Lanjutkan (Redo) */}
            <div className="flex items-center gap-1 pl-2 border-l border-[#25293d]">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoCount === 0}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold transition-colors ${
                  undoCount > 0
                    ? 'bg-[#181b2a] hover:bg-purple-900/50 text-zinc-100 border-[#2d3350] hover:border-purple-500/60'
                    : 'bg-[#12141f] text-zinc-600 border-[#1e2234] cursor-not-allowed'
                }`}
                title="Kembali / Batalkan Edit Terakhir (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Kembali</span>
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoCount === 0}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold transition-colors ${
                  redoCount > 0
                    ? 'bg-[#181b2a] hover:bg-purple-900/50 text-zinc-100 border-[#2d3350] hover:border-purple-500/60'
                    : 'bg-[#12141f] text-zinc-600 border-[#1e2234] cursor-not-allowed'
                }`}
                title="Lanjutkan / Ulangi Edit (Ctrl+Y)"
              >
                <Redo2 className="w-3.5 h-3.5" />
                <span>Lanjutkan</span>
              </button>
            </div>

            {selectedSlot && (
              <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-[#25293d]">
                <span className="text-[11px] text-purple-300 font-semibold truncate max-w-[160px]">
                  Adegan #{selectedSlot.scene.order}
                </span>
                <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                  {selectedSlot.start.toFixed(1)}d–{selectedSlot.end.toFixed(1)}d ({selectedSlot.dur.toFixed(1)}d)
                </span>
                <button
                  type="button"
                  onClick={() => handleSwapSceneOrder(-1)}
                  disabled={selectedSlot.index === 0}
                  className="p-1 rounded bg-[#181b2a] hover:bg-[#23273d] disabled:opacity-30 text-zinc-300 border border-[#272c44]"
                  title="Tukar Urutan ke Kiri"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSwapSceneOrder(1)}
                  disabled={selectedSlot.index === slots.length - 1}
                  className="p-1 rounded bg-[#181b2a] hover:bg-[#23273d] disabled:opacity-30 text-zinc-300 border border-[#272c44]"
                  title="Tukar Urutan ke Kanan"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleAdjustSelectedDuration(-0.5)}
                  className="flex items-center gap-0.5 px-1.5 py-1 rounded bg-[#181b2a] hover:bg-[#23273d] text-zinc-300 border border-[#272c44] text-[10px] font-mono"
                  title="Kurangi Durasi Kotak 0.5 detik"
                >
                  <Minus className="w-2.5 h-2.5" />
                  <span>0.5d</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAdjustSelectedDuration(0.5)}
                  className="flex items-center gap-0.5 px-1.5 py-1 rounded bg-[#181b2a] hover:bg-[#23273d] text-zinc-300 border border-[#272c44] text-[10px] font-mono"
                  title="Tambah Durasi Kotak 0.5 detik"
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>0.5d</span>
                </button>
                <button
                  type="button"
                  onClick={handleAutoSnapTimeline}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-purple-950/60 hover:bg-purple-900/70 text-purple-200 border border-purple-700/40 text-[10px] font-semibold"
                  title="Rapikan & rapatkan semua kotak adegan tanpa jeda kosong"
                >
                  <Magnet className="w-3 h-3" />
                  <span>Susun Rapat</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setSubtitlePreselectedSceneIds([selectedSlot.scene.id]);
                    setSubtitleSceneSelectSignal((n) => n + 1);
                    setSubtitleModalTab('transcribe');
                    setSubtitleModalOpen(true);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-200 border border-emerald-700/40 text-[10px] font-semibold"
                  title={`Buat atau perbaiki ulang subtitle khusus Adegan #${selectedSlot.scene.order}`}
                >
                  <Wand2 className="w-3 h-3" />
                  <span>Subtitle Adegan</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[10px] text-zinc-500 hidden md:inline">
              Geser garis ungu atau klik penggaris waktu untuk maju/mundur video
            </span>
            <button
              onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400"
              title="Perkecil Zoom"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="font-mono text-zinc-400 text-[11px] tabular-nums">{(zoom * 100).toFixed(0)}%</span>
            <button
              onClick={() => setZoom(Math.min(3.0, zoom + 0.25))}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400"
              title="Perbesar Zoom"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex min-w-0">
          <div className="w-28 sm:w-40 lg:w-48 bg-[#0e1018] border-r border-[#1c2030] shrink-0 text-xs select-none">
            {/* Header Pojok Penggaris Waktu */}
            <div className="h-7 px-2 sm:px-3 flex items-center justify-between border-b border-[#1f2438] bg-[#0b0d14] text-[10px] font-mono">
              <span className="text-zinc-500 font-bold tracking-wider">WAKTU</span>
              <span className="text-purple-400 font-bold tabular-nums">{currentTime.toFixed(2)}d</span>
            </div>

            {tracks.map((track) => {
              const rowH = track.id === 'a1' || track.type === 'narration' || track.id === 'a2' || track.type === 'music' ? 'h-16' : 'h-14';
              const isA3 = track.id === 'a3' || track.type === 'sfx';
              return (
                <div
                  key={track.id}
                  className={`${rowH} px-2 sm:px-3 flex items-center justify-between border-b border-[#171926] text-zinc-300`}
                >
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    <span
                      className={`font-mono text-[9px] sm:text-[10px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 ${
                        isA3
                          ? 'text-cyan-400 bg-cyan-950/50 border-cyan-700/50'
                          : 'text-purple-400 bg-[#161826] border-[#282d44]'
                      }`}
                    >
                      {track.label}
                    </span>
                    <span className="font-semibold text-[11px] sm:text-xs truncate max-w-[55px] sm:max-w-[85px]">
                      {track.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isA3 && (
                      <button
                        type="button"
                        onClick={() => {
                          setAudioPanelTab('sfx');
                          a3UploadInputRef.current?.click();
                        }}
                        className="p-1 rounded bg-cyan-950/60 hover:bg-cyan-800/70 text-cyan-300 border border-cyan-700/50"
                        title="Tambah Audio / Efek ke Track A3 pada Posisi Playhead"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      onClick={() => {
                        const updatedTracks = project.timeline.tracks.map((t) =>
                          t.id === track.id ? { ...t, muted: !t.muted } : t
                        );
                        onUpdateProject({
                          ...project,
                          timeline: { ...project.timeline, tracks: updatedTracks },
                        });
                      }}
                      className={`p-1 rounded shrink-0 ${
                        track.muted ? 'text-red-400' : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                      title={track.muted ? 'Bungkam Aktif' : 'Suara Aktif'}
                    >
                      {track.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div
            ref={scrollContainerRef}
            onClick={handleSeek}
            className="flex-1 overflow-x-auto relative bg-[#090a10] cursor-pointer min-h-[308px] min-w-0 select-none"
          >
            <div
              ref={trackContainerRef}
              style={{
                width: `${Math.max(100, zoom * 100)}%`,
                minWidth: trackMinWidthPx > 0 ? `${trackMinWidthPx}px` : undefined,
                position: 'relative',
              }}
            >
              {/* Penggaris Waktu Profesional (Klik atau Geser Kanan/Kiri untuk Scrubbing Video) */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  startPlayheadScrub(e.clientX);
                }}
                className="h-7 border-b border-[#22273c] bg-[#0d0f18] relative cursor-ew-resize select-none"
                title="Klik atau seret ke kiri/kanan pada penggaris waktu untuk memajukan / memundurkan video"
              >
                {rulerTicks.map((tick) => {
                  const pct = (tick / totalDuration) * 100;
                  return (
                    <div
                      key={tick}
                      style={{ left: `${pct}%` }}
                      className="absolute bottom-0 top-1 pointer-events-none flex flex-col justify-between"
                    >
                      <span className="text-[9px] font-mono text-zinc-400 -translate-x-1/2 pl-2 whitespace-nowrap tabular-nums">
                        {tick % 1 === 0 ? `${tick}d` : `${tick.toFixed(1)}d`}
                      </span>
                      <div className="w-px h-2 bg-[#323856]" />
                    </div>
                  );
                })}
              </div>

              {/* Garis Ungu Playhead Interaktif (Kepala & Garis Vertikal Bebas Digeser Fleksibel) */}
              <div
                style={{ left: `${Math.max(0, Math.min(100, (currentTime / totalDuration) * 100))}%` }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  startPlayheadScrub(e.clientX);
                }}
                onClick={(e) => e.stopPropagation()}
                className="absolute top-0 bottom-0 w-3.5 -ml-[7px] z-30 pointer-events-auto cursor-ew-resize group flex flex-col items-center touch-none"
                title="Seret garis ungu ke kiri/kanan untuk memundurkan atau mempercepat video secara fleksibel"
              >
                {/* Kepala Playhead ala Editor Profesional */}
                <div className="w-4 h-5 rounded-t-md rounded-b-sm bg-gradient-to-b from-fuchsia-400 to-purple-600 group-hover:scale-110 transition-transform shadow-[0_0_12px_rgba(192,132,252,0.95)] flex items-center justify-center border border-white/60 shrink-0">
                  <div className="w-0.5 h-2.5 bg-white/80 rounded-full" />
                </div>
                {isScrubbingPlayhead && (
                  <div className="absolute -top-6 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-purple-600 text-white font-mono text-[10px] font-bold shadow-lg whitespace-nowrap pointer-events-none border border-white/30">
                    {formatTimecode(currentTime)}
                  </div>
                )}
                {/* Garis Ungu Vertikal */}
                <div
                  className={`flex-1 transition-all shadow-[0_0_12px_rgba(168,85,247,0.85)] ${
                    isScrubbingPlayhead
                      ? 'w-[3px] bg-fuchsia-400'
                      : 'w-[2px] bg-purple-500 group-hover:w-[3px] group-hover:bg-fuchsia-400'
                  }`}
                />
              </div>

              {tracks.map((track) => {
                // V1: Visual Adegan (geser horizontal + tarik tepi kiri/kanan)
                if (track.id === 'v1' || track.type === 'video') {
                  return (
                    <div
                      key={track.id}
                      className="h-14 border-b border-[#161824] relative flex items-center"
                    >
                      {slots.map((slot) => {
                        const leftPct = (slot.start / totalDuration) * 100;
                        const widthPct = (slot.dur / totalDuration) * 100;
                        const isSelected = selectedSceneId === slot.scene.id;
                        return (
                          <div
                            key={slot.scene.id}
                            style={{
                              left: `${leftPct}%`,
                              width: `${Math.max(widthPct, minClipPct)}%`,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSceneId(slot.scene.id);
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedSceneId(slot.scene.id);
                              dragStateRef.current = {
                                kind: 'v1-move',
                                sceneId: slot.scene.id,
                                origStart: slot.start,
                                origDur: slot.dur,
                                startX: e.clientX,
                              };
                            }}
                            className={`absolute h-10 rounded-md border text-[11px] font-semibold px-2.5 flex items-center justify-between select-none shadow-sm cursor-grab active:cursor-grabbing group ${
                              isSelected
                                ? 'bg-indigo-700/80 border-white text-white z-20 ring-2 ring-purple-500/70'
                                : 'bg-indigo-900/55 border-indigo-500 text-indigo-100 hover:border-indigo-300 z-10'
                            }`}
                            title={`Geser kotak untuk ubah posisi mulai, atau tarik tepi kiri/kanan untuk ubah durasi (${slot.dur.toFixed(1)}d)`}
                          >
                            {/* Handle Kiri */}
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setSelectedSceneId(slot.scene.id);
                                dragStateRef.current = {
                                  kind: 'v1-left',
                                  sceneId: slot.scene.id,
                                  origStart: slot.start,
                                  origDur: slot.dur,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/40 rounded-l-md"
                            />
                            <span className="truncate pointer-events-none">
                              #{slot.scene.order} {slot.scene.title}
                            </span>
                            <span className="font-mono text-[9px] opacity-85 shrink-0 ml-1 tabular-nums pointer-events-none">
                              {slot.dur.toFixed(1)}d
                            </span>
                            {/* Handle Kanan */}
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setSelectedSceneId(slot.scene.id);
                                dragStateRef.current = {
                                  kind: 'v1-right',
                                  sceneId: slot.scene.id,
                                  origStart: slot.start,
                                  origDur: slot.dur,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/40 rounded-r-md"
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                }

                // A1: Narasi Suara (Audio 1 Video Utuh + Audio Per Adegan bebas digeser kiri/kanan)
                if (track.id === 'a1' || track.type === 'narration') {
                  const hasGlobalNarr = Boolean(project.globalNarration?.assetId);
                  const gNarrStart =
                    draftGlobalNarrStart !== null
                      ? draftGlobalNarrStart
                      : Math.max(0, project.globalNarration?.startTime ?? 0);
                  const gNarrDur = project.globalNarration?.loop
                    ? Math.max(1, totalDuration - gNarrStart)
                    : Math.min(totalDuration - gNarrStart, project.globalNarration?.duration || totalDuration);
                  const gLeftPct = (gNarrStart / totalDuration) * 100;
                  const gWidthPct = Math.max(2, (gNarrDur / totalDuration) * 100);

                  return (
                    <div
                      key={track.id}
                      className="h-16 border-b border-[#161824] relative flex items-center"
                    >
                      {hasGlobalNarr && (
                        <div
                          style={{ left: `${gLeftPct}%`, width: `${gWidthPct}%` }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAudioPanelTab('narration');
                          }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setAudioPanelTab('narration');
                            dragStateRef.current = {
                              kind: 'a1-global-move',
                              origStart: gNarrStart,
                              startX: e.clientX,
                            };
                          }}
                          className="absolute top-1 h-5 rounded border bg-fuchsia-950/80 border-fuchsia-500/80 text-fuchsia-200 text-[10px] font-bold px-2 flex items-center justify-between truncate select-none cursor-grab active:cursor-grabbing z-10"
                          title={`Geser kanan/kiri Audio Suara 1 Video Utuh (${project.globalNarration?.title || 'Audio Utuh'})`}
                        >
                          <span className="truncate pointer-events-none">
                            Utuh: {project.globalNarration?.title || 'Audio Video Utuh'} · {Math.round((project.globalNarration?.volume ?? 1) * 100)}%
                          </span>
                          <span className="font-mono text-[9px] opacity-80 ml-1 pointer-events-none">
                            {gNarrStart.toFixed(1)}d
                          </span>
                        </div>
                      )}

                      {slots.map((slot) => {
                        const intro = slot.scene.syncMetadata?.introDelay ?? 0.2;
                        const speechDur = slot.scene.actualAudioDuration || Math.max(1, slot.dur - intro);
                        const audioStart =
                          typeof slot.scene.syncMetadata?.customAudioStart === 'number'
                            ? Math.max(0, slot.scene.syncMetadata.customAudioStart)
                            : slot.start + intro;
                        const hasAudio =
                          Boolean(slot.scene.audioAssetId) || sceneAudioUrlsRef.current.has(slot.scene.id);
                        const leftPct = (audioStart / totalDuration) * 100;
                        const widthPct = (speechDur / totalDuration) * 100;
                        const volPct = Math.round((slot.scene.audioVolume ?? 1.0) * 100);

                        return (
                          <div
                            key={`a1-${slot.scene.id}`}
                            style={{
                              left: `${leftPct}%`,
                              width: `${Math.max(widthPct, minClipPct)}%`,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSceneId(slot.scene.id);
                              setAudioPanelTab('narration');
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedSceneId(slot.scene.id);
                              setAudioPanelTab('narration');
                              if (hasAudio) {
                                dragStateRef.current = {
                                  kind: 'a1-move',
                                  sceneId: slot.scene.id,
                                  origAudioStart: audioStart,
                                  startX: e.clientX,
                                };
                              }
                            }}
                            className={`absolute ${hasGlobalNarr ? 'bottom-1 h-8' : 'h-10'} rounded-md border text-[11px] font-semibold px-2 flex items-center justify-between truncate select-none shadow-sm ${
                              hasAudio
                                ? selectedSceneId === slot.scene.id
                                  ? 'bg-purple-700/85 border-purple-200 text-white z-20 cursor-grab active:cursor-grabbing'
                                  : 'bg-purple-900/70 border-purple-500 text-purple-100 hover:border-purple-300 z-10 cursor-grab active:cursor-grabbing'
                                : 'bg-zinc-900/35 border-dashed border-zinc-700 text-zinc-500 hover:border-purple-500/60 hover:text-zinc-300 cursor-pointer z-0'
                            }`}
                            title={
                              hasAudio
                                ? `Geser kanan/kiri Audio Suara Adegan #${slot.scene.order} (${audioStart.toFixed(1)}d, Vol ${volPct}%)`
                                : `Adegan #${slot.scene.order} belum ada suara — klik untuk unggah di panel kanan`
                            }
                          >
                            <span className="truncate pointer-events-none">
                              {hasAudio ? `Suara #${slot.scene.order} (${volPct}%)` : `Kosong #${slot.scene.order}`}
                            </span>
                            <span className="font-mono text-[9px] opacity-80 shrink-0 ml-1 tabular-nums pointer-events-none">
                              {hasAudio ? `${audioStart.toFixed(1)}d` : '+'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                }

                // A2: Musik Latar (Musik 1 Video Utuh + Musik Per Adegan bebas digeser & atur durasi)
                if (track.id === 'a2' || track.type === 'music') {
                  const sceneBgmSlots = slots.filter((s) => Boolean(s.scene.bgMusicAssetId));
                  const hasGlobalBgm = Boolean(project.bgMusic?.assetId);
                  return (
                    <div
                      key={track.id}
                      className="h-16 border-b border-[#161824] relative flex items-center"
                    >
                      {(hasGlobalBgm || sceneBgmSlots.length === 0) && (
                        <div
                          style={{ left: '0%', width: '100%' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAudioPanelTab('music');
                          }}
                          className={`absolute ${sceneBgmSlots.length > 0 ? 'top-1 h-5 text-[10px]' : 'h-10 text-[11px]'} rounded-md border bg-emerald-950/55 border-emerald-600/80 text-emerald-200 font-semibold px-2.5 flex items-center justify-between truncate select-none`}
                          title="Musik Latar 1 Video Utuh (auto-loop & auto-potong di akhir video)"
                        >
                          <span className="truncate">
                            {hasGlobalBgm
                              ? `Utuh: ${project.bgMusic.title} · ${bgmVolPct}% (Auto-Loop)`
                              : project.bgMusic?.title || 'Musik Latar Standar (Belum ada lagu)'}
                          </span>
                          <span className="font-mono text-[9px] opacity-80 shrink-0 ml-2 tabular-nums">
                            {totalDuration.toFixed(1)}d
                          </span>
                        </div>
                      )}

                      {sceneBgmSlots.map((slot) => {
                        const scStart =
                          typeof slot.scene.bgMusicStartTime === 'number'
                            ? Math.max(0, slot.scene.bgMusicStartTime)
                            : slot.start;
                        const scDur =
                          typeof slot.scene.bgMusicDuration === 'number'
                            ? Math.max(0.3, slot.scene.bgMusicDuration)
                            : slot.dur;
                        const leftPct = (scStart / totalDuration) * 100;
                        const widthPct = (scDur / totalDuration) * 100;
                        const scVolPct = Math.round((slot.scene.bgMusicVolume ?? 0.35) * 100);
                        const isSel = selectedSceneId === slot.scene.id;
                        return (
                          <div
                            key={`a2-sc-${slot.scene.id}`}
                            style={{
                              left: `${leftPct}%`,
                              width: `${Math.max(widthPct, minClipPct)}%`,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSceneId(slot.scene.id);
                              setAudioPanelTab('music');
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedSceneId(slot.scene.id);
                              setAudioPanelTab('music');
                              dragStateRef.current = {
                                kind: 'a2-move',
                                sceneId: slot.scene.id,
                                origStart: scStart,
                                origDur: scDur,
                                startX: e.clientX,
                              };
                            }}
                            className={`absolute ${hasGlobalBgm ? 'bottom-1 h-8' : 'h-10'} rounded-md border text-[11px] font-bold px-2.5 flex items-center justify-between truncate select-none cursor-grab active:cursor-grabbing shadow ${
                              isSel
                                ? 'bg-teal-600/90 border-white text-white z-20 ring-1 ring-teal-300'
                                : 'bg-teal-800/80 border-teal-400 text-teal-50 hover:border-white z-15'
                            }`}
                            title={`Geser kanan/kiri atau tarik tepi untuk atur Musik Adegan #${slot.scene.order}: ${slot.scene.bgMusicTitle} (Vol ${scVolPct}%)`}
                          >
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setSelectedSceneId(slot.scene.id);
                                setAudioPanelTab('music');
                                dragStateRef.current = {
                                  kind: 'a2-left',
                                  sceneId: slot.scene.id,
                                  origStart: scStart,
                                  origDur: scDur,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40 rounded-l-md"
                            />
                            <span className="truncate pointer-events-none">
                              #{slot.scene.order} {slot.scene.bgMusicTitle || 'Musik'} · {scVolPct}%
                            </span>
                            <span className="font-mono text-[9px] opacity-85 shrink-0 ml-1 tabular-nums pointer-events-none">
                              {scDur.toFixed(1)}d
                            </span>
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setSelectedSceneId(slot.scene.id);
                                setAudioPanelTab('music');
                                dragStateRef.current = {
                                  kind: 'a2-right',
                                  sceneId: slot.scene.id,
                                  origStart: scStart,
                                  origDur: scDur,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40 rounded-r-md"
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                }

                // T1: Subtitle Teks (dapat digeser & di-trim per kotak cue)
                if (track.id === 't1' || track.type === 'subtitles') {
                  return (
                    <div
                      key={track.id}
                      className="h-14 border-b border-[#161824] relative flex items-center"
                    >
                      {activeCuesSource.map((cue) => {
                        const cueDur = Math.max(0.25, (cue.endTime || 0) - (cue.startTime || 0));
                        const leftPct = ((cue.startTime || 0) / totalDuration) * 100;
                        const widthPct = (cueDur / totalDuration) * 100;
                        return (
                          <div
                            key={cue.id}
                            style={{
                              left: `${leftPct}%`,
                              width: `${Math.max(widthPct, minCuePct)}%`,
                            }}
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              dragStateRef.current = {
                                kind: 't1-move',
                                cueId: cue.id,
                                origStart: cue.startTime,
                                origEnd: cue.endTime,
                                startX: e.clientX,
                              };
                            }}
                            className="absolute h-10 rounded-md border bg-amber-950/60 border-amber-500/80 hover:border-amber-300 text-amber-100 text-[11px] font-semibold px-2.5 flex items-center justify-between select-none shadow-sm cursor-grab active:cursor-grabbing z-10"
                            title={`Geser atau tarik tepi kotak subtitle: "${cue.text}"`}
                          >
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                dragStateRef.current = {
                                  kind: 't1-left',
                                  cueId: cue.id,
                                  origStart: cue.startTime,
                                  origEnd: cue.endTime,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-amber-300/60 rounded-l-md"
                            />
                            <span className="truncate pointer-events-none">{cue.text}</span>
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                dragStateRef.current = {
                                  kind: 't1-right',
                                  cueId: cue.id,
                                  origStart: cue.startTime,
                                  origEnd: cue.endTime,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-amber-300/60 rounded-r-md"
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                }

                // A3: Efek Suara & Audio Tambahan Fleksibel (geser bebas di manapun & tarik tepi durasi)
                if (track.id === 'a3' || track.type === 'sfx') {
                  return (
                    <div
                      key={track.id}
                      className="h-14 border-b border-[#161824] relative flex items-center"
                    >
                      {activeA3Clips.length === 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAudioPanelTab('sfx');
                            a3UploadInputRef.current?.click();
                          }}
                          className="ml-2 px-2.5 py-1 rounded-md border border-dashed border-cyan-700/50 bg-cyan-950/20 hover:bg-cyan-950/40 text-cyan-300/80 hover:text-cyan-200 text-[10px] font-semibold"
                        >
                          + Klik untuk tambah efek suara / audio tambahan di Track A3
                        </button>
                      )}

                      {activeA3Clips.map((clip) => {
                        const cStart = Math.max(0, clip.startTime || 0);
                        const cDur = Math.max(0.2, clip.duration || 1);
                        const leftPct = (cStart / totalDuration) * 100;
                        const widthPct = (cDur / totalDuration) * 100;
                        const cVolPct = Math.round((clip.volume ?? 1.0) * 100);
                        const isSel = selectedA3Clip?.id === clip.id;

                        return (
                          <div
                            key={clip.id}
                            style={{
                              left: `${leftPct}%`,
                              width: `${Math.max(widthPct, minClipPct)}%`,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedA3ClipId(clip.id);
                              setAudioPanelTab('sfx');
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedA3ClipId(clip.id);
                              setAudioPanelTab('sfx');
                              dragStateRef.current = {
                                kind: 'a3-move',
                                clipId: clip.id,
                                origStart: cStart,
                                origDur: cDur,
                                startX: e.clientX,
                              };
                            }}
                            className={`absolute h-10 rounded-md border text-[11px] font-bold px-2.5 flex items-center justify-between truncate select-none cursor-grab active:cursor-grabbing shadow ${
                              isSel
                                ? 'bg-cyan-600/90 border-white text-white z-20 ring-1 ring-cyan-300'
                                : 'bg-cyan-800/80 border-cyan-400 text-cyan-50 hover:border-white z-10'
                            }`}
                            title={`Geser kanan/kiri atau tarik tepi untuk atur "${clip.title}" (${cStart.toFixed(1)}d, Vol ${cVolPct}%)`}
                          >
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setSelectedA3ClipId(clip.id);
                                setAudioPanelTab('sfx');
                                dragStateRef.current = {
                                  kind: 'a3-left',
                                  clipId: clip.id,
                                  origStart: cStart,
                                  origDur: cDur,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40 rounded-l-md"
                            />
                            <span className="truncate pointer-events-none">
                              {clip.title} · {cVolPct}%
                            </span>
                            <span className="font-mono text-[9px] opacity-85 shrink-0 ml-1 tabular-nums pointer-events-none">
                              {cDur.toFixed(1)}d
                            </span>
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setSelectedA3ClipId(clip.id);
                                setAudioPanelTab('sfx');
                                dragStateRef.current = {
                                  kind: 'a3-right',
                                  clipId: clip.id,
                                  origStart: cStart,
                                  origDur: cDur,
                                  startX: e.clientX,
                                };
                              }}
                              className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40 rounded-r-md"
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                }

                // Track fallback
                return null;
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Popup Upload Gambar Thumbnail Manual (Opsional) */}
      {thumbnailModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setThumbnailModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#0e1019] border border-[#282e46] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#1d2235] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ImagePlus className="w-4 h-4 text-purple-400" />
                <h2 className="text-sm font-bold text-white">Gambar Thumbnail Video (Opsional)</h2>
              </div>
              <button
                type="button"
                onClick={() => setThumbnailModalOpen(false)}
                className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-zinc-400 leading-relaxed">
                Unggah gambar thumbnail manual (PNG, JPG, atau WEBP). Fitur ini bersifat <b className="text-zinc-200">opsional</b> — Anda boleh mengunggahnya atau membiarkannya kosong sesuai kebutuhan.
              </p>

              {thumbnailUrl && project.thumbnail ? (
                <div className="rounded-xl bg-[#080910] border border-[#22283e] p-3 space-y-3">
                  <div className="aspect-video w-full rounded-lg overflow-hidden bg-black border border-zinc-800 flex items-center justify-center">
                    <img
                      src={thumbnailUrl}
                      alt="Preview Thumbnail"
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-white truncate">
                      {project.thumbnail.filename || 'thumbnail.png'}
                    </span>
                    {project.thumbnail.width && project.thumbnail.height && (
                      <span className="font-mono text-zinc-400 shrink-0">
                        {project.thumbnail.width}×{project.thumbnail.height}px
                      </span>
                    )}
                  </div>

                  <div className="pt-2 border-t border-[#1b2033] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(project.thumbnail.includeAsIntro)}
                          onChange={(e) =>
                            onUpdateProject({
                              ...project,
                              thumbnail: {
                                ...project.thumbnail!,
                                includeAsIntro: e.target.checked,
                                introDuration: project.thumbnail?.introDuration ?? 0.5,
                              },
                            })
                          }
                          className="accent-purple-500"
                        />
                        <span>Jadikan Sampul Pembuka di Awal Video MP4</span>
                      </label>
                      {project.thumbnail.includeAsIntro && (
                        <select
                          value={project.thumbnail.introDuration ?? 0.5}
                          onChange={(e) =>
                            onUpdateProject({
                              ...project,
                              thumbnail: {
                                ...project.thumbnail!,
                                introDuration: parseFloat(e.target.value),
                              },
                            })
                          }
                          className="px-2 py-1 rounded bg-[#141726] border border-[#2b324e] text-[11px] font-mono text-purple-300"
                        >
                          {[0.3, 0.5, 1.0, 1.5, 2.0].map((d) => (
                            <option key={d} value={d}>
                              {d.toFixed(1)}d
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => thumbnailInputRef.current?.click()}
                  className="w-full py-10 rounded-xl border-2 border-dashed border-[#2b314d] hover:border-purple-500/70 bg-[#0b0d15] hover:bg-[#121526] flex flex-col items-center justify-center gap-2 text-zinc-400 hover:text-white transition-colors"
                >
                  <Upload className="w-7 h-7 text-purple-400" />
                  <span className="font-bold text-zinc-200">Klik untuk Unggah Gambar Thumbnail</span>
                  <span className="text-[11px] text-zinc-500">PNG / JPG / WEBP (Opsional)</span>
                </button>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => thumbnailInputRef.current?.click()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{thumbnailUrl ? 'Ganti Gambar' : 'Unggah Gambar'}</span>
                  </button>
                  {thumbnailUrl && (
                    <>
                      <button
                        type="button"
                        onClick={handleDownloadThumbnail}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#161928] hover:bg-[#22273f] text-zinc-200 border border-[#2b314d] font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Unduh</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRemoveThumbnail}
                        className="flex items-center gap-1 px-3 py-2 rounded-xl bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-800/40 font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus</span>
                      </button>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setThumbnailModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-bold"
                >
                  Selesai
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Popup Pengaturan & Mesin Subtitle Otomatis AI */}
      <AutoSubtitleModal
        isOpen={subtitleModalOpen}
        initialTab={subtitleModalTab}
        autoStartSignal={autoStartSignal}
        preselectedSceneIds={subtitlePreselectedSceneIds}
        sceneSelectSignal={subtitleSceneSelectSignal}
        project={project}
        slots={slots}
        totalDuration={totalDuration}
        sceneImages={sceneImagesRef.current}
        sceneAudioUrls={sceneAudioUrlsRef.current}
        onUpdateProject={onUpdateProject}
        onQuickRender={onQuickRender}
        onSeekTimeline={(sec) => {
          currentTimeRef.current = sec;
          setCurrentTime(sec);
        }}
        onClose={() => setSubtitleModalOpen(false)}
      />
    </div>
  );
};
