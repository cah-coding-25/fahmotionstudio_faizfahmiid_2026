/**
 * FAH Connector - Background Service Worker (Manifest V3) v1.4.0
 *
 * Fitur Utama:
 * 1. Koneksi Port Real-Time Dua Arah (`fah-studio-bridge`) antara Website Studio <-> Ekstensi <-> Google Tabs.
 * 2. Eksekusi hover, klik, ketik, dan shortcut Enter TERPERCAYA (`isTrusted: true`) via `chrome.debugger` CDP
 *    berbasis koordinat viewport (ZERO mutasi atribut `data-fah-*` & ZERO modifikasi DOM di Google Flow / AI Studio).
 * 3. Penangkap Audio WAV AI Studio lengkap + deteksi real-time HTTP 429 / RESOURCE_EXHAUSTED ("kuota harian habis").
 * 4. Interceptor unduhan asli Chrome (`onDeterminingFilename` sinkron + `chrome.storage.session`) agar SELURUH unduhan
 *    wajib masuk otomatis ke `<paket-ekstensi>/FAH_Studio/audio` & `<paket-ekstensi>/FAH_Studio/gambar` tanpa tercecer.
 * 5. Integrasi langsung Chrome Native Side Panel (`sidepanel.html`) termasuk penyimpanan FileSystemDirectoryHandle.
 */

const EXTENSION_VERSION = '1.4.0';
const FOLDER_SCHEMA_VERSION = 3;
const DOWNLOAD_CONTEXT_TTL_MS = 20 * 60 * 1000; // 20 menit agar unduhan Flow/AI Studio lambat maupun manual tetap masuk FAH_Studio

const DEFAULT_SETTINGS = {
  imageFolder: 'fah-motionforge-v1.4.0/FAH_Studio/gambar',
  audioFolder: 'fah-motionforge-v1.4.0/FAH_Studio/audio',
  flowResolution: '1K',
  automationEnabled: true,
};

const CACHED_SETTINGS = {
  ...DEFAULT_SETTINGS,
  folderCustomizedByUser: false,
  studioUrl: null,
};
let SETTINGS_HYDRATED = false;
let SESSION_HYDRATED = false;

const STATE = {
  studioTabIds: new Set(),
  studioPorts: new Map(), // tabId -> chrome.runtime.Port
  workerPorts: new Map(), // tabId -> chrome.runtime.Port (Flow & AI Studio background keepalive)
  flowTabId: null,
  aiStudioTabId: null,
  studioUrl: null,
  attachedDebuggerTabs: new Set(),
  debuggerDetachTimers: new Map(),
  lastMousePos: new Map(), // tabId -> { x, y }
  pendingNativeDownload: {
    image: null,
    audio: null,
  },
  recentDownloadContext: {
    image: null,
    audio: null,
  },
  extensionManagedDownloadIds: new Set(),
  pendingManagedDownloadPaths: [], // { path, kind, timestamp }
  managedDownloadTargets: new Map(), // downloadId -> relativePath
  websiteFolderSync: {
    image: false,
    audio: false,
  },
  sidePanelFolderSync: {
    image: false,
    audio: false,
  },
  lastJobTimestamps: {
    image: 0,
    audio: 0,
  },
  panelSnapshot: null,
  queueControlState: 'running', // 'running' | 'paused' | 'stopped'
  activeJobs: {
    image: null,
    audio: null,
  },
};

function keepTabAwake(tabId) {
  if (!tabId || !chrome.tabs?.update) return;
  try {
    chrome.tabs.update(tabId, { autoDiscardable: false }, () => {
      void chrome.runtime.lastError;
    });
  } catch {}
}

function persistSessionState() {
  if (!chrome.storage?.session) return;
  try {
    chrome.storage.session.set({
      fahPendingNativeDownload: STATE.pendingNativeDownload,
      fahRecentDownloadContext: STATE.recentDownloadContext,
      fahWebsiteFolderSync: STATE.websiteFolderSync,
      fahSidePanelFolderSync: STATE.sidePanelFolderSync,
      fahLastJobTimestamps: STATE.lastJobTimestamps,
      fahPanelSnapshot: STATE.panelSnapshot,
      fahQueueControlState: STATE.queueControlState,
    });
  } catch {}
}

async function hydrateSessionState() {
  if (SESSION_HYDRATED || !chrome.storage?.session) return;
  SESSION_HYDRATED = true;
  try {
    const res = await chrome.storage.session.get([
      'fahPendingNativeDownload',
      'fahRecentDownloadContext',
      'fahWebsiteFolderSync',
      'fahSidePanelFolderSync',
      'fahLastJobTimestamps',
      'fahPanelSnapshot',
      'fahQueueControlState',
    ]);
    if (res.fahPendingNativeDownload) {
      STATE.pendingNativeDownload = {
        image: res.fahPendingNativeDownload.image || null,
        audio: res.fahPendingNativeDownload.audio || null,
      };
    }
    if (res.fahRecentDownloadContext) {
      STATE.recentDownloadContext = {
        image: res.fahRecentDownloadContext.image || null,
        audio: res.fahRecentDownloadContext.audio || null,
      };
    }
    if (res.fahWebsiteFolderSync) {
      STATE.websiteFolderSync = {
        image: Boolean(res.fahWebsiteFolderSync.image),
        audio: Boolean(res.fahWebsiteFolderSync.audio),
      };
    }
    if (res.fahSidePanelFolderSync) {
      STATE.sidePanelFolderSync = {
        image: Boolean(res.fahSidePanelFolderSync.image),
        audio: Boolean(res.fahSidePanelFolderSync.audio),
      };
    }
    if (res.fahLastJobTimestamps) {
      STATE.lastJobTimestamps = {
        image: Number(res.fahLastJobTimestamps.image || 0),
        audio: Number(res.fahLastJobTimestamps.audio || 0),
      };
    }
    if (res.fahPanelSnapshot) {
      STATE.panelSnapshot = res.fahPanelSnapshot;
    }
    if (
      res.fahQueueControlState === 'running' ||
      res.fahQueueControlState === 'paused' ||
      res.fahQueueControlState === 'stopped'
    ) {
      STATE.queueControlState = res.fahQueueControlState;
    }
  } catch {}
}

/**
 * Deteksi nama folder paket ekstensi terbaru di Downloads (mis. `fah-connector-v1.4.0 (3)`)
 * sehingga hasil unduhan otomatis masuk ke `FAH_Studio/audio` & `FAH_Studio/gambar` di dalamnya
 * tanpa membuat folder baru bernama lain di Downloads.
 */
async function detectLatestExtractedExtensionFolder() {
  if (!chrome.downloads?.search) return null;
  try {
    const items = await new Promise((resolve) => {
      chrome.downloads.search({ limit: 50, orderBy: ['-startTime'] }, (results) => {
        resolve(Array.isArray(results) ? results : []);
      });
    });

    for (const item of items) {
      const full = (item.filename || '').replace(/\\/g, '/');
      if (!full) continue;
      const base = full.split('/').pop() || '';
      if (/^fah-(?:motionforge|connector)[-_a-z0-9.\s()]*\.zip$/i.test(base)) {
        const folderName = base.replace(/\.zip$/i, '').trim();
        if (folderName) return folderName;
      }
    }
  } catch {}
  return null;
}

// ==========================================
// CHROME DEBUGGER STEALTH INPUT ENGINE (isTrusted: true)
// ==========================================

function scheduleDebuggerDetach(tabId, delayMs = 450) {
  if (!tabId) return;
  const oldTimer = STATE.debuggerDetachTimers.get(tabId);
  if (oldTimer) clearTimeout(oldTimer);
  const timer = setTimeout(() => {
    detachTabDebugger(tabId);
  }, delayMs);
  STATE.debuggerDetachTimers.set(tabId, timer);
}

async function detachTabDebugger(tabId) {
  if (!tabId) return;
  const oldTimer = STATE.debuggerDetachTimers.get(tabId);
  if (oldTimer) {
    clearTimeout(oldTimer);
    STATE.debuggerDetachTimers.delete(tabId);
  }
  if (!STATE.attachedDebuggerTabs.has(tabId)) return;
  STATE.attachedDebuggerTabs.delete(tabId);
  try {
    await chrome.debugger.detach({ tabId });
  } catch {}
}

async function ensureTabDebugger(tabId) {
  if (!tabId || !chrome.debugger) return false;
  if (STATE.attachedDebuggerTabs.has(tabId)) {
    scheduleDebuggerDetach(tabId);
    return true;
  }
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
    STATE.attachedDebuggerTabs.add(tabId);
    scheduleDebuggerDetach(tabId);
    return true;
  } catch (err) {
    const msg = (err?.message || '').toLowerCase();
    if (msg.includes('already attached') || msg.includes('another debugger')) {
      STATE.attachedDebuggerTabs.add(tabId);
      scheduleDebuggerDetach(tabId);
      return true;
    }
    return false;
  }
}

async function sendCdpCommand(tabId, method, params = {}) {
  try {
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  } catch (err) {
    const msg = (err?.message || '').toLowerCase();
    if (msg.includes('not attached') || msg.includes('detached')) {
      STATE.attachedDebuggerTabs.delete(tabId);
      const reattached = await ensureTabDebugger(tabId);
      if (reattached) {
        return await chrome.debugger.sendCommand({ tabId }, method, params);
      }
    }
    throw err;
  }
}

function randStepDelay(min, max) {
  return Math.floor(min + Math.random() * (max - min));
}

function clearDebuggerDetachTimer(tabId) {
  if (!tabId) return;
  const oldTimer = STATE.debuggerDetachTimers.get(tabId);
  if (oldTimer) {
    clearTimeout(oldTimer);
    STATE.debuggerDetachTimers.delete(tabId);
  }
}

async function sendCdpHoverSmooth(tabId, cx, cy, options = {}) {
  const attached = await ensureTabDebugger(tabId);
  if (!attached || typeof cx !== 'number' || typeof cy !== 'number' || cx < 0 || cy < 0) {
    return false;
  }
  clearDebuggerDetachTimer(tabId);
  try {
    const fallbackStart =
      typeof options.fromX === 'number' && typeof options.fromY === 'number' && options.fromX >= 0 && options.fromY >= 0
        ? { x: options.fromX, y: options.fromY }
        : {
            x: Math.max(24, cx - randStepDelay(75, 165)),
            y: Math.max(24, cy - randStepDelay(35, 105)),
          };
    const start = STATE.lastMousePos.get(tabId) || fallbackStart;

    const isCompact = Boolean(options.fastMode);
    const midX = (start.x + cx) / 2 + randStepDelay(isCompact ? -14 : -26, isCompact ? 14 : 26);
    const midY = (start.y + cy) / 2 + randStepDelay(isCompact ? -12 : -22, isCompact ? 12 : 22);
    const steps = isCompact ? randStepDelay(4, 6) : randStepDelay(8, 13);

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const oneMinus = 1 - eased;
      const bx = oneMinus * oneMinus * start.x + 2 * oneMinus * eased * midX + eased * eased * cx;
      const by = oneMinus * oneMinus * start.y + 2 * oneMinus * eased * midY + eased * eased * cy;
      const jitterX = i < steps ? Math.round((Math.random() - 0.5) * 3) : 0;
      const jitterY = i < steps ? Math.round((Math.random() - 0.5) * 3) : 0;
      const px = Math.max(1, Math.round(bx + jitterX));
      const py = Math.max(1, Math.round(by + jitterY));
      await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: px,
        y: py,
        button: 'none',
        buttons: 0,
        pointerType: 'mouse',
      });
      await new Promise((r) => setTimeout(r, isCompact ? randStepDelay(8, 15) : randStepDelay(12, 22)));
    }
    STATE.lastMousePos.set(tabId, { x: cx, y: cy });
    if (!options._keepAttachedForClick) {
      if (typeof options.immediateDetachMs === 'number' && options.immediateDetachMs >= 0) {
        scheduleDebuggerDetach(tabId, Math.max(140, options.immediateDetachMs));
      } else {
        scheduleDebuggerDetach(tabId, 450);
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function sendCdpMouseClick(tabId, cx, cy, options = {}) {
  const attached = await ensureTabDebugger(tabId);
  if (!attached || typeof cx !== 'number' || typeof cy !== 'number' || cx < 0 || cy < 0) {
    return false;
  }
  clearDebuggerDetachTimer(tabId);
  try {
    await sendCdpHoverSmooth(tabId, cx, cy, {
      ...options,
      _keepAttachedForClick: true,
      immediateDetachMs: undefined,
    });
    clearDebuggerDetachTimer(tabId);
    await new Promise((r) =>
      setTimeout(r, options.fastMode ? randStepDelay(24, 42) : randStepDelay(45, 85))
    );
    await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: cx,
      y: cy,
      button: 'left',
      buttons: 1,
      clickCount: 1,
      pointerType: 'mouse',
    });
    await new Promise((r) =>
      setTimeout(r, options.fastMode ? randStepDelay(28, 48) : randStepDelay(55, 95))
    );
    await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: cx,
      y: cy,
      button: 'left',
      buttons: 0,
      clickCount: 1,
      pointerType: 'mouse',
    });
    STATE.lastMousePos.set(tabId, { x: cx, y: cy });
    await new Promise((r) => setTimeout(r, options.fastMode ? randStepDelay(18, 32) : 30));
    if (typeof options.immediateDetachMs === 'number' && options.immediateDetachMs >= 0) {
      scheduleDebuggerDetach(tabId, Math.max(140, options.immediateDetachMs));
    } else {
      scheduleDebuggerDetach(tabId, 320);
    }
    return true;
  } catch {
    scheduleDebuggerDetach(tabId, 200);
    return false;
  }
}

async function sendCdpInsertText(tabId, cx, cy, text) {
  const attached = await ensureTabDebugger(tabId);
  if (!attached) return false;
  try {
    if (typeof cx === 'number' && typeof cy === 'number' && cx >= 0 && cy >= 0) {
      await sendCdpMouseClick(tabId, cx, cy);
      await new Promise((r) => setTimeout(r, randStepDelay(55, 95)));
    }

    // Bersihkan HANYA teks di dalam elemen target (JANGAN pernah kirim Ctrl+A global agar halaman tidak terblok biru)
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [cx, cy],
      func: (px, py) => {
        try {
          const raw = px >= 0 && py >= 0 ? document.elementFromPoint(px, py) : document.activeElement;
          const active = document.activeElement;
          const isEdit = (n) =>
            n &&
            (n.tagName === 'TEXTAREA' ||
              n.tagName === 'INPUT' ||
              n.isContentEditable ||
              n.getAttribute?.('role') === 'textbox');
          const el = isEdit(active)
            ? active
            : raw?.closest?.('textarea, input, [contenteditable="true"], [contenteditable=""], [role="textbox"]') ||
              (isEdit(raw) ? raw : null);
          if (!el) return;

          try {
            el.focus({ preventScroll: true });
          } catch {
            el.focus?.();
          }

          if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
            if ((el.value || '').length > 0) {
              const proto = Object.getPrototypeOf(el);
              const setter =
                Object.getOwnPropertyDescriptor(proto, 'value')?.set ||
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (setter) setter.call(el, '');
              else el.value = '';
              el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
            }
            el.setSelectionRange?.(0, 0);
          } else {
            let realLen = 0;
            try {
              const clone = el.cloneNode(true);
              clone
                .querySelectorAll?.('[class*="placeholder" i], [data-placeholder-el], [aria-hidden="true"]')
                .forEach((n) => n.remove());
              realLen = (clone.textContent || clone.innerText || '').trim().length;
            } catch {
              realLen = (el.textContent || el.innerText || '').trim().length;
            }
            const sel = window.getSelection();
            if (realLen > 0) {
              const range = document.createRange();
              range.selectNodeContents(el);
              sel.removeAllRanges();
              sel.addRange(range);
              try {
                document.execCommand('delete', false, null);
              } catch {
                range.deleteContents();
              }
            }
            // Pastikan kursor terfokus tepat di dalam elemen & tidak memblok biru
            const caretRange = document.createRange();
            caretRange.selectNodeContents(el);
            caretRange.collapse(false);
            sel.removeAllRanges();
            sel.addRange(caretRange);
          }
        } catch {}
      },
    });

    await new Promise((r) => setTimeout(r, 40));
    await sendCdpCommand(tabId, 'Input.insertText', { text });
    scheduleDebuggerDetach(tabId, 220);
    return true;
  } catch {
    return false;
  }
}

async function sendCdpKeyEnter(tabId, withCtrlKey, options = {}) {
  const attached = await ensureTabDebugger(tabId);
  if (!attached) return false;
  clearDebuggerDetachTimer(tabId);
  try {
    const modifiers = withCtrlKey ? 2 : 0;
    await sendCdpCommand(tabId, 'Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      modifiers,
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      text: '\r',
    });
    await sendCdpCommand(tabId, 'Input.dispatchKeyEvent', {
      type: 'char',
      modifiers,
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      text: '\r',
    });
    await sendCdpCommand(tabId, 'Input.dispatchKeyEvent', {
      type: 'keyUp',
      modifiers,
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
    });
    await new Promise((r) => setTimeout(r, 25));
    if (typeof options.immediateDetachMs === 'number' && options.immediateDetachMs >= 0) {
      scheduleDebuggerDetach(tabId, Math.max(90, options.immediateDetachMs));
    } else {
      scheduleDebuggerDetach(tabId);
    }
    return true;
  } catch {
    scheduleDebuggerDetach(tabId, 250);
    return false;
  }
}

if (chrome.debugger && chrome.debugger.onDetach) {
  chrome.debugger.onDetach.addListener((source) => {
    if (source && source.tabId) {
      STATE.attachedDebuggerTabs.delete(source.tabId);
    }
  });
}

function normalizeStoredFolderPath(rawVal, kind, autoBaseFolder) {
  const subName = kind === 'image' ? 'gambar' : 'audio';
  const baseRoot = autoBaseFolder || 'fah-motionforge-v1.4.0';
  const fallback = `${baseRoot}/FAH_Studio/${subName}`;
  const trimmed = (rawVal || '').trim().replace(/^[\/\\]+|[\/\\]+$/g, '');
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (
    lower === 'fah_studio' ||
    lower === `fah_studio/${subName}` ||
    lower === 'fah_studio/images' ||
    lower === 'fah_studio/image'
  ) {
    return fallback;
  }
  return trimmed;
}

async function getStoredSettings(forceAutoDetect = false) {
  await hydrateSessionState();

  const res = await new Promise((resolve) => {
    chrome.storage.local.get(
      [
        'imageFolder',
        'audioFolder',
        'flowResolution',
        'automationEnabled',
        'studioUrl',
        'folderSchemaVersion',
        'folderCustomizedByUser',
      ],
      (r) => resolve(r || {})
    );
  });

  const customized = Boolean(res.folderCustomizedByUser) && !forceAutoDetect;
  const schemaVer = Number(res.folderSchemaVersion || 0);
  const autoBase = !customized ? await detectLatestExtractedExtensionFolder() : null;

  let imgFolder = (res.imageFolder && res.imageFolder.trim()) || DEFAULT_SETTINGS.imageFolder;
  let audFolder = (res.audioFolder && res.audioFolder.trim()) || DEFAULT_SETTINGS.audioFolder;

  if (!customized && autoBase) {
    imgFolder = `${autoBase}/FAH_Studio/gambar`;
    audFolder = `${autoBase}/FAH_Studio/audio`;
    chrome.storage.local.set({
      imageFolder: imgFolder,
      audioFolder: audFolder,
      folderSchemaVersion: FOLDER_SCHEMA_VERSION,
      folderCustomizedByUser: false,
    });
  } else if (schemaVer < FOLDER_SCHEMA_VERSION || forceAutoDetect) {
    imgFolder = normalizeStoredFolderPath(imgFolder, 'image', autoBase);
    audFolder = normalizeStoredFolderPath(audFolder, 'audio', autoBase);
    chrome.storage.local.set({
      imageFolder: imgFolder,
      audioFolder: audFolder,
      folderSchemaVersion: FOLDER_SCHEMA_VERSION,
      folderCustomizedByUser: customized,
    });
  }

  CACHED_SETTINGS.imageFolder = imgFolder;
  CACHED_SETTINGS.audioFolder = audFolder;
  CACHED_SETTINGS.flowResolution = res.flowResolution === '2K' ? '2K' : '1K';
  CACHED_SETTINGS.automationEnabled =
    res.automationEnabled !== undefined ? Boolean(res.automationEnabled) : DEFAULT_SETTINGS.automationEnabled;
  CACHED_SETTINGS.studioUrl = res.studioUrl || STATE.studioUrl || null;
  CACHED_SETTINGS.folderCustomizedByUser = customized;
  SETTINGS_HYDRATED = true;

  return {
    imageFolder: CACHED_SETTINGS.imageFolder,
    audioFolder: CACHED_SETTINGS.audioFolder,
    flowResolution: CACHED_SETTINGS.flowResolution,
    automationEnabled: CACHED_SETTINGS.automationEnabled,
    studioUrl: CACHED_SETTINGS.studioUrl,
    folderCustomizedByUser: CACHED_SETTINGS.folderCustomizedByUser,
  };
}

const startupHydrationPromise = getStoredSettings();

function normalizeUrlHost(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const withProto = rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`;
    return new URL(withProto).hostname.toLowerCase();
  } catch {
    return rawUrl.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
  }
}

function isStudioHostUrl(url, savedStudioUrl) {
  if (!url || typeof url !== 'string') return false;
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;
  if (url.includes('flow.google') || url.includes('labs.google') || url.includes('aistudio.google.com')) {
    return false;
  }

  const savedHost = normalizeUrlHost(savedStudioUrl || STATE.studioUrl);
  const currentHost = normalizeUrlHost(url);
  if (savedHost && currentHost && (currentHost === savedHost || currentHost.endsWith('.' + savedHost))) {
    return true;
  }

  return (
    url.includes('vercel.app') ||
    url.includes('netlify.app') ||
    url.includes('run.app') ||
    url.includes('pages.dev') ||
    url.includes('firebaseapp.com') ||
    url.includes('web.app') ||
    url.includes('localhost') ||
    url.includes('127.0.0.1')
  );
}

function sanitizeFolder(folderPath) {
  if (!folderPath) return 'fah-motionforge-v1.4.0/FAH_Studio';
  return folderPath
    .trim()
    .replace(/^[\/\\]+|[\/\\]+$/g, '')
    .replace(/\\/g, '/')
    .replace(/\.\./g, '');
}

function sanitizeFilename(name, fallback) {
  return (name || fallback || 'asset').replace(/[<>:"/\\|?*]+/g, '_');
}

function pushToStudioTabs(message) {
  for (const [tabId, port] of STATE.studioPorts.entries()) {
    try {
      port.postMessage(message);
    } catch {
      STATE.studioPorts.delete(tabId);
    }
  }
  for (const tabId of STATE.studioTabIds) {
    if (!STATE.studioPorts.has(tabId)) {
      chrome.tabs.sendMessage(tabId, message).catch(() => {});
    }
  }
}

function broadcastToAllTabs(message) {
  pushToStudioTabs(message);
  chrome.runtime.sendMessage(message).catch(() => {});
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs) {
      if (t.id && !STATE.studioPorts.has(t.id)) {
        chrome.tabs.sendMessage(t.id, message).catch(() => {});
      }
    }
  });
}

async function fetchUrlAsDataUrl(url, expectedType) {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('data:')) {
    if (expectedType === 'audio' && !url.startsWith('data:audio/')) return null;
    if (expectedType === 'image' && !url.startsWith('data:image/')) return null;
    return url;
  }
  if (url.startsWith('blob:')) return null;
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob || blob.size < 256) return null;
    const mime = (blob.type || '').toLowerCase();
    if (mime.includes('text/html') || mime.includes('application/json') || mime.includes('text/plain')) {
      return null;
    }
    if (expectedType === 'audio' && mime && !mime.startsWith('audio/') && mime !== 'application/octet-stream') {
      return null;
    }
    if (expectedType === 'image' && mime && !mime.startsWith('image/') && mime !== 'application/octet-stream') {
      return null;
    }

    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    const base64 = btoa(binary);
    const outMime =
      mime && mime !== 'application/octet-stream'
        ? mime
        : expectedType === 'audio'
        ? 'audio/wav'
        : 'image/png';
    return `data:${outMime};base64,${base64}`;
  } catch (e) {
    console.warn('[FAH Background] Gagal fetch asset URL:', e);
    return null;
  }
}

/**
 * Hook MAIN-world di tab Google AI Studio untuk menangkap audio TTS asli +
 * mendeteksi seketika HTTP 429 / RESOURCE_EXHAUSTED / kuota harian habis.
 */
async function installAIStudioMainAudioHook(tabId) {
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => {
        if (window.__FAH_MAIN_AUDIO_HOOKED_V6__) return;
        window.__FAH_MAIN_AUDIO_HOOKED_V6__ = true;

        const recentCaptured = new WeakSet();
        const recentUrls = new Set();
        const blobToCachedPayload = new WeakMap();
        const blobUrlToCachedPayload = new Map();

        function checkQuotaSignalAndPost(status, bodyText) {
          try {
            const msg = String(bodyText || '');
            const isQuotaStatus = status === 429 || status === 403 || status === 503;
            const isQuotaText =
              /resource_exhausted|quota\s*(exceeded|exhausted|limit|reached)|exceeded\s+(your\s+)?(current\s+)?quota|rate[\s_-]*limit|too\s+many\s+requests|daily[\s_-]*limit|free[\s_-]*tier/i.test(
                msg
              );
            if (status === 429 || (isQuotaStatus && isQuotaText) || isQuotaText) {
              window.postMessage(
                {
                  fahMainQuotaExceeded: true,
                  status: status || 429,
                  rawMessage: msg.slice(0, 320),
                  timestamp: Date.now(),
                },
                '*'
              );
            }
          } catch {}
        }

        function isWavArrayBufferAudible(rawBuf) {
          try {
            if (!rawBuf || rawBuf.byteLength < 512) return false;
            const bytes = new Uint8Array(rawBuf);
            const isRiff =
              bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
              bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
            if (!isRiff) return true;
            const view = new DataView(rawBuf);
            let offset = 12;
            let bitsPerSample = 16;
            let audioFormat = 1;
            let dataStart = 44;
            let dataEnd = bytes.length;
            while (offset + 8 <= bytes.length) {
              const id =
                String.fromCharCode(bytes[offset]) +
                String.fromCharCode(bytes[offset + 1]) +
                String.fromCharCode(bytes[offset + 2]) +
                String.fromCharCode(bytes[offset + 3]);
              const chunkSize = view.getUint32(offset + 4, true);
              if (id === 'fmt ' && offset + 24 <= bytes.length) {
                audioFormat = view.getUint16(offset + 8, true);
                bitsPerSample = view.getUint16(offset + 22, true) || 16;
              } else if (id === 'data') {
                dataStart = offset + 8;
                dataEnd = chunkSize > 0 ? Math.min(bytes.length, dataStart + chunkSize) : bytes.length;
                break;
              }
              offset += 8 + chunkSize + (chunkSize % 2);
            }
            const dataLen = dataEnd - dataStart;
            if (dataLen < 400) return false;
            if (audioFormat === 1 && bitsPerSample === 16) {
              const sampleCount = Math.floor(dataLen / 2);
              const step = Math.max(1, Math.floor(sampleCount / 1500));
              for (let i = 0; i < sampleCount; i += step) {
                const pos = dataStart + i * 2;
                if (pos + 2 <= bytes.length) {
                  const s = Math.abs(view.getInt16(pos, true));
                  if (s > 16) return true;
                }
              }
              return false;
            }
            if (audioFormat === 3 && bitsPerSample === 32) {
              const sampleCount = Math.floor(dataLen / 4);
              const step = Math.max(1, Math.floor(sampleCount / 1500));
              for (let i = 0; i < sampleCount; i += step) {
                const pos = dataStart + i * 4;
                if (pos + 4 <= bytes.length) {
                  const s = Math.abs(view.getFloat32(pos, true));
                  if (s > 0.0005) return true;
                }
              }
              return false;
            }
            return true;
          } catch {
            return true;
          }
        }

        function postCapturedPayload(payload, overrideSourceKind) {
          if (!payload || !payload.dataUrl || !payload.dataUrl.startsWith('data:audio/')) return;
          window.postMessage(
            {
              fahMainAudioCaptured: true,
              dataUrl: payload.dataUrl,
              mimeType: payload.mimeType,
              size: payload.size,
              duration: payload.duration,
              sourceKind: overrideSourceKind || payload.sourceKind,
              blobUrl: payload.blobUrl || '',
              timestamp: Date.now(),
            },
            '*'
          );
        }

        function audioBufferToWavBlob(audioBuffer) {
          const numChannels = Math.min(2, audioBuffer.numberOfChannels || 1);
          const sampleRate = audioBuffer.sampleRate || 24000;
          const length = audioBuffer.length || 0;
          const bytesPerSample = 2;
          const blockAlign = numChannels * bytesPerSample;
          const dataByteLength = length * blockAlign;
          const buffer = new ArrayBuffer(44 + dataByteLength);
          const view = new DataView(buffer);

          const writeStr = (offset, str) => {
            for (let i = 0; i < str.length; i++) {
              view.setUint8(offset + i, str.charCodeAt(i));
            }
          };

          writeStr(0, 'RIFF');
          view.setUint32(4, 36 + dataByteLength, true);
          writeStr(8, 'WAVE');
          writeStr(12, 'fmt ');
          view.setUint32(16, 16, true);
          view.setUint16(20, 1, true);
          view.setUint16(22, numChannels, true);
          view.setUint32(24, sampleRate, true);
          view.setUint32(28, sampleRate * blockAlign, true);
          view.setUint16(32, blockAlign, true);
          view.setUint16(34, 16, true);
          writeStr(36, 'data');
          view.setUint32(40, dataByteLength, true);

          const channels = [];
          for (let c = 0; c < numChannels; c++) {
            channels.push(audioBuffer.getChannelData(c));
          }

          let offset = 44;
          for (let i = 0; i < length; i++) {
            for (let c = 0; c < numChannels; c++) {
              const s = Math.max(-1, Math.min(1, channels[c][i] || 0));
              view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
              offset += 2;
            }
          }

          return new Blob([buffer], { type: 'audio/wav' });
        }

        async function pcmBlobToWavBlob(blob, mimeStr) {
          try {
            const rawBuf = await blob.arrayBuffer();
            const rateMatch = (mimeStr || '').match(/rate=(\d+)/i);
            const chMatch = (mimeStr || '').match(/channels=(\d+)/i);
            const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
            const numChannels = chMatch ? Math.min(2, Math.max(1, parseInt(chMatch[1], 10))) : 1;
            const evenLen = rawBuf.byteLength - (rawBuf.byteLength % 2);
            if (evenLen < 1024) return null;

            const isBigEndianL16 = (mimeStr || '').includes('l16') && !(mimeStr || '').includes('little');
            const outBuf = new ArrayBuffer(44 + evenLen);
            const view = new DataView(outBuf);
            const writeStr = (off, s) => {
              for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
            };
            const blockAlign = numChannels * 2;
            writeStr(0, 'RIFF');
            view.setUint32(4, 36 + evenLen, true);
            writeStr(8, 'WAVE');
            writeStr(12, 'fmt ');
            view.setUint32(16, 16, true);
            view.setUint16(20, 1, true);
            view.setUint16(22, numChannels, true);
            view.setUint32(24, sampleRate, true);
            view.setUint32(28, sampleRate * blockAlign, true);
            view.setUint16(32, blockAlign, true);
            view.setUint16(34, 16, true);
            writeStr(36, 'data');
            view.setUint32(40, evenLen, true);

            const srcBytes = new Uint8Array(rawBuf, 0, evenLen);
            const dstBytes = new Uint8Array(outBuf, 44);
            if (isBigEndianL16) {
              for (let i = 0; i < evenLen; i += 2) {
                dstBytes[i] = srcBytes[i + 1];
                dstBytes[i + 1] = srcBytes[i];
              }
            } else {
              dstBytes.set(srcBytes);
            }
            const duration = Math.round((evenLen / (sampleRate * blockAlign)) * 100) / 100;
            return { wavBlob: new Blob([outBuf], { type: 'audio/wav' }), duration };
          } catch {
            return null;
          }
        }

        async function detectRealAudioFormat(blob) {
          if (!(blob instanceof Blob) || blob.size < 512) return null;
          const mime = (blob.type || '').toLowerCase();
          if (
            mime.includes('text/') ||
            mime.includes('html') ||
            mime.includes('json') ||
            mime.includes('javascript')
          ) {
            return null;
          }

          try {
            const headBuf = await blob.slice(0, 16).arrayBuffer();
            const b = new Uint8Array(headBuf);
            if (b.length < 12) return null;

            if (
              b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
              b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45
            ) {
              return { mime: 'audio/wav', needsWrap: false };
            }
            if (
              (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) ||
              (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)
            ) {
              return { mime: 'audio/mpeg', needsWrap: false };
            }
            if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) {
              return { mime: 'audio/ogg', needsWrap: false };
            }
            if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) {
              return { mime: 'audio/flac', needsWrap: false };
            }
            if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
              return { mime: 'audio/mp4', needsWrap: false };
            }
            if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 && mime.startsWith('audio/')) {
              return { mime, needsWrap: false };
            }
          } catch {
            return null;
          }

          if (mime.includes('audio/l16') || mime.includes('audio/pcm') || mime.includes('audio/raw')) {
            return { mime, needsWrap: true };
          }
          return null;
        }

        async function emitCapturedBlob(obj, urlResult, knownDuration, sourceKind = 'blob_url', forceEmit = false) {
          try {
            if (!(obj instanceof Blob)) return;
            const cached = blobToCachedPayload.get(obj);
            if (cached) {
              if (forceEmit || sourceKind === 'anchor_click') {
                postCapturedPayload(cached, sourceKind);
              }
              return;
            }
            if (!forceEmit && sourceKind !== 'anchor_click' && recentCaptured.has(obj)) return;

            const detected = await detectRealAudioFormat(obj);
            if (!detected) return;

            let finalBlob = obj;
            let finalMime = detected.mime;
            let finalDur = typeof knownDuration === 'number' ? knownDuration : undefined;

            if (detected.needsWrap) {
              const wrapped = await pcmBlobToWavBlob(obj, detected.mime);
              if (!wrapped) return;
              finalBlob = wrapped.wavBlob;
              finalMime = 'audio/wav';
              if (!finalDur && wrapped.duration > 0) finalDur = wrapped.duration;
            }

            if (finalMime === 'audio/wav') {
              const arrBuf = await finalBlob.arrayBuffer();
              if (!isWavArrayBufferAudible(arrBuf)) {
                return;
              }
            }

            recentCaptured.add(obj);

            const reader = new FileReader();
            reader.onloadend = () => {
              let res = typeof reader.result === 'string' ? reader.result : '';
              if (!res) return;
              if (res.startsWith('data:application/octet-stream')) {
                res = res.replace('data:application/octet-stream', `data:${finalMime}`);
              }
              if (res.startsWith('data:audio/')) {
                const payload = {
                  dataUrl: res,
                  mimeType: finalMime,
                  size: finalBlob.size,
                  duration: finalDur,
                  sourceKind,
                  blobUrl: typeof urlResult === 'string' ? urlResult : '',
                };
                blobToCachedPayload.set(obj, payload);
                if (typeof urlResult === 'string' && urlResult.startsWith('blob:')) {
                  blobUrlToCachedPayload.set(urlResult, payload);
                  if (blobUrlToCachedPayload.size > 40) {
                    const firstKey = blobUrlToCachedPayload.keys().next().value;
                    blobUrlToCachedPayload.delete(firstKey);
                  }
                }
                postCapturedPayload(payload, sourceKind);
              }
            };
            reader.readAsDataURL(finalBlob);
          } catch {}
        }

        function captureFromUrl(src, sourceKind = 'blob_url') {
          try {
            if (!src || typeof src !== 'string') return;
            const isAnchorClick = sourceKind === 'anchor_click';

            if (isAnchorClick && blobUrlToCachedPayload.has(src)) {
              postCapturedPayload(blobUrlToCachedPayload.get(src), 'anchor_click');
              return;
            }
            if (!isAnchorClick && recentUrls.has(src)) return;

            if (src.startsWith('data:audio/')) {
              recentUrls.add(src);
              const payload = {
                dataUrl: src,
                mimeType: 'audio/wav',
                size: src.length,
                sourceKind: isAnchorClick ? 'anchor_click' : 'data_url',
                blobUrl: src,
              };
              postCapturedPayload(payload, payload.sourceKind);
              return;
            }
            if (src.startsWith('blob:')) {
              recentUrls.add(src);
              fetch(src)
                .then((r) => r.blob())
                .then((b) => emitCapturedBlob(b, src, undefined, sourceKind, isAnchorClick))
                .catch(() => {});
            }
          } catch {}
        }

        // 1. URL.createObjectURL + Tunda URL.revokeObjectURL pada blob audio agar unduhan Angular/AI Studio tidak hilang sebelum terbaca
        const delayedRevokeTimers = new Map();
        const origCreateObjectURL = URL.createObjectURL.bind(URL);
        URL.createObjectURL = function (obj) {
          const result = origCreateObjectURL(obj);
          emitCapturedBlob(obj, result, undefined, 'blob_url');
          return result;
        };

        if (typeof URL.revokeObjectURL === 'function') {
          const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);
          URL.revokeObjectURL = function (url) {
            try {
              if (typeof url === 'string' && blobUrlToCachedPayload.has(url)) {
                if (!delayedRevokeTimers.has(url)) {
                  const t = setTimeout(() => {
                    delayedRevokeTimers.delete(url);
                    try {
                      origRevokeObjectURL(url);
                    } catch {}
                  }, 20000);
                  delayedRevokeTimers.set(url, t);
                }
                return;
              }
            } catch {}
            return origRevokeObjectURL(url);
          };
        }

        // 2. HTMLAnchorElement.prototype.click
        const origAnchorClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function (...args) {
          try {
            if (this.href && (this.href.startsWith('blob:') || this.href.startsWith('data:audio'))) {
              captureFromUrl(this.href, 'anchor_click');
            }
          } catch {}
          return origAnchorClick.apply(this, args);
        };

        // 3. HTMLMediaElement.prototype.src setter
        try {
          const srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
          if (srcDesc && srcDesc.set) {
            Object.defineProperty(HTMLMediaElement.prototype, 'src', {
              configurable: true,
              enumerable: srcDesc.enumerable,
              get: srcDesc.get,
              set: function (val) {
                try {
                  if (typeof val === 'string' && (val.startsWith('blob:') || val.startsWith('data:audio'))) {
                    captureFromUrl(val, 'media_src');
                  }
                } catch {}
                return srcDesc.set.call(this, val);
              },
            });
          }
        } catch {}

        // 4. BaseAudioContext.prototype.decodeAudioData -> PCM WAV 16-bit
        try {
          if (typeof BaseAudioContext !== 'undefined' && BaseAudioContext.prototype.decodeAudioData) {
            const origDecode = BaseAudioContext.prototype.decodeAudioData;
            BaseAudioContext.prototype.decodeAudioData = function (audioData, successCb, errorCb) {
              const handleDecoded = (decoded) => {
                try {
                  if (decoded && decoded.duration >= 0.45 && decoded.length > 2000) {
                    const wavBlob = audioBufferToWavBlob(decoded);
                    emitCapturedBlob(
                      wavBlob,
                      'webaudio-pcm-wav',
                      Math.round(decoded.duration * 100) / 100,
                      'webaudio'
                    );
                  }
                } catch {}
              };

              if (typeof successCb === 'function') {
                return origDecode.call(
                  this,
                  audioData,
                  (decoded) => {
                    handleDecoded(decoded);
                    successCb(decoded);
                  },
                  errorCb
                );
              }
              const promise = origDecode.call(this, audioData);
              if (promise && typeof promise.then === 'function') {
                promise
                  .then((decoded) => {
                    handleDecoded(decoded);
                    return decoded;
                  })
                  .catch(() => {});
              }
              return promise;
            };
          }
        } catch {}

        // 5. AudioBufferSourceNode & createBuffer
        try {
          const bufferHasAudibleSignal = (buf) => {
            if (!buf || !buf.numberOfChannels || buf.length < 2000) return false;
            const ch = buf.getChannelData(0);
            const step = Math.max(1, Math.floor(ch.length / 300));
            let peak = 0;
            for (let i = 0; i < ch.length; i += step) {
              const v = Math.abs(ch[i]);
              if (v > peak) peak = v;
              if (peak > 0.002) return true;
            }
            return false;
          };

          if (typeof AudioBufferSourceNode !== 'undefined' && AudioBufferSourceNode.prototype.start) {
            const origStart = AudioBufferSourceNode.prototype.start;
            AudioBufferSourceNode.prototype.start = function (...args) {
              try {
                if (this.buffer && this.buffer.duration >= 0.5 && bufferHasAudibleSignal(this.buffer)) {
                  const wavBlob = audioBufferToWavBlob(this.buffer);
                  emitCapturedBlob(
                    wavBlob,
                    'webaudio-source-wav',
                    Math.round(this.buffer.duration * 100) / 100,
                    'webaudio'
                  );
                }
              } catch {}
              return origStart.apply(this, args);
            };
          }
          if (typeof BaseAudioContext !== 'undefined' && BaseAudioContext.prototype.createBuffer) {
            const origCreateBuffer = BaseAudioContext.prototype.createBuffer;
            BaseAudioContext.prototype.createBuffer = function (...args) {
              const buf = origCreateBuffer.apply(this, args);
              try {
                if (buf && buf.duration >= 0.5 && buf.length > 2000) {
                  setTimeout(() => {
                    try {
                      if (bufferHasAudibleSignal(buf)) {
                        const wavBlob = audioBufferToWavBlob(buf);
                        emitCapturedBlob(
                          wavBlob,
                          'webaudio-buffer-wav',
                          Math.round(buf.duration * 100) / 100,
                          'webaudio'
                        );
                      }
                    } catch {}
                  }, 600);
                }
              } catch {}
              return buf;
            };
          }
        } catch {}

        // 6. window.fetch response bertipe audio/* + deteksi error kuota HTTP 429/403/503
        try {
          const origFetch = window.fetch.bind(window);
          window.fetch = async function (...args) {
            const resp = await origFetch(...args);
            try {
              const ct = (resp.headers.get('content-type') || '').toLowerCase();
              if (ct.startsWith('audio/')) {
                const cloned = resp.clone();
                cloned.blob().then((b) => emitCapturedBlob(b, resp.url || '', undefined, 'fetch')).catch(() => {});
              } else if (!resp.ok || resp.status === 429) {
                const cloned = resp.clone();
                cloned
                  .text()
                  .then((txt) => checkQuotaSignalAndPost(resp.status, txt))
                  .catch(() => {
                    if (resp.status === 429) checkQuotaSignalAndPost(429, 'HTTP 429 Quota Exceeded');
                  });
              }
            } catch {}
            return resp;
          };
        } catch {}

        // 7. XMLHttpRequest status hook untuk deteksi kuota RPC Google AI Studio
        try {
          if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype.send) {
            const origXhrSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.send = function (...args) {
              this.addEventListener('load', () => {
                try {
                  if (this.status === 429 || this.status >= 400) {
                    const txt =
                      !this.responseType || this.responseType === 'text' ? this.responseText || '' : '';
                    checkQuotaSignalAndPost(this.status, txt);
                  }
                } catch {}
              });
              return origXhrSend.apply(this, args);
            };
          }
        } catch {}
      },
    });
  } catch {}
}

// ==========================================
// STEALTH ZERO-ATTR COORDINATE HANDLERS
// ==========================================

async function hoverPointInMainWorld(tabId, x, y, options = {}) {
  if (!tabId || typeof x !== 'number' || typeof y !== 'number' || x < 0 || y < 0) {
    return { hovered: false };
  }
  const ok = await sendCdpHoverSmooth(tabId, x, y, options);
  return { hovered: ok };
}

async function domClickAtPointInMainWorld(tabId, x, y) {
  if (!tabId || typeof x !== 'number' || typeof y !== 'number' || x < 0 || y < 0) {
    return { clicked: false, reason: 'invalid_point' };
  }
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [x, y],
      func: (cx, cy) => {
        try {
          let raw = document.elementFromPoint(cx, cy);
          if (!raw) {
            const allClickable = document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"], a');
            let bestDist = 48;
            for (const cand of allClickable) {
              const r = cand.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) continue;
              if (cx >= r.left - 8 && cx <= r.right + 8 && cy >= r.top - 8 && cy <= r.bottom + 8) {
                const dist = Math.hypot(cx - (r.left + r.width / 2), cy - (r.top + r.height / 2));
                if (dist < bestDist) {
                  bestDist = dist;
                  raw = cand;
                }
              }
            }
          }
          const target = raw?.closest?.('button, [role="button"], a, [role="menuitem"], [role="menuitemradio"], [role="option"]') || raw;
          if (!target) return { clicked: false, reason: 'point_not_found' };
          if (target.disabled || target.getAttribute?.('aria-disabled') === 'true') {
            return { clicked: false, reason: 'target_disabled' };
          }
          const opts = {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: cx,
            clientY: cy,
            screenX: cx,
            screenY: cy,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
          };
          try {
            target.dispatchEvent(new PointerEvent('pointerover', opts));
            target.dispatchEvent(new MouseEvent('mouseover', opts));
            target.dispatchEvent(new PointerEvent('pointermove', opts));
            target.dispatchEvent(new MouseEvent('mousemove', opts));
            target.focus?.({ preventScroll: true });
            target.dispatchEvent(new PointerEvent('pointerdown', { ...opts, button: 0, buttons: 1 }));
            target.dispatchEvent(new MouseEvent('mousedown', { ...opts, button: 0, buttons: 1 }));
            target.dispatchEvent(new PointerEvent('pointerup', { ...opts, button: 0, buttons: 0 }));
            target.dispatchEvent(new MouseEvent('mouseup', { ...opts, button: 0, buttons: 0 }));
          } catch {}
          if (typeof target.click === 'function') {
            target.click();
          } else {
            target.dispatchEvent(new MouseEvent('click', { ...opts, button: 0, buttons: 0 }));
          }
          return { clicked: true, trusted: false, method: 'dom_main', cx, cy };
        } catch (err) {
          return { clicked: false, reason: err?.message || 'dom_click_err' };
        }
      },
    });
    return res?.[0]?.result || { clicked: false };
  } catch {
    return { clicked: false };
  }
}

async function domEnterAtPointInMainWorld(tabId, x, y, withCtrlKey) {
  if (!tabId) return { ok: false };
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [x, y, Boolean(withCtrlKey)],
      func: (cx, cy, ctrl) => {
        try {
          let raw = cx >= 0 && cy >= 0 ? document.elementFromPoint(cx, cy) : document.activeElement;
          if (!raw) {
            raw =
              document.querySelector('div[contenteditable="true"]:not([aria-label*="search" i]), textarea:not([aria-label*="search" i]), [role="textbox"]') ||
              document.activeElement;
          }
          const inp =
            raw?.closest?.('textarea, input, [contenteditable="true"], [role="textbox"]') ||
            document.activeElement ||
            document.body;
          if (inp && typeof inp.focus === 'function') {
            try {
              inp.focus({ preventScroll: true });
            } catch {}
          }
          const target = inp || document.activeElement || document.body;
          const opts = {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            ctrlKey: ctrl,
            metaKey: false,
            bubbles: true,
            cancelable: true,
          };
          target.dispatchEvent(new KeyboardEvent('keydown', opts));
          target.dispatchEvent(new KeyboardEvent('keypress', opts));
          target.dispatchEvent(new KeyboardEvent('keyup', opts));
          return { ok: true, method: 'dom_enter' };
        } catch {
          return { ok: false };
        }
      },
    });
    return res?.[0]?.result || { ok: false };
  } catch {
    return { ok: false };
  }
}

async function clickAtPointInMainWorld(tabId, x, y, options = {}) {
  if (!tabId || typeof x !== 'number' || typeof y !== 'number' || x < 0 || y < 0) {
    return { clicked: false, reason: 'invalid_point' };
  }

  const cdpOk = await sendCdpMouseClick(tabId, x, y, options);
  if (cdpOk) {
    return { clicked: true, trusted: true, cx: x, cy: y };
  }

  return await domClickAtPointInMainWorld(tabId, x, y);
}

async function pasteViaMainWorldDomAtPoint(tabId, x, y, text) {
  if (!tabId || typeof x !== 'number' || typeof y !== 'number' || x < 0 || y < 0) {
    return { ok: false, reason: 'invalid_point' };
  }
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [x, y, text],
      func: (cx, cy, val) => {
        try {
          let raw = document.elementFromPoint(cx, cy);
          const isEditableEl = (n) =>
            n &&
            (n.tagName === 'TEXTAREA' ||
              n.tagName === 'INPUT' ||
              n.isContentEditable ||
              n.getAttribute?.('role') === 'textbox');
          if (!raw || !raw.closest?.('textarea, input, [contenteditable="true"], [contenteditable=""], [role="textbox"]')) {
            const editables = Array.from(
              document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]')
            );
            let bestDist = Infinity;
            for (const ed of editables) {
              const r = ed.getBoundingClientRect();
              if (r.width < 80 || r.height < 24) continue;
              const dist = Math.hypot(cx - (r.left + r.width / 2), cy - (r.top + r.height / 2));
              if (dist < bestDist) {
                bestDist = dist;
                raw = ed;
              }
            }
          }
          const candidate =
            raw?.closest?.('textarea, input, [contenteditable="true"], [contenteditable=""], [role="textbox"]') ||
            (isEditableEl(document.activeElement) ? document.activeElement : raw);
          const el = isEditableEl(candidate) ? candidate : null;
          if (!el) return { ok: false, reason: 'input_not_found' };

          try {
            el.focus({ preventScroll: true });
          } catch {
            el.focus?.();
          }

          if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
            const proto = Object.getPrototypeOf(el);
            const setter =
              Object.getOwnPropertyDescriptor(proto, 'value')?.set ||
              Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set ||
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

            if ((el.value || '').length > 0) {
              if (setter) setter.call(el, '');
              else el.value = '';
              el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
              try {
                el.select();
                document.execCommand('selectAll', false, null);
                document.execCommand('delete', false, null);
              } catch {}
            }

            try {
              document.execCommand('insertText', false, val);
            } catch {}

            if ((el.value || '').trim() !== val.trim()) {
              if (setter) setter.call(el, val);
              else el.value = val;
              el.dispatchEvent(
                new InputEvent('input', { bubbles: true, cancelable: true, data: val, inputType: 'insertText' })
              );
            }
            try {
              el.focus({ preventScroll: true });
              el.setSelectionRange?.(val.length, val.length);
            } catch {}
            return { ok: (el.value || '').trim() === val.trim(), method: 'dom_textarea' };
          }

          // ContentEditable / Slate / ProseMirror / Angular rich editor
          const readClean = (node) => {
            try {
              const clone = node.cloneNode(true);
              clone
                .querySelectorAll?.('[class*="placeholder" i], [data-placeholder-el], [aria-hidden="true"]')
                .forEach((n) => n.remove());
              return (clone.textContent || clone.innerText || '').trim();
            } catch {
              return (node.textContent || node.innerText || '').trim();
            }
          };

          const selectAllInElementOnly = () => {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(el);
            sel.removeAllRanges();
            sel.addRange(range);
          };

          if (readClean(el).length > 0) {
            try {
              selectAllInElementOnly();
              document.execCommand('delete', false, null);
            } catch {}
          }

          // Percobaan 1: execCommand('insertText')
          try {
            selectAllInElementOnly();
            document.execCommand('insertText', false, val);
          } catch {}

          // Percobaan 2: ClipboardEvent('paste')
          if (!readClean(el).includes(val.slice(0, Math.min(20, val.length)))) {
            try {
              selectAllInElementOnly();
              const dt = new DataTransfer();
              dt.setData('text/plain', val);
              const pasteEvt = new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                clipboardData: dt,
              });
              el.dispatchEvent(pasteEvt);
            } catch {}
          }

          // Percobaan 3: InputEvent beforeinput/input + direct text fallback
          if (!readClean(el).includes(val.slice(0, Math.min(20, val.length)))) {
            try {
              selectAllInElementOnly();
              el.dispatchEvent(
                new InputEvent('beforeinput', {
                  bubbles: true,
                  cancelable: true,
                  data: val,
                  inputType: 'insertFromPaste',
                })
              );
            } catch {}
          }

          if (!readClean(el).includes(val.slice(0, Math.min(20, val.length)))) {
            el.textContent = val;
          }

          try {
            el.dispatchEvent(
              new InputEvent('input', { bubbles: true, cancelable: true, data: val, inputType: 'insertText' })
            );
            el.dispatchEvent(new Event('change', { bubbles: true }));
            // Lepaskan sorotan blok biru dan taruh kursor di akhir teks
            const sel = window.getSelection();
            const endRange = document.createRange();
            endRange.selectNodeContents(el);
            endRange.collapse(false);
            sel.removeAllRanges();
            sel.addRange(endRange);
          } catch {}

          const finalTxt = readClean(el);
          return {
            ok: finalTxt.includes(val.slice(0, Math.min(20, val.length))),
            method: 'dom_contenteditable',
          };
        } catch (err) {
          return { ok: false, reason: err?.message };
        }
      },
    });
    return res?.[0]?.result || { ok: false };
  } catch (err) {
    return { ok: false, reason: err?.message };
  }
}

async function setInputAtPointInMainWorld(tabId, x, y, text) {
  if (!tabId || typeof x !== 'number' || typeof y !== 'number' || x < 0 || y < 0) {
    return { ok: false, reason: 'invalid_point' };
  }
  try {
    const cdpOk = await sendCdpInsertText(tabId, x, y, text);
    if (cdpOk) {
      const checkRes = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        args: [x, y, text],
        func: (cx, cy, expected) => {
          const active = document.activeElement;
          const ptEl = document.elementFromPoint(cx, cy);
          const el =
            active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable)
              ? active
              : ptEl?.closest?.('textarea, input, [contenteditable="true"], [role="textbox"]') || ptEl;
          if (!el) return { matched: false };

          let current = '';
          if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
            current = el.value || '';
          } else {
            try {
              const clone = el.cloneNode(true);
              clone
                .querySelectorAll?.('[class*="placeholder" i], [data-placeholder-el], [aria-hidden="true"]')
                .forEach((n) => n.remove());
              current = clone.textContent || clone.innerText || '';
            } catch {
              current = el.textContent || el.innerText || '';
            }
          }

          const headSnippet = expected.trim().slice(0, Math.min(24, expected.trim().length));
          const matched =
            current.trim() === expected.trim() ||
            (headSnippet.length >= 6 && current.trim().includes(headSnippet));
          if (matched) {
            try {
              const sel = window.getSelection();
              if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
                el.setSelectionRange?.((el.value || '').length, (el.value || '').length);
              } else if (sel) {
                const endRange = document.createRange();
                endRange.selectNodeContents(el);
                endRange.collapse(false);
                sel.removeAllRanges();
                sel.addRange(endRange);
              }
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
            } catch {}
          }
          return { matched };
        },
      });
      if (checkRes?.[0]?.result?.matched) {
        return { ok: true, method: 'cdp' };
      }
    }

    return await pasteViaMainWorldDomAtPoint(tabId, x, y, text);
  } catch {
    return { ok: false };
  }
}

async function submitEnterAtPointInMainWorld(tabId, x, y, withCtrlKey, options = {}) {
  if (!tabId) return { ok: false };
  try {
    if (!options.skipFocusScript) {
      await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        args: [typeof x === 'number' ? x : -1, typeof y === 'number' ? y : -1],
        func: (cx, cy) => {
          let raw = cx >= 0 && cy >= 0 ? document.elementFromPoint(cx, cy) : document.activeElement;
          if (!raw || !raw.closest?.('textarea, input, [contenteditable="true"], [role="textbox"]')) {
            raw =
              document.querySelector(
                'div[contenteditable="true"]:not([aria-label*="search" i]), textarea:not([aria-label*="search" i]), [role="textbox"]'
              ) ||
              raw ||
              document.activeElement;
          }
          const inp = raw?.closest?.('textarea, input, [contenteditable="true"], [role="textbox"]') || raw;
          if (inp && typeof inp.focus === 'function') {
            try {
              inp.focus({ preventScroll: true });
              if (inp.isContentEditable) {
                const sel = window.getSelection();
                if (sel) {
                  const r = document.createRange();
                  r.selectNodeContents(inp);
                  r.collapse(false);
                  sel.removeAllRanges();
                  sel.addRange(r);
                }
              }
            } catch {}
          }
        },
      });
    }
    const ok = await sendCdpKeyEnter(tabId, Boolean(withCtrlKey), {
      immediateDetachMs: options.immediateDetachMs,
    });
    return { ok };
  } catch {
    return { ok: false };
  }
}

async function clickTargetInMainWorld(tabId, clickId, x, y, options = {}) {
  if (!clickId && typeof x === 'number' && typeof y === 'number' && x >= 0 && y >= 0) {
    return await clickAtPointInMainWorld(tabId, x, y, options);
  }
  return await clickAtPointInMainWorld(tabId, x, y, options);
}

async function fetchAssetInMainWorld(tabId, assetUrl, expectedType) {
  if (!tabId || !assetUrl) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [assetUrl, expectedType || 'audio'],
      func: async (url, kind) => {
        try {
          if (url.startsWith('data:')) {
            return url.startsWith(`data:${kind}/`) ? url : null;
          }
          const resp = await fetch(url, { credentials: 'include' });
          if (!resp.ok) return null;
          const blob = await resp.blob();
          if (!blob || blob.size < 256) return null;
          const mime = (blob.type || '').toLowerCase();
          if (mime.includes('text/') || mime.includes('html') || mime.includes('json')) return null;

          if (kind === 'audio') {
            const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
            const isWav =
              head.length >= 12 &&
              head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
              head[8] === 0x57 && head[9] === 0x41 && head[10] === 0x56 && head[11] === 0x45;
            const isMp3 =
              (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) ||
              (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
            const isOgg = head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53;
            const isFlac = head[0] === 0x66 && head[1] === 0x4c && head[2] === 0x61 && head[3] === 0x43;
            if (!isWav && !isMp3 && !isOgg && !isFlac && !mime.startsWith('audio/')) {
              return null;
            }
          }

          return await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const res = typeof reader.result === 'string' ? reader.result : null;
              if (!res) return resolve(null);
              if (res.startsWith('data:application/octet-stream') && kind === 'audio') {
                return resolve(res.replace('data:application/octet-stream', 'data:audio/wav'));
              }
              return resolve(res.startsWith(`data:${kind}/`) ? res : null);
            };
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
          });
        } catch {
          return null;
        }
      },
    });
    return results?.[0]?.result || null;
  } catch {
    return null;
  }
}

async function injectBridgeIntoMatchingTabs(customTargetUrl) {
  try {
    const settings = await getStoredSettings();
    const savedUrl = customTargetUrl || settings.studioUrl;
    const tabs = await chrome.tabs.query({});
    let injectedCount = 0;

    for (const tab of tabs) {
      if (!tab.id || !tab.url) continue;
      if (isStudioHostUrl(tab.url, savedUrl)) {
        STATE.studioTabIds.add(tab.id);
        if (!customTargetUrl && STATE.studioPorts.has(tab.id)) {
          injectedCount++;
          continue;
        }
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ['bridge.js'],
          });
          chrome.tabs.sendMessage(tab.id, { type: 'FAH_TRIGGER_RECONNECT' }).catch(() => {});
          injectedCount++;
        } catch {}
      }
    }
    return injectedCount;
  } catch {
    return 0;
  }
}

// ==========================================
// PERSISTENT REAL-TIME PORT CONNECTION
// ==========================================

function replyPingOverPort(port, msg) {
  checkActiveTabs().then(async ({ flowFound, aiStudioFound }) => {
    const settings = await getStoredSettings();
    try {
      port.postMessage({
        type: 'FAH_PING_REPLY',
        installed: true,
        connected: true,
        version: EXTENSION_VERSION,
        flowReady: flowFound,
        aiStudioReady: aiStudioFound,
        studioConnected: true,
        studioUrl: settings.studioUrl || STATE.studioUrl,
        folders: {
          imageFolder: settings.imageFolder,
          audioFolder: settings.audioFolder,
        },
        flowResolution: settings.flowResolution,
        automationEnabled: settings.automationEnabled,
        queueControlState: STATE.queueControlState,
        panelSnapshot: STATE.panelSnapshot,
      });
    } catch {}
  });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'fah-tab-keepalive') {
    const wTabId = port.sender?.tab?.id;
    if (wTabId) {
      STATE.workerPorts.set(wTabId, port);
      keepTabAwake(wTabId);
    }
    port.onDisconnect.addListener(() => {
      if (wTabId && STATE.workerPorts.get(wTabId) === port) {
        STATE.workerPorts.delete(wTabId);
      }
    });
    return;
  }

  if (port.name !== 'fah-studio-bridge') return;
  const tabId = port.sender?.tab?.id;

  if (tabId) {
    STATE.studioPorts.set(tabId, port);
    STATE.studioTabIds.add(tabId);
    if (port.sender?.tab?.url && isStudioHostUrl(port.sender.tab.url)) {
      STATE.studioUrl = port.sender.tab.url;
      CACHED_SETTINGS.studioUrl = port.sender.tab.url;
      chrome.storage.local.set({ studioUrl: port.sender.tab.url });
    }
  }

  port.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'FAH_KEEPALIVE') {
      if (tabId) {
        STATE.studioTabIds.add(tabId);
        STATE.studioPorts.set(tabId, port);
      }
      return;
    }
    if (msg.type === 'FAH_PING') {
      if (tabId) {
        STATE.studioTabIds.add(tabId);
        STATE.studioPorts.set(tabId, port);
      }
      replyPingOverPort(port, msg);
      return;
    }
    if (msg.type === 'FAH_REGISTER_STUDIO_TAB') {
      if (tabId) {
        STATE.studioTabIds.add(tabId);
        STATE.studioPorts.set(tabId, port);
      }
      if (msg.url && msg.url.startsWith('http')) {
        STATE.studioUrl = msg.url;
        CACHED_SETTINGS.studioUrl = msg.url;
        chrome.storage.local.set({ studioUrl: msg.url });
      }
      replyPingOverPort(port, msg);
    }
  });

  port.onDisconnect.addListener(() => {
    if (tabId && STATE.studioPorts.get(tabId) === port) {
      STATE.studioPorts.delete(tabId);
    }
  });
});

// ==========================================
// PEMBATASAN SIDE PANEL: HANYA GOOGLE AI STUDIO TTS & GOOGLE FLOW
// ==========================================

function isAllowedSidePanelUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const lower = url.toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) return false;
  const isAIStudio = lower.includes('aistudio.google.com') || lower.includes('generate-speech');
  const isFlow =
    lower.includes('flow.google') ||
    lower.includes('labs.google/flow') ||
    (lower.includes('labs.google') && lower.includes('flow'));
  return isAIStudio || isFlow;
}

function syncSidePanelForTab(tabId, url) {
  if (!tabId || !chrome.sidePanel?.setOptions) return;
  const allowed = isAllowedSidePanelUrl(url);
  if (allowed) {
    chrome.sidePanel
      .setOptions({
        tabId,
        path: 'sidepanel.html',
        enabled: true,
      })
      .catch(() => {});
  } else {
    chrome.sidePanel
      .setOptions({
        tabId,
        enabled: false,
      })
      .catch(() => {});
  }
}

function initSidePanelScoping() {
  if (!chrome.sidePanel?.setOptions) return;
  try {
    chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
  } catch {}
  chrome.tabs.query({}, (tabs) => {
    if (!Array.isArray(tabs)) return;
    for (const tab of tabs) {
      if (tab.id) {
        syncSidePanelForTab(tab.id, tab.url || '');
      }
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  getStoredSettings();
  injectBridgeIntoMatchingTabs();
  initSidePanelScoping();
});

injectBridgeIntoMatchingTabs();
initSidePanelScoping();

// ==========================================
// TAB MONITORING REAL-TIME
// ==========================================

chrome.tabs.onActivated.addListener(({ tabId }) => {
  if (!tabId) return;
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab) return;
    syncSidePanelForTab(tab.id, tab.url || '');
  });
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.url || tab?.url) {
    syncSidePanelForTab(tabId, changeInfo.url || tab?.url || '');
  }
  if (!tab.url) return;
  const settings = await getStoredSettings();

  if (tab.url.includes('flow.google') || tab.url.includes('labs.google/flow')) {
    STATE.flowTabId = tabId;
    keepTabAwake(tabId);
    pushToStudioTabs({ type: 'FAH_TAB_STATUS', flowReady: true, tabId });
  }
  if (tab.url.includes('aistudio.google.com') || tab.url.includes('generate-speech')) {
    STATE.aiStudioTabId = tabId;
    keepTabAwake(tabId);
    installAIStudioMainAudioHook(tabId);
    pushToStudioTabs({ type: 'FAH_TAB_STATUS', aiStudioReady: true, tabId });
  }
  if (isStudioHostUrl(tab.url, settings.studioUrl)) {
    STATE.studioTabIds.add(tabId);
    keepTabAwake(tabId);
    STATE.studioUrl = tab.url;
    CACHED_SETTINGS.studioUrl = tab.url;
    chrome.storage.local.set({ studioUrl: tab.url });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  STATE.workerPorts.delete(tabId);
  if (tabId === STATE.flowTabId) {
    STATE.flowTabId = null;
    pushToStudioTabs({ type: 'FAH_TAB_STATUS', flowReady: false });
    if (STATE.activeJobs.image) {
      pushToStudioTabs({
        type: 'FAH_JOB_FAILED',
        payload: {
          jobType: 'image',
          sceneId: STATE.activeJobs.image.sceneId,
          sceneOrder: STATE.activeJobs.image.sceneOrder,
          error: 'FLOW_TAB_CLOSED',
          message: 'Tab Google Flow ditutup saat antrean berjalan.',
        },
      });
      STATE.activeJobs.image = null;
    }
  }
  if (tabId === STATE.aiStudioTabId) {
    STATE.aiStudioTabId = null;
    pushToStudioTabs({ type: 'FAH_TAB_STATUS', aiStudioReady: false });
    if (STATE.activeJobs.audio) {
      pushToStudioTabs({
        type: 'FAH_JOB_FAILED',
        payload: {
          jobType: 'audio',
          sceneId: STATE.activeJobs.audio.sceneId,
          sceneOrder: STATE.activeJobs.audio.sceneOrder,
          error: 'AISTUDIO_TAB_CLOSED',
          message: 'Tab Google AI Studio ditutup saat antrean berjalan.',
        },
      });
      STATE.activeJobs.audio = null;
    }
  }
  detachTabDebugger(tabId);
  STATE.lastMousePos.delete(tabId);
  STATE.studioTabIds.delete(tabId);
  STATE.studioPorts.delete(tabId);
});

setInterval(() => {
  checkActiveTabs();
  if (STATE.studioPorts.size > 0 || STATE.activeJobs.audio || STATE.activeJobs.image) {
    try {
      chrome.runtime.getPlatformInfo(() => {});
    } catch {}
  }
  if (STATE.activeJobs.audio || STATE.activeJobs.image) {
    for (const [wTabId, port] of STATE.workerPorts.entries()) {
      try {
        port.postMessage({ type: 'FAH_WORKER_WAKE_TICK', timestamp: Date.now() });
      } catch {
        STATE.workerPorts.delete(wTabId);
      }
    }
    pushToStudioTabs({
      type: 'FAH_TAB_STATUS',
      flowReady: Boolean(STATE.flowTabId),
      aiStudioReady: Boolean(STATE.aiStudioTabId),
    });
  }
}, 2000);

async function checkActiveTabs() {
  const settings = await getStoredSettings();
  const tabs = await chrome.tabs.query({});
  let flowFound = false;
  let aiStudioFound = false;
  let studioFound = STATE.studioPorts.size > 0;

  for (const t of tabs) {
    if (!t.url) continue;
    if (t.url.includes('flow.google') || t.url.includes('labs.google/flow')) {
      flowFound = true;
      if (STATE.flowTabId !== t.id) keepTabAwake(t.id);
      STATE.flowTabId = t.id;
    }
    if (t.url.includes('aistudio.google.com') || t.url.includes('generate-speech')) {
      aiStudioFound = true;
      if (STATE.aiStudioTabId !== t.id) keepTabAwake(t.id);
      STATE.aiStudioTabId = t.id;
    }
    if (STATE.studioTabIds.has(t.id) || isStudioHostUrl(t.url, settings.studioUrl)) {
      studioFound = true;
      STATE.studioTabIds.add(t.id);
      if (!STATE.studioUrl) {
        STATE.studioUrl = t.url;
      }
    }
  }
  return { flowFound, aiStudioFound, studioFound };
}

// ==========================================
// INTERCEPTOR UNDUHAN ASLI CHROME -> WAJIB KE FAH_Studio/audio & FAH_Studio/gambar
// ==========================================

function detectDownloadKind(downloadItem) {
  const now = Date.now();
  const rawUrl = downloadItem.finalUrl || downloadItem.url || '';
  const url = rawUrl.toLowerCase();
  const referrer = (downloadItem.referrer || '').toLowerCase();
  const originalName = (downloadItem.filename || '').toLowerCase();
  const baseNameOnly = originalName.replace(/\\/g, '/').split('/').pop() || '';
  const mime = (downloadItem.mime || '').toLowerCase();

  if (
    baseNameOnly.endsWith('.htm') ||
    baseNameOnly.endsWith('.html') ||
    baseNameOnly.endsWith('.js') ||
    baseNameOnly.endsWith('.css') ||
    baseNameOnly.endsWith('.json') ||
    baseNameOnly.endsWith('.zip') ||
    baseNameOnly.endsWith('.txt') ||
    baseNameOnly.endsWith('.crdownload') ||
    mime.includes('text/html') ||
    url.includes('fah-connector') ||
    url.includes('fah-motionforge')
  ) {
    return null;
  }

  const audioCtx =
    (STATE.pendingNativeDownload.audio && now - STATE.pendingNativeDownload.audio.timestamp < DOWNLOAD_CONTEXT_TTL_MS
      ? STATE.pendingNativeDownload.audio
      : null) ||
    (STATE.recentDownloadContext.audio && now - STATE.recentDownloadContext.audio.timestamp < DOWNLOAD_CONTEXT_TTL_MS
      ? STATE.recentDownloadContext.audio
      : null);

  const imageCtx =
    (STATE.pendingNativeDownload.image && now - STATE.pendingNativeDownload.image.timestamp < DOWNLOAD_CONTEXT_TTL_MS
      ? STATE.pendingNativeDownload.image
      : null) ||
    (STATE.recentDownloadContext.image && now - STATE.recentDownloadContext.image.timestamp < DOWNLOAD_CONTEXT_TTL_MS
      ? STATE.recentDownloadContext.image
      : null);

  const isAudioJobRecent =
    Boolean(audioCtx) ||
    Boolean(STATE.lastJobTimestamps.audio && now - STATE.lastJobTimestamps.audio < DOWNLOAD_CONTEXT_TTL_MS);
  const isImageJobRecent =
    Boolean(imageCtx) ||
    Boolean(STATE.lastJobTimestamps.image && now - STATE.lastJobTimestamps.image < DOWNLOAD_CONTEXT_TTL_MS);

  const isAIStudioOrigin =
    referrer.includes('aistudio.google') ||
    referrer.includes('generate-speech') ||
    url.includes('aistudio.google') ||
    url.includes('generativelanguage') ||
    url.startsWith('blob:https://aistudio.google.com') ||
    url.startsWith('data:audio/');

  const isAudioFile =
    baseNameOnly.endsWith('.wav') ||
    baseNameOnly.endsWith('.mp3') ||
    baseNameOnly.endsWith('.ogg') ||
    baseNameOnly.endsWith('.flac') ||
    baseNameOnly.endsWith('.m4a') ||
    mime.startsWith('audio/') ||
    (isAIStudioOrigin && (mime === 'application/octet-stream' || !mime || baseNameOnly.startsWith('download') || baseNameOnly.includes('generated audio')));

  if (isAudioFile && (isAIStudioOrigin || isAudioJobRecent)) {
    return { kind: 'audio', ctx: audioCtx, rawUrl, originalName: baseNameOnly, mime };
  }

  const isFlowOrigin =
    referrer.includes('flow.google') ||
    referrer.includes('labs.google') ||
    url.includes('flow.google') ||
    url.includes('labs.google') ||
    url.includes('aisandbox-pa.googleapis') ||
    url.startsWith('blob:https://flow.google.com') ||
    url.startsWith('blob:https://labs.google') ||
    url.startsWith('data:image/');

  const isGoogleMediaHost =
    url.includes('googleusercontent') ||
    url.includes('storage.googleapis') ||
    url.includes('lh3.google') ||
    url.startsWith('blob:') ||
    url.startsWith('data:image/');

  const isImageFile =
    baseNameOnly.endsWith('.png') ||
    baseNameOnly.endsWith('.jpg') ||
    baseNameOnly.endsWith('.jpeg') ||
    baseNameOnly.endsWith('.webp') ||
    mime.startsWith('image/') ||
    (isFlowOrigin && !mime.includes('text/') && !mime.includes('html'));

  if (isImageFile && (isFlowOrigin || (isImageJobRecent && (isGoogleMediaHost || !referrer)))) {
    return { kind: 'image', ctx: imageCtx, rawUrl, originalName: baseNameOnly, mime };
  }

  return null;
}

function applySuggestForDetectedDownload(downloadItem, detection, settings, suggest) {
  const { kind, ctx, rawUrl, originalName, mime } = detection;
  const now = Date.now();
  const isFreshContext = Boolean(ctx && now - ctx.timestamp < 10 * 60 * 1000);

  if (kind === 'audio') {
    const folder = sanitizeFolder(settings.audioFolder);
    const ext = originalName.endsWith('.mp3')
      ? 'mp3'
      : originalName.endsWith('.ogg')
      ? 'ogg'
      : originalName.endsWith('.flac')
      ? 'flac'
      : 'wav';

    if (isFreshContext && ctx) {
      ctx.nativeHandled = true;
      ctx.downloadId = downloadItem.id;
      if (rawUrl) ctx.capturedUrl = rawUrl;
      persistSessionState();
    }

    const preferredName = isFreshContext && ctx?.filename ? ctx.filename : '';
    const fallbackManualName =
      originalName &&
      !originalName.startsWith('download') &&
      !originalName.includes('generated audio') &&
      /\.(wav|mp3|ogg|flac)$/i.test(originalName)
        ? originalName
        : `Suara_aistudio.${ext}`;
    const file = sanitizeFilename(preferredName, fallbackManualName);

    suggest({
      filename: `${folder}/${file}`,
      conflictAction: 'uniquify',
    });
    return true;
  }

  if (kind === 'image') {
    const folder = sanitizeFolder(settings.imageFolder);
    const ext =
      originalName.endsWith('.jpg') || originalName.endsWith('.jpeg') || mime.includes('jpeg')
        ? 'jpg'
        : originalName.endsWith('.webp') || mime.includes('webp')
        ? 'webp'
        : 'png';
    const resTag = settings.flowResolution || '1K';

    if (isFreshContext && ctx) {
      ctx.nativeHandled = true;
      ctx.downloadId = downloadItem.id;
      if (rawUrl) ctx.capturedUrl = rawUrl;
      persistSessionState();
    }

    const rawPreferred = isFreshContext && ctx?.filename ? ctx.filename : '';
    const manualFallback =
      originalName && !originalName.startsWith('download') && /\.(png|jpe?g|webp)$/i.test(originalName)
        ? originalName
        : `Gambar_flow (${resTag}).${ext}`;
    const baseName = rawPreferred
      ? rawPreferred.replace(/\.(png|jpe?g|webp)$/i, `.${ext}`)
      : manualFallback;
    const file = sanitizeFilename(baseName, manualFallback);

    suggest({
      filename: `${folder}/${file}`,
      conflictAction: 'uniquify',
    });
    return true;
  }

  return false;
}

function consumeManagedDownloadTarget(downloadItem) {
  const byId = STATE.managedDownloadTargets.get(downloadItem.id);
  if (byId) {
    STATE.managedDownloadTargets.delete(downloadItem.id);
    return byId;
  }
  if (downloadItem.byExtensionId === chrome.runtime.id && STATE.pendingManagedDownloadPaths.length > 0) {
    const now = Date.now();
    while (STATE.pendingManagedDownloadPaths.length > 0) {
      const next = STATE.pendingManagedDownloadPaths.shift();
      if (next && now - next.timestamp < 30000 && next.path) {
        return next.path;
      }
    }
  }
  return null;
}

chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
  const managedTarget = consumeManagedDownloadTarget(downloadItem);
  if (managedTarget) {
    suggest({
      filename: managedTarget,
      conflictAction: 'uniquify',
    });
    return;
  }

  if (
    downloadItem.byExtensionId === chrome.runtime.id ||
    STATE.extensionManagedDownloadIds.has(downloadItem.id)
  ) {
    return;
  }

  if (SETTINGS_HYDRATED) {
    const detection = detectDownloadKind(downloadItem);
    if (!detection) return;
    applySuggestForDetectedDownload(downloadItem, detection, CACHED_SETTINGS, suggest);
    return;
  }

  startupHydrationPromise
    .then(() => getStoredSettings())
    .then((settings) => {
      const detection = detectDownloadKind(downloadItem);
      if (detection) {
        applySuggestForDetectedDownload(downloadItem, detection, settings, suggest);
      } else {
        suggest();
      }
    })
    .catch(() => {
      try {
        suggest();
      } catch {}
    });

  return true;
});

chrome.downloads.onCreated.addListener((downloadItem) => {
  if (!downloadItem || !downloadItem.id) return;
  if (
    downloadItem.byExtensionId === chrome.runtime.id ||
    STATE.extensionManagedDownloadIds.has(downloadItem.id)
  ) {
    return;
  }

  const runOnCreatedCheck = () => {
    const detection = detectDownloadKind(downloadItem);
    if (!detection) return;

    const { kind, ctx, rawUrl } = detection;
    const now = Date.now();
    const hasActiveCtx = Boolean(ctx && now - ctx.timestamp < 10 * 60 * 1000);
    const directHandleActive = Boolean(STATE.websiteFolderSync[kind] || STATE.sidePanelFolderSync[kind]);

    if (hasActiveCtx && ctx) {
      ctx.nativeHandled = true;
      ctx.downloadId = downloadItem.id;
      if (rawUrl) ctx.capturedUrl = rawUrl;
      persistSessionState();

      // Bila Website atau SidePanel sudah memegang FileSystemDirectoryHandle FAH_Studio dengan izin readwrite,
      // kita batalkan unduhan ganda Chrome secara halus setelah URL tertangkap agar tidak ada file tercecer di Downloads root.
      if (directHandleActive) {
        setTimeout(() => {
          try {
            chrome.downloads.cancel(downloadItem.id, () => {
              void chrome.runtime.lastError;
              chrome.downloads.erase({ id: downloadItem.id }, () => {
                void chrome.runtime.lastError;
              });
            });
          } catch {}
        }, 180);
      }
    }
  };

  if (SETTINGS_HYDRATED) {
    runOnCreatedCheck();
  } else {
    startupHydrationPromise.then(runOnCreatedCheck).catch(() => {});
  }
});

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta || !delta.id) return;
  for (const kind of ['audio', 'image']) {
    for (const pool of [STATE.pendingNativeDownload[kind], STATE.recentDownloadContext[kind]]) {
      if (pool && pool.downloadId === delta.id) {
        if (delta.state?.current === 'complete') {
          pool.completed = true;
          chrome.downloads.search({ id: delta.id }, (items) => {
            const item = items?.[0];
            if (item) {
              pool.completedFilename = item.filename || '';
              pool.fileSize = item.fileSize || 0;
              if (item.finalUrl || item.url) pool.capturedUrl = item.finalUrl || item.url;
              persistSessionState();
            }
          });
        } else if (delta.state?.current === 'interrupted') {
          pool.interrupted = true;
          persistSessionState();
        }
      }
    }
  }
});

// ==========================================
// RUNTIME MESSAGE HANDLERS
// ==========================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // 0A. Hover halus alami via koordinat CDP
  if (message.type === 'FAH_MAIN_HOVER_POINT') {
    const tabId = sender.tab?.id;
    hoverPointInMainWorld(tabId, message.x, message.y, {
      fromX: message.fromX,
      fromY: message.fromY,
      immediateDetachMs: message.immediateDetachMs,
      fastMode: Boolean(message.fastMode),
    }).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  // 0B. Klik elemen terpercaya berbasis koordinat CDP
  if (message.type === 'FAH_MAIN_CLICK_ELEMENT' || message.type === 'FAH_MAIN_CLICK_AT_POINT') {
    const tabId = sender.tab?.id;
    clickTargetInMainWorld(tabId, message.clickId, message.x, message.y, {
      fromX: message.fromX,
      fromY: message.fromY,
      immediateDetachMs: message.immediateDetachMs,
      fastMode: Boolean(message.fastMode),
    }).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  // 0B-2. Klik DOM MAIN-world TANPA chrome.debugger (bebas banner Chrome debugging)
  if (message.type === 'FAH_MAIN_DOM_CLICK') {
    const tabId = sender.tab?.id;
    domClickAtPointInMainWorld(tabId, message.x, message.y).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  // 0C. Mengisi teks ke input via koordinat CDP Input.insertText
  if (message.type === 'FAH_MAIN_SET_INPUT_AT_POINT' || message.type === 'FAH_MAIN_SET_INPUT') {
    const tabId = sender.tab?.id;
    setInputAtPointInMainWorld(tabId, message.x, message.y, message.text).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  // 0C-2. Fallback langsung DOM/ClipboardEvent MAIN-world saat editor menolak CDP
  if (message.type === 'FAH_MAIN_DOM_PASTE') {
    const tabId = sender.tab?.id;
    pasteViaMainWorldDomAtPoint(tabId, message.x, message.y, message.text).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  // 0D. Enter / Ctrl+Enter terpercaya via koordinat CDP
  if (message.type === 'FAH_MAIN_SUBMIT_ENTER_AT_POINT' || message.type === 'FAH_MAIN_SUBMIT_FALLBACK') {
    const tabId = sender.tab?.id;
    submitEnterAtPointInMainWorld(tabId, message.x, message.y, message.withCtrlKey, {
      skipFocusScript: message.skipFocusScript,
      immediateDetachMs: message.immediateDetachMs,
    }).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  // 0D-2. Enter / Ctrl+Enter DOM MAIN-world TANPA chrome.debugger
  if (message.type === 'FAH_MAIN_DOM_ENTER') {
    const tabId = sender.tab?.id;
    domEnterAtPointInMainWorld(tabId, message.x, message.y, message.withCtrlKey).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  // 0E. Jadwalkan pelepasan debugger cepat agar Flow tidak mendeteksi sesi debugger terbuka terus
  if (message.type === 'FAH_DETACH_DEBUGGER_SOON') {
    const tabId = sender.tab?.id;
    if (tabId) {
      scheduleDebuggerDetach(tabId, Number(message.delayMs || 2500));
    }
    sendResponse({ success: true });
    return true;
  }

  // 0F. Cek status unduhan asli Chrome untuk audio/gambar
  if (message.type === 'FAH_CHECK_NATIVE_DOWNLOAD') {
    const pending = STATE.pendingNativeDownload[message.jobType];
    sendResponse({
      nativeHandled: Boolean(pending?.nativeHandled),
      completed: Boolean(pending?.completed),
      interrupted: Boolean(pending?.interrupted),
      capturedUrl: pending?.capturedUrl || null,
      completedFilename: pending?.completedFilename || null,
      fileSize: pending?.fileSize || 0,
    });
    return true;
  }

  // 0G. Fetch blob:/http: URL dari MAIN world halaman (memakai cookie & origin halaman)
  if (message.type === 'FAH_MAIN_FETCH_ASSET') {
    const tabId = sender.tab?.id;
    fetchAssetInMainWorld(tabId, message.url, message.expectedType).then((dataUrl) => {
      sendResponse({ dataUrl });
    });
    return true;
  }

  // 0H. Relay update Side Panel UI
  if (message.type === 'FAH_PANEL_STATE_UPDATE' && message.snapshot) {
    STATE.panelSnapshot = {
      ...(STATE.panelSnapshot || {}),
      ...message.snapshot,
    };
    persistSessionState();
    chrome.runtime.sendMessage({
      type: 'FAH_PANEL_STATE_UPDATE',
      snapshot: STATE.panelSnapshot,
    }).catch(() => {});
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'FAH_PANEL_LOG' && message.message) {
    if (!sender.tab) {
      chrome.runtime.sendMessage({
        type: 'FAH_PANEL_LOG',
        message: message.message,
      }).catch(() => {});
    }
    sendResponse({ success: true });
    return true;
  }

  // 0I. Sinyal Kuota Harian Google AI Studio Habis -> Hentikan antrean aman tanpa error
  if (message.type === 'FAH_QUOTA_EXHAUSTED') {
    STATE.activeJobs.audio = null;
    STATE.panelSnapshot = {
      ...(STATE.panelSnapshot || {}),
      badge: 'KUOTA HABIS',
      quotaExhausted: true,
      quotaMessage: message.message || 'Kuota harian gratis Google AI Studio sudah habis.',
    };
    persistSessionState();
    const quotaPayload = {
      type: 'FAH_QUOTA_EXHAUSTED',
      source: message.source || 'aistudio',
      message:
        message.message ||
        'Kuota harian gratis Google AI Studio sudah habis. Website berhenti sementara dengan aman tanpa error.',
      detail: message.detail || '',
      timestamp: Date.now(),
    };
    pushToStudioTabs(quotaPayload);
    chrome.runtime.sendMessage(quotaPayload).catch(() => {});
    sendResponse({ success: true });
    return true;
  }

  // 1. Registrasi Tab Website Studio
  if (message.type === 'FAH_REGISTER_STUDIO_TAB') {
    if (sender.tab && sender.tab.id) {
      STATE.studioTabIds.add(sender.tab.id);
      const url = message.url || sender.tab.url;
      if (url && url.startsWith('http')) {
        STATE.studioUrl = url;
        CACHED_SETTINGS.studioUrl = url;
        chrome.storage.local.set({ studioUrl: url });
      }
    }
    sendResponse({ success: true, registered: true, version: EXTENSION_VERSION });
    return true;
  }

  // 2. Handshake Ping Real-Time
  if (message.type === 'FAH_PING') {
    if (sender.tab && sender.tab.id && message.isStudioTab) {
      STATE.studioTabIds.add(sender.tab.id);
      if (message.studioUrl && message.studioUrl.startsWith('http')) {
        STATE.studioUrl = message.studioUrl;
        CACHED_SETTINGS.studioUrl = message.studioUrl;
        chrome.storage.local.set({ studioUrl: message.studioUrl });
      }
    }

    checkActiveTabs().then(async ({ flowFound, aiStudioFound, studioFound }) => {
      const settings = await getStoredSettings();
      sendResponse({
        success: true,
        installed: true,
        connected: true,
        version: EXTENSION_VERSION,
        flowReady: flowFound,
        aiStudioReady: aiStudioFound,
        studioConnected: studioFound || STATE.studioPorts.size > 0 || STATE.studioTabIds.size > 0,
        studioUrl: settings.studioUrl || STATE.studioUrl,
        folders: {
          imageFolder: settings.imageFolder,
          audioFolder: settings.audioFolder,
        },
        flowResolution: settings.flowResolution,
        automationEnabled: settings.automationEnabled,
        queueControlState: STATE.queueControlState,
        panelSnapshot: STATE.panelSnapshot,
      });
    });
    return true;
  }

  // 3. Simpan & Hubungkan Tautan Website Studio Secara Real-Time
  if (message.type === 'FAH_SET_STUDIO_URL' || message.type === 'FAH_CONNECT_STUDIO_LINK') {
    const rawUrl = (message.url || '').trim();
    const normalizedUrl =
      rawUrl && !rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')
        ? `https://${rawUrl}`
        : rawUrl;

    if (normalizedUrl) {
      STATE.studioUrl = normalizedUrl;
      CACHED_SETTINGS.studioUrl = normalizedUrl;
      chrome.storage.local.set({ studioUrl: normalizedUrl }, async () => {
        const injectedCount = await injectBridgeIntoMatchingTabs(normalizedUrl);
        if (injectedCount === 0 && message.openIfNotFound) {
          chrome.tabs.create({ url: normalizedUrl, active: true });
        }
        const status = await checkActiveTabs();
        sendResponse({
          success: true,
          studioUrl: normalizedUrl,
          injectedTabs: injectedCount,
          studioConnected: status.studioFound || injectedCount > 0,
        });
      });
    } else {
      sendResponse({ success: false, error: 'URL kosong' });
    }
    return true;
  }

  // 4. Buka / Fokus ke Tab Website Studio
  if (message.type === 'FAH_OPEN_DASHBOARD') {
    getStoredSettings().then((settings) => {
      chrome.tabs.query({}, (tabs) => {
        const studioTab =
          tabs.find((t) => t.id && STATE.studioPorts.has(t.id)) ||
          tabs.find((t) => t.id && STATE.studioTabIds.has(t.id)) ||
          tabs.find((t) => t.url && isStudioHostUrl(t.url, settings.studioUrl));

        if (studioTab && studioTab.id) {
          chrome.tabs.update(studioTab.id, { active: true });
          if (studioTab.windowId) {
            chrome.windows.update(studioTab.windowId, { focused: true }).catch(() => {});
          }
        } else if (settings.studioUrl) {
          chrome.tabs.create({ url: settings.studioUrl, active: true });
        } else {
          chrome.tabs.create({ url: 'http://localhost:3000', active: true });
        }
      });
    });
    sendResponse({ success: true });
    return true;
  }

  // 5B. Kontrol Jeda (Pause) & Hentikan (Stop) Real-Time dari Website ke Ekstensi & Tab Aktif
  if (message.type === 'FAH_SET_QUEUE_CONTROL') {
    const nextState =
      message.state === 'paused'
        ? 'paused'
        : message.state === 'stopped'
          ? 'stopped'
          : 'running';
    STATE.queueControlState = nextState;

    const nextBadge =
      nextState === 'paused'
        ? 'DIJEDA'
        : nextState === 'stopped'
          ? 'DIHENTIKAN'
          : STATE.activeJobs.audio || STATE.activeJobs.image
            ? 'PROSES'
            : 'SIAP';

    STATE.panelSnapshot = {
      ...(STATE.panelSnapshot || {}),
      badge: nextBadge,
      queueControlState: nextState,
    };

    if (nextState === 'stopped') {
      STATE.activeJobs.audio = null;
      STATE.activeJobs.image = null;
      STATE.pendingNativeDownload.audio = null;
      STATE.pendingNativeDownload.image = null;
      for (const tid of [...STATE.attachedDebuggerTabs]) {
        detachTabDebugger(tid);
      }
    }
    persistSessionState();

    const controlPayload = {
      type: 'FAH_QUEUE_CONTROL_CHANGED',
      state: nextState,
      timestamp: message.timestamp || Date.now(),
    };

    checkActiveTabs().then(() => {
      if (STATE.aiStudioTabId) {
        chrome.tabs.sendMessage(STATE.aiStudioTabId, controlPayload, () => {
          void chrome.runtime.lastError;
        });
      }
      if (STATE.flowTabId) {
        chrome.tabs.sendMessage(STATE.flowTabId, controlPayload, () => {
          void chrome.runtime.lastError;
        });
      }
    });
    broadcastToAllTabs(controlPayload);
    chrome.runtime.sendMessage({
      type: 'FAH_PANEL_STATE_UPDATE',
      snapshot: STATE.panelSnapshot,
    }).catch(() => {});
    const logMsg =
      nextState === 'paused'
        ? `[Website -> Ekstensi ${new Date().toLocaleTimeString()}] Antrean DIJEDA — menahan unduhan otomatis di AI Studio & Google Flow sampai dilanjutkan.`
        : nextState === 'stopped'
          ? `[Website -> Ekstensi ${new Date().toLocaleTimeString()}] Antrean DIHENTIKAN penuh oleh Website.`
          : `[Website -> Ekstensi ${new Date().toLocaleTimeString()}] Antrean DILANJUTKAN — ekstensi diizinkan mengunduh & melanjutkan tugas.`;
    chrome.runtime.sendMessage({ type: 'FAH_PANEL_LOG', message: logMsg }).catch(() => {});

    sendResponse({ success: true, state: nextState });
    return true;
  }

  // 5. Sakelar Otomasi Master (ON / OFF)
  if (message.type === 'FAH_SET_AUTOMATION_SWITCH') {
    const enabled = Boolean(message.enabled);
    CACHED_SETTINGS.automationEnabled = enabled;
    if (!enabled) {
      if (STATE.activeJobs.audio) {
        pushToStudioTabs({
          type: 'FAH_JOB_FAILED',
          payload: {
            jobType: 'audio',
            sceneId: STATE.activeJobs.audio.sceneId,
            sceneOrder: STATE.activeJobs.audio.sceneOrder,
            isBatch: Boolean(STATE.activeJobs.audio.isBatch),
            batchId: STATE.activeJobs.audio.batchId,
            batchNumber: STATE.activeJobs.audio.batchNumber,
            error: 'AUTOMATION_DISABLED',
            message: 'Otomasi di ekstensi dimatikan oleh pengguna.',
          },
        });
        STATE.activeJobs.audio = null;
      }
      if (STATE.activeJobs.image) {
        pushToStudioTabs({
          type: 'FAH_JOB_FAILED',
          payload: {
            jobType: 'image',
            sceneId: STATE.activeJobs.image.sceneId,
            sceneOrder: STATE.activeJobs.image.sceneOrder,
            error: 'AUTOMATION_DISABLED',
            message: 'Otomasi di ekstensi dimatikan oleh pengguna.',
          },
        });
        STATE.activeJobs.image = null;
      }
      for (const tid of [...STATE.attachedDebuggerTabs]) {
        detachTabDebugger(tid);
      }
    }
    chrome.storage.local.set({ automationEnabled: enabled }, () => {
      broadcastToAllTabs({ type: 'FAH_AUTOMATION_SWITCH_CHANGED', enabled });
      sendResponse({ success: true, enabled });
    });
    return true;
  }

  // 6. Pengaturan Resolusi Google Flow ('1K' default | '2K')
  if (message.type === 'FAH_SET_FLOW_RESOLUTION') {
    const resolution = message.resolution === '2K' ? '2K' : '1K';
    CACHED_SETTINGS.flowResolution = resolution;
    chrome.storage.local.set({ flowResolution: resolution }, () => {
      broadcastToAllTabs({ type: 'FAH_FLOW_RESOLUTION_CHANGED', resolution });
      sendResponse({ success: true, flowResolution: resolution });
    });
    return true;
  }

  // 7. Pengaturan Folder Unduhan
  if (message.type === 'FAH_SET_FOLDERS') {
    (async () => {
      const autoBase = await detectLatestExtractedExtensionFolder();
      const updates = {
        folderSchemaVersion: FOLDER_SCHEMA_VERSION,
        folderCustomizedByUser: message.userCustomized !== false,
      };
      if (message.imageFolder !== undefined && message.imageFolder.trim()) {
        updates.imageFolder = normalizeStoredFolderPath(
          sanitizeFolder(message.imageFolder),
          'image',
          autoBase
        );
        CACHED_SETTINGS.imageFolder = updates.imageFolder;
      }
      if (message.audioFolder !== undefined && message.audioFolder.trim()) {
        updates.audioFolder = normalizeStoredFolderPath(
          sanitizeFolder(message.audioFolder),
          'audio',
          autoBase
        );
        CACHED_SETTINGS.audioFolder = updates.audioFolder;
      }
      CACHED_SETTINGS.folderCustomizedByUser = updates.folderCustomizedByUser;
      chrome.storage.local.set(updates, async () => {
        const updated = await getStoredSettings();
        broadcastToAllTabs({
          type: 'FAH_FOLDERS_UPDATED',
          folders: { imageFolder: updated.imageFolder, audioFolder: updated.audioFolder },
        });
        sendResponse({ success: true, folders: updated });
      });
    })();
    return true;
  }

  // 7A. Reset Folder ke Deteksi Otomatis Paket Ekstensi Terbaru
  if (message.type === 'FAH_RESET_FOLDERS_AUTO') {
    chrome.storage.local.set({ folderCustomizedByUser: false }, async () => {
      const updated = await getStoredSettings(true);
      broadcastToAllTabs({
        type: 'FAH_FOLDERS_UPDATED',
        folders: { imageFolder: updated.imageFolder, audioFolder: updated.audioFolder },
      });
      sendResponse({ success: true, folders: updated });
    });
    return true;
  }

  // 7B. Status Sinkronisasi Folder Lokal Website
  if (message.type === 'FAH_SET_WEBSITE_FOLDER_SYNC') {
    STATE.websiteFolderSync = {
      audio: Boolean(message.audio),
      image: Boolean(message.image),
    };
    persistSessionState();
    sendResponse({ success: true, websiteFolderSync: STATE.websiteFolderSync });
    return true;
  }

  // 7C. Status Sinkronisasi Folder Lokal Chrome Side Panel
  if (message.type === 'FAH_SET_SIDEPANEL_FOLDER_SYNC') {
    STATE.sidePanelFolderSync = {
      audio: Boolean(message.audio),
      image: Boolean(message.image),
    };
    persistSessionState();
    sendResponse({ success: true, sidePanelFolderSync: STATE.sidePanelFolderSync });
    return true;
  }

  // 8. Relay Progres & Kegagalan Real-Time
  if (message.type === 'FAH_JOB_PROGRESS') {
    pushToStudioTabs({
      type: 'FAH_JOB_PROGRESS',
      payload: message.payload,
    });
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'FAH_JOB_FAILED') {
    const failedType = message.payload?.jobType;
    if (failedType === 'audio' || failedType === 'image') {
      STATE.activeJobs[failedType] = null;
    }
    pushToStudioTabs({
      type: 'FAH_JOB_FAILED',
      payload: message.payload,
    });
    sendResponse({ success: true });
    return true;
  }

  // 9. Persiapkan Penangkap Unduhan Asli Sebelum Mengklik Tombol Unduh
  if (message.type === 'FAH_PREPARE_NATIVE_DOWNLOAD') {
    if (STATE.queueControlState === 'stopped' || STATE.queueControlState === 'paused') {
      sendResponse({ success: false, blockedByState: STATE.queueControlState });
      return true;
    }
    const { jobType, sceneId, sceneOrder, filename, preferCustomDir } = message;
    if (jobType === 'image' || jobType === 'audio') {
      const now = Date.now();
      const ctxObj = {
        sceneId,
        sceneOrder,
        filename,
        preferCustomDir: Boolean(preferCustomDir),
        fallbackDownloadTriggered: false,
        timestamp: now,
        nativeHandled: false,
        completed: false,
        interrupted: false,
        downloadId: null,
        capturedUrl: null,
      };
      STATE.pendingNativeDownload[jobType] = ctxObj;
      STATE.recentDownloadContext[jobType] = ctxObj;
      STATE.lastJobTimestamps[jobType] = now;
      persistSessionState();
    }
    sendResponse({ success: true });
    return true;
  }

  // 10. Kirim Tugas Gambar ke Google Flow
  if (message.type === 'FAH_DISPATCH_IMAGE_JOB') {
    if (sender.tab && sender.tab.id) {
      STATE.studioTabIds.add(sender.tab.id);
    }
    if (STATE.queueControlState === 'stopped') {
      sendResponse({
        success: false,
        error: 'QUEUE_STOPPED',
        message: 'Antrean sedang dalam status dihentikan oleh website.',
      });
      return true;
    }
    getStoredSettings().then((settings) => {
      if (!settings.automationEnabled) {
        sendResponse({
          success: false,
          error: 'AUTOMATION_DISABLED',
          message: 'Otomasi di ekstensi sedang dimatikan. Aktifkan sakelar switch terlebih dahulu.',
        });
        return;
      }
      STATE.activeJobs.image = message.job;
      STATE.lastJobTimestamps.image = Date.now();
      persistSessionState();
      handleImageJob({ ...message.job, resolution: settings.flowResolution }, sendResponse);
    });
    return true;
  }

  // 11. Kirim Tugas Audio ke Google AI Studio
  if (message.type === 'FAH_DISPATCH_AUDIO_JOB') {
    if (sender.tab && sender.tab.id) {
      STATE.studioTabIds.add(sender.tab.id);
    }
    if (STATE.queueControlState === 'stopped') {
      sendResponse({
        success: false,
        error: 'QUEUE_STOPPED',
        message: 'Antrean sedang dalam status dihentikan oleh website.',
      });
      return true;
    }
    getStoredSettings().then((settings) => {
      if (!settings.automationEnabled) {
        sendResponse({
          success: false,
          error: 'AUTOMATION_DISABLED',
          message: 'Otomasi di ekstensi sedang dimatikan. Aktifkan sakelar switch terlebih dahulu.',
        });
        return;
      }
      STATE.activeJobs.audio = message.job;
      STATE.lastJobTimestamps.audio = Date.now();
      persistSessionState();
      handleAudioJob(message.job, sendResponse);
    });
    return true;
  }

  // 12. Asset Selesai Dibuat -> Validasi Data Audio/Gambar Ketat -> Simpan Rapi ke FAH_Studio -> Kirim ke Website
  if (message.type === 'FAH_ASSET_READY') {
    if (STATE.queueControlState === 'stopped') {
      sendResponse({ success: false, aborted: true, error: 'QUEUE_STOPPED' });
      return true;
    }
    const payload = { ...message.payload };

    (async () => {
      const settings = await getStoredSettings();
      const folderName = payload.type === 'image' ? settings.imageFolder : settings.audioFolder;
      const safeFolder = sanitizeFolder(folderName);
      const resTag = settings.flowResolution || '1K';
      const fallbackName =
        payload.type === 'image'
          ? `Gambar_Adegan_${String(payload.sceneOrder || 1).padStart(2, '0')} (${resTag}).png`
          : payload.isBatch
            ? `Batch_${String(payload.batchNumber || 1).padStart(2, '0')}.wav`
            : `Suara_Adegan_${String(payload.sceneOrder || 1).padStart(2, '0')}.wav`;
      const safeFilename = sanitizeFilename(payload.filename, fallbackName);
      const downloadPath = `${safeFolder}/${safeFilename}`;

      const pending =
        STATE.pendingNativeDownload[payload.type] || STATE.recentDownloadContext[payload.type];
      if (!payload.assetUrl && pending?.capturedUrl && !pending.capturedUrl.startsWith('blob:')) {
        payload.assetUrl = pending.capturedUrl;
      }

      if (payload.type === 'audio') {
        if (payload.dataUrl && !payload.dataUrl.startsWith('data:audio/')) {
          payload.dataUrl = '';
        }
      } else if (payload.type === 'image') {
        if (payload.dataUrl && !payload.dataUrl.startsWith('data:image/')) {
          payload.dataUrl = '';
        }
      }

      if (!payload.dataUrl && payload.assetUrl) {
        const fetched = await fetchUrlAsDataUrl(payload.assetUrl, payload.type);
        if (fetched) {
          payload.dataUrl = fetched;
        }
      }

      const hasValidDataUrl =
        payload.type === 'audio'
          ? Boolean(payload.dataUrl && payload.dataUrl.startsWith('data:audio/') && payload.dataUrl.length > 300)
          : Boolean(payload.dataUrl && payload.dataUrl.startsWith('data:image/') && payload.dataUrl.length > 300);

      const hasValidHttpUrl = Boolean(payload.assetUrl && payload.assetUrl.startsWith('http'));

      if (!hasValidDataUrl && !hasValidHttpUrl) {
        STATE.activeJobs[payload.type] = null;
        pushToStudioTabs({
          type: 'FAH_JOB_FAILED',
          payload: {
            jobType: payload.type,
            sceneId: payload.sceneId,
            sceneOrder: payload.sceneOrder,
            isBatch: Boolean(payload.isBatch),
            batchId: payload.batchId,
            batchNumber: payload.batchNumber,
            error: 'INVALID_OR_EMPTY_MEDIA',
            message: `File ${payload.type === 'audio' ? 'WAV AI Studio' : 'gambar Flow'} gagal tervalidasi sebagai media asli.`,
          },
        });
        sendResponse({ success: false, error: 'INVALID_OR_EMPTY_MEDIA' });
        return;
      }

      const dlExt =
        payload.type === 'image' && payload.dataUrl?.startsWith('data:image/jpeg')
          ? 'jpg'
          : payload.type === 'image'
          ? 'png'
          : 'wav';
      const finalFile = safeFilename.replace(/\.(png|jpe?g|webp|wav|mp3)$/i, `.${dlExt}`);

      // Simpan langsung bila Chrome Side Panel memegang handle FAH_Studio aktif
      const savedBySidePanel = Boolean(STATE.sidePanelFolderSync[payload.type] && hasValidDataUrl);
      if (savedBySidePanel) {
        chrome.runtime.sendMessage({
          type: 'FAH_SIDEPANEL_SAVE_ASSET',
          payload: {
            type: payload.type,
            filename: finalFile,
            dataUrl: payload.dataUrl,
          },
        }).catch(() => {});
      }

      const alreadySavedNatively =
        Boolean(payload.savedViaDirectoryHandle) ||
        savedBySidePanel ||
        Boolean(STATE.websiteFolderSync[payload.type] && hasValidDataUrl) ||
        Boolean(
          pending &&
            (pending.nativeHandled || pending.fallbackDownloadTriggered) &&
            !pending.interrupted &&
            Date.now() - pending.timestamp < 10 * 60 * 1000
        );

      // Cek ulang langsung riwayat unduhan Chrome 35 detik terakhir agar TIDAK PERNAH terjadi unduhan ganda!
      let chromeAlreadyHasRecentDl = false;
      if (!alreadySavedNatively && chrome.downloads?.search) {
        try {
          const recentItems = await new Promise((resolve) => {
            chrome.downloads.search({ limit: 8, orderBy: ['-startTime'] }, (items) =>
              resolve(Array.isArray(items) ? items : [])
            );
          });
          const cutoff = Date.now() - 35000;
          chromeAlreadyHasRecentDl = recentItems.some((item) => {
            if (!item || item.state === 'interrupted') return false;
            const startedMs = item.startTime ? Date.parse(item.startTime) : 0;
            if (!startedMs || startedMs < cutoff) return false;
            const fn = (item.filename || '').toLowerCase();
            const url = (item.finalUrl || item.url || '').toLowerCase();
            const ref = (item.referrer || '').toLowerCase();
            if (payload.type === 'audio') {
              return (
                fn.endsWith('.wav') ||
                fn.includes('generated audio') ||
                url.includes('aistudio.google') ||
                ref.includes('aistudio.google')
              );
            }
            return (
              fn.endsWith('.png') ||
              fn.endsWith('.jpg') ||
              fn.endsWith('.jpeg') ||
              fn.endsWith('.webp') ||
              url.includes('flow.google') ||
              url.includes('labs.google') ||
              ref.includes('flow.google') ||
              ref.includes('labs.google')
            );
          });
        } catch {}
      }

      // Lakukan 1 unduhan fallback terarah ke FAH_Studio/audio|gambar HANYA bila benar-benar belum ada unduhan Chrome/Handle
      if (!alreadySavedNatively && !chromeAlreadyHasRecentDl && hasValidDataUrl && chrome.downloads) {
        if (pending) pending.fallbackDownloadTriggered = true;
        const exactDownloadPath = `${safeFolder}/${finalFile}`;
        STATE.pendingManagedDownloadPaths.push({
          path: exactDownloadPath,
          kind: payload.type,
          timestamp: Date.now(),
        });
        if (STATE.pendingManagedDownloadPaths.length > 10) {
          STATE.pendingManagedDownloadPaths.shift();
        }
        chrome.downloads.download(
          {
            url: payload.dataUrl,
            filename: exactDownloadPath,
            conflictAction: 'uniquify',
            saveAs: false,
          },
          (dlId) => {
            if (dlId) {
              STATE.extensionManagedDownloadIds.add(dlId);
              if (STATE.extensionManagedDownloadIds.size > 150) {
                STATE.extensionManagedDownloadIds.delete(STATE.extensionManagedDownloadIds.values().next().value);
              }
              STATE.managedDownloadTargets.set(dlId, exactDownloadPath);
              if (STATE.managedDownloadTargets.size > 150) {
                STATE.managedDownloadTargets.delete(STATE.managedDownloadTargets.keys().next().value);
              }
            }
          }
        );
      }

      if (payload.type === 'audio' || payload.type === 'image') {
        STATE.activeJobs[payload.type] = null;
        if (STATE.pendingNativeDownload[payload.type]?.nativeHandled) {
          STATE.pendingNativeDownload[payload.type] = null;
        }
        persistSessionState();
      }

      pushToStudioTabs({
        type: 'FAH_ASSET_COLLECTED',
        payload: {
          ...payload,
          filename: finalFile,
          folderPath: payload.customFolderLabel
            ? `${payload.customFolderLabel}/${finalFile}`
            : `${safeFolder}/${finalFile}`,
        },
      });

      sendResponse({ success: true, downloadedTo: `${safeFolder}/${finalFile}` });
    })();

    return true;
  }
});

// ==========================================
// DISPATCHERS TO GOOGLE FLOW & AI STUDIO
// ==========================================

async function handleImageJob(job, sendResponse) {
  const { flowFound } = await checkActiveTabs();

  if (!flowFound || !STATE.flowTabId) {
    chrome.tabs.create({ url: 'https://flow.google.com', active: false }, (newTab) => {
      STATE.flowTabId = newTab.id;
      keepTabAwake(newTab.id);
      setTimeout(() => {
        dispatchPromptToFlowTab(STATE.flowTabId, job, sendResponse);
      }, 5000);
    });
    return;
  }

  keepTabAwake(STATE.flowTabId);
  dispatchPromptToFlowTab(STATE.flowTabId, job, sendResponse);
}

function dispatchPromptToFlowTab(tabId, job, sendResponse) {
  chrome.tabs.sendMessage(
    tabId,
    { type: 'FLOW_EXECUTE_PROMPT', job, queueControlState: STATE.queueControlState },
    (res) => {
      const err = chrome.runtime.lastError;
      if (err) {
        chrome.scripting
          .executeScript({
            target: { tabId },
            files: ['content_flow.js'],
          })
          .then(() => {
            setTimeout(() => {
              chrome.tabs.sendMessage(
                tabId,
                { type: 'FLOW_EXECUTE_PROMPT', job, queueControlState: STATE.queueControlState },
                (retryRes) => {
                  if (chrome.runtime.lastError) {
                    sendResponse({
                      success: false,
                      error: 'FLOW_TAB_COMMUNICATION_ERROR',
                      message: chrome.runtime.lastError.message,
                    });
                  } else if (retryRes && retryRes.success === false) {
                    sendResponse(retryRes);
                  } else {
                    sendResponse({ success: true, status: 'processing', details: retryRes });
                  }
                }
              );
            }, 1200);
          })
          .catch((injErr) => {
            sendResponse({
              success: false,
              error: 'FLOW_TAB_INJECTION_FAILED',
              message: injErr.message,
            });
          });
      } else if (res && res.success === false) {
        sendResponse(res);
      } else {
        sendResponse({ success: true, status: 'processing', details: res });
      }
    }
  );
}

async function handleAudioJob(job, sendResponse) {
  const { aiStudioFound } = await checkActiveTabs();

  if (!aiStudioFound || !STATE.aiStudioTabId) {
    chrome.tabs.create(
      {
        url: 'https://aistudio.google.com/generate-speech?model=gemini-3.8-flash-tts',
        active: false,
      },
      (newTab) => {
        STATE.aiStudioTabId = newTab.id;
        setTimeout(() => {
          dispatchNarrationToAIStudioTab(STATE.aiStudioTabId, job, sendResponse);
        }, 5000);
      }
    );
    return;
  }

  dispatchNarrationToAIStudioTab(STATE.aiStudioTabId, job, sendResponse);
}

async function dispatchNarrationToAIStudioTab(tabId, job, sendResponse) {
  await installAIStudioMainAudioHook(tabId);
  chrome.tabs.sendMessage(
    tabId,
    { type: 'AISTUDIO_EXECUTE_TTS', job, queueControlState: STATE.queueControlState },
    (res) => {
      const err = chrome.runtime.lastError;
      if (err) {
        chrome.scripting
          .executeScript({
            target: { tabId },
            files: ['content_aistudio.js'],
          })
          .then(() => {
            setTimeout(() => {
              chrome.tabs.sendMessage(
                tabId,
                { type: 'AISTUDIO_EXECUTE_TTS', job, queueControlState: STATE.queueControlState },
                (retryRes) => {
                  if (chrome.runtime.lastError) {
                    sendResponse({
                      success: false,
                      error: 'AISTUDIO_TAB_COMMUNICATION_ERROR',
                      message: chrome.runtime.lastError.message,
                    });
                  } else if (retryRes && retryRes.success === false) {
                    sendResponse(retryRes);
                  } else {
                    sendResponse({ success: true, status: 'processing', details: retryRes });
                  }
                }
              );
            }, 1200);
          })
          .catch((injErr) => {
            sendResponse({
              success: false,
              error: 'AISTUDIO_TAB_INJECTION_FAILED',
              message: injErr.message,
            });
          });
      } else if (res && res.success === false) {
        sendResponse(res);
      } else {
        sendResponse({ success: true, status: 'processing', details: res });
      }
    }
  );
}
