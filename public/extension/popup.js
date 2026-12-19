document.addEventListener('DOMContentLoaded', () => {
  const bridgeStatus = document.getElementById('bridge-status');
  const flowStatus = document.getElementById('flow-status');
  const aiStudioStatus = document.getElementById('aistudio-status');
  const masterSwitch = document.getElementById('master-switch');
  const badgeMasterSwitch = document.getElementById('badge-master-switch');

  const activeTabCard = document.getElementById('active-tab-card');
  const activeTabTitle = document.getElementById('active-tab-title');
  const btnDockCurrentTab = document.getElementById('btn-dock-current-tab');
  const btnDockCurrentLabel = document.getElementById('btn-dock-current-label');

  const btnOpenFlow = document.getElementById('btn-open-flow');
  const btnOpenAIStudio = document.getElementById('btn-open-aistudio');
  const btnOpenStudio = document.getElementById('btn-open-studio');

  const btnRes1K = document.getElementById('btn-res-1k');
  const btnRes2K = document.getElementById('btn-res-2k');

  const imgFolderInput = document.getElementById('img-folder');
  const audFolderInput = document.getElementById('aud-folder');
  const btnPickImg = document.getElementById('btn-pick-img');
  const btnPickAud = document.getElementById('btn-pick-aud');
  const pickerImgHidden = document.getElementById('picker-img-hidden');
  const pickerAudHidden = document.getElementById('picker-aud-hidden');

  const studioUrlInput = document.getElementById('studio-url-input');
  const btnSaveStudioUrl = document.getElementById('btn-save-studio-url');
  const linkHint = document.getElementById('link-hint');

  const btnResetFolders = document.getElementById('btn-reset-folders');

  const DEFAULTS = {
    imageFolder: 'fah-motionforge-v1.4.0/FAH_Studio/gambar',
    audioFolder: 'fah-motionforge-v1.4.0/FAH_Studio/audio',
    studioUrl: 'http://localhost:3000',
  };

  let currentTabInfo = null;

  function setBridgeUI(isConnected, hintText) {
    if (isConnected) {
      bridgeStatus.className = 'status-badge status-online';
      bridgeStatus.textContent = 'Terhubung Real-Time';
    } else {
      bridgeStatus.className = 'status-badge status-offline';
      bridgeStatus.textContent = 'Belum Terhubung';
    }
    if (hintText && linkHint) {
      linkHint.textContent = hintText;
    }
  }

  // 1. Deteksi Tab Aktif Saat Ini (Anti Pindah Tab & Auto-isi Link jika sedang di tab Website)
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs && tabs.length > 0) {
      currentTabInfo = tabs[0];
      const url = currentTabInfo.url || '';

      const isCurrentAIStudio =
        url.includes('aistudio.google.com') || url.includes('generate-speech');
      const isCurrentFlow =
        url.includes('flow.google') || url.includes('labs.google/flow') || url.includes('/flow');

      if (isCurrentAIStudio) {
        activeTabCard.style.display = 'block';
        activeTabTitle.textContent = 'TAB AKTIF: GOOGLE AI STUDIO TTS';
        btnDockCurrentLabel.textContent = '🔊 Buka Side Panel Samping (Aman)';
        btnDockCurrentTab.onclick = () => openNativeSidePanel(currentTabInfo);
      } else if (isCurrentFlow) {
        activeTabCard.style.display = 'block';
        activeTabTitle.textContent = 'TAB AKTIF: GOOGLE FLOW';
        btnDockCurrentLabel.textContent = '🎨 Buka Side Panel Samping (Anti-Deteksi)';
        btnDockCurrentTab.onclick = () => openNativeSidePanel(currentTabInfo);
      } else {
        activeTabCard.style.display = 'none';
        if ((url.startsWith('http://') || url.startsWith('https://')) && !studioUrlInput.value) {
          studioUrlInput.value = url;
        }
      }
    }
  });

  async function openNativeSidePanel(tab) {
    try {
      if (chrome.sidePanel && tab?.id) {
        if (chrome.sidePanel.setOptions) {
          await chrome.sidePanel
            .setOptions({
              tabId: tab.id,
              path: 'sidepanel.html',
              enabled: true,
            })
            .catch(() => {});
        }
        if (chrome.sidePanel.open) {
          await chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
        }
      }
    } catch {}
    setTimeout(() => window.close(), 120);
  }

  function updateResolutionButtons(res) {
    const is2K = res === '2K';
    btnRes1K.className = `res-btn ${!is2K ? 'active' : ''}`;
    btnRes2K.className = `res-btn ${is2K ? 'active' : ''}`;
  }

  btnRes1K.addEventListener('click', () => {
    updateResolutionButtons('1K');
    chrome.runtime.sendMessage({ type: 'FAH_SET_FLOW_RESOLUTION', resolution: '1K' });
  });

  btnRes2K.addEventListener('click', () => {
    updateResolutionButtons('2K');
    chrome.runtime.sendMessage({ type: 'FAH_SET_FLOW_RESOLUTION', resolution: '2K' });
  });

  function refreshStatus() {
    chrome.runtime.sendMessage({ type: 'FAH_PING' }, (res) => {
      if (!res) return;
      setBridgeUI(Boolean(res.studioConnected));

      if (res.flowReady) {
        flowStatus.className = 'status-badge status-online';
        flowStatus.textContent = 'Siap';
      } else {
        flowStatus.className = 'status-badge status-offline';
        flowStatus.textContent = 'Belum Terbuka';
      }

      if (res.aiStudioReady) {
        aiStudioStatus.className = 'status-badge status-online';
        aiStudioStatus.textContent = 'Siap';
      } else {
        aiStudioStatus.className = 'status-badge status-offline';
        aiStudioStatus.textContent = 'Belum Terbuka';
      }

      if (res.folders) {
        imgFolderInput.value = res.folders.imageFolder || DEFAULTS.imageFolder;
        audFolderInput.value = res.folders.audioFolder || DEFAULTS.audioFolder;
      }
      if (res.flowResolution) {
        updateResolutionButtons(res.flowResolution);
      }
      if (res.studioUrl) {
        studioUrlInput.value = res.studioUrl;
      }
      if (res.automationEnabled !== undefined) {
        masterSwitch.checked = Boolean(res.automationEnabled);
        updateSwitchBadge(Boolean(res.automationEnabled));
      }
    });
  }

  refreshStatus();

  function updateSwitchBadge(enabled) {
    if (enabled) {
      badgeMasterSwitch.className = 'status-badge status-online';
      badgeMasterSwitch.textContent = 'AKTIF';
    } else {
      badgeMasterSwitch.className = 'status-badge status-offline';
      badgeMasterSwitch.textContent = 'NONAKTIF';
    }
  }

  btnOpenFlow.addEventListener('click', () => {
    if (
      currentTabInfo?.url &&
      (currentTabInfo.url.includes('flow.google') ||
        currentTabInfo.url.includes('labs.google/flow') ||
        currentTabInfo.url.includes('/flow'))
    ) {
      openNativeSidePanel(currentTabInfo);
      return;
    }
    chrome.tabs.query({ currentWindow: true }, (tabs) => {
      const existing = tabs.find(
        (t) => t.url && (t.url.includes('flow.google') || t.url.includes('labs.google/flow'))
      );
      if (existing && existing.id) {
        chrome.tabs.update(existing.id, { active: true }, () => openNativeSidePanel(existing));
      } else {
        chrome.tabs.create({ url: 'https://flow.google.com', active: true }, (created) => {
          if (created?.id) openNativeSidePanel(created);
          else setTimeout(() => window.close(), 120);
        });
      }
    });
  });

  btnOpenAIStudio.addEventListener('click', () => {
    if (
      currentTabInfo?.url &&
      (currentTabInfo.url.includes('aistudio.google.com') ||
        currentTabInfo.url.includes('generate-speech'))
    ) {
      openNativeSidePanel(currentTabInfo);
      return;
    }
    chrome.tabs.query({ currentWindow: true }, (tabs) => {
      const existing = tabs.find(
        (t) =>
          t.url && (t.url.includes('aistudio.google.com') || t.url.includes('generate-speech'))
      );
      if (existing && existing.id) {
        chrome.tabs.update(existing.id, { active: true }, () => openNativeSidePanel(existing));
      } else {
        chrome.tabs.create(
          {
            url: 'https://aistudio.google.com/generate-speech?model=gemini-3.8-flash-tts',
            active: true,
          },
          (created) => {
            if (created?.id) openNativeSidePanel(created);
            else setTimeout(() => window.close(), 120);
          }
        );
      }
    });
  });

  btnOpenStudio.addEventListener('click', () => {
    const targetUrl = (studioUrlInput && studioUrlInput.value.trim()) || DEFAULTS.studioUrl;
    chrome.runtime.sendMessage(
      { type: 'FAH_CONNECT_STUDIO_LINK', url: targetUrl, openIfNotFound: true },
      () => {
        chrome.runtime.sendMessage({ type: 'FAH_OPEN_DASHBOARD' });
        window.close();
      }
    );
  });

  if (btnSaveStudioUrl) {
    btnSaveStudioUrl.addEventListener('click', () => {
      const customUrl = (studioUrlInput && studioUrlInput.value.trim()) || DEFAULTS.studioUrl;
      btnSaveStudioUrl.textContent = 'Menghubungkan...';
      chrome.runtime.sendMessage(
        { type: 'FAH_CONNECT_STUDIO_LINK', url: customUrl, openIfNotFound: false },
        (res) => {
          btnSaveStudioUrl.textContent = '🔗 Hubungkan Link';
          if (res?.studioUrl) studioUrlInput.value = res.studioUrl;
          if (res?.studioConnected) {
            setBridgeUI(true, `Terhubung ke ${res.studioUrl}`);
          } else {
            setBridgeUI(
              false,
              'Link disimpan! Buka tab website tersebut lalu klik Buka Website.'
            );
          }
          setTimeout(refreshStatus, 400);
        }
      );
    });
  }

  masterSwitch.addEventListener('change', (e) => {
    const isEnabled = e.target.checked;
    updateSwitchBadge(isEnabled);
    chrome.runtime.sendMessage({ type: 'FAH_SET_AUTOMATION_SWITCH', enabled: isEnabled });
  });

  function extractStudioPrefix(currentPath) {
    const clean = (currentPath || '').trim().replace(/^[\/\\]+|[\/\\]+$/g, '');
    const m = clean.match(/^(.*?)\/?FAH_Studio(?:\/|$)/i);
    if (m && m[1]) {
      return m[1].replace(/\/+$/, '');
    }
    return 'fah-motionforge-v1.4.0';
  }

  async function resolvePickedFolderPath(dirHandle, kind, currentValue) {
    const subName = kind === 'image' ? 'gambar' : 'audio';
    const pickedName = (dirHandle?.name || '').trim();
    const pickedLower = pickedName.toLowerCase();

    try {
      await dirHandle.getDirectoryHandle('FAH_Studio', { create: false });
      return {
        resolved: `${pickedName}/FAH_Studio/${subName}`,
        extensionRootName: pickedName,
      };
    } catch {}

    if (pickedLower === 'fah_studio') {
      const rootPrefix = extractStudioPrefix(currentValue);
      return {
        resolved: `${rootPrefix}/FAH_Studio/${subName}`,
        extensionRootName: rootPrefix,
      };
    }

    if (pickedLower === subName || (kind === 'image' && pickedLower === 'images')) {
      const rootPrefix = extractStudioPrefix(currentValue);
      return {
        resolved: `${rootPrefix}/FAH_Studio/${pickedName}`,
        extensionRootName: null,
      };
    }

    return {
      resolved: pickedName,
      extensionRootName: null,
    };
  }

  function resolveRelativePickerPath(files, kind, currentValue) {
    const subName = kind === 'image' ? 'gambar' : 'audio';
    const list = Array.from(files || []);
    const rels = list.map((f) => (f.webkitRelativePath || '').replace(/\\/g, '/'));
    const firstParts = rels[0]?.split('/').filter(Boolean) || [];
    const rootName = firstParts[0] || subName;
    const rootLower = rootName.toLowerCase();

    if (rels.some((r) => /(?:^|\/)FAH_Studio\//i.test(r))) {
      return `${rootName}/FAH_Studio/${subName}`;
    }
    if (rootLower === 'fah_studio') {
      const rootPrefix = extractStudioPrefix(currentValue);
      return `${rootPrefix}/FAH_Studio/${subName}`;
    }
    if (rootLower === subName || (kind === 'image' && rootLower === 'images')) {
      const rootPrefix = extractStudioPrefix(currentValue);
      return `${rootPrefix}/FAH_Studio/${rootName}`;
    }
    return rootName;
  }

  if (btnResetFolders) {
    btnResetFolders.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'FAH_RESET_FOLDERS_AUTO' }, (res) => {
        if (res?.folders) {
          imgFolderInput.value = res.folders.imageFolder || DEFAULTS.imageFolder;
          audFolderInput.value = res.folders.audioFolder || DEFAULTS.audioFolder;
        } else {
          imgFolderInput.value = DEFAULTS.imageFolder;
          audFolderInput.value = DEFAULTS.audioFolder;
        }
      });
    });
  }

  btnPickImg.addEventListener('click', async () => {
    if (window.showDirectoryPicker) {
      try {
        const dir = await window.showDirectoryPicker({ id: 'fah_folder_img', mode: 'read' });
        if (dir && dir.name) {
          const { resolved, extensionRootName } = await resolvePickedFolderPath(
            dir,
            'image',
            imgFolderInput.value
          );
          imgFolderInput.value = resolved;
          if (extensionRootName) {
            audFolderInput.value = `${extensionRootName}/FAH_Studio/audio`;
          }
          saveFolders(true);
        }
      } catch (err) {
        if (err.name !== 'AbortError') pickerImgHidden.click();
      }
    } else {
      pickerImgHidden.click();
    }
  });

  pickerImgHidden.addEventListener('change', (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      imgFolderInput.value = resolveRelativePickerPath(files, 'image', imgFolderInput.value);
      saveFolders(true);
    }
  });

  btnPickAud.addEventListener('click', async () => {
    if (window.showDirectoryPicker) {
      try {
        const dir = await window.showDirectoryPicker({ id: 'fah_folder_aud', mode: 'read' });
        if (dir && dir.name) {
          const { resolved, extensionRootName } = await resolvePickedFolderPath(
            dir,
            'audio',
            audFolderInput.value
          );
          audFolderInput.value = resolved;
          if (extensionRootName) {
            imgFolderInput.value = `${extensionRootName}/FAH_Studio/gambar`;
          }
          saveFolders(true);
        }
      } catch (err) {
        if (err.name !== 'AbortError') pickerAudHidden.click();
      }
    } else {
      pickerAudHidden.click();
    }
  });

  pickerAudHidden.addEventListener('change', (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      audFolderInput.value = resolveRelativePickerPath(files, 'audio', audFolderInput.value);
      saveFolders(true);
    }
  });

  function saveFolders(userCustomized = true) {
    chrome.runtime.sendMessage({
      type: 'FAH_SET_FOLDERS',
      imageFolder: imgFolderInput.value.trim() || DEFAULTS.imageFolder,
      audioFolder: audFolderInput.value.trim() || DEFAULTS.audioFolder,
      userCustomized: Boolean(userCustomized),
    });
  }

  imgFolderInput.addEventListener('change', () => saveFolders(true));
  audFolderInput.addEventListener('change', () => saveFolders(true));
});
