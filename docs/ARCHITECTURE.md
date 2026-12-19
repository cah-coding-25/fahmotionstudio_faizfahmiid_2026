# FAH AI VIDEO STUDIO — SYSTEM ARCHITECTURE

## Overview
**FAH AI VIDEO STUDIO** is an integrated AI-assisted sequential video production platform built around the core paradigm:
```
ONE MANUSCRIPT → MULTIPLE SCENES → PARALLEL IMAGE & AUDIO GENERATION → WAVEFORM SYNCHRONIZATION → MULTI-TRACK TIMELINE → MP4 RENDER
```

## System Components

### 1. FAH Studio (Main Web Application)
- **Framework**: React 19 + TypeScript + Vite + Tailwind CSS v4.
- **Storage Layer**: Native browser `IndexedDB` (`fah_ai_video_studio_db`) storing full project trees, scenes, and binary media blobs (images, audio narration, background music, rendered MP4s). LocalStorage is strictly reserved for non-binary preferences.
- **14 Production Modules**:
  1. `Dashboard` — Project KPI metrics, workflow progress, and extension connectivity.
  2. `My Projects` — Multi-project management with duplication and JSON archive import/export.
  3. `Manuscript Editor` — Full rich text editor, word & char counts, speech rate calculation, find/replace, and the **"Convert Manuscript to Storyboard"** engine.
  4. `Storyboard & Scene Builder` — Scene CRUD with superprompt and narration transcript isolation, motion controls (Ken Burns, Pan), and lock states.
  5. `AI Image Production (Flow)` — Google Flow prompt management, aspect ratio framing (16:9, 9:16, 1:1), and style enhancers.
  6. `AI Voice Production (AI Studio)` — Google AI Studio TTS management, persona selection, and duration measurement.
  7. `Production Queue` — Real-time state machine (`IDLE`, `QUEUED`, `PROCESSING`, `DOWNLOADING`, `VALIDATING`, `SYNCHRONIZING`, `COMPLETE`, `FAILED`).
  8. `Asset Library` — Binary media repository with size auditing and validation.
  9. `Synchronization Studio` — Waveform envelope visualizer, intro delay, ending hold, transition duration, and audio duration detector.
  10. `Video Timeline Editor` — Multi-track NLE (V1, V2, A1, A2, A3, T1), playhead scrubbing, zoom, track muting, and real-time canvas preview.
  11. `Subtitle Studio` — Auto-sync captions from narration, typography styling, and `.srt` file export.
  12. `Export Center` — High-bitrate MP4 video rendering engine, resolution profiles (720p, 1080p, 4K), frame-by-frame compositing, and MP4 download.
  13. `Extension Manager` — Manifest V3 connection status, 1-click ZIP download, diagnostics, and handshake tester.
  14. `Settings` — Global aspect ratios, audio ducking level, and persistence quotas.

### 2. FAH Connector (Chrome Extension Manifest V3)
- Background service worker tracking `https://flow.google/*` and `https://aistudio.google.com/*` tabs.
- `bridge.js` injected into the studio for secure `postMessage` relay to `chrome.runtime`.
- Configurable DOM selectors, retry logic, and download detection.

### 3. FAH Video Render Engine
- High-performance canvas-based compositing with Web Audio API mixer.
- Synthesizes speech narration (A1) + background music (A2) with automatic speech ducking.
- Applies Ken Burns camera motion and transitions (fade, crossfade, zoom).
- Burns in typography subtitles with outline and background boxes.
- Exports true playable MP4 video files.
