/**
 * FAH Connector — Chrome Native Side Panel Script v1.4.0
 * Runs cleanly outside Google Flow / AI Studio DOM.
 * Mirrors direct FileSystemDirectoryHandle writes to FAH_Studio/audio & gambar when linked.
 */

document.addEventListener('DOMContentLoaded', () => {
  const modeTitle = document.getElementById('sp-mode-title');
  const modeSub = document.getElementById('sp-mode-sub');
  const statusBadge = document.getElementById('sp-status-badge');
  const btnPower = document.getElementById('sp-btn-power');
  const quotaBanner = document.getElementById('sp-quota-banner');
  const quotaText = document.getElementById('sp-quota-text');

  const bridgeBadge = document.getElementById('sp-bridge-badge');
  const aiStudioState = document.getElementById('sp-aistudio-state');
  const flowState = document.getElementById('sp-flow-state');

  const resBadge = document.getElementById('sp-res-badge');
  const btnRes1K = document.getElementById('sp-btn-res-1k');
  const btnRes2K = document.getElementById('sp-btn-res-2k');

  const btnPickFolder = document.getElementById('sp-btn-pick-folder');
  const btnResetDir = document.getElementById('sp-btn-reset-dir');
  const folderLabel = document.getElementById('sp-folder-label');
  const handleStatus = document.getElementById('sp-handle-status');

  const jobBadge = document.getElementById('sp-job-badge');
  const sceneTitle = document.getElementById('sp-scene-title');
  const quoteBox = document.getElementById('sp-quote-box');
  const stepCounter = document.getElementById('sp-step-counter');
  const consoleBox = document.getElementById('sp-console-box');

  const btnClear = document.getElementById('sp-btn-clear');
  const btnCheck = document.getElementById('sp-btn-check');
  const btnDashboard = document.getElementById('sp-btn-dashboard');

  let automationEnabled = true;
  let flowResolution = '1K';
  let audioDirHandle = null;
  let imageDirHandle = null;
  let logs = [];

  // ==========================================
  // INDEXEDDB HANDLES (EXTENSION ORIGIN)
  // ==========================================
  function openHandleDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('fah_ext_handles', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('handles')) {
          req.result.createObjectStore('handles');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveHandle(key, handle) {
    try {
      const db = await openHandleDB();
      const tx = db.transaction('handles', 'readwrite');
      if (handle) tx.objectStore('handles').put(handle, key);
      else tx.objectStore('handles').delete(key);
    } catch {}
  }

  async function loadHandle(key) {
    try {
      const db = await openHandleDB();
      return await new Promise((resolve) => {
        const tx = db.transaction('handles', 'readonly');
        const req = tx.objectStore('handles').get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async function notifyBackgroundSidePanelSync() {
    const check = async (h) => {
      if (!h) return false;
      try {
        return (await h.queryPermission({ mode: 'readwrite' })) === 'granted';
      } catch {
        return false;
      }
    };
    const [audioOk, imageOk] = await Promise.all([check(audioDirHandle), check(imageDirHandle)]);
    chrome.runtime.sendMessage({
      type: 'FAH_SET_SIDEPANEL_FOLDER_SYNC',
      audio: audioOk,
      image: imageOk,
    }).catch(() => {});

    if (audioOk || imageOk) {
      handleStatus.innerHTML =
        '<span style="color:#4ade80;">✓ Izin tulis langsung FAH_Studio aktif — file langsung tersimpan ke folder pilihan tanpa duplikat di Downloads.</span>';
    }
  }

  async function restoreHandles() {
    const [aud, img] = await Promise.all([loadHandle('fah_audio_dir'), loadHandle('fah_image_dir')]);
    audioDirHandle = aud;
    imageDirHandle = img;
    await notifyBackgroundSidePanelSync();
  }

  restoreHandles();

  async function writeDataUrlToHandle(type, filename, dataUrl) {
    const dir = type === 'audio' ? audioDirHandle : imageDirHandle;
    if (!dir || !dataUrl || !dataUrl.startsWith('data:')) return false;
    try {
      let perm = await dir.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        perm = await dir.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') return false;
      const resp = await fetch(dataUrl);
      const blob = await resp.blob();
      const fh = await dir.getFileHandle(filename, { create: true });
      const wr = await fh.createWritable();
      await wr.write(blob);
      await wr.close();
      return true;
    } catch {
      return false;
    }
  }

  const recentLogTimestamps = new Map();

  function appendLog(msg) {
    const line = msg.startsWith('[') ? msg : `[${new Date().toLocaleTimeString()}] ${msg}`;
    const now = Date.now();
    const prevTs = recentLogTimestamps.get(line);
    if (prevTs && now - prevTs < 3500) return;
    recentLogTimestamps.set(line, now);
    if (recentLogTimestamps.size > 40) {
      const oldestKey = recentLogTimestamps.keys().next().value;
      recentLogTimestamps.delete(oldestKey);
    }
    logs.push(line);
    if (logs.length > 60) logs.shift();
    if (consoleBox) {
      consoleBox.innerHTML = logs
        .map((l) => `<div style="margin-bottom:3px;word-break:break-word;">${escapeHtml(l)}</div>`)
        .join('');
      consoleBox.scrollTop = consoleBox.scrollHeight;
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function setStepUI(step, jobType) {
    if (stepCounter) stepCounter.textContent = `${step || 0}/5`;
    const isFlow = jobType === 'image';
    const labels = isFlow
      ? [
          '1. Tempel prompt ke kolom chat Flow',
          '2. Klik panah kanan (->) terpercaya',
          '3. Tunggu gambar selesai dibuat',
          `4. Klik ⋮ → Download → ${flowResolution} ke FAH_Studio`,
          '5. Kirim gambar ke website & sinkron audio',
        ]
      : [
          '1. Tempel narasi ke kolom AI Studio',
          '2. Klik tombol Run (Ctrl + Enter)',
          '3. Tunggu sintesis selesai & tombol Unduh',
          '4. Unduh file WAV valid ke FAH_Studio',
          '5. Kirim WAV ke website Studio',
        ];
    for (let i = 1; i <= 5; i++) {
      const el = document.getElementById(`sp-step-${i}`);
      const txtEl = document.getElementById(`sp-step-${i}-txt`);
      if (txtEl) txtEl.textContent = labels[i - 1];
      if (!el) continue;
      const dot = el.querySelector('.step-dot');
      if (i < step) {
        el.style.color = '#4ade80';
        el.style.fontWeight = 'normal';
        if (dot) dot.style.background = '#4ade80';
      } else if (i === step) {
        el.style.color = '#38bdf8';
        el.style.fontWeight = 'bold';
        if (dot) dot.style.background = '#38bdf8';
      } else {
        el.style.color = '#64748b';
        el.style.fontWeight = 'normal';
        if (dot) dot.style.background = '#475569';
      }
    }
  }

  function updatePowerUI(enabled) {
    automationEnabled = Boolean(enabled);
    statusBadge.className = `badge ${automationEnabled ? 'badge-on' : 'badge-off'}`;
    statusBadge.textContent = automationEnabled ? 'AKTIF' : 'STANDBY';
    btnPower.textContent = automationEnabled ? 'Matikan' : 'Aktifkan';
  }

  function updateResUI(res) {
    flowResolution = res === '2K' ? '2K' : '1K';
    resBadge.textContent = flowResolution;
    btnRes1K.className = `res-btn ${flowResolution === '1K' ? 'active' : ''}`;
    btnRes2K.className = `res-btn ${flowResolution === '2K' ? 'active' : ''}`;
  }

  function updateFolderLabel(folders) {
    if (!folders) return;
    const aud = folders.audioFolder || 'fah-motionforge-v1.4.0/FAH_Studio/audio';
    const img = folders.imageFolder || 'fah-motionforge-v1.4.0/FAH_Studio/gambar';
    folderLabel.innerHTML = `Audio: ${escapeHtml(aud)}<br/>Gambar: ${escapeHtml(img)}`;
  }

  function refreshState() {
    chrome.runtime.sendMessage({ type: 'FAH_PING' }, (res) => {
      if (!res) return;
      updatePowerUI(res.automationEnabled !== undefined ? res.automationEnabled : true);
      updateResUI(res.flowResolution || '1K');
      updateFolderLabel(res.folders);

      if (res.studioConnected) {
        bridgeBadge.className = 'badge badge-on';
        bridgeBadge.textContent = 'Terhubung';
      } else {
        bridgeBadge.className = 'badge badge-off';
        bridgeBadge.textContent = 'Siaga';
      }

      aiStudioState.textContent = res.aiStudioReady ? 'Siap' : 'Belum Terbuka';
      aiStudioState.style.color = res.aiStudioReady ? '#4ade80' : '#94a3b8';
      flowState.textContent = res.flowReady ? 'Siap' : 'Belum Terbuka';
      flowState.style.color = res.flowReady ? '#4ade80' : '#94a3b8';

      if (res.panelSnapshot) {
        applySnapshot(res.panelSnapshot);
      }
    });
  }

  function applySnapshot(snap) {
    if (!snap) return;
    if (snap.jobType === 'image') {
      modeTitle.textContent = 'FAH MOTIONFORGE · FLOW';
      modeSub.textContent = `Stealth Side Panel • Default ${flowResolution} • Zero Modifikasi DOM`;
    } else if (snap.jobType === 'audio') {
      modeTitle.textContent = 'FAH MOTIONFORGE · AI STUDIO';
      modeSub.textContent = 'Stealth Side Panel • Audio WAV Asli';
    }
    if (snap.sceneTitle) sceneTitle.textContent = snap.sceneTitle;
    if (snap.quote) quoteBox.textContent = snap.quote;
    if (snap.badge) {
      jobBadge.textContent = snap.badge;
      jobBadge.style.color =
        snap.badge === 'SELESAI'
          ? '#4ade80'
          : snap.badge === 'GAGAL' || snap.badge === 'DIHENTIKAN'
          ? '#f87171'
          : snap.badge === 'KUOTA HABIS' || snap.badge === 'DIJEDA'
          ? '#fbbf24'
          : '#38bdf8';
    }
    if (typeof snap.step === 'number') {
      setStepUI(snap.step, snap.jobType);
    }
    if (snap.quotaExhausted) {
      quotaBanner.style.display = 'block';
      if (snap.quotaMessage) quotaText.textContent = snap.quotaMessage;
    } else if (snap.badge === 'PROSES' || snap.badge === 'SELESAI' || snap.badge === 'DIJEDA' || snap.badge === 'DIHENTIKAN') {
      if (!snap.quotaExhausted) quotaBanner.style.display = 'none';
    }
  }

  refreshState();
  setInterval(refreshState, 3000);

  btnPower.addEventListener('click', () => {
    const next = !automationEnabled;
    updatePowerUI(next);
    chrome.runtime.sendMessage({ type: 'FAH_SET_AUTOMATION_SWITCH', enabled: next });
    appendLog(next ? 'Otomasi diaktifkan.' : 'Mode Standby diaktifkan.');
  });

  btnRes1K.addEventListener('click', () => {
    updateResUI('1K');
    chrome.runtime.sendMessage({ type: 'FAH_SET_FLOW_RESOLUTION', resolution: '1K' });
    appendLog('Resolusi Google Flow diatur ke 1K.');
  });

  btnRes2K.addEventListener('click', () => {
    updateResUI('2K');
    chrome.runtime.sendMessage({ type: 'FAH_SET_FLOW_RESOLUTION', resolution: '2K' });
    appendLog('Resolusi Google Flow diatur ke 2K.');
  });

  btnPickFolder.addEventListener('click', async () => {
    if (!window.showDirectoryPicker) {
      appendLog('Gunakan browser Chrome desktop terbaru untuk memilih folder lokal.');
      return;
    }
    try {
      const picked = await window.showDirectoryPicker({ id: 'fah_sidepanel_studio_dir', mode: 'readwrite' });
      const perm = await picked.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        appendLog('Izin baca/tulis folder ditolak oleh pengguna.');
        return;
      }

      const name = picked.name;
      const lower = name.toLowerCase();
      let audDir = null;
      let imgDir = null;
      let audPath = '';
      let imgPath = '';

      let innerStudio = null;
      try {
        innerStudio = await picked.getDirectoryHandle('FAH_Studio', { create: false });
      } catch {}

      if (innerStudio) {
        audDir = await innerStudio.getDirectoryHandle('audio', { create: true });
        imgDir = await innerStudio.getDirectoryHandle('gambar', { create: true });
        audPath = `${name}/FAH_Studio/audio`;
        imgPath = `${name}/FAH_Studio/gambar`;
      } else if (lower === 'fah_studio') {
        audDir = await picked.getDirectoryHandle('audio', { create: true });
        imgDir = await picked.getDirectoryHandle('gambar', { create: true });
        audPath = 'FAH_Studio/audio';
        imgPath = 'FAH_Studio/gambar';
      } else if (lower === 'audio') {
        audDir = picked;
        audPath = 'FAH_Studio/audio';
      } else if (lower === 'gambar' || lower === 'images') {
        imgDir = picked;
        imgPath = 'FAH_Studio/gambar';
      } else {
        appendLog('Pilih folder hasil ekstrak ekstensi (mis. fah-motionforge-v1.4.0) atau folder FAH_Studio di dalamnya.');
        return;
      }

      if (audDir) {
        audioDirHandle = audDir;
        await saveHandle('fah_audio_dir', audDir);
      }
      if (imgDir) {
        imageDirHandle = imgDir;
        await saveHandle('fah_image_dir', imgDir);
      }

      const folderUpdates = { type: 'FAH_SET_FOLDERS', userCustomized: true };
      if (audPath) folderUpdates.audioFolder = audPath;
      if (imgPath) folderUpdates.imageFolder = imgPath;
      chrome.runtime.sendMessage(folderUpdates, (res) => {
        if (res?.folders) updateFolderLabel(res.folders);
      });

      await notifyBackgroundSidePanelSync();
      appendLog(`Folder FAH_Studio terhubung langsung: ${audPath || imgPath}`);
    } catch (e) {
      if (e?.name !== 'AbortError') {
        appendLog(`Gagal memilih folder: ${e.message}`);
      }
    }
  });

  btnResetDir.addEventListener('click', async () => {
    audioDirHandle = null;
    imageDirHandle = null;
    await saveHandle('fah_audio_dir', null);
    await saveHandle('fah_image_dir', null);
    chrome.runtime.sendMessage({ type: 'FAH_RESET_FOLDERS_AUTO' }, (res) => {
      if (res?.folders) updateFolderLabel(res.folders);
    });
    chrome.runtime.sendMessage({ type: 'FAH_SET_SIDEPANEL_FOLDER_SYNC', audio: false, image: false });
    handleStatus.innerHTML =
      'Default otomatis mengarahkan unduhan ke folder <b>FAH_Studio/audio</b> & <b>FAH_Studio/gambar</b>.';
    appendLog('Folder dikembalikan ke pengaturan default otomatis.');
  });

  btnClear.addEventListener('click', () => {
    logs = [];
    consoleBox.innerHTML = '<div>Log dibersihkan.</div>';
  });

  btnCheck.addEventListener('click', () => {
    refreshState();
    appendLog('Status koneksi dan folder diperbarui.');
  });

  btnDashboard.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'FAH_OPEN_DASHBOARD' });
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;

    if (message.type === 'FAH_PANEL_STATE_UPDATE' && message.snapshot) {
      applySnapshot(message.snapshot);
      return;
    }

    if (message.type === 'FAH_PANEL_LOG' && message.message) {
      appendLog(message.message);
      return;
    }

    if (message.type === 'FAH_FOLDERS_UPDATED' && message.folders) {
      updateFolderLabel(message.folders);
      return;
    }

    if (message.type === 'FAH_AUTOMATION_SWITCH_CHANGED') {
      updatePowerUI(message.enabled);
      return;
    }

    if (message.type === 'FAH_FLOW_RESOLUTION_CHANGED') {
      updateResUI(message.resolution);
      return;
    }

    if (message.type === 'FAH_QUOTA_EXHAUSTED') {
      quotaBanner.style.display = 'block';
      if (message.message) quotaText.textContent = message.message;
      jobBadge.textContent = 'KUOTA HABIS';
      jobBadge.style.color = '#fbbf24';
      appendLog(`⚠ ${message.message || 'Kuota harian AI Studio habis.'}`);
      return;
    }

    // Jika sidepanel memegang FileSystemDirectoryHandle, simpan langsung file valid ke folder FAH_Studio pilihan
    if (message.type === 'FAH_SIDEPANEL_SAVE_ASSET' && message.payload) {
      const p = message.payload;
      if ((p.type === 'audio' && audioDirHandle) || (p.type === 'image' && imageDirHandle)) {
        writeDataUrlToHandle(p.type, p.filename, p.dataUrl).then((ok) => {
          if (ok) {
            appendLog(`✓ Tersimpan langsung ke FAH_Studio/${p.type === 'audio' ? 'audio' : 'gambar'}/${p.filename}`);
          }
        });
      }
      return;
    }
  });
});
