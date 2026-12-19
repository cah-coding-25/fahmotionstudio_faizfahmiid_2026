import React, { useState, useRef } from 'react';
import { Project, Scene, MotionType, TransitionType } from '../../types';
import {
  Sparkles,
  Zap,
  RotateCcw,
  CheckCircle2,
  Layers,
  Clock,
  ArrowRight,
  Info,
  Clapperboard,
  Image as ImageIcon,
  Volume2,
  X,
  Upload
} from 'lucide-react';
import { SyncEngine } from '../../services/syncEngine';

interface BatchSceneInputProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  setActiveTab: (tab: string) => void;
  onClose?: () => void;
}

const SAMPLE_BATCH_TEXT = `[ADEGAN 1]
Judul: Era Baru Kecerdasan Buatan
Waktu: 7.0s
Prompt: Establishing shot sinematik laboratorium komputasi kuantum futuristik, pencahayaan volumetrik neon violet dan cyan, fotorealistik 8k, kedalaman ruang sinematik.
Narasi: Selamat datang di era kecerdasan buatan terdepan, di mana algoritma dan kreativitas manusia menyatu tanpa batas.

[ADEGAN 2]
Judul: Transformasi Model Multimodal
Waktu: 6.5s
Prompt: Visualisasi jaringan saraf tiruan bercahaya keemasan mengalir menghubungkan data citra, suara, dan teks, ultra detail, estetika teknologi tinggi.
Narasi: Dari sekadar pengolah teks biasa, kini AI telah bertransformasi menjadi orkestrator multimodal yang memahami visual dan audio secara utuh.

[ADEGAN 3]
Judul: Produksi Video Generatif
Waktu: 8.0s
Prompt: Timeline video holografik melayang di udara dengan gelombang audio berkilau dan bingkai visual beresolusi tinggi, studio produksi modern.
Narasi: Melalui sinkronisasi audio dan gambar cerdas, pembuatan konten video berkualitas tinggi kini dapat diselesaikan dalam hitungan menit.

[ADEGAN 4]
Judul: Masa Depan Tanpa Batas
Waktu: 7.5s
Prompt: Sosok kreator digital menatap cakrawala kota metropolitan bercahaya masa depan, atmosfer penuh harapan, sinematografi film 35mm.
Narasi: Selamat datang di masa depan produksi visual. Wujudkan visi kreatif Anda sekarang bersama FAH MotionForge.`;

export const BatchSceneInput: React.FC<BatchSceneInputProps> = ({
  project,
  onUpdateProject,
  setActiveTab,
  onClose,
}) => {
  const [inputText, setInputText] = useState('');
  const [visualStyle, setVisualStyle] = useState<'cinematic' | 'hyperreal' | 'anime' | 'documentary' | '3d'>('cinematic');
  const [mode, setMode] = useState<'replace' | 'append'>(() =>
    project.scenes.length > 0 ? 'append' : 'replace'
  );
  const [parsedPreview, setParsedPreview] = useState<Partial<Scene>[]>([]);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const fileUploadRef = useRef<HTMLInputElement>(null);

  // Pastikan setiap kali proyek baru/direset, kolom input bersih & mode otomatis 'append' jika sudah ada adegan
  React.useEffect(() => {
    setInputText('');
    setParsedPreview([]);
    setSuccessMessage(null);
  }, [project.id]);

  React.useEffect(() => {
    setMode(project.scenes.length > 0 ? 'append' : 'replace');
  }, [project.id, project.scenes.length]);

  const styleEnhancers: Record<string, string> = {
    cinematic: 'sinematik 8k, pencahayaan volumetrik dramatis, warna teal dan oranye, lensa anamorfik, depth of field dangkal',
    hyperreal: 'fotorealistik studio ultra detail, tekstur nyata, pencahayaan lembut profesional, kualitas Hasselblad 100MP',
    anime: 'gaya anime makoto shinkai sinematik, pencahayaan langit bercahaya, warna jenuh artistik, detail halus',
    documentary: 'gaya dokumenter sinema verite 35mm film grain, pencahayaan naturalistik, atmosfer autentik',
    '3d': 'render 3D octane berkelas tinggi, bahan kaca dan logam reflektif, pencahayaan studio futuristik',
  };

  const parseDurationValue = (raw: string): number | null => {
    const cleaned = raw.trim().replace(',', '.');
    // Support mm:ss format (e.g. 00:15 or 1:20)
    const mmssMatch = cleaned.match(/^(\d{1,2})\s*:\s*(\d{1,2}(?:\.\d+)?)$/);
    if (mmssMatch) {
      const mins = parseInt(mmssMatch[1], 10);
      const secs = parseFloat(mmssMatch[2]);
      if (!isNaN(mins) && !isNaN(secs)) {
        const total = mins * 60 + secs;
        return total > 0 ? total : null;
      }
    }
    const numMatch = cleaned.match(/(\d+(?:\.\d+)?)/);
    if (!numMatch) return null;
    const val = parseFloat(numMatch[1]);
    return !isNaN(val) && val > 0 ? val : null;
  };

  const extractSceneHeader = (rawLine: string): { inlineTitle?: string } | null => {
    const trimmedLine = rawLine
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/［/g, '[')
      .replace(/］/g, ']')
      .trim();
    if (!trimmedLine) return null;

    // Normalize optional markdown wrappers (#, **, __, >) and escaped brackets \[...\]
    const normalized = trimmedLine
      .replace(/^>+\s*/, '')
      .replace(/^#{1,6}\s*/, '')
      .replace(/^[-*•]\s*/, '')
      .replace(/^\*{1,3}(.*?)\*{1,3}$/, '$1')
      .replace(/^_{1,3}(.*?)_{1,3}$/, '$1')
      .replace(/\\(\[|\])/g, '$1')
      .trim();

    // Pattern 1: [ADEGAN 1], [ ADEGAN 6 ], [Adegan #6], [ADEGAN 6 - Judul], [SCENE 06:], [BAGIAN 6], etc.
    const bracketMatch = normalized.match(
      /^\[\s*(?:ADEGAN|SCENE|BAGIAN|PART|BAB)(?:\s*(?:#|KE[-\s]*)?\d+[^\]]*)?\s*\]\s*(?:[-–—:]\s*)?(.*)$/i
    );
    if (bracketMatch) {
      const insideBracketSuffix = normalized.match(
        /^\[\s*(?:ADEGAN|SCENE|BAGIAN|PART|BAB)\s*(?:#|KE[-\s]*)?\d*\s*[-–—:]\s*([^\]]+)\]/i
      );
      const trailing = (bracketMatch[1] || '').replace(/^\*{1,2}|\*{1,2}$/g, '').trim();
      const inlineTitle = trailing || insideBracketSuffix?.[1]?.trim() || undefined;
      return { inlineTitle };
    }

    // Pattern 2: Standalone numbered header without brackets:
    // e.g. "ADEGAN 6:", "Adegan #6 - Judul", "SCENE 6", "### ADEGAN 6: Judul"
    const bareHeaderMatch = normalized.match(
      /^(?:ADEGAN|SCENE|BAGIAN|PART|BAB)\s*(?:#|KE[-\s]*)?\d+\s*(?:[-–—:]\s*(.*))?$/i
    );
    if (bareHeaderMatch) {
      const trailing = (bareHeaderMatch[1] || '').replace(/^\*{1,2}|\*{1,2}$/g, '').trim();
      return { inlineTitle: trailing || undefined };
    }

    return null;
  };

  const stripMarkdownLabelDecor = (rawLine: string): string => {
    return rawLine
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .trim()
      .replace(/^>+\s*/, '')
      .replace(/^[-*•]\s+/, '')
      .replace(/^\d+[.)]\s+(?=\*{0,2}(?:judul|title|waktu|durasi|duration|time|prompt|visual|gambar|image|narasi|suara|audio|tts|naskah|voiceover|script)\b)/i, '')
      .replace(/^\*{1,2}([^*:]+)\*{1,2}\s*:/i, '$1:')
      .replace(/^\*{1,2}([^:]+:)\*{1,2}/i, '$1')
      .trim();
  };

  // Parser otomatis TANPA BATAS (Unlimited): mengenali semua variasi tag [ADEGAN X] / [ ADEGAN X ], Markdown, multi-baris, maupun paragraf bebas
  const parseBatchText = (text: string): Partial<Scene>[] => {
    const trimmed = text
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .trim();
    if (!trimmed) return [];

    const rawLines = trimmed.split('\n');
    const blocks: Array<{ inlineTitle?: string; lines: string[] }> = [];
    let currentBlock: { inlineTitle?: string; lines: string[] } | null = null;

    for (const rawLine of rawLines) {
      const header = extractSceneHeader(rawLine);
      if (header) {
        if (currentBlock) {
          blocks.push(currentBlock);
        }
        currentBlock = { inlineTitle: header.inlineTitle, lines: [] };
      } else if (currentBlock) {
        currentBlock.lines.push(rawLine);
      }
    }
    if (currentBlock) {
      blocks.push(currentBlock);
    }

    // Mode 1: Ditemukan tag/header adegan (berapapun jumlahnya — 5, 20, 50, 100+ — diproses 100% tanpa pemotongan)
    if (blocks.length > 0) {
      return blocks
        .filter((b) => Boolean(b.inlineTitle) || b.lines.some((l) => l.trim().length > 0))
        .map((block, idx) => {
          let title = block.inlineTitle || `Adegan ${idx + 1}`;
          let duration: number | null = null;
          const promptLines: string[] = [];
          const narrationLines: string[] = [];
          const unlabeledLines: string[] = [];
          let activeField: 'title' | 'duration' | 'prompt' | 'narration' | null = null;

          for (const rawLine of block.lines) {
            const trimmedLine = rawLine.trim();
            if (!trimmedLine) continue;
            // Lewati garis pemisah markdown seperti --- atau ===
            if (/^[-_*=]{3,}$/.test(trimmedLine)) {
              activeField = null;
              continue;
            }

            const cleaned = stripMarkdownLabelDecor(trimmedLine);

            if (/^(?:judul(?:\s+adegan)?|title|scene\s+title)\s*:\s*/i.test(cleaned)) {
              const val = cleaned.replace(/^(?:judul(?:\s+adegan)?|title|scene\s+title)\s*:\s*/i, '').replace(/^\*{1,2}|\*{1,2}$/g, '').trim();
              if (val) title = val;
              activeField = 'title';
            } else if (/^(?:waktu|durasi|duration|time|estimasi(?:\s+waktu)?)\s*:\s*/i.test(cleaned)) {
              const rawTime = cleaned.replace(/^(?:waktu|durasi|duration|time|estimasi(?:\s+waktu)?)\s*:\s*/i, '');
              const parsed = parseDurationValue(rawTime);
              if (parsed !== null) duration = parsed;
              activeField = 'duration';
            } else if (/^(?:(?:super)?prompt(?:\s+(?:visual|gambar|flow|image))?|visual(?:\s+prompt)?|gambar|image(?:\s+prompt)?)\s*:\s*/i.test(cleaned)) {
              const val = cleaned
                .replace(/^(?:(?:super)?prompt(?:\s+(?:visual|gambar|flow|image))?|visual(?:\s+prompt)?|gambar|image(?:\s+prompt)?)\s*:\s*/i, '')
                .trim();
              if (val) promptLines.push(val);
              activeField = 'prompt';
            } else if (/^(?:(?:naskah\s+)?narasi(?:\s+suara)?|suara|audio|tts|naskah|voiceover|vo|script|text)\s*:\s*/i.test(cleaned)) {
              const val = cleaned
                .replace(/^(?:(?:naskah\s+)?narasi(?:\s+suara)?|suara|audio|tts|naskah|voiceover|vo|script|text)\s*:\s*/i, '')
                .trim();
              if (val) narrationLines.push(val);
              activeField = 'narration';
            } else {
              // Baris lanjutan multi-baris untuk Prompt atau Narasi
              if (activeField === 'prompt') {
                promptLines.push(trimmedLine);
              } else if (activeField === 'narration') {
                narrationLines.push(trimmedLine);
              } else {
                unlabeledLines.push(trimmedLine);
              }
            }
          }

          const prompt = promptLines.join(' ').trim() || (!narrationLines.length && unlabeledLines.length > 1 ? unlabeledLines[1] : '');
          const narration = narrationLines.join(' ').trim() || unlabeledLines[0] || '';

          let finalDuration = duration ?? 6.0;
          if (duration === null && narration) {
            const words = narration.split(/\s+/).filter(Boolean).length;
            finalDuration = Math.max(4.0, Math.round((words * 0.35 + 1.2) * 10) / 10);
          }

          const finalPrompt =
            prompt ||
            (narration
              ? `Visualisasi untuk: "${narration.slice(0, 60)}...", ${styleEnhancers[visualStyle]}`
              : `Visual sinematik adegan ${idx + 1}, ${styleEnhancers[visualStyle]}`);

          return {
            order: idx + 1,
            title,
            targetDuration: finalDuration,
            imagePrompt: finalPrompt,
            narration: narration || `Narasi untuk adegan ${idx + 1}.`,
          };
        });
    }

    // Mode 2: Format Bebas — pemisah "---" atau paragraf terpisah baris kosong (unlimited)
    const separatorBlocks = /\n\s*---+\s*\n/.test(trimmed)
      ? trimmed.split(/\n\s*---+\s*\n/).filter((p) => p.trim().length > 0)
      : trimmed.split(/\n\s*\n/).filter((p) => p.trim().length > 0);

    return separatorBlocks.map((para, idx) => {
      const cleanPara = para.replace(/\n+/g, ' ').trim();
      const words = cleanPara.split(/\s+/).filter(Boolean).length;
      const autoDuration = Math.max(4.5, Math.round((words * 0.35 + 1.2) * 10) / 10);
      const title = `Adegan ${idx + 1}: ${cleanPara.slice(0, 28)}...`;
      const prompt = `Sinematografi memukau menggambarkan: ${cleanPara.slice(0, 80)}, ${styleEnhancers[visualStyle]}`;

      return {
        order: idx + 1,
        title,
        targetDuration: autoDuration,
        imagePrompt: prompt,
        narration: cleanPara,
      };
    });
  };

  const handleImportScriptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      if (content && content.trim()) {
        setInputText(content);
      }
    } catch (err) {
      console.error('Gagal membaca berkas naskah:', err);
    } finally {
      if (fileUploadRef.current) fileUploadRef.current.value = '';
    }
  };

  // Update preview ketika teks berubah
  React.useEffect(() => {
    const res = parseBatchText(inputText);
    setParsedPreview(res);
  }, [inputText, visualStyle]);

  const handleApplyBatchToProject = () => {
    const parsed = parseBatchText(inputText);
    if (parsed.length === 0) return;

    const existingSorted = [...project.scenes].sort((a, b) => a.order - b.order);
    const shouldAppend = mode === 'append' && existingSorted.length > 0;
    const baseOrder = shouldAppend ? existingSorted.length : 0;
    const motions: MotionType[] = ['ken-burns-in', 'ken-burns-out', 'pan-left', 'pan-right'];
    const transitions: TransitionType[] = ['crossfade', 'fade', 'slide-left', 'zoom-in'];
    const stamp = Date.now();

    const newScenes: Scene[] = parsed.map((p, idx) => {
      const order = baseOrder + idx + 1;
      const dur = p.targetDuration || 6.0;

      return {
        id: `sc-${stamp}-${order}-${Math.random().toString(36).slice(2, 6)}`,
        projectId: project.id,
        order,
        title: p.title || `Adegan ${order}`,
        imagePrompt: p.imagePrompt || `Visual sinematik adegan ${order}`,
        narration: p.narration || '',
        targetDuration: dur,
        actualAudioDuration: null,
        imageStatus: 'idle',
        audioStatus: 'idle',
        syncStatus: 'waiting',
        transition: transitions[idx % transitions.length],
        transitionDuration: 0.5,
        motion: motions[idx % motions.length],
        isLocked: false,
        syncMetadata: {
          audioStart: 0,
          audioEnd: dur,
          imageDisplayDuration: dur + 0.5,
          introDelay: 0.2,
          holdEnding: 0.3,
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });

    const combinedScenes = shouldAppend
      ? [...existingSorted, ...newScenes].map((s, idx) => ({ ...s, order: idx + 1 }))
      : newScenes;

    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: combinedScenes,
    });

    onUpdateProject(updatedProject);
    setSuccessMessage(
      shouldAppend
        ? `Berhasil menggabungkan ${newScenes.length} adegan baru (total sekarang: ${combinedScenes.length} adegan urut)!`
        : `Berhasil mengonversi ${newScenes.length} adegan ke Storyboard!`
    );

    setTimeout(() => {
      if (onClose) {
        onClose();
      } else {
        setActiveTab('storyboard');
      }
    }, 750);
  };

  return (
    <div className={`${onClose ? 'p-4 sm:p-6' : 'p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto'} space-y-4 sm:space-y-6 overflow-x-hidden`}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#1f2230]">
        <div>
          <h2 className="text-lg sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <Zap className="w-5 h-5 text-purple-400 shrink-0" />
            <span>Input Cepat Sekaligus ke Adegan</span>
            <span className="text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full bg-purple-950 text-purple-300 border border-purple-700/40">
              Otomatis Waktu & Prompt
            </span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Ketik atau tempel teks sekaligus. Sistem langsung memecah menjadi adegan, menghitung waktu durasi, menyusun superprompt visual Google Flow, dan naskah TTS Google AI Studio secara otomatis!
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0 flex-wrap">
          <input
            ref={fileUploadRef}
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            onChange={handleImportScriptFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileUploadRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-950/60 hover:bg-indigo-900/70 text-indigo-200 text-xs font-semibold border border-indigo-700/40 transition-colors"
            title="Unggah file naskah (.txt atau .md) berapapun jumlah adegannya"
          >
            <Upload className="w-3.5 h-3.5 text-indigo-400" />
            <span>Impor .TXT/.MD</span>
          </button>

          <button
            onClick={() => setInputText(SAMPLE_BATCH_TEXT)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141624] hover:bg-[#1a1d2e] text-zinc-300 text-xs font-semibold border border-[#262a3e] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5 text-purple-400" />
            <span>Muat Contoh Format</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setInputText('');
              setParsedPreview([]);
              setSuccessMessage(null);
            }}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium transition-colors"
          >
            Kosongkan
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-950/50 hover:bg-red-900/70 text-red-200 border border-red-700/40 text-xs font-bold transition-colors"
              title="Tutup Jendela Input Cepat"
            >
              <X className="w-3.5 h-3.5" />
              <span>Tutup</span>
            </button>
          )}
        </div>
      </div>

      {/* Pesan Sukses */}
      {successMessage && (
        <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/50 text-emerald-300 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Grid: Editor Teks Kiri + Pratinjau Adegan Kanan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Kolom Kiri: Input Teks & Opsi Gaya (6 Kolom) */}
        <div className="lg:col-span-6 space-y-4 min-w-0">
          <div className="p-4 rounded-2xl bg-[#0f111a] border border-[#202436] space-y-3.5 shadow-xl">
            <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
              <span className="font-bold text-white flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-purple-400" />
                <span>Area Pengetikan / Penempelan Naskah Cepat</span>
              </span>
              <span className="text-[11px] font-mono text-purple-300 bg-purple-950/50 border border-purple-700/40 px-2 py-0.5 rounded">
                Terdeteksi: <b>{parsedPreview.length} Adegan</b> · Tanpa Batas (Unlimited)
              </span>
            </div>

            <textarea
              rows={16}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={`Ketik dengan format tag:\n[ADEGAN 1]\nJudul: Judul Adegan\nWaktu: 6.5s\nPrompt: Deskripsi visual Google Flow\nNarasi: Naskah suara TTS...\n\nAtau tempel teks paragraf bebas biasa!`}
              className="w-full p-3.5 rounded-xl bg-[#08090e] border border-[#222638] text-zinc-200 text-xs font-mono leading-relaxed outline-none focus:border-purple-500 resize-none selection:bg-purple-600"
            />

            {/* Pengaturan Bawaan Gaya Visual & Mode Konversi */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">Gaya Visual Tambahan Prompt</label>
                <select
                  value={visualStyle}
                  onChange={(e) => setVisualStyle(e.target.value as any)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#141624] border border-[#262a3e] text-white outline-none focus:border-purple-500 text-xs"
                >
                  <option value="cinematic">Sinematik 8K (Lensa Film Teal/Orange)</option>
                  <option value="hyperreal">Fotorealistik Studio (Hasselblad 100MP)</option>
                  <option value="anime">Anime Sinematik (Gaya Makoto Shinkai)</option>
                  <option value="documentary">Dokumenter 35mm (Film Grain Autentik)</option>
                  <option value="3d">Render 3D Octane (Futuristik & Kaca)</option>
                </select>
              </div>

              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">Tindakan Pada Adegan Proyek</label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as 'replace' | 'append')}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#141624] border border-[#262a3e] text-white outline-none focus:border-purple-500 text-xs"
                >
                  <option value="append">
                    Gabungkan Urut ke Akhir Proyek (Saat Ini: {project.scenes.length} Adegan)
                  </option>
                  <option value="replace">Ganti Semua Adegan Proyek (Mulai Ulang dari #1)</option>
                </select>
              </div>
            </div>

            {mode === 'replace' && project.scenes.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] leading-relaxed">
                Perhatian: Mode "Ganti Semua" akan menimpa <b>{project.scenes.length} adegan</b> yang sudah ada di timeline. Pilih <b>Gabungkan Urut</b> bila ingin menambah adegan lanjutan agar seluruh sesi menjadi satu video utuh.
              </div>
            )}

            {/* Tombol Eksekusi Konversi */}
            <div className="pt-2">
              <button
                disabled={parsedPreview.length === 0}
                onClick={handleApplyBatchToProject}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-violet-600 hover:from-purple-500 hover:to-indigo-500 disabled:opacity-40 text-white text-xs sm:text-sm font-bold shadow-xl shadow-purple-950/50 flex items-center justify-center gap-2 transition-all hover:scale-[1.01] active:scale-95"
              >
                <Zap className="w-4 h-4 fill-white" />
                <span>Konversi Otomatis {parsedPreview.length} Adegan ke Storyboard</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Panduan Format Penulisan */}
          <div className="p-4 rounded-xl bg-[#0a0b12] border border-[#1b1e2c] space-y-2 text-xs text-zinc-400">
            <div className="font-bold text-zinc-300 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-purple-400" />
              <span>Petunjuk Format Penulisan Fleksibel (Tanpa Batas Jumlah Adegan)</span>
            </div>
            <ul className="list-disc list-inside space-y-1 text-[11px] text-zinc-400 leading-relaxed">
              <li><b>Format Tag Fleksibel:</b> Mendukung <code className="text-purple-300">[ADEGAN 1]</code>, <code className="text-purple-300">[Adegan #6]</code>, <code className="text-purple-300">ADEGAN 6:</code>, maupun format Markdown dari AI (<i>**Judul:**</i>, <i>Waktu:</i>, <i>Prompt:</i>, <i>Narasi:</i> multi-baris).</li>
              <li><b>Format Bebas Cepat:</b> Tempel naskah paragraf demi paragraf (dipisahkan baris kosong atau <code className="text-purple-300">---</code>). Berapapun jumlah adegan (20, 50, 100+) diproses utuh tanpa batas.</li>
            </ul>
          </div>
        </div>

        {/* Kolom Kanan: Pratinjau Hasil Pembagian Adegan (6 Kolom) */}
        <div className="lg:col-span-6 space-y-3 min-w-0">
          <div className="flex items-center justify-between text-xs px-1">
            <span className="font-bold text-zinc-300 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-indigo-400" />
              <span>Pratinjau Hasil Pecahan ({parsedPreview.length} Adegan)</span>
            </span>
            <span className="text-[11px] text-zinc-500">Otomatis siap render</span>
          </div>

          <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
            {parsedPreview.length === 0 ? (
              <div className="p-12 text-center rounded-2xl bg-[#0f111a] border border-[#202436] space-y-2">
                <Clapperboard className="w-10 h-10 text-zinc-600 mx-auto" />
                <div className="text-xs font-bold text-zinc-400">Belum ada adegan yang terdeteksi</div>
                <p className="text-[11px] text-zinc-500">
                  Tulis atau tempel teks di sebelah kiri untuk melihat adegan otomatis tersusun di sini.
                </p>
              </div>
            ) : (
              parsedPreview.map((sc, i) => (
                <div
                  key={i}
                  className="p-3.5 rounded-xl bg-[#10121b] border border-[#1e2230] space-y-2.5 text-xs transition-all hover:border-purple-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold text-purple-400 bg-purple-950/60 px-2 py-0.5 rounded border border-purple-800/40">
                      ADEGAN #{String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="font-mono text-zinc-400 text-[10px] flex items-center gap-1">
                      <Clock className="w-3 h-3 text-purple-400" />
                      <span>{sc.targetDuration} detik</span>
                    </span>
                  </div>

                  <div className="font-bold text-white text-xs truncate">
                    {sc.title}
                  </div>

                  {/* Naskah Suara TTS */}
                  <div className="space-y-1 bg-[#0b0c12] p-2.5 rounded-lg border border-[#1c1f2c]">
                    <div className="text-[10px] font-bold text-zinc-400 flex items-center gap-1">
                      <Volume2 className="w-3 h-3 text-purple-400" />
                      <span>Narasi Suara (TTS):</span>
                    </div>
                    <p className="text-[11px] text-zinc-300 leading-relaxed line-clamp-3">
                      {sc.narration}
                    </p>
                  </div>

                  {/* Prompt Visual Flow */}
                  <div className="space-y-1 bg-[#0b0c12] p-2.5 rounded-lg border border-[#1c1f2c]">
                    <div className="text-[10px] font-bold text-indigo-400 flex items-center gap-1">
                      <ImageIcon className="w-3 h-3 text-indigo-400" />
                      <span>Superprompt Visual Google Flow:</span>
                    </div>
                    <p className="text-[11px] font-mono text-indigo-200/90 leading-relaxed line-clamp-2">
                      {sc.imagePrompt}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
