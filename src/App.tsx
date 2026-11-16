/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Project, ExtensionStatus } from './types';
import { storage, createCleanEmptyProject } from './services/storage';
import { extensionBridge } from './services/extensionBridge';
import { queueEngine } from './services/queueEngine';
import { subtitleSnapshotStore } from './services/subtitleEngine';
import { Header } from './components/common/Header';
import { MobileBottomNav } from './components/common/MobileBottomNav';
import { Dashboard } from './components/dashboard/Dashboard';
import { SceneBuilder } from './components/storyboard/SceneBuilder';
import { QueueManager } from './components/queue/QueueManager';
import { AssetLibrary } from './components/assets/AssetLibrary';
import { SyncStudio } from './components/sync/SyncStudio';
import { TimelineEditor } from './components/timeline/TimelineEditor';
import { ExportCenter } from './components/export/ExportCenter';
import { ExtensionManager } from './components/extension/ExtensionManager';
import { SettingsView } from './components/settings/SettingsView';

export default function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('fah_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [activeTab, setActiveTabState] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('fah_active_tab') || 'dashboard';
      if (saved === 'projects') return 'dashboard';
      if (saved === 'subtitles') return 'timeline';
      return saved;
    } catch {
      return 'dashboard';
    }
  });

  const setActiveTab = (tab: string) => {
    const normalized =
      tab === 'projects' ? 'dashboard' : tab === 'subtitles' ? 'timeline' : tab;
    setActiveTabState(normalized);
    try {
      localStorage.setItem('fah_active_tab', normalized);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light') {
      root.classList.add('light');
      root.dataset.theme = 'light';
    } else {
      root.classList.remove('light');
      root.dataset.theme = 'dark';
    }
    try {
      localStorage.setItem('fah_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>(
    extensionBridge.getStatus()
  );

  // Initialize storage and focus on single active project (clean empty start on first open)
  useEffect(() => {
    async function init() {
      try {
        const loadedProjects = await storage.getAllProjects();
        if (loadedProjects && loadedProjects.length > 0) {
          const savedActiveId = localStorage.getItem('fah_active_project_id');
          const matched = savedActiveId ? loadedProjects.find((p) => p.id === savedActiveId) : null;
          const current = matched || loadedProjects[0];
          setProject(current);
          localStorage.setItem('fah_active_project_id', current.id);
        } else {
          const initial = createCleanEmptyProject('Proyek Video Baru');
          await storage.saveProject(initial);
          setProject(initial);
          localStorage.setItem('fah_active_project_id', initial.id);
        }
      } catch (err) {
        console.error('Failed to initialize storage:', err);
        const fallback = createCleanEmptyProject('Proyek Video Baru');
        setProject(fallback);
      }
    }
    init();

    const unsubscribe = extensionBridge.subscribe((status) => {
      setExtensionStatus(status);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (project) {
      queueEngine.setProject(project);
    }
  }, [project]);

  const handleUpdateProject = async (updated: Project) => {
    setProject(updated);
    try {
      localStorage.setItem('fah_active_project_id', updated.id);
    } catch {}
    try {
      await storage.saveProject(updated);
    } catch (e) {
      console.error('Failed to save project to IndexedDB:', e);
    }
  };

  const handleFactoryReset = async () => {
    queueEngine.stopAndClear();
    extensionBridge.resetConnection();
    setExtensionStatus(extensionBridge.getStatus());
    await storage.clearAllData();
    try {
      await subtitleSnapshotStore.clearAllSnapshots();
    } catch {}
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('fah_') && k !== 'fah_theme') {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {}
    const cleanEmpty = createCleanEmptyProject('Proyek Video Baru');
    await storage.saveProject(cleanEmpty);
    setProject(cleanEmpty);
    queueEngine.setProject(cleanEmpty);
    try {
      localStorage.setItem('fah_active_project_id', cleanEmpty.id);
    } catch {}
    setActiveTab('dashboard');
  };

  const isLight = theme === 'light';

  if (!project) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-4 ${
          isLight ? 'bg-slate-50 text-slate-900' : 'bg-[#0a0b10] text-zinc-100'
        }`}
      >
        <div className="flex flex-col items-center gap-3">
          <img
            src="/assets/aistudio/Glossy_Gradient_Play_Ribbon_Icon_e3277752.png"
            alt="FAH MotionForge"
            className="w-12 h-12 rounded-xl object-cover shadow-lg border border-purple-500/40"
          />
          <div className={`text-sm font-bold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
            Loading FAH MotionForge Engine...
          </div>
        </div>
      </div>
    );
  }

  const pendingQueueCount = project.scenes.filter(
    (s) => s.imageStatus !== 'complete' || s.audioStatus !== 'complete'
  ).length;

  return (
    <div
      className={`min-h-screen flex flex-col font-sans selection:bg-purple-600 selection:text-white transition-colors ${
        isLight ? 'bg-[#f4f6fb] text-slate-900' : 'bg-[#0a0b10] text-zinc-100'
      }`}
    >
      {/* Top Application Bar with Home Logo Capsule Dropdown & Theme Switch */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        queueCount={pendingQueueCount}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      {/* Full-Width Clean Studio Workspace */}
      <div className="flex flex-1 overflow-hidden h-[calc(100dvh-3.5rem)]">
        <main
          className={`flex-1 overflow-y-scroll relative pb-16 md:pb-0 [scrollbar-gutter:stable] transition-colors ${
            isLight ? 'bg-[#f8fafc]' : 'bg-[#0c0d14]'
          }`}
        >
          {activeTab === 'dashboard' && (
            <Dashboard
              project={project}
              extensionStatus={extensionStatus}
              theme={theme}
              setActiveTab={setActiveTab}
              onQuickRender={() => setActiveTab('export')}
            />
          )}

          {(activeTab === 'storyboard' || activeTab === 'batch-input' || activeTab === 'manuscript') && (
            <SceneBuilder
              project={project}
              onUpdateProject={handleUpdateProject}
              setActiveTab={setActiveTab}
              initialOpenQuickInput={activeTab === 'batch-input' || activeTab === 'manuscript'}
            />
          )}

          {activeTab === 'queue' && (
            <QueueManager
              project={project}
              onUpdateProject={handleUpdateProject}
              setActiveTab={setActiveTab}
            />
          )}

          {(activeTab === 'assets' || activeTab === 'image-prod' || activeTab === 'voice-prod') && (
            <AssetLibrary
              project={project}
              onUpdateProject={handleUpdateProject}
              extensionStatus={extensionStatus}
              setActiveTab={setActiveTab}
              initialFilter={
                activeTab === 'image-prod'
                  ? 'image'
                  : activeTab === 'voice-prod'
                    ? 'audio'
                    : 'all'
              }
            />
          )}

          {activeTab === 'sync' && (
            <SyncStudio
              project={project}
              onUpdateProject={handleUpdateProject}
              setActiveTab={setActiveTab}
            />
          )}

          {activeTab === 'timeline' && (
            <TimelineEditor
              project={project}
              onUpdateProject={handleUpdateProject}
              onQuickRender={() => setActiveTab('export')}
            />
          )}

          {activeTab === 'export' && (
            <ExportCenter
              project={project}
              onUpdateProject={handleUpdateProject}
              onBackToEdit={() => setActiveTab('timeline')}
            />
          )}

          {activeTab === 'extension' && (
            <ExtensionManager
              extensionStatus={extensionStatus}
              onRefreshStatus={() => setExtensionStatus(extensionBridge.getStatus())}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              project={project}
              onUpdateProject={handleUpdateProject}
              onFactoryReset={handleFactoryReset}
            />
          )}
        </main>
      </div>

      {/* Mobile/Android Bottom Navigation Bar */}
      <MobileBottomNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        queueCount={pendingQueueCount}
        theme={theme}
        onOpenFullMenu={() => setActiveTab('dashboard')}
      />
    </div>
  );
}
