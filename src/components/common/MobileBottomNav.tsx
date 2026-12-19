import React from 'react';
import {
  LayoutDashboard,
  FolderOpen,
  Clapperboard,
  ListOrdered,
  MonitorPlay,
} from 'lucide-react';

interface MobileBottomNavProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  queueCount: number;
  theme: 'dark' | 'light';
  onOpenFullMenu: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  setActiveTab,
  queueCount,
  theme,
}) => {
  const isLight = theme === 'light';
  const items = [
    { id: 'dashboard', label: 'Beranda', icon: LayoutDashboard },
    { id: 'storyboard', label: 'Storyboard', icon: Clapperboard },
    { id: 'queue', label: 'Antrean', icon: ListOrdered, badge: queueCount },
    { id: 'assets', label: 'Aset', icon: FolderOpen },
    { id: 'timeline', label: 'Timeline', icon: MonitorPlay },
  ];

  return (
    <nav
      aria-label="Navigasi Bawah Seluler"
      className={`md:hidden fixed bottom-0 left-0 right-0 h-15 border-t-2 z-30 flex items-center justify-around px-1.5 pb-safe max-w-full overflow-hidden transition-colors ${
        isLight
          ? 'bg-[#fff8e7] border-[#0d0f17]'
          : 'bg-[#090b12] border-slate-700'
      }`}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] fah-rgb-line" />
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeTab === item.id;
        return (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={`flex flex-col items-center justify-center flex-1 py-1 px-1 mx-0.5 rounded-lg transition-all relative min-w-0 ${
              isActive
                ? 'nb-fill-yellow border-2 font-extrabold shadow-[2px_2px_0px_#0d0f17]'
                : isLight
                  ? 'text-[#0d0f17] hover:bg-[#fef3c7] font-semibold'
                  : 'text-zinc-300 hover:text-white hover:bg-[#141728] font-medium'
            }`}
          >
            <div className="relative">
              <Icon className="w-4 h-4 shrink-0" />
              {item.badge !== undefined && item.badge > 0 && (
                <span className="absolute -top-1.5 -right-2.5 px-1 min-w-[14px] h-3.5 rounded bg-[#ff3d8b] text-white border border-[#090b10] text-[9px] font-extrabold flex items-center justify-center font-mono tabular-nums">
                  {item.badge}
                </span>
              )}
            </div>
            <span className="text-[10px] mt-0.5 tracking-tight truncate max-w-full px-1">
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};
