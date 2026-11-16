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
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      {/* Hero Showcase 3D Interaktif Beraksen RGB */}
      <section
        className={`rounded-2xl fah-rgb-border p-5 sm:p-7 lg:p-8 transition-colors ${
          isLight ? 'shadow-md' : 'shadow-2xl'
        }`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          {/* Kolom Kiri: Identitas Studio & Aksi Utama */}
          <div className="lg:col-span-5 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 text-xs font-bold tracking-wide">
                <span className="w-6 h-1 rounded-full fah-rgb-line shrink-0" />
                <span className={isLight ? 'text-purple-700' : 'text-cyan-300'}>
                  Produksi Video Terpadu · Visual, Audio & Timeline
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight [text-wrap:balance]">
                <span className="fah-rgb-text">FAH MotionForge</span>
              </h1>

              <p
                className={`text-sm leading-relaxed max-w-md ${
                  isLight ? 'text-slate-600' : 'text-zinc-300'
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
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl fah-rgb-btn text-white text-xs sm:text-sm font-bold shadow-md transition-all whitespace-nowrap shrink-0"
                >
                  <Clapperboard className="w-4 h-4 shrink-0 text-white" />
                  <span>Kelola Storyboard</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('timeline')}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-900'
                      : 'bg-[#161928] hover:bg-[#1e2236] border-cyan-500/40 text-zinc-100'
                  }`}
                >
                  <MonitorPlay
                    className={`w-4 h-4 shrink-0 ${
                      isLight ? 'text-indigo-700' : 'text-cyan-400'
                    }`}
                  />
                  <span>Buka Timeline Video</span>
                </button>
              </div>

              <div
                className={`pt-4 border-t flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${
                  isLight
                    ? 'border-slate-200 text-slate-500'
                    : 'border-[#1d202e] text-zinc-400'
                }`}
              >
                <span>Audio-First Sync</span>
                <span aria-hidden="true">·</span>
                <span>Multi-Track Editor</span>
                <span aria-hidden="true">·</span>
                <span>Hardcoded Subtitle</span>
              </div>
            </div>
          </div>

          {/* Kolom Kanan: Stage 3D Interaktif Bersih */}
          <div className="lg:col-span-7 min-h-[290px] sm:min-h-[340px] lg:min-h-[380px]">
            <StudioHero3D theme={theme} />
          </div>
        </div>
      </section>

      {/* 4 KPI Ringkas dengan Aksen Spektrum RGB */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div
          className={`rounded-xl border overflow-hidden ${
            isLight
              ? 'bg-white border-slate-200 shadow-xs'
              : 'bg-[#10121b] border-[#1d202e]'
          }`}
        >
          <div className="h-1 bg-gradient-to-r from-cyan-500 to-blue-500" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Adegan Selesai
            </div>
            <div
              className={`text-2xl font-bold tabular-nums mt-1.5 ${
                isLight ? 'text-cyan-700' : 'text-cyan-300'
              }`}
            >
              {completedScenes}{' '}
              <span className={`text-sm font-normal ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                / {scenes.length}
              </span>
            </div>
          </div>
        </div>

        <div
          className={`rounded-xl border overflow-hidden ${
            isLight
              ? 'bg-white border-slate-200 shadow-xs'
              : 'bg-[#10121b] border-[#1d202e]'
          }`}
        >
          <div className="h-1 bg-gradient-to-r from-violet-500 to-purple-500" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Durasi Total
            </div>
            <div
              className={`text-2xl font-bold tabular-nums mt-1.5 ${
                isLight ? 'text-violet-700' : 'text-violet-300'
              }`}
            >
              {totalDuration.toFixed(1)}{' '}
              <span className={`text-sm font-normal ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                dtk
              </span>
            </div>
          </div>
        </div>

        <div
          className={`rounded-xl border overflow-hidden ${
            isLight
              ? 'bg-white border-slate-200 shadow-xs'
              : 'bg-[#10121b] border-[#1d202e]'
          }`}
        >
          <div className="h-1 bg-gradient-to-r from-pink-500 to-amber-500" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Total Kata Naskah
            </div>
            <div
              className={`text-2xl font-bold tabular-nums mt-1.5 ${
                isLight ? 'text-rose-700' : 'text-rose-300'
              }`}
            >
              {project.manuscript.wordCount}
            </div>
          </div>
        </div>

        <div
          className={`rounded-xl border overflow-hidden ${
            isLight
              ? 'bg-white border-slate-200 shadow-xs'
              : 'bg-[#10121b] border-[#1d202e]'
          }`}
        >
          <div className="h-1 fah-rgb-line" />
          <div className="p-4 sm:p-5">
            <div className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Progres Proyek
            </div>
            <div className="flex items-baseline justify-between mt-1.5">
              <span
                className={`text-2xl font-bold tabular-nums ${
                  isLight ? 'text-emerald-700' : 'text-emerald-400'
                }`}
              >
                {progressPercent}%
              </span>
            </div>
            <div
              className={`w-full h-1.5 rounded-full overflow-hidden mt-2.5 ${
                isLight ? 'bg-slate-200' : 'bg-[#1a1d2a]'
              }`}
            >
              <div
                className="fah-rgb-line h-full rounded-full transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
