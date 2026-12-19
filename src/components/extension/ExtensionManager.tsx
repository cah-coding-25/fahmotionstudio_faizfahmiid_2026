import React, { useState, useEffect } from 'react';
import { ExtensionStatus } from '../../types';
import {
  Download,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Code2,
  Folder,
  FolderCheck,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  Link2,
  FolderSync,
  ExternalLink,
} from 'lucide-react';
import { extensionBridge } from '../../services/extensionBridge';
import { folderSyncService, FolderSyncStatus } from '../../services/folderSyncService';

interface ExtensionManagerProps {
  extensionStatus: ExtensionStatus;
  onRefreshStatus: () => void;
}

export const ExtensionManager: React.FC<ExtensionManagerProps> = ({
  extensionStatus,
  onRefreshStatus,
}) => {
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [selectedFileCode, setSelectedFileCode] = useState<string>('manifest.json');
  const [showCodeInspector, setShowCodeInspector] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [imageFolder, setImageFolder] = useState<string>(
    extensionStatus.folders?.imageFolder || 'fah-motionforge-v1.4.0/FAH_Studio/gambar'
  );
  const [audioFolder, setAudioFolder] = useState<string>(
    extensionStatus.folders?.audioFolder || 'fah-motionforge-v1.4.0/FAH_Studio/audio'
  );
  const [automationEnabled, setAutomationEnabled] = useState<boolean>(
    extensionStatus.automationEnabled !== undefined ? extensionStatus.automationEnabled : true
  );
  const [flowResolution, setFlowResolution] = useState<'1K' | '2K'>(
    extensionStatus.flowResolution === '2K' ? '2K' : '1K'
  );
  const [folderSyncStatus, setFolderSyncStatus] = useState<FolderSyncStatus>(
    folderSyncService.getStatus()
  );

  const currentWebsiteUrl = typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    const unsub = folderSyncService.subscribe((st) => setFolderSyncStatus(st));
    return unsub;
  }, []);

  useEffect(() => {
    if (extensionStatus.folders) {
      if (extensionStatus.folders.imageFolder) setImageFolder(extensionStatus.folders.imageFolder);
      if (extensionStatus.folders.audioFolder) setAudioFolder(extensionStatus.folders.audioFolder);
    }
    if (extensionStatus.automationEnabled !== undefined) {
      setAutomationEnabled(extensionStatus.automationEnabled);
    }
    if (extensionStatus.flowResolution) {
      setFlowResolution(extensionStatus.flowResolution === '2K' ? '2K' : '1K');
    }
  }, [extensionStatus.folders, extensionStatus.automationEnabled, extensionStatus.flowResolution]);

  const showTempNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3500);
  };

  const handleCopyWebsiteUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentWebsiteUrl);
      showTempNotice('Tautan website disalin. Tempel di kolom "Link Website Studio" di popup ekstensi jika perlu.');
    } catch {
      showTempNotice(`Salin tautan berikut: ${currentWebsiteUrl}`);
    }
  };

  const handleToggleAutomation = (enabled: boolean) => {
    setAutomationEnabled(enabled);
    extensionBridge.setAutomationEnabled(enabled);
    showTempNotice(`Sakelar otomasi ${enabled ? 'diaktifkan' : 'dimatikan'}.`);
  };

  const handleChangeFlowResolution = (res: '1K' | '2K') => {
    setFlowResolution(res);
    extensionBridge.setFlowResolution(res);
    showTempNotice(`Resolusi unduhan Google Flow diatur ke ${res}.`);
  };

  const handleSaveFolders = () => {
    const img = imageFolder.trim() || 'fah-motionforge-v1.4.0/FAH_Studio/gambar';
    const aud = audioFolder.trim() || 'fah-motionforge-v1.4.0/FAH_Studio/audio';
    extensionBridge.setFolders(img, aud);
    showTempNotice('Folder default ekstensi disimpan dan disinkronkan ke FAH_Studio di dalam folder ekstensi.');
  };

  const handleResetFolders = () => {
    setImageFolder('fah-motionforge-v1.4.0/FAH_Studio/gambar');
    setAudioFolder('fah-motionforge-v1.4.0/FAH_Studio/audio');
    extensionBridge.setFolders('fah-motionforge-v1.4.0/FAH_Studio/gambar', 'fah-motionforge-v1.4.0/FAH_Studio/audio');
    showTempNotice('Folder dikembalikan ke folder FAH_Studio di dalam paket ekstensi.');
  };

  const handleDownloadZip = async () => {
    setIsDownloadingZip(true);
    try {
      await extensionBridge.downloadExtensionZip();
      showTempNotice('Paket fah-motionforge-v1.4.0.zip berhasil diunduh (berisi folder FAH_Studio/audio & FAH_Studio/gambar).');
    } catch (e: any) {
      showTempNotice(`Gagal membuat ZIP: ${e.message}`);
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const handleTestPing = async () => {
    const res = await extensionBridge.ping();
    onRefreshStatus();
    showTempNotice(
      res.connected
        ? `Terhubung real-time v${res.version || '1.4.0'} · Flow: ${res.flowReady ? 'Terbuka' : 'Belum'} · AI Studio: ${res.aiStudioReady ? 'Terbuka' : 'Belum'}`
        : 'Ekstensi belum merespons. Muat ulang ekstensi di chrome://extensions lalu klik "Hubungkan Link" di popup.'
    );
  };

  const extensionFiles: Record<string, string> = {
    'manifest.json': `{
  "manifest_version": 3,
  "name": "FAH MotionForge",
  "version": "1.4.0",
  "icons": { "16": "icons/icon16.png", "48": "icons/icon48.png", "128": "icons/icon128.png" },
  "permissions": ["downloads", "tabs", "storage", "activeTab", "scripting", "debugger", "sidePanel"],
  "side_panel": { "default_path": "sidepanel.html" },
  "content_scripts": [
    { "matches": ["<all_urls>"], "js": ["bridge.js"], "all_frames": true }
  ]
}`,
    'sidepanel.js': `// Chrome Native Side Panel v1.4.0:
// - Berjalan di luar DOM Google Flow / AI Studio (zero modifikasi halaman)
// - Mendukung tautan langsung FileSystemDirectoryHandle ke FAH_Studio`,
    'bridge.js': `// Real-Time Two-Way Chrome Port Bridge v1.4.0:
// - Aktif HANYA di tab Website FAH MotionForge (tidak menyentuh DOM Google)
// - Menjaga Port real-time ke background.js dengan auto-reconnect`,
    'background.js': `// Service Worker v1.4.0:
// - Hover, ketik & klik alami berbasis koordinat viewport CDP + deteksi paket (N) otomatis
// - Arahkan unduhan sinkron ke FAH_Studio/audio & gambar + deteksi HTTP 429 kuota AI Studio`,
    'content_aistudio.js': `// Google AI Studio TTS & Quota Guard v1.4.0:
// Tempel narasi -> Run -> Unduh WAV asli ke FAH_Studio/audio & hentikan antrean aman bila kuota habis`,
    'content_flow.js': `// Google Flow Stealth Adapter v1.4.0:
// Zero modifikasi DOM/atribut -> ketik prompt -> tunggu gambar -> Download 1K/2K ke FAH_Studio/gambar`,
    'FAH_Studio/': `fah-motionforge-v1.4.0/FAH_Studio/
├── audio/   (Aturan ketat: hanya .wav valid -> unggah otomatis ke Website)
└── gambar/  (Aturan ketat: hanya .png/.jpg/.webp valid -> sinkron durasi audio)`,
  };

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b-2 border-slate-700 light:border-[#0d0f17]">
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/Glossy_Gradient_Play_Ribbon_Icon_e3277752.png"
            alt="Logo Ekstensi FAH MotionForge"
            className="w-11 h-11 rounded-lg object-cover border-2 border-cyan-400 light:border-[#0d0f17] shadow-[3px_3px_0px_#00e5ff] light:shadow-[3px_3px_0px_#0d0f17] shrink-0"
          />
          <div>
            <h1 className="nb-display text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
              <span>Ekstensi FAH MotionForge</span>
              <span className="nb-fill-yellow text-[11px] font-mono font-extrabold px-2 py-0.5 rounded border-2">
                v1.4.0
              </span>
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5 font-medium">
              Penghubung real-time dua arah website FAH MotionForge dengan Google AI Studio TTS &amp; Google Flow.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={handleTestPing}
            className="nb-btn nb-fill-cyan flex items-center gap-1.5 px-3 py-2 text-xs font-extrabold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Tes Koneksi</span>
          </button>

          <button
            onClick={handleDownloadZip}
            disabled={isDownloadingZip}
            className="fah-rgb-btn flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-white text-xs font-extrabold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isDownloadingZip ? 'Mengemas...' : 'Unduh Ekstensi (.ZIP)'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="nb-card-lime px-3.5 py-2.5 bg-emerald-950/40 text-lime-300 light:text-emerald-800 text-xs font-bold flex items-center gap-2">
          <CheckCheck className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Tautan Website untuk Koneksi Link di Ekstensi */}
      <div className="p-4 rounded-xl bg-[#10121b] border border-[#1d202e] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-purple-400" />
            <span>Link Website Studio (Koneksi Ekstensi)</span>
          </div>
          <div className="text-[11px] text-zinc-400 mt-0.5 font-mono truncate">
            {currentWebsiteUrl}
          </div>
        </div>
        <button
          onClick={handleCopyWebsiteUrl}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161824] hover:bg-[#1e2130] text-zinc-200 text-xs font-medium border border-[#272b3d] shrink-0 self-start sm:self-auto"
        >
          <Copy className="w-3.5 h-3.5 text-purple-400" />
          <span>Salin Link</span>
        </button>
      </div>

      {/* 4 Status Koneksi */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="text-zinc-500 mb-1">Status Ekstensi</div>
          {extensionStatus.installed ? (
            <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" /> Terpasang
            </div>
          ) : (
            <div className="font-semibold text-amber-400 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" /> Belum Dimuat
            </div>
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="text-zinc-500 mb-1">Koneksi Real-Time</div>
          {extensionStatus.connected ? (
            <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" /> Terhubung
            </div>
          ) : (
            <div className="font-semibold text-rose-400">Belum Terhubung</div>
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-zinc-500">Tab AI Studio TTS</span>
            <a
              href="https://aistudio.google.com/generate-speech?model=gemini-3.8-flash-tts"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-purple-300 hover:text-purple-200 flex items-center gap-1 font-medium"
            >
              <span>Buka</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <div className={`font-semibold ${extensionStatus.aiStudioReady ? 'text-emerald-400' : 'text-zinc-400'}`}>
            {extensionStatus.aiStudioReady ? 'Terdeteksi' : 'Belum Dibuka'}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[#10121b] border border-[#1d202e]">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-zinc-500">Tab Google Flow</span>
            <a
              href="https://flow.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-indigo-300 hover:text-indigo-200 flex items-center gap-1 font-medium"
            >
              <span>Buka</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <div className={`font-semibold ${extensionStatus.flowReady ? 'text-emerald-400' : 'text-zinc-400'}`}>
            {extensionStatus.flowReady ? 'Terdeteksi' : 'Belum Dibuka'}
          </div>
        </div>
      </div>

      {/* Kontrol Otomasi & Resolusi Google Flow */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="p-4 rounded-xl bg-[#10121b] border border-[#1d202e] flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-white">Sakelar Otomasi</div>
            <div className="text-[11px] text-zinc-400 mt-0.5">
              {automationEnabled
                ? 'Aktif — Ekstensi menempel teks, klik Run, dan mengunduh otomatis.'
                : 'Nonaktif (Standby) — Halaman Google berjalan manual.'}
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={automationEnabled}
              onChange={(e) => handleToggleAutomation(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600" />
          </label>
        </div>

        <div className="p-4 rounded-xl bg-[#10121b] border border-[#1d202e] flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-white">Resolusi Google Flow</div>
            <div className="text-[11px] text-zinc-400 mt-0.5">
              Default wajib 1K (Ukuran asli). Ubah ke 2K bila perlu upscale.
            </div>
          </div>
          <div className="inline-flex rounded-lg bg-[#0a0b10] border border-[#1d202e] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => handleChangeFlowResolution('1K')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                flowResolution === '1K'
                  ? 'bg-purple-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              1K Default
            </button>
            <button
              type="button"
              onClick={() => handleChangeFlowResolution('2K')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                flowResolution === '2K'
                  ? 'bg-purple-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              2K
            </button>
          </div>
        </div>
      </div>

      {/* Pengaturan Folder Unduhan */}
      <div className="p-4 rounded-xl bg-[#10121b] border border-[#1d202e] space-y-4">
        <div>
          <h2 className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Folder className="w-4 h-4 text-purple-400" />
            <span>Folder Penyimpanan Unduhan</span>
          </h2>
          <p className="text-[11px] text-zinc-400 mt-0.5">
            Otomatis menyimpan langsung ke folder <code className="text-zinc-200">FAH_Studio</code> di dalam folder ekstrak ekstensi (tidak membuat folder baru di Downloads).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <label className="text-zinc-400 block">Folder Audio (Google AI Studio TTS)</label>
            <input
              type="text"
              value={audioFolder}
              onChange={(e) => setAudioFolder(e.target.value)}
              placeholder="fah-motionforge-v1.4.0/FAH_Studio/audio"
              className="w-full px-3 py-2 rounded-lg bg-[#0a0b10] border border-[#232738] text-zinc-200 font-mono text-xs outline-none focus:border-purple-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-zinc-400 block">Folder Gambar (Google Flow)</label>
            <input
              type="text"
              value={imageFolder}
              onChange={(e) => setImageFolder(e.target.value)}
              placeholder="fah-motionforge-v1.4.0/FAH_Studio/gambar"
              className="w-full px-3 py-2 rounded-lg bg-[#0a0b10] border border-[#232738] text-zinc-200 font-mono text-xs outline-none focus:border-purple-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={handleResetFolders}
            className="px-3 py-1.5 rounded-lg bg-[#161824] hover:bg-[#1e2130] text-zinc-300 text-xs font-medium border border-[#272b3d]"
          >
            Reset Default
          </button>
          <button
            onClick={handleSaveFolders}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold"
          >
            <FolderCheck className="w-3.5 h-3.5" />
            <span>Simpan Folder</span>
          </button>
        </div>
      </div>

      {/* Sinkronisasi Ketat 3 Arah Folder Lokal <-> Ekstensi <-> Website */}
      <div className="p-4 rounded-xl bg-[#10121b] border border-emerald-500/30 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold text-white flex items-center gap-1.5">
              <FolderSync className="w-4 h-4 text-emerald-400" />
              <span>Sinkronisasi Ketat Folder Lokal (Audio WAV & Gambar)</span>
            </h2>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Pilih folder <code className="text-emerald-300">fah-motionforge-v1.4.0</code> atau subfolder <code className="text-emerald-300">FAH_Studio</code> di dalamnya (tidak membuat folder baru). File <code className="text-zinc-200">.wav</code> valid di folder Audio langsung terbaca & diunggah ke Website; gambar valid di folder Gambar langsung tersinkron mengikuti durasi audio.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const res = await folderSyncService.linkParentWorkspaceFolder();
                showTempNotice(res.message);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              Hubungkan Folder FAH_Studio
            </button>
            {(folderSyncStatus.audioFolderName || folderSyncStatus.imageFolderName) && (
              <button
                type="button"
                onClick={() => folderSyncService.scanNow()}
                className="px-2.5 py-1.5 rounded-lg bg-[#161824] hover:bg-[#1e2130] text-zinc-200 text-xs font-medium border border-[#272b3d]"
              >
                Pindai Sekarang
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <div className="p-3 rounded-lg bg-[#0a0b10] border border-[#191d2b] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] text-zinc-400">Folder Audio (.wav wajib RIFF/WAVE)</div>
              <div className="font-mono text-emerald-300 truncate mt-0.5">
                {folderSyncStatus.audioFolderName || 'Belum dipilih'}
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await folderSyncService.linkAudioFolder();
                showTempNotice(res.message);
              }}
              className="px-2.5 py-1 rounded bg-[#161824] hover:bg-[#1e2130] text-zinc-200 border border-[#272b3d] text-[11px] shrink-0"
            >
              Pilih Audio
            </button>
          </div>

          <div className="p-3 rounded-lg bg-[#0a0b10] border border-[#191d2b] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] text-zinc-400">Folder Gambar (.png / .jpg / .webp)</div>
              <div className="font-mono text-indigo-300 truncate mt-0.5">
                {folderSyncStatus.imageFolderName || 'Belum dipilih'}
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await folderSyncService.linkImageFolder();
                showTempNotice(res.message);
              }}
              className="px-2.5 py-1 rounded bg-[#161824] hover:bg-[#1e2130] text-zinc-200 border border-[#272b3d] text-[11px] shrink-0"
            >
              Pilih Gambar
            </button>
          </div>
        </div>

        {folderSyncStatus.lastEvent && (
          <div className="text-[11px] text-zinc-400 flex items-center justify-between gap-2">
            <span className="truncate">{folderSyncStatus.lastEvent}</span>
            <span className="font-mono text-zinc-500 shrink-0">
              WAV: {folderSyncStatus.syncedAudioCount} · Gambar: {folderSyncStatus.syncedImageCount}
            </span>
          </div>
        )}
      </div>

      {/* Cara Pasang Ringkas */}
      <div className="p-4 rounded-xl bg-[#10121b] border border-[#1d202e]">
        <div className="text-xs font-semibold text-white mb-3">Cara Pasang & Hubungkan di Chrome</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          {[
            ['1. Unduh ZIP v1.4.0', 'Unduh ekstensi ZIP terbaru berisi folder FAH_Studio/audio & gambar.'],
            ['2. Muat di Chrome', 'Buka chrome://extensions, aktifkan Developer mode, lalu Load unpacked.'],
            ['3. Hubungkan Folder & Link', 'Klik Hubungkan Folder FAH_Studio agar file lokal, ekstensi, & website tersinkron.'],
            ['4. Antrean Unlimited', 'Buka AI Studio TTS & Google Flow, lalu klik Mulai Antrean sampai semua adegan selesai.'],
          ].map(([title, desc]) => (
            <div key={title} className="p-3 rounded-lg bg-[#0a0b10] border border-[#191d2b] space-y-1">
              <div className="font-semibold text-purple-300">{title}</div>
              <div className="text-[11px] text-zinc-400 leading-relaxed">{desc}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Kode Ringkas Ekstensi */}
      <div className="rounded-xl bg-[#10121b] border border-[#1d202e] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCodeInspector(!showCodeInspector)}
          className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-zinc-300 hover:text-white"
        >
          <span className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-purple-400" />
            <span>Lihat Ringkasan Struktur Berkas Ekstensi (v1.4.0)</span>
          </span>
          {showCodeInspector ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showCodeInspector && (
          <div className="p-4 pt-0 space-y-3 border-t border-[#171a26]">
            <div className="flex flex-wrap gap-1.5 pt-3">
              {Object.keys(extensionFiles).map((fileName) => (
                <button
                  key={fileName}
                  onClick={() => setSelectedFileCode(fileName)}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono ${
                    selectedFileCode === fileName
                      ? 'bg-purple-600 text-white font-semibold'
                      : 'bg-[#161824] text-zinc-400 hover:text-white'
                  }`}
                >
                  {fileName}
                </button>
              ))}
            </div>
            <pre className="p-3 rounded-lg bg-[#090a10] border border-[#191c29] text-xs font-mono text-purple-300 overflow-x-auto max-h-48 whitespace-pre-wrap">
              {extensionFiles[selectedFileCode]}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
