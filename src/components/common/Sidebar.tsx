import React from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  Zap,
  Clapperboard,
  Image as ImageIcon,
  Mic2,
  ListOrdered,
  FolderOpen,
  SlidersHorizontal,
  Film,
  Subtitles,
  Download,
  Puzzle,
  Settings as SettingsIcon,
  X,
} from 'lucide-react';

interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  queueCount: number;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  queueCount,
  isOpenMobile,
  onCloseMobile,
}) => {
  const primaryItems: NavItem[] = [
    { id: 'dashboard', label: 'Beranda', icon: LayoutDashboard },
    { id: 'batch-input', label: 'Input Cepat', icon: Zap },
    { id: 'storyboard', label: 'Storyboard', icon: Clapperboard },
    { id: 'queue', label: 'Antrean Produksi', icon: ListOrdered, badge: queueCount > 0 ? queueCount : undefined },
    { id: 'timeline', label: 'Timeline Video', icon: Film },
    { id: 'export', label: 'Ekspor MP4', icon: Download },
  ];

  const secondaryItems: NavItem[] = [
    { id: 'projects', label: 'Proyek Saya', icon: FolderKanban },
    { id: 'image-prod', label: 'Gambar Flow', icon: ImageIcon },
    { id: 'voice-prod', label: 'Suara TTS', icon: Mic2 },
    { id: 'sync', label: 'Sinkronisasi', icon: SlidersHorizontal },
    { id: 'subtitles', label: 'Subtitle', icon: Subtitles },
    { id: 'assets', label: 'Pustaka Aset', icon: FolderOpen },
    { id: 'extension', label: 'Ekstensi', icon: Puzzle },
    { id: 'settings', label: 'Pengaturan', icon: SettingsIcon },
  ];

  const handleSelectTab = (id: string) => {
    setActiveTab(id);
    if (onCloseMobile) onCloseMobile();
  };

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <button
        key={item.id}
        onClick={() => handleSelectTab(item.id)}
        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
          isActive
            ? 'bg-purple-600/15 text-purple-200 font-semibold border border-purple-500/30'
            : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#131520] border border-transparent'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-purple-400' : 'text-zinc-500'}`} />
          <span className="truncate">{item.label}</span>
        </span>
        {item.badge !== undefined && (
          <span className="px-1.5 py-0.5 rounded bg-purple-600 text-white text-[10px] font-mono tabular-nums font-bold">
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="h-full flex flex-col justify-between overflow-y-auto select-none bg-[#0a0b10] border-r border-[#1a1d28]">
      {onCloseMobile && (
        <div className="lg:hidden px-3 py-3 border-b border-[#171a25] flex items-center justify-between">
          <span className="text-xs font-bold text-zinc-200">Navigasi Studio</span>
          <button
            onClick={onCloseMobile}
            className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex-1 p-2.5 space-y-5">
        <div className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-zinc-500">Alur Utama</div>
          {primaryItems.map(renderItem)}
        </div>

        <div className="space-y-0.5 pt-2 border-t border-[#171a25]">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-zinc-500">Alat & Pengaturan</div>
          {secondaryItems.map(renderItem)}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-56 shrink-0 h-full">
        {sidebarContent}
      </aside>

      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
          />
          <div className="relative w-64 max-w-[82vw] h-full z-10">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
};
