/**
 * FAH Connector - Google AI Studio TTS Adapter & Quota Guard v1.4.0
 *
 * Fitur Utama:
 * 1. Kontrol lewat Chrome Native Side Panel (zero injeksi sidebar/CSS ke halaman Google AI Studio).
 * 2. Menempel narasi & klik Run (Ctrl + Enter) satu kali bersih via klik terpercaya (`isTrusted: true`).
 * 3. Deteksi real-time notifikasi / HTTP 429 "Kuota harian gratis habis" pada Google AI Studio ->
 *    langsung menghentikan percobaan ulang dan mengirim peringatan aman ke Website agar antrean jeda tanpa error.
 * 4. Menunggu STRICT sampai sintesis selesai & tombol Unduh aktif, menangkap WAV asli tervalidasi
 *    (RIFF/WAVE + Web Audio API decode + energi suara > 0), menyimpannya ke `FAH_Studio/audio`, dan mengirim ke Website.
 */

if (
  window.location.hostname.includes('aistudio') ||
  window.location.href.includes('aistudio.google.com') ||
  window.location.href.includes('generate-speech')
) {
  initFahAIStudioExtension();
}

function initFahAIStudioExtension() {
  if (window.__FAH_AISTUDIO_INITIALIZED__) return;
  window.__FAH_AISTUDIO_INITIALIZED__ = true;

  let automationEnabled = true;
  let currentAudioFolder = 'fah-motionforge-v1.4.0/FAH_Studio/audio';
  let latestCapturedMainAudio = null;
  let latestDownloadCapturedAudio = null;
  let latestMainQuotaAlert = null;
  let lastQuotaEmittedAt = 0;
  let activeAudioJobToken = 0;
  let queueControlState = 'running'; // 'running' | 'paused' | 'stopped'
  const processedAudioJobIds = new Set();
  let activeWakeTickFn = null;
  let keepalivePort = null;

  function connectKeepalivePort() {
    try {
      keepalivePort = chrome.runtime.connect({ name: 'fah-tab-keepalive' });
      keepalivePort.onMessage.addListener((msg) => {
        if (msg?.type === 'FAH_WORKER_WAKE_TICK' && typeof activeWakeTickFn === 'function') {
          try {
            activeWakeTickFn();
          } catch {}
        }
      });
      keepalivePort.onDisconnect.addListener(() => {
        keepalivePort = null;
        setTimeout(connectKeepalivePort, 2000);
      });
    } catch {
      keepalivePort = null;
    }
  }
  connectKeepalivePort();

  async function waitIfPausedAudio(token, contextLabel) {
    let loggedPause = false;
    while (queueControlState === 'paused' && token === activeAudioJobToken && automationEnabled) {
      if (!loggedPause) {
        loggedPause = true;
        updateSidePanelSnapshot({ badge: 'DIJEDA' });
        addConsoleLog(
          `⏸ DIJEDA: ${contextLabel || 'Menahan proses & unduhan AI Studio sampai Website klik Lanjutkan...'}`
        );
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (loggedPause && queueControlState === 'running' && token === activeAudioJobToken && automationEnabled) {
      updateSidePanelSnapshot({ badge: 'PROSES' });
      addConsoleLog(`▶ LANJUTKAN: Melanjutkan AI Studio (${contextLabel || 'memproses / mengunduh'})...`);
    }
  }

  function addConsoleLog(msg) {
    try {
      chrome.runtime.sendMessage({
        type: 'FAH_PANEL_LOG',
        message: `[AI Studio ${new Date().toLocaleTimeString()}] ${msg}`,
      }).catch(() => {});
    } catch {}
  }

  function updateSidePanelSnapshot(patch) {
    try {
      chrome.runtime.sendMessage({
        type: 'FAH_PANEL_STATE_UPDATE',
        snapshot: { jobType: 'audio', ...patch },
      }).catch(() => {});
    } catch {}
  }

  chrome.storage.local.get(['automationEnabled', 'audioFolder'], (res) => {
    automationEnabled = res.automationEnabled !== undefined ? Boolean(res.automationEnabled) : true;
    if (res.audioFolder) currentAudioFolder = res.audioFolder;
  });

  // ==========================================
  // DETEKSI KUOTA HARIAN HABIS GOOGLE AI STUDIO
  // ==========================================
  const QUOTA_PATTERNS = [
    /quota\s*(exceeded|exhausted|limit|reached|habis|tercapai)/i,
    /exceeded\s+(your\s+)?(current\s+)?quota/i,
    /resource[_\s-]*exhausted/i,
    /(daily|free[\s-]*tier|usage|rate)[\s-]*(quota|limit)/i,
    /rate[\s-]*limit\s*(exceeded|reached|hit)?/i,
    /too\s+many\s+requests/i,
    /reached\s+(your|the)\s+(daily\s+|free\s+|usage\s+|rate\s+|generation\s+)?limit/i,
    /try\s+again\s+(later|tomorrow|after\s+some\s+time)/i,
    /out\s+of\s+(free\s+)?quota/i,
    /billing|upgrade\s+your\s+plan|pay-as-you-go/i,
    /kuota\s*(harian|gratis|penggunaan)?\s*(sudah\s*)?(habis|tercapai|penuh|melebihi)/i,
    /batas\s*(kuota|harian|penggunaan)\s*(tercapai|habis)/i,
  ];

  function matchesQuotaText(rawText) {
    if (!rawText || typeof rawText !== 'string') return false;
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text || text.length > 600) return false;
    // Abaikan label statis tombol menu / teks deskripsi panjang
    if (/upgrade to paid|view pricing/i.test(text) && text.length < 40) return false;
    return QUOTA_PATTERNS.some((rx) => rx.test(text));
  }

  function detectAIStudioQuotaWarningOnPage(sinceTimestamp = 0) {
    if (
      latestMainQuotaAlert &&
      (!sinceTimestamp || latestMainQuotaAlert.timestamp >= sinceTimestamp)
    ) {
      return latestMainQuotaAlert.message;
    }

    const alertSelectors = [
      '.mat-mdc-snack-bar-container',
      '.mdc-snackbar',
      'mat-snack-bar-container',
      '.mat-mdc-dialog-container',
      '[role="alert"]',
      '[role="status"]',
      'ms-error-callout',
      '.error-banner',
      '.error-message',
      '[class*="snack-bar" i]',
      '[class*="snackbar" i]',
      '[class*="toast" i]',
      '[class*="error" i]',
      '[class*="warning" i]',
    ];

    for (const sel of alertSelectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of nodes) {
        if (!isElementVisible(el)) continue;
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (matchesQuotaText(txt)) {
          return txt;
        }
      }
    }
    return null;
  }

  function broadcastQuotaExhausted(rawDetail) {
    const now = Date.now();
    if (now - lastQuotaEmittedAt < 4000) return;
    lastQuotaEmittedAt = now;
    const userMessage =
      'Kuota harian gratis Google AI Studio sudah habis. Website otomatis berhenti sementara dengan aman tanpa error/kendala.';
    updateSidePanelSnapshot({
      badge: 'KUOTA HABIS',
      quotaExhausted: true,
      quotaMessage: userMessage,
    });
    addConsoleLog(`⚠ ${userMessage}`);
    try {
      chrome.runtime.sendMessage({
        type: 'FAH_QUOTA_EXHAUSTED',
        source: 'aistudio',
        message: userMessage,
        detail: rawDetail || '',
      }).catch(() => {});
    } catch {}
  }

  // Tangkap audio & sinyal kuota HTTP 429/RESOURCE_EXHAUSTED dari world: MAIN
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;

    if (event.data.fahMainQuotaExceeded) {
      const detail = event.data.rawMessage || `HTTP ${event.data.status || 429} Resource Exhausted`;
      latestMainQuotaAlert = {
        message: detail,
        timestamp: event.data.timestamp || Date.now(),
      };
      broadcastQuotaExhausted(detail);
      return;
    }

    if (!event.data.fahMainAudioCaptured) return;
    if (
      event.data.dataUrl &&
      typeof event.data.dataUrl === 'string' &&
      event.data.dataUrl.startsWith('data:audio/') &&
      event.data.dataUrl.length > 300
    ) {
      const capturedObj = {
        dataUrl: event.data.dataUrl,
        mimeType: event.data.mimeType || 'audio/wav',
        size: event.data.size || 0,
        duration: typeof event.data.duration === 'number' ? event.data.duration : undefined,
        sourceKind: event.data.sourceKind || 'blob_url',
        blobUrl: event.data.blobUrl || '',
        timestamp: event.data.timestamp || Date.now(),
      };
      latestCapturedMainAudio = capturedObj;
      if (
        capturedObj.sourceKind === 'blob_url' ||
        capturedObj.sourceKind === 'anchor_click' ||
        capturedObj.sourceKind === 'media_src' ||
        capturedObj.sourceKind === 'fetch'
      ) {
        latestDownloadCapturedAudio = capturedObj;
      }
    }
  });

  // Pantau pasif notifikasi kuota AI Studio saat tidak sedang dalam job aktif sekalipun
  try {
    const passiveQuotaObserver = new MutationObserver(() => {
      const warn = detectAIStudioQuotaWarningOnPage(Date.now() - 8000);
      if (warn) {
        broadcastQuotaExhausted(warn);
      }
    });
    if (document.body) {
      passiveQuotaObserver.observe(document.body, { childList: true, subtree: true });
    }
  } catch {}

  // ==========================================
  // READ-ONLY DOM HELPERS (TERMASUK SHADOW DOM)
  // ==========================================
  function isElementVisible(el) {
    if (!el) return false;
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    } catch {
      return true;
    }
  }

  function queryFirstPage(selectors) {
    for (const s of selectors) {
      try {
        const els = document.querySelectorAll(s);
        for (const el of els) {
          if (isElementVisible(el)) return el;
        }
      } catch {}
    }
    return null;
  }

  function findAllEditableCandidates() {
    const found = [];
    const seen = new Set();
    const visit = (root) => {
      if (!root) return;
      try {
        const direct = root.querySelectorAll(
          'textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]'
        );
        for (const el of direct) {
          if (!seen.has(el)) {
            seen.add(el);
            found.push(el);
          }
        }
        const all = root.querySelectorAll('*');
        for (const el of all) {
          if (el.shadowRoot) visit(el.shadowRoot);
        }
      } catch {}
    };
    visit(document);
    return found;
  }

  function readRealEditableText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return (el.value || '').trim();
    }
    let raw = '';
    try {
      const clone = el.cloneNode(true);
      clone
        .querySelectorAll?.('[class*="placeholder" i], [data-placeholder-el], [aria-hidden="true"]')
        .forEach((n) => n.remove());
      raw = (clone.textContent || clone.innerText || '').trim();
    } catch {
      raw = (el.textContent || el.innerText || '').trim();
    }
    const strippedPlaceholder = raw
      .replace(/\[amused\]\s*That's a great idea!\s*\[laughs\]\s*\(Type '\[' for tags\)/gi, '')
      .replace(/\(Type '\[' for tags\)/gi, '')
      .trim();
    return strippedPlaceholder;
  }

  function getSampleContextBottomY() {
    let maxBottom = 0;
    const nodes = document.querySelectorAll('label, span, div, p, h1, h2, h3, h4');
    for (const el of nodes) {
      if (el.children.length > 2) continue;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (txt === 'sample context' || txt === 'style instructions' || txt === 'system instructions') {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.bottom > maxBottom) {
          maxBottom = r.bottom;
        }
      }
    }
    return maxBottom;
  }

  function getAddSpeechBlockTopY() {
    const btns = document.querySelectorAll('button, [role="button"]');
    for (const b of btns) {
      if (!isElementVisible(b)) continue;
      const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (txt.includes('add speech block') || txt.includes('tambah blok')) {
        return b.getBoundingClientRect().top;
      }
    }
    return window.innerHeight * 2;
  }

  function isExcludedContextOrStyleInput(el) {
    if (!el) return true;
    if (el.closest('header, nav, ms-header, ms-run-settings, ms-right-side-panel, ms-model-selector')) {
      return true;
    }
    if (el.tagName === 'INPUT') return true;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.readOnly) return true;

    // Jangan memilih anak node di dalam parent contenteditable yang sama
    if (el.parentElement?.closest('[contenteditable="true"], [contenteditable=""]')) {
      return true;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 28) return true;

    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
    const ph = (el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '').toLowerCase();
    const nameId = `${el.id || ''} ${el.getAttribute('name') || ''} ${el.className || ''}`.toLowerCase();
    const selfMeta = `${aria} ${ph} ${nameId}`;

    if (
      selfMeta.includes('sample context') ||
      selfMeta.includes('style instruction') ||
      selfMeta.includes('system instruction') ||
      selfMeta.includes('search') ||
      selfMeta.includes('filter') ||
      selfMeta.includes('project name')
    ) {
      return true;
    }

    // Periksa wrapper terdekat khusus Sample Context / Style Instructions (maks tinggi 280px)
    let p = el.parentElement;
    for (let d = 0; d < 4 && p && p !== document.body; d++) {
      const pr = p.getBoundingClientRect();
      if (pr.height <= 280) {
        const pTxt = (p.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const tag = p.tagName.toLowerCase();
        if (tag.includes('sample-context') || tag.includes('system-instruction') || tag.includes('style-instruction')) {
          return true;
        }
        if (
          (pTxt.startsWith('sample context') ||
            pTxt.startsWith('style instructions') ||
            pTxt.startsWith('system instructions')) &&
          !pTxt.includes('speaker') &&
          !pTxt.includes('expression')
        ) {
          return true;
        }
      }
      p = p.parentElement;
    }

    return false;
  }

  function findSpeechInput() {
    const allInputs = findAllEditableCandidates();
    const sampleCtxBottom = getSampleContextBottomY();
    const addBlockTop = getAddSpeechBlockTopY();
    const scored = [];

    for (const el of allInputs) {
      if (!isElementVisible(el)) continue;
      if (isExcludedContextOrStyleInput(el)) continue;

      const rect = el.getBoundingClientRect();
      let score = 0;

      if (el.closest('ms-speech-block, [class*="speech-block" i], [class*="dialogue" i]')) {
        score += 120;
      }

      // Periksa konteks kartu Speaker di atasnya (Speaker 1 / + Expression / Tag hint)
      let card = el.parentElement;
      for (let d = 0; d < 6 && card && card !== document.body; d++) {
        const cr = card.getBoundingClientRect();
        if (cr.height > 460) break;
        const cardTxt = (card.textContent || '').replace(/\s+/g, ' ').toLowerCase();
        if (cardTxt.includes('speaker') || cardTxt.includes('+ expression') || cardTxt.includes('expression')) {
          score += 95;
          break;
        }
        card = card.parentElement;
      }

      const ph = (
        el.getAttribute('placeholder') ||
        el.getAttribute('data-placeholder') ||
        el.getAttribute('aria-label') ||
        ''
      ).toLowerCase();
      const rawText = (el.textContent || '').toLowerCase();

      if (
        ph.includes("type '['") ||
        ph.includes('tags') ||
        ph.includes('speech') ||
        ph.includes('start typing') ||
        rawText.includes("type '[' for tags") ||
        rawText.includes('amused')
      ) {
        score += 80;
      }

      if (sampleCtxBottom > 0 && rect.top >= sampleCtxBottom - 4) {
        score += 90;
      } else if (sampleCtxBottom > 0 && rect.bottom <= sampleCtxBottom + 180) {
        score -= 70;
      }

      if (addBlockTop < window.innerHeight * 1.5 && rect.bottom <= addBlockTop + 20 && rect.top >= addBlockTop - 360) {
        score += 65;
      }

      if (el.isContentEditable || el.getAttribute('role') === 'textbox') {
        score += 35;
      }

      if (rect.width >= 200 && rect.height >= 40) {
        score += 20;
      }

      scored.push({ el, score, top: rect.top });
    }

    if (scored.length === 0) {
      return queryFirstPage([
        'ms-speech-block [contenteditable="true"]',
        'ms-speech-block textarea',
        'ms-prompt-editor [contenteditable="true"]',
        'ms-prompt-editor textarea',
        'main [contenteditable="true"]',
        '[role="textbox"]',
      ]);
    }

    scored.sort((a, b) => b.score - a.score || b.top - a.top);
    return scored[0].el;
  }

  function isLikelyRunSettingsOrNavButton(b) {
    if (!b) return true;
    if (b.closest('header, nav, ms-header')) return true;
    const aria = (b.getAttribute('aria-label') || '').toLowerCase();
    const tip = (b.getAttribute('mattooltip') || b.getAttribute('title') || '').toLowerCase();
    const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const combined = `${aria} ${tip} ${txt}`;
    if (
      combined.includes('setting') ||
      combined.includes('menu') ||
      combined.includes('history') ||
      combined.includes('get code') ||
      combined.includes('share') ||
      combined.includes('compare') ||
      combined.includes('reset') ||
      combined.includes('theme') ||
      combined.includes('help') ||
      combined.includes('feedback') ||
      combined.includes('speech block') ||
      combined.includes('expression')
    ) {
      return true;
    }
    return false;
  }

  function findRunButton(includeDisabled = true) {
    const candidates = [];
    const buttons = document.querySelectorAll('ms-run-button button, button.run-button, button, [role="button"]');
    const seen = new Set();

    for (const b of buttons) {
      if (seen.has(b)) continue;
      seen.add(b);
      if (!isElementVisible(b) || isLikelyRunSettingsOrNavButton(b)) continue;
      const isDisabled = Boolean(b.disabled || b.getAttribute('aria-disabled') === 'true');
      if (!includeDisabled && isDisabled) continue;

      const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      const cls = (b.className || '').toString().toLowerCase();

      let score = 0;
      if (cls.includes('run-button') || b.closest('ms-run-button')) score += 50;
      if (
        txt === 'run' ||
        /^run\s*(ctrl|⌘|enter|↵|⏎|keyboard_return|subdirectory_arrow_left)/i.test(txt)
      ) {
        score += 65;
      } else if (txt.startsWith('run ') || aria === 'run' || aria.includes('run prompt')) {
        score += 45;
      } else if (b.getAttribute('type') === 'submit' && aria.includes('run')) {
        score += 25;
      } else {
        continue;
      }

      const rect = b.getBoundingClientRect();
      score += Math.min(30, Math.round((rect.top / Math.max(1, window.innerHeight)) * 30));
      if (!isDisabled) score += 20;

      candidates.push({ b, score, top: rect.top });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, c) => c.score - a.score || c.top - a.top);
    return candidates[0].b;
  }

  function findPlayerBarContainer() {
    const anchors = [];
    const timeEls = document.querySelectorAll('span, div, p');
    for (const el of timeEls) {
      if (el.children.length > 0) continue;
      const txt = (el.textContent || '').trim();
      if (/^\d{1,2}:\d{2}$/.test(txt) && isElementVisible(el)) {
        anchors.push(el);
      }
    }
    const playBtn = queryFirstPage([
      'button[aria-label*="Play" i]',
      'button[aria-label*="Pause" i]',
      'button[mattooltip*="Play" i]',
      'button[mattooltip*="Pause" i]',
    ]);
    if (playBtn) anchors.unshift(playBtn);

    for (const anchor of anchors) {
      let parent = anchor.parentElement;
      for (let d = 0; d < 6 && parent; d++) {
        const r = parent.getBoundingClientRect();
        const btns = parent.querySelectorAll('button');
        if (r.height > 20 && r.height <= 140 && btns.length >= 3) {
          return parent;
        }
        parent = parent.parentElement;
      }
    }
    return null;
  }

  function findDownloadAudioButton() {
    const matchDownloadBtn = (root) => {
      const buttons = root.querySelectorAll('button');
      for (const b of buttons) {
        if (!isElementVisible(b)) continue;
        if (b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
        if (b.closest('header, nav, ms-header')) continue;
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        const tip = (b.getAttribute('mattooltip') || b.getAttribute('title') || '').toLowerCase();
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (
          aria.includes('download') ||
          aria.includes('unduh') ||
          tip.includes('download') ||
          tip.includes('unduh') ||
          txt === 'download' ||
          txt === 'file_download' ||
          txt === 'save_alt' ||
          txt === 'download_2'
        ) {
          return b;
        }
      }
      return null;
    };

    const playerBar = findPlayerBarContainer();
    if (playerBar) {
      const barDl = matchDownloadBtn(playerBar);
      if (barDl) return barDl;

      const barButtons = Array.from(playerBar.querySelectorAll('button')).filter(
        (b) => isElementVisible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
      );
      const thumbBtn = barButtons.find((b) => {
        const a = (b.getAttribute('aria-label') || '').toLowerCase();
        const t = (b.textContent || '').toLowerCase();
        return a.includes('good') || a.includes('like') || a.includes('thumb') || t.includes('thumb_up');
      });
      if (thumbBtn) {
        const thumbLeft = thumbBtn.getBoundingClientRect().left;
        const beforeThumb = barButtons.filter((b) => {
          const r = b.getBoundingClientRect();
          const a = (b.getAttribute('aria-label') || '').toLowerCase();
          return (
            r.right <= thumbLeft + 6 &&
            r.width <= 52 &&
            !a.includes('play') &&
            !a.includes('pause') &&
            !a.includes('run')
          );
        });
        if (beforeThumb.length > 0) {
          return beforeThumb[beforeThumb.length - 1];
        }
      }
    }

    const specific = queryFirstPage([
      'button[aria-label*="Download audio" i]',
      'button[aria-label*="Download" i]',
      'button[aria-label*="Unduh" i]',
      'button[mattooltip*="Download" i]',
    ]);
    if (
      specific &&
      !specific.disabled &&
      specific.getAttribute('aria-disabled') !== 'true' &&
      !specific.closest('header, nav, ms-header')
    ) {
      return specific;
    }

    return matchDownloadBtn(document);
  }

  function findAllDeep(tagNameLower) {
    const found = [];
    const visit = (root) => {
      if (!root) return;
      try {
        const direct = root.querySelectorAll(tagNameLower);
        for (const el of direct) {
          found.push(el);
        }
        const all = root.querySelectorAll('*');
        for (const el of all) {
          if (el.shadowRoot) {
            visit(el.shadowRoot);
          }
        }
      } catch {}
    };
    visit(document);
    return found;
  }

  function findPageAudioElement() {
    const audios = findAllDeep('audio');
    if (audios.length === 0) return null;
    const withSrc = audios.find((a) => Boolean(a.currentSrc || a.src || a.querySelector('source[src]')));
    return withSrc || audios[audios.length - 1];
  }

  function getAudioElementSrc(audioEl) {
    if (!audioEl) return '';
    if (audioEl.currentSrc) return audioEl.currentSrc;
    if (audioEl.src) return audioEl.src;
    const source = audioEl.querySelector?.('source[src]');
    return source ? source.src || '' : '';
  }

  function getPlayerTimeSignature() {
    const times = [];
    const bar = findPlayerBarContainer();
    const scope = bar || document;
    const els = scope.querySelectorAll('span, div, p');
    for (const el of els) {
      const txt = (el.textContent || '').trim();
      if (/^\d{1,2}:\d{2}$/.test(txt) && isElementVisible(el)) {
        times.push(txt);
      }
    }
    return Array.from(new Set(times)).join('|');
  }

  function isGeneratingNow() {
    const runBtn = findRunButton(true);
    if (runBtn) {
      if (runBtn.disabled || runBtn.getAttribute('aria-disabled') === 'true') {
        return true;
      }
      if (runBtn.querySelector('mat-spinner, [role="progressbar"], svg.animate-spin, .mdc-circular-progress')) {
        return true;
      }
      const runTxt = (runBtn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (runTxt.includes('stop') || runTxt.includes('cancel') || runTxt.includes('generating') || runTxt.includes('running')) {
        return true;
      }
    }
    const stopBtn = queryFirstPage([
      'ms-run-button button[aria-label*="Stop" i]',
      'ms-run-button button[aria-label*="Cancel" i]',
      'button[aria-label*="Stop generating" i]',
      'button[aria-label*="Stop response" i]',
      'button[aria-label*="Cancel" i]',
      '[role="progressbar"]',
      'mat-spinner',
      'mat-progress-bar',
    ]);
    if (stopBtn) return true;
    const buttons = document.querySelectorAll('ms-run-button button, button.run-button, button');
    for (const b of buttons) {
      if (!isElementVisible(b) || b.closest('header, nav, ms-header')) continue;
      const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      if (
        txt === 'stop' ||
        /^stop(\s|$)/i.test(txt) ||
        txt.includes('stop_circle') ||
        txt.includes('generating') ||
        txt.includes('running') ||
        aria === 'stop' ||
        aria.includes('stop generation')
      ) {
        return true;
      }
    }
    return false;
  }

  async function audioSrcToDataUrl(src) {
    try {
      if (!src) return null;
      if (src.startsWith('data:audio/')) return src;
      if (src.startsWith('data:')) return null;
      const resp = await fetch(src);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (!blob || blob.size < 256) return null;
      const mime = (blob.type || '').toLowerCase();
      if (mime.includes('text/html') || mime.includes('json')) return null;
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = typeof reader.result === 'string' ? reader.result : null;
          resolve(res && res.startsWith('data:audio/') ? res : null);
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  function decodeDataUrlToUint8Array(dataUrl) {
    try {
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return null;
      const header = dataUrl.slice(0, commaIdx);
      const body = dataUrl.slice(commaIdx + 1);
      if (header.includes(';base64')) {
        const binStr = atob(body);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) {
          bytes[i] = binStr.charCodeAt(i);
        }
        return bytes;
      }
      const decoded = decodeURIComponent(body);
      const bytes = new Uint8Array(decoded.length);
      for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
      return bytes;
    } catch {
      return null;
    }
  }

  function parseWavHeaderDuration(bytes) {
    try {
      if (!bytes || bytes.length < 44) return { isWav: false, duration: null };
      const isRiff =
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
      if (!isRiff) return { isWav: false, duration: null };

      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let offset = 12;
      let audioFormat = 1;
      let bitsPerSample = 16;
      let byteRate = 0;
      let dataOffset = 44;
      let dataSize = 0;

      while (offset + 8 <= bytes.length) {
        const id =
          String.fromCharCode(bytes[offset]) +
          String.fromCharCode(bytes[offset + 1]) +
          String.fromCharCode(bytes[offset + 2]) +
          String.fromCharCode(bytes[offset + 3]);
        const chunkSize = view.getUint32(offset + 4, true);
        if (id === 'fmt ' && offset + 24 <= bytes.length) {
          audioFormat = view.getUint16(offset + 8, true);
          byteRate = view.getUint32(offset + 16, true);
          bitsPerSample = view.getUint16(offset + 22, true);
        } else if (id === 'data') {
          dataOffset = offset + 8;
          dataSize = chunkSize > 0 ? Math.min(chunkSize, bytes.length - dataOffset) : bytes.length - dataOffset;
        }
        offset += 8 + chunkSize + (chunkSize % 2);
      }

      if (dataSize === 0 && bytes.length > 44) {
        dataOffset = 44;
        dataSize = bytes.length - 44;
      }
      if (byteRate <= 0) {
        byteRate = 48000;
      }
      if (dataSize > 500 && byteRate > 0) {
        const dur = Math.round((dataSize / byteRate) * 100) / 100;
        return {
          isWav: true,
          duration: dur > 0.05 ? dur : null,
          audioFormat,
          bitsPerSample,
          dataOffset,
          dataSize,
        };
      }
      return { isWav: true, duration: null };
    } catch {
      return { isWav: false, duration: null };
    }
  }

  function isWavPcmAudibleFast(bytes, wavInfo) {
    try {
      if (!wavInfo || !wavInfo.isWav || !wavInfo.dataSize || wavInfo.dataSize < 256) return false;
      if (wavInfo.audioFormat !== 1) return false; // non-PCM formats fall through to WebAudio decode
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const start = wavInfo.dataOffset || 44;
      const end = Math.min(bytes.length, start + wavInfo.dataSize);
      if (wavInfo.bitsPerSample === 16) {
        const step = Math.max(2, Math.floor((end - start) / 1600) * 2);
        for (let i = start; i + 2 <= end; i += step) {
          if (Math.abs(view.getInt16(i, true)) > 18) return true;
        }
        return false;
      }
      if (wavInfo.bitsPerSample === 8) {
        const step = Math.max(1, Math.floor((end - start) / 1600));
        for (let i = start; i < end; i += step) {
          if (Math.abs(bytes[i] - 128) > 1) return true;
        }
        return false;
      }
      return false;
    } catch {
      return false;
    }
  }

  function hasVerifiedAudioMagicBytes(bytes) {
    if (!bytes || bytes.length < 16) return false;
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
    ) {
      return true;
    }
    if ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
      return true;
    }
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return true;
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return true;
    if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return true;
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true;
    return false;
  }

  async function measureAudioDataUrlDuration(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:audio/')) return null;

    const bytes = decodeDataUrlToUint8Array(dataUrl);
    if (!bytes || bytes.length < 512) return null;

    const wavInfo = parseWavHeaderDuration(bytes);
    const isContainerValid = wavInfo.isWav || hasVerifiedAudioMagicBytes(bytes);
    if (!isContainerValid) return null;

    // Jalur super cepat (<1ms): WAV PCM asli dengan amplitude terverifikasi tidak perlu AudioContext decode penuh
    if (wavInfo.isWav && wavInfo.duration && wavInfo.duration > 0.1 && isWavPcmAudibleFast(bytes, wavInfo)) {
      return wavInfo.duration;
    }

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        try {
          const decoded = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
          if (decoded && isFinite(decoded.duration) && decoded.duration > 0.1) {
            const ch = decoded.getChannelData(0);
            let peak = 0;
            const step = Math.max(1, Math.floor(ch.length / 2000));
            for (let i = 0; i < ch.length; i += step) {
              const v = Math.abs(ch[i]);
              if (v > peak) peak = v;
              if (peak > 0.0005) break;
            }
            if (peak > 0.0005) {
              return Math.round(decoded.duration * 100) / 100;
            }
          }
        } finally {
          ctx.close().catch(() => {});
        }
      }
    } catch {}

    try {
      const mimeMatch = dataUrl.match(/^data:([^;,]+)/i);
      const blob = new Blob([bytes], { type: mimeMatch ? mimeMatch[1] : 'audio/wav' });
      const blobDur = await new Promise((resolve) => {
        const audio = new Audio();
        const objectUrl = URL.createObjectURL(blob);
        const done = (val) => {
          audio.src = '';
          URL.revokeObjectURL(objectUrl);
          resolve(val);
        };
        const timer = setTimeout(() => done(null), 5000);
        audio.onloadedmetadata = () => {
          clearTimeout(timer);
          const dur = audio.duration;
          done(dur && isFinite(dur) && dur > 0.1 ? Math.round(dur * 100) / 100 : null);
        };
        audio.onerror = () => {
          clearTimeout(timer);
          done(null);
        };
        audio.src = objectUrl;
      });
      if (blobDur && blobDur > 0.1) return blobDur;
    } catch {}

    if (wavInfo.isWav && wavInfo.duration && wavInfo.duration > 0.1 && bytes.length > 2048) {
      return wavInfo.duration;
    }

    return null;
  }

  function setStepProgress(step, extraSnap = {}) {
    updateSidePanelSnapshot({ step, ...extraSnap });
  }

  // ==========================================
  // ZERO-ATTR COORDINATE INPUT & CLICK
  // ==========================================
  function getSafeCenterCoordinates(element) {
    if (!element) return null;
    try {
      const pre = element.getBoundingClientRect();
      if (pre.top < 16 || pre.bottom > window.innerHeight - 16) {
        element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      }
    } catch {}
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const isEditable =
      element.tagName === 'TEXTAREA' ||
      element.tagName === 'INPUT' ||
      element.isContentEditable ||
      element.getAttribute?.('role') === 'textbox';
    return {
      cx: Math.round(
        rect.left + (isEditable ? Math.min(Math.max(28, rect.width * 0.35), 140) : rect.width / 2)
      ),
      cy: Math.round(
        rect.top + (isEditable ? Math.min(Math.max(18, rect.height * 0.45), 42) : rect.height / 2)
      ),
    };
  }

  function hasExpectedNarrationInInput(element, expectedText) {
    const current = readRealEditableText(element);
    const trimmed = (expectedText || '').trim();
    if (!trimmed) return false;
    if (current === trimmed) return true;
    const head = trimmed.slice(0, Math.min(24, trimmed.length));
    if (trimmed.length <= 40) {
      return head.length >= 6 && current.includes(head);
    }
    const tail = trimmed.slice(Math.max(0, trimmed.length - 24));
    const minLen = Math.floor(trimmed.length * 0.9);
    return current.length >= minLen && current.includes(head) && current.includes(tail);
  }

  async function setInputValueCleanly(element, text) {
    const pt = getSafeCenterCoordinates(element);
    const existing = readRealEditableText(element);
    if (existing.length > 0) {
      addConsoleLog('Membersihkan teks sebelumnya di kotak dialog Speaker...');
    }

    if (pt) {
      // Prioritas 1: Tempel langsung di MAIN-world DOM TANPA chrome.debugger (menghilangkan banner Chrome debugging)
      await new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage(
            { type: 'FAH_MAIN_DOM_PASTE', x: pt.cx, y: pt.cy, text },
            (r) => resolve(r || { ok: false })
          );
        } catch {
          resolve({ ok: false });
        }
      });

      await new Promise((r) => setTimeout(r, 75));
      if (hasExpectedNarrationInInput(element, text)) {
        return true;
      }

      // Prioritas 2: Fallback CDP hanya bila editor menolak DOM paste
      await new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage(
            { type: 'FAH_MAIN_SET_INPUT_AT_POINT', x: pt.cx, y: pt.cy, text },
            (r) => {
              if (chrome.runtime.lastError) resolve({ ok: false });
              else resolve(r || { ok: false });
            }
          );
        } catch {
          resolve({ ok: false });
        }
      });

      await new Promise((r) => setTimeout(r, 90));
      if (hasExpectedNarrationInInput(element, text)) {
        return true;
      }
    }

    // Fallback terakhir langsung dari isolated world
    try {
      element.focus();
      if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') {
        const proto = Object.getPrototypeOf(element);
        const setter =
          Object.getOwnPropertyDescriptor(proto, 'value')?.set ||
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(element, text);
        else element.value = text;
        element.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        const sel = window.getSelection();
        if (readRealEditableText(element).length > 0) {
          const range = document.createRange();
          range.selectNodeContents(element);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('delete', false, null);
        }
        const insRange = document.createRange();
        insRange.selectNodeContents(element);
        insRange.collapse(false);
        sel.removeAllRanges();
        sel.addRange(insRange);
        document.execCommand('insertText', false, text);
        const endRange = document.createRange();
        endRange.selectNodeContents(element);
        endRange.collapse(false);
        sel.removeAllRanges();
        sel.addRange(endRange);
        element.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } catch {}
    return hasExpectedNarrationInInput(element, text);
  }

  async function clickElementCleanlyInMainWorld(element, options = {}) {
    if (!element) return { clicked: false };
    const pt = getSafeCenterCoordinates(element);
    if (!pt) return { clicked: false };

    if (!options.forceCdp) {
      const domRes = await new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage(
            { type: 'FAH_MAIN_DOM_CLICK', x: pt.cx, y: pt.cy },
            (resp) => {
              if (chrome.runtime.lastError) resolve({ clicked: false });
              else resolve(resp || { clicked: false });
            }
          );
        } catch {
          resolve({ clicked: false });
        }
      });
      if (domRes && domRes.clicked) return { ...domRes, cx: pt.cx, cy: pt.cy };
    }

    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'FAH_MAIN_CLICK_AT_POINT',
            x: pt.cx,
            y: pt.cy,
            immediateDetachMs: options.immediateDetachMs || 140,
          },
          (resp) => {
            if (chrome.runtime.lastError) resolve({ clicked: false });
            else resolve(resp || { clicked: false });
          }
        );
      } catch {
        resolve({ clicked: false });
      }
    });
    if (res && res.clicked) return { ...res, cx: pt.cx, cy: pt.cy };

    try {
      element.click();
      return { clicked: true, fallback: true };
    } catch {
      return { clicked: false };
    }
  }

  async function sendSubmitFallback(inputEl, withCtrlKey, forceCdp = false) {
    const pt = getSafeCenterCoordinates(inputEl);
    if (!forceCdp) {
      const domOk = await new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage(
            {
              type: 'FAH_MAIN_DOM_ENTER',
              x: pt?.cx ?? -1,
              y: pt?.cy ?? -1,
              withCtrlKey: Boolean(withCtrlKey),
            },
            (r) => resolve(Boolean(r?.ok))
          );
        } catch {
          resolve(false);
        }
      });
      if (domOk) return;
    }
    await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'FAH_MAIN_SUBMIT_ENTER_AT_POINT',
            x: pt?.cx ?? -1,
            y: pt?.cy ?? -1,
            withCtrlKey: Boolean(withCtrlKey),
            immediateDetachMs: 140,
          },
          () => resolve(true)
        );
      } catch {
        resolve(false);
      }
    });
  }

  // ==========================================
  // MESSAGE HANDLERS
  // ==========================================
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'FAH_FOLDERS_UPDATED' && message.folders?.audioFolder) {
      currentAudioFolder = message.folders.audioFolder;
      return;
    }

    if (message.type === 'FAH_AUTOMATION_SWITCH_CHANGED') {
      automationEnabled = Boolean(message.enabled);
      return;
    }

    if (message.type === 'FAH_QUEUE_CONTROL_CHANGED') {
      const prev = queueControlState;
      queueControlState =
        message.state === 'paused' ? 'paused' : message.state === 'stopped' ? 'stopped' : 'running';
      if (queueControlState === 'stopped') {
        activeAudioJobToken += 1;
        updateSidePanelSnapshot({ badge: 'DIHENTIKAN' });
        if (prev !== 'stopped') {
          addConsoleLog('⏹ DIHENTIKAN: Antrean AI Studio dihentikan penuh oleh Website (tidak akan mengunduh).');
        }
      } else if (queueControlState === 'paused') {
        updateSidePanelSnapshot({ badge: 'DIJEDA' });
        if (prev !== 'paused') {
          addConsoleLog('⏸ DIJEDA: Ekstensi menahan unduhan otomatis AI Studio meski tombol Unduh sudah muncul.');
        }
      } else if (queueControlState === 'running' && prev !== 'running') {
        updateSidePanelSnapshot({ badge: 'PROSES' });
        addConsoleLog('▶ DILANJUTKAN: Website mengaktifkan kembali antrean AI Studio.');
      }
      sendResponse?.({ success: true });
      return;
    }

    if (message.type === 'AISTUDIO_EXECUTE_TTS') {
      const { job } = message;
      if (message.queueControlState) {
        queueControlState =
          message.queueControlState === 'paused'
            ? 'paused'
            : message.queueControlState === 'stopped'
              ? 'stopped'
              : 'running';
      }

      if (!automationEnabled) {
        addConsoleLog('Ditolak: Otomasi sedang dimatikan (Standby).');
        sendResponse({ success: false, error: 'AUTOMATION_DISABLED' });
        return;
      }

      if (queueControlState === 'stopped') {
        addConsoleLog('Ditolak: Antrean sedang dihentikan oleh Website.');
        sendResponse({ success: false, error: 'QUEUE_STOPPED' });
        return;
      }

      if (job?.id && processedAudioJobIds.has(job.id)) {
        addConsoleLog(`Mengabaikan duplikat antrean audio ${job.id}.`);
        sendResponse({ success: true, status: 'duplicate_ignored' });
        return;
      }
      if (job?.id) {
        processedAudioJobIds.add(job.id);
        if (processedAudioJobIds.size > 200) {
          processedAudioJobIds.delete(processedAudioJobIds.values().next().value);
        }
      }

      const myToken = ++activeAudioJobToken;
      const isBatch = Boolean(job.isBatch);
      const batchId = job.batchId || '';
      const batchNumber = job.batchNumber || 1;
      const sceneOrder = job.sceneOrder || 1;
      const padOrder = String(sceneOrder).padStart(2, '0');
      const rawTitleWithoutPrefix = (job.sceneTitle || '')
        .replace(/^(?:(?:adegan|scene)\s*#?\d+|#\d+)\s*[:\-–—.]\s*/i, '')
        .trim();
      const cleanTitle = rawTitleWithoutPrefix
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 80);
      const filename = cleanTitle
        ? `${cleanTitle}.wav`
        : isBatch
          ? `Batch_${String(batchNumber).padStart(2, '0')}.wav`
          : `Suara_${padOrder}.wav`;

      const jobLabel = isBatch
        ? `Batch #${batchNumber} (${Array.isArray(job.sceneOrders) ? `${job.sceneOrders.length} adegan` : 'gabungan'})`
        : `Adegan #${sceneOrder}`;

      updateSidePanelSnapshot({
        jobType: 'audio',
        sceneTitle: isBatch
          ? `${jobLabel} · ${(job.narration || '').length} karakter`
          : `Adegan #${sceneOrder}${job.sceneTitle ? ` — ${job.sceneTitle}` : ' — Memproses Suara'}`,
        quote: `"${job.narration}"`,
        badge: 'PROSES',
        step: 1,
        quotaExhausted: false,
      });

      const emitAudioProgress = (step, msg) => {
        if (myToken !== activeAudioJobToken) return;
        try {
          chrome.runtime.sendMessage({
            type: 'FAH_JOB_PROGRESS',
            payload: {
              jobType: 'audio',
              sceneId: job.sceneId,
              sceneOrder,
              isBatch,
              batchId,
              batchNumber,
              step,
              totalSteps: 5,
              message: msg,
            },
          });
        } catch {}
      };

      const emitAudioFailed = (errorCode, msg, extraPayload = {}) => {
        if (myToken !== activeAudioJobToken) return;
        updateSidePanelSnapshot({
          badge: errorCode === 'AI_STUDIO_QUOTA_EXCEEDED' ? 'KUOTA HABIS' : 'GAGAL',
          quotaExhausted: errorCode === 'AI_STUDIO_QUOTA_EXCEEDED',
          quotaMessage: errorCode === 'AI_STUDIO_QUOTA_EXCEEDED' ? msg : undefined,
        });
        try {
          chrome.runtime.sendMessage({
            type: 'FAH_JOB_FAILED',
            payload: {
              jobType: 'audio',
              sceneId: job.sceneId,
              sceneOrder,
              isBatch,
              batchId,
              batchNumber,
              error: errorCode,
              message: msg,
              ...extraPayload,
            },
          });
        } catch {}
      };

      setStepProgress(1);
      emitAudioProgress(1, `AI Studio: Menempel narasi ${jobLabel}...`);
      const input = findSpeechInput();
      if (!input) {
        const errMsg = 'Kolom teks Google AI Studio tidak ditemukan.';
        addConsoleLog(`ERROR: ${errMsg}`);
        emitAudioFailed('INPUT_NOT_FOUND', errMsg);
        sendResponse({ success: false, error: 'INPUT_NOT_FOUND', message: errMsg });
        return;
      }

      const prevAudioEl = findPageAudioElement();
      const prevAudioSrc = getAudioElementSrc(prevAudioEl);
      const prevAudioDuration = prevAudioEl ? prevAudioEl.duration || 0 : 0;
      const prevPlayerBar = findPlayerBarContainer();
      const hadDownloadBtnBeforeRun = Boolean(findDownloadAudioButton());
      const prevTimeSig = getPlayerTimeSignature();
      const consumedAudioTs = latestCapturedMainAudio ? latestCapturedMainAudio.timestamp : 0;

      sendResponse({ success: true, status: 'narration_queued' });

      (async () => {
        let step3Observer = null;
        try {
          // Cek terlebih dahulu apakah halaman sudah menampilkan batas kuota harian
          const initialQuotaMsg = detectAIStudioQuotaWarningOnPage(Date.now() - 10000);
          if (initialQuotaMsg) {
            broadcastQuotaExhausted(initialQuotaMsg);
            emitAudioFailed(
              'AI_STUDIO_QUOTA_EXCEEDED',
              'Kuota harian gratis Google AI Studio sudah habis. Website berhenti sementara dengan aman tanpa error.',
              { quotaExceeded: true, detail: initialQuotaMsg }
            );
            return;
          }

          await waitIfPausedAudio(myToken, 'sebelum menempel narasi');
          if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

          const pastedOk = await setInputValueCleanly(input, job.narration);
          if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;
          addConsoleLog(
            pastedOk
              ? `1. Teks narasi Adegan #${sceneOrder} berhasil ditempelkan ke Speaker.`
              : `1. Mencoba menempel narasi Adegan #${sceneOrder}...`
          );

          // Tunggu sampai tombol Run aktif (enabled) sebelum menekan Run / Ctrl+Enter
          let enabledRunBtn = null;
          for (let t = 0; t < 25; t++) {
            if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;
            await waitIfPausedAudio(myToken, 'menunggu tombol Run aktif');
            if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;
            enabledRunBtn = findRunButton(false);
            if (enabledRunBtn) break;
            await new Promise((r) => setTimeout(r, 100));
          }
          if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

          await waitIfPausedAudio(myToken, 'sebelum menekan tombol Run');
          if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

          if (!automationEnabled) {
            emitAudioFailed('AUTOMATION_DISABLED', 'Otomasi AI Studio dimatikan.');
            return;
          }

          const runStartedAt = Date.now();
          let pausedAccumMs = 0;
          let pauseStartedAt = 0;
          setStepProgress(2);
          emitAudioProgress(2, `AI Studio: Menekan tombol Run (Ctrl + Enter) untuk Adegan #${sceneOrder}...`);

          if (enabledRunBtn) {
            const runClickRes = await clickElementCleanlyInMainWorld(enabledRunBtn);
            addConsoleLog(
              `2. Tombol Run ↵ diklik 1x (${runClickRes.trusted ? 'Trusted CDP' : 'DOM'}).`
            );
            await new Promise((r) => setTimeout(r, 260));
            if (myToken === activeAudioJobToken && !isGeneratingNow() && !findDownloadAudioButton()) {
              await sendSubmitFallback(input, true);
              addConsoleLog('2b. Shortcut Ctrl+Enter dikirim sebagai penguat.');
            }
          } else {
            await sendSubmitFallback(input, true);
            addConsoleLog('2. Shortcut Ctrl+Enter dikirim 1x.');
          }

          setStepProgress(3);
          emitAudioProgress(3, `AI Studio: Menunggu sintesis audio baru & tombol Unduh muncul...`);
          addConsoleLog('3. Sabar menunggu sintesis selesai & tombol Unduh muncul...');

          const maxWaitMs = 600000;
          let sawLoadingState = false;
          let sawDownloadDisappear = false;
          let sawPlayerRebuilt = false;
          let retryAttempts = 0;
          let completed = false;
          let isTickBusy = false;
          let lastHeartbeatAt = Date.now();
          let checkInterval = null;
          let observerTimer = null;

          const finishMonitor = () => {
            if (observerTimer) {
              clearTimeout(observerTimer);
              observerTimer = null;
            }
            if (checkInterval) {
              clearInterval(checkInterval);
              checkInterval = null;
            }
            if (activeWakeTickFn === runCheckCycle) {
              activeWakeTickFn = null;
            }
            if (step3Observer) {
              step3Observer.disconnect();
              step3Observer = null;
            }
          };

          if (typeof MutationObserver !== 'undefined' && document.body) {
            step3Observer = new MutationObserver((mutations) => {
              if (completed || myToken !== activeAudioJobToken) return;
              for (const m of mutations) {
                if (prevPlayerBar && !document.body.contains(prevPlayerBar)) {
                  sawPlayerRebuilt = true;
                  sawDownloadDisappear = true;
                }
              }
              const nowGen = isGeneratingNow();
              const nowDl = findDownloadAudioButton();
              if (nowGen) sawLoadingState = true;
              if (!nowDl) sawDownloadDisappear = true;
              if (!nowGen && nowDl && !observerTimer) {
                observerTimer = setTimeout(() => {
                  observerTimer = null;
                  if (!completed && typeof runCheckCycle === 'function') {
                    runCheckCycle();
                  }
                }, 60);
              }
            });
            step3Observer.observe(document.body, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ['disabled', 'aria-disabled', 'class'],
            });
          }

          const runCheckCycle = async () => {
            if (completed || myToken !== activeAudioJobToken || queueControlState === 'stopped') {
              finishMonitor();
              return;
            }
            if (isTickBusy) return;
            isTickBusy = true;
            try {
              if (!automationEnabled) {
                completed = true;
                finishMonitor();
                emitAudioFailed('AUTOMATION_DISABLED', 'Otomasi AI Studio dimatikan.');
                return;
              }

            if (queueControlState === 'paused') {
              if (!pauseStartedAt) {
                pauseStartedAt = Date.now();
                const btnReadyNow = Boolean(findDownloadAudioButton()) && !isGeneratingNow();
                updateSidePanelSnapshot({ badge: 'DIJEDA' });
                addConsoleLog(
                  btnReadyNow
                    ? '⏸ DIJEDA: Tombol Unduh AI Studio sudah siap, tetapi ditahan — tidak akan diunduh sampai Website klik Lanjutkan.'
                    : '⏸ DIJEDA: Menahan antrean AI Studio saat menunggu sintesis...'
                );
              }
              return;
            }

            if (pauseStartedAt) {
              pausedAccumMs += Date.now() - pauseStartedAt;
              pauseStartedAt = 0;
              lastHeartbeatAt = Date.now();
              updateSidePanelSnapshot({ badge: 'PROSES' });
              addConsoleLog('▶ DILANJUTKAN: Mengecek audio AI Studio & langsung mengunduh jika sudah siap...');
            }

            // PRIORITAS UTAMA: Tangkap notifikasi / error kuota harian gratis habis seketika!
            const quotaHit = detectAIStudioQuotaWarningOnPage(runStartedAt - 3000);
            if (quotaHit) {
              completed = true;
              clearInterval(checkInterval);
              if (step3Observer) {
                step3Observer.disconnect();
                step3Observer = null;
              }
              broadcastQuotaExhausted(quotaHit);
              emitAudioFailed(
                'AI_STUDIO_QUOTA_EXCEEDED',
                'Kuota harian gratis Google AI Studio sudah habis. Antrean website otomatis berhenti sementara dengan aman.',
                { quotaExceeded: true, detail: quotaHit }
              );
              return;
            }

            const elapsed = Math.max(0, Date.now() - runStartedAt - pausedAccumMs);
            if (Date.now() - lastHeartbeatAt > 8000) {
              lastHeartbeatAt = Date.now();
              emitAudioProgress(3, `AI Studio: Sabar menunggu tombol Unduh muncul... (${Math.round(elapsed / 1000)}d)`);
            }

            const generating = isGeneratingNow();
            if (generating) {
              sawLoadingState = true;
            }

            const downloadBtn = findDownloadAudioButton();
            const audioEl = findPageAudioElement();
            const curSrc = getAudioElementSrc(audioEl);
            const curDur = audioEl ? audioEl.duration || 0 : 0;
            const curTimeSig = getPlayerTimeSignature();
            const curPlayerBar = findPlayerBarContainer();

            if (!downloadBtn) {
              sawDownloadDisappear = true;
            }
            if (prevPlayerBar && curPlayerBar && curPlayerBar !== prevPlayerBar) {
              sawPlayerRebuilt = true;
            }

            const newMainAudio =
              latestCapturedMainAudio &&
              latestCapturedMainAudio.timestamp > runStartedAt &&
              latestCapturedMainAudio.timestamp > consumedAudioTs
                ? latestCapturedMainAudio
                : null;

            const audioChanged = Boolean(curSrc && curSrc !== prevAudioSrc);
            const durationChanged = Boolean(curDur > 0.2 && Math.abs(curDur - prevAudioDuration) > 0.15);
            const timeSigChanged = Boolean(
              curTimeSig &&
                prevTimeSig &&
                curTimeSig !== prevTimeSig &&
                curTimeSig !== '0:00|0:00' &&
                curTimeSig !== '0:00'
            );

            const hasStartedOrFinished =
              generating ||
              sawLoadingState ||
              sawDownloadDisappear ||
              sawPlayerRebuilt ||
              Boolean(newMainAudio) ||
              audioChanged ||
              durationChanged ||
              timeSigChanged;

            if (!hasStartedOrFinished && ((retryAttempts === 0 && elapsed > 2800) || (retryAttempts === 1 && elapsed > 8500))) {
              retryAttempts += 1;
              const useCdpRetry = retryAttempts >= 2;
              const retryBtn = findRunButton(false);
              if (retryBtn) {
                await clickElementCleanlyInMainWorld(retryBtn, { forceCdp: useCdpRetry, immediateDetachMs: 140 });
              } else {
                await sendSubmitFallback(input, true, useCdpRetry);
              }
              addConsoleLog(`2b. Menjalankan ulang Run Ctrl (percobaan ${retryAttempts}) karena render belum dimulai.`);
              return;
            }

            const hasProofOfNewAudio =
              Boolean(newMainAudio) ||
              audioChanged ||
              durationChanged ||
              sawPlayerRebuilt ||
              (sawLoadingState && !generating && elapsed > 1200) ||
              (sawDownloadDisappear && Boolean(downloadBtn) && elapsed > 1200) ||
              (hadDownloadBtnBeforeRun && timeSigChanged && elapsed > 1200) ||
              (!hadDownloadBtnBeforeRun && Boolean(downloadBtn) && elapsed > 1200);

            if (!generating && downloadBtn && elapsed > 1200 && hasProofOfNewAudio) {
              if (queueControlState !== 'running') {
                return;
              }
              completed = true;
              finishMonitor();

              await new Promise((r) => setTimeout(r, 120));
              if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;
              await waitIfPausedAudio(myToken, 'sebelum klik Unduh WAV');
              if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

              setStepProgress(4);
              emitAudioProgress(4, `AI Studio: Mengunduh 1 file WAV Adegan #${sceneOrder}...`);

              latestDownloadCapturedAudio = null;
              const downloadClickedAt = Date.now();

              await new Promise((resolve) => {
                chrome.runtime.sendMessage(
                  {
                    type: 'FAH_PREPARE_NATIVE_DOWNLOAD',
                    jobType: 'audio',
                    sceneId: job.sceneId,
                    sceneOrder,
                    filename,
                  },
                  () => resolve(true)
                );
              });
              if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;
              await waitIfPausedAudio(myToken, 'tepat sebelum mengklik tombol Unduh');
              if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

              const clickDlRes = await clickElementCleanlyInMainWorld(downloadBtn);
              addConsoleLog(
                `4. Tombol Unduh player diklik 1x (${clickDlRes.trusted ? 'Trusted CDP' : 'DOM'}) -> menyiapkan ${filename}`
              );

              let validDataUrl = null;
              let measuredDur = null;
              let nativeDone = false;
              let lastFetchedCapturedUrl = '';
              const rejectedCandidates = new Set();

              const tryValidateCandidate = async (candidate) => {
                if (!candidate || typeof candidate !== 'string') return false;
                if (!candidate.startsWith('data:audio/') || candidate.length <= 300) return false;
                if (rejectedCandidates.has(candidate)) return false;
                const dur = await measureAudioDataUrlDuration(candidate);
                if (dur && dur > 0.1) {
                  validDataUrl = candidate;
                  measuredDur = dur;
                  return true;
                }
                rejectedCandidates.add(candidate);
                return false;
              };

              for (let w = 0; w < 85; w++) {
                await new Promise((r) => setTimeout(r, 180));
                if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

                const dlState = await new Promise((resolve) => {
                  chrome.runtime.sendMessage({ type: 'FAH_CHECK_NATIVE_DOWNLOAD', jobType: 'audio' }, (r) => {
                    if (chrome.runtime.lastError) resolve({});
                    else resolve(r || {});
                  });
                });
                if (dlState.completed || dlState.nativeHandled) {
                  nativeDone = true;
                }

                if (!validDataUrl) {
                  if (
                    latestDownloadCapturedAudio &&
                    latestDownloadCapturedAudio.timestamp >= downloadClickedAt - 1500 &&
                    latestDownloadCapturedAudio.dataUrl
                  ) {
                    await tryValidateCandidate(latestDownloadCapturedAudio.dataUrl);
                  }

                  if (!validDataUrl && dlState.capturedUrl && dlState.capturedUrl !== lastFetchedCapturedUrl) {
                    lastFetchedCapturedUrl = dlState.capturedUrl;
                    const fetchedViaPage = await new Promise((resolve) => {
                      chrome.runtime.sendMessage(
                        { type: 'FAH_MAIN_FETCH_ASSET', url: dlState.capturedUrl, expectedType: 'audio' },
                        (r) => {
                          if (chrome.runtime.lastError) resolve(null);
                          else resolve(r?.dataUrl || null);
                        }
                      );
                    });
                    if (fetchedViaPage) {
                      await tryValidateCandidate(fetchedViaPage);
                    }
                  }

                  if (
                    !validDataUrl &&
                    latestCapturedMainAudio &&
                    latestCapturedMainAudio.timestamp > runStartedAt &&
                    latestCapturedMainAudio.timestamp > consumedAudioTs &&
                    latestCapturedMainAudio.dataUrl
                  ) {
                    await tryValidateCandidate(latestCapturedMainAudio.dataUrl);
                  }

                  if (!validDataUrl) {
                    const freshAudio = findPageAudioElement();
                    const freshSrc = getAudioElementSrc(freshAudio);
                    if (freshSrc && (freshSrc !== prevAudioSrc || w >= 2)) {
                      const fetchedData = await audioSrcToDataUrl(freshSrc);
                      if (fetchedData) await tryValidateCandidate(fetchedData);
                    }
                  }
                }

                if (validDataUrl && measuredDur && (nativeDone || dlState.nativeHandled || w >= 8)) {
                  break;
                }
              }

              if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

              const latestSrc = getAudioElementSrc(findPageAudioElement()) || curSrc;

              if (!validDataUrl || !measuredDur || measuredDur <= 0.1) {
                const invalidAudioMsg = `File WAV ${jobLabel} belum terbaca sebagai audio WAV yang valid & dapat diputar.`;
                addConsoleLog(`ERROR: ${invalidAudioMsg}`);
                emitAudioFailed('INVALID_WAV_PLAYBACK', invalidAudioMsg);
                return;
              }

              if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;
              await waitIfPausedAudio(myToken, 'sebelum mengirim file WAV ke Website');
              if (myToken !== activeAudioJobToken || queueControlState === 'stopped') return;

              setStepProgress(5, { badge: 'SELESAI' });
              emitAudioProgress(
                5,
                isBatch
                  ? `AI Studio: Mengirim ${filename} (${measuredDur}d) ke Website untuk transkrip & potong Whisper...`
                  : `AI Studio: Mengirim WAV Adegan #${sceneOrder} (${measuredDur}d) ke website...`
              );
              addConsoleLog(
                `5. File WAV ${jobLabel} (${measuredDur}d) disimpan ke ${currentAudioFolder} & dikirim ke Website.`
              );

              const assetPayload = {
                type: 'audio',
                sceneId: job.sceneId,
                sceneOrder,
                isBatch,
                batchId,
                batchNumber,
                sceneIds: job.sceneIds,
                sceneOrders: job.sceneOrders,
                filename,
                dataUrl: validDataUrl,
                assetUrl: latestSrc && latestSrc.startsWith('http') ? latestSrc : undefined,
                duration: measuredDur,
                narration: job.narration,
              };

              const sendAssetReady = (attempt = 1) => {
                chrome.runtime.sendMessage(
                  {
                    type: 'FAH_ASSET_READY',
                    payload: assetPayload,
                  },
                  (reply) => {
                    const lastErr = chrome.runtime.lastError;
                    if ((lastErr || !reply?.success) && attempt < 3) {
                      setTimeout(() => sendAssetReady(attempt + 1), 600);
                    }
                  }
                );
              };
              sendAssetReady(1);

              return;
            }

            if (elapsed > maxWaitMs) {
              completed = true;
              finishMonitor();
              const timeoutMsg = 'Timeout 600 detik (10 menit) menunggu tombol Unduh Google AI Studio muncul.';
              addConsoleLog(timeoutMsg);
              emitAudioFailed('TIMEOUT', timeoutMsg);
            }
            } finally {
              isTickBusy = false;
            }
          };

          activeWakeTickFn = runCheckCycle;
          checkInterval = setInterval(runCheckCycle, 220);
        } catch (err) {
          if (step3Observer) {
            step3Observer.disconnect();
            step3Observer = null;
          }
          if (myToken !== activeAudioJobToken) return;
          addConsoleLog(`ERROR: ${err.message}`);
          emitAudioFailed('EXECUTION_FAILED', err.message);
        }
      })();
    }
  });
}
