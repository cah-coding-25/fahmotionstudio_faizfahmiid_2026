import React, { useState } from 'react';
import { Project } from '../../types';
import {
  FolderKanban,
  Plus,
  Copy,
  Trash2,
  Download,
  Upload,
  Layers,
  CheckCircle2
} from 'lucide-react';
import { createCleanEmptyProject } from '../../services/storage';

interface ProjectManagerProps {
  currentProject: Project;
  allProjects: Project[];
  onSelectProject: (p: Project) => void;
  onSaveNewProject: (p: Project) => void;
  onDeleteProject: (id: string) => void;
}

export const ProjectManager: React.FC<ProjectManagerProps> = ({
  currentProject,
  allProjects,
  onSelectProject,
  onSaveNewProject,
  onDeleteProject,
}) => {
  const [newTitle, setNewTitle] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);

  const handleCreate = () => {
    if (!newTitle.trim()) return;
    const newProj = createCleanEmptyProject(newTitle.trim());
    onSaveNewProject(newProj);
    onSelectProject(newProj);
    setNewTitle('');
    setShowCreateModal(false);
  };

  const handleDuplicate = (p: Project) => {
    const dup: Project = {
      ...p,
      id: 'proj-' + Math.random().toString(36).substring(2, 9),
      title: `${p.title} (Salinan)`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    onSaveNewProject(dup);
  };

  const handleExportBackup = (p: Project) => {
    const jsonStr = JSON.stringify(p, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FAH_PROYEK_${p.title.replace(/\s+/g, '_')}_cadangan.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const imported = JSON.parse(event.target?.result as string) as Project;
        if (imported.id && imported.scenes) {
          imported.id = 'proj-' + Math.random().toString(36).substring(2, 9);
          imported.title = `${imported.title} (Impor)`;
          onSaveNewProject(imported);
          onSelectProject(imported);
        }
      } catch (err) {
        console.error('Gagal membaca JSON cadangan:', err);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-[#1f2230]">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>Manajemen Proyek</span>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-950 text-indigo-300 border border-indigo-700/40">
              {allProjects.length} Proyek Tersimpan
            </span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Kelola judul produksi, ekspor cadangan arsip, dan gandakan urutan storyboard secara instan.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141624] hover:bg-[#1c2032] text-zinc-300 text-xs font-semibold border border-[#272b3e] cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5 text-zinc-400" />
            <span>Impor Cadangan</span>
            <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
          </label>

          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-lg shadow-purple-950/40 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Produksi Baru</span>
          </button>
        </div>
      </div>

      {/* Projects Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {allProjects.map((p) => {
          const isCurrent = p.id === currentProject.id;
          const completedScenes = p.scenes.filter(
            s => s.imageStatus === 'complete' && s.audioStatus === 'complete'
          ).length;

          return (
            <div
              key={p.id}
              className={`rounded-2xl p-5 border transition-all flex flex-col justify-between space-y-4 ${
                isCurrent
                  ? 'bg-[#151724] border-purple-500 shadow-xl shadow-purple-950/20'
                  : 'bg-[#10121b] border-[#1e2230] hover:border-zinc-600'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1c2032] text-purple-300 font-bold border border-[#2c334e]">
                    Rasio {p.aspectRatio} // {p.resolution}
                  </span>
                  {isCurrent && (
                    <span className="text-[10px] font-bold text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Aktif
                    </span>
                  )}
                </div>

                <h3 className="text-base font-bold text-white line-clamp-1">{p.title}</h3>
                <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                  {p.description || p.manuscript.content.slice(0, 100)}...
                </p>
              </div>

              <div className="space-y-3 pt-3 border-t border-[#1c2030] text-xs text-zinc-400">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-zinc-500" />
                    <span>{p.scenes.length} Adegan</span>
                  </span>
                  <span>{completedScenes} Siap Render</span>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleExportBackup(p)}
                      className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white transition-colors"
                      title="Unduh Cadangan JSON"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDuplicate(p)}
                      className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white transition-colors"
                      title="Gandakan Proyek"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    {allProjects.length > 1 && (
                      <button
                        onClick={() => onDeleteProject(p.id)}
                        className="p-1.5 rounded hover:bg-red-950 text-zinc-400 hover:text-red-400 transition-colors"
                        title="Hapus Proyek"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {!isCurrent ? (
                    <button
                      onClick={() => onSelectProject(p)}
                      className="px-3 py-1 rounded-lg bg-[#1c2032] hover:bg-purple-600 hover:text-white text-zinc-200 text-xs font-semibold transition-colors"
                    >
                      Buka Proyek
                    </button>
                  ) : (
                    <span className="text-xs text-purple-400 font-semibold">Sedang Dibuka</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Create Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#121420] border border-[#292e44] rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-white">Buat Proyek Video Baru</h3>
            <p className="text-xs text-zinc-400">Masukkan judul proyek untuk memulai penulisan naskah dan produksi adegan sekuensial.</p>
            <input
              type="text"
              placeholder="Contoh: Revolusi Komputasi Kuantum 2030"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#0b0c12] border border-[#2a2f45] text-white outline-none focus:border-purple-500 text-xs"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
              }}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowCreateModal(false)}
                className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold transition-colors"
              >
                Batal
              </button>
              <button
                onClick={handleCreate}
                className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition-colors"
              >
                Buat Proyek
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
