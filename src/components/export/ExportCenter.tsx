import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Asset, Project, Scene, Resolution, FPS, MotionType, TransitionType } from '../../types';
import {
  Download,
  Film,
  Sparkles,
  CheckCircle2,
  Terminal,
  Play,
  Pause,
  RotateCcw,
  Clock,
  Volume2,
  Wand2,
  Eye,
  Image as ImageIcon,
  Layers,
  XCircle,
  ArrowLeft,
  Upload,
  Trash2,
  ImagePlus
} from 'lucide-react';
import { videoRenderEngine, RenderProgress } from '../../services/videoRenderEngine';
import { SyncEngine } from '../../services/syncEngine';
import { storage } from '../../services/storage';
import { resolveAssetPlayableUrl, readBlobAsDataUrl } from '../../services/folderImporter';
import { drawStyledSubtitle } from '../../services/subtitleRenderer';

interface ExportCenterProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  onBackToEdit?: () => void;
}

interface PreviewSlot {
  scene: Scene;
  index: number;
  start: number;
  end: number;
  dur: number;
  transDur: number;
  overlap: number;
}

export const ExportCenter: React.FC<ExportCenterProps> = ({
  project,
  onUpdateProject,
  onBackToEdit,
}) => {
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const [selectedSceneIndex, setSelectedSceneIndex] = useState(0);
  const [mediaTick, setMediaTick] = useState(0);
  const [mediaCounts, setMediaCounts] = useState({ imagesReady: 0, audioReady: 0, hasGlobalAudio: false, hasBgm: false });
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const thumbnailInputRef = useRef<HTMLInputElement>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const animFrameRef = useRef<number | null>(null);
  const previewStartRef = useRef<number>(0);
  const playheadStartRef = useRef<number>(0);
  const sceneImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const sceneAudioUrlsRef = useRef<Map<string, string>>(new Map());
  const sceneBgmUrlsRef = useRef<Map<string, string>>(new Map());
  const globalNarrUrlRef = useRef<string | null>(null);
  const globalBgmUrlRef = useRef<string | null>(null);
  const a3UrlsRef = useRef<Map<string, string>>(new Map());
  const objectUrlCacheRef = useRef<Map<string, string>>(new Map());
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const globalNarrAudioRef = useRef<HTMLAudioElement | null>(null);
  const globalBgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const sceneBgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const a3AudioPoolRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const activeAudioSceneIdRef = useRef<string | null>(null);
  const activeSceneBgmIdRef = useRef<string | null>(null);

  const [renderProgress, setRenderProgress] = useState<RenderProgress>({
    status: 'idle',
    currentFrame: 0,
    totalFrames: 0,
    percentage: 0,
    fps: 30,
    elapsedSeconds: 0,
    estimatedRemainingSeconds: 0,
    currentSceneIndex: 0,
    logMessages: [
      `[${new Date().toLocaleTimeString()}] Mesin Render Video FAH siap menggabungkan Gambar Flow + Audio WAV AI Studio + Subtitle.`,
    ],
  });

  const exportSettings = project.exportSettings;
  const scenes = useMemo(
    () => [...project.scenes].sort((a, b) => a.order - b.order),
    [project.scenes]
  );

  // Bangun slot timeline konsisten dengan VideoRenderEngine & SyncEngine
  const { slots, totalDuration } = useMemo(() => {
    let cursor = 0;
    const built: PreviewSlot[] = scenes.map((sc, idx) => {
      const dur = Math.max(1.0, sc.syncMetadata?.imageDisplayDuration || sc.targetDuration || 6);
      const transDur = Math.min(dur * 0.4, sc.transitionDuration || 0.6);
      const overlap = idx < scenes.length - 1 && sc.transition === 'crossfade' ? transDur : 0;
      const start =
        typeof sc.syncMetadata?.customStartTime === 'number'
          ? Math.max(0, sc.syncMetadata.customStartTime)
          : cursor;
      const end = start + dur;
      const slot: PreviewSlot = {
        scene: sc,
        index: idx,
        start,
        end,
        dur,
        transDur,
        overlap,
      };
      cursor = Math.max(0, end - overlap);
      return slot;
    });
    const maxSlotEnd = built.reduce((m, s) => Math.max(m, s.end), 0);
    const maxAudioEnd = built.reduce((m, s) => {
      const aStart =
        typeof s.scene.syncMetadata?.customAudioStart === 'number'
          ? Math.max(0, s.scene.syncMetadata.customAudioStart)
          : s.start + (s.scene.syncMetadata?.introDelay ?? 0.2);
      const aDur = s.scene.actualAudioDuration || 0;
      return Math.max(m, aDur > 0 ? aStart + aDur : 0);
    }, 0);
    const maxBgmEnd = built.reduce((m, s) => {
      if (!s.scene.bgMusicAssetId) return m;
      const bStart = typeof s.scene.bgMusicStartTime === 'number' ? Math.max(0, s.scene.bgMusicStartTime) : s.start;
      const bDur = typeof s.scene.bgMusicDuration === 'number' ? Math.max(0.5, s.scene.bgMusicDuration) : s.dur;
      return Math.max(m, bStart + bDur);
    }, 0);
    const a3ClipsForDur = project.timeline?.tracks?.find((t) => t.id === 'a3' || t.type === 'sfx')?.clips || [];
    const maxA3End = a3ClipsForDur.reduce(
      (m, c) => Math.max(m, Math.max(0, c.startTime || 0) + Math.max(0.2, c.duration || 0)),
      0
    );
    const globalNarrEnd =
      project.globalNarration?.assetId && project.globalNarration?.duration && !project.globalNarration?.loop
        ? Math.max(0, project.globalNarration.startTime ?? 0) + project.globalNarration.duration
        : 0;
    const introCoverBonus =
      project.thumbnail?.assetId && project.thumbnail?.includeAsIntro
        ? Math.max(0.2, Math.min(3.0, project.thumbnail.introDuration ?? 0.5))
        : 0;
    return {
      slots: built,
      totalDuration: Math.max(maxSlotEnd, maxAudioEnd, maxBgmEnd, maxA3End, globalNarrEnd, 3) + introCoverBonus,
    };
  }, [scenes, project.timeline, project.globalNarration, project.thumbnail]);

  const previewDimensions = useMemo(() => {
    if (project.aspectRatio === '9:16') return { width: 360, height: 640 };
    if (project.aspectRatio === '1:1') return { width: 480, height: 480 };
    return { width: 640, height: 360 };
  }, [project.aspectRatio]);

  const currentTimeRef = useRef<number>(previewTime);
  const lastUiUpdateRef = useRef<number>(0);

  // Signature untuk memicu muat ulang gambar & audio asli ketika aset adegan berubah
  const a3ClipsSig = (project.timeline?.tracks?.find((t) => t.id === 'a3' || t.type === 'sfx')?.clips || [])
    .map((c) => `${c.id}:${c.assetId || ''}`)
    .join(',');

  const mediaSignature = useMemo(
    () =>
      [
        project.bgMusic?.assetId || '',
        project.globalNarration?.assetId || '',
        project.thumbnail?.assetId || '',
        a3ClipsSig,
        ...scenes.map(
          (s) =>
            `${s.id}:${s.imageAssetId || ''}:${s.audioAssetId || ''}:${s.bgMusicAssetId || ''}:${s.imageStatus}:${s.audioStatus}`
        ),
      ].join('|'),
    [scenes, project.bgMusic?.assetId, project.globalNarration?.assetId, project.thumbnail?.assetId, a3ClipsSig]
  );

  // Muat gambar Google Flow & seluruh audio asli (utuh & per adegan) dari IndexedDB
  useEffect(() => {
    let cancelled = false;
    const loadAssets = async () => {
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

      const imgPromises: Promise<void>[] = [];
      let audioReadyCount = 0;

      for (const sc of scenes) {
        const imgAsset = findAsset(sc, 'image');
        const imgUrl = resolveAssetPlayableUrl(imgAsset, nextCache);
        if (imgUrl) {
          imgPromises.push(
            new Promise<void>((resolve) => {
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => {
                if (!cancelled && img.naturalWidth > 0) {
                  nextImages.set(sc.id, img);
                }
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
          audioReadyCount++;
        }

        if (sc.bgMusicAssetId && assetById.has(sc.bgMusicAssetId)) {
          const scBgmAsset = assetById.get(sc.bgMusicAssetId) || null;
          const scBgmUrl = resolveAssetPlayableUrl(scBgmAsset, nextCache);
          if (scBgmUrl) nextSceneBgmUrls.set(sc.id, scBgmUrl);
        }
      }

      const globalNarrAsset = project.globalNarration?.assetId
        ? assetById.get(project.globalNarration.assetId) || null
        : null;
      const globalNarrUrl = resolveAssetPlayableUrl(globalNarrAsset, nextCache);

      const globalBgmAsset = project.bgMusic?.assetId
        ? assetById.get(project.bgMusic.assetId) || null
        : allAssets.find((a) => a.type === 'music' && !a.sceneId) || null;
      const globalBgmUrl = resolveAssetPlayableUrl(globalBgmAsset, nextCache);

      const nextA3Urls = new Map<string, string>();
      const a3TrackLoad = project.timeline?.tracks?.find((t) => t.id === 'a3' || t.type === 'sfx');
      for (const clip of a3TrackLoad?.clips || []) {
        if (clip.assetId && assetById.has(clip.assetId)) {
          const a3Url = resolveAssetPlayableUrl(assetById.get(clip.assetId) || null, nextCache);
          if (a3Url) nextA3Urls.set(clip.assetId, a3Url);
        }
      }

      const thumbAsset = project.thumbnail?.assetId ? assetById.get(project.thumbnail.assetId) || null : null;
      const nextThumbUrl = resolveAssetPlayableUrl(thumbAsset, nextCache);

      await Promise.all(imgPromises);
      if (cancelled) {
        nextCache.forEach((u) => {
          if (u.startsWith('blob:')) URL.revokeObjectURL(u);
        });
        return;
      }

      const prevCache = objectUrlCacheRef.current;
      prevCache.forEach((u) => {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      });

      objectUrlCacheRef.current = nextCache;
      sceneImagesRef.current = nextImages;
      sceneAudioUrlsRef.current = nextAudioUrls;
      sceneBgmUrlsRef.current = nextSceneBgmUrls;
      globalNarrUrlRef.current = globalNarrUrl;
      globalBgmUrlRef.current = globalBgmUrl;
      a3UrlsRef.current = nextA3Urls;
      setThumbnailUrl(nextThumbUrl || null);
      setMediaCounts({
        imagesReady: nextImages.size,
        audioReady: audioReadyCount,
        hasGlobalAudio: Boolean(globalNarrUrl),
        hasBgm: Boolean(globalBgmUrl) || nextSceneBgmUrls.size > 0 || nextA3Urls.size > 0,
      });
      setMediaTick((v) => v + 1);
    };

    loadAssets().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [project.id, mediaSignature, scenes]);

  // Bersihkan seluruh URL objek & pemutar audio saat komponen keluar
  useEffect(() => {
    return () => {
      [previewAudioRef.current, globalNarrAudioRef.current, globalBgmAudioRef.current, sceneBgmAudioRef.current].forEach((el) => {
        if (el) {
          el.pause();
          el.src = '';
        }
      });
      a3AudioPoolRef.current.forEach((el) => {
        el.pause();
        el.src = '';
      });
      a3AudioPoolRef.current.clear();
      objectUrlCacheRef.current.forEach((u) => {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      });
      objectUrlCacheRef.current.clear();
    };
  }, []);

  const drawSceneFrame = (
    ctx: CanvasRenderingContext2D,
    slot: PreviewSlot,
    width: number,
    height: number,
    progress: number,
    alpha: number = 1,
    offsetX: number = 0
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

    if (sc.motion === 'ken-burns-in') {
      scale = 1.02 + smoothP * 0.1;
    } else if (sc.motion === 'ken-burns-out') {
      scale = 1.12 - smoothP * 0.1;
    } else if (sc.motion === 'pan-left') {
      scale = 1.1;
      dx = (0.5 - smoothP) * (width * 0.045);
    } else if (sc.motion === 'pan-right') {
      scale = 1.1;
      dx = (smoothP - 0.5) * (width * 0.045);
    }

    ctx.beginPath();
    ctx.rect(offsetX, 0, width, height);
    ctx.clip();

    ctx.translate(width / 2 + dx + offsetX, height / 2);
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
      ctx.strokeRect(20, 20, width - 40, height - 40);

      ctx.fillStyle = '#c084fc';
      ctx.font = 'bold 12px "JetBrains Mono", monospace';
      ctx.fillText(`ADEGAN 0${sc.order} // MENUNGGU GAMBAR FLOW`, 34, 48);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 17px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(sc.title, 34, 76);
    }

    ctx.restore();
  };

  // Sinkronisasi pemutaran seluruh audio (utuh + per adegan + musik latar) dengan playhead pratinjau
  const syncPreviewAudioAtTime = (time: number, playing: boolean) => {
    if (!previewAudioRef.current) previewAudioRef.current = new Audio();
    if (!globalNarrAudioRef.current) globalNarrAudioRef.current = new Audio();
    if (!globalBgmAudioRef.current) globalBgmAudioRef.current = new Audio();
    if (!sceneBgmAudioRef.current) sceneBgmAudioRef.current = new Audio();

    const audioEl = previewAudioRef.current;
    const gNarrEl = globalNarrAudioRef.current;
    const gBgmEl = globalBgmAudioRef.current;
    const scBgmEl = sceneBgmAudioRef.current;

    const a1Track = project.timeline?.tracks?.find((t) => t.id === 'a1' || t.type === 'narration');
    const a2Track = project.timeline?.tracks?.find((t) => t.id === 'a2' || t.type === 'music');
    const a3Track = project.timeline?.tracks?.find((t) => t.id === 'a3' || t.type === 'sfx');

    if (!playing || slots.length === 0 || time >= totalDuration) {
      if (!audioEl.paused) audioEl.pause();
      if (!gNarrEl.paused) gNarrEl.pause();
      if (!gBgmEl.paused) gBgmEl.pause();
      if (!scBgmEl.paused) scBgmEl.pause();
      a3AudioPoolRef.current.forEach((el) => {
        if (!el.paused) el.pause();
      });
      return;
    }

    const a1Master = a1Track?.muted ? 0 : Math.max(0, Math.min(1, a1Track?.volume ?? 1.0));
    let isNarrationSpeaking = false;

    // 1. Audio Suara 1 Video Utuh
    const gNarrUrl = globalNarrUrlRef.current;
    const gNarrVol = a1Master * Math.max(0, Math.min(1, project.globalNarration?.volume ?? 1.0));
    const gNarrStart = Math.max(0, project.globalNarration?.startTime ?? 0);
    if (!gNarrUrl || gNarrVol <= 0 || time < gNarrStart) {
      if (!gNarrEl.paused) gNarrEl.pause();
    } else {
      isNarrationSpeaking = true;
      gNarrEl.volume = gNarrVol;
      gNarrEl.loop = Boolean(project.globalNarration?.loop);
      const offset = time - gNarrStart;
      if (gNarrEl.src !== gNarrUrl) {
        gNarrEl.src = gNarrUrl;
        gNarrEl.onloadedmetadata = () => {
          if (isFinite(gNarrEl.duration) && gNarrEl.duration > 0.1) {
            if (gNarrEl.loop) gNarrEl.currentTime = offset % gNarrEl.duration;
            else if (offset < gNarrEl.duration) gNarrEl.currentTime = offset;
          }
        };
        gNarrEl.play().catch(() => {});
      } else if (isFinite(gNarrEl.duration) && gNarrEl.duration > 0.1) {
        if (!gNarrEl.loop && offset >= gNarrEl.duration) {
          if (!gNarrEl.paused) gNarrEl.pause();
        } else {
          const targetT = gNarrEl.loop ? offset % gNarrEl.duration : offset;
          if (Math.abs((gNarrEl.currentTime || 0) - targetT) > 0.45) gNarrEl.currentTime = targetT;
          if (gNarrEl.paused) gNarrEl.play().catch(() => {});
        }
      }
    }

    // 2. Audio Suara Per Adegan (berdasar customAudioStart bila digeser)
    let activeAudioSlot: PreviewSlot | null = null;
    for (let i = slots.length - 1; i >= 0; i--) {
      const s = slots[i];
      const scUrl = sceneAudioUrlsRef.current.get(s.scene.id);
      if (!scUrl) continue;
      const aStart =
        typeof s.scene.syncMetadata?.customAudioStart === 'number'
          ? Math.max(0, s.scene.syncMetadata.customAudioStart)
          : s.start + (s.scene.syncMetadata?.introDelay ?? 0.2);
      const aDur = s.scene.actualAudioDuration || s.dur;
      if (time >= aStart && time < aStart + aDur) {
        activeAudioSlot = s;
        break;
      }
    }

    if (!activeAudioSlot || a1Master <= 0) {
      if (!audioEl.paused) audioEl.pause();
    } else {
      const scVol = a1Master * Math.max(0, Math.min(1, activeAudioSlot.scene.audioVolume ?? 1.0));
      const aStart =
        typeof activeAudioSlot.scene.syncMetadata?.customAudioStart === 'number'
          ? Math.max(0, activeAudioSlot.scene.syncMetadata.customAudioStart)
          : activeAudioSlot.start + (activeAudioSlot.scene.syncMetadata?.introDelay ?? 0.2);
      const offset = time - aStart;
      const sceneAudioUrl = sceneAudioUrlsRef.current.get(activeAudioSlot.scene.id);
      if (!sceneAudioUrl || scVol <= 0 || offset < 0) {
        if (!audioEl.paused) audioEl.pause();
      } else {
        isNarrationSpeaking = true;
        audioEl.volume = scVol;
        if (activeAudioSceneIdRef.current !== activeAudioSlot.scene.id || audioEl.src !== sceneAudioUrl) {
          activeAudioSceneIdRef.current = activeAudioSlot.scene.id;
          audioEl.src = sceneAudioUrl;
          audioEl.currentTime = Math.max(0, offset);
          audioEl.play().catch(() => {});
        } else {
          if (Math.abs((audioEl.currentTime || 0) - offset) > 0.4) {
            audioEl.currentTime = Math.max(0, offset);
          }
          if (audioEl.paused && !audioEl.ended) {
            audioEl.play().catch(() => {});
          }
        }
      }
    }

    // 3. Musik Per Adegan & Musik 1 Video Utuh (bisa digabung)
    const bgmDisabled = Boolean(a2Track?.muted) || project.exportSettings?.includeMusic === false;
    const ducking = Math.max(0, Math.min(0.85, project.bgMusic?.ducking ?? 0.35));
    const duckFactor = isNarrationSpeaking ? Math.max(0.15, 1 - ducking) : 1;
    const mixWithScene = project.bgMusic?.mixWithSceneMusic !== false;

    let activeScBgmSlot: PreviewSlot | null = null;
    for (let i = slots.length - 1; i >= 0; i--) {
      const s = slots[i];
      if (!sceneBgmUrlsRef.current.has(s.scene.id)) continue;
      const bStart = typeof s.scene.bgMusicStartTime === 'number' ? Math.max(0, s.scene.bgMusicStartTime) : s.start;
      const bDur = typeof s.scene.bgMusicDuration === 'number' ? Math.max(0.3, s.scene.bgMusicDuration) : s.dur;
      if (time >= bStart && time < bStart + bDur) {
        activeScBgmSlot = s;
        break;
      }
    }

    if (bgmDisabled || !activeScBgmSlot) {
      if (!scBgmEl.paused) scBgmEl.pause();
    } else {
      const scBgmUrl = sceneBgmUrlsRef.current.get(activeScBgmSlot.scene.id)!;
      const scBgmVol = Math.max(0, Math.min(1, activeScBgmSlot.scene.bgMusicVolume ?? 0.35)) * duckFactor;
      const bStart =
        typeof activeScBgmSlot.scene.bgMusicStartTime === 'number'
          ? Math.max(0, activeScBgmSlot.scene.bgMusicStartTime)
          : activeScBgmSlot.start;
      const rel = Math.max(0, time - bStart);
      if (scBgmVol <= 0) {
        if (!scBgmEl.paused) scBgmEl.pause();
      } else {
        scBgmEl.volume = scBgmVol;
        scBgmEl.loop = true;
        if (activeSceneBgmIdRef.current !== activeScBgmSlot.scene.id || scBgmEl.src !== scBgmUrl) {
          activeSceneBgmIdRef.current = activeScBgmSlot.scene.id;
          scBgmEl.src = scBgmUrl;
          scBgmEl.onloadedmetadata = () => {
            if (isFinite(scBgmEl.duration) && scBgmEl.duration > 0.2) scBgmEl.currentTime = rel % scBgmEl.duration;
          };
          scBgmEl.play().catch(() => {});
        } else {
          if (isFinite(scBgmEl.duration) && scBgmEl.duration > 0.2) {
            const exp = rel % scBgmEl.duration;
            if (Math.abs((scBgmEl.currentTime || 0) - exp) > 0.5) scBgmEl.currentTime = exp;
          }
          if (scBgmEl.paused) scBgmEl.play().catch(() => {});
        }
      }
    }

    const gBgmUrl = globalBgmUrlRef.current;
    const gBgmVol = Math.max(0, Math.min(1, project.bgMusic?.volume ?? 0.25)) * duckFactor;
    const suppressGlobal = !mixWithScene && Boolean(activeScBgmSlot);
    if (bgmDisabled || !gBgmUrl || gBgmVol <= 0 || suppressGlobal) {
      if (!gBgmEl.paused) gBgmEl.pause();
    } else {
      gBgmEl.volume = gBgmVol;
      gBgmEl.loop = true;
      if (gBgmEl.src !== gBgmUrl) {
        gBgmEl.src = gBgmUrl;
        gBgmEl.onloadedmetadata = () => {
          if (isFinite(gBgmEl.duration) && gBgmEl.duration > 0.2) gBgmEl.currentTime = time % gBgmEl.duration;
        };
        gBgmEl.play().catch(() => {});
      } else {
        if (isFinite(gBgmEl.duration) && gBgmEl.duration > 0.2) {
          const exp = time % gBgmEl.duration;
          if (Math.abs((gBgmEl.currentTime || 0) - exp) > 0.5) gBgmEl.currentTime = exp;
        }
        if (gBgmEl.paused) gBgmEl.play().catch(() => {});
      }
    }

    // 4. Track A3: Efek Suara & Audio Tambahan Fleksibel (SFX / A3)
    const a3Master = a3Track?.muted ? 0 : Math.max(0, Math.min(1, a3Track?.volume ?? 0.85));
    for (const clip of a3Track?.clips || []) {
      const a3Url = clip.assetId ? a3UrlsRef.current.get(clip.assetId) : undefined;
      let el = a3AudioPoolRef.current.get(clip.id);
      const cStart = Math.max(0, clip.startTime || 0);
      const cDur = Math.max(0.2, clip.duration || 1);
      const offset = time - cStart;
      const cVol = Math.max(0, Math.min(1, a3Master * (clip.volume ?? 1.0)));

      if (!a3Url || cVol <= 0 || offset < 0 || offset >= cDur) {
        if (el && !el.paused) el.pause();
        continue;
      }

      if (!el) {
        el = new Audio();
        a3AudioPoolRef.current.set(clip.id, el);
      }
      el.volume = cVol;
      el.loop = Boolean(clip.loop);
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

  // Render Kanvas Video Pratinjau — Menampilkan Gambar Flow Asli + Ken Burns + Transisi + Subtitle Multi-Baris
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

    const overlapping: PreviewSlot[] = [];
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

      drawSceneFrame(ctx, prevSlot, width, height, prevP, 1);
      drawSceneFrame(ctx, currSlot, width, height, currP, alpha);
    } else {
      const slot = overlapping[0];
      const sceneTime = Math.max(0, time - slot.start);
      const sceneProgress = Math.max(0, Math.min(1, sceneTime / slot.dur));
      const transDur = slot.transDur || 0.6;

      if (slot.index > 0 && sceneTime < transDur && slot.scene.transition === 'slide-left') {
        const prev = slots[slot.index - 1];
        const prevP = Math.max(0, Math.min(1, (time - prev.start) / prev.dur));
        const p = sceneTime / transDur;
        drawSceneFrame(ctx, prev, width, height, prevP, 1, -p * width);
        drawSceneFrame(ctx, slot, width, height, sceneProgress, 1, (1 - p) * width);
      } else if (slot.index > 0 && sceneTime < transDur && slot.scene.transition === 'slide-right') {
        const prev = slots[slot.index - 1];
        const prevP = Math.max(0, Math.min(1, (time - prev.start) / prev.dur));
        const p = sceneTime / transDur;
        drawSceneFrame(ctx, prev, width, height, prevP, 1, p * width);
        drawSceneFrame(ctx, slot, width, height, sceneProgress, 1, -(1 - p) * width);
      } else {
        drawSceneFrame(ctx, slot, width, height, sceneProgress, 1);
      }

      if (sceneTime < transDur && slot.scene.transition === 'fade') {
        const fadeProgress = 1 - sceneTime / transDur;
        ctx.fillStyle = `rgba(0,0,0,${fadeProgress})`;
        ctx.fillRect(0, 0, width, height);
      }
    }

    // Subtitle aktif dengan renderer gaya studio bersama
    const subTrack = project.timeline?.tracks?.find((t) => t.id === 't1' || t.type === 'subtitles');
    drawStyledSubtitle(
      ctx,
      project.subtitles,
      width,
      height,
      time,
      Boolean(subTrack?.muted)
    );
  };

  // Loop playback terisolasi (Kanvas 60 FPS halus + Audio WAV sinkron)
  useEffect(() => {
    if (isPlayingPreview) {
      previewStartRef.current = performance.now();
      playheadStartRef.current = currentTimeRef.current;
      lastUiUpdateRef.current = performance.now();
      syncPreviewAudioAtTime(currentTimeRef.current, true);

      const loop = (timestamp: number) => {
        const elapsed = (timestamp - previewStartRef.current) / 1000;
        const newTime = playheadStartRef.current + elapsed;
        currentTimeRef.current = newTime;

        if (newTime >= totalDuration) {
          currentTimeRef.current = 0;
          setPreviewTime(0);
          renderCanvasAtTime(0);
          syncPreviewAudioAtTime(0, false);
          setIsPlayingPreview(false);
        } else {
          renderCanvasAtTime(newTime);
          syncPreviewAudioAtTime(newTime, true);

          if (timestamp - lastUiUpdateRef.current > 100) {
            setPreviewTime(newTime);
            lastUiUpdateRef.current = timestamp;
          }

          animFrameRef.current = requestAnimationFrame(loop);
        }
      };

      animFrameRef.current = requestAnimationFrame(loop);
    } else {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
      syncPreviewAudioAtTime(currentTimeRef.current, false);
      renderCanvasAtTime(currentTimeRef.current);
    }

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isPlayingPreview, totalDuration, slots, project.subtitles, project.timeline, mediaTick]);

  // Gambar ulang kanvas saat idle atau ketika gambar baru selesai dimuat
  useEffect(() => {
    if (!isPlayingPreview) {
      currentTimeRef.current = previewTime;
      renderCanvasAtTime(previewTime);
    }
  }, [previewTime, slots, mediaTick, previewDimensions]);

  const handleUpdateScene = (id: string, updates: Partial<Scene>) => {
    const updatedScenes = project.scenes.map((s) => {
      if (s.id === id) {
        const dur = updates.targetDuration !== undefined ? updates.targetDuration : s.targetDuration;
        const imageDur =
          updates.syncMetadata?.imageDisplayDuration !== undefined
            ? updates.syncMetadata.imageDisplayDuration
            : dur + 0.5;

        return {
          ...s,
          ...updates,
          targetDuration: dur,
          syncMetadata: {
            ...s.syncMetadata,
            ...(updates.syncMetadata || {}),
            imageDisplayDuration: imageDur,
          },
        };
      }
      return s;
    });

    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: updatedScenes,
    });
    onUpdateProject(updatedProject);
  };

  const handleAdjustDuration = (scene: Scene, delta: number) => {
    const currentDur = scene.syncMetadata?.imageDisplayDuration || scene.targetDuration || 6;
    const newDur = Math.max(2, Math.round((currentDur + delta) * 10) / 10);
    handleUpdateScene(scene.id, {
      targetDuration: newDur,
      syncMetadata: {
        ...scene.syncMetadata,
        audioStart: scene.syncMetadata?.audioStart || 0,
        audioEnd: scene.syncMetadata?.audioEnd || newDur,
        introDelay: scene.syncMetadata?.introDelay || 0.2,
        holdEnding: scene.syncMetadata?.holdEnding || 0.3,
        imageDisplayDuration: newDur,
      },
    });
  };

  const handleSyncToAudio = (scene: Scene) => {
    const audioDur = scene.actualAudioDuration || 6.0;
    const paddedDur = Math.round((audioDur + 0.8) * 10) / 10;
    handleUpdateScene(scene.id, {
      targetDuration: paddedDur,
      syncMetadata: {
        ...scene.syncMetadata,
        audioStart: 0,
        audioEnd: audioDur,
        introDelay: 0.2,
        holdEnding: 0.6,
        imageDisplayDuration: paddedDur,
      },
    });
  };

  const handleSyncAllToAudio = () => {
    const updatedScenes = project.scenes.map((s) => {
      const audioDur = s.actualAudioDuration || s.targetDuration || 6.0;
      const paddedDur = Math.round((audioDur + 0.8) * 10) / 10;
      return {
        ...s,
        targetDuration: paddedDur,
        syncMetadata: {
          ...s.syncMetadata,
          audioStart: 0,
          audioEnd: audioDur,
          introDelay: 0.2,
          holdEnding: 0.6,
          imageDisplayDuration: paddedDur,
        },
      };
    });

    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: updatedScenes,
    });
    onUpdateProject(updatedProject);
  };

  const handleUpdateExportSettings = (updates: Partial<typeof exportSettings>) => {
    onUpdateProject({
      ...project,
      exportSettings: {
        ...project.exportSettings,
        ...updates,
      },
      resolution: updates.resolution || project.resolution,
      fps: updates.fps || project.fps,
    });
  };

  const handleStartRender = async () => {
    try {
      setIsPlayingPreview(false);
      await videoRenderEngine.renderProject(project, (progress) => {
        setRenderProgress(progress);
      });
    } catch (err: any) {
      console.error('Render error:', err);
      setRenderProgress((prev) => ({
        ...prev,
        status: 'failed',
        error: err?.message || 'Proses render gagal.',
      }));
    }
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
    } catch (err) {
      console.error('Gagal mengunggah thumbnail:', err);
    }
  };

  const handleRemoveThumbnail = () => {
    onUpdateProject({
      ...project,
      thumbnail: undefined,
    });
  };

  const handleDownloadThumbnail = () => {
    if (!thumbnailUrl) return;
    const a = document.createElement('a');
    a.href = thumbnailUrl;
    a.download = project.thumbnail?.filename || `${project.title.replace(/[^\w\s-]/g, '').replace(/\s+/g, '_')}_thumbnail.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadRenderedFile = () => {
    if (!renderProgress.outputBlob) return;
    const ext =
      renderProgress.fileExtension ||
      (renderProgress.outputBlob.type.includes('mp4') ? 'mp4' : 'webm');
    const url = URL.createObjectURL(renderProgress.outputBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.title.replace(/[^\w\s-]/g, '').replace(/\s+/g, '_')}_${project.resolution}_${project.aspectRatio.replace(':', 'x')}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    const ms = Math.floor((secs % 1) * 10);
    return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}.${ms}`;
  };

  const activeEditScene = scenes[selectedSceneIndex] || scenes[0];
  const isRenderingNow =
    renderProgress.status === 'preparing' ||
    renderProgress.status === 'mixing_audio' ||
    renderProgress.status === 'rendering' ||
    renderProgress.status === 'encoding';
  const renderedExtLabel = (
    renderProgress.fileExtension ||
    (renderProgress.outputBlob?.type?.includes('mp4') ? 'mp4' : 'webm')
  ).toUpperCase();

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto space-y-5 sm:space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#1f2230]">
        <div>
          <div className="text-[10px] sm:text-[11px] font-bold text-emerald-400 tracking-wider uppercase flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5" />
            <span>Pusat Penggabungan & Master Render Video</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>Gabungkan & Ekspor Video Utuh</span>
            <span className="text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-700/40">
              Total Durasi: {totalDuration.toFixed(1)}s
            </span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Di sinilah seluruh gambar Google Flow, audio WAV Google AI Studio, gerakan Ken Burns, dan subtitle digabungkan menjadi 1 berkas video panjang.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 self-start sm:self-auto">
          {onBackToEdit && (
            <button
              type="button"
              onClick={() => {
                setIsPlayingPreview(false);
                if (isRenderingNow) videoRenderEngine.cancel();
                onBackToEdit();
              }}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#161928] hover:bg-[#222740] border border-purple-500/40 text-purple-200 hover:text-white text-xs sm:text-sm font-bold shadow-md transition-all"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Kembali ke Halaman Edit</span>
            </button>
          )}

          {renderProgress.outputBlob && (
            <button
              onClick={handleDownloadRenderedFile}
              className="flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs sm:text-sm font-bold shadow-xl shadow-emerald-950/50 ring-2 ring-emerald-500/40 transition-all"
            >
              <Download className="w-4 h-4" />
              <span>Unduh Video {renderedExtLabel} ({renderProgress.outputSizeMb} MB)</span>
            </button>
          )}
        </div>
      </div>

      {/* Ringkasan Kesiapan Aset & Alur Penggabungan */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl bg-[#0e111b] border border-[#22283d] flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-purple-950/70 border border-purple-700/40 flex items-center justify-center shrink-0">
            <ImageIcon className="w-4 h-4 text-purple-400" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] text-zinc-400">1. Gambar Asli Google Flow</div>
            <div className="text-sm font-bold text-white">
              {mediaCounts.imagesReady} / {scenes.length} Adegan Siap
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[#0e111b] border border-[#22283d] flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-950/70 border border-emerald-700/40 flex items-center justify-center shrink-0">
            <Volume2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] text-zinc-400">2. Audio Narasi & Musik Latar</div>
            <div className="text-sm font-bold text-white">
              {mediaCounts.audioReady} / {scenes.length} Adegan
              {mediaCounts.hasGlobalAudio ? ' + Utuh' : ''}
              {mediaCounts.hasBgm ? ' + Musik' : ''}
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[#0e111b] border border-[#22283d] flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-indigo-950/70 border border-indigo-700/40 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] text-zinc-400">3. Status Penggabungan Video</div>
            <div className="text-xs font-semibold text-indigo-200 truncate">
              {mediaCounts.imagesReady === scenes.length && mediaCounts.audioReady === scenes.length
                ? 'Semua Aset Lengkap — Siap Dirender'
                : 'Pratinjau & Render Otomatis Aktif'}
            </div>
          </div>
        </div>
      </div>

      {/* Bagian 1: Pratinjau Interaktif & Opsi Edit Manual Sederhana (Sebelum Render) */}
      <div className="rounded-2xl bg-[#0c0e17] border border-[#23283c] p-4 sm:p-5 shadow-2xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#1b1f2e]">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-purple-400" />
            <span className="text-xs sm:text-sm font-bold text-white uppercase tracking-wider">
              1. Pratinjau Gabungan Langsung (Gambar + Suara WAV + Subtitle)
            </span>
          </div>
          <button
            onClick={handleSyncAllToAudio}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181b2a] hover:bg-[#22263a] text-purple-300 text-xs font-semibold border border-purple-800/40 transition-colors self-start sm:self-auto"
            title="Sesuaikan durasi semua adegan agar pas dengan audio narasi masing-masing + padding"
          >
            <Wand2 className="w-3.5 h-3.5 text-purple-400" />
            <span>Pas-kan Semua Gambar ke Audio (+0.8s)</span>
          </button>
        </div>

        {/* Grid Monitor Pratinjau & Kontrol Tuning Cepat */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Kolom Kiri: Layar Pratinjau Video (7 Kolom) */}
          <div className="lg:col-span-7 space-y-3 min-w-0">
            <div className="w-full max-h-[420px] aspect-video rounded-xl overflow-hidden bg-black relative border border-zinc-800 shadow-2xl flex items-center justify-center">
              <canvas
                ref={previewCanvasRef}
                width={previewDimensions.width}
                height={previewDimensions.height}
                className="max-w-full max-h-full object-contain"
              />
            </div>

            {/* Kontrol Transport Pemutar & Scrub Bar */}
            <div className="p-3 rounded-xl bg-[#121422] border border-[#202538] space-y-2.5">
              <div className="flex items-center justify-between text-xs text-zinc-400 font-mono">
                <span className="flex items-center gap-1.5 text-white font-bold font-mono">
                  <Clock className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                  <span className="tabular-nums inline-block min-w-[54px]">{formatTime(previewTime)}</span>
                  <span className="text-zinc-600">/</span>
                  <span className="text-zinc-500 tabular-nums min-w-[54px]">{formatTime(totalDuration)}</span>
                </span>
                <span className="text-[11px] text-purple-300">
                  {isPlayingPreview ? 'Sedang Memutar Gambar & Suara WAV...' : 'Pratinjau Dijeda'}
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={totalDuration}
                step={0.1}
                value={previewTime}
                onChange={(e) => {
                  const nextT = parseFloat(e.target.value);
                  currentTimeRef.current = nextT;
                  setPreviewTime(nextT);
                  setIsPlayingPreview(false);
                }}
                className="w-full accent-purple-500 cursor-pointer h-1.5 bg-[#1f2436] rounded-lg"
              />

              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      currentTimeRef.current = 0;
                      setPreviewTime(0);
                      setIsPlayingPreview(false);
                    }}
                    className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
                    title="Ulangi Dari Awal"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={() => setIsPlayingPreview(!isPlayingPreview)}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-md shadow-purple-950/50 transition-all"
                  >
                    {isPlayingPreview ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Jeda</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                        <span>Putar Pratinjau + Suara</span>
                      </>
                    )}
                  </button>
                </div>

                <span className="text-[11px] text-zinc-400 font-mono">
                  {scenes.length} Adegan Terangkai
                </span>
              </div>
            </div>
          </div>

          {/* Kolom Kanan: Pengaturan Edit Sederhana Adegan Pilihan (5 Kolom) */}
          <div className="lg:col-span-5 space-y-3 min-w-0">
            <div className="text-xs font-bold text-zinc-300 flex items-center justify-between">
              <span>Pilih Adegan Untuk Disetel:</span>
              <span className="text-[11px] font-mono text-purple-400">
                ADEGAN #{selectedSceneIndex + 1} DARI {scenes.length}
              </span>
            </div>

            {/* Pemilih Tab Adegan */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
              {scenes.map((sc, i) => (
                <button
                  key={sc.id}
                  onClick={() => {
                    setSelectedSceneIndex(i);
                    const startAcc = slots[i]?.start || 0;
                    currentTimeRef.current = startAcc;
                    setPreviewTime(startAcc);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold shrink-0 transition-all ${
                    selectedSceneIndex === i
                      ? 'bg-purple-600 text-white shadow-md'
                      : 'bg-[#151826] text-zinc-400 hover:text-white border border-[#23273c]'
                  }`}
                >
                  #{String(i + 1).padStart(2, '0')}
                </button>
              ))}
            </div>

            {activeEditScene && (
              <div className="p-4 rounded-xl bg-[#111320] border border-[#202538] space-y-3.5 text-xs">
                <div>
                  <div className="font-bold text-white text-xs truncate mb-1">
                    {activeEditScene.title}
                  </div>
                  <p className="text-[11px] text-zinc-400 line-clamp-2 leading-relaxed">
                    {activeEditScene.narration}
                  </p>
                </div>

                {/* Penyetelan Durasi Gambar */}
                <div className="p-3 rounded-lg bg-[#0c0d16] border border-[#1d2132] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-300 font-semibold flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-purple-400" />
                      <span>Durasi Tampilan Gambar:</span>
                    </span>
                    <span className="font-mono text-purple-400 font-bold text-sm">
                      {(activeEditScene.syncMetadata?.imageDisplayDuration || activeEditScene.targetDuration || 6).toFixed(1)}s
                    </span>
                  </div>

                  <div className="text-[10px] text-zinc-500">
                    Durasi audio narasi: <b>{activeEditScene.actualAudioDuration ? `${activeEditScene.actualAudioDuration}s` : '6.0s (estimasi)'}</b>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    <button
                      onClick={() => handleAdjustDuration(activeEditScene, -1)}
                      className="py-1 rounded bg-[#181a28] hover:bg-[#202334] text-zinc-300 text-[11px] font-semibold border border-[#272b3e]"
                    >
                      -1 Detik
                    </button>
                    <button
                      onClick={() => handleAdjustDuration(activeEditScene, 1)}
                      className="py-1 rounded bg-purple-950/70 hover:bg-purple-900 text-purple-200 text-[11px] font-bold border border-purple-700/50"
                    >
                      +1 Detik
                    </button>
                    <button
                      onClick={() => handleAdjustDuration(activeEditScene, 2)}
                      className="py-1 rounded bg-purple-950/70 hover:bg-purple-900 text-purple-200 text-[11px] font-bold border border-purple-700/50"
                    >
                      +2 Detik
                    </button>
                    <button
                      onClick={() => handleSyncToAudio(activeEditScene)}
                      className="py-1 rounded bg-emerald-950/70 hover:bg-emerald-900 text-emerald-300 text-[10px] font-bold border border-emerald-700/50"
                      title="Pas-kan gambar persis dengan durasi audio ditambah padding 0.8 detik"
                    >
                      Pas Audio
                    </button>
                  </div>
                </div>

                {/* Pengaturan Gerakan Ken Burns & Transisi */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold text-[11px]">Gerakan Kamera</label>
                    <select
                      value={activeEditScene.motion}
                      onChange={(e) => handleUpdateScene(activeEditScene.id, { motion: e.target.value as MotionType })}
                      className="w-full px-2 py-1.5 rounded-lg bg-[#0c0d16] border border-[#22273a] text-white outline-none focus:border-purple-500 text-[11px]"
                    >
                      <option value="ken-burns-in">Ken Burns (Perbesar)</option>
                      <option value="ken-burns-out">Ken Burns (Perkecil)</option>
                      <option value="pan-left">Geser Kiri</option>
                      <option value="pan-right">Geser Kanan</option>
                      <option value="static">Statis (Tanpa Gerak)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold text-[11px]">Transisi Keluar</label>
                    <select
                      value={activeEditScene.transition}
                      onChange={(e) => handleUpdateScene(activeEditScene.id, { transition: e.target.value as TransitionType })}
                      className="w-full px-2 py-1.5 rounded-lg bg-[#0c0d16] border border-[#22273a] text-white outline-none focus:border-purple-500 text-[11px]"
                    >
                      <option value="crossfade">Crossfade Halus</option>
                      <option value="fade">Fade ke Hitam</option>
                      <option value="slide-left">Geser Kiri</option>
                      <option value="slide-right">Geser Kanan</option>
                      <option value="zoom-in">Zoom In</option>
                      <option value="none">Potong Langsung</option>
                    </select>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bagian 2: Profil Encoding & Tombol Render Video Panjang */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 shadow-xl">
        <div className="text-xs font-bold text-white uppercase tracking-wider flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-emerald-400" />
            <span>2. Profil Format & Penggabungan Semua Adegan Menjadi 1 Video</span>
          </div>
          <span className="text-[11px] text-zinc-400 font-mono">
            Total Durasi Target: <b>{totalDuration.toFixed(1)}s</b>
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Rasio Aspek</label>
            <select
              value={project.aspectRatio}
              onChange={(e) => onUpdateProject({ ...project, aspectRatio: e.target.value as any })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none text-xs"
            >
              <option value="16:9">16:9 Lanskap (YouTube)</option>
              <option value="9:16">9:16 Vertikal (Shorts / Reels)</option>
              <option value="1:1">1:1 Persegi (Feed)</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Resolusi</label>
            <select
              value={project.resolution}
              onChange={(e) => handleUpdateExportSettings({ resolution: e.target.value as Resolution })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none text-xs"
            >
              <option value="720p">720p HD (Render Cepat)</option>
              <option value="1080p">1080p Full HD (Disarankan)</option>
              <option value="4k">4K Ultra HD (Master Studio)</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Framerate (FPS)</label>
            <select
              value={project.fps}
              onChange={(e) => handleUpdateExportSettings({ fps: Number(e.target.value) as FPS })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none text-xs"
            >
              <option value={24}>24 FPS (Sinematik)</option>
              <option value={30}>30 FPS (Standar)</option>
              <option value={60}>60 FPS (Ultra Halus)</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Target Bitrate</label>
            <select
              value={exportSettings.bitrateMbps || 8}
              onChange={(e) => handleUpdateExportSettings({ bitrateMbps: Number(e.target.value) })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#161824] border border-[#272b3c] text-white outline-none text-xs"
            >
              <option value={4}>4 Mbps (Web Ringan)</option>
              <option value={8}>8 Mbps (Kualitas Tinggi)</option>
              <option value={16}>16 Mbps (Master Bebas Noise)</option>
            </select>
          </div>
        </div>

        {/* Kartu Opsional: Unggah Gambar Thumbnail Video */}
        <div className="p-3.5 rounded-xl bg-[#0b0d15] border border-[#22283d] space-y-2.5">
          <input
            ref={thumbnailInputRef}
            type="file"
            accept="image/*,.png,.jpg,.jpeg,.webp"
            onChange={handleUploadThumbnail}
            className="hidden"
          />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ImagePlus className="w-4 h-4 text-purple-400 shrink-0" />
              <div>
                <div className="text-xs font-bold text-white flex items-center gap-2">
                  <span>Gambar Thumbnail Video</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 font-semibold border border-zinc-700">
                    Opsional
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400">
                  Unggah sampul khusus (PNG/JPG/WEBP) bila diinginkan, atau biarkan kosong jika tidak memakai thumbnail.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => thumbnailInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{thumbnailUrl ? 'Ganti Thumbnail' : 'Unggah Thumbnail'}</span>
              </button>
              {thumbnailUrl && (
                <>
                  <button
                    type="button"
                    onClick={handleDownloadThumbnail}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161928] hover:bg-[#22273f] text-zinc-200 border border-[#2b314c] text-xs font-semibold"
                    title="Unduh Gambar Thumbnail"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Unduh</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveThumbnail}
                    className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-800/40"
                    title="Hapus Thumbnail"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {thumbnailUrl && project.thumbnail && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2 border-t border-[#1a1f32]">
              <img
                src={thumbnailUrl}
                alt="Preview Thumbnail Video"
                className="w-36 h-20 rounded-lg object-cover border border-purple-500/40 bg-black shrink-0"
              />
              <div className="space-y-1.5 min-w-0 flex-1 text-xs">
                <div className="font-semibold text-white truncate">
                  {project.thumbnail.filename || 'thumbnail.png'}
                </div>
                {project.thumbnail.width && project.thumbnail.height && (
                  <div className="text-[11px] font-mono text-zinc-400">
                    Dimensi: {project.thumbnail.width}×{project.thumbnail.height}px
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  <label className="flex items-center gap-1.5 text-[11px] text-zinc-200 cursor-pointer">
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
                    <span>Sisipkan di Frame Awal Video MP4 (Sampul Pembuka)</span>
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
                      className="px-2 py-0.5 rounded bg-[#151828] border border-[#2a304c] text-[11px] font-mono text-purple-300"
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
          )}
        </div>

        {/* Tombol Utama: Render & Buat Video Panjang */}
        <div className="pt-2">
          {!isRenderingNow ? (
            <button
              onClick={handleStartRender}
              className="nb-btn w-full py-3.5 sm:py-4 px-6 bg-gradient-to-r from-purple-600 via-indigo-600 to-emerald-600 hover:from-purple-500 hover:to-emerald-500 text-white text-sm sm:text-base font-extrabold flex items-center justify-center gap-2.5"
            >
              <Sparkles className="w-5 h-5" />
              <span>Gabungkan &amp; Buat Video Sekarang ({totalDuration.toFixed(1)} Detik Penuh)</span>
            </button>
          ) : (
            <div className="nb-card-violet p-4 bg-[#121629] light:bg-white space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-extrabold">
                <div className="flex items-center gap-2.5 text-purple-200 light:text-[#0d0f17]">
                  {/* Proyektor Filmstrip Berputar Neo-Brutalis */}
                  <div
                    aria-hidden="true"
                    className="w-7 h-7 bg-[#ffe500] border-2 border-[#090b10] rounded-[4px] flex items-center justify-center shadow-[2px_2px_0px_#000] shrink-0"
                  >
                    <div className="w-4 h-4 border-2 border-[#090b10] rounded-[2px] flex items-center justify-center nb-reel-turn">
                      <div className="w-1.5 h-1.5 bg-[#ff3d8b]" />
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-black tracking-tight text-white light:text-[#0d0f17]">
                      {renderProgress.status === 'preparing' && 'Memuat Gambar Flow & Audio WAV...'}
                      {renderProgress.status === 'mixing_audio' && 'Mencampur Audio WAV Narasi + Musik Latar...'}
                      {renderProgress.status === 'rendering' &&
                        `Menggabungkan Video: ${renderProgress.percentage}% (Adegan #${renderProgress.currentSceneIndex})`}
                      {renderProgress.status === 'encoding' && 'Menyelesaikan Berkas Video...'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="px-2.5 py-1 bg-[#00e5ff] text-[#090b10] border-2 border-[#090b10] rounded-[4px] font-mono text-[11px] font-black tabular-nums shadow-[2px_2px_0px_#000]">
                    Frame {renderProgress.currentFrame} / {renderProgress.totalFrames}
                  </span>
                  <button
                    onClick={() => videoRenderEngine.cancel()}
                    className="nb-btn px-2.5 py-1 bg-[#ff3d8b] text-white text-[11px] font-black flex items-center gap-1"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Batalkan</span>
                  </button>
                </div>
              </div>

              {/* Pita Film Bioskop Chunky (Pengganti Garis Polos) */}
              <div
                className="border-2 border-slate-300 light:border-[#0d0f17] rounded-[6px] bg-[#080a12] light:bg-[#fff8e7] shadow-[4px_4px_0px_#000000] light:shadow-[4px_4px_0px_#0d0f17] overflow-hidden"
                role="progressbar"
                aria-valuenow={Math.round(renderProgress.percentage)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                {/* Jalur Lubang Pita Film + Strip Hazard Bergerak */}
                <div className="h-2.5 w-full nb-cinema-stripes border-b-2 border-[#090b10]" />

                {/* 24 Kotak Frame Adegan Berwarna */}
                <div className="p-1.5 flex items-center gap-1">
                  {Array.from({ length: 24 }).map((_, idx) => {
                    const pct = Math.max(0, Math.min(100, renderProgress.percentage));
                    const filledCells = pct === 0 ? 0 : Math.max(1, Math.round((pct / 100) * 24));
                    const isFilled = idx < filledCells;
                    const isHead = pct < 100 && idx === Math.min(23, filledCells);
                    const palette = [
                      'bg-[#ff3d8b]',
                      'bg-[#ff6b2b]',
                      'bg-[#ffe500]',
                      'bg-[#a3e635]',
                      'bg-[#00e5ff]',
                      'bg-[#8b5cf6]',
                    ];
                    const toneCls = isFilled || isHead ? palette[idx % palette.length] : 'bg-[#1a2038] light:bg-[#e2e8f0]';
                    return (
                      <div
                        key={idx}
                        className={`flex-1 h-5 border-[1.5px] border-[#090b10] rounded-[2px] transition-colors duration-150 ${toneCls} ${
                          isHead ? 'nb-packet-hop ring-2 ring-white light:ring-[#0d0f17]' : ''
                        }`}
                      />
                    );
                  })}
                </div>

                {/* Bar Bawah: Status Persen & Perkiraan Sisa */}
                <div className="px-2.5 py-1.5 bg-[#0f1322] light:bg-[#fef3c7] border-t-2 border-slate-700 light:border-[#0d0f17] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono font-bold text-zinc-200 light:text-[#0d0f17] tabular-nums">
                  <span>Berjalan: {renderProgress.elapsedSeconds} detik</span>
                  <span className="px-2 py-0.5 bg-[#a3e635] text-[#090b10] border-[1.5px] border-[#090b10] rounded-[3px] font-black">
                    {Math.round(renderProgress.percentage)}% SELESAI
                  </span>
                  <span>Perkiraan Sisa: {renderProgress.estimatedRemainingSeconds} detik</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {renderProgress.status === 'failed' && renderProgress.error && (
          <div className="p-3 rounded-xl bg-red-950/40 border border-red-700/50 text-xs text-red-200">
            {renderProgress.error}
          </div>
        )}
      </div>

      {/* Bagian 3: Video Selesai & Tombol Unduh Langsung */}
      {renderProgress.outputUrl && (
        <div className="p-5 sm:p-6 rounded-2xl bg-[#0e161c] border border-emerald-500/50 space-y-4 shadow-2xl animate-in fade-in">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="font-bold text-emerald-400 text-sm flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>Video Gabungan Selesai Dibuat ({renderedExtLabel}) & Siap Diunduh!</span>
            </div>
            <div className="font-mono text-zinc-300 text-xs">
              Ukuran: <b className="text-white">{renderProgress.outputSizeMb} MB</b> | Durasi: <b className="text-white">{renderProgress.finalDurationSeconds?.toFixed(1)}s</b>
            </div>
          </div>

          <div
            className={`${
              project.aspectRatio === '9:16'
                ? 'aspect-[9/16] max-w-[280px]'
                : project.aspectRatio === '1:1'
                  ? 'aspect-square max-w-[420px]'
                  : 'aspect-video max-w-2xl'
            } w-full mx-auto rounded-xl overflow-hidden bg-black border border-emerald-900/60 shadow-2xl`}
          >
            <video
              src={renderProgress.outputUrl}
              poster={thumbnailUrl || undefined}
              controls
              autoPlay
              className="w-full h-full object-contain"
            />
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            {onBackToEdit && (
              <button
                type="button"
                onClick={() => {
                  setIsPlayingPreview(false);
                  onBackToEdit();
                }}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#181c2e] hover:bg-[#232842] border border-purple-500/40 text-purple-200 hover:text-white text-sm font-bold transition-all"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kembali ke Halaman Edit</span>
              </button>
            )}
            <button
              onClick={handleDownloadRenderedFile}
              className="w-full sm:w-auto flex items-center justify-center gap-2.5 px-8 py-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-sm font-bold shadow-xl shadow-emerald-950/60 transition-all hover:scale-105 active:scale-95"
            >
              <Download className="w-5 h-5" />
              <span>Unduh Berkas Video {renderedExtLabel} ({renderProgress.outputSizeMb} MB)</span>
            </button>
          </div>
        </div>
      )}

      {/* Konsol Catatan Log Rendering */}
      <div className="p-4 rounded-xl bg-[#08090e] border border-[#1a1c28] space-y-2">
        <div className="text-xs font-bold text-zinc-400 flex items-center gap-1.5">
          <Terminal className="w-3.5 h-3.5 text-zinc-500" />
          <span>Catatan Log Mesin Render Video</span>
        </div>
        <div className="p-3 rounded-lg bg-[#050608] border border-[#151722] font-mono text-[11px] text-zinc-400 max-h-40 overflow-y-auto space-y-1 select-text">
          {renderProgress.logMessages.map((log, i) => (
            <div key={i} className="leading-relaxed">
              {log}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
