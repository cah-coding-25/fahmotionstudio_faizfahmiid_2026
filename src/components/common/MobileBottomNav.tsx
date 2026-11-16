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
      className={`md:hidden fixed bottom-0 left-0 right-0 h-14 border-t z-30 flex items-center justify-around px-1 pb-safe max-w-full overflow-hidden transition-colors ${
        isLight
          ? 'bg-white border-slate-200'
          : 'bg-[#0a0b10]/95 backdrop-blur-lg border-[#1d202e]'
      }`}
    >
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeTab === item.id;
        return (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={`flex flex-col items-center justify-center flex-1 py-1 transition-colors relative min-w-0 ${
              isActive
                ? isLight
                  ? 'text-purple-700 font-bold'
                  : 'text-purple-400 font-bold'
                : isLight
                  ? 'text-slate-600 hover:text-slate-900'
                  : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <div className="relative">
              <Icon className="w-4 h-4 shrink-0" />
              {item.badge !== undefined && item.badge > 0 && (
                <span className="absolute -top-1.5 -right-2.5 w-3.5 h-3.5 rounded-full bg-purple-600 text-white text-[8px] font-bold flex items-center justify-center font-mono">
                  {item.badge}
                </span>
              )}
            </div>
            <span className="text-[10px] mt-0.5 tracking-tight truncate max-w-full px-1">
              {item.label}
            </span>
            {isActive && (
              <span className="absolute bottom-0 w-8 h-0.5 rounded-full bg-purple-600" />
            )}
          </button>
        );
      })}
    </nav>
  );
};
