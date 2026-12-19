import React from 'react';
import { Project, ExtensionStatus } from '../../types';
import { Clapperboard, MonitorPlay } from 'lucide-react';
import { StudioHero3D } from './StudioHero3D';

interface DashboardProps {
  project: Project;
  extensionStatus: ExtensionStatus;
  theme: 'dark' | 'light';
  setActiveTab: (tab: string) => void;
  onQuickRender: () => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  project,
  theme,
  setActiveTab,
}) => {
  const scenes = project.scenes;
  const completedScenes = scenes.filter(
    (s) => s.imageStatus === 'complete' && s.audioStatus === 'complete'
  ).length;
  const progressPercent = scenes.length > 0 ? Math.round((completedScenes / scenes.length) * 100) : 0;

  let totalDuration = 0;
  for (const sc of scenes) {
    totalDuration += sc.syncMetadata?.imageDisplayDuration || sc.targetDuration || 6;
  }

  const isLight = theme === 'light';

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-7">
      {/* Hero Showcase 3D Interaktif Beraksen Full-Color Neo-Brutalism */}
      <section className="fah-rgb-border p-5 sm:p-7 lg:p-8 transition-colors">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          {/* Kolom Kiri: Identitas Studio & Aksi Utama */}
          <div className="lg:col-span-5 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold tracking-wide">
                <span className="nb-fill-yellow px-2.5 py-0.5 rounded-md border-2 font-mono uppercase text-[11px] shadow-[2px_2px_0px_#000000]">
                  STUDIO PRODUKSI
                </span>
                <span className={isLight ? 'text-[#0d0f17] font-bold' : 'text-cyan-300'}>
                  Visual, Audio &amp; Timeline
                </span>
              </div>

              <h1 className="nb-display text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight [text-wrap:balance]">
                <span className="fah-rgb-text">FAH MotionForge</span>
              </h1>

              <p
                className={`text-sm leading-relaxed max-w-md font-medium ${
                  isLight ? 'text-slate-700' : 'text-zinc-300'
                }`}
              >
                Rancang storyboard terstruktur, hasilkan narasi suara WAV dan visual beresolusi tinggi, lalu susun pada timeline multi-track dengan subtitle otomatis dan musik latar hingga menjadi video utuh.
              </p>
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('storyboard')}
                  className="fah-rgb-btn flex items-center gap-2 px-5 py-2.5 rounded-lg text-white text-xs sm:text-sm font-extrabold whitespace-nowrap shrink-0"
                >
                  <Clapperboard className="w-4 h-4 shrink-0 text-white" />
                  <span>Kelola Storyboard</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('timeline')}
                  className="nb-btn nb-fill-cyan flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-extrabold whitespace-nowrap shrink-0"
                >
                  <MonitorPlay className="w-4 h-4 shrink-0" />
                  <span>Buka Timeline Video</span>
                </button>
              </div>

              <div
                className={`pt-4 border-t-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-bold ${
                  isLight
                    ? 'border-[#0d0f17] text-[#0d0f17]'
                    : 'border-slate-700 text-zinc-300'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#00e5ff] border border-black inline-block" />
                  Audio-First Sync
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#ffe500] border border-black inline-block" />
                  Multi-Track Editor
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#ff3d8b] border border-black inline-block" />
                  Hardcoded Subtitle
                </span>
              </div>
            </div>
          </div>

          {/* Kolom Kanan: Stage 3D Interaktif Bersih */}
          <div className="lg:col-span-7 min-h-[290px] sm:min-h-[340px] lg:min-h-[380px]">
            <StudioHero3D theme={theme} />
          </div>
        </div>
      </section>

      {/* 4 KPI Ringkas Full-Color Neo-Brutalism */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          className={`nb-card-cyan overflow-hidden ${
            isLight ? 'bg-white' : 'bg-[#121626]'
          }`}
        >
          <div className="h-2.5 bg-[#00e5ff] border-b-2 border-[#0d0f17]" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-extrabold uppercase tracking-wide ${isLight ? 'text-[#0d0f17]' : 'text-cyan-300'}`}>
              Adegan Selesai
            </div>
            <div
              className={`nb-display text-2xl sm:text-3xl font-extrabold tabular-nums mt-1.5 ${
                isLight ? 'text-[#0d0f17]' : 'text-white'
              }`}
            >
              {completedScenes}{' '}
              <span className={`text-sm font-bold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                / {scenes.length}
              </span>
            </div>
          </div>
        </div>

        <div
          className={`nb-card-yellow overflow-hidden ${
            isLight ? 'bg-white' : 'bg-[#121626]'
          }`}
        >
          <div className="h-2.5 bg-[#ffe500] border-b-2 border-[#0d0f17]" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-extrabold uppercase tracking-wide ${isLight ? 'text-[#0d0f17]' : 'text-yellow-300'}`}>
              Durasi Total
            </div>
            <div
              className={`nb-display text-2xl sm:text-3xl font-extrabold tabular-nums mt-1.5 ${
                isLight ? 'text-[#0d0f17]' : 'text-white'
              }`}
            >
              {totalDuration.toFixed(1)}{' '}
              <span className={`text-sm font-bold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                dtk
              </span>
            </div>
          </div>
        </div>

        <div
          className={`nb-card-pink overflow-hidden ${
            isLight ? 'bg-white' : 'bg-[#121626]'
          }`}
        >
          <div className="h-2.5 bg-[#ff3d8b] border-b-2 border-[#0d0f17]" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-extrabold uppercase tracking-wide ${isLight ? 'text-[#0d0f17]' : 'text-pink-300'}`}>
              Total Kata Naskah
            </div>
            <div
              className={`nb-display text-2xl sm:text-3xl font-extrabold tabular-nums mt-1.5 ${
                isLight ? 'text-[#0d0f17]' : 'text-white'
              }`}
            >
              {project.manuscript.wordCount}
            </div>
          </div>
        </div>

        <div
          className={`nb-card-lime overflow-hidden ${
            isLight ? 'bg-white' : 'bg-[#121626]'
          }`}
        >
          <div className="h-2.5 bg-[#a3e635] border-b-2 border-[#0d0f17]" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-extrabold uppercase tracking-wide ${isLight ? 'text-[#0d0f17]' : 'text-lime-300'}`}>
              Progres Proyek
            </div>
            <div className="flex items-baseline justify-between mt-1.5">
              <span
                className={`nb-display text-2xl sm:text-3xl font-extrabold tabular-nums ${
                  isLight ? 'text-[#0d0f17]' : 'text-white'
                }`}
              >
                {progressPercent}%
              </span>
            </div>
            <div
              className={`flex items-center gap-1 p-1 rounded-[5px] border-2 mt-2.5 ${
                isLight
                  ? 'bg-[#fff8e7] border-[#0d0f17] shadow-[2px_2px_0px_#0d0f17]'
                  : 'bg-[#090b12] border-slate-500 shadow-[2px_2px_0px_#000]'
              }`}
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              {Array.from({ length: 12 }).map((_, idx) => {
                const filledBlocks = progressPercent === 0 ? 0 : Math.max(1, Math.round((progressPercent / 100) * 12));
                const xpPalette = ['bg-[#a3e635]', 'bg-[#00e5ff]', 'bg-[#ffe500]', 'bg-[#ff3d8b]'];
                const filled = idx < filledBlocks;
                return (
                  <div
                    key={idx}
                    className={`flex-1 h-3 border-[1.5px] border-[#090b10] rounded-[2px] transition-colors duration-200 ${
                      filled
                        ? xpPalette[Math.floor((idx / 12) * xpPalette.length)]
                        : isLight
                          ? 'bg-[#e2e8f0]'
                          : 'bg-[#1a2038]'
                    }`}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
