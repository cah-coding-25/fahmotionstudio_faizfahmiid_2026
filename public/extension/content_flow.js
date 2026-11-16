/**
 * FAH Connector - Google Flow Stealth Adapter v1.4.0
 *
 * Keamanan & Anti-Deteksi:
 * - ZERO modifikasi DOM halaman Google Flow (tidak menyuntikkan sidebar, <style>,
 *   atau mengubah ukuran <body> — seluruh UI dikelola oleh Chrome Native Side Panel).
 * - ZERO mutasi atribut `data-fah-*` pada elemen Flow.
 * - Hover, ketik, dan klik alami berbasis koordinat viewport via CDP Input.dispatchMouseEvent
 *   dengan gerakan kurva halus & jeda acak menyerupai interaksi manusia.
 */

if (
  window.location.hostname.includes('flow') ||
  window.location.href.includes('flow.google') ||
  window.location.href.includes('/flow') ||
  window.location.href.includes('labs.google/flow')
) {
  initFahFlowExtension();
}

function initFahFlowExtension() {
  if (window.__FAH_FLOW_INITIALIZED__) return;
  window.__FAH_FLOW_INITIALIZED__ = true;

  let automationEnabled = true;
  let currentImageFolder = 'fah-motionforge-v1.4.0/FAH_Studio/gambar';
  let flowResolution = '1K';
  let activeImageJobToken = 0;
  const processedImageJobIds = new Set();

  function randBetween(min, max) {
    return Math.floor(min + Math.random() * (max - min));
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function addConsoleLog(msg) {
    try {
      chrome.runtime.sendMessage({
        type: 'FAH_PANEL_LOG',
        message: `[Flow ${new Date().toLocaleTimeString()}] ${msg}`,
      }).catch(() => {});
    } catch {}
  }

  function updateSidePanelSnapshot(patch) {
    try {
      chrome.runtime.sendMessage({
        type: 'FAH_PANEL_STATE_UPDATE',
        snapshot: { jobType: 'image', ...patch },
      }).catch(() => {});
    } catch {}
  }

  chrome.storage.local.get(['automationEnabled', 'imageFolder', 'flowResolution'], (res) => {
    automationEnabled = res.automationEnabled !== undefined ? Boolean(res.automationEnabled) : true;
    if (res.imageFolder) currentImageFolder = res.imageFolder;
    flowResolution = res.flowResolution === '2K' ? '2K' : '1K';
  });

  // ==========================================
  // READ-ONLY DOM HELPERS (ZERO DOM WRITES)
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

  function isExcludedPromptCandidate(el) {
    if (!el) return true;
    if (el.closest('header, nav, [role="search"]')) return true;
    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
    const ph = (el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '').toLowerCase();
    if (aria.includes('search') || aria.includes('cari') || ph.includes('search') || ph.includes('cari')) {
      return true;
    }
    const r = el.getBoundingClientRect();
    if (r.top < 95 && r.height < 64) return true;
    return false;
  }

  function findPromptInput() {
    const selectors = [
      'textarea[placeholder*="Apa yang ingin Anda buat" i]',
      'textarea[placeholder*="What do you want" i]',
      'textarea[placeholder*="buat" i]',
      'textarea[placeholder*="create" i]',
      'textarea[placeholder*="prompt" i]',
      'textarea[placeholder*="Describe" i]',
      'div[contenteditable="true"][data-placeholder*="What do you want" i]',
      'div[contenteditable="true"][data-placeholder*="buat" i]',
      'div[contenteditable="true"][aria-label*="buat" i]',
      'div[contenteditable="true"][aria-label*="What do you want" i]',
      'div[contenteditable="true"][aria-label*="prompt" i]',
      '[role="textbox"]',
      'div[contenteditable="true"]',
      'textarea',
    ];
    for (const s of selectors) {
      try {
        const els = document.querySelectorAll(s);
        for (const el of els) {
          if (isElementVisible(el) && !isExcludedPromptCandidate(el)) return el;
        }
      } catch {}
    }
    return null;
  }

  function getInputText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return el.value || '';
    }
    let raw = '';
    try {
      const clone = el.cloneNode(true);
      clone
        .querySelectorAll?.(
          '[class*="placeholder" i], [data-slate-placeholder], [data-placeholder-el], [aria-hidden="true"]'
        )
        .forEach((n) => n.remove());
      raw = clone.textContent || clone.innerText || '';
    } catch {
      raw = el.textContent || el.innerText || '';
    }
    return raw
      .replace(/What do you want to create\?/gi, '')
      .replace(/Apa yang ingin Anda buat\?/gi, '')
      .trim();
  }

  function isExcludedFlowButton(b) {
    const aria = (b.getAttribute('aria-label') || '').toLowerCase();
    const tip = (b.getAttribute('title') || b.getAttribute('mattooltip') || '').toLowerCase();
    const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const rect = b.getBoundingClientRect();

    if (rect.width > 82) return true;
    if (/^(x[1-4]|16:9|9:16|1:1|4:3|3:4)$/i.test(txt)) return true;

    return (
      txt === 'close' ||
      txt === '×' ||
      txt === 'x' ||
      txt === '+' ||
      txt === 'add' ||
      txt === 'agen' ||
      txt === 'agent' ||
      txt === 'cancel' ||
      txt === 'batal' ||
      txt === 'crop' ||
      txt === 'done' ||
      txt === 'save' ||
      txt === 'simpan' ||
      txt === 'edit' ||
      txt === 'back' ||
      txt === 'kembali' ||
      aria.includes('close') ||
      aria.includes('tutup') ||
      aria.includes('clear') ||
      aria.includes('hapus') ||
      aria.includes('cancel') ||
      aria.includes('batal') ||
      aria.includes('crop') ||
      aria.includes('done') ||
      aria.includes('edit') ||
      aria.includes('back') ||
      aria.includes('kembali') ||
      aria.includes('history') ||
      aria.includes('riwayat') ||
      aria.includes('delete') ||
      aria.includes('favorite') ||
      aria.includes('like') ||
      aria.includes('share') ||
      aria.includes('download') ||
      aria.includes('unduh') ||
      aria.includes('attach') ||
      aria.includes('lampir') ||
      aria.includes('model') ||
      aria.includes('aspect') ||
      aria.includes('rasio') ||
      aria.includes('agen') ||
      aria.includes('agent') ||
      tip.includes('close') ||
      tip.includes('tutup') ||
      tip.includes('crop') ||
      txt.includes('crop') ||
      txt.includes('hide history') ||
      txt.includes('nano') ||
      txt.includes('banana') ||
      txt.includes('imagen') ||
      txt.includes('veo')
    );
  }

  function hasLargeGalleryImageInside(container) {
    if (!container) return false;
    try {
      const imgs = container.querySelectorAll('img');
      for (const img of imgs) {
        const r = img.getBoundingClientRect();
        if (r.width >= 100 && r.height >= 80) return true;
      }
    } catch {}
    return false;
  }

  function findComposerCardContainer(inputEl) {
    if (!inputEl) return null;
    let bestCard = null;
    let parent = inputEl.parentElement;
    const maxCardH = Math.min(540, Math.max(420, window.innerHeight * 0.72));

    for (let depth = 0; depth < 14 && parent; depth++) {
      if (parent === document.body) break;
      const r = parent.getBoundingClientRect();
      if (r.height > window.innerHeight * 0.85) break;
      if (hasLargeGalleryImageInside(parent)) break;

      const btnCount = parent.querySelectorAll('button, [role="button"]').length;
      if (r.width >= 260 && r.height >= 64 && r.height <= maxCardH && btnCount >= 3) {
        bestCard = parent;
        if (btnCount >= 4) break;
      }
      parent = parent.parentElement;
    }

    if (bestCard) return bestCard;

    parent = inputEl.parentElement;
    for (let depth = 0; depth < 12 && parent && parent !== document.body; depth++) {
      const r = parent.getBoundingClientRect();
      if (r.height > window.innerHeight * 0.85) break;
      if (hasLargeGalleryImageInside(parent)) break;
      if (parent.querySelectorAll('button, [role="button"]').length >= 2) {
        return parent;
      }
      parent = parent.parentElement;
    }
    return inputEl.parentElement;
  }

  function findFlowRunButton(inputEl, allowDisabled = false) {
    const card = findComposerCardContainer(inputEl);
    if (card) {
      const cardRect = card.getBoundingClientRect();
      const inputRect = inputEl ? inputEl.getBoundingClientRect() : cardRect;

      const buttons = Array.from(card.querySelectorAll('button, [role="button"]')).filter((b) => {
        if (!isElementVisible(b)) return false;
        if (!allowDisabled && (b.disabled || b.getAttribute('aria-disabled') === 'true')) {
          return false;
        }
        if (isExcludedFlowButton(b)) return false;

        const r = b.getBoundingClientRect();
        const isInTopHalf = r.top < cardRect.top + cardRect.height * 0.35 && r.bottom < cardRect.bottom - 52;
        if (isInTopHalf) return false;

        return r.width >= 20 && r.height >= 20;
      });

      const arrowMatches = buttons.filter((b) => {
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        const tip = (b.getAttribute('title') || b.getAttribute('mattooltip') || '').toLowerCase();
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        return (
          aria.includes('kirim') ||
          aria.includes('send') ||
          aria.includes('generate') ||
          aria.includes('submit') ||
          aria.includes('create') ||
          aria.includes('buat gambar') ||
          tip.includes('kirim') ||
          tip.includes('send') ||
          tip.includes('submit') ||
          txt.includes('arrow_forward') ||
          txt.includes('arrow_right_alt') ||
          txt === 'east' ||
          txt === '→'
        );
      });
      if (arrowMatches.length > 0) {
        const rightSideMatches = arrowMatches.filter(
          (b) => b.getBoundingClientRect().left >= cardRect.left + cardRect.width * 0.45
        );
        const pool = rightSideMatches.length > 0 ? rightSideMatches : arrowMatches;
        return pool.reduce((best, cur) => {
          const br = best.getBoundingClientRect();
          const cr = cur.getBoundingClientRect();
          if (Math.abs(cr.right - br.right) > 4) {
            return cr.right > br.right ? cur : best;
          }
          return cr.bottom >= br.bottom ? cur : best;
        });
      }

      const compactBottomButtons = buttons.filter((b) => {
        const r = b.getBoundingClientRect();
        const isCompact = r.width >= 22 && r.width <= 76 && r.height >= 22 && r.height <= 76;
        const isBottomRow =
          r.bottom >= cardRect.bottom - 80 && r.right >= inputRect.left + inputRect.width * 0.5;
        return isCompact && isBottomRow;
      });

      if (compactBottomButtons.length > 0) {
        return compactBottomButtons.reduce((best, cur) => {
          const br = best.getBoundingClientRect();
          const cr = cur.getBoundingClientRect();
          if (Math.abs(cr.right - br.right) > 4) {
            return cr.right > br.right ? cur : best;
          }
          return cr.bottom >= br.bottom ? cur : best;
        });
      }

      if (buttons.length > 0) {
        return buttons.reduce((best, cur) =>
          cur.getBoundingClientRect().right >= best.getBoundingClientRect().right ? cur : best
        );
      }
    }

    return queryFirstPage([
      'button[aria-label*="Generate" i]',
      'button[aria-label*="Kirim" i]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Submit" i]',
      'button[type="submit"]',
    ]);
  }

  function getGeneratedImages() {
    return Array.from(document.querySelectorAll('img')).filter((img) => {
      if (!isElementVisible(img)) return false;
      const rect = img.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) return false;
      const src = img.currentSrc || img.src || '';
      return Boolean(src);
    });
  }

  function findCardContainerForImage(imgEl) {
    let best = imgEl.parentElement || imgEl;
    let el = imgEl;
    for (let i = 0; i < 8 && el && el !== document.body; i++) {
      const parent = el.parentElement;
      if (!parent || parent === document.body) break;
      const imgsInside = parent.querySelectorAll('img').length;
      if (imgsInside > 1) {
        break;
      }
      const r = parent.getBoundingClientRect();
      if (r.height > window.innerHeight * 0.92) break;
      const btnsInside = parent.querySelectorAll('button, [role="button"]').length;
      if (btnsInside >= 1) {
        best = parent;
      }
      el = parent;
    }
    return best;
  }

  function hasPendingProgressOnPage() {
    const busyEl = queryFirstPage([
      '[role="progressbar"]',
      'mat-spinner',
      'mat-progress-bar',
      'mat-progress-spinner',
    ]);
    if (busyEl) return true;

    const allEls = document.querySelectorAll('div, span, p');
    for (const el of allEls) {
      if (el.children.length > 0) continue;
      const txt = (el.textContent || '').trim();
      if (/^\d{1,2}%$|^99%$|^100%$/.test(txt) && isElementVisible(el)) {
        return true;
      }
      const lower = txt.toLowerCase();
      if (
        (lower === 'generating' || lower === 'generating...' || lower === 'membuat...' || lower === 'creating...') &&
        isElementVisible(el)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Deteksi kegagalan generasi pada kartu Flow (mis. policy, busy, unusual activity) agar tidak menunggu sia-sia 6 menit.
   */
  function detectFlowPageFailureText() {
    const scope = document.querySelectorAll('[role="alert"], div, span, p');
    for (const el of scope) {
      if (el.children.length > 2) continue;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 240) continue;
      if (!isElementVisible(el)) continue;
      if (
        /we noticed some unusual activity/i.test(txt) ||
        /browser extensions that modify the page/i.test(txt)
      ) {
        return txt;
      }
    }
    return null;
  }

  function isInFlowEditView() {
    try {
      if (window.location.pathname.includes('/edit')) return true;
      const btns = document.querySelectorAll('button, [role="button"]');
      for (const b of btns) {
        if (!isElementVisible(b)) continue;
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (txt === 'crop' || txt.includes('hide history') || txt === 'done') {
          return true;
        }
      }
    } catch {}
    return false;
  }

  async function exitFlowEditViewIfNeeded() {
    if (!isInFlowEditView()) return true;
    addConsoleLog('Keluar dari tampilan edit gambar agar kembali ke proyek Flow...');
    const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) =>
      isElementVisible(b)
    );
    const exitBtn =
      btns.find((b) => {
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        return (
          txt === 'arrow_back' ||
          txt === '←' ||
          txt === 'done' ||
          txt === 'cancel' ||
          aria.includes('back') ||
          aria.includes('kembali') ||
          aria.includes('done')
        );
      }) || null;
    if (exitBtn) {
      const pt = getSafeCenterCoordinates(exitBtn);
      if (pt) {
        dispatchPointerMouseSequence(exitBtn, pt.cx, pt.cy, true);
      } else {
        exitBtn.click?.();
      }
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        if (!isInFlowEditView() && findPromptInput()) return true;
      }
      if (isInFlowEditView() && pt) {
        await clickElementStealth(exitBtn, { immediateDetachMs: 110 });
        for (let i = 0; i < 16; i++) {
          await sleep(250);
          if (!isInFlowEditView() && findPromptInput()) return true;
        }
      }
    }
    return !isInFlowEditView();
  }

  // ==========================================
  // STEALTH COORDINATE ENGINE (ZERO ATTRIBUTES)
  // ==========================================
  function getSafeCenterCoordinates(element) {
    if (!element) return null;
    try {
      const preRect = element.getBoundingClientRect();
      if (
        preRect.top < 8 ||
        preRect.bottom > window.innerHeight - 8 ||
        preRect.left < 8 ||
        preRect.right > window.innerWidth - 8
      ) {
        element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }
    } catch {}

    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const jitterX = Math.max(-2, Math.min(2, (Math.random() - 0.5) * Math.min(6, rect.width * 0.25)));
    const jitterY = Math.max(-2, Math.min(2, (Math.random() - 0.5) * Math.min(6, rect.height * 0.25)));
    return {
      cx: Math.round(rect.left + rect.width / 2 + jitterX),
      cy: Math.round(rect.top + rect.height / 2 + jitterY),
    };
  }

  function dispatchPointerMouseSequence(target, cx, cy, clickToo = false) {
    if (!target) return;
    const baseOpts = {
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
      target.dispatchEvent(new PointerEvent('pointerover', baseOpts));
      target.dispatchEvent(new PointerEvent('pointerenter', { ...baseOpts, bubbles: false }));
      target.dispatchEvent(new MouseEvent('mouseover', baseOpts));
      target.dispatchEvent(new MouseEvent('mouseenter', { ...baseOpts, bubbles: false }));
      target.dispatchEvent(new PointerEvent('pointermove', baseOpts));
      target.dispatchEvent(new MouseEvent('mousemove', baseOpts));
    } catch {}
    if (!clickToo) return;
    try {
      target.focus?.({ preventScroll: true });
    } catch {}
    try {
      target.dispatchEvent(new PointerEvent('pointerdown', { ...baseOpts, button: 0, buttons: 1 }));
      target.dispatchEvent(new MouseEvent('mousedown', { ...baseOpts, button: 0, buttons: 1 }));
      target.dispatchEvent(new PointerEvent('pointerup', { ...baseOpts, button: 0, buttons: 0 }));
      target.dispatchEvent(new MouseEvent('mouseup', { ...baseOpts, button: 0, buttons: 0 }));
      if (typeof target.click === 'function') {
        target.click();
      } else {
        target.dispatchEvent(new MouseEvent('click', { ...baseOpts, button: 0, buttons: 0 }));
      }
    } catch {}
  }

  async function hoverCoordinatesStealth(cx, cy, options = {}) {
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'FAH_MAIN_HOVER_POINT',
            x: cx,
            y: cy,
            fromX: options.fromX,
            fromY: options.fromY,
            immediateDetachMs: options.immediateDetachMs,
          },
          (r) => {
            if (chrome.runtime.lastError) resolve({ hovered: false });
            else resolve(r || { hovered: false });
          }
        );
      } catch {
        resolve({ hovered: false });
      }
    });
    if (res && res.hovered) return res;
    try {
      const el = document.elementFromPoint(cx, cy);
      if (el) dispatchPointerMouseSequence(el, cx, cy, false);
      return { hovered: Boolean(el) };
    } catch {
      return { hovered: false };
    }
  }

  async function clickElementStealth(element, options = {}) {
    if (!element) return { clicked: false };
    const pt = getSafeCenterCoordinates(element);
    if (!pt) return { clicked: false };

    await sleep(randBetween(90, 180));
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'FAH_MAIN_CLICK_AT_POINT',
            x: pt.cx,
            y: pt.cy,
            fromX: options.fromX,
            fromY: options.fromY,
            immediateDetachMs: options.immediateDetachMs,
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

    dispatchPointerMouseSequence(element, pt.cx, pt.cy, true);
    return { clicked: true, trusted: false, cx: pt.cx, cy: pt.cy };
  }

  function hasExpectedPromptInInput(element, expectedText) {
    const current = getInputText(element).trim();
    const trimmed = (expectedText || '').trim();
    if (!trimmed) return false;
    const head = trimmed.slice(0, Math.min(20, trimmed.length));
    return current === trimmed || (head.length >= 6 && current.includes(head));
  }

  async function setInputValueStealth(element, text) {
    const pt = getSafeCenterCoordinates(element);
    if (!pt) return false;

    const existing = getInputText(element).trim();
    if (existing.length > 0) {
      addConsoleLog('Membersihkan teks prompt sebelumnya di kotak Google Flow...');
    }

    // Interaksi alami fokus & klik kotak prompt TANPA chrome.debugger (menghindari deteksi BotGuard Flow)
    dispatchPointerMouseSequence(element, pt.cx, pt.cy, true);
    await sleep(randBetween(120, 220));

    try {
      element.focus({ preventScroll: true });
    } catch {
      element.focus?.();
    }

    if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') {
      const proto = Object.getPrototypeOf(element);
      const setter =
        Object.getOwnPropertyDescriptor(proto, 'value')?.set ||
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if ((element.value || '').length > 0) {
        if (setter) setter.call(element, '');
        else element.value = '';
        element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      }
      try {
        document.execCommand('insertText', false, text);
      } catch {}
      if ((element.value || '').trim() !== text.trim()) {
        if (setter) setter.call(element, text);
        else element.value = text;
        element.dispatchEvent(
          new InputEvent('input', { bubbles: true, cancelable: true, data: text, inputType: 'insertText' })
        );
      }
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.setSelectionRange?.(text.length, text.length);
      if (hasExpectedPromptInInput(element, text)) return true;
    } else {
      const sel = window.getSelection();
      const selectContents = () => {
        if (!sel) return;
        const range = document.createRange();
        range.selectNodeContents(element);
        sel.removeAllRanges();
        sel.addRange(range);
      };

      if (existing.length > 0) {
        try {
          selectContents();
          document.execCommand('delete', false, null);
        } catch {}
      }

      // Percobaan 1: ClipboardEvent('paste') murni (Slate.js Flow membaca clipboardData langsung)
      try {
        selectContents();
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        element.dispatchEvent(
          new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          })
        );
      } catch {}
      await sleep(160);
      if (hasExpectedPromptInInput(element, text) && findFlowRunButton(element, false)) {
        try {
          const r = document.createRange();
          r.selectNodeContents(element);
          r.collapse(false);
          sel?.removeAllRanges();
          sel?.addRange(r);
        } catch {}
        return true;
      }

      // Percobaan 2: execCommand('insertText')
      if (!hasExpectedPromptInInput(element, text)) {
        try {
          selectContents();
          document.execCommand('insertText', false, text);
          element.dispatchEvent(
            new InputEvent('input', { bubbles: true, cancelable: true, data: text, inputType: 'insertText' })
          );
        } catch {}
        await sleep(160);
      }
      if (hasExpectedPromptInInput(element, text) && findFlowRunButton(element, false)) {
        try {
          const r = document.createRange();
          r.selectNodeContents(element);
          r.collapse(false);
          sel?.removeAllRanges();
          sel?.addRange(r);
        } catch {}
        return true;
      }
    }

    // Percobaan 3: MAIN-world DOM/Clipboard paste (TANPA chrome.debugger) bila Slate belum mengaktifkan tombol kirim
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

    await sleep(220);
    return hasExpectedPromptInInput(element, text);
  }

  async function sendSubmitEnterStealth(inputEl) {
    if (inputEl) {
      try {
        inputEl.focus?.({ preventScroll: true });
        const sel = window.getSelection();
        if (sel && inputEl.isContentEditable) {
          const endRange = document.createRange();
          endRange.selectNodeContents(inputEl);
          endRange.collapse(false);
          sel.removeAllRanges();
          sel.addRange(endRange);
        }
      } catch {}
    }
    const pt = getSafeCenterCoordinates(inputEl);
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'FAH_MAIN_SUBMIT_ENTER_AT_POINT',
            x: pt?.cx ?? -1,
            y: pt?.cy ?? -1,
            withCtrlKey: false,
            skipFocusScript: false,
            immediateDetachMs: 140,
          },
          (r) => resolve(r || { ok: false })
        );
      } catch {
        resolve({ ok: false });
      }
    });
    if (res && res.ok) return res;
    if (!inputEl) return { ok: false };
    try {
      inputEl.focus?.({ preventScroll: true });
      const opts = {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      };
      inputEl.dispatchEvent(new KeyboardEvent('keydown', opts));
      inputEl.dispatchEvent(new KeyboardEvent('keypress', opts));
      inputEl.dispatchEvent(new KeyboardEvent('keyup', opts));
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  function scheduleDebuggerDetachSoon(delayMs = 180) {
    try {
      chrome.runtime.sendMessage({ type: 'FAH_DETACH_DEBUGGER_SOON', delayMs }).catch(() => {});
    } catch {}
  }

  async function findThreeDotsButtonStealth(cardEl) {
    if (!cardEl) return null;
    try {
      cardEl.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    } catch {}

    const rect = cardEl.getBoundingClientRect();
    if (rect.width > 20 && rect.height > 20) {
      const hoverX = Math.round(rect.left + rect.width * 0.86);
      const hoverY = Math.round(rect.top + Math.min(42, rect.height * 0.18));
      dispatchPointerMouseSequence(cardEl, hoverX, hoverY, false);
      await sleep(220);
    }

    const scanButtons = () => {
      const buttons = Array.from(cardEl.querySelectorAll('button, [role="button"]'));
      for (const b of buttons) {
        const br = b.getBoundingClientRect();
        if (br.width <= 0 || br.height <= 0) continue;
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        const tip = (b.getAttribute('title') || b.getAttribute('mattooltip') || '').toLowerCase();
        const txt = (b.textContent || '').trim().toLowerCase();
        if (
          aria.includes('more') ||
          aria.includes('lain') ||
          aria.includes('menu') ||
          aria.includes('opsi') ||
          aria.includes('option') ||
          tip.includes('more') ||
          tip.includes('lain') ||
          txt === 'more_vert' ||
          txt === 'more_horiz' ||
          txt === '⋮'
        ) {
          return b;
        }
      }
      const topRightButtons = buttons.filter((b) => {
        const r = b.getBoundingClientRect();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (
          aria.includes('like') ||
          aria.includes('thumb') ||
          aria.includes('favorite') ||
          aria.includes('heart') ||
          aria.includes('edit') ||
          aria.includes('crop') ||
          aria.includes('delete') ||
          aria.includes('share') ||
          aria.includes('select') ||
          txt.includes('edit') ||
          txt.includes('crop') ||
          txt.includes('delete') ||
          txt.includes('share') ||
          txt.includes('favorite')
        ) {
          return false;
        }
        return (
          r.width > 0 &&
          r.width <= 46 &&
          r.height > 0 &&
          r.height <= 46 &&
          r.top <= rect.top + rect.height * 0.42 &&
          r.right >= rect.left + rect.width * 0.55
        );
      });
      if (topRightButtons.length > 0) {
        const candidate = topRightButtons.reduce((best, cur) =>
          cur.getBoundingClientRect().right >= best.getBoundingClientRect().right ? cur : best
        );
        const cpt = getSafeCenterCoordinates(candidate);
        if (cpt) {
          const hit = document.elementFromPoint(cpt.cx, cpt.cy);
          if (!hit || candidate.contains(hit) || hit.contains(candidate)) {
            return candidate;
          }
        }
      }
      return null;
    };

    let btn = scanButtons();
    if (!btn && rect.width > 20 && rect.height > 20) {
      await hoverCoordinatesStealth(
        Math.round(rect.left + rect.width * 0.86),
        Math.round(rect.top + Math.min(42, rect.height * 0.18)),
        { immediateDetachMs: 1200 }
      );
      await sleep(randBetween(260, 380));
      btn = scanButtons();
    }
    if (!btn && rect.width > 20 && rect.height > 20) {
      await hoverCoordinatesStealth(
        Math.round(rect.left + rect.width * 0.5),
        Math.round(rect.top + rect.height * 0.5),
        { immediateDetachMs: 1200 }
      );
      await sleep(260);
      btn = scanButtons();
    }
    return btn;
  }

  function findMenuItemByKeywords(keywords) {
    const preferred = Array.from(
      document.querySelectorAll(
        '[role="menuitem"], [role="menuitemradio"], [role="option"], [mat-menu-item], .mat-mdc-menu-item, [role="menu"] button, .cdk-overlay-container button, div[data-radix-popper-content-wrapper] button, div[data-radix-popper-content-wrapper] [role="menuitem"]'
      )
    );
    const fallback = Array.from(document.querySelectorAll('[role="menu"] div, [role="menu"] li, button, li, a'));
    const candidates = [...preferred, ...fallback];

    for (const item of candidates) {
      if (!isElementVisible(item)) continue;
      if (item.querySelector?.('[role="menuitem"], button')) continue;
      const txt = (item.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!txt || txt.length > 48) continue;
      for (const kw of keywords) {
        if (txt === kw || txt.startsWith(kw + ' ') || txt.includes(kw)) {
          return item;
        }
      }
    }
    return null;
  }

  function findResolutionMenuItem(targetRes) {
    const resLower = targetRes.toLowerCase();
    const otherRes = resLower === '2k' ? '1k' : '2k';
    const allItems = document.querySelectorAll(
      '[role="menuitem"], [role="menuitemradio"], [role="option"], [mat-menu-item], .mat-mdc-menu-item, [role="menu"] button, [role="menu"] div, [role="menu"] span, .cdk-overlay-container button, .cdk-overlay-container div, .cdk-overlay-container span, div[data-radix-popper-content-wrapper] *, button, li, a'
    );

    const matches = [];
    for (const el of allItems) {
      if (!isElementVisible(el)) continue;
      if (el.querySelector?.('[role="menuitem"], button')) continue;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!txt || txt.length > 55) continue;
      if (txt.includes(otherRes)) continue;

      if (
        txt === resLower ||
        txt.startsWith(resLower + ' ') ||
        txt.startsWith(resLower + '(') ||
        (resLower === '1k' &&
          (txt.includes('1k') || txt.includes('ukuran asli') || txt.includes('original size') || txt.includes('standard'))) ||
        (resLower === '2k' && txt.includes('2k') && !txt.includes('upgrade'))
      ) {
        const disabled =
          el.disabled ||
          el.getAttribute('aria-disabled') === 'true' ||
          txt.includes('upgrade');
        if (!disabled) {
          matches.push(el);
        }
      }
    }
    if (matches.length > 0) {
      const clickable = matches.find(
        (m) =>
          m.tagName === 'BUTTON' ||
          m.getAttribute('role') === 'menuitem' ||
          m.getAttribute('role') === 'menuitemradio' ||
          m.getAttribute('role') === 'option' ||
          m.tagName === 'A'
      );
      return clickable || matches[matches.length - 1];
    }
    return null;
  }

  async function triggerFlowMenuDownload(cardEl, sceneOrder, targetRes) {
    if (!cardEl || isInFlowEditView()) {
      return { clicked: false, usedResolution: targetRes };
    }
    const dotsBtn = await findThreeDotsButtonStealth(cardEl);
    if (!dotsBtn) {
      addConsoleLog('Tombol titik tiga (⋮) pada kartu tidak terlihat, mencari tombol Download di kartu...');
      const cardButtons = Array.from(cardEl.querySelectorAll('button, [role="button"]')).filter((b) => {
        if (!isElementVisible(b)) return false;
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        const tip = (b.getAttribute('title') || b.getAttribute('mattooltip') || '').toLowerCase();
        return aria.includes('download') || aria.includes('unduh') || tip.includes('download') || tip.includes('unduh');
      });
      const directDl = cardButtons[0] || null;
      if (directDl) {
        await clickElementStealth(directDl, { immediateDetachMs: 140 });
        return { clicked: true, usedResolution: targetRes };
      }
      scheduleDebuggerDetachSoon(120);
      return { clicked: false, usedResolution: targetRes };
    }

    await clickElementStealth(dotsBtn, { immediateDetachMs: 1200 });
    addConsoleLog('Menu titik tiga (⋮) diklik.');

    await sleep(randBetween(480, 720));

    const dlMenuItem = findMenuItemByKeywords(['download', 'unduh']);
    if (!dlMenuItem) {
      addConsoleLog('Menu "Download" tidak ditemukan di popup titik tiga.');
      scheduleDebuggerDetachSoon(140);
      return { clicked: false, usedResolution: targetRes };
    }

    const dlPt = getSafeCenterCoordinates(dlMenuItem);
    if (dlPt) {
      await hoverCoordinatesStealth(dlPt.cx, dlPt.cy, { immediateDetachMs: 1200 });
      await sleep(randBetween(260, 420));
    }

    let resItem = findResolutionMenuItem(targetRes);
    if (!resItem) {
      await clickElementStealth(dlMenuItem, { immediateDetachMs: 1200 });
      addConsoleLog('Opsi "Download" diklik, membuka pilihan resolusi...');
      await sleep(randBetween(480, 720));
      resItem = findResolutionMenuItem(targetRes);
    } else {
      addConsoleLog('Submenu resolusi Download terbuka...');
    }

    let finalRes = targetRes;

    if (!resItem && targetRes === '2K') {
      addConsoleLog('Resolusi 2K tidak tersedia, beralih ke default 1K.');
      resItem = findResolutionMenuItem('1K');
      finalRes = '1K';
    }

    if (resItem) {
      await clickElementStealth(resItem, { immediateDetachMs: 140 });
      addConsoleLog(`Resolusi ${finalRes} dipilih & pengunduhan ke FAH_Studio dimulai.`);
      return { clicked: true, usedResolution: finalRes };
    }

    scheduleDebuggerDetachSoon(140);
    addConsoleLog('Submenu 1K/2K tidak muncul, menggunakan unduhan standar.');
    return { clicked: true, usedResolution: '1K' };
  }

  async function imageToDataUrl(imgEl) {
    try {
      if (!imgEl) return null;
      const src = imgEl.currentSrc || imgEl.src;
      if (!src) return null;
      if (src.startsWith('data:image/')) return src;

      try {
        const resp = await fetch(src);
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob && blob.size > 256 && (!blob.type || blob.type.startsWith('image/'))) {
            const fetchedDataUrl = await new Promise((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
              reader.onerror = () => resolve(null);
              reader.readAsDataURL(blob);
            });
            if (fetchedDataUrl && fetchedDataUrl.startsWith('data:image/')) {
              return fetchedDataUrl;
            }
          }
        }
      } catch {}

      return await new Promise((resolve) => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          canvas.width = img.naturalWidth || img.width || 1280;
          canvas.height = img.naturalHeight || img.height || 720;
          ctx.drawImage(img, 0, 0);
          try {
            resolve(canvas.toDataURL('image/png'));
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = src;
      });
    } catch {
      return null;
    }
  }

  function setStepProgress(step, extraSnap = {}) {
    updateSidePanelSnapshot({ step, ...extraSnap });
  }

  // ==========================================
  // MESSAGE HANDLERS
  // ==========================================
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'FAH_FOLDERS_UPDATED' && message.folders?.imageFolder) {
      currentImageFolder = message.folders.imageFolder;
      return;
    }

    if (message.type === 'FAH_AUTOMATION_SWITCH_CHANGED') {
      automationEnabled = Boolean(message.enabled);
      return;
    }

    if (message.type === 'FAH_FLOW_RESOLUTION_CHANGED') {
      flowResolution = message.resolution === '2K' ? '2K' : '1K';
      return;
    }

    if (message.type === 'FLOW_EXECUTE_PROMPT') {
      const { job } = message;

      if (!automationEnabled) {
        addConsoleLog('Ditolak: Otomasi sedang dimatikan (Standby).');
        sendResponse({ success: false, error: 'AUTOMATION_DISABLED' });
        return;
      }

      if (job?.id && processedImageJobIds.has(job.id)) {
        addConsoleLog(`Mengabaikan duplikat antrean gambar ${job.id}.`);
        sendResponse({ success: true, status: 'duplicate_ignored' });
        return;
      }
      if (job?.id) {
        processedImageJobIds.add(job.id);
        if (processedImageJobIds.size > 200) {
          processedImageJobIds.delete(processedImageJobIds.values().next().value);
        }
      }

      const myToken = ++activeImageJobToken;
      const sceneOrder = job.sceneOrder || 1;
      const targetRes = (job.resolution === '2K' ? '2K' : flowResolution) || '1K';
      const padOrder = String(sceneOrder).padStart(2, '0');
      const rawTitleWithoutPrefix = (job.sceneTitle || '')
        .replace(/^(?:(?:adegan|scene)\s*#?\d+|#\d+)\s*[:\-–—.]\s*/i, '')
        .trim();
      const cleanTitle = rawTitleWithoutPrefix
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 74);
      const filename = cleanTitle
        ? `${cleanTitle} (${targetRes}).png`
        : `Gambar_${padOrder} (${targetRes}).png`;

      updateSidePanelSnapshot({
        jobType: 'image',
        sceneTitle: `Adegan #${sceneOrder}${job.sceneTitle ? ` — ${job.sceneTitle}` : ' — Membuat Gambar'}`,
        quote: `"${job.prompt}"`,
        badge: 'PROSES',
        step: 1,
        quotaExhausted: false,
      });

      const emitImageProgress = (step, msg) => {
        if (myToken !== activeImageJobToken) return;
        try {
          chrome.runtime.sendMessage({
            type: 'FAH_JOB_PROGRESS',
            payload: {
              jobType: 'image',
              sceneId: job.sceneId,
              sceneOrder,
              step,
              totalSteps: 5,
              message: msg,
            },
          });
        } catch {}
      };

      const emitImageFailed = (errorCode, msg) => {
        if (myToken !== activeImageJobToken) return;
        updateSidePanelSnapshot({ badge: 'GAGAL' });
        scheduleDebuggerDetachSoon(1200);
        try {
          chrome.runtime.sendMessage({
            type: 'FAH_JOB_FAILED',
            payload: {
              jobType: 'image',
              sceneId: job.sceneId,
              sceneOrder,
              error: errorCode,
              message: msg,
            },
          });
        } catch {}
      };

      setStepProgress(1);
      emitImageProgress(1, `Google Flow: Menempel prompt Adegan #${sceneOrder}...`);

      sendResponse({ success: true, status: 'prompt_queued' });

      (async () => {
        try {
          if (isInFlowEditView()) {
            await exitFlowEditViewIfNeeded();
            if (myToken !== activeImageJobToken) return;
          }

          let input = null;
          for (let f = 0; f < 16; f++) {
            if (myToken !== activeImageJobToken) return;
            input = findPromptInput();
            if (input) break;
            await sleep(250);
          }

          if (!input) {
            const errMsg = 'Kotak chat Google Flow tidak ditemukan. Pastikan berada di proyek Google Flow.';
            addConsoleLog(`ERROR: ${errMsg}`);
            emitImageFailed('INPUT_NOT_FOUND', errMsg);
            return;
          }

          const initialImgs = getGeneratedImages();
          const prevImgElements = new WeakSet(initialImgs);
          const prevImgSrcs = new Set(initialImgs.map((img) => img.currentSrc || img.src || '').filter(Boolean));
          const prevImgCount = initialImgs.length;

          // Step 1: Isi teks prompt secara bersih & pastikan tombol panah putih (->) aktif
          const pastedOk = await setInputValueStealth(input, job.prompt);
          if (myToken !== activeImageJobToken) return;
          addConsoleLog(
            pastedOk
              ? `1. Prompt Adegan #${sceneOrder} ditempelkan.`
              : `1. Menempel prompt Adegan #${sceneOrder}...`
          );

          await sleep(randBetween(900, 1300));
          if (myToken !== activeImageJobToken) return;

          let arrowBtn = null;
          for (let t = 0; t < 20; t++) {
            if (myToken !== activeImageJobToken) return;
            arrowBtn = findFlowRunButton(input, false);
            if (arrowBtn) break;
            await sleep(100);
          }
          if (myToken !== activeImageJobToken) return;

          if (!automationEnabled) {
            emitImageFailed('AUTOMATION_DISABLED', 'Otomasi Google Flow dimatikan.');
            return;
          }

          const submitViaArrowOrEnter = async () => {
            let btn = findFlowRunButton(input, false);
            if (btn) {
              const btnPt = getSafeCenterCoordinates(btn);
              if (btnPt) {
                const hit = document.elementFromPoint(btnPt.cx, btnPt.cy);
                if (hit && !btn.contains(hit) && !hit.contains(btn)) {
                  const rebtn = hit.closest?.('button, [role="button"]');
                  if (rebtn && !isExcludedFlowButton(rebtn)) {
                    btn = rebtn;
                  }
                }
              }
              const inputRect = input.getBoundingClientRect();
              const startFromX = Math.round(inputRect.left + inputRect.width * (0.45 + Math.random() * 0.25));
              const startFromY = Math.round(inputRect.top + inputRect.height * (0.45 + Math.random() * 0.35));
              await clickElementStealth(btn, {
                fromX: startFromX,
                fromY: startFromY,
                immediateDetachMs: 110,
              });
            } else {
              await sendSubmitEnterStealth(input);
            }
          };

          const getLiveInput = () => {
            if (input && document.contains(input)) return input;
            const fresh = findPromptInput();
            if (fresh) input = fresh;
            return fresh;
          };

          const hasConfirmedStartSignal = () => {
            if (isInFlowEditView()) return false;
            if (hasPendingProgressOnPage()) return true;
            const live = getLiveInput();
            if (live && getInputText(live).trim().length < 8) return true;
            const curImgs = getGeneratedImages();
            if (curImgs.length > prevImgCount) return true;
            return curImgs.some((img) => {
              const src = img.currentSrc || img.src || '';
              return src && !prevImgElements.has(img) && !prevImgSrcs.has(src);
            });
          };

          // Step 2: Klik panah putih (->) & pastikan generasi BENAR-BENAR dimulai sebelum menunggu hasil
          setStepProgress(2);
          emitImageProgress(2, `Google Flow: Klik panah kanan (->) Adegan #${sceneOrder}...`);

          await submitViaArrowOrEnter();

          let sawGenerationStart = false;
          for (let v = 0; v < 12; v++) {
            await sleep(250);
            if (myToken !== activeImageJobToken) return;
            if (detectFlowPageFailureText()) break;
            if (hasConfirmedStartSignal()) {
              sawGenerationStart = true;
              break;
            }
          }

          if (!sawGenerationStart && myToken === activeImageJobToken && automationEnabled && !detectFlowPageFailureText()) {
            await sendSubmitEnterStealth(getLiveInput());
            await sleep(500);
            if (hasConfirmedStartSignal()) {
              sawGenerationStart = true;
            } else {
              await submitViaArrowOrEnter();
              for (let v2 = 0; v2 < 8; v2++) {
                await sleep(250);
                if (hasConfirmedStartSignal()) {
                  sawGenerationStart = true;
                  break;
                }
              }
            }
          }

          if (myToken !== activeImageJobToken) return;
          addConsoleLog('2. Panah putih (->) diklik & proses gambar dimulai.');

          // Step 3: Tunggu gambar BARU selesai dibuat (WAJIB sawGenerationStart agar tidak pernah mengambil foto lama!)
          setStepProgress(3);
          emitImageProgress(3, `Google Flow: Menunggu gambar selesai dirender...`);
          addConsoleLog('3. Menunggu gambar baru selesai dirender...');

          const startTime = Date.now();
          const maxWaitMs = 360000;
          let completed = false;
          let silentRecoveryAt10s = false;
          let silentRecoveryAt20s = false;
          let lastHeartbeatAt = Date.now();

          const checkInterval = setInterval(async () => {
            if (completed || myToken !== activeImageJobToken) {
              clearInterval(checkInterval);
              return;
            }

            if (!automationEnabled) {
              completed = true;
              clearInterval(checkInterval);
              emitImageFailed('AUTOMATION_DISABLED', 'Otomasi Google Flow dimatikan saat menunggu gambar.');
              return;
            }

            const elapsed = Date.now() - startTime;
            if (Date.now() - lastHeartbeatAt > 8000) {
              lastHeartbeatAt = Date.now();
              emitImageProgress(3, `Google Flow: Merender gambar... (${Math.round(elapsed / 1000)}d)`);
            }

            if (elapsed > 3000) {
              const flowFail = detectFlowPageFailureText();
              if (flowFail) {
                completed = true;
                clearInterval(checkInterval);
                const msg = `Google Flow menolak generasi: ${flowFail}`;
                addConsoleLog(`PERINGATAN: ${msg}`);
                emitImageFailed('FLOW_GENERATION_REJECTED', msg);
                return;
              }
            }

            if (isInFlowEditView()) {
              await exitFlowEditViewIfNeeded();
              return;
            }

            const isRenderingPercent = hasPendingProgressOnPage();
            const liveInp = getLiveInput();
            const liveText = liveInp ? getInputText(liveInp).trim() : '';
            const promptCleared = Boolean(liveInp && liveText.length < 8);
            const curImages = getGeneratedImages();

            const newImages = curImages.filter((img) => {
              const src = img.currentSrc || img.src || '';
              return (
                src &&
                !prevImgElements.has(img) &&
                !prevImgSrcs.has(src) &&
                img.complete &&
                img.naturalWidth >= 180
              );
            });

            if (isRenderingPercent || promptCleared || curImages.length > prevImgCount) {
              sawGenerationStart = true;
            }

            const promptStillWaiting = Boolean(liveInp && liveText.length > 10);

            if (!sawGenerationStart && promptStillWaiting && !isRenderingPercent) {
              if (!silentRecoveryAt10s && elapsed > 9000) {
                silentRecoveryAt10s = true;
                await submitViaArrowOrEnter();
              } else if (!silentRecoveryAt20s && elapsed > 19000) {
                silentRecoveryAt20s = true;
                await sendSubmitEnterStealth(liveInp);
              }
            }

            if (elapsed > 38000 && !sawGenerationStart && !isRenderingPercent && promptStillWaiting) {
              completed = true;
              clearInterval(checkInterval);
              const submitFailMsg =
                'Prompt sudah ditempel ke Google Flow, namun tombol panah kanan (->) belum memulai pembuatan gambar baru.';
              addConsoleLog(`ERROR: ${submitFailMsg}`);
              emitImageFailed('FLOW_SUBMIT_STALLED', submitFailMsg);
              return;
            }

            const targetImg = sawGenerationStart && newImages.length > 0 ? newImages[newImages.length - 1] : null;

            if (targetImg && !isRenderingPercent && elapsed > 2500) {
              completed = true;
              clearInterval(checkInterval);

              await sleep(randBetween(450, 750));
              if (myToken !== activeImageJobToken) return;

              // Step 4: Buka menu titik tiga (⋮) pada kartu gambar baru -> Download -> Pilih 1K/2K
              setStepProgress(4);
              emitImageProgress(4, `Google Flow: Klik ⋮ → Download → ${targetRes} Adegan #${sceneOrder}...`);
              const cardEl = findCardContainerForImage(targetImg);

              await new Promise((resolve) => {
                chrome.runtime.sendMessage(
                  {
                    type: 'FAH_PREPARE_NATIVE_DOWNLOAD',
                    jobType: 'image',
                    sceneId: job.sceneId,
                    sceneOrder,
                    filename,
                  },
                  () => resolve(true)
                );
              });
              if (myToken !== activeImageJobToken) return;

              const dlResult = await triggerFlowMenuDownload(cardEl, sceneOrder, targetRes);
              if (myToken !== activeImageJobToken) return;

              scheduleDebuggerDetachSoon(180);

              let dlState = {};
              if (dlResult.clicked) {
                for (let w = 0; w < 48; w++) {
                  await sleep(250);
                  if (myToken !== activeImageJobToken) return;
                  dlState = await new Promise((resolve) => {
                    chrome.runtime.sendMessage({ type: 'FAH_CHECK_NATIVE_DOWNLOAD', jobType: 'image' }, (r) =>
                      resolve(r || {})
                    );
                  });
                  if (dlState.completed || dlState.nativeHandled) {
                    break;
                  }
                }
              }

              if (myToken !== activeImageJobToken) return;

              const imgSrc = targetImg.currentSrc || targetImg.src || '';
              let dataUrl = await imageToDataUrl(targetImg);

              if ((!dataUrl || !dataUrl.startsWith('data:image/')) && (dlState?.capturedUrl || imgSrc)) {
                const candidateUrl = dlState?.capturedUrl || imgSrc;
                const fetchedViaMain = await new Promise((resolve) => {
                  chrome.runtime.sendMessage(
                    { type: 'FAH_MAIN_FETCH_ASSET', url: candidateUrl, expectedType: 'image' },
                    (r) => resolve(r?.dataUrl || null)
                  );
                });
                if (fetchedViaMain && fetchedViaMain.startsWith('data:image/')) {
                  dataUrl = fetchedViaMain;
                }
              }

              const hasValidDataUrl = Boolean(
                dataUrl && dataUrl.startsWith('data:image/') && dataUrl.length > 300
              );
              const hasValidHttpSrc = Boolean(imgSrc && imgSrc.startsWith('http'));

              if (!hasValidDataUrl && !hasValidHttpSrc) {
                const emptyImgMsg = `Gambar Google Flow Adegan #${sceneOrder} gagal dibaca untuk dikirim ke website.`;
                addConsoleLog(`ERROR: ${emptyImgMsg}`);
                emitImageFailed('IMAGE_CAPTURE_EMPTY', emptyImgMsg);
                return;
              }

              // Step 5: Kirim ke Website Studio (SidePanel & background akan menyimpan ke FAH_Studio/gambar & kirim ke Website)
              setStepProgress(5, { badge: 'SELESAI' });
              emitImageProgress(5, `Google Flow: Mengirim gambar Adegan #${sceneOrder} ke website...`);
              addConsoleLog(`5. Gambar Adegan #${sceneOrder} (${dlResult.usedResolution}) dikirim ke Website & ${currentImageFolder}.`);

              chrome.runtime.sendMessage({
                type: 'FAH_ASSET_READY',
                payload: {
                  type: 'image',
                  sceneId: job.sceneId,
                  sceneOrder,
                  filename,
                  dataUrl: hasValidDataUrl ? dataUrl : '',
                  assetUrl: hasValidHttpSrc ? imgSrc : dlState?.capturedUrl || undefined,
                  resolution: dlResult.usedResolution || targetRes,
                  prompt: job.prompt,
                },
              });

              return;
            }

            if (elapsed > maxWaitMs) {
              completed = true;
              clearInterval(checkInterval);
              const timeoutMsg = 'Timeout 360 detik (6 menit) menunggu gambar Google Flow.';
              addConsoleLog(timeoutMsg);
              emitImageFailed('TIMEOUT', timeoutMsg);
            }
          }, 1000);
        } catch (err) {
          if (myToken !== activeImageJobToken) return;
          addConsoleLog(`ERROR: ${err.message}`);
          emitImageFailed('EXECUTION_FAILED', err.message);
        }
      })();
    }
  });
}
