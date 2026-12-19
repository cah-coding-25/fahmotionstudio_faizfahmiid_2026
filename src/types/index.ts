/**
 * FAH AI Video Studio - Core Data Model & Types
 */

export type AspectRatio = '16:9' | '9:16' | '1:1' | 'custom';
export type Resolution = '720p' | '1080p' | '4k';
export type FPS = 24 | 30 | 60;

export type JobStatus = 
  | 'idle' 
  | 'queued' 
  | 'processing' 
  | 'downloading' 
  | 'validating' 
  | 'synchronizing' 
  | 'complete' 
  | 'failed' 
  | 'paused' 
  | 'needs_user_action';

export type TransitionType = 
  | 'none' 
  | 'fade' 
  | 'crossfade' 
  | 'slide-left' 
  | 'slide-right' 
  | 'zoom-in' 
  | 'blur';

export type MotionType = 
  | 'static' 
  | 'ken-burns-in' 
  | 'ken-burns-out' 
  | 'pan-left' 
  | 'pan-right';

export interface ManuscriptSection {
  id: string;
  title: string;
  type: 'intro' | 'hook' | 'main' | 'argument' | 'conclusion' | 'cta' | 'custom';
  content: string;
  order: number;
}

export interface ManuscriptHistoryEntry {
  id: string;
  timestamp: string;
  title: string;
  content: string;
  wordCount: number;
}

export interface ManuscriptData {
  documentTitle: string;
  content: string;
  sections: ManuscriptSection[];
  wordCount: number;
  characterCount: number;
  estimatedDurationSeconds: number;
  lastSavedAt: string;
  history: ManuscriptHistoryEntry[];
}

export interface SyncMetadata {
  audioStart: number;
  audioEnd: number;
  imageDisplayDuration: number;
  introDelay: number;
  holdEnding: number;
  customStartTime?: number;
  customAudioStart?: number;
}

export interface Scene {
  id: string;
  projectId: string;
  order: number;
  title: string;
  imagePrompt: string;
  narration: string;
  targetDuration: number; // in seconds
  actualAudioDuration: number | null; // detected from generated/imported audio
  imageAssetId?: string;
  audioAssetId?: string;
  audioVolume?: number; // 0 to 1.5
  bgMusicAssetId?: string;
  bgMusicTitle?: string;
  bgMusicVolume?: number;
  bgMusicStartTime?: number;
  bgMusicDuration?: number;
  imageStatus: JobStatus;
  audioStatus: JobStatus;
  syncStatus: 'waiting' | 'in_sync' | 'needs_adjustment';
  transition: TransitionType;
  transitionDuration: number;
  motion: MotionType;
  isLocked: boolean;
  syncMetadata: SyncMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  projectId: string;
  sceneId?: string;
  type: 'image' | 'audio' | 'music' | 'sfx' | 'video';
  filename: string;
  mimeType: string;
  fileSize: number;
  duration?: number; // seconds for audio/video
  width?: number;
  height?: number;
  blob?: Blob;
  dataUrl?: string;
  validationStatus: 'valid' | 'invalid' | 'unchecked';
  validationError?: string;
  createdAt: string;
}

export interface GenerationJob {
  id: string;
  projectId: string;
  sceneId: string;
  type: 'image' | 'audio';
  status: JobStatus;
  progress: number;
  retryCount: number;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

export interface TimelineClip {
  id: string;
  trackId: string;
  sceneId?: string;
  assetId?: string;
  title: string;
  startTime: number; // seconds
  duration: number; // seconds
  type: 'image' | 'audio' | 'music' | 'sfx' | 'subtitle';
  volume?: number;
  loop?: boolean;
  transitionIn?: TransitionType;
  transitionOut?: TransitionType;
  motion?: MotionType;
}

export interface TimelineTrack {
  id: string;
  name: string;
  type: 'video' | 'overlay' | 'narration' | 'music' | 'sfx' | 'subtitles';
  label: string; // e.g. V1, V2, A1, A2, A3, T1
  muted: boolean;
  volume: number; // 0 to 1
  clips: TimelineClip[];
}

export type SubtitleStylePreset = 'viral' | 'karaoke' | 'minimal' | 'neon' | 'clean';
export type SubtitleWordSyncMode = 'line' | 'bubble-progressive' | 'bubble-single';
export type SubtitleWhisperModel =
  | 'Xenova/whisper-tiny'
  | 'Xenova/whisper-base'
  | 'Xenova/whisper-small';
export type SubtitleWordsPerLinePreset = '1-3' | '4-5' | 'custom';

export interface SubtitleWord {
  id: string;
  sceneId?: string;
  text: string;
  start: number;
  end: number;
  index: number;
  segmentId?: string;
  confidence?: number;
}

export interface SubtitleCue {
  id: string;
  sceneId?: string;
  segmentId?: string;
  startTime: number;
  endTime: number;
  text: string;
  words?: SubtitleWord[];
}

export interface CorrectionRule {
  id: string;
  wrong: string;
  right: string;
  enabled: boolean;
}

export interface SubtitleSettings {
  enabled: boolean;
  fontFamily: string;
  fontSize: number;
  fontWeight?: '500' | '600' | '700' | '800' | '900';
  color: string;
  activeWordColor?: string;
  accentColor?: string;
  outlineColor: string;
  outlineWidth: number;
  bgColor: string;
  bgOpacity: number;
  position: 'bottom' | 'middle' | 'top';
  horizontalOffset?: number; // -35 to +35 (%)
  verticalOffset?: number; // 8 to 92 (%)
  wordSpacing?: number; // px
  shadowBlur?: number; // px
  shadowColor?: string;
  animation: 'none' | 'fade' | 'pop' | 'typewriter';
  wordSyncMode?: SubtitleWordSyncMode;
  stylePreset?: SubtitleStylePreset;
  whisperModel?: SubtitleWhisperModel;
  language?: string;
  globalTimeShift?: number;
  wordsPerLinePreset?: SubtitleWordsPerLinePreset;
  maxWordsPerLine?: number;
  maxCharsPerLine?: number;
  maxCueDuration?: number;
  minCueGap?: number;
  pauseThreshold?: number;
}

export interface SubtitleProjectSnapshot {
  id: string;
  projectId: string;
  name: string;
  sourceType: 'timeline' | 'file';
  sourceFileName?: string;
  durationSeconds: number;
  settings: SubtitleSettings;
  cues: SubtitleCue[];
  words: SubtitleWord[];
  correctionRulesText: string;
  updatedAt: string;
  createdAt: string;
}

export interface BackgroundMusicSettings {
  assetId?: string;
  title?: string;
  volume: number;
  ducking: number; // reduction percentage during narration, e.g. 0.3 = reduce to 30%
  fadeIn: number;
  fadeOut: number;
  loop: boolean;
  mixWithSceneMusic?: boolean;
}

export interface GlobalNarrationSettings {
  assetId?: string;
  title?: string;
  volume: number; // 0 to 1.5
  startTime?: number;
  duration?: number;
  loop?: boolean;
}

export interface ExportSettings {
  format: 'mp4';
  codec: 'h264';
  audioCodec: 'aac';
  resolution: Resolution;
  fps: FPS;
  bitrateMbps: number;
  burnSubtitles: boolean;
  includeMusic: boolean;
}

export interface ThumbnailSettings {
  assetId?: string;
  filename?: string;
  width?: number;
  height?: number;
  includeAsIntro?: boolean;
  introDuration?: number;
  updatedAt?: string;
}

export type AudioProductionStrategy = 'batch-whisper' | 'per-scene';
export type QueueTargetMode = 'both' | 'images-only' | 'audio-only';

export interface ProductionSessionSettings {
  sessionLimitEnabled: boolean; // false = Unlimited (all scenes), true = Custom limit per session
  scenesPerSession: number; // custom integer >= 1
  audioStrategy?: AudioProductionStrategy; // 'batch-whisper' = gabung <=1500 kar + Whisper auto-potong paralel dengan gambar Flow; 'per-scene' = audio & gambar saling tunggu per adegan
  queueTargetMode?: QueueTargetMode; // 'both' | 'images-only' | 'audio-only'
  batchNarrationFormat?: 'paragraph' | 'lines';
  whisperModel?: SubtitleWhisperModel;
  whisperLanguage?: string;
}

export interface Project {
  id: string;
  title: string;
  description: string;
  aspectRatio: AspectRatio;
  resolution: Resolution;
  fps: FPS;
  createdAt: string;
  updatedAt: string;
  manuscript: ManuscriptData;
  scenes: Scene[];
  timeline: {
    tracks: TimelineTrack[];
    playhead: number;
    zoom: number;
    snapToGrid: boolean;
  };
  subtitles: {
    settings: SubtitleSettings;
    cues: SubtitleCue[];
  };
  bgMusic: BackgroundMusicSettings;
  globalNarration?: GlobalNarrationSettings;
  thumbnail?: ThumbnailSettings;
  productionSettings?: ProductionSessionSettings;
  exportSettings: ExportSettings;
}

export interface ExtensionFolders {
  imageFolder: string;
  audioFolder: string;
}

export interface ExtensionStatus {
  installed: boolean;
  connected: boolean;
  version: string;
  flowReady: boolean;
  aiStudioReady: boolean;
  downloadPermission: boolean;
  automationEnabled?: boolean;
  flowResolution?: '1K' | '2K';
  folders?: ExtensionFolders;
  activeJob?: string;
  activeScene?: string;
  lastPing: number;
}
