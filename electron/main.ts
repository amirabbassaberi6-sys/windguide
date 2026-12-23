import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  shell,
  Tray,
} from 'electron';
import fs from 'fs';
import path from 'path';
import { CARRIER_PRESETS } from '../shared/presets';
import { getBestRecommendationForCarrier } from '../shared/scoring';
import {
  classifyLocationCountry,
  getFallbackWindscribeLocations,
} from '../shared/serverCatalog';
import {
  AppSettings,
  BenchmarkMode,
  BootstrapPayload,
  CarrierId,
  ConnectResult,
  CountryFilterId,
  TunnelProbeResult,
  WindscribeProtocol,
  WindscribeStatus,
} from '../shared/types';
import { BenchmarkEngine, verifyTunnelConnectivity } from './services/benchmarkEngine';
import { CarrierDetectorService } from './services/carrierDetector';
import { DiagnosticsService } from './services/diagnostics';
import { AtomicJsonStorage } from './services/storage';
import { AppUpdaterService, TokenCipher } from './services/updater';
import { WindscribeCliService } from './services/windscribeCli';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let statusPollTimer: NodeJS.Timeout | null = null;
let statusPollInFlight = false;
let quickConnectInFlight = false;
let autoUpdateTimer: NodeJS.Timeout | null = null;
let lastTunnelProbe: TunnelProbeResult | null = null;

let storage: AtomicJsonStorage;
let diagnostics: DiagnosticsService;
let cliService: WindscribeCliService;
let carrierDetector: CarrierDetectorService;
let benchmarkEngine: BenchmarkEngine;
let appUpdater: AppUpdaterService;

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function getAppIconPath(): string {
  const candidates = [
    path.join(__dirname, '../../build/icon.png'),
    path.join(process.resourcesPath || '', 'build/icon.png'),
    path.join(app.getAppPath(), 'build/icon.png'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return '';
}

function createFallbackTrayIcon(): Electron.NativeImage {
  // Crisp minimal 32x32 Royal Blue shield SVG rendered via nativeImage fallback
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#2563EB"/>
    <path d="M16 5L25 9V16C25 21.5 21.1 25.8 16 27C10.9 25.8 7 21.5 7 16V9L16 5Z" fill="#0B1120"/>
    <path d="M11 13L13.5 20L16 14.5L18.5 20L21 13" stroke="#60A5FA" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </svg>`;
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  );
}

function loadAppIcon(): Electron.NativeImage {
  const iconPath = getAppIconPath();
  if (iconPath) {
    const img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) return img;
  }
  return createFallbackTrayIcon();
}

function getActiveRecommendation(overrideCarrierId?: CarrierId) {
  const carrierId = overrideCarrierId ?? carrierDetector.getCurrent().carrierId;
  const availableCities = cliService.getCachedLocations()?.cities ?? [];
  return getBestRecommendationForCarrier(
    carrierId,
    storage.getHistory(),
    storage.getSettings(),
    storage.getProLockedCities(),
    availableCities
  );
}

function broadcastHistoryAndRecommendation(): void {
  sendToRenderer('event:history-updated', {
    history: storage.getHistory(),
    recommendation: getActiveRecommendation(),
    proLockedCities: storage.getProLockedCities(),
  });
}

function updateTrayDisplay(): void {
  if (!tray) return;

  const carrier = carrierDetector.getCurrent();
  const vpn = cliService.getLastStatus();
  const isConnected = vpn?.state === 'connected' || vpn?.state === 'connected_unverified';
  const carrierLabel = CARRIER_PRESETS[carrier.carrierId]?.shortLabel ?? 'نامشخص';

  let vpnLabel = 'قطع';
  if (benchmarkEngine.isPaused()) {
    const p = benchmarkEngine.getCurrentProgress()?.pausedCandidate;
    vpnLabel = `متصل${p?.city ? ` (${p.city})` : ''} — منتظر تایید ادامه اسکن`;
  } else if (benchmarkEngine.isRunning()) {
    vpnLabel = 'در حال اسکن هوشمند...';
  } else if (isConnected) {
    vpnLabel = `متصل${vpn?.city ? ` (${vpn.city})` : ''}`;
  } else if (vpn?.state === 'connecting' || quickConnectInFlight) {
    vpnLabel = 'در حال اتصال...';
  } else if (vpn?.issue === 'corrupted_install') {
    vpnLabel = 'نصب Windscribe ناقص است';
  } else if (vpn?.issue === 'updating') {
    vpnLabel = 'Windscribe در حال آپدیت...';
  } else if (vpn?.issue === 'app_not_running') {
    vpnLabel = 'Windscribe باز نیست';
  } else if (vpn && !vpn.cliInstalled) {
    vpnLabel = 'Windscribe CLI یافت نشد';
  }

  tray.setToolTip(`WindGuide — ${carrierLabel} | ${vpnLabel}`);

  const rec = getActiveRecommendation();
  const contextMenu = Menu.buildFromTemplate([
    {
      label: `WindGuide • ${carrierLabel} (${vpnLabel})`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: isConnected
        ? 'قطع اتصال VPN'
        : `اتصال سریع به ${rec.city} (${rec.protocol}:${rec.port})`,
      enabled: !benchmarkEngine.isRunning() && !quickConnectInFlight,
      click: () => {
        void (async () => {
          if (isConnected) {
            await performDisconnect();
          } else {
            await performQuickConnect(rec.city, rec.protocol, rec.port, {
              connectTarget: rec.nickname || rec.city,
              nickname: rec.nickname,
            });
          }
        })();
      },
    },
    {
      label: mainWindow?.isVisible() ? 'مخفی کردن پنجره' : 'نمایش WindGuide',
      click: () => {
        if (!mainWindow) return;
        if (mainWindow.isVisible()) {
          mainWindow.hide();
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
        updateTrayDisplay();
      },
    },
    {
      label:
        appUpdater?.getStatus().phase === 'available' ||
        appUpdater?.getStatus().phase === 'downloaded'
          ? `آپدیت جدید v${appUpdater.getStatus().updateInfo?.version} آماده است!`
          : 'بررسی آپدیت WindGuide',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
        void appUpdater?.checkForUpdates();
      },
    },
    { type: 'separator' },
    {
      label: 'خروج کامل از WindGuide',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

async function performDisconnect(): Promise<WindscribeStatus> {
  if (benchmarkEngine.isPaused()) {
    benchmarkEngine.respondToConfirmation('stop');
  }
  const status = await cliService.disconnect(5000);
  lastTunnelProbe = null;
  sendToRenderer('event:tunnel-probe-updated', null);
  sendToRenderer('event:status-updated', status);
  updateTrayDisplay();
  if (status.state === 'disconnected') {
    void carrierDetector.detect({
      force: true,
      reason: 'interface_change',
      knownVpnStatus: status,
    });
  }
  return status;
}

async function performQuickConnect(
  city: string,
  protocol: WindscribeProtocol,
  port: number,
  options?: { connectTarget?: string; nickname?: string; isStatic?: boolean }
): Promise<ConnectResult> {
  if (quickConnectInFlight || benchmarkEngine.isRunning()) {
    const currentStatus =
      cliService.getLastStatus() ?? (await cliService.getStatus({ quietLog: true }));
    return {
      ok: false,
      status: currentStatus,
      connectTimeMs: 0,
      errorFa: benchmarkEngine.isRunning()
        ? 'اسکن هوشمند در حال اجرا است؛ لطفاً ابتدا آن را متوقف کنید یا تا پایان صبر نمایید.'
        : 'عملیات اتصال قبلی هم‌اکنون در حال انجام است.',
    };
  }

  quickConnectInFlight = true;
  updateTrayDisplay();

  try {
    const settings = storage.getSettings();
    const carrierId = carrierDetector.getCurrent().carrierId;
    const target = (options?.connectTarget || city).trim();
    const matchedLoc = cliService
      .getCachedLocations()
      ?.locations.find(
        (l) =>
          l.connectTarget.toLowerCase() === target.toLowerCase() ||
          l.city.toLowerCase() === city.toLowerCase()
      );
    const country = matchedLoc?.country ?? classifyLocationCountry(matchedLoc?.region ?? '', city);

    // Clear stale tunnel probe before initiating a new connection
    lastTunnelProbe = null;
    sendToRenderer('event:tunnel-probe-updated', null);

    // Ensure clean disconnected pre-state if already connected to another server
    const beforeStatus = await cliService.getStatus({ quietLog: true });
    if (
      beforeStatus.state === 'connected' ||
      beforeStatus.state === 'connected_unverified' ||
      beforeStatus.state === 'connecting'
    ) {
      await cliService.disconnect(5000);
    }

    const outcome = await cliService.connect(target, protocol, port, {
      timeoutMs: Math.max(settings.scanConnectTimeoutSec * 1000, 14_000),
      isStatic: options?.isStatic,
    });

    if (outcome.proLocked) {
      await storage.markCityProLocked(target);
      broadcastHistoryAndRecommendation();
      sendToRenderer('event:status-updated', outcome.status);
      updateTrayDisplay();
      return {
        ok: false,
        status: outcome.status,
        proLocked: true,
        connectTimeMs: outcome.connectTimeMs,
        errorFa: outcome.errorFa,
      };
    }

    if (!outcome.ok) {
      await storage.recordAttempt({
        carrierId,
        city,
        nickname: options?.nickname,
        country,
        protocol,
        port,
        success: false,
        connectTimeMs: outcome.connectTimeMs,
      });
      broadcastHistoryAndRecommendation();
      sendToRenderer('event:status-updated', outcome.status);
      updateTrayDisplay();
      return {
        ok: false,
        status: outcome.status,
        connectTimeMs: outcome.connectTimeMs,
        errorFa: outcome.errorFa,
      };
    }

    // Wait briefly for routing to settle, then execute real 204 tunnel probe
    await new Promise((r) => setTimeout(r, 900));
    const probe = await verifyTunnelConnectivity(diagnostics);
    lastTunnelProbe = probe;
    sendToRenderer('event:tunnel-probe-updated', probe);

    const freshStatus = await cliService.getStatus({ quietLog: true });
    sendToRenderer('event:status-updated', freshStatus);

    await storage.recordAttempt({
      carrierId,
      city: freshStatus.city || city,
      nickname: options?.nickname || freshStatus.nickname || undefined,
      country,
      protocol,
      port,
      success: probe.ok,
      assignedIp: freshStatus.assignedIp,
      avgLatencyMs: probe.avgLatencyMs,
      connectTimeMs: outcome.connectTimeMs,
    });

    broadcastHistoryAndRecommendation();
    updateTrayDisplay();

    return {
      ok: probe.ok,
      status: freshStatus,
      tunnelProbe: probe,
      connectTimeMs: outcome.connectTimeMs,
      errorFa: probe.ok
        ? undefined
        : 'VPN متصل شد اما تست واقعی عبور اینترنت (204) ناموفق بود. پروتکل یا سرور دیگری امتحان کنید.',
    };
  } finally {
    quickConnectInFlight = false;
    updateTrayDisplay();
  }
}

function createMainWindow(): void {
  const icon = loadAppIcon();
  const isDark = storage.getSettings().theme !== 'light';

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 1000,
    minHeight: 680,
    frame: false,
    show: false,
    backgroundColor: isDark ? '#0B1120' : '#F8FAFC',
    icon,
    title: 'WindGuide',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // Security hardening: deny popups and external navigations inside the app window
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isAllowedDev = Boolean(devUrl && targetUrl.startsWith(devUrl));
    if (!isAllowedDev && !targetUrl.startsWith('file://')) {
      event.preventDefault();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && storage.getSettings().minimizeToTray) {
      event.preventDefault();
      mainWindow?.hide();
      updateTrayDisplay();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }
}

function createSystemTray(): void {
  const icon = loadAppIcon().resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('WindGuide');
  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
    updateTrayDisplay();
  });
  updateTrayDisplay();
}

function startStatusPolling(): void {
  if (statusPollTimer || isQuitting) return;

  const scheduleNext = () => {
    if (isQuitting) return;
    const delayMs = cliService.getSuggestedPollDelayMs();
    statusPollTimer = setTimeout(() => {
      statusPollTimer = null;
      if (isQuitting) return;

      if (statusPollInFlight || benchmarkEngine.isActivelyScanning() || quickConnectInFlight) {
        scheduleNext();
        return;
      }

      statusPollInFlight = true;
      void (async () => {
        try {
          const prev = cliService.getLastStatus();
          const next = await cliService.getStatus({ quietLog: true });
          const changed =
            !prev ||
            prev.state !== next.state ||
            prev.assignedIp !== next.assignedIp ||
            prev.city !== next.city ||
            prev.cliInstalled !== next.cliInstalled ||
            prev.loggedIn !== next.loggedIn ||
            prev.issue !== next.issue ||
            prev.appRunning !== next.appRunning;

          if (changed) {
            sendToRenderer('event:status-updated', next);
            if (next.state === 'disconnected' && lastTunnelProbe) {
              lastTunnelProbe = null;
              sendToRenderer('event:tunnel-probe-updated', null);
            }
            updateTrayDisplay();
            // If VPN just transitioned from connected -> disconnected, clear VPN guard seamlessly
            const wasConnected =
              prev?.state === 'connected' || prev?.state === 'connected_unverified';
            if (wasConnected && next.state === 'disconnected' && next.issue === 'none') {
              void carrierDetector.detect({
                force: true,
                reason: 'interface_change',
                knownVpnStatus: next,
              });
            }
          }
        } finally {
          statusPollInFlight = false;
          scheduleNext();
        }
      })();
    }, delayMs);
  };

  scheduleNext();
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:bootstrap', async (): Promise<BootstrapPayload> => {
    const vpnStatus = await cliService.getStatus({ quietLog: false });
    const fallbackLocations = getFallbackWindscribeLocations();
    const [carrier, locations] = await Promise.all([
      carrierDetector.detect({ force: false, reason: 'launch', knownVpnStatus: vpnStatus }),
      vpnStatus.cliInstalled && vpnStatus.loggedIn && vpnStatus.issue === 'none'
        ? cliService.getLocations(false)
        : Promise.resolve({
            locations: fallbackLocations,
            cities: Array.from(new Set(fallbackLocations.map((l) => l.city))),
            staticIps: [],
            favorites: [],
            supported: false,
            isFallbackCatalog: true,
            warningMessageFa: vpnStatus.issue !== 'none' ? vpnStatus.issueMessageFa : undefined,
            fetchedAt: new Date().toISOString(),
          }),
    ]);

    updateTrayDisplay();

    return {
      settings: storage.getSettings(),
      carrier,
      vpnStatus,
      locations,
      history: storage.getHistory(),
      proLockedCities: storage.getProLockedCities(),
      recommendation: getActiveRecommendation(carrier.carrierId),
      benchmark: benchmarkEngine.getCurrentProgress(),
      logs: diagnostics.getAll(),
      lastTunnelProbe,
      updater: appUpdater.getStatus(),
    };
  });

  ipcMain.handle('carrier:detect', async (_e, force: boolean) => {
    const res = await carrierDetector.detect({
      force: Boolean(force),
      reason: force ? 'manual' : 'launch',
    });
    updateTrayDisplay();
    return res;
  });

  ipcMain.handle('carrier:set-manual', async (_e, carrierId: CarrierId | null) => {
    const res = await carrierDetector.setManualOverride(carrierId);
    broadcastHistoryAndRecommendation();
    updateTrayDisplay();
    return res;
  });

  ipcMain.handle('vpn:status', async (): Promise<WindscribeStatus> => {
    const status = await cliService.getStatus();
    sendToRenderer('event:status-updated', status);
    updateTrayDisplay();
    return status;
  });

  ipcMain.handle('vpn:locations', async (_e, force: boolean) => {
    return cliService.getLocations(Boolean(force));
  });

  ipcMain.handle('vpn:ports', async (_e, protocol: WindscribeProtocol) => {
    return cliService.getPorts(protocol);
  });

  ipcMain.handle(
    'vpn:connect',
    async (
      _e,
      payload: {
        city: string;
        protocol: WindscribeProtocol;
        port: number;
        connectTarget?: string;
        nickname?: string;
        isStatic?: boolean;
      }
    ) => {
      return performQuickConnect(payload.city, payload.protocol, payload.port, {
        connectTarget: payload.connectTarget,
        nickname: payload.nickname,
        isStatic: payload.isStatic,
      });
    }
  );

  ipcMain.handle('vpn:disconnect', async () => {
    return performDisconnect();
  });

  ipcMain.handle('vpn:launch-app', async () => {
    const procState = await cliService.probeWindowsProcessState(true);
    if (procState.updating) {
      return {
        ok: false,
        messageFa: 'نصب‌کننده یا آپدیت Windscribe در حال اجرا است؛ لطفاً صبر کنید تا کامل شود.',
      };
    }
    const guiExePath = await cliService.resolveGuiExePath();
    if (!guiExePath) {
      return {
        ok: false,
        messageFa:
          'فایل اجرایی اصلی Windscribe.exe یافت نشد. لطفاً نسخه رسمی Windscribe Desktop را نصب کنید.',
      };
    }
    const openErr = await shell.openPath(guiExePath);
    if (openErr) {
      diagnostics.log({
        source: 'cli',
        level: 'error',
        title: 'خطا در اجرای Windscribe.exe',
        command: guiExePath,
        detail: openErr,
      });
      return {
        ok: false,
        messageFa: `خطا در باز کردن Windscribe: ${openErr}`,
      };
    }
    diagnostics.log({
      source: 'cli',
      level: 'info',
      title: 'برنامه Windscribe Desktop با درخواست کاربر اجرا شد',
      command: guiExePath,
    });
    return {
      ok: true,
      messageFa: 'Windscribe در حال باز شدن است؛ چند ثانیه بعد وضعیت به‌طور خودکار بررسی می‌شود.',
    };
  });

  ipcMain.handle('vpn:ip-rotate', async () => {
    const res = await cliService.rotateIp();
    const status = await cliService.getStatus({ quietLog: true });
    if (res.status === 'ok' && status.assignedIp && status.city && status.protocol && status.port) {
      await storage.recordRotatedIp(
        carrierDetector.getCurrent().carrierId,
        status.city,
        status.protocol as WindscribeProtocol,
        status.port,
        status.assignedIp
      );
      broadcastHistoryAndRecommendation();
    }
    sendToRenderer('event:status-updated', status);
    updateTrayDisplay();
    return res;
  });

  ipcMain.handle('vpn:ip-fav', async () => {
    const res = await cliService.favoriteIp();
    if (res.status === 'ok') {
      const status = cliService.getLastStatus();
      if (status?.city && status.protocol && status.port) {
        const carrierId = carrierDetector.getCurrent().carrierId;
        await storage.markFavoriteIp(
          carrierId,
          status.city,
          status.protocol as WindscribeProtocol,
          status.port,
          status.assignedIp
        );
        broadcastHistoryAndRecommendation();
      }
    }
    return res;
  });

  ipcMain.handle('vpn:probe-tunnel', async () => {
    const probe = await verifyTunnelConnectivity(diagnostics);
    lastTunnelProbe = probe;
    sendToRenderer('event:tunnel-probe-updated', probe);
    return probe;
  });

  ipcMain.handle(
    'benchmark:start',
    async (
      _e,
      arg: BenchmarkMode | { mode: BenchmarkMode; countryScope?: CountryFilterId }
    ) => {
      const mode = typeof arg === 'string' ? arg : arg.mode;
      const countryScope = typeof arg === 'string' ? 'all' : (arg.countryScope ?? 'all');
      const carrierId = carrierDetector.getCurrent().carrierId;

      if (quickConnectInFlight) {
        return (
          benchmarkEngine.getCurrentProgress() ?? {
            runId: `scan-busy-${Date.now()}`,
            active: false,
            cancelling: false,
            mode,
            countryScope,
            carrierId,
            currentIndex: 0,
            total: 0,
            phaseTextFa: 'عملیات اتصال قبلی هنوز در حال انجام است؛ چند لحظه بعد دوباره امتحان کنید.',
            candidates: [],
            winner: null,
            startedAt: new Date().toISOString(),
            finishedAt: new Date().toISOString(),
          }
        );
      }

      const progress = await benchmarkEngine.runBenchmark(carrierId, mode, countryScope);
      const status = await cliService.getStatus({ quietLog: true });
      const isConnectedAfter =
        status.state === 'connected' || status.state === 'connected_unverified';
      if (isConnectedAfter && progress.winner && progress.winner.avgLatencyMs !== null) {
        lastTunnelProbe = {
          ok: true,
          avgLatencyMs: progress.winner.avgLatencyMs,
          minLatencyMs: progress.winner.avgLatencyMs,
          maxLatencyMs: progress.winner.avgLatencyMs,
          jitterMs: progress.winner.jitterMs ?? null,
          throughputMbps: progress.winner.throughputMbps ?? null,
          probesPassed: progress.winner.probesPassed,
          probesTotal: progress.winner.probesTotal,
          endpointUsed: 'https://cp.cloudflare.com/generate_204',
          checkedAt: progress.finishedAt || new Date().toISOString(),
        };
      } else {
        lastTunnelProbe = null;
      }
      sendToRenderer('event:tunnel-probe-updated', lastTunnelProbe);
      sendToRenderer('event:status-updated', status);
      broadcastHistoryAndRecommendation();
      updateTrayDisplay();
      return progress;
    }
  );

  ipcMain.handle('benchmark:cancel', async () => {
    benchmarkEngine.requestCancel();
  });

  ipcMain.handle(
    'history:feedback',
    async (
      _e,
      payload: {
        carrierId: CarrierId;
        city: string;
        protocol: WindscribeProtocol;
        port: number;
        assignedIp?: string;
        positive: boolean;
      }
    ) => {
      const history = await storage.recordFeedback(payload);
      const recommendation = getActiveRecommendation();
      broadcastHistoryAndRecommendation();
      diagnostics.log({
        source: 'system',
        level: 'info',
        title: payload.positive
          ? `بازخورد مثبت (پایدار) برای ${payload.city} (${payload.protocol}:${payload.port}) ثبت شد`
          : `بازخورد منفی (کند/ناپایدار) برای ${payload.city} (${payload.protocol}:${payload.port}) ثبت شد`,
      });
      return { history, recommendation };
    }
  );

  ipcMain.handle('recommendation:get', async (_e, carrierId?: CarrierId) => {
    return getActiveRecommendation(carrierId);
  });

  ipcMain.handle('settings:update', async (_e, partial: Partial<AppSettings>) => {
    const updated = await storage.updateSettings(partial);
    if (typeof partial.cliPath === 'string') {
      cliService.setCustomCliPath(updated.cliPath);
    }
    broadcastHistoryAndRecommendation();
    updateTrayDisplay();
    return updated;
  });

  ipcMain.handle('settings:pick-cli-path', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'انتخاب فایل windscribe-cli.exe',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Executable', extensions: ['exe'] }]
          : [{ name: 'All Files', extensions: ['*'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('settings:test-cli', async (_e, customPath?: string) => {
    const result = await cliService.testCliConnection(customPath);
    if (result.status) {
      sendToRenderer('event:status-updated', result.status);
      updateTrayDisplay();
    }
    return result;
  });

  ipcMain.handle('history:clear-pro-locked', async () => {
    const cities = await storage.clearProLockedCities();
    broadcastHistoryAndRecommendation();
    return cities;
  });

  ipcMain.handle('history:delete', async (_e, id: string) => {
    const history = await storage.deleteHistoryRecord(id);
    broadcastHistoryAndRecommendation();
    return history;
  });

  ipcMain.handle('history:export', async () => {
    if (!mainWindow) return { ok: false, messageFa: 'پنجره فعال نیست.' };
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'ذخیره پشتیبان تاریخچه WindGuide',
      defaultPath: `windguide-history-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, messageFa: 'ذخیره‌سازی لغو شد.' };
    }
    try {
      await storage.exportHistoryToFile(result.filePath);
      return {
        ok: true,
        filePath: result.filePath,
        messageFa: 'فایل پشتیبان با موفقیت ذخیره شد.',
      };
    } catch (err) {
      return {
        ok: false,
        messageFa: `خطا در خروجی گرفتن: ${(err as Error).message}`,
      };
    }
  });

  ipcMain.handle('history:import', async () => {
    if (!mainWindow) return { ok: false, messageFa: 'پنجره فعال نیست.' };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'بازیابی تاریخچه WindGuide از فایل JSON',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, messageFa: 'عملیات لغو شد.' };
    }
    try {
      const history = await storage.importHistoryFromFile(result.filePaths[0]);
      broadcastHistoryAndRecommendation();
      return {
        ok: true,
        history,
        messageFa: `تاریخچه با موفقیت ادغام و بازیابی شد (${history.length} رکورد).`,
      };
    } catch (err) {
      return {
        ok: false,
        messageFa: `خطا در بازیابی فایل: ${(err as Error).message}`,
      };
    }
  });

  ipcMain.handle('history:reset', async () => {
    const history = await storage.resetHistory();
    broadcastHistoryAndRecommendation();
    return history;
  });

  ipcMain.handle('diagnostics:clear', async () => {
    diagnostics.clear();
  });

  ipcMain.handle('updater:status', async () => {
    return appUpdater.getStatus();
  });

  ipcMain.handle('updater:check', async () => {
    return appUpdater.checkForUpdates();
  });

  ipcMain.handle('updater:download', async () => {
    return appUpdater.downloadUpdate();
  });

  ipcMain.handle('updater:cancel', async () => {
    return appUpdater.cancelDownload();
  });

  ipcMain.handle('updater:install', async () => {
    return appUpdater.installDownloadedUpdate({
      onQuitForInstall: () => {
        isQuitting = true;
        app.quit();
      },
      onRevealFile: (filePath) => {
        shell.showItemInFolder(filePath);
      },
    });
  });

  ipcMain.handle('updater:reveal', async () => {
    const filePath = appUpdater.getStatus().downloadedFilePath;
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  ipcMain.handle('updater:set-token', async (_e, token: string | null) => {
    return appUpdater.setToken(token);
  });

  ipcMain.handle('app:open-external', async (_e, url: string) => {
    if (
      typeof url === 'string' &&
      (/^https:\/\/github\.com\//i.test(url) || /^https:\/\/windscribe\.com\//i.test(url))
    ) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('window:action', async (_e, action: 'minimize' | 'maximize' | 'close' | 'tray') => {
    if (!mainWindow) return;
    switch (action) {
      case 'minimize':
        mainWindow.minimize();
        break;
      case 'maximize':
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
        break;
      case 'tray':
        mainWindow.hide();
        updateTrayDisplay();
        break;
      case 'close':
        if (storage.getSettings().minimizeToTray) {
          mainWindow.hide();
          updateTrayDisplay();
        } else {
          isQuitting = true;
          app.quit();
        }
        break;
    }
  });
}

function createOsTokenCipher(): TokenCipher {
  return {
    isAvailable: () => {
      try {
        return safeStorage.isEncryptionAvailable();
      } catch {
        return false;
      }
    },
    encrypt: (plain: string) => {
      if (safeStorage.isEncryptionAvailable()) {
        return `dpapi:${safeStorage.encryptString(plain).toString('base64')}`;
      }
      return `b64:${Buffer.from(plain, 'utf-8').toString('base64')}`;
    },
    decrypt: (encoded: string) => {
      if (encoded.startsWith('dpapi:')) {
        const raw = Buffer.from(encoded.slice(6), 'base64');
        return safeStorage.decryptString(raw);
      }
      if (encoded.startsWith('b64:')) {
        return Buffer.from(encoded.slice(4), 'base64').toString('utf-8');
      }
      return '';
    },
  };
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    diagnostics = new DiagnosticsService();
    storage = new AtomicJsonStorage(app.getPath('userData'));
    await storage.init();

    cliService = new WindscribeCliService(diagnostics, storage.getSettings().cliPath);
    carrierDetector = new CarrierDetectorService(diagnostics, storage, cliService);
    benchmarkEngine = new BenchmarkEngine(diagnostics, storage, cliService);
    carrierDetector.setPauseGuard(() => benchmarkEngine.isActivelyScanning() || quickConnectInFlight);
    appUpdater = new AppUpdaterService({
      diagnostics,
      storage,
      cipher: createOsTokenCipher(),
      userDataDir: app.getPath('userData'),
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      portableExePath: process.env.PORTABLE_EXECUTABLE_FILE,
    });

    diagnostics.subscribe((entry) => {
      sendToRenderer('event:log-appended', entry);
    });

    carrierDetector.subscribe((carrier) => {
      sendToRenderer('event:carrier-updated', carrier);
      broadcastHistoryAndRecommendation();
      updateTrayDisplay();
    });

    benchmarkEngine.subscribeProgress((progress) => {
      sendToRenderer('event:benchmark-progress', progress);
      updateTrayDisplay();
    });

    benchmarkEngine.subscribeConfirmedConnect(({ probe }) => {
      lastTunnelProbe = probe;
      sendToRenderer('event:tunnel-probe-updated', probe);
      void cliService.getStatus({ quietLog: true }).then((st) => {
        sendToRenderer('event:status-updated', st);
        updateTrayDisplay();
      });
    });

    benchmarkEngine.subscribeHistoryChanged(() => {
      broadcastHistoryAndRecommendation();
    });

    appUpdater.subscribe((updaterStatus) => {
      sendToRenderer('event:updater-status', updaterStatus);
      updateTrayDisplay();
    });

    diagnostics.log({
      source: 'system',
      level: 'info',
      title: `WindGuide v${app.getVersion()} راه‌اندازی شد`,
      detail: `مسیر ذخیره داده: ${storage.getFilePath()}`,
    });

    registerIpcHandlers();
    createMainWindow();
    createSystemTray();
    carrierDetector.startNetworkWatcher();
    startStatusPolling();

    // Optional quiet background check for updates 5 seconds after launch
    if (storage.getSettings().autoCheckUpdates) {
      autoUpdateTimer = setTimeout(() => {
        void appUpdater.checkForUpdates();
      }, 5000);
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    benchmarkEngine?.requestCancel();
    appUpdater?.cancelDownload();
    carrierDetector?.stopNetworkWatcher();
    if (statusPollTimer) {
      clearTimeout(statusPollTimer);
      statusPollTimer = null;
    }
    if (autoUpdateTimer) {
      clearTimeout(autoUpdateTimer);
      autoUpdateTimer = null;
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !storage?.getSettings().minimizeToTray) {
      app.quit();
    }
  });
}
