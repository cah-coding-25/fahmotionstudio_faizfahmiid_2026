/**
 * FAH AI Video Studio - Intelligent Audio-Image Synchronization Engine
 * Measures actual audio duration, calculates image hold & transition timings,
 * and maintains timeline track synchronization.
 */

import { Scene, Project, TimelineTrack, TimelineClip, SubtitleCue } from '../types';

export class SyncEngine {
  /**
   * Parses duration directly from RIFF/WAVE bytes if present
   */
  private static parseWavDurationFromBytes(bytes: Uint8Array): number | null {
    try {
      if (bytes.length < 44) return null;
      const isRiff =
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
      if (!isRiff) return null;

      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let offset = 12;
      let byteRate = 0;
      let dataSize = 0;

      while (offset + 8 <= bytes.length) {
        const id =
          String.fromCharCode(bytes[offset]) +
          String.fromCharCode(bytes[offset + 1]) +
          String.fromCharCode(bytes[offset + 2]) +
          String.fromCharCode(bytes[offset + 3]);
        const chunkSize = view.getUint32(offset + 4, true);
        if (id === 'fmt ' && offset + 24 <= bytes.length) {
          byteRate = view.getUint32(offset + 16, true);
        } else if (id === 'data') {
          dataSize =
            chunkSize > 0
              ? Math.min(chunkSize, bytes.length - (offset + 8))
              : bytes.length - (offset + 8);
        }
        offset += 8 + chunkSize + (chunkSize % 2);
      }

      if (dataSize === 0 && bytes.length > 44) dataSize = bytes.length - 44;
      if (byteRate <= 0) byteRate = 48000;
      if (dataSize > 500 && byteRate > 0) {
        const dur = Math.round((dataSize / byteRate) * 100) / 100;
        return dur > 0.05 ? dur : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Measures precise duration of an audio blob or URL using RIFF parser, Web Audio API, and Audio element
   */
  public static async measureAudioDuration(source: Blob | string): Promise<number> {
    try {
      let blob: Blob | null = null;
      if (source instanceof Blob) {
        blob = source;
      } else if (typeof source === 'string' && source.startsWith('data:')) {
        const res = await fetch(source);
        blob = await res.blob();
      }

      if (blob) {
        const arrBuf = await blob.arrayBuffer();
        const bytes = new Uint8Array(arrBuf);
        const wavDur = this.parseWavDurationFromBytes(bytes);
        if (wavDur && wavDur > 0.1) return wavDur;

        try {
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            try {
              const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
              if (decoded && isFinite(decoded.duration) && decoded.duration > 0.1) {
                return Math.round(decoded.duration * 100) / 100;
              }
            } finally {
              ctx.close().catch(() => {});
            }
          }
        } catch {}
      }

      return await new Promise((resolve, reject) => {
        const audio = new Audio();
        let objectUrl = '';
        const cleanup = () => {
          audio.src = '';
          if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('Audio metadata timeout'));
        }, 5000);

        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          audio.src = objectUrl;
        } else if (source instanceof Blob) {
          objectUrl = URL.createObjectURL(source);
          audio.src = objectUrl;
        } else {
          audio.src = source;
        }

        audio.addEventListener('loadedmetadata', () => {
          clearTimeout(timer);
          const duration = audio.duration;
          cleanup();
          if (isFinite(duration) && duration > 0) {
            resolve(Math.round(duration * 100) / 100);
          } else {
            resolve(5.0);
          }
        });

        audio.addEventListener('error', (err) => {
          clearTimeout(timer);
          cleanup();
          reject(err);
        });
      });
    } catch (err) {
      throw err;
    }
  }

  /**
   * Calculates synchronization timing for a single scene
   */
  public static calculateSceneTiming(
    scene: Scene,
    startTime: number,
    options: {
      defaultHoldEnding?: number;
      defaultIntroDelay?: number;
      transitionDuration?: number;
    } = {}
  ): {
    audioStart: number;
    audioEnd: number;
    imageDisplayDuration: number;
    nextStartTime: number;
  } {
    const introDelay = scene.syncMetadata?.introDelay ?? options.defaultIntroDelay ?? 0.2;
    const holdEnding = scene.syncMetadata?.holdEnding ?? options.defaultHoldEnding ?? 0.4;
    const transitionDuration = scene.transitionDuration ?? options.transitionDuration ?? 0.5;

    // Use actual audio duration if available, else targetDuration
    const speechDuration = scene.actualAudioDuration || scene.targetDuration || 6.0;

    const audioStart = startTime + introDelay;
    const audioEnd = audioStart + speechDuration;

    // Image must display for introDelay + speechDuration + holdEnding + transition overlap
    const imageDisplayDuration = introDelay + speechDuration + holdEnding + (scene.transition !== 'none' ? transitionDuration : 0);

    // The next scene's start time starts after this scene ends minus transition crossfade
    const transitionOverlap = scene.transition === 'crossfade' ? transitionDuration : 0;
    const nextStartTime = startTime + imageDisplayDuration - transitionOverlap;

    return {
      audioStart: Math.round(audioStart * 100) / 100,
      audioEnd: Math.round(audioEnd * 100) / 100,
      imageDisplayDuration: Math.round(imageDisplayDuration * 100) / 100,
      nextStartTime: Math.round(nextStartTime * 100) / 100,
    };
  }

  /**
   * Synchronizes all scenes across the project, updates timeline tracks and subtitle cues
   */
  public static synchronizeProject(project: Project): Project {
    const updatedScenes: Scene[] = [];
    let currentTime = 0;

    const v1Clips: TimelineClip[] = [];
    const a1Clips: TimelineClip[] = [];
    const a2Clips: TimelineClip[] = [];
    const subtitleCues: SubtitleCue[] = [];

    // Sort scenes by order
    const sortedScenes = [...project.scenes].sort((a, b) => a.order - b.order);
    let maxProjectEnd = 0;

    for (let i = 0; i < sortedScenes.length; i++) {
      const scene = sortedScenes[i];
      const hasCustomStart = typeof scene.syncMetadata?.customStartTime === 'number';
      const sceneStart = hasCustomStart
        ? Math.max(0, Math.round((scene.syncMetadata.customStartTime as number) * 100) / 100)
        : currentTime;

      const timing = this.calculateSceneTiming(scene, sceneStart);
      const introDelay = Math.max(0, scene.syncMetadata?.introDelay ?? 0.2);

      // If user explicitly resized imageDisplayDuration while customStartTime is active, keep custom duration
      const finalDisplayDuration = hasCustomStart && scene.syncMetadata?.imageDisplayDuration
        ? Math.max(1.0, Math.round(scene.syncMetadata.imageDisplayDuration * 100) / 100)
        : timing.imageDisplayDuration;

      const speechDuration = scene.actualAudioDuration || scene.targetDuration || 6.0;
      const hasCustomAudioStart = typeof scene.syncMetadata?.customAudioStart === 'number';
      const audioStart = hasCustomAudioStart
        ? Math.max(0, Math.round((scene.syncMetadata.customAudioStart as number) * 100) / 100)
        : Math.round((sceneStart + introDelay) * 100) / 100;
      const audioEnd = Math.round((audioStart + speechDuration) * 100) / 100;

      const updatedScene: Scene = {
        ...scene,
        syncMetadata: {
          audioStart,
          audioEnd,
          imageDisplayDuration: finalDisplayDuration,
          introDelay,
          holdEnding: scene.syncMetadata?.holdEnding ?? 0.4,
          ...(hasCustomStart ? { customStartTime: sceneStart } : {}),
          ...(hasCustomAudioStart ? { customAudioStart: audioStart } : {}),
        },
        syncStatus: scene.actualAudioDuration ? 'in_sync' : 'waiting',
      };
      updatedScenes.push(updatedScene);

      maxProjectEnd = Math.max(maxProjectEnd, sceneStart + finalDisplayDuration, audioEnd);

      // Add Visual clip to V1 track
      v1Clips.push({
        id: `v1-clip-${scene.id}`,
        trackId: 'v1',
        sceneId: scene.id,
        assetId: scene.imageAssetId,
        title: `Adegan ${scene.order}: ${scene.title}`,
        startTime: sceneStart,
        duration: finalDisplayDuration,
        type: 'image',
        transitionIn: i === 0 ? 'fade' : scene.transition,
        transitionOut: scene.transition,
        motion: scene.motion,
      });

      // Add Narration clip to A1 track
      a1Clips.push({
        id: `a1-clip-${scene.id}`,
        trackId: 'a1',
        sceneId: scene.id,
        assetId: scene.audioAssetId,
        title: `Narasi: ${scene.title}`,
        startTime: audioStart,
        duration: speechDuration,
        type: 'audio',
        volume: scene.audioVolume ?? 1.0,
      });

      // Add per-scene BGM clip if scene has custom BGM
      if (scene.bgMusicAssetId) {
        const scBgmStart =
          typeof scene.bgMusicStartTime === 'number'
            ? Math.max(0, Math.round(scene.bgMusicStartTime * 100) / 100)
            : sceneStart;
        const scBgmDur =
          typeof scene.bgMusicDuration === 'number'
            ? Math.max(0.5, Math.round(scene.bgMusicDuration * 100) / 100)
            : finalDisplayDuration;
        maxProjectEnd = Math.max(maxProjectEnd, scBgmStart + scBgmDur);
        a2Clips.push({
          id: `a2-scene-${scene.id}`,
          trackId: 'a2',
          sceneId: scene.id,
          assetId: scene.bgMusicAssetId,
          title: `Musik #${scene.order}: ${scene.bgMusicTitle || 'Latar Adegan'}`,
          startTime: scBgmStart,
          duration: scBgmDur,
          type: 'music',
          volume: scene.bgMusicVolume ?? project.bgMusic?.volume ?? 0.35,
        });
      }

      // Generate or adjust Subtitle cue
      if (scene.narration && scene.narration.trim().length > 0) {
        subtitleCues.push({
          id: `cue-${scene.id}`,
          sceneId: scene.id,
          startTime: audioStart,
          endTime: audioEnd,
          text: scene.narration.trim(),
        });
      }

      const transitionOverlap =
        i < sortedScenes.length - 1 && scene.transition === 'crossfade'
          ? Math.min(finalDisplayDuration * 0.4, scene.transitionDuration || 0.5)
          : 0;
      currentTime = Math.max(0, Math.round((sceneStart + finalDisplayDuration - transitionOverlap) * 100) / 100);
    }

    const hasWhisperCues = (project.subtitles?.cues || []).some(
      (c) => Array.isArray(c.words) && c.words.length > 0
    );
    const activeCues = hasWhisperCues ? project.subtitles.cues : subtitleCues;

    const t1Clips: TimelineClip[] = activeCues.map((cue, idx) => ({
      id: `t1-clip-${cue.id || idx}`,
      trackId: 't1',
      sceneId: cue.sceneId,
      title: cue.text,
      startTime: cue.startTime,
      duration: Math.max(0.2, cue.endTime - cue.startTime),
      type: 'subtitle',
    }));

    const a3Existing = project.timeline.tracks.find((t) => t.id === 'a3' || t.type === 'sfx');
    const maxA3End = (a3Existing?.clips || []).reduce(
      (m, c) => Math.max(m, Math.max(0, c.startTime || 0) + Math.max(0.2, c.duration || 0)),
      0
    );
    maxProjectEnd = Math.max(maxProjectEnd, maxA3End);

    const finalA2Clips: TimelineClip[] =
      a2Clips.length > 0 && !project.bgMusic?.assetId
        ? a2Clips
        : [
            ...(project.bgMusic?.assetId || a2Clips.length === 0
              ? [
                  {
                    id: 'bg-music-main',
                    trackId: 'a2',
                    assetId: project.bgMusic?.assetId,
                    title: project.bgMusic?.title || 'Musik Latar Video Utuh',
                    startTime: 0,
                    duration: Math.max(maxProjectEnd, 5),
                    type: 'music' as const,
                    volume: project.bgMusic?.volume ?? 0.25,
                  },
                ]
              : []),
            ...a2Clips,
          ];

    // Update timeline tracks (hapus V2, pertahankan & aktifkan A3)
    const filteredTracks = project.timeline.tracks.filter(
      (track) => track.id !== 'v2' && track.type !== 'overlay'
    );
    let updatedTracks: TimelineTrack[] = filteredTracks.map((track) => {
      if (track.id === 'v1') return { ...track, clips: v1Clips };
      if (track.id === 'a1') return { ...track, clips: a1Clips };
      if (track.id === 'a2') return { ...track, clips: finalA2Clips };
      if (track.id === 'a3' || track.type === 'sfx') return { ...track, id: 'a3', type: 'sfx', clips: track.clips || [] };
      if (track.id === 't1') return { ...track, clips: t1Clips };
      return track;
    });

    if (!updatedTracks.some((t) => t.id === 'a3' || t.type === 'sfx')) {
      const a3Track: TimelineTrack = {
        id: 'a3',
        name: 'Efek & Audio (SFX)',
        label: 'A3',
        type: 'sfx',
        muted: false,
        volume: 0.85,
        clips: [],
      };
      const t1Index = updatedTracks.findIndex((t) => t.id === 't1' || t.type === 'subtitles');
      if (t1Index >= 0) {
        updatedTracks = [...updatedTracks.slice(0, t1Index), a3Track, ...updatedTracks.slice(t1Index)];
      } else {
        updatedTracks = [...updatedTracks, a3Track];
      }
    }

    return {
      ...project,
      scenes: updatedScenes,
      timeline: {
        ...project.timeline,
        tracks: updatedTracks,
      },
      subtitles: {
        ...project.subtitles,
        cues: activeCues,
      },
    };
  }
}
