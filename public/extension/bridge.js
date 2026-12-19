/**
 * FAH Connector - Real-Time Two-Way Web App Bridge Content Script v1.4.0
 * Runs cleanly ONLY for the FAH Studio web application; NEVER modifies DOM or
 * attributes on Google Flow, Google AI Studio, or Google auth domains.
 */

(function () {
  const host = (window.location.hostname || '').toLowerCase();
  const isProtectedGoogleHost =
    host === 'flow.google.com' ||
    host.endsWith('.flow.google.com') ||
    host === 'flow.google' ||
    host.endsWith('.flow.google') ||
    host === 'labs.google' ||
    host.endsWith('.labs.google') ||
    host === 'labs.google.com' ||
    host.endsWith('.labs.google.com') ||
    host === 'aistudio.google.com' ||
    host.endsWith('.aistudio.google.com') ||
    host === 'accounts.google.com';

  if (isProtectedGoogleHost) {
    return;
  }

  if (window.__FAH_BRIDGE_INITIALIZED__) return;
  window.__FAH_BRIDGE_INITIALIZED__ = true;

  const VERSION = '1.4.0';
  let bridgePort = null;
  let reconnectTimer = null;
  let keepAliveTimer = null;
  let initialReadySent = false;

  function isStudioWebApp() {
    try {
      if (document.documentElement?.getAttribute('data-fah-studio-app') === 'true') return true;
      if (document.querySelector('meta[name="fah-studio-app"]')) return true;
      const titleLower = (document.title || '').toLowerCase();
      if (
        titleLower.includes('fah motionforge') ||
        titleLower.includes('fahvoiceforge') ||
        titleLower.includes('fah ai video studio')
      ) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function markStudioInstalledIfApp() {
    if (!isStudioWebApp()) return;
    try {
      document.documentElement.setAttribute('data-fah-connector-installed', 'true');
      document.documentElement.setAttribute('data-fah-connector-version', VERSION);
    } catch (e) {}
  }

  markStudioInstalledIfApp();

  function broadcastReadyToWindow() {
    if (!isStudioWebApp()) return;
    markStudioInstalledIfApp();
    window.postMessage(
      {
        fahSource: true,
        type: 'FAH_CONNECTOR_READY',
        version: VERSION,
        timestamp: Date.now(),
      },
      '*'
    );
  }

  function registerIfStudioTab() {
    if (!isStudioWebApp()) return;
    markStudioInstalledIfApp();
    const payload = {
      type: 'FAH_REGISTER_STUDIO_TAB',
      url: window.location.href,
      origin: window.location.origin,
      title: document.title,
    };
    try {
      if (bridgePort) {
        bridgePort.postMessage(payload);
      } else {
        chrome.runtime.sendMessage(payload).catch(() => {});
      }
    } catch (e) {}
  }

  function connectPort() {
    try {
      if (bridgePort) return;
      const port = chrome.runtime.connect({ name: 'fah-studio-bridge' });
      bridgePort = port;

      if (keepAliveTimer) clearInterval(keepAliveTimer);
      keepAliveTimer = setInterval(() => {
        if (!bridgePort) return;
        try {
          bridgePort.postMessage({
            type: 'FAH_KEEPALIVE',
            timestamp: Date.now(),
            url: window.location.href,
          });
        } catch {
          bridgePort = null;
        }
      }, 18000);

      port.onMessage.addListener((msg) => {
        if (!msg) return;
        window.postMessage(
          {
            fahSource: true,
            ...msg,
          },
          '*'
        );
      });

      port.onDisconnect.addListener(() => {
        if (keepAliveTimer) {
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
        bridgePort = null;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          connectPort();
        }, 350);
      });

      registerIfStudioTab();
      if (!initialReadySent) {
        initialReadySent = true;
        broadcastReadyToWindow();
      }
    } catch (e) {
      bridgePort = null;
    }
  }

  connectPort();
  broadcastReadyToWindow();
  setTimeout(() => {
    registerIfStudioTab();
  }, 450);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      registerIfStudioTab();
      broadcastReadyToWindow();
    });
  }

  // Dengarkan pesan dari halaman Website (FahVoiceForge / FAH AI Video Studio)
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || !event.data.fahSource) return;

    const data = event.data;
    if (!data.type || !data.type.startsWith('FAH_WEB_')) return;

    markStudioInstalledIfApp();
    if (!bridgePort) connectPort();

    if (data.type === 'FAH_WEB_PING') {
      const pingPayload = {
        type: 'FAH_PING',
        studioUrl: window.location.href,
        isStudioTab: true,
      };
      try {
        chrome.runtime.sendMessage(pingPayload, (response) => {
          if (chrome.runtime.lastError || !response) {
            // Coba pulihkan port & kirim ping via port jika SW baru bangun
            connectPort();
            let portPinged = false;
            if (bridgePort) {
              try {
                bridgePort.postMessage({
                  type: 'FAH_PING',
                  studioUrl: window.location.href,
                  isStudioTab: true,
                });
                portPinged = true;
              } catch {}
            }
            window.postMessage(
              {
                fahSource: true,
                type: 'FAH_PING_REPLY',
                installed: true,
                connected: false,
                transient: true,
                portReconnecting: portPinged,
                version: VERSION,
                error: chrome.runtime.lastError?.message || 'Service worker sedang bangun',
              },
              '*'
            );
          } else {
            window.postMessage(
              {
                fahSource: true,
                type: 'FAH_PING_REPLY',
                installed: true,
                connected: true,
                ...response,
              },
              '*'
            );
          }
        });
      } catch (err) {
        window.postMessage(
          {
            fahSource: true,
            type: 'FAH_PING_REPLY',
            installed: true,
            connected: false,
            transient: true,
            version: VERSION,
            error: err?.message || 'Koneksi sementara terganggu',
          },
          '*'
        );
      }
      return;
    }

    if (data.type === 'FAH_WEB_SET_FOLDERS') {
      chrome.runtime.sendMessage(
        {
          type: 'FAH_SET_FOLDERS',
          imageFolder: data.imageFolder,
          audioFolder: data.audioFolder,
          userCustomized: Boolean(data.userCustomized),
        },
        (response) => {
          window.postMessage(
            {
              fahSource: true,
              type: 'FAH_FOLDERS_SET_REPLY',
              ...(response || {}),
            },
            '*'
          );
        }
      );
      return;
    }

    if (data.type === 'FAH_WEB_SET_WEBSITE_FOLDER_SYNC') {
      chrome.runtime.sendMessage({
        type: 'FAH_SET_WEBSITE_FOLDER_SYNC',
        audio: Boolean(data.audio),
        image: Boolean(data.image),
      });
      return;
    }

    if (data.type === 'FAH_WEB_SET_FLOW_RESOLUTION') {
      chrome.runtime.sendMessage(
        {
          type: 'FAH_SET_FLOW_RESOLUTION',
          resolution: data.resolution,
        },
        (response) => {
          window.postMessage(
            {
              fahSource: true,
              type: 'FAH_FLOW_RESOLUTION_REPLY',
              ...(response || {}),
            },
            '*'
          );
        }
      );
      return;
    }

    if (data.type === 'FAH_WEB_SET_AUTOMATION_SWITCH') {
      chrome.runtime.sendMessage(
        {
          type: 'FAH_SET_AUTOMATION_SWITCH',
          enabled: data.enabled,
        },
        (response) => {
          window.postMessage(
            {
              fahSource: true,
              type: 'FAH_AUTOMATION_SWITCH_REPLY',
              ...(response || {}),
            },
            '*'
          );
        }
      );
      return;
    }

    if (data.type === 'FAH_WEB_SET_QUEUE_CONTROL') {
      chrome.runtime.sendMessage(
        {
          type: 'FAH_SET_QUEUE_CONTROL',
          state: data.state,
          timestamp: data.timestamp || Date.now(),
        },
        (response) => {
          const err = chrome.runtime.lastError;
          window.postMessage(
            {
              fahSource: true,
              type: 'FAH_QUEUE_CONTROL_REPLY',
              state: data.state,
              ...(response || { success: !err }),
            },
            '*'
          );
        }
      );
      return;
    }

    if (data.type === 'FAH_WEB_DISPATCH_JOB') {
      const { jobType, job } = data;
      chrome.runtime.sendMessage(
        {
          type: jobType === 'image' ? 'FAH_DISPATCH_IMAGE_JOB' : 'FAH_DISPATCH_AUDIO_JOB',
          job,
        },
        (response) => {
          const err = chrome.runtime.lastError;
          window.postMessage(
            {
              fahSource: true,
              type: 'FAH_JOB_DISPATCH_REPLY',
              jobId: job.id,
              response: response || { success: !err, error: err?.message },
            },
            '*'
          );
        }
      );
      return;
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;
    if (message.type === 'FAH_TRIGGER_RECONNECT') {
      if (!bridgePort) {
        connectPort();
      }
      registerIfStudioTab();
      return;
    }
    window.postMessage(
      {
        fahSource: true,
        ...message,
      },
      '*'
    );
  });
})();
