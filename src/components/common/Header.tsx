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

  return (
    <header
      className={`h-14 border-b px-3 sm:px-5 flex items-center justify-between gap-3 sticky top-0 z-40 transition-colors relative ${
        isLight
          ? 'bg-white border-slate-200'
          : 'bg-[#0a0b10] border-[#1d202e]'
      }`}
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] fah-rgb-line opacity-85" />
      {/* Pojok Kiri: Logo Home & Dropdown Menu Kapsul ke Bawah */}
      <div className="flex items-center gap-2.5 min-w-0 relative" ref={menuContainerRef}>
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Tombol Logo Pojok sebagai Home */}
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className={`flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-full border transition-all group shrink-0 ${
              isLight
                ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 hover:border-purple-500 text-slate-900'
                : 'bg-[#141724] hover:bg-[#1c2033] border-[#282d44] hover:border-cyan-400/60 text-white'
            }`}
            title="Home & Menu Navigasi Studio"
            aria-expanded={menuOpen}
          >
            <img
              src="/assets/aistudio/Glossy_Gradient_Play_Ribbon_Icon_e3277752.png"
              alt="FAH MotionForge"
              className="w-6 h-6 rounded-full object-cover shrink-0 shadow-sm"
            />
            <span
              className={`text-xs sm:text-sm font-bold tracking-tight whitespace-nowrap ${
                isLight ? 'text-slate-900' : 'text-white'
              }`}
            >
              FAH MotionForge
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                menuOpen
                  ? isLight
                    ? 'rotate-180 text-purple-700'
                    : 'rotate-180 text-cyan-300'
                  : isLight
                    ? 'text-slate-500'
                    : 'text-zinc-400'
              }`}
            />
          </button>

          {/* Indikator Lokasi Aktif */}
          <span
            className={`hidden md:inline shrink-0 ${
              isLight ? 'text-slate-400' : 'text-zinc-600'
            }`}
          >
            /
          </span>
          <span
            className={`text-xs font-semibold truncate max-w-[160px] lg:max-w-[240px] hidden md:inline ${
              isLight ? 'text-slate-700' : 'text-zinc-300'
            }`}
          >
            {activeLabel}
          </span>
        </div>

        {/* Dropdown Menu Kapsul ke Bawah */}
        {menuOpen && (
          <div
            className={`absolute left-0 top-12 z-50 w-60 p-2.5 rounded-2xl border shadow-2xl flex flex-col gap-1.5 ${
              isLight
                ? 'bg-white border-slate-200'
                : 'bg-[#0e1018] border-[#252a3f]'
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
                  className={`w-full flex items-center justify-between px-3.5 py-2 rounded-full text-xs transition-all whitespace-nowrap ${
                    isActive
                      ? 'fah-rgb-btn text-white font-bold shadow-md'
                      : isLight
                        ? 'bg-slate-100 text-slate-800 hover:bg-slate-200 hover:text-slate-950 border border-slate-200'
                        : 'bg-[#141724] text-zinc-300 hover:bg-[#1c2032] hover:text-white border border-[#202438]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isActive
                          ? 'text-white'
                          : isLight
                            ? 'text-purple-700'
                            : 'text-purple-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums font-bold ${
                        isActive
                          ? 'bg-white/25 text-white'
                          : 'bg-purple-600 text-white'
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
          className={`hidden sm:inline text-[11px] sm:text-xs font-semibold tracking-wide whitespace-nowrap select-none ${
            isLight ? 'text-slate-600' : 'text-zinc-400'
          }`}
        >
          BY:Faiz_Fahmi_ID since 2026
        </span>

        <button
          type="button"
          onClick={onToggleTheme}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
            isLight
              ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-900'
              : 'bg-[#141724] hover:bg-[#1c2033] border-[#282d44] text-zinc-100'
          }`}
          title={isLight ? 'Beralih ke Mode Gelap' : 'Beralih ke Mode Terang'}
          aria-label={isLight ? 'Aktifkan Mode Gelap' : 'Aktifkan Mode Terang'}
        >
          {isLight ? (
            <>
              <Moon className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span>Gelap</span>
            </>
          ) : (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Terang</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
