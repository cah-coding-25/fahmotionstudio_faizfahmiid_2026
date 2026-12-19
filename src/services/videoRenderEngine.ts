/**
 * FAH AI Video Studio - Mesin Kompositor & Render Video Panjang
 * Menggabungkan gambar asli Google Flow, audio narasi WAV asli Google AI Studio,
 * gerakan kamera Ken Burns, transisi antar adegan, musik latar dengan ducking,
 * serta subtitle terbakar (burnt-in) menjadi satu berkas video utuh (MP4/WebM).
 */

import { Project, Scene, Resolution, AspectRatio } from '../types';
import { storage } from './storage';
import { resolveAssetPlayableUrl } from './folderImporter';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { drawStyledSubtitle } from './subtitleRenderer';
import { classifyAspectRatio } from './aspectRatioDetector';

export interface RenderProgress {
  status: 'idle' | 'preparing' | 'rendering' | 'mixing_audio' | 'encoding' | 'complete' | 'failed';
  currentFrame: number;
  totalFrames: number;
  percentage: number;
  fps: number;
  elapsedSeconds: number;
  estimatedRemainingSeconds: number;
  currentSceneIndex: number;
  logMessages: string[];
  outputBlob?: Blob;
  outputUrl?: string;
  outputSizeMb?: number;
  finalDurationSeconds?: number;
  mimeType?: string;
  fileExtension?: 'mp4' | 'webm';
  error?: string;
}

interface TimelineRenderSlot {
  scene: Scene;
  index: number;
  img: HTMLImageElement;
  hasRealImage: boolean;
  start: number;
  end: number;
  dur: number;
  transDur: number;
  overlap: number;
}

export class VideoRenderEngine {
  private isCancelled: boolean = false;

  public cancel() {
    this.isCancelled = true;
  }

  public getResolutionDimensions(resolution: Resolution, aspect: AspectRatio): { width: number; height: number } {
    let baseDim = 1920;
    if (resolution === '720p') baseDim = 1280;
    if (resolution === '4k') baseDim = 3840;

    let width = baseDim;
    let height = Math.round((width * 9) / 16);

    if (aspect === '9:16') {
      height = baseDim;
      width = Math.round((height * 9) / 16);
    } else if (aspect === '1:1') {
      const dim = resolution === '720p' ? 720 : resolution === '4k' ? 2160 : 1080;
      width = dim;
      height = dim;
    }

    // Encoder H.264 MP4 mewajibkan dimensi genap
    return {
      width: Math.max(2, width - (width % 2)),
      height: Math.max(2, height - (height % 2)),
    };
  }

  /**
   * Pipeline Render Utama: Menggabungkan seluruh aset adegan menjadi 1 video utuh
   */
  public async renderProject(
    project: Project,
    onProgress: (progress: RenderProgress) => void
  ): Promise<{ blob: Blob; url: string; sizeMb: number; duration: number; mimeType: string; fileExtension: 'mp4' | 'webm' }> {
    this.isCancelled = false;
    const startTime = Date.now();
    const logs: string[] = [];
    const objectUrlCache = new Map<string, string>();
    const activeAudioSources: AudioBufferSourceNode[] = [];
    const activeOscillators: OscillatorNode[] = [];

    const cleanupUrls = () => {
      objectUrlCache.forEach((url) => {
        try {
          if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        } catch {}
      });
      objectUrlCache.clear();
    };

    const addLog = (msg: string, status: RenderProgress['status'] = 'preparing') => {
      const timestamp = new Date().toLocaleTimeString();
      logs.push(`[${timestamp}] ${msg}`);
      onProgress({
        status,
        currentFrame: 0,
        totalFrames: 0,
        percentage: 0,
        fps: 0,
        elapsedSeconds: 0,
        estimatedRemainingSeconds: 0,
        currentSceneIndex: 0,
        logMessages: [...logs],
      });
    };

    try {
      addLog(`Memulai Mesin Render Video FAH Studio...`);
      addLog(`Proyek: "${project.title}" | Resolusi: ${project.resolution} (${project.aspectRatio}) | FPS: ${project.fps}`);

      const fps = project.fps || 30;
      const initialDims = this.getResolutionDimensions(project.resolution, project.aspectRatio);

      const scenes = [...project.scenes].sort((a, b) => a.order - b.order);
      if (scenes.length === 0) {
        throw new Error('Tidak ada adegan di proyek untuk digabungkan menjadi video.');
      }

      // 1. Ambil seluruh aset asli (Gambar Flow & Audio WAV AI Studio) dari IndexedDB
      addLog(`Membaca pustaka aset proyek (Gambar Flow & Audio WAV) dari IndexedDB...`);
      const allAssets = await storage.getAssetsByProjectId(project.id);
      const assetById = new Map(allAssets.map((a) => [a.id, a]));

      const findSceneAsset = (scene: Scene, mediaType: 'image' | 'audio') => {
        const directId = mediaType === 'image' ? scene.imageAssetId : scene.audioAssetId;
        if (directId && assetById.has(directId)) {
          return assetById.get(directId) || null;
        }
        const candidates = allAssets
          .filter((a) => a.sceneId === scene.id && a.type === mediaType)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        return candidates[0] || null;
      };

      // 2. Muat seluruh Gambar Adegan ke buffer raster
      addLog(`Memuat gambar visual adegan (${scenes.length} adegan)...`);
      const imageElements: HTMLImageElement[] = [];
      const hasRealImageFlags: boolean[] = [];
      let realImageCount = 0;

      for (let i = 0; i < scenes.length; i++) {
        if (this.isCancelled) throw new Error('Proses render dibatalkan pengguna.');
        const sc = scenes[i];
        const imgAsset = findSceneAsset(sc, 'image');
        const playableUrl = resolveAssetPlayableUrl(imgAsset, objectUrlCache);

        const loadImage = (src: string) =>
          new Promise<HTMLImageElement | null>((resolve) => {
            const image = new Image();
            image.crossOrigin = 'anonymous';
            image.onload = () => {
              if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                resolve(image);
              } else {
                resolve(null);
              }
            };
            image.onerror = () => resolve(null);
            image.src = src;
          });

        let loadedImg: HTMLImageElement | null = null;
        if (playableUrl) {
          loadedImg = await loadImage(playableUrl);
        }

        if (loadedImg) {
          imageElements.push(loadedImg);
          hasRealImageFlags.push(true);
          realImageCount++;
          addLog(`Gambar Adegan #${sc.order} dimuat (${imgAsset?.filename || 'Flow'}) [${loadedImg.naturalWidth}x${loadedImg.naturalHeight}].`);
        } else {
          const svg = this.generateFallbackSvg(sc, initialDims.width, initialDims.height);
          const fallbackImg = (await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)) || new Image();
          imageElements.push(fallbackImg);
          hasRealImageFlags.push(false);
          addLog(`Catatan: Adegan #${sc.order} belum memiliki gambar Flow, memakai visual placeholder.`);
        }
      }

      addLog(`Total gambar asli Google Flow termuat: ${realImageCount}/${scenes.length} adegan.`);

      // Deteksi rasio video otomatis dari gambar adegan yang dimuat
      let effectiveAspectRatio: AspectRatio = project.aspectRatio;
      if (realImageCount > 0 && project.aspectRatio !== 'custom') {
        const ratioVotes: Record<'16:9' | '9:16' | '1:1', number> = {
          '16:9': 0,
          '9:16': 0,
          '1:1': 0,
        };
        for (let i = 0; i < imageElements.length; i++) {
          if (!hasRealImageFlags[i]) continue;
          const img = imageElements[i];
          const cls = classifyAspectRatio(img.naturalWidth, img.naturalHeight);
          if (cls === '16:9' || cls === '9:16' || cls === '1:1') {
            ratioVotes[cls]++;
          }
        }
        const sortedVotes = (Object.entries(ratioVotes) as Array<['16:9' | '9:16' | '1:1', number]>)
          .filter(([, count]) => count > 0)
          .sort((a, b) => b[1] - a[1]);
        if (sortedVotes.length > 0) {
          effectiveAspectRatio = sortedVotes[0][0];
          if (effectiveAspectRatio !== project.aspectRatio) {
            addLog(`Rasio output video otomatis disesuaikan dengan gambar adegan: ${effectiveAspectRatio}.`);
          }
        }
      }

      const { width, height } = this.getResolutionDimensions(project.resolution, effectiveAspectRatio);
      addLog(`Dimensi kanvas render final: ${width}x${height} (${effectiveAspectRatio}).`);

      // 2B. Muat Gambar Thumbnail Opsional jika diaktifkan sebagai sampul pembuka MP4
      let thumbCoverImg: HTMLImageElement | null = null;
      let coverDur = 0;
      if (project.thumbnail?.assetId && project.thumbnail?.includeAsIntro) {
        const thumbAsset = assetById.get(project.thumbnail.assetId) || null;
        const thumbPlayableUrl = resolveAssetPlayableUrl(thumbAsset, objectUrlCache);
        if (thumbPlayableUrl) {
          thumbCoverImg = await new Promise<HTMLImageElement | null>((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
            img.onerror = () => resolve(null);
            img.src = thumbPlayableUrl;
          });
          if (thumbCoverImg) {
            coverDur = Math.max(0.2, Math.min(3.0, project.thumbnail.introDuration ?? 0.5));
            addLog(`Thumbnail pembuka video disertakan di awal (${coverDur.toFixed(1)}d).`);
          }
        }
      }

      // 3. Susun timeline slot dengan dukungan customStartTime & overlap transisi crossfade
      let timelineCursor = coverDur;
      const slots: TimelineRenderSlot[] = scenes.map((sc, idx) => {
        const dur = Math.max(1.0, sc.syncMetadata?.imageDisplayDuration || sc.targetDuration || 6);
        const rawTransDur = sc.transitionDuration || 0.6;
        const transDur = Math.min(dur * 0.4, rawTransDur);
        const overlap = idx < scenes.length - 1 && sc.transition === 'crossfade' ? transDur : 0;
        const start =
          typeof sc.syncMetadata?.customStartTime === 'number'
            ? Math.max(0, sc.syncMetadata.customStartTime) + coverDur
            : timelineCursor;
        const end = start + dur;
        const slot: TimelineRenderSlot = {
          scene: sc,
          index: idx,
          img: imageElements[idx],
          hasRealImage: hasRealImageFlags[idx],
          start,
          end,
          dur,
          transDur,
          overlap,
        };
        timelineCursor = Math.max(coverDur, end - overlap);
        return slot;
      });

      const maxSlotEnd = slots.reduce((maxEnd, s) => Math.max(maxEnd, s.end), coverDur);
      const maxSceneAudioEnd = slots.reduce((maxEnd, s) => {
        const aStart =
          typeof s.scene.syncMetadata?.customAudioStart === 'number'
            ? Math.max(0, s.scene.syncMetadata.customAudioStart) + coverDur
            : s.start + (s.scene.syncMetadata?.introDelay ?? 0.2);
        const aDur = s.scene.actualAudioDuration || 0;
        return Math.max(maxEnd, aDur > 0 ? aStart + aDur : 0);
      }, 0);
      const maxSceneBgmEnd = slots.reduce((maxEnd, s) => {
        if (!s.scene.bgMusicAssetId) return maxEnd;
        const bStart =
          typeof s.scene.bgMusicStartTime === 'number' ? Math.max(0, s.scene.bgMusicStartTime) + coverDur : s.start;
        const bDur =
          typeof s.scene.bgMusicDuration === 'number' ? Math.max(0.5, s.scene.bgMusicDuration) : s.dur;
        return Math.max(maxEnd, bStart + bDur);
      }, 0);
      const a3TrackRender = project.timeline?.tracks?.find((t) => t.id === 'a3' || t.type === 'sfx');
      const maxA3End = (a3TrackRender?.clips || []).reduce(
        (maxEnd, c) => Math.max(maxEnd, Math.max(0, c.startTime || 0) + coverDur + Math.max(0.2, c.duration || 0)),
        0
      );
      const globalNarrEnd =
        project.globalNarration?.assetId && project.globalNarration?.duration && !project.globalNarration?.loop
          ? Math.max(0, project.globalNarration.startTime ?? 0) + coverDur + project.globalNarration.duration
          : 0;
      const totalDuration = Math.max(maxSlotEnd, maxSceneAudioEnd, maxSceneBgmEnd, maxA3End, globalNarrEnd, 3);
      const totalFrames = Math.ceil(totalDuration * fps);
      addLog(`Total durasi video gabungan: ${totalDuration.toFixed(2)} detik (${totalFrames} frame @ ${fps} FPS).`);

      // 4. Siapkan Kanvas Offscreen
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Tidak dapat membuat konteks kanvas 2D untuk render video.');

      // 5. Prioritas Utama: Render MP4 ASLI (H.264 AVC + AAC) via WebCodecs + mp4-muxer (Offline cepat & seekable)
      const webCodecsSupported =
        typeof VideoEncoder !== 'undefined' &&
        typeof AudioEncoder !== 'undefined' &&
        typeof VideoFrame !== 'undefined' &&
        typeof AudioData !== 'undefined';

      if (webCodecsSupported) {
        try {
          const bitrate = (project.exportSettings?.bitrateMbps || 8) * 1_000_000;
          const candidateAvcCodecs =
            width >= 3840
              ? ['avc1.640033', 'avc1.640028', 'avc1.4d002a', 'avc1.42001f']
              : ['avc1.640028', 'avc1.4d002a', 'avc1.42001f', 'avc1.64001f'];

          let chosenVideoConfig: VideoEncoderConfig | null = null;
          for (const codec of candidateAvcCodecs) {
            for (const hw of ['prefer-hardware', 'no-preference'] as const) {
              const cfg: VideoEncoderConfig = {
                codec,
                width,
                height,
                bitrate,
                framerate: fps,
                hardwareAcceleration: hw,
                avc: { format: 'avc' },
              };
              try {
                const sup = await VideoEncoder.isConfigSupported(cfg);
                if (sup.supported) {
                  chosenVideoConfig = sup.config || cfg;
                  break;
                }
              } catch {}
            }
            if (chosenVideoConfig) break;
          }

          let chosenAudioConfig: AudioEncoderConfig | null = null;
          for (const sampleRate of [48000, 44100]) {
            const cfg: AudioEncoderConfig = {
              codec: 'mp4a.40.2',
              numberOfChannels: 2,
              sampleRate,
              bitrate: 192000,
            };
            try {
              const sup = await AudioEncoder.isConfigSupported(cfg);
              if (sup.supported) {
                chosenAudioConfig = sup.config || cfg;
                break;
              }
            } catch {}
          }

          if (chosenVideoConfig && chosenAudioConfig) {
            addLog(
              `Encoder MP4 Asli aktif: H.264 (${chosenVideoConfig.codec}) + AAC (${chosenAudioConfig.sampleRate}Hz).`,
              'mixing_audio'
            );

            const sampleRate = chosenAudioConfig.sampleRate;
            const totalSamples = Math.max(sampleRate, Math.ceil(totalDuration * sampleRate));
            const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);

            const offlineSources: AudioBufferSourceNode[] = [];
            const offlineOscs: OscillatorNode[] = [];
            const audioStats = await this.createAudioMix(
              offlineCtx,
              offlineCtx.destination,
              slots,
              allAssets,
              findSceneAsset,
              totalDuration,
              project,
              offlineSources,
              offlineOscs,
              (msg) => addLog(msg, 'mixing_audio'),
              coverDur
            );

            addLog(
              `Merender trek audio gabungan (${audioStats.realAudioCount}/${slots.length} rekaman suara WAV` +
                (audioStats.hasBgm ? ' + Musik Latar)...' : ')...'),
              'mixing_audio'
            );

            const mixedBuffer = await offlineCtx.startRendering();
            if (this.isCancelled) throw new Error('Proses render dibatalkan pengguna.');

            const target = new ArrayBufferTarget();
            const muxer = new Muxer({
              target,
              video: {
                codec: 'avc',
                width,
                height,
                frameRate: fps,
              },
              audio: {
                codec: 'aac',
                numberOfChannels: 2,
                sampleRate,
              },
              fastStart: 'in-memory',
              firstTimestampBehavior: 'offset',
            });

            let encoderFailure: Error | null = null;

            const videoEncoder = new VideoEncoder({
              output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
              error: (err) => {
                encoderFailure = err instanceof Error ? err : new Error(String(err));
              },
            });
            videoEncoder.configure(chosenVideoConfig);

            const audioEncoder = new AudioEncoder({
              output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
              error: (err) => {
                encoderFailure = err instanceof Error ? err : new Error(String(err));
              },
            });
            audioEncoder.configure(chosenAudioConfig);

            // Encode seluruh AudioBuffer stereo menjadi frame AAC
            const chLeft = mixedBuffer.getChannelData(0);
            const chRight = mixedBuffer.numberOfChannels > 1 ? mixedBuffer.getChannelData(1) : chLeft;
            const audioChunkFrames = 4096;
            for (let offset = 0; offset < mixedBuffer.length; offset += audioChunkFrames) {
              if (this.isCancelled) throw new Error('Proses render dibatalkan oleh pengguna.');
              if (encoderFailure) throw encoderFailure;

              const frameLen = Math.min(audioChunkFrames, mixedBuffer.length - offset);
              const planar = new Float32Array(frameLen * 2);
              planar.set(chLeft.subarray(offset, offset + frameLen), 0);
              planar.set(chRight.subarray(offset, offset + frameLen), frameLen);

              const audioData = new AudioData({
                format: 'f32-planar',
                sampleRate,
                numberOfFrames: frameLen,
                numberOfChannels: 2,
                timestamp: Math.round((offset / sampleRate) * 1_000_000),
                data: planar,
              });
              while (audioEncoder.encodeQueueSize > 12) {
                await new Promise((r) => setTimeout(r, 2));
              }
              audioEncoder.encode(audioData);
              audioData.close();
            }

            // Encode seluruh frame video kanvas (Ken Burns + Transisi + Subtitle) ke H.264
            addLog(`Memulai encoding MP4 (${totalFrames} frame @ ${fps} FPS)...`, 'rendering');
            const renderClockStart = Date.now();
            const frameDurationUs = Math.round(1_000_000 / fps);

            for (let f = 0; f < totalFrames; f++) {
              if (this.isCancelled) {
                try {
                  videoEncoder.close();
                  audioEncoder.close();
                } catch {}
                throw new Error('Proses render dibatalkan oleh pengguna.');
              }
              if (encoderFailure) throw encoderFailure;

              const currentTime = Math.min(totalDuration, f / fps);
              const activeSlotIdx = this.composeFrameAtTime(ctx, slots, project, currentTime, width, height, thumbCoverImg, coverDur);

              while (videoEncoder.encodeQueueSize > 8) {
                await new Promise((r) => setTimeout(r, 4));
              }

              const vf = new VideoFrame(canvas, {
                timestamp: Math.round((f * 1_000_000) / fps),
                duration: frameDurationUs,
              });
              videoEncoder.encode(vf, { keyFrame: f % (fps * 2) === 0 });
              vf.close();

              if ((f + 1) % Math.max(1, Math.round(fps / 2)) === 0 || f + 1 === totalFrames) {
                const elapsedSec = (Date.now() - renderClockStart) / 1000;
                const progressPct = Math.min(98, Math.round(((f + 1) / totalFrames) * 100));
                const estimatedTotal = (elapsedSec / Math.max(1, f + 1)) * totalFrames;
                const remainingSec = Math.max(0, Math.round(estimatedTotal - elapsedSec));
                onProgress({
                  status: 'rendering',
                  currentFrame: f + 1,
                  totalFrames,
                  percentage: progressPct,
                  fps,
                  elapsedSeconds: Math.round(elapsedSec),
                  estimatedRemainingSeconds: remainingSec,
                  currentSceneIndex: activeSlotIdx + 1,
                  logMessages: [...logs],
                  mimeType: 'video/mp4',
                  fileExtension: 'mp4',
                });
              }

              if (f % 4 === 0) {
                await new Promise((r) => setTimeout(r, 0));
              }
            }

            addLog(`Menyelesaikan pembungkusan kontainer MP4 (Fast-Start)...`, 'encoding');
            onProgress({
              status: 'encoding',
              currentFrame: totalFrames,
              totalFrames,
              percentage: 99,
              fps,
              elapsedSeconds: Math.round((Date.now() - renderClockStart) / 1000),
              estimatedRemainingSeconds: 1,
              currentSceneIndex: slots.length,
              logMessages: [...logs],
              mimeType: 'video/mp4',
              fileExtension: 'mp4',
            });

            await videoEncoder.flush();
            await audioEncoder.flush();
            if (encoderFailure) throw encoderFailure;

            videoEncoder.close();
            audioEncoder.close();
            muxer.finalize();
            cleanupUrls();

            const outputBlob = new Blob([target.buffer], { type: 'video/mp4' });
            const outputUrl = URL.createObjectURL(outputBlob);
            const sizeMb = Math.round((outputBlob.size / (1024 * 1024)) * 100) / 100;

            addLog(
              `Render MP4 ASLI BERHASIL! Ukuran: ${sizeMb} MB | Durasi: ${totalDuration.toFixed(2)}s | H.264 + AAC (.mp4)`,
              'complete'
            );

            onProgress({
              status: 'complete',
              currentFrame: totalFrames,
              totalFrames,
              percentage: 100,
              fps,
              elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
              estimatedRemainingSeconds: 0,
              currentSceneIndex: slots.length,
              logMessages: [...logs],
              outputBlob,
              outputUrl,
              outputSizeMb: sizeMb,
              finalDurationSeconds: totalDuration,
              mimeType: 'video/mp4',
              fileExtension: 'mp4',
            });

            return {
              blob: outputBlob,
              url: outputUrl,
              sizeMb,
              duration: totalDuration,
              mimeType: 'video/mp4',
              fileExtension: 'mp4',
            };
          }
        } catch (wcErr: any) {
          if (this.isCancelled) throw wcErr;
          addLog(`Catatan WebCodecs MP4: ${wcErr?.message || 'tidak tersedia'} — beralih ke MediaRecorder.`);
        }
      }

      // 6. Fallback MediaRecorder (bila browser tidak mendukung WebCodecs H.264/AAC)
      addLog(`Menyiapkan Audio Mixer (Narasi WAV A1 + Musik Latar A2)...`, 'mixing_audio');
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx: AudioContext = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const dest = audioCtx.createMediaStreamDestination();

      const audioStats = await this.createAudioMix(
        audioCtx,
        dest,
        slots,
        allAssets,
        findSceneAsset,
        totalDuration,
        project,
        activeAudioSources,
        activeOscillators,
        (msg) => addLog(msg, 'mixing_audio'),
        coverDur
      );

      addLog(
        `Audio siap digabung: ${audioStats.realAudioCount}/${slots.length} rekaman suara asli WAV AI Studio` +
          (audioStats.hasBgm ? ' + Musik Latar.' : '.')
      );

      const canvasStream = canvas.captureStream(fps);
      const combinedTracks: MediaStreamTrack[] = [
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ];
      const combinedStream = new MediaStream(combinedTracks);

      const candidateMimes = [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
      const fileExtension: 'mp4' | 'webm' = mimeType.includes('mp4') ? 'mp4' : 'webm';

      addLog(`Codec Video Fallback: ${mimeType} (${fileExtension.toUpperCase()}) @ ${project.exportSettings?.bitrateMbps || 8} Mbps`, 'rendering');

      const recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: (project.exportSettings?.bitrateMbps || 8) * 1000000,
      });

      const recordedChunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunks.push(e.data);
        }
      };

      this.composeFrameAtTime(ctx, slots, project, 0, width, height, thumbCoverImg, coverDur);

      recorder.start(150);
      const renderClockStart = Date.now();
      let currentFrame = 0;

      addLog(`Memulai komposisi frame video (${totalFrames} frame)...`, 'rendering');

      return await new Promise((resolve, reject) => {
        const stopAudioGraph = () => {
          activeAudioSources.forEach((s) => {
            try {
              s.stop();
            } catch {}
          });
          activeOscillators.forEach((o) => {
            try {
              o.stop();
            } catch {}
          });
          audioCtx.close().catch(() => {});
        };

        const renderNextFrame = () => {
          if (this.isCancelled) {
            try {
              if (recorder.state !== 'inactive') recorder.stop();
            } catch {}
            stopAudioGraph();
            cleanupUrls();
            reject(new Error('Proses render dibatalkan oleh pengguna.'));
            return;
          }

          const currentTime = Math.min(totalDuration, currentFrame / fps);
          const activeSlotIdx = this.composeFrameAtTime(ctx, slots, project, currentTime, width, height, thumbCoverImg, coverDur);

          currentFrame++;
          const elapsedSec = (Date.now() - renderClockStart) / 1000;
          const progressPct = Math.min(99, Math.round((currentFrame / totalFrames) * 100));
          const estimatedTotal = (elapsedSec / Math.max(1, currentFrame)) * totalFrames;
          const remainingSec = Math.max(0, Math.round(estimatedTotal - elapsedSec));

          if (currentFrame % Math.max(1, Math.round(fps / 2)) === 0 || currentFrame === totalFrames) {
            onProgress({
              status: 'rendering',
              currentFrame,
              totalFrames,
              percentage: progressPct,
              fps,
              elapsedSeconds: Math.round(elapsedSec),
              estimatedRemainingSeconds: remainingSec,
              currentSceneIndex: activeSlotIdx + 1,
              logMessages: [...logs],
              mimeType,
              fileExtension,
            });
          }

          if (currentFrame < totalFrames) {
            const targetNextTime = renderClockStart + Math.round((currentFrame * 1000) / fps);
            const delay = Math.max(0, targetNextTime - Date.now());
            setTimeout(renderNextFrame, delay);
          } else {
            addLog(`Seluruh ${totalFrames} frame selesai dikomposisikan. Membungkus berkas ${fileExtension.toUpperCase()}...`, 'encoding');
            onProgress({
              status: 'encoding',
              currentFrame: totalFrames,
              totalFrames,
              percentage: 99,
              fps,
              elapsedSeconds: Math.round(elapsedSec),
              estimatedRemainingSeconds: 1,
              currentSceneIndex: slots.length,
              logMessages: [...logs],
              mimeType,
              fileExtension,
            });

            setTimeout(() => {
              recorder.onstop = () => {
                stopAudioGraph();
                cleanupUrls();

                const outputBlob = new Blob(recordedChunks, { type: mimeType });
                const outputUrl = URL.createObjectURL(outputBlob);
                const sizeMb = Math.round((outputBlob.size / (1024 * 1024)) * 100) / 100;

                addLog(
                  `Render BERHASIL! Ukuran: ${sizeMb} MB | Durasi: ${totalDuration.toFixed(2)}s | Format: ${fileExtension.toUpperCase()}`,
                  'complete'
                );

                onProgress({
                  status: 'complete',
                  currentFrame: totalFrames,
                  totalFrames,
                  percentage: 100,
                  fps,
                  elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
                  estimatedRemainingSeconds: 0,
                  currentSceneIndex: slots.length,
                  logMessages: [...logs],
                  outputBlob,
                  outputUrl,
                  outputSizeMb: sizeMb,
                  finalDurationSeconds: totalDuration,
                  mimeType,
                  fileExtension,
                });

                resolve({
                  blob: outputBlob,
                  url: outputUrl,
                  sizeMb,
                  duration: totalDuration,
                  mimeType,
                  fileExtension,
                });
              };

              try {
                if (recorder.state !== 'inactive') {
                  recorder.stop();
                } else {
                  recorder.onstop?.(new Event('stop'));
                }
              } catch (err) {
                reject(err);
              }
            }, 450);
          }
        };

        renderNextFrame();
      });
    } catch (err) {
      cleanupUrls();
      throw err;
    }
  }

  /**
   * Menggambar satu frame penuh pada waktu `currentTime` termasuk transisi & subtitle
   */
  private composeFrameAtTime(
    ctx: CanvasRenderingContext2D,
    slots: TimelineRenderSlot[],
    project: Project,
    currentTime: number,
    width: number,
    height: number,
    thumbCoverImg: HTMLImageElement | null = null,
    coverDur: number = 0
  ): number {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#08090d';
    ctx.fillRect(0, 0, width, height);

    if (thumbCoverImg && coverDur > 0 && currentTime < coverDur) {
      this.drawSceneVisual(ctx, thumbCoverImg, width, height, 0, 'static', 1);
      return 0;
    }

    if (slots.length === 0) return 0;

    // Cari seluruh slot yang aktif di waktu `currentTime` (bisa 2 slot saat crossfade)
    let activeIdx = 0;
    const overlappingSlots: TimelineRenderSlot[] = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (currentTime >= s.start && currentTime < s.end) {
        overlappingSlots.push(s);
        activeIdx = i;
      }
    }

    const subtitleEvalTime = Math.max(0, currentTime - coverDur);
    const maxSlotEnd = slots.reduce((m, s) => Math.max(m, s.end), 0);
    if (overlappingSlots.length === 0) {
      if (currentTime >= maxSlotEnd) {
        const last = slots[slots.length - 1];
        overlappingSlots.push(last);
        activeIdx = slots.length - 1;
      } else {
        // Sedang di jeda kosong antar kotak adegan hasil geser manual
        const subTrack = project.timeline?.tracks?.find((t) => t.id === 't1' || t.type === 'subtitles');
        const subEnabled =
          Boolean(project.subtitles?.settings?.enabled) &&
          project.exportSettings?.burnSubtitles !== false &&
          !subTrack?.muted;
        if (subEnabled) {
          this.drawSubtitles(ctx, project, subtitleEvalTime, width, height);
        }
        return 0;
      }
    }

    if (overlappingSlots.length >= 2) {
      // Crossfade antar dua adegan nyata
      const prevSlot = overlappingSlots[0];
      const currSlot = overlappingSlots[1];
      const prevProgress = Math.max(0, Math.min(1, (currentTime - prevSlot.start) / prevSlot.dur));
      const currProgress = Math.max(0, Math.min(1, (currentTime - currSlot.start) / currSlot.dur));
      const overlapDur = Math.max(0.05, prevSlot.end - currSlot.start);
      const blendAlpha = Math.max(0, Math.min(1, (currentTime - currSlot.start) / overlapDur));

      this.drawSceneVisual(ctx, prevSlot.img, width, height, prevProgress, prevSlot.scene.motion, 1);
      this.drawSceneVisual(ctx, currSlot.img, width, height, currProgress, currSlot.scene.motion, blendAlpha);
      activeIdx = currSlot.index;
    } else {
      const slot = overlappingSlots[0];
      const sceneTime = Math.max(0, currentTime - slot.start);
      const sceneProgress = Math.max(0, Math.min(1, sceneTime / slot.dur));
      const transDur = slot.transDur || 0.6;

      if (slot.index > 0 && sceneTime < transDur && slot.scene.transition === 'slide-left') {
        const prevSlot = slots[slot.index - 1];
        const prevProgress = Math.max(0, Math.min(1, (currentTime - prevSlot.start) / prevSlot.dur));
        const p = sceneTime / transDur;
        this.drawSceneVisual(ctx, prevSlot.img, width, height, prevProgress, prevSlot.scene.motion, 1, -p * width);
        this.drawSceneVisual(ctx, slot.img, width, height, sceneProgress, slot.scene.motion, 1, (1 - p) * width);
      } else if (slot.index > 0 && sceneTime < transDur && slot.scene.transition === 'slide-right') {
        const prevSlot = slots[slot.index - 1];
        const prevProgress = Math.max(0, Math.min(1, (currentTime - prevSlot.start) / prevSlot.dur));
        const p = sceneTime / transDur;
        this.drawSceneVisual(ctx, prevSlot.img, width, height, prevProgress, prevSlot.scene.motion, 1, p * width);
        this.drawSceneVisual(ctx, slot.img, width, height, sceneProgress, slot.scene.motion, 1, -(1 - p) * width);
      } else {
        this.drawSceneVisual(ctx, slot.img, width, height, sceneProgress, slot.scene.motion, 1);
      }

      if (sceneTime < transDur && slot.scene.transition === 'fade') {
        const fadeProgress = 1 - sceneTime / transDur;
        ctx.fillStyle = `rgba(0,0,0,${fadeProgress})`;
        ctx.fillRect(0, 0, width, height);
      }
    }

    // Subtitle terbakar (jika aktif dan track T1 tidak dibungkam)
    const subTrack = project.timeline?.tracks?.find((t) => t.id === 't1' || t.type === 'subtitles');
    const subEnabled =
      Boolean(project.subtitles?.settings?.enabled) &&
      project.exportSettings?.burnSubtitles !== false &&
      !subTrack?.muted;

    if (subEnabled) {
      this.drawSubtitles(ctx, project, subtitleEvalTime, width, height);
    }

    return activeIdx;
  }

  /**
   * Menggambar gambar dengan rasio cover + animasi kamera Ken Burns tanpa distorsi
   */
  private drawSceneVisual(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    width: number,
    height: number,
    progress: number,
    motion: string,
    alpha: number = 1,
    offsetX: number = 0
  ) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let scale = 1.03;
    let dx = 0;
    const dy = 0;
    const smoothP = Math.max(0, Math.min(1, progress));

    if (motion === 'ken-burns-in') {
      scale = 1.02 + smoothP * 0.1;
    } else if (motion === 'ken-burns-out') {
      scale = 1.12 - smoothP * 0.1;
    } else if (motion === 'pan-left') {
      scale = 1.1;
      dx = (0.5 - smoothP) * (width * 0.045);
    } else if (motion === 'pan-right') {
      scale = 1.1;
      dx = (smoothP - 0.5) * (width * 0.045);
    } else {
      scale = 1.01;
    }

    ctx.beginPath();
    ctx.rect(offsetX, 0, width, height);
    ctx.clip();

    ctx.translate(width / 2 + dx + offsetX, height / 2 + dy);
    ctx.scale(scale, scale);

    const iw = img.naturalWidth || width;
    const ih = img.naturalHeight || height;
    const imgRatio = iw / Math.max(1, ih);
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

    if (iw > 0 && ih > 0) {
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    }
    ctx.restore();
  }

  /**
   * Merender subtitle multi-baris & kata-per-kata bergaya studio ke kanvas video
   */
  private drawSubtitles(
    ctx: CanvasRenderingContext2D,
    project: Project,
    currentTime: number,
    width: number,
    height: number
  ) {
    const subTrack = project.timeline?.tracks?.find((t) => t.id === 't1' || t.type === 'subtitles');
    drawStyledSubtitle(
      ctx,
      project.subtitles,
      width,
      height,
      currentTime,
      Boolean(subTrack?.muted)
    );
  }

  private async decodeAssetToAudioBuffer(
    audioCtx: BaseAudioContext,
    assetObj: any,
    label: string,
    logFn: (msg: string) => void,
    cache?: Map<string, AudioBuffer>
  ): Promise<AudioBuffer | null> {
    if (!assetObj) return null;
    if (cache?.has(assetObj.id)) return cache.get(assetObj.id) || null;
    try {
      let arrBuf: ArrayBuffer | null = null;
      if (assetObj.blob instanceof Blob && assetObj.blob.size > 0) {
        arrBuf = await assetObj.blob.arrayBuffer();
      } else if (typeof assetObj.dataUrl === 'string' && assetObj.dataUrl.length > 0) {
        try {
          const resp = await fetch(assetObj.dataUrl);
          arrBuf = await resp.arrayBuffer();
        } catch {
          const commaIdx = assetObj.dataUrl.indexOf(',');
          if (commaIdx !== -1 && assetObj.dataUrl.slice(0, commaIdx).includes(';base64')) {
            const bin = atob(assetObj.dataUrl.slice(commaIdx + 1));
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            arrBuf = bytes.buffer;
          }
        }
      }
      if (!arrBuf || arrBuf.byteLength < 64) return null;
      const decoded = await audioCtx.decodeAudioData(arrBuf.slice(0));
      cache?.set(assetObj.id, decoded);
      return decoded;
    } catch (err) {
      logFn(`Catatan: Audio ${label} gagal didekode (${(err as Error)?.message || 'format tidak didukung'}).`);
      return null;
    }
  }

  /**
   * Menggabungkan seluruh audio yang diunggah (audio 1 video utuh + audio per adegan) menjadi 1 MP4 utuh
   */
  private async createAudioMix(
    audioCtx: BaseAudioContext,
    dest: AudioNode,
    slots: TimelineRenderSlot[],
    allAssets: any[],
    findSceneAsset: (scene: Scene, mediaType: 'image' | 'audio') => any,
    totalDuration: number,
    project: Project,
    activeAudioSources: AudioBufferSourceNode[],
    activeOscillators: OscillatorNode[],
    logFn: (msg: string) => void,
    introCoverOffset: number = 0
  ): Promise<{ realAudioCount: number; hasBgm: boolean }> {
    const tracks = project.timeline?.tracks || [];
    const a1Track = tracks.find((t) => t.id === 'a1' || t.type === 'narration');
    const a2Track = tracks.find((t) => t.id === 'a2' || t.type === 'music');

    const narrationMuted = Boolean(a1Track?.muted);
    const a1MasterVol = narrationMuted ? 0 : Math.max(0, Math.min(1.5, a1Track?.volume ?? 1.0));

    const bgmTrackMuted = Boolean(a2Track?.muted) || project.exportSettings?.includeMusic === false;
    const globalBgmVol = bgmTrackMuted ? 0 : Math.max(0, Math.min(1, project.bgMusic?.volume ?? 0.25));
    const mixWithSceneMusic = project.bgMusic?.mixWithSceneMusic !== false;

    const decodedCache = new Map<string, AudioBuffer>();
    let realAudioCount = 0;
    const narrationWindows: Array<{ start: number; end: number }> = [];

    // 1. TRACK A1: Audio Suara/Narasi 1 Video Utuh (Global) + Audio Suara Per Adegan
    if (!narrationMuted && a1MasterVol > 0) {
      // 1A) Audio Suara 1 Video Utuh (jika diunggah)
      const globalNarrAsset = project.globalNarration?.assetId
        ? allAssets.find((a) => a.id === project.globalNarration?.assetId)
        : null;
      if (globalNarrAsset) {
        const gVol = a1MasterVol * Math.max(0, Math.min(1.5, project.globalNarration?.volume ?? 1.0));
        if (gVol > 0) {
          const decodedGlobalNarr = await this.decodeAssetToAudioBuffer(
            audioCtx,
            globalNarrAsset,
            `Narasi Utuh (${globalNarrAsset.filename || 'Audio'})`,
            logFn,
            decodedCache
          );
          if (decodedGlobalNarr) {
            const gStartOffset = Math.max(0, project.globalNarration?.startTime ?? 0) + introCoverOffset;
            const tStart = audioCtx.currentTime + gStartOffset;
            const availDur = Math.max(0.1, totalDuration - gStartOffset);
            const gLoop = Boolean(project.globalNarration?.loop);
            const playDur = gLoop ? availDur : Math.min(decodedGlobalNarr.duration, availDur);

            const src = audioCtx.createBufferSource();
            src.buffer = decodedGlobalNarr;
            src.loop = gLoop;

            const gain = audioCtx.createGain();
            gain.gain.setValueAtTime(gVol, tStart);
            if (playDur > 0.2) {
              gain.gain.setValueAtTime(gVol, tStart + playDur - 0.12);
              gain.gain.linearRampToValueAtTime(0.001, tStart + playDur);
            }
            src.connect(gain);
            gain.connect(dest);
            src.start(tStart, 0, playDur);
            activeAudioSources.push(src);
            realAudioCount++;
            narrationWindows.push({ start: gStartOffset, end: gStartOffset + playDur });
            logFn(`Audio 1 Video Utuh diikutsertakan: "${globalNarrAsset.filename}" (${Math.round((project.globalNarration?.volume ?? 1) * 100)}%).`);
          }
        }
      }

      // 1B) Audio Suara Per Adegan (fleksibel: sebagian atau seluruh adegan, bisa digeser bebas & volume mandiri)
      for (const slot of slots) {
        const audioAsset = findSceneAsset(slot.scene, 'audio');
        if (!audioAsset) continue;

        const sceneVol = a1MasterVol * Math.max(0, Math.min(1.5, slot.scene.audioVolume ?? 1.0));
        if (sceneVol <= 0) continue;

        const decodedBuffer = await this.decodeAssetToAudioBuffer(
          audioCtx,
          audioAsset,
          `Adegan #${slot.scene.order}`,
          logFn,
          decodedCache
        );
        if (!decodedBuffer) continue;

        const introDelay = slot.scene.syncMetadata?.introDelay ?? 0.2;
        const absStartSec =
          typeof slot.scene.syncMetadata?.customAudioStart === 'number'
            ? Math.max(0, slot.scene.syncMetadata.customAudioStart) + introCoverOffset
            : slot.start + introDelay;

        if (absStartSec >= totalDuration) continue;

        const startAt = audioCtx.currentTime + absStartSec;
        const remainingTimeline = Math.max(0.1, totalDuration - absStartSec);
        const actualPlayDur = Math.min(decodedBuffer.duration, remainingTimeline);

        const source = audioCtx.createBufferSource();
        source.buffer = decodedBuffer;

        const gain = audioCtx.createGain();
        gain.gain.setValueAtTime(sceneVol, startAt);
        if (decodedBuffer.duration > remainingTimeline && actualPlayDur > 0.2) {
          gain.gain.setValueAtTime(sceneVol, Math.max(startAt, startAt + actualPlayDur - 0.12));
          gain.gain.linearRampToValueAtTime(0.001, startAt + actualPlayDur);
        }

        source.connect(gain);
        gain.connect(dest);
        source.start(startAt, 0, actualPlayDur);
        activeAudioSources.push(source);
        realAudioCount++;
        narrationWindows.push({ start: absStartSec, end: absStartSec + actualPlayDur });
      }
    }

    // Fallback jendela ducking dari slot jika hanya mengandalkan estimasi durasi
    if (narrationWindows.length === 0 && !narrationMuted && a1MasterVol > 0) {
      for (const slot of slots) {
        if (slot.scene.actualAudioDuration && slot.scene.actualAudioDuration > 0) {
          const st =
            typeof slot.scene.syncMetadata?.customAudioStart === 'number'
              ? Math.max(0, slot.scene.syncMetadata.customAudioStart)
              : slot.start + (slot.scene.syncMetadata?.introDelay ?? 0.2);
          narrationWindows.push({ start: st, end: st + slot.scene.actualAudioDuration });
        }
      }
    }

    // 2. TRACK A2: Musik/Audio Latar (Musik Per Adegan + Musik 1 Video Utuh bisa digabung jadi satu)
    let hasBgm = false;
    if (!bgmTrackMuted) {
      const duckSetting = Math.max(0, Math.min(0.85, project.bgMusic?.ducking ?? 0.35));
      const duckRatio = Math.max(0.15, 1 - duckSetting);

      // 2A) Musik / Audio Khusus Per Adegan (sebagian atau semua, posisi start/durasi & volume mandiri)
      const perSceneBgmWindows: Array<{ start: number; end: number }> = [];
      for (const slot of slots) {
        const scBgmId = slot.scene.bgMusicAssetId;
        if (!scBgmId) continue;
        const scBgmAsset = allAssets.find((a) => a.id === scBgmId);
        const decoded = await this.decodeAssetToAudioBuffer(
          audioCtx,
          scBgmAsset,
          `Musik Adegan #${slot.scene.order}`,
          logFn,
          decodedCache
        );
        if (!decoded) continue;

        const scBaseVol = Math.max(0, Math.min(1, slot.scene.bgMusicVolume ?? 0.35));
        if (scBaseVol <= 0) continue;

        const scStartSec =
          typeof slot.scene.bgMusicStartTime === 'number'
            ? Math.max(0, slot.scene.bgMusicStartTime) + introCoverOffset
            : slot.start;
        const scDurSec =
          typeof slot.scene.bgMusicDuration === 'number'
            ? Math.max(0.3, slot.scene.bgMusicDuration)
            : slot.dur;
        if (scStartSec >= totalDuration) continue;

        const scEndSec = Math.min(totalDuration, scStartSec + scDurSec);
        const actualDur = Math.max(0.1, scEndSec - scStartSec);

        const normVol = scBaseVol * 0.75;
        const duckedVol = normVol * duckRatio;
        const scGain = audioCtx.createGain();
        const tBase = audioCtx.currentTime;
        const startAt = tBase + scStartSec;
        const endAt = tBase + scEndSec;

        scGain.gain.setValueAtTime(0.0001, startAt);
        scGain.gain.linearRampToValueAtTime(normVol, Math.min(endAt, startAt + 0.06));

        for (const win of narrationWindows) {
          const ovStart = Math.max(scStartSec, win.start);
          const ovEnd = Math.min(scEndSec, win.end);
          if (ovEnd > ovStart + 0.08) {
            scGain.gain.setValueAtTime(normVol, Math.max(startAt + 0.06, tBase + ovStart - 0.1));
            scGain.gain.linearRampToValueAtTime(duckedVol, Math.min(endAt, tBase + ovStart + 0.1));
            scGain.gain.setValueAtTime(duckedVol, Math.max(tBase + ovStart + 0.1, tBase + ovEnd - 0.05));
            scGain.gain.linearRampToValueAtTime(normVol, Math.min(endAt, tBase + ovEnd + 0.2));
          }
        }

        const fadeOutStart = Math.max(startAt + 0.05, endAt - 0.08);
        scGain.gain.setValueAtTime(normVol, fadeOutStart);
        scGain.gain.linearRampToValueAtTime(0.0001, endAt);
        scGain.connect(dest);

        const scSrc = audioCtx.createBufferSource();
        scSrc.buffer = decoded;
        scSrc.loop = true; // Auto-ulang jika lagu lebih pendek dari durasi klip adegan
        scSrc.connect(scGain);
        scSrc.start(startAt, 0, actualDur);
        activeAudioSources.push(scSrc);
        perSceneBgmWindows.push({ start: scStartSec, end: scEndSec });
        hasBgm = true;
        logFn(`Musik Adegan #${slot.scene.order} digabung (${scStartSec.toFixed(1)}d–${scEndSec.toFixed(1)}d, Vol ${Math.round(scBaseVol * 100)}%).`);
      }

      // 2B) Musik Latar 1 Video Utuh (Global) — bisa digabung dengan musik adegan atau meredup saat musik adegan aktif
      if (globalBgmVol > 0) {
        const globalBgmAsset = project.bgMusic?.assetId
          ? allAssets.find((a) => a.id === project.bgMusic?.assetId)
          : allAssets.find((a) => a.type === 'music' && !a.sceneId);

        const decodedGlobal = await this.decodeAssetToAudioBuffer(
          audioCtx,
          globalBgmAsset,
          `Musik Video Utuh`,
          logFn,
          decodedCache
        );
        if (decodedGlobal) {
          const bgGain = audioCtx.createGain();
          const bgNormVol = globalBgmVol * 0.75;
          const duckedVol = bgNormVol * duckRatio;
          const t0 = audioCtx.currentTime;
          const tEnd = t0 + totalDuration;
          const fadeInDur = Math.min(totalDuration * 0.15, Math.max(0.05, project.bgMusic?.fadeIn ?? 0.3));
          const fadeOutDur = Math.min(totalDuration * 0.15, Math.max(0.08, Math.min(0.4, project.bgMusic?.fadeOut ?? 0.25)));

          bgGain.gain.setValueAtTime(0.0001, t0);
          bgGain.gain.linearRampToValueAtTime(bgNormVol, Math.min(tEnd, t0 + fadeInDur));

          // Ducking terhadap suara narasi
          if (!narrationMuted && a1MasterVol > 0) {
            for (const win of narrationWindows) {
              const sT = t0 + Math.max(0, win.start);
              const eT = Math.min(tEnd, t0 + win.end);
              if (eT > sT + 0.1) {
                bgGain.gain.setValueAtTime(bgNormVol, Math.max(t0 + fadeInDur, sT - 0.12));
                bgGain.gain.linearRampToValueAtTime(duckedVol, Math.min(tEnd, sT + 0.12));
                bgGain.gain.setValueAtTime(duckedVol, Math.max(sT + 0.12, eT));
                bgGain.gain.linearRampToValueAtTime(bgNormVol, Math.min(tEnd, eT + 0.35));
              }
            }
          }

          // Jika user memilih mode "Gantikan Musik Utuh saat Ada Lagu Adegan", redam musik utuh di jendela tersebut
          if (!mixWithSceneMusic) {
            for (const pWin of perSceneBgmWindows) {
              const sT = t0 + pWin.start;
              const eT = Math.min(tEnd, t0 + pWin.end);
              if (eT > sT + 0.05) {
                bgGain.gain.setValueAtTime(bgNormVol, Math.max(t0, sT - 0.08));
                bgGain.gain.linearRampToValueAtTime(0.0001, Math.min(tEnd, sT + 0.04));
                bgGain.gain.setValueAtTime(0.0001, Math.max(sT + 0.04, eT - 0.04));
                bgGain.gain.linearRampToValueAtTime(bgNormVol, Math.min(tEnd, eT + 0.1));
              }
            }
          }

          bgGain.gain.setValueAtTime(bgNormVol, Math.max(t0 + fadeInDur, tEnd - fadeOutDur));
          bgGain.gain.linearRampToValueAtTime(0.0001, tEnd);
          bgGain.connect(dest);

          const bgSrc = audioCtx.createBufferSource();
          bgSrc.buffer = decodedGlobal;
          bgSrc.loop = project.bgMusic?.loop !== false;
          bgSrc.connect(bgGain);
          bgSrc.start(t0, 0, totalDuration);
          activeAudioSources.push(bgSrc);
          hasBgm = true;
          logFn(
            `Musik 1 Video Utuh diikutsertakan (${mixWithSceneMusic ? 'digabung dengan audio per adegan' : 'otomatis meredup saat musik adegan aktif'}).`
          );
        }
      }
    }

      // 3. TRACK A3: Efek Suara & Audio Tambahan Fleksibel (SFX / Latar Bebas Posisi)
      const a3Track = tracks.find((t) => t.id === 'a3' || t.type === 'sfx');
      let hasA3 = false;
      if (a3Track && !a3Track.muted && (a3Track.clips || []).length > 0) {
        const a3MasterVol = Math.max(0, Math.min(1.5, a3Track.volume ?? 0.85));
        if (a3MasterVol > 0) {
          for (const clip of a3Track.clips) {
            if (!clip.assetId) continue;
            const a3Asset = allAssets.find((a) => a.id === clip.assetId);
            const decodedA3 = await this.decodeAssetToAudioBuffer(
              audioCtx,
              a3Asset,
              `Efek/Audio A3 (${clip.title})`,
              logFn,
              decodedCache
            );
            if (!decodedA3) continue;

            const clipStart = Math.max(0, clip.startTime || 0) + introCoverOffset;
            if (clipStart >= totalDuration) continue;

            const clipVol = Math.max(0, Math.min(1.5, a3MasterVol * (clip.volume ?? 1.0)));
            if (clipVol <= 0) continue;

            const reqDur = Math.max(0.1, clip.duration || decodedA3.duration);
            const availDur = Math.min(reqDur, Math.max(0.1, totalDuration - clipStart));
            const shouldLoop = Boolean(clip.loop);
            const playDur = shouldLoop ? availDur : Math.min(decodedA3.duration, availDur);

            const tStart = audioCtx.currentTime + clipStart;
            const tEnd = tStart + playDur;
            const a3Gain = audioCtx.createGain();
            a3Gain.gain.setValueAtTime(0.0001, tStart);
            a3Gain.gain.linearRampToValueAtTime(clipVol, Math.min(tEnd, tStart + 0.02));
            if (playDur > 0.1) {
              a3Gain.gain.setValueAtTime(clipVol, Math.max(tStart + 0.02, tEnd - 0.05));
              a3Gain.gain.linearRampToValueAtTime(0.0001, tEnd);
            }
            a3Gain.connect(dest);

            const a3Src = audioCtx.createBufferSource();
            a3Src.buffer = decodedA3;
            a3Src.loop = shouldLoop;
            a3Src.connect(a3Gain);
            a3Src.start(tStart, 0, playDur);
            activeAudioSources.push(a3Src);
            hasA3 = true;
            realAudioCount++;
            logFn(`Track A3 "${clip.title}" digabung (${clipStart.toFixed(1)}d–${(clipStart + playDur).toFixed(1)}d, Vol ${Math.round((clip.volume ?? 1) * 100)}%).`);
          }
        }
      }

    if (realAudioCount === 0 && !hasBgm && !hasA3) {
      // Pastikan jalur audio tetap valid jika belum ada audio/musik sama sekali
      const silentGain = audioCtx.createGain();
      silentGain.gain.setValueAtTime(0.00001, audioCtx.currentTime);
      const silentOsc = audioCtx.createOscillator();
      silentOsc.connect(silentGain);
      silentGain.connect(dest);
      silentOsc.start();
      silentOsc.stop(audioCtx.currentTime + totalDuration);
      activeOscillators.push(silentOsc);
    }

    return { realAudioCount, hasBgm: hasBgm || hasA3 };
  }

  private generateFallbackSvg(scene: Scene, width: number, height: number): string {
    const palette = [
      ['#0f172a', '#1e1b4b', '#4338ca', '#a855f7'],
      ['#022c22', '#064e3b', '#059669', '#34d399'],
      ['#1c1917', '#451a03', '#b45309', '#fbbf24'],
      ['#18181b', '#3b0764', '#701a75', '#e879f9'],
    ];
    const c = palette[(scene.order - 1) % palette.length];
    const safeTitle = String(scene.title || '').replace(/[<>&]/g, '');
    const safePrompt = String(scene.imagePrompt || '').replace(/[<>&]/g, '');

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
      <defs>
        <radialGradient id="vignette" cx="50%" cy="50%" r="70%">
          <stop offset="0%" stop-color="${c[1]}" />
          <stop offset="60%" stop-color="${c[0]}" />
          <stop offset="100%" stop-color="#050608" />
        </radialGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#vignette)" />
      <rect x="40" y="40" width="${width - 80}" height="${height - 80}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="2" />
      <text x="80" y="120" fill="${c[3]}" font-family="sans-serif" font-weight="800" font-size="28" letter-spacing="3">ADEGAN ${String(scene.order).padStart(2, '0')}</text>
      <text x="80" y="180" fill="#ffffff" font-family="sans-serif" font-weight="700" font-size="44">${safeTitle}</text>
      <foreignObject x="80" y="240" width="${width - 160}" height="${height - 380}">
        <div xmlns="http://www.w3.org/1999/xhtml" style="color: #cbd5e1; font-family: sans-serif; font-size: 24px; line-height: 1.6; background: rgba(0,0,0,0.45); padding: 32px; border-radius: 12px; border-left: 5px solid ${c[2]};">
          <div style="font-size: 16px; font-weight: bold; color: ${c[3]}; margin-bottom: 8px; text-transform: uppercase;">Visual Adegan (Belum Ada Gambar Flow)</div>
          ${safePrompt}
        </div>
      </foreignObject>
    </svg>`;
  }
}

export const videoRenderEngine = new VideoRenderEngine();
