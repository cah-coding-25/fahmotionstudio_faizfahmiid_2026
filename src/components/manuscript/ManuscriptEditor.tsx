import React, { useState, useRef, useEffect } from 'react';
import { Project, ManuscriptSection, Scene } from '../../types';
import {
  FileText,
  Bold,
  Italic,
  Underline,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Quote,
  Undo2,
  Redo2,
  Search,
  Save,
  Clock,
  Sparkles,
  Download,
  Upload,
  History,
  Trash2,
  Plus,
  ArrowRight,
  CheckCircle,
  Eye,
  Sliders,
  Copy,
  Check
} from 'lucide-react';
import { SyncEngine } from '../../services/syncEngine';

interface ManuscriptEditorProps {
  project: Project;
  onUpdateProject: (p: Project) => void;
  onNavigateToStoryboard: () => void;
}

export const ManuscriptEditor: React.FC<ManuscriptEditorProps> = ({
  project,
  onUpdateProject,
  onNavigateToStoryboard,
}) => {
  const manuscript = project.manuscript;
  const [content, setContent] = useState(manuscript.content);
  const [documentTitle, setDocumentTitle] = useState(manuscript.documentTitle);
  const [sections, setSections] = useState<ManuscriptSection[]>(manuscript.sections || []);
  const [searchTerm, setSearchTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showConvertModal, setShowConvertModal] = useState(false);
  const [copied, setCopied] = useState(false);

  // Conversion settings
  const [numScenes, setNumScenes] = useState(4);
  const [targetDuration, setTargetDuration] = useState(30);
  const [narrationStyle, setNarrationStyle] = useState<'Cinematic' | 'Documentary' | 'Conversational' | 'Dynamic'>('Cinematic');
  const [visualStyle, setVisualStyle] = useState<'Photorealistic 8k' | 'Cyberpunk Sci-Fi' | 'Cinematic 35mm Film' | 'Minimalist Studio'>('Cinematic 35mm Film');
  const [proposedScenes, setProposedScenes] = useState<Partial<Scene>[]>([]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setContent(project.manuscript.content || '');
    setDocumentTitle(project.manuscript.documentTitle || '');
    setSections(project.manuscript.sections || []);
  }, [project.id]);

  // Calculate live statistics
  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
  const charCount = content.length;
  // Standard professional narration speed: ~140 words per minute (2.33 words/sec)
  const estimatedDuration = Math.ceil((wordCount / 140) * 60);

  // Autosave when content changes (debounced)
  useEffect(() => {
    const timer = setTimeout(() => {
      onUpdateProject({
        ...project,
        manuscript: {
          ...project.manuscript,
          documentTitle,
          content,
          wordCount,
          characterCount: charCount,
          estimatedDurationSeconds: estimatedDuration,
          lastSavedAt: new Date().toISOString(),
        },
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [content, documentTitle, wordCount, charCount, estimatedDuration]);

  // Text formatting helpers
  const applyFormat = (prefix: string, suffix: string = '') => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = content.substring(start, end);
    const replacement = `${prefix}${selected || 'text'}${suffix}`;
    const newContent = content.substring(0, start) + replacement + content.substring(end);
    setContent(newContent);

    setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(start + prefix.length, start + prefix.length + (selected.length || 4));
    }, 50);
  };

  const handleFindReplace = () => {
    if (!searchTerm) return;
    const updated = content.replaceAll(searchTerm, replaceTerm);
    setContent(updated);
  };

  const saveHistorySnapshot = () => {
    const newEntry = {
      id: 'hist-' + Date.now(),
      timestamp: new Date().toISOString(),
      title: `Snapshot (${wordCount} words)`,
      content,
      wordCount,
    };
    onUpdateProject({
      ...project,
      manuscript: {
        ...project.manuscript,
        history: [newEntry, ...(project.manuscript.history || [])],
      },
    });
  };

  // Import TXT or Markdown file
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) {
        setContent(text);
        setDocumentTitle(file.name.replace(/\.[^/.]+$/, ''));
      }
    };
    reader.readAsText(file);
  };

  // Export TXT or Markdown
  const handleExportText = (format: 'md' | 'txt') => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${documentTitle.replace(/\s+/g, '_')}.${format}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Convert Manuscript to Storyboard logic
  const generateSceneProposals = () => {
    const cleanContent = content.trim();
    if (!cleanContent) return;

    // Split paragraphs
    const paragraphs = cleanContent
      .split(/\n\s*\n/)
      .map(p => p.trim())
      .filter(p => p.length > 0 && !p.startsWith('# '));

    const count = Math.min(numScenes, Math.max(2, paragraphs.length));
    const targetSceneDuration = Math.round(targetDuration / count);
    const results: Partial<Scene>[] = [];

    const styleSuperpromptMap: Record<string, string> = {
      'Photorealistic 8k': '8k resolution, ultra-photorealistic, cinematic lighting, Hasselblad H6D-100c, extremely detailed textures, natural bokeh, octane render.',
      'Cyberpunk Sci-Fi': 'Cyberpunk aesthetic, glowing neon indigo and violet light trails, futuristic hologram interface, volumetric atmospheric fog, Unreal Engine 5 render.',
      'Cinematic 35mm Film': 'Shot on 35mm Panavision anamorphic lens, Kodak Vision3 500T, subtle film grain, cinematic depth of field, dramatic atmospheric lighting.',
      'Minimalist Studio': 'High-end corporate editorial, clean architectural studio background, soft daylight, elegant neutral palette, minimalist sophistication.',
    };

    const visualAesthetic = styleSuperpromptMap[visualStyle] || styleSuperpromptMap['Cinematic 35mm Film'];

    for (let i = 0; i < count; i++) {
      const paraIndex = Math.min(paragraphs.length - 1, Math.floor((i / count) * paragraphs.length));
      const narrationText = paragraphs[paraIndex] || `Scene ${i + 1} narrative segment.`;
      
      // Extract title from first few words
      const rawTitle = narrationText.split('.')[0].replace(/^[#*-]\s*/, '').slice(0, 32);
      const title = rawTitle.length > 0 ? rawTitle : `Scene ${i + 1}`;

      const superprompt = `Cinematic visual capturing: ${narrationText.slice(0, 120)}. ${visualAesthetic} High production value, award-winning cinematography.`;

      results.push({
        id: `sc-${Date.now()}-${i + 1}`,
        order: i + 1,
        title,
        narration: narrationText,
        imagePrompt: superprompt,
        targetDuration: targetSceneDuration,
        actualAudioDuration: null,
        imageStatus: 'idle',
        audioStatus: 'idle',
        syncStatus: 'waiting',
        transition: i === 0 ? 'fade' : 'crossfade',
        transitionDuration: 0.5,
        motion: i % 2 === 0 ? 'ken-burns-in' : 'ken-burns-out',
        isLocked: false,
        syncMetadata: {
          audioStart: i * targetSceneDuration,
          audioEnd: (i + 1) * targetSceneDuration,
          imageDisplayDuration: targetSceneDuration + 0.5,
          introDelay: 0.2,
          holdEnding: 0.3,
        },
      });
    }

    setProposedScenes(results);
    setShowConvertModal(true);
  };

  const handleAcceptScenes = () => {
    if (proposedScenes.length === 0) return;

    const newScenes: Scene[] = proposedScenes.map((s, idx) => ({
      id: s.id || `sc-${Date.now()}-${idx + 1}`,
      projectId: project.id,
      order: idx + 1,
      title: s.title || `Scene ${idx + 1}`,
      imagePrompt: s.imagePrompt || '',
      narration: s.narration || '',
      targetDuration: s.targetDuration || 6,
      actualAudioDuration: null,
      imageStatus: 'idle',
      audioStatus: 'idle',
      syncStatus: 'waiting',
      transition: s.transition || 'crossfade',
      transitionDuration: s.transitionDuration || 0.5,
      motion: s.motion || 'ken-burns-in',
      isLocked: false,
      syncMetadata: s.syncMetadata || {
        audioStart: 0,
        audioEnd: 6,
        imageDisplayDuration: 6.5,
        introDelay: 0.2,
        holdEnding: 0.3,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }));

    const updatedProject = SyncEngine.synchronizeProject({
      ...project,
      scenes: newScenes,
    });

    onUpdateProject(updatedProject);
    setShowConvertModal(false);
    onNavigateToStoryboard();
  };

  return (
    <div className="p-3 sm:p-5 lg:p-6 max-w-6xl mx-auto space-y-4 sm:space-y-5">
      {/* Top Header & Conversion Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#1d202e]">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2">
            <span>Professional Manuscript Editor</span>
            <span className="text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-purple-950 text-purple-300 border border-purple-800/40">Primary Workspace</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Write your authoritative narration manuscript. When ready, convert it directly into synchronized storyboard scenes.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            onClick={saveHistorySnapshot}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141622] hover:bg-[#1a1d2c] text-zinc-300 text-xs font-semibold border border-[#272b3c] transition-colors"
            title="Create manual history snapshot"
          >
            <History className="w-3.5 h-3.5 text-zinc-400" />
            <span>Snapshot</span>
          </button>

          <button
            onClick={generateSceneProposals}
            className="flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-violet-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-purple-950/40 transition-all hover:scale-[1.02] active:scale-95"
          >
            <Sparkles className="w-4 h-4" />
            <span className="hidden sm:inline">Convert Manuscript to Storyboard</span>
            <span className="sm:hidden">Convert to Scenes</span>
          </button>
        </div>
      </div>

      {/* Editor Container */}
      <div className="rounded-2xl bg-[#0f111a] border border-[#202436] shadow-2xl overflow-hidden flex flex-col">
        {/* Document Title Input */}
        <div className="p-3 sm:p-4 border-b border-[#1c2030] bg-[#121420]/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <input
            type="text"
            value={documentTitle}
            onChange={(e) => setDocumentTitle(e.target.value)}
            placeholder="Document Title..."
            className="bg-transparent text-base sm:text-lg font-bold text-white tracking-tight placeholder-zinc-600 outline-none w-full max-w-xl focus:text-purple-200 transition-colors"
          />

          <div className="flex items-center gap-2 sm:gap-4 text-xs text-zinc-400">
            <span className="flex items-center gap-1 font-mono text-[11px] sm:text-xs">
              <Clock className="w-3.5 h-3.5 text-purple-400" />
              <span>{Math.floor(estimatedDuration / 60)}m {estimatedDuration % 60}s</span>
            </span>
            <span className="text-zinc-600">|</span>
            <span className="font-mono text-zinc-300 text-[11px] sm:text-xs">{wordCount} words</span>
            <span className="text-zinc-600">|</span>
            <span className="font-mono text-zinc-400 text-[11px] sm:text-xs">{charCount} chars</span>
          </div>
        </div>

        {/* Toolbar (Touch scrollable on mobile) */}
        <div className="px-3 sm:px-4 py-2 bg-[#141624] border-b border-[#1c2030] flex items-center justify-between gap-2 text-zinc-300 overflow-x-auto">
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => applyFormat('**', '**')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Bold (**text**)"
            >
              <Bold className="w-4 h-4" />
            </button>
            <button
              onClick={() => applyFormat('*', '*')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Italic (*text*)"
            >
              <Italic className="w-4 h-4" />
            </button>
            <button
              onClick={() => applyFormat('<u>', '</u>')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Underline"
            >
              <Underline className="w-4 h-4" />
            </button>
            
            <div className="w-[1px] h-4 bg-zinc-700/60 mx-1" />

            <button
              onClick={() => applyFormat('# ')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Heading 1"
            >
              <Heading1 className="w-4 h-4" />
            </button>
            <button
              onClick={() => applyFormat('## ')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Heading 2"
            >
              <Heading2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => applyFormat('### ')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Heading 3"
            >
              <Heading3 className="w-4 h-4" />
            </button>

            <div className="w-[1px] h-4 bg-zinc-700/60 mx-1" />

            <button
              onClick={() => applyFormat('- ')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Bullet List"
            >
              <List className="w-4 h-4" />
            </button>
            <button
              onClick={() => applyFormat('1. ')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Numbered List"
            >
              <ListOrdered className="w-4 h-4" />
            </button>
            <button
              onClick={() => applyFormat('> ')}
              className="p-1.5 rounded hover:bg-[#202436] hover:text-white"
              title="Quote"
            >
              <Quote className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-xs shrink-0">
            <button
              onClick={() => setShowFindReplace(!showFindReplace)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors ${
                showFindReplace ? 'bg-purple-600 text-white' : 'hover:bg-[#202436] text-zinc-300'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Find & Replace</span>
            </button>

            <div className="w-[1px] h-4 bg-zinc-700/60 mx-1" />

            <label className="flex items-center gap-1 px-2.5 py-1 rounded hover:bg-[#202436] text-zinc-300 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Import</span>
              <input type="file" accept=".txt,.md" onChange={handleFileUpload} className="hidden" />
            </label>

            <button
              onClick={() => handleExportText('md')}
              className="flex items-center gap-1 px-2.5 py-1 rounded hover:bg-[#202436] text-zinc-300"
              title="Export as Markdown"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export</span>
            </button>
          </div>
        </div>

        {/* Find and Replace Bar */}
        {showFindReplace && (
          <div className="px-3 sm:px-4 py-2.5 bg-[#171a2a] border-b border-[#24283c] flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              placeholder="Find text..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="px-2.5 py-1 rounded bg-[#0b0c12] border border-[#2a2f45] text-zinc-200 outline-none w-36 sm:w-48 focus:border-purple-500"
            />
            <input
              type="text"
              placeholder="Replace with..."
              value={replaceTerm}
              onChange={(e) => setReplaceTerm(e.target.value)}
              className="px-2.5 py-1 rounded bg-[#0b0c12] border border-[#2a2f45] text-zinc-200 outline-none w-36 sm:w-48 focus:border-purple-500"
            />
            <button
              onClick={handleFindReplace}
              className="px-3 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-semibold"
            >
              Replace
            </button>
          </div>
        )}

        {/* Text Area */}
        <div className="p-4 sm:p-6 flex-1 min-h-[360px] sm:min-h-[460px]">
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Write or paste your full video manuscript here. Use headings (#, ##) and paragraphs to structure your thought..."
            className="w-full h-full min-h-[340px] sm:min-h-[440px] bg-transparent text-zinc-200 text-sm leading-relaxed resize-none outline-none font-sans placeholder-zinc-600 selection:bg-purple-700 selection:text-white"
          />
        </div>

        {/* Footer info */}
        <div className="px-3 sm:px-4 py-2 border-t border-[#1a1d2c] bg-[#0c0d14] flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-zinc-500 gap-1">
          <span>Autosave active. Persisted in IndexedDB.</span>
          <span>Last saved: {new Date(manuscript.lastSavedAt).toLocaleTimeString()}</span>
        </div>
      </div>

      {/* CONVERT MANUSCRIPT TO STORYBOARD MODAL */}
      {/* MODAL KONVERSI NASKAH KE STORYBOARD */}
      {showConvertModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-[#121420] border border-[#292e44] rounded-2xl w-full max-w-4xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
            {/* Header Modal */}
            <div className="p-4 sm:p-5 border-b border-[#21263a] bg-[#161828] flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold text-purple-400 uppercase tracking-widest">Segmentasi Cerdas</div>
                <h2 className="text-base sm:text-xl font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-purple-400 shrink-0" />
                  <span>Konversi Naskah ke Storyboard</span>
                </h2>
              </div>
              <button
                onClick={() => setShowConvertModal(false)}
                className="text-zinc-400 hover:text-white text-lg font-bold p-1"
              >
                ✕
              </button>
            </div>

            {/* Pengaturan Konversi */}
            <div className="p-4 sm:p-5 border-b border-[#21263a] bg-[#141624] grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 text-xs">
              <div>
                <label className="text-zinc-400 font-semibold block mb-1">Target Jumlah Adegan</label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={numScenes}
                  onChange={(e) => {
                    setNumScenes(Number(e.target.value));
                    setTimeout(generateSceneProposals, 50);
                  }}
                  className="w-full px-2.5 py-1.5 rounded bg-[#0c0e16] border border-[#282d42] text-white outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="text-zinc-400 font-semibold block mb-1">Target Total Durasi</label>
                <select
                  value={targetDuration}
                  onChange={(e) => {
                    setTargetDuration(Number(e.target.value));
                    setTimeout(generateSceneProposals, 50);
                  }}
                  className="w-full px-2.5 py-1.5 rounded bg-[#0c0e16] border border-[#282d42] text-white outline-none focus:border-purple-500"
                >
                  <option value={15}>15 Detik (Shorts / Reels)</option>
                  <option value={30}>30 Detik (Standar Spot)</option>
                  <option value={45}>45 Detik (Mendalam)</option>
                  <option value={60}>60 Detik (1 Menit Penuh)</option>
                  <option value={90}>90 Detik (Format Panjang)</option>
                </select>
              </div>

              <div>
                <label className="text-zinc-400 font-semibold block mb-1">Gaya Narasi Suara</label>
                <select
                  value={narrationStyle}
                  onChange={(e) => {
                    setNarrationStyle(e.target.value as any);
                    setTimeout(generateSceneProposals, 50);
                  }}
                  className="w-full px-2.5 py-1.5 rounded bg-[#0c0e16] border border-[#282d42] text-white outline-none focus:border-purple-500"
                >
                  <option value="Cinematic">Dokumenter Sinematik</option>
                  <option value="Documentary">Otoritatif Historis</option>
                  <option value="Conversational">Santai & Percakapan</option>
                  <option value="Dynamic">Energik & Dinamis</option>
                </select>
              </div>

              <div>
                <label className="text-zinc-400 font-semibold block mb-1">Arah Seni Visual</label>
                <select
                  value={visualStyle}
                  onChange={(e) => {
                    setVisualStyle(e.target.value as any);
                    setTimeout(generateSceneProposals, 50);
                  }}
                  className="w-full px-2.5 py-1.5 rounded bg-[#0c0e16] border border-[#282d42] text-white outline-none focus:border-purple-500"
                >
                  <option value="Photorealistic 8k">Fotorealistik 8K Octane</option>
                  <option value="Cinematic 35mm Film">Sinematik Film 35mm</option>
                  <option value="Cyberpunk Sci-Fi">Cyberpunk Neon Sci-Fi</option>
                  <option value="Minimalist Studio">Studio Minimalis Elegan</option>
                </select>
              </div>
            </div>

            {/* Pratinjau Usulan Adegan */}
            <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-3">
              <div className="text-xs text-zinc-400 mb-2 font-medium">
                Tinjau struktur adegan yang diusulkan di bawah ini. Naskah asli Anda akan tetap utuh tanpa diubah.
              </div>

              {proposedScenes.map((sc, idx) => (
                <div key={idx} className="p-3.5 rounded-xl bg-[#171a28] border border-[#262b3e] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-purple-400">ADEGAN {String(idx + 1).padStart(2, '0')}: {sc.title}</span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                      ~{sc.targetDuration}d
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[10px] uppercase font-bold text-zinc-500">Naskah Narasi Suara:</div>
                    <div className="p-2 rounded bg-[#0f111a] text-zinc-300 font-sans leading-relaxed">
                      {sc.narration}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[10px] uppercase font-bold text-indigo-400">Superprompt Gambar Google Flow:</div>
                    <div className="p-2 rounded bg-[#0f111a] text-indigo-200/90 font-mono text-[11px] leading-relaxed border-l-2 border-indigo-500 break-words">
                      {sc.imagePrompt}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Aksi Modal */}
            <div className="p-4 border-t border-[#21263a] bg-[#161828] flex items-center justify-between gap-2">
              <button
                onClick={() => setShowConvertModal(false)}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold"
              >
                Batal
              </button>

              <button
                onClick={handleAcceptScenes}
                className="flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-lg shadow-purple-900/40"
              >
                <Check className="w-4 h-4 shrink-0" />
                <span>Setujui & Buka Storyboard ({proposedScenes.length} Adegan)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
