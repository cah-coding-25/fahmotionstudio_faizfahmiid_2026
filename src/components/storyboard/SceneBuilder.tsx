import React, { useState, useEffect } from 'react';
import { Project, Scene, TransitionType, MotionType } from '../../types';
import {
  Clapperboard,
  Plus,
  Trash2,
  Copy,
  ChevronUp,
  ChevronDown,
  Lock,
  Unlock,
  RefreshCw,
  Volume2,
  Image as ImageIcon,
  Clock,
  Download,
  Check,
  Scissors,
} from 'lucide-react';
import { SyncEngine } from '../../services/syncEngine';
import { queueEngine } from '../../services/queueEngine';
import { BatchSceneInput } from './BatchSceneInput';

interface SceneBuilderProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  setActiveTab: (tab: string) => void;
  initialOpenQuickInput?: boolean;
}

export const SceneBuilder: React.FC<SceneBuilderProps> = ({
  project,
  onUpdateProject,
  setActiveTab,
  initialOpenQuickInput = false,
}) => {
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    project.scenes.length > 0 ? project.scenes[0].id : null
  );
  const [quickInputOpen, setQuickInputOpen] = useState<boolean>(initialOpenQuickInput);

  useEffect(() => {
    if (project.scenes.length === 0) {
      setSelectedSceneId(null);
    } else if (!selectedSceneId || !project.scenes.some((s) => s.id === selectedSceneId)) {
      setSelectedSceneId(project.scenes[0].id);
    }
  }, [project.id, project.scenes]);

  useEffect(() => {
    if (initialOpenQuickInput) {
      setQuickInputOpen(true);
    }
  }, [initialOpenQuickInput]);

  useEffect(() => {
    if (!quickInputOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickInputOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [quickInputOpen]);

  const scenes = [...project.scenes].sort((a, b) => a.order - b.order);

  const handleUpdateScene = (id: string, updates: Partial<Scene>) => {
    const updatedScenes = project.scenes.map(s => s.id === id ? { ...s, ...updates } : s);
    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: updatedScenes,
    });
    onUpdateProject(updatedProject);
  };

  const handleAddScene = () => {
    const newOrder = scenes.length + 1;
    const newScene: Scene = {
      id: `sc-${Date.now()}-${newOrder}`,
      projectId: project.id,
      order: newOrder,
      title: `Adegan ${newOrder}: Segmen Baru`,
      imagePrompt: 'Establishing shot sinematik, pencahayaan dramatis, fotorealistik 8k, suasana volumetrik mendalam.',
      narration: 'Tulis naskah narasi suara lengkap yang akan dibacakan untuk adegan ini.',
      targetDuration: 6.0,
      actualAudioDuration: null,
      imageStatus: 'idle',
      audioStatus: 'idle',
      syncStatus: 'waiting',
      transition: 'crossfade',
      transitionDuration: 0.5,
      motion: 'ken-burns-in',
      isLocked: false,
      syncMetadata: {
        audioStart: 0,
        audioEnd: 6.0,
        imageDisplayDuration: 6.5,
        introDelay: 0.2,
        holdEnding: 0.3,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: [...project.scenes, newScene],
    });
    onUpdateProject(updatedProject);
    setSelectedSceneId(newScene.id);
  };

  const handleDeleteScene = (id: string) => {
    if (scenes.length <= 1) return;
    const remaining = scenes.filter(s => s.id !== id).map((s, idx) => ({ ...s, order: idx + 1 }));
    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: remaining,
    });
    onUpdateProject(updatedProject);
    if (selectedSceneId === id) {
      setSelectedSceneId(remaining[0]?.id || null);
    }
  };

  const handleDuplicateScene = (sc: Scene) => {
    const duplicated: Scene = {
      ...sc,
      id: `sc-${Date.now()}-dup`,
      order: scenes.length + 1,
      title: `${sc.title} (Salinan)`,
      imageStatus: 'idle',
      audioStatus: 'idle',
      syncStatus: 'waiting',
      actualAudioDuration: null,
      isLocked: false,
    };
    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: [...scenes, duplicated],
    });
    onUpdateProject(updatedProject);
  };

  const handleMoveScene = (index: number, direction: 'up' | 'down') => {
    if ((direction === 'up' && index === 0) || (direction === 'down' && index === scenes.length - 1)) return;
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    const reordered = [...scenes];
    const temp = reordered[index];
    reordered[index] = reordered[targetIdx];
    reordered[targetIdx] = temp;

    const finalScenes = reordered.map((s, idx) => ({ ...s, order: idx + 1 }));
    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: finalScenes,
    });
    onUpdateProject(updatedProject);
  };

  const handleRegenerate = async (sceneId: string, mode: 'both' | 'image' | 'audio') => {
    queueEngine.setProject(project);
    if (mode === 'image' || mode === 'both') {
      handleUpdateScene(sceneId, { imageStatus: 'queued' });
    }
    if (mode === 'audio' || mode === 'both') {
      handleUpdateScene(sceneId, { audioStatus: 'queued' });
    }
    const execMode =
      mode === 'image' ? 'images-only' : mode === 'audio' ? 'audio-only' : 'both';
    await queueEngine.processSceneParallel(sceneId, execMode);
  };

  const handleExportScenesJSON = () => {
    const jsonStr = JSON.stringify(scenes, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.title.replace(/\s+/g, '_')}_storyboard_adegan.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b-2 border-slate-700 light:border-[#0d0f17]">
        <div>
          <h1 className="nb-display text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5 flex-wrap">
            <span>Storyboard &amp; Pengelola Adegan</span>
            <span className="nb-fill-cyan text-[11px] px-2.5 py-0.5 rounded-md border-2 font-mono font-extrabold">
              {scenes.length} Adegan
            </span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1 font-medium">
            Kelola superprompt visual Flow, naskah narasi AI Studio, target durasi, dan pergerakan kamera adegan demi adegan.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0 flex-wrap">
          {scenes.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('voice-prod')}
              className="nb-btn nb-fill-lime flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold"
              title="Gabungkan narasi menjadi maksimal 1500 karakter untuk AI Studio TTS & potong otomatis per adegan dengan Whisper"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Gabung Narasi (1500 Kar)</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setQuickInputOpen(true)}
            className="nb-btn nb-fill-yellow flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold"
            title="Buka Popup Generator Input Cepat Sekaligus"
          >
            <span>⚡</span>
            <span>Input Cepat Sekaligus</span>
          </button>

          <button
            onClick={handleExportScenesJSON}
            className="nb-btn flex items-center gap-1.5 px-3 py-1.5 bg-[#151828] hover:bg-[#1e233a] text-zinc-100 text-xs font-bold"
          >
            <Download className="w-3.5 h-3.5 text-cyan-400 light:text-cyan-700" />
            <span className="hidden sm:inline">Ekspor JSON</span>
            <span className="sm:hidden">JSON</span>
          </button>

          <button
            onClick={handleAddScene}
            className="fah-rgb-btn flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-extrabold"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Adegan</span>
          </button>
        </div>
      </div>

      {/* Grid: Kolom Kiri Daftar Adegan, Kolom Kanan Inspektor Rinci */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Kolom Kiri: Kartu Adegan (5 Kolom) */}
        <div className="lg:col-span-5 space-y-3 min-w-0">
          <div className="flex items-center justify-between px-1 text-xs text-zinc-400">
            <span className="font-semibold uppercase tracking-wider text-[11px]">Daftar Urutan Adegan</span>
            <span>Pilih untuk mengedit</span>
          </div>

          <div className="space-y-3 max-h-[720px] overflow-y-auto pr-1">
            {scenes.map((scene, idx) => {
              const isSelected = selectedSceneId === scene.id;

              return (
                <div
                  key={scene.id}
                  onClick={() => setSelectedSceneId(scene.id)}
                  className={`p-3.5 sm:p-4 rounded-xl border transition-all cursor-pointer relative min-w-0 ${
                    isSelected
                      ? 'bg-[#151724] border-purple-500 shadow-lg shadow-purple-950/30'
                      : 'bg-[#10121b] border-[#1f2230] hover:border-zinc-600 hover:bg-[#131520]'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2 gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-xs font-bold text-purple-400 bg-purple-950/60 px-2 py-0.5 rounded border border-purple-800/40 shrink-0">
                        #{String(scene.order).padStart(2, '0')}
                      </span>
                      <span className="text-xs font-bold text-white truncate">
                        {scene.title}
                      </span>
                    </div>

                    {/* Tombol Urutan */}
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        disabled={idx === 0}
                        onClick={() => handleMoveScene(idx, 'up')}
                        className="p-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-zinc-400"
                        title="Geser Naik"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        disabled={idx === scenes.length - 1}
                        onClick={() => handleMoveScene(idx, 'down')}
                        className="p-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-zinc-400"
                        title="Geser Turun"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleUpdateScene(scene.id, { isLocked: !scene.isLocked })}
                        className={`p-1 rounded ${scene.isLocked ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'}`}
                        title={scene.isLocked ? 'Terkunci' : 'Terbuka'}
                      >
                        {scene.isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {/* Naskah Ringkas */}
                  <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed mb-3 break-words">
                    {scene.narration}
                  </p>

                  {/* Status Pill & Barrier Indicator */}
                  <div className="flex flex-col gap-1.5 pt-2 border-t border-[#1c1f2c] text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          scene.imageStatus === 'complete' ? 'bg-emerald-950 text-emerald-400' : 'bg-zinc-800 text-zinc-400'
                        }`}>
                          <ImageIcon className="w-2.5 h-2.5" />
                          <span>GAMBAR: {scene.imageStatus === 'complete' ? 'SELESAI' : scene.imageStatus.toUpperCase()}</span>
                        </span>

                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          scene.audioStatus === 'complete' ? 'bg-emerald-950 text-emerald-400' : 'bg-zinc-800 text-zinc-400'
                        }`}>
                          <Volume2 className="w-2.5 h-2.5" />
                          <span>SUARA: {scene.audioStatus === 'complete' ? 'SELESAI' : scene.audioStatus.toUpperCase()}</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-1 font-mono text-zinc-400 text-[10px]">
                        <Clock className="w-3 h-3 text-purple-400" />
                        <span>{scene.actualAudioDuration || scene.targetDuration}d</span>
                      </div>
                    </div>

                    {/* Status Sinkronisasi Fleksibel */}
                    {scene.imageStatus === 'complete' && scene.audioStatus === 'complete' ? (
                      <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                        <span>✓ Adegan Lengkap & Tersinkronisasi</span>
                      </span>
                    ) : scene.audioStatus === 'complete' ? (
                      <span className="text-[10px] text-amber-300 font-semibold flex items-center gap-1">
                        <span>✓ Suara Selesai · Tinggal Gambar Google Flow</span>
                      </span>
                    ) : scene.imageStatus === 'complete' ? (
                      <span className="text-[10px] text-indigo-300 font-semibold flex items-center gap-1">
                        <span>✓ Gambar Selesai · Audio Dapat Menyusul (Batch / Satuan)</span>
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Kolom Kanan: Detail Inspektor Adegan (7 Kolom) */}
        <div className="lg:col-span-7 min-w-0">
          {(() => {
            const activeScene = scenes.find(s => s.id === selectedSceneId) || scenes[0];
            if (!activeScene) return null;

            return (
              <div className="p-4 sm:p-6 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 sm:space-y-5 shadow-2xl min-w-0">
                {/* Judul dan Aksi */}
                <div className="flex items-center justify-between pb-3 border-b border-[#1c2030] gap-2">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                    <span className="font-mono text-xs font-extrabold text-white bg-purple-600 px-2.5 py-1 rounded-md shrink-0">
                      ADEGAN #{String(activeScene.order).padStart(2, '0')}
                    </span>
                    <input
                      type="text"
                      value={activeScene.title}
                      onChange={(e) => handleUpdateScene(activeScene.id, { title: e.target.value })}
                      className="bg-transparent text-sm sm:text-base font-bold text-white outline-none focus:text-purple-300 w-full truncate"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => handleDuplicateScene(activeScene)}
                      className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                      title="Duplikasi Adegan"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteScene(activeScene.id)}
                      className="p-1.5 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400"
                      title="Hapus Adegan"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* 1. Naskah Narasi Suara */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-bold text-zinc-300 flex items-center gap-1.5">
                      <Volume2 className="w-4 h-4 text-purple-400" />
                      <span>Naskah Narasi Suara (Dibacakan AI Studio)</span>
                    </label>
                    <span className="text-zinc-500 font-mono text-[11px]">
                      {activeScene.narration.trim().split(/\s+/).length} kata
                    </span>
                  </div>
                  <textarea
                    rows={4}
                    value={activeScene.narration}
                    onChange={(e) => handleUpdateScene(activeScene.id, { narration: e.target.value })}
                    className="w-full p-3 rounded-xl bg-[#141624] border border-[#24283c] text-zinc-200 text-xs leading-relaxed outline-none focus:border-purple-500 font-sans resize-none"
                    placeholder="Masukkan naskah narasi suara untuk adegan ini..."
                  />
                </div>

                {/* 2. Superprompt Gambar Google Flow */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-bold text-zinc-300 flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4 text-indigo-400" />
                      <span>Superprompt Gambar Google Flow (Arah Visual)</span>
                    </label>
                    <span className="text-indigo-400 text-[11px] font-semibold">Format Flow</span>
                  </div>
                  <textarea
                    rows={4}
                    value={activeScene.imagePrompt}
                    onChange={(e) => handleUpdateScene(activeScene.id, { imagePrompt: e.target.value })}
                    className="w-full p-3 rounded-xl bg-[#141624] border border-[#24283c] text-indigo-200 text-xs font-mono leading-relaxed outline-none focus:border-indigo-500 resize-none break-words"
                    placeholder="Deskripsi visual ultra-detail untuk Google Flow..."
                  />
                </div>

                {/* 3. Pengaturan Durasi, Transisi dan Gerakan Kamera */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 sm:p-4 rounded-xl bg-[#121420] border border-[#1e2234] text-xs">
                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold">Target Durasi (detik)</label>
                    <input
                      type="number"
                      step={0.5}
                      min={1}
                      max={60}
                      value={activeScene.targetDuration}
                      onChange={(e) => handleUpdateScene(activeScene.id, { targetDuration: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#0b0c12] border border-[#292e42] text-white outline-none focus:border-purple-500"
                    />
                    <div className="text-[10px] text-zinc-500 mt-1 truncate">
                      Durasi Audio: {activeScene.actualAudioDuration ? `${activeScene.actualAudioDuration}d` : 'Belum diukur'}
                    </div>
                  </div>

                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold">Transisi</label>
                    <select
                      value={activeScene.transition}
                      onChange={(e) => handleUpdateScene(activeScene.id, { transition: e.target.value as TransitionType })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#0b0c12] border border-[#292e42] text-white outline-none focus:border-purple-500"
                    >
                      <option value="none">Potong Langsung (Cut)</option>
                      <option value="fade">Fade ke Hitam</option>
                      <option value="crossfade">Crossfade Halus</option>
                      <option value="slide-left">Geser Kiri</option>
                      <option value="slide-right">Geser Kanan</option>
                      <option value="zoom-in">Zoom In</option>
                      <option value="blur">Motion Blur</option>
                    </select>
                    <div className="text-[10px] text-zinc-500 mt-1">
                      Durasi Transisi: {activeScene.transitionDuration}d
                    </div>
                  </div>

                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold">Gerakan Kamera</label>
                    <select
                      value={activeScene.motion}
                      onChange={(e) => handleUpdateScene(activeScene.id, { motion: e.target.value as MotionType })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#0b0c12] border border-[#292e42] text-white outline-none focus:border-purple-500"
                    >
                      <option value="static">Statis (Tanpa Gerakan)</option>
                      <option value="ken-burns-in">Ken Burns (Perbesar)</option>
                      <option value="ken-burns-out">Ken Burns (Perkecil)</option>
                      <option value="pan-left">Geser Sudut Kiri</option>
                      <option value="pan-right">Geser Sudut Kanan</option>
                    </select>
                    <div className="text-[10px] text-zinc-500 mt-1">
                      Dirender otomatis
                    </div>
                  </div>
                </div>

                {/* 4. Aksi Generasi Adegan */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1c2030]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleRegenerate(activeScene.id, 'image')}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#191c2b] hover:bg-[#22263a] text-zinc-300 text-xs font-semibold border border-[#2b3046]"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Buat Ulang Gambar</span>
                    </button>

                    <button
                      onClick={() => handleRegenerate(activeScene.id, 'audio')}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#191c2b] hover:bg-[#22263a] text-zinc-300 text-xs font-semibold border border-[#2b3046]"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-purple-400" />
                      <span>Buat Ulang Suara</span>
                    </button>
                  </div>

                  <button
                    onClick={() => handleRegenerate(activeScene.id, 'both')}
                    className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-md shadow-purple-950/40"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Jalankan Generasi Paralel</span>
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Popup Modal Input Cepat Lengkap */}
      {quickInputOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
          onClick={() => setQuickInputOpen(false)}
        >
          <div
            className="w-full max-w-6xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#0c0d14] border border-purple-500/40 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <BatchSceneInput
              project={project}
              onUpdateProject={onUpdateProject}
              setActiveTab={setActiveTab}
              onClose={() => {
                setQuickInputOpen(false);
                setActiveTab('storyboard');
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
