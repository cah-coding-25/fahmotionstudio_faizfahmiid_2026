import React, { useState, useEffect, useRef } from 'react';
import {
  MonitorPlay,
  Puzzle,
  Home,
  ChevronDown,
  Clapperboard,
  ListOrdered,
  SlidersHorizontal,
  FolderOpen,
  Settings as SettingsIcon,
  Sun,
  Moon,
} from 'lucide-react';

interface HeaderProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  queueCount: number;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

interface CapsuleMenuItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  queueCount,
  theme,
  onToggleTheme,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const isLight = theme === 'light';

  const capsuleItems: CapsuleMenuItem[] = [
    { id: 'dashboard', label: 'Beranda (Home)', icon: Home },
    { id: 'storyboard', label: 'Pengelola Storyboard', icon: Clapperboard },
    {
      id: 'queue',
      label: 'Antrean Produksi',
      icon: ListOrdered,
      badge: queueCount > 0 ? queueCount : undefined,
    },
    { id: 'assets', label: 'Pustaka Aset', icon: FolderOpen },
    { id: 'sync', label: 'Sinkronisasi', icon: SlidersHorizontal },
    { id: 'timeline', label: 'Timeline Video', icon: MonitorPlay },
    { id: 'extension', label: 'Ekstensi', icon: Puzzle },
    { id: 'settings', label: 'Pengaturan', icon: SettingsIcon },
  ];

  const activeLabel =
    activeTab === 'export'
      ? 'Timeline Video / Render MP4'
      : activeTab === 'batch-input' || activeTab === 'manuscript'
        ? 'Pengelola Storyboard'
        : capsuleItems.find((i) => i.id === activeTab)?.label || 'Beranda (Home)';

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const itemAccents: Record<string, string> = {
    dashboard: 'text-amber-400 light:text-amber-700',
    storyboard: 'text-cyan-400 light:text-cyan-700',
    queue: 'text-violet-400 light:text-violet-700',
    assets: 'text-lime-400 light:text-emerald-700',
    sync: 'text-pink-400 light:text-pink-700',
    timeline: 'text-orange-400 light:text-orange-700',
    extension: 'text-sky-400 light:text-sky-700',
    settings: 'text-rose-400 light:text-rose-700',
  };

  return (
    <header
      className={`h-15 border-b-2 px-3 sm:px-5 flex items-center justify-between gap-3 sticky top-0 z-40 transition-colors relative ${
        isLight
          ? 'bg-[#fff8e7] border-[#0d0f17]'
          : 'bg-[#090b12] border-slate-700'
      }`}
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] fah-rgb-line" />
      {/* Pojok Kiri: Logo Home & Dropdown Menu ke Bawah */}
      <div className="flex items-center gap-2.5 min-w-0 relative" ref={menuContainerRef}>
        <div className="flex items-center gap-2 min-w-0">
          {/* Tombol Logo Pojok sebagai Home */}
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className={`nb-btn flex items-center gap-2 pl-2 pr-3 py-1.5 transition-all group shrink-0 ${
              isLight
                ? 'nb-fill-yellow font-extrabold'
                : 'bg-[#141728] border-cyan-400 text-white shadow-[3px_3px_0px_#00e5ff] hover:bg-[#1b2038]'
            }`}
            title="Home & Menu Navigasi Studio"
            aria-expanded={menuOpen}
          >
            <img
              src="/assets/aistudio/Glossy_Gradient_Play_Ribbon_Icon_e3277752.png"
              alt="FAH MotionForge"
              className="w-6 h-6 rounded-md object-cover shrink-0 border border-black/30"
            />
            <span className="nb-display text-xs sm:text-sm font-extrabold tracking-tight whitespace-nowrap">
              FAH MotionForge
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                menuOpen
                  ? isLight
                    ? 'rotate-180 text-[#090b10]'
                    : 'rotate-180 text-cyan-300'
                  : isLight
                    ? 'text-[#090b10]'
                    : 'text-yellow-300'
              }`}
            />
          </button>

          {/* Indikator Lokasi Aktif */}
          <span
            className={`hidden md:inline shrink-0 font-bold ${
              isLight ? 'text-[#0d0f17]' : 'text-zinc-500'
            }`}
          >
            /
          </span>
          <span
            className={`text-xs font-extrabold tracking-tight truncate max-w-[160px] lg:max-w-[240px] hidden md:inline px-2.5 py-1 rounded-md border-2 ${
              isLight
                ? 'bg-[#cffafe] border-[#0d0f17] text-[#0d0f17]'
                : 'bg-[#141728] border-slate-700 text-cyan-300'
            }`}
          >
            {activeLabel}
          </span>
        </div>

        {/* Dropdown Menu Neo-Brutalist ke Bawah */}
        {menuOpen && (
          <div
            className={`nb-card absolute left-0 top-13 z-50 w-64 p-2.5 flex flex-col gap-2 ${
              isLight ? 'bg-[#ffffff]' : 'bg-[#0e111b]'
            }`}
          >
            {capsuleItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                activeTab === item.id ||
                (item.id === 'timeline' && activeTab === 'export') ||
                (item.id === 'storyboard' &&
                  (activeTab === 'batch-input' || activeTab === 'manuscript'));
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMenuOpen(false);
                  }}
                  className={`nb-btn w-full flex items-center justify-between px-3 py-2 text-xs whitespace-nowrap ${
                    isActive
                      ? 'nb-fill-pink font-extrabold'
                      : isLight
                        ? 'bg-[#fff8e7] text-[#0d0f17] hover:bg-[#ffe500] font-bold'
                        : 'bg-[#15192b] text-zinc-200 hover:bg-[#1e243d] hover:text-white font-semibold'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive
                          ? 'text-white'
                          : itemAccents[item.id] || 'text-cyan-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-extrabold border ${
                        isActive
                          ? 'bg-[#ffe500] text-[#090b10] border-[#090b10]'
                          : 'bg-[#7c3aed] text-white border-[#090b10]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Pojok Kanan Atas: Identitas Studio + Tombol Tema Terang / Gelap */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
        <span
          className={`hidden sm:inline text-[11px] font-mono font-bold tracking-wide whitespace-nowrap select-none px-2 py-0.5 rounded border ${
            isLight
              ? 'bg-[#ede9fe] border-[#0d0f17] text-[#0d0f17]'
              : 'bg-[#141728] border-slate-700 text-zinc-300'
          }`}
        >
          BY:Faiz_Fahmi_ID since 2026
        </span>

        <button
          type="button"
          onClick={onToggleTheme}
          className={`nb-btn flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold whitespace-nowrap shrink-0 min-h-[34px] ${
            isLight ? 'nb-fill-violet' : 'nb-fill-yellow'
          }`}
          title={isLight ? 'Beralih ke Mode Gelap' : 'Beralih ke Mode Terang'}
          aria-label={isLight ? 'Aktifkan Mode Gelap' : 'Aktifkan Mode Terang'}
        >
          {isLight ? (
            <>
              <Moon className="w-3.5 h-3.5 shrink-0" />
              <span>Gelap</span>
            </>
          ) : (
            <>
              <Sun className="w-3.5 h-3.5 shrink-0" />
              <span>Terang</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
