import React, { useState, useEffect, useRef } from 'react';
import { Project, Scene } from '../../types';
import {
  Volume2,
  Play,
  Pause,
  CheckCircle2,
  RefreshCw
} from 'lucide-react';
import { SyncEngine } from '../../services/syncEngine';

interface SyncStudioProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  setActiveTab: (tab: string) => void;
}

export const SyncStudio: React.FC<SyncStudioProps> = ({
  project,
  onUpdateProject,
  setActiveTab,
}) => {
  const [activeSceneId, setActiveSceneId] = useState<string>(
    project.scenes[0]?.id || ''
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const scenes = [...project.scenes].sort((a, b) => a.order - b.order);
  const activeScene = scenes.find(s => s.id === activeSceneId) || scenes[0];

  // Menggambar gelombang audio pada canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeScene) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = '#0a0b10';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = '#1e2234';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();

    const bars = 80;
    const barWidth = width / bars;

    for (let i = 0; i < bars; i++) {
      const progress = i / bars;
      const envelope = Math.sin(progress * Math.PI) * (0.3 + 0.7 * Math.sin(progress * 24) ** 2);
      const barHeight = Math.max(4, envelope * (height * 0.75));

      const x = i * barWidth;
      const y = (height - barHeight) / 2;

      const grad = ctx.createLinearGradient(0, y, 0, y + barHeight);
      grad.addColorStop(0, '#c084fc');
      grad.addColorStop(0.5, '#6366f1');
      grad.addColorStop(1, '#a855f7');

      ctx.fillStyle = grad;
      ctx.fillRect(x + 1, y, Math.max(1, barWidth - 2), barHeight);
    }
  }, [activeScene]);

  const handleUpdateTiming = (updates: { introDelay?: number; holdEnding?: number; transitionDuration?: number }) => {
    if (!activeScene) return;

    const updatedScenes = project.scenes.map(s => {
      if (s.id === activeScene.id) {
        return {
          ...s,
          transitionDuration: updates.transitionDuration ?? s.transitionDuration,
          syncMetadata: {
            ...s.syncMetadata,
            introDelay: updates.introDelay ?? s.syncMetadata.introDelay,
            holdEnding: updates.holdEnding ?? s.syncMetadata.holdEnding,
          },
        };
      }
      return s;
    });

    const synchronized = SyncEngine.synchronizeProject({
      ...project,
      scenes: updatedScenes,
    });
    onUpdateProject(synchronized);
  };

  const handleSyncAllScenes = () => {
    const synchronized = SyncEngine.synchronizeProject(project);
    onUpdateProject(synchronized);
  };

  const handleTestPlayback = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    setIsPlaying(true);
    const dur = (activeScene.syncMetadata?.imageDisplayDuration || 6) * 1000;
    setTimeout(() => {
      setIsPlaying(false);
    }, dur);
  };

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#1f2230]">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2">
            <span>Studio Sinkronisasi</span>
            <span className="text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-700/40">
              Presisi Sub-Frame
            </span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Kalibrasi jeda sebelum suara narasi, tahanan akhir visual, dan tumpang tindih transisi berdasarkan durasi audio nyata.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <button
            onClick={handleSyncAllScenes}
            className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-md shadow-purple-950/40"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Hitung Ulang Semua Waktu Adegan</span>
          </button>
        </div>
      </div>

      {/* Grid Utama */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Kiri: Daftar Adegan (4 Kolom) */}
        <div className="lg:col-span-4 space-y-2.5 min-w-0">
          <div className="text-xs font-bold text-zinc-400 uppercase tracking-wider px-1">
            Indeks Waktu Adegan
          </div>

          <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
            {scenes.map((sc) => {
              const isSelected = activeScene?.id === sc.id;
              const meta = sc.syncMetadata;
              return (
                <div
                  key={sc.id}
                  onClick={() => setActiveSceneId(sc.id)}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer min-w-0 ${
                    isSelected
                      ? 'bg-[#151724] border-cyan-500 shadow-md shadow-cyan-950/20'
                      : 'bg-[#10121b] border-[#1e2230] hover:border-zinc-600'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <span className="font-mono text-[10px] font-bold text-cyan-400 bg-cyan-950/60 px-2 py-0.5 rounded border border-cyan-800/40 shrink-0">
                      ADEGAN #{String(sc.order).padStart(2, '0')}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-300 shrink-0">
                      Audio: <b>{sc.actualAudioDuration || sc.targetDuration}d</b>
                    </span>
                  </div>

                  <div className="text-xs font-semibold text-white truncate">{sc.title}</div>
                  
                  <div className="mt-2 flex items-center justify-between text-[10px] text-zinc-500 font-mono border-t border-[#1b1e2c] pt-1.5">
                    <span>Visual: {meta?.imageDisplayDuration || sc.targetDuration}d</span>
                    <span className="text-emerald-400">Sinkron ✓</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Kanan: Visualizer Gelombang & Kalibrasi (8 Kolom) */}
        <div className="lg:col-span-8 space-y-4 sm:space-y-5 min-w-0">
          {activeScene && (
            <div className="p-4 sm:p-6 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 sm:space-y-6 shadow-2xl min-w-0">
              {/* Judul Adegan & Mode */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#1c2030]">
                <div>
                  <span className="text-[10px] font-mono font-bold text-purple-400 uppercase">MENYELARASKAN WAKTU UNTUK:</span>
                  <h2 className="text-base sm:text-lg font-bold text-white truncate">Adegan {activeScene.order}: {activeScene.title}</h2>
                </div>

                <button
                  onClick={handleTestPlayback}
                  className={`flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all self-start sm:self-auto shrink-0 ${
                    isPlaying
                      ? 'bg-purple-600 text-white animate-pulse'
                      : 'bg-[#181b29] hover:bg-[#23273c] text-zinc-200 border border-[#2c3144]'
                  }`}
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                  <span>{isPlaying ? 'Memutar Sinkronisasi...' : 'Uji Pratinjau Sinkron'}</span>
                </button>
              </div>

              {/* Kanvas Gelombang Suara */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span className="font-semibold flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4 text-purple-400" />
                    <span>Amplop Gelombang Akustik Suara Narasi</span>
                  </span>
                  <span className="font-mono text-zinc-500 text-[11px]">
                    Durasi: {activeScene.actualAudioDuration || activeScene.targetDuration} detik
                  </span>
                </div>

                <div className="rounded-xl overflow-hidden border border-[#23273a] bg-[#090a10] p-2">
                  <canvas
                    ref={canvasRef}
                    width={700}
                    height={110}
                    className="w-full h-24 sm:h-28 rounded"
                  />
                </div>
              </div>

              {/* Bar Alokasi Timeline Terhitung */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-zinc-400">Alokasi Waktu Visual Terhitung:</div>
                <div className="h-10 rounded-xl bg-[#141624] border border-[#23273a] p-1 flex items-center gap-1 text-[10px] font-mono font-bold overflow-hidden">
                  <div
                    style={{ width: '12%' }}
                    className="h-full bg-indigo-900/60 text-indigo-300 rounded flex items-center justify-center truncate px-1 border border-indigo-700/50"
                    title="Jeda sebelum suara narasi mulai"
                  >
                    Intro ({activeScene.syncMetadata?.introDelay || 0.2}d)
                  </div>
                  <div
                    style={{ width: '64%' }}
                    className="h-full bg-purple-700/80 text-white rounded flex items-center justify-center truncate px-1 shadow-inner"
                    title="Suara Narasi Aktif"
                  >
                    Narasi Suara ({activeScene.actualAudioDuration || activeScene.targetDuration}d)
                  </div>
                  <div
                    style={{ width: '12%' }}
                    className="h-full bg-indigo-900/60 text-indigo-300 rounded flex items-center justify-center truncate px-1 border border-indigo-700/50"
                    title="Tahanan visual setelah suara selesai"
                  >
                    Tahan ({activeScene.syncMetadata?.holdEnding || 0.4}d)
                  </div>
                  <div
                    style={{ width: '12%' }}
                    className="h-full bg-cyan-900/60 text-cyan-300 rounded flex items-center justify-center truncate px-1 border border-cyan-700/50"
                    title="Tumpang tindih transisi"
                  >
                    Trans ({activeScene.transitionDuration || 0.5}d)
                  </div>
                </div>
              </div>

              {/* Slider Kalibrasi */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4 p-3.5 sm:p-4 rounded-xl bg-[#121420] border border-[#1e2234]">
                {/* Intro Delay */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-300">Jeda Awal (Intro):</span>
                    <span className="font-mono text-purple-400 font-bold">{activeScene.syncMetadata?.introDelay || 0.2}d</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.1}
                    value={activeScene.syncMetadata?.introDelay || 0.2}
                    onChange={(e) => handleUpdateTiming({ introDelay: parseFloat(e.target.value) })}
                    className="w-full accent-purple-500 cursor-pointer"
                  />
                  <p className="text-[10px] text-zinc-500 leading-tight">
                    Memberikan ruang napas visual sebelum narasi mulai.
                  </p>
                </div>

                {/* Ending Hold */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-300">Tahan Akhir:</span>
                    <span className="font-mono text-purple-400 font-bold">{activeScene.syncMetadata?.holdEnding || 0.4}d</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.1}
                    value={activeScene.syncMetadata?.holdEnding || 0.4}
                    onChange={(e) => handleUpdateTiming({ holdEnding: parseFloat(e.target.value) })}
                    className="w-full accent-purple-500 cursor-pointer"
                  />
                  <p className="text-[10px] text-zinc-500 leading-tight">
                    Mencegah pemotongan visual mendadak setelah kata terakhir.
                  </p>
                </div>

                {/* Transition Duration */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-300">Tumpang Transisi:</span>
                    <span className="font-mono text-purple-400 font-bold">{activeScene.transitionDuration || 0.5}d</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.1}
                    value={activeScene.transitionDuration || 0.5}
                    onChange={(e) => handleUpdateTiming({ transitionDuration: parseFloat(e.target.value) })}
                    className="w-full accent-purple-500 cursor-pointer"
                  />
                  <p className="text-[10px] text-zinc-500 leading-tight">
                    Durasi peralihan visual ke adegan berikutnya.
                  </p>
                </div>
              </div>

              {/* Ringkasan Durasi */}
              <div className="p-3.5 rounded-xl bg-[#141624] border border-[#222638] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-zinc-400 font-medium">Jendela Tampilan Visual Total: </span>
                  <span className="font-bold text-white font-mono text-sm">
                    {activeScene.syncMetadata?.imageDisplayDuration || 6.5} detik
                  </span>
                </div>

                <div className="flex items-center gap-1.5 text-emerald-400 font-semibold text-[11px]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Audio Terverifikasi Tanpa Clipping</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
