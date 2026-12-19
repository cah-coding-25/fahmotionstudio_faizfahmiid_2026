import React, { useState } from 'react';
import { Project, SubtitleCue } from '../../types';
import {
  Download,
  Plus,
  Trash2,
  Sparkles,
  Palette
} from 'lucide-react';
import { SyncEngine } from '../../services/syncEngine';

interface SubtitleStudioProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
}

export const SubtitleStudio: React.FC<SubtitleStudioProps> = ({
  project,
  onUpdateProject,
}) => {
  const settings = project.subtitles.settings;
  const cues = project.subtitles.cues;

  const handleUpdateSettings = (updates: Partial<typeof settings>) => {
    onUpdateProject({
      ...project,
      subtitles: {
        ...project.subtitles,
        settings: {
          ...project.subtitles.settings,
          ...updates,
        },
      },
    });
  };

  const handleUpdateCue = (id: string, updates: Partial<SubtitleCue>) => {
    const updatedCues = cues.map(c => c.id === id ? { ...c, ...updates } : c);
    onUpdateProject({
      ...project,
      subtitles: {
        ...project.subtitles,
        cues: updatedCues,
      },
    });
  };

  const handleDeleteCue = (id: string) => {
    const updatedCues = cues.filter(c => c.id !== id);
    onUpdateProject({
      ...project,
      subtitles: {
        ...project.subtitles,
        cues: updatedCues,
      },
    });
  };

  const handleAddCue = () => {
    const lastCue = cues[cues.length - 1];
    const newStart = lastCue ? lastCue.endTime + 0.2 : 0;
    const newCue: SubtitleCue = {
      id: `cue-${Date.now()}`,
      startTime: Math.round(newStart * 10) / 10,
      endTime: Math.round((newStart + 4.0) * 10) / 10,
      text: 'Teks segmen subtitle baru...',
    };
    onUpdateProject({
      ...project,
      subtitles: {
        ...project.subtitles,
        cues: [...cues, newCue],
      },
    });
  };

  const handleRegenerateFromNarration = () => {
    const resynced = SyncEngine.synchronizeProject(project);
    onUpdateProject(resynced);
  };

  const handleExportSRT = () => {
    let srtText = '';
    const formatTimeSRT = (secs: number) => {
      const h = Math.floor(secs / 3600);
      const m = Math.floor((secs % 3600) / 60);
      const s = Math.floor(secs % 60);
      const ms = Math.floor((secs % 1) * 1000);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
    };

    cues.forEach((cue, idx) => {
      srtText += `${idx + 1}\n`;
      srtText += `${formatTimeSRT(cue.startTime)} --> ${formatTimeSRT(cue.endTime)}\n`;
      srtText += `${cue.text}\n\n`;
    });

    const blob = new Blob([srtText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.title.replace(/\s+/g, '_')}_subtitle.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#1f2230]">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2">
            <span>Studio Subtitle Video</span>
            <span className="text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-700/40">
              {cues.length} Teks Terjadwal
            </span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Otomatisasi subtitle dari naskah narasi yang tersinkronisasi presisi dengan durasi suara audio nyata.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <button
            onClick={handleRegenerateFromNarration}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141624] hover:bg-[#1a1d2e] text-zinc-300 text-xs font-semibold border border-[#272b3c]"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>Sinkron Ulang dari Naskah</span>
          </button>

          <button
            onClick={handleExportSRT}
            className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-md shadow-amber-950/40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Ekspor File .SRT</span>
          </button>
        </div>
      </div>

      {/* Kartu Konfigurasi Gaya */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-4 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="text-xs font-bold text-white flex items-center gap-2">
            <Palette className="w-4 h-4 text-amber-400" />
            <span>Tipografi dan Penataan Posisi Subtitle</span>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => handleUpdateSettings({ enabled: e.target.checked })}
              className="accent-purple-600 rounded"
            />
            <span>Bakar Subtitle ke Video MP4 (Burnt-in)</span>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Jenis Font</label>
            <select
              value={settings.fontFamily}
              onChange={(e) => handleUpdateSettings({ fontFamily: e.target.value })}
              className="w-full px-2 py-1.5 rounded bg-[#161824] border border-[#272b3c] text-white outline-none"
            >
              <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
              <option value="Inter">Inter</option>
              <option value="JetBrains Mono">JetBrains Mono</option>
              <option value="Cinzel">Cinzel (Sinematik)</option>
              <option value="Impact">Impact (Tebal)</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Ukuran Font</label>
            <input
              type="number"
              value={settings.fontSize}
              onChange={(e) => handleUpdateSettings({ fontSize: Number(e.target.value) })}
              className="w-full px-2 py-1.5 rounded bg-[#161824] border border-[#272b3c] text-white outline-none"
            />
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Warna Teks</label>
            <input
              type="color"
              value={settings.color}
              onChange={(e) => handleUpdateSettings({ color: e.target.value })}
              className="w-full h-8 rounded bg-[#161824] border border-[#272b3c] cursor-pointer"
            />
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Garis Tepi (Outline)</label>
            <input
              type="color"
              value={settings.outlineColor}
              onChange={(e) => handleUpdateSettings({ outlineColor: e.target.value })}
              className="w-full h-8 rounded bg-[#161824] border border-[#272b3c] cursor-pointer"
            />
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Posisi Layar</label>
            <select
              value={settings.position}
              onChange={(e) => handleUpdateSettings({ position: e.target.value as any })}
              className="w-full px-2 py-1.5 rounded bg-[#161824] border border-[#272b3c] text-white outline-none"
            >
              <option value="bottom">Bawah (Standar)</option>
              <option value="middle">Tengah (Fokus)</option>
              <option value="top">Atas (Header)</option>
            </select>
          </div>

          <div>
            <label className="text-zinc-400 block mb-1 font-semibold">Gaya Animasi</label>
            <select
              value={settings.animation}
              onChange={(e) => handleUpdateSettings({ animation: e.target.value as any })}
              className="w-full px-2 py-1.5 rounded bg-[#161824] border border-[#272b3c] text-white outline-none"
            >
              <option value="fade">Fade In Halus</option>
              <option value="pop">Pop In Cepat</option>
              <option value="none">Langsung (Cut)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Daftar Baris Cue Subtitle */}
      <div className="rounded-2xl bg-[#0f111a] border border-[#202436] p-4 sm:p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between pb-2 border-b border-[#1c2030]">
          <div className="text-xs font-bold text-white uppercase tracking-wider">
            Urutan Segmen Teks Subtitle
          </div>
          <button
            onClick={handleAddCue}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah Cue Manual</span>
          </button>
        </div>

        <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
          {cues.map((cue, idx) => (
            <div
              key={cue.id}
              className="p-3.5 rounded-xl bg-[#141624] border border-[#222638] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs min-w-0"
            >
              <div className="flex items-center gap-3 shrink-0">
                <span className="font-mono text-[10px] font-bold text-amber-400 bg-amber-950/60 px-2 py-0.5 rounded border border-amber-800/40">
                  #{String(idx + 1).padStart(2, '0')}
                </span>

                <div className="flex items-center gap-1.5 font-mono text-zinc-400">
                  <input
                    type="number"
                    step={0.1}
                    value={cue.startTime}
                    onChange={(e) => handleUpdateCue(cue.id, { startTime: parseFloat(e.target.value) })}
                    className="w-16 px-1.5 py-0.5 rounded bg-[#0b0c12] border border-[#292e42] text-white text-center"
                  />
                  <span>→</span>
                  <input
                    type="number"
                    step={0.1}
                    value={cue.endTime}
                    onChange={(e) => handleUpdateCue(cue.id, { endTime: parseFloat(e.target.value) })}
                    className="w-16 px-1.5 py-0.5 rounded bg-[#0b0c12] border border-[#292e42] text-white text-center"
                  />
                  <span>d</span>
                </div>
              </div>

              <input
                type="text"
                value={cue.text}
                onChange={(e) => handleUpdateCue(cue.id, { text: e.target.value })}
                className="flex-1 px-3 py-1 rounded-lg bg-[#0b0c12] border border-[#292e42] text-zinc-200 outline-none focus:border-purple-500 font-sans min-w-0"
              />

              <button
                onClick={() => handleDeleteCue(cue.id)}
                className="p-1 rounded text-zinc-500 hover:text-red-400 self-end sm:self-auto shrink-0"
                title="Hapus Baris Teks"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
