import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Globe,
  LayoutDashboard,
  Loader2,
  Play,
  Settings,
  Terminal,
} from 'lucide-react';
import { createDefaultSettings, formatProtocolLabel } from '@shared/presets';
import { getBestRecommendationForCarrier } from '@shared/scoring';
import { getCountryLabelFa } from '@shared/serverCatalog';
import {
  AppSettings,
  BenchmarkMode,
  BenchmarkProgress,
  CarrierDetectionResult,
  CarrierId,
  CountryFilterId,
  DiagnosticLogEntry,
  LocationsResult,
  ScoredRecommendation,
  ServerHistoryRecord,
  TunnelProbeResult,
  UpdaterStatus,
  WindscribeProtocol,
  WindscribeStatus,
} from '@shared/types';
import { DashboardTab } from './components/DashboardTab';
import { DiagnosticsTab } from './components/DiagnosticsTab';
import { RankingsTab } from './components/RankingsTab';
import { ServersTab } from './components/ServersTab';
import { SettingsTab } from './components/SettingsTab';
import { Titlebar } from './components/Titlebar';
import { ToastItem, ToastStack } from './components/ToastStack';

type NavTab = 'dashboard' | 'servers' | 'rankings' | 'diagnostics' | 'settings';

const INITIAL_CARRIER: CarrierDetectionResult = {
  carrierId: 'other',
  autoDetectedCarrierId: 'other',
  isManualOverride: false,
  carrierNameFa: 'در حال تشخیص...',
  isp: '',
  org: '',
  asn: '',
  publicIp: '',
  countryCode: '',
  providerUsed: '',
  fingerprint: '',
  detectedAt: '',
  vpnGuardActive: false,
};

const INITIAL_STATUS: WindscribeStatus = {
  cliInstalled: false,
  cliPath: '',
  loggedIn: false,
  state: 'unknown',
  locationRaw: '',
  city: '',
  nickname: '',
  protocol: '',
  port: null,
  assignedIp: '',
  firewallState: '',
  dataUsage: '',
  unverifiedTunnel: false,
  networkDisruptionWarning: false,
  rawOutput: '',
  checkedAt: '',
  issue: 'none',
  issueMessageFa: '',
};

const INITIAL_LOCATIONS: LocationsResult = {
  locations: [],
  cities: [],
  staticIps: [],
  favorites: [],
  supported: false,
  isFallbackCatalog: true,
  fetchedAt: '',
};

const INITIAL_UPDATER: UpdaterStatus = {
  phase: 'idle',
  currentVersion: '1.3.3',
  installMode: 'setup',
  repo: 'amirabbassaberi6-sys/windguide',
  hasSavedToken: false,
  updateInfo: null,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [bootstrapping, setBootstrapping] = useState(true);
  const [bridgeMissing, setBridgeMissing] = useState(false);

  const [settings, setSettings] = useState<AppSettings>(() => createDefaultSettings());
  const [carrier, setCarrier] = useState<CarrierDetectionResult>(INITIAL_CARRIER);
  const [vpnStatus, setVpnStatus] = useState<WindscribeStatus>(INITIAL_STATUS);
  const [locations, setLocations] = useState<LocationsResult>(INITIAL_LOCATIONS);
  const [history, setHistory] = useState<ServerHistoryRecord[]>([]);
  const [proLockedCities, setProLockedCities] = useState<string[]>([]);
  const [recommendation, setRecommendation] = useState<ScoredRecommendation>(() =>
    getBestRecommendationForCarrier('other', [], createDefaultSettings(), [])
  );
  const [benchmark, setBenchmark] = useState<BenchmarkProgress | null>(null);
  const [logs, setLogs] = useState<DiagnosticLogEntry[]>([]);
  const [lastTunnelProbe, setLastTunnelProbe] = useState<TunnelProbeResult | null>(null);
  const [updater, setUpdater] = useState<UpdaterStatus>(INITIAL_UPDATER);

  const [detectingCarrier, setDetectingCarrier] = useState(false);
  const [refreshingLocations, setRefreshingLocations] = useState(false);
  const [connectingAction, setConnectingAction] = useState(false);
  const [connectingCity, setConnectingCity] = useState('');
  const [probingTunnel, setProbingTunnel] = useState(false);
  const [ipActionBusy, setIpActionBusy] = useState<'rotate' | 'fav' | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const keepConnectedBtnRef = useRef<HTMLButtonElement | null>(null);
  const liveEventRef = useRef({
    carrier: false,
    status: false,
    benchmark: false,
    history: false,
    probe: false,
    updater: false,
  });

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
    toastTimersRef.current.set(id, timer);
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  useEffect(() => {
    if (!window.windGuide) {
      setBridgeMissing(true);
      setBootstrapping(false);
      return;
    }

    let mounted = true;
    const unsubs: Array<() => void> = [];

    unsubs.push(
      window.windGuide.onCarrierUpdated((nextCarrier) => {
        if (mounted) {
          liveEventRef.current.carrier = true;
          setCarrier(nextCarrier);
        }
      }),
      window.windGuide.onStatusUpdated((nextStatus) => {
        if (mounted) {
          liveEventRef.current.status = true;
          setVpnStatus(nextStatus);
        }
      }),
      window.windGuide.onBenchmarkProgress((progress) => {
        if (mounted) {
          liveEventRef.current.benchmark = true;
          setBenchmark(progress);
        }
      }),
      window.windGuide.onLogAppended((entry) => {
        if (mounted) {
          setLogs((prev) => {
            if (prev.some((x) => x.id === entry.id)) return prev;
            return [...prev.slice(-349), entry];
          });
        }
      }),
      window.windGuide.onHistoryUpdated((payload) => {
        if (mounted) {
          liveEventRef.current.history = true;
          setHistory(payload.history);
          setRecommendation(payload.recommendation);
          setProLockedCities(payload.proLockedCities);
        }
      }),
      window.windGuide.onTunnelProbeUpdated((probe) => {
        if (mounted) {
          liveEventRef.current.probe = true;
          setLastTunnelProbe(probe);
        }
      }),
      window.windGuide.onUpdaterStatus((nextUpdater) => {
        if (mounted) {
          liveEventRef.current.updater = true;
          setUpdater(nextUpdater);
        }
      })
    );

    void window.windGuide
      .bootstrap()
      .then((data) => {
        if (!mounted) return;
        setSettings(data.settings);
        if (!liveEventRef.current.carrier) setCarrier(data.carrier);
        if (!liveEventRef.current.status) setVpnStatus(data.vpnStatus);
        setLocations(data.locations);
        if (!liveEventRef.current.history) {
          setHistory(data.history);
          setProLockedCities(data.proLockedCities);
          setRecommendation(data.recommendation);
        }
        if (!liveEventRef.current.benchmark) setBenchmark(data.benchmark);
        setLogs((prev) => {
          const byId = new Map<string, DiagnosticLogEntry>();
          for (const item of [...data.logs, ...prev]) {
            byId.set(item.id, item);
          }
          return Array.from(byId.values()).slice(-350);
        });
        if (!liveEventRef.current.probe) setLastTunnelProbe(data.lastTunnelProbe);
        if (!liveEventRef.current.updater) setUpdater(data.updater);
      })
      .catch((err) => {
        if (mounted) {
          pushToast('error', `خطا در راه‌اندازی اولیه: ${(err as Error).message}`);
        }
      })
      .finally(() => {
        if (mounted) setBootstrapping(false);
      });

    return () => {
      mounted = false;
      unsubs.forEach((fn) => fn());
    };
  }, [pushToast]);

  const handleUpdateSettings = useCallback(
    async (partial: Partial<AppSettings>) => {
      if (!window.windGuide) return;
      try {
        const updated = await window.windGuide.updateSettings(partial);
        setSettings({ ...updated });
      } catch (err) {
        pushToast('error', `خطا در ذخیره تنظیمات: ${(err as Error).message}`);
      }
    },
    [pushToast]
  );

  const handleToggleTheme = useCallback(() => {
    void handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' });
  }, [handleUpdateSettings, settings.theme]);

  const handleRedetectCarrier = useCallback(async () => {
    if (!window.windGuide) return;
    setDetectingCarrier(true);
    try {
      const next = await window.windGuide.detectCarrier(true);
      setCarrier(next);
      if (next.vpnGuardActive) {
        pushToast(
          'info',
          next.vpnGuardMessage || 'VPN یا پروکسی فعال است؛ برای تشخیص دقیق اپراتور ابتدا آن را قطع کنید.'
        );
      } else if (next.error) {
        pushToast('warn', next.error);
      } else {
        pushToast('success', `شبکه شناسایی شد: ${next.carrierNameFa}`);
      }
    } catch (err) {
      pushToast('error', `خطا در تشخیص شبکه: ${(err as Error).message}`);
    } finally {
      setDetectingCarrier(false);
    }
  }, [pushToast]);

  const handleRefreshLocations = useCallback(async () => {
    if (!window.windGuide) return;
    setRefreshingLocations(true);
    try {
      const next = await window.windGuide.getLocations(true);
      setLocations(next);
      if (next.supported) {
        pushToast(
          'success',
          `لیست زنده Windscribe بروزرسانی شد (${next.locations.length} دیتاسنتر در ${next.cities.length} شهر).`
        );
      } else {
        pushToast(
          'warn',
          next.warningMessageFa || 'لیست زنده از CLI دریافت نشد؛ کاتالوگ پایه ۵ کشور فعال است.'
        );
      }
    } catch (err) {
      pushToast('error', `خطا در بروزرسانی لیست سرورها: ${(err as Error).message}`);
    } finally {
      setRefreshingLocations(false);
    }
  }, [pushToast]);

  const handleRetryStatus = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const next = await window.windGuide.getStatus();
      setVpnStatus(next);
    } catch (err) {
      pushToast('error', `خطا در بررسی وضعیت Windscribe: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleSelectManualCarrier = useCallback(
    async (carrierId: CarrierId | null) => {
      if (!window.windGuide) return;
      try {
        const next = await window.windGuide.setManualCarrier(carrierId);
        setCarrier(next);
        const rec = await window.windGuide.getRecommendation(next.carrierId);
        setRecommendation(rec);
      } catch (err) {
        pushToast('error', `خطا در تغییر اپراتور: ${(err as Error).message}`);
      }
    },
    [pushToast]
  );

  const handleConnect = useCallback(
    async (
      city: string,
      protocol: WindscribeProtocol,
      port: number,
      options?: { connectTarget?: string; nickname?: string; isStatic?: boolean }
    ) => {
      if (!window.windGuide) return;
      setConnectingAction(true);
      setConnectingCity(city);
      setActiveTab('dashboard');
      const label = options?.nickname ? `${city} (${options.nickname})` : city;
      try {
        const res = await window.windGuide.connect(city, protocol, port, options);
        setVpnStatus(res.status);
        if (res.tunnelProbe) setLastTunnelProbe(res.tunnelProbe);
        if (res.ok) {
          const actualProto = res.status.protocol || protocol;
          const actualPort = res.status.port ?? port;
          pushToast(
            'success',
            `متصل به ${res.status.city || label} (${actualProto}:${actualPort})${res.tunnelProbe?.avgLatencyMs ? ` — پینگ ${res.tunnelProbe.avgLatencyMs}ms` : ''}`
          );
        } else if (res.proLocked) {
          pushToast('warn', res.errorFa || `سرور ${label} نیازمند اشتراک Pro است.`);
        } else {
          pushToast('error', res.errorFa || `اتصال به ${label} ناموفق بود.`);
        }
      } catch (err) {
        pushToast('error', `خطا در اتصال به ${label}: ${(err as Error).message}`);
      } finally {
        setConnectingAction(false);
        setConnectingCity('');
      }
    },
    [pushToast]
  );

  const handleDisconnect = useCallback(async () => {
    if (!window.windGuide) return;
    setConnectingAction(true);
    try {
      const st = await window.windGuide.disconnect();
      setVpnStatus(st);
      setLastTunnelProbe(null);
      pushToast('info', 'اتصال Windscribe VPN قطع شد.');
    } catch (err) {
      pushToast('error', `خطا در قطع اتصال VPN: ${(err as Error).message}`);
    } finally {
      setConnectingAction(false);
    }
  }, [pushToast]);

  const handleLaunchWindscribe = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const res = await window.windGuide.launchWindscribeApp();
      pushToast(res.ok ? 'info' : 'warn', res.messageFa);
    } catch (err) {
      pushToast('error', `خطا در باز کردن Windscribe: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleStartBenchmark = useCallback(
    async (mode: BenchmarkMode, countryScope: CountryFilterId = 'all') => {
      if (!window.windGuide) return;
      setActiveTab('dashboard');
      pushToast('info', `اسکن هوشمند (${mode === 'quick' ? 'سریع' : 'عمیق'}) آغاز شد...`);
      try {
        const finalProgress = await window.windGuide.startBenchmark(mode, countryScope);
        setBenchmark(finalProgress);
        if (!finalProgress.active && finalProgress.winner) {
          const reconnectFailed =
            finalProgress.phaseTextFa.includes('انجام نشد') ||
            finalProgress.phaseTextFa.includes('لغو گردید');
          if (reconnectFailed) {
            pushToast('warn', finalProgress.phaseTextFa);
          } else if (finalProgress.stoppedByUserChoice) {
            pushToast(
              'success',
              `اسکن متوقف شد — متصل به ${finalProgress.winner.city} باقی ماندید (${finalProgress.winner.avgLatencyMs}ms)`
            );
          } else {
            pushToast(
              'success',
              `بهترین سرور یافت شد: ${finalProgress.winner.city} (${finalProgress.winner.avgLatencyMs}ms)`
            );
          }
        }
      } catch (err) {
        pushToast('error', `خطا در اجرای اسکن هوشمند: ${(err as Error).message}`);
      }
    },
    [pushToast]
  );

  const handleCancelBenchmark = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      await window.windGuide.cancelBenchmark();
    } catch {
      // ignore cancel race
    }
  }, []);

  const handleRespondBenchmark = useCallback(
    async (action: 'continue' | 'stop') => {
      if (!window.windGuide) return;
      try {
        await window.windGuide.respondBenchmark(action);
      } catch (err) {
        pushToast('error', `خطا در ارسال پاسخ: ${(err as Error).message}`);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (!benchmark?.pausedForConfirmation || !benchmark.pausedCandidate) return;
    keepConnectedBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void handleRespondBenchmark('stop');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [benchmark?.pausedForConfirmation, benchmark?.pausedCandidate, handleRespondBenchmark]);

  const handleProbeTunnel = useCallback(async () => {
    if (!window.windGuide) return;
    setProbingTunnel(true);
    try {
      const probe = await window.windGuide.probeTunnel();
      setLastTunnelProbe(probe);
      if (probe.ok) {
        pushToast('success', `عبور ترافیک تایید شد — میانگین پینگ: ${probe.avgLatencyMs}ms`);
      } else {
        pushToast('error', 'تست عبور ترافیک ناموفق بود (احتمال قطعی تونل).');
      }
    } catch (err) {
      pushToast('error', `خطا در تست تونل: ${(err as Error).message}`);
    } finally {
      setProbingTunnel(false);
    }
  }, [pushToast]);

  const handleRotateIp = useCallback(async () => {
    if (!window.windGuide) return;
    setIpActionBusy('rotate');
    try {
      const res = await window.windGuide.rotateIp();
      if (res.status === 'ok') {
        pushToast('success', res.messageFa);
      } else if (res.status === 'already_in_progress') {
        pushToast('info', res.messageFa);
      } else if (res.status === 'pro_required') {
        pushToast('warn', res.messageFa);
      } else {
        pushToast('error', res.messageFa);
      }
    } catch (err) {
      pushToast('error', `خطا در تعویض آی‌پی: ${(err as Error).message}`);
    } finally {
      setIpActionBusy(null);
    }
  }, [pushToast]);

  const handleFavoriteIp = useCallback(async () => {
    if (!window.windGuide) return;
    setIpActionBusy('fav');
    try {
      const res = await window.windGuide.favoriteIp();
      if (res.status === 'ok') {
        pushToast('success', res.messageFa);
      } else if (res.status === 'already_in_progress') {
        pushToast('info', res.messageFa);
      } else if (res.status === 'pro_required') {
        pushToast('warn', res.messageFa);
      } else {
        pushToast('error', res.messageFa);
      }
    } catch (err) {
      pushToast('error', `خطا در ذخیره آی‌پی: ${(err as Error).message}`);
    } finally {
      setIpActionBusy(null);
    }
  }, [pushToast]);

  const handleSubmitFeedback = useCallback(
    async (positive: boolean) => {
      if (!window.windGuide) return;
      const city = vpnStatus.city.trim();
      if (!city) {
        pushToast('warn', 'نام سرور فعال هنوز مشخص نیست؛ چند لحظه بعد دوباره امتحان کنید.');
        return;
      }
      try {
        const protocol = (
          ['wireguard', 'ikev2', 'udp', 'tcp', 'stealth', 'wstunnel'].includes(
            vpnStatus.protocol.toLowerCase()
          )
            ? vpnStatus.protocol.toLowerCase()
            : recommendation.protocol
        ) as WindscribeProtocol;
        const port = vpnStatus.port ?? recommendation.port;

        const res = await window.windGuide.submitFeedback({
          carrierId: carrier.carrierId,
          city,
          nickname: vpnStatus.nickname?.trim() || undefined,
          protocol,
          port,
          assignedIp: vpnStatus.assignedIp,
          positive,
        });
        setHistory(res.history);
        setRecommendation(res.recommendation);
        pushToast(
          positive ? 'success' : 'info',
          positive
            ? `بازخورد مثبت برای ${city} ثبت شد و امتیاز پایداری ارتقا یافت.`
            : `بازخورد منفی برای ${city} ثبت شد تا در اولویت‌بندی بعدی لحاظ شود.`
        );
      } catch (err) {
        pushToast('error', `خطا در ثبت بازخورد: ${(err as Error).message}`);
      }
    },
    [carrier.carrierId, pushToast, recommendation, vpnStatus]
  );

  const handleToggleGuiTip = useCallback(
    (tipKey: string, checked: boolean) => {
      void handleUpdateSettings({
        checkedGuiTips: {
          ...settings.checkedGuiTips,
          [tipKey]: checked,
        },
      });
    },
    [handleUpdateSettings, settings.checkedGuiTips]
  );

  const handleCopyText = useCallback(
    (text: string, label: string) => {
      void navigator.clipboard.writeText(text).then(
        () => pushToast('success', `${label} در حافظه کپی شد.`),
        () => pushToast('error', 'امکان کپی در کلیپ‌بورد وجود نداشت.')
      );
    },
    [pushToast]
  );

  const handleDeleteRecord = useCallback(
    async (id: string) => {
      if (!window.windGuide) return;
      try {
        const next = await window.windGuide.deleteHistoryRecord(id);
        setHistory(next);
        pushToast('info', 'رکورد از تاریخچه حذف شد.');
      } catch (err) {
        pushToast('error', `خطا در حذف رکورد: ${(err as Error).message}`);
      }
    },
    [pushToast]
  );

  const handleClearProLocked = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const next = await window.windGuide.clearProLockedCities();
      setProLockedCities(next);
      pushToast('info', 'لیست سرورهای Pro قفل‌شده پاکسازی شد.');
    } catch (err) {
      pushToast('error', `خطا در پاکسازی لیست Pro: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleExportHistory = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const res = await window.windGuide.exportHistory();
      pushToast(res.ok ? 'success' : res.messageFa === 'ذخیره‌سازی لغو شد.' ? 'info' : 'warn', res.messageFa);
    } catch (err) {
      pushToast('error', `خطا در خروجی گرفتن: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleImportHistory = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const res = await window.windGuide.importHistory();
      if (res.ok && res.history) {
        setHistory(res.history);
      }
      const isCancelled = !res.ok && res.messageFa === 'عملیات لغو شد.';
      pushToast(res.ok ? 'success' : isCancelled ? 'info' : 'error', res.messageFa);
    } catch (err) {
      pushToast('error', `خطا در بازیابی تاریخچه: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleResetHistory = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const next = await window.windGuide.resetHistory();
      setHistory(next);
      setProLockedCities([]);
      pushToast('info', 'تمام تاریخچه شخصی بازنشانی شد.');
    } catch (err) {
      pushToast('error', `خطا در بازنشانی تاریخچه: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleClearLogs = useCallback(async () => {
    if (!window.windGuide) return;
    await window.windGuide.clearLogs();
    setLogs([]);
  }, []);

  const handleCheckUpdates = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const next = await window.windGuide.checkForUpdates();
      setUpdater(next);
      if (next.phase === 'up_to_date') {
        pushToast('success', next.messageFa || 'برنامه به‌روز است.');
      } else if (next.phase === 'available' && next.updateInfo) {
        pushToast('info', `نسخه جدید v${next.updateInfo.version} یافت شد و آماده دانلود است.`);
      } else if (next.phase === 'downloaded' && next.updateInfo) {
        pushToast('success', `نسخه v${next.updateInfo.version} دانلود شده و آماده نصب است.`);
      } else if (next.phase === 'error' && next.messageFa) {
        pushToast('warn', next.messageFa);
      }
    } catch (err) {
      pushToast('error', `خطا در بررسی آپدیت: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleDownloadUpdate = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const next = await window.windGuide.downloadUpdate();
      setUpdater(next);
      if (next.phase === 'downloaded') {
        pushToast('success', next.messageFa || 'دانلود آپدیت تکمیل شد و آماده نصب است.');
      } else if (next.phase === 'error' && next.messageFa) {
        pushToast('error', next.messageFa);
      }
    } catch (err) {
      pushToast('error', `خطا در دانلود آپدیت: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleCancelUpdateDownload = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const next = await window.windGuide.cancelUpdateDownload();
      setUpdater(next);
      pushToast('info', 'دانلود آپدیت متوقف شد.');
    } catch {
      // ignore
    }
  }, [pushToast]);

  const handleInstallUpdate = useCallback(async () => {
    if (!window.windGuide) return;
    try {
      const res = await window.windGuide.installUpdate();
      pushToast(res.ok ? 'success' : 'error', res.messageFa);
    } catch (err) {
      pushToast('error', `خطا در نصب آپدیت: ${(err as Error).message}`);
    }
  }, [pushToast]);

  const handleRevealDownloadedUpdate = useCallback(async () => {
    if (!window.windGuide) return;
    await window.windGuide.revealDownloadedUpdate();
  }, []);

  const handleSaveUpdateToken = useCallback(
    async (token: string | null) => {
      if (!window.windGuide) return;
      try {
        const next = await window.windGuide.setUpdateToken(token);
        setUpdater(next);
        pushToast(token ? 'success' : 'info', next.messageFa || 'تنظیمات توکن بروزرسانی شد.');
      } catch (err) {
        pushToast('error', `خطا در ذخیره توکن: ${(err as Error).message}`);
      }
    },
    [pushToast]
  );

  const handleOpenExternalUrl = useCallback(async (url: string) => {
    if (!window.windGuide) return;
    await window.windGuide.openExternalUrl(url);
  }, []);

  const cliReady = vpnStatus.cliInstalled && vpnStatus.loggedIn && vpnStatus.issue === 'none';

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    dot?: boolean;
  }> = [
    { id: 'dashboard', label: 'خانه', icon: LayoutDashboard },
    { id: 'servers', label: 'سرورها', icon: Globe },
    { id: 'rankings', label: 'تاریخچه', icon: BarChart3 },
    { id: 'diagnostics', label: 'گزارش', icon: Terminal },
    {
      id: 'settings',
      label: 'تنظیمات',
      icon: Settings,
      dot: updater.phase === 'available' || updater.phase === 'downloaded',
    },
  ];

  return (
    <div className="h-screen w-screen flex flex-col bg-[#F6F8FB] text-slate-900 dark:bg-[#0A0F1A] dark:text-slate-100 overflow-hidden">
      <Titlebar
        theme={settings.theme}
        onToggleTheme={handleToggleTheme}
        carrier={carrier}
        vpnStatus={vpnStatus}
        benchmarkActive={Boolean(benchmark?.active)}
        updater={updater}
        onOpenUpdates={() => setActiveTab('settings')}
        onWindowAction={(action) => void window.windGuide?.windowAction(action)}
      />

      {/* Centered Floating Segmented Navigation */}
      <nav aria-label="ناوبری اصلی" className="shrink-0 px-4 pt-2 pb-1">
        <div className="max-w-4xl mx-auto flex items-center justify-center">
          <div className="inline-flex items-center gap-1 rounded-2xl bg-slate-200/60 dark:bg-white/[0.05] p-1 border border-slate-200/80 dark:border-white/[0.06] overflow-x-auto max-w-full">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`nav-tab-${item.id}`}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`relative inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E293B] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  {item.dot && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-emerald-500"
                      title="نسخه جدید آماده است"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto px-4 pt-4">
        <div className="max-w-4xl mx-auto h-full">
          {bootstrapping ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-7 h-7 animate-spin text-[#2563EB]" />
              <p className="text-xs font-medium">در حال بررسی وضعیت Windscribe CLI و تشخیص شبکه...</p>
            </div>
          ) : bridgeMissing ? (
            <div className="fluent-card p-6 max-w-lg mx-auto mt-12 text-center space-y-2">
              <h2 className="text-sm font-bold text-rose-600 dark:text-rose-400">
                محیط اجرایی Electron در دسترس نیست
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                WindGuide یک برنامه دسکتاپ Windows 11 است و برای ارتباط مستقیم با{' '}
                <code className="font-mono-ltr">windscribe-cli.exe</code> باید از طریق Electron اجرا
                شود (<code className="font-mono-ltr">npm run dev</code>).
              </p>
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardTab
                  carrier={carrier}
                  vpnStatus={vpnStatus}
                  locations={locations}
                  history={history}
                  proLockedCities={proLockedCities}
                  recommendation={recommendation}
                  benchmark={benchmark}
                  settings={settings}
                  lastTunnelProbe={lastTunnelProbe}
                  updater={updater}
                  detectingCarrier={detectingCarrier}
                  connectingAction={connectingAction}
                  connectingCity={connectingCity}
                  probingTunnel={probingTunnel}
                  ipActionBusy={ipActionBusy}
                  onRedetectCarrier={() => void handleRedetectCarrier()}
                  onSelectManualCarrier={(cid) => void handleSelectManualCarrier(cid)}
                  onConnect={(city, proto, port, opts) => void handleConnect(city, proto, port, opts)}
                  onDisconnect={() => void handleDisconnect()}
                  onStartBenchmark={(mode, scope) => void handleStartBenchmark(mode, scope)}
                  onCancelBenchmark={() => void handleCancelBenchmark()}
                  onRespondBenchmark={(action) => void handleRespondBenchmark(action)}
                  onProbeTunnel={() => void handleProbeTunnel()}
                  onRotateIp={() => void handleRotateIp()}
                  onFavoriteIp={() => void handleFavoriteIp()}
                  onSubmitFeedback={(positive) => void handleSubmitFeedback(positive)}
                  onToggleGuiTip={handleToggleGuiTip}
                  onCopyText={handleCopyText}
                  onOpenSettings={() => setActiveTab('settings')}
                  onOpenServers={() => setActiveTab('servers')}
                  onLaunchWindscribe={() => void handleLaunchWindscribe()}
                  onRetryStatus={() => void handleRetryStatus()}
                  onOpenExternal={(url) => void handleOpenExternalUrl(url)}
                  onDownloadUpdate={() => void handleDownloadUpdate()}
                  onCancelUpdateDownload={() => void handleCancelUpdateDownload()}
                  onInstallUpdate={() => void handleInstallUpdate()}
                />
              )}

              {activeTab === 'servers' && (
                <ServersTab
                  activeCarrierId={carrier.carrierId}
                  locations={locations}
                  history={history}
                  proLockedCities={proLockedCities}
                  cliReady={cliReady}
                  busy={connectingAction || Boolean(benchmark?.active)}
                  refreshingLocations={refreshingLocations}
                  onRefreshLocations={() => void handleRefreshLocations()}
                  onConnect={(city, proto, port, opts) => void handleConnect(city, proto, port, opts)}
                  onScanCountry={(mode, scope) => void handleStartBenchmark(mode, scope)}
                  onCopyText={handleCopyText}
                />
              )}

              {activeTab === 'rankings' && (
                <RankingsTab
                  activeCarrierId={carrier.carrierId}
                  history={history}
                  locations={locations.locations}
                  proLockedCities={proLockedCities}
                  cliReady={cliReady}
                  busy={connectingAction || Boolean(benchmark?.active)}
                  onConnect={(city, proto, port, opts) => void handleConnect(city, proto, port, opts)}
                  onDeleteRecord={(id) => void handleDeleteRecord(id)}
                  onClearProLocked={() => void handleClearProLocked()}
                  onCopyText={handleCopyText}
                  onGoToDashboard={() => setActiveTab('dashboard')}
                />
              )}

              {activeTab === 'diagnostics' && (
                <DiagnosticsTab
                  logs={logs}
                  onClearLogs={() => void handleClearLogs()}
                  onCopyLogs={(text) => handleCopyText(text, 'لاگ‌های تشخیصی')}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsTab
                  settings={settings}
                  updater={updater}
                  onUpdateSettings={handleUpdateSettings}
                  onPickCliPath={() => window.windGuide.pickCliPath()}
                  onTestCli={(p) => window.windGuide.testCliConnection(p)}
                  onFetchPorts={(proto) => window.windGuide.getPorts(proto)}
                  onExportHistory={handleExportHistory}
                  onImportHistory={handleImportHistory}
                  onResetHistory={handleResetHistory}
                  onCheckUpdates={handleCheckUpdates}
                  onDownloadUpdate={handleDownloadUpdate}
                  onCancelUpdateDownload={handleCancelUpdateDownload}
                  onInstallUpdate={handleInstallUpdate}
                  onRevealDownloadedUpdate={handleRevealDownloadedUpdate}
                  onSaveUpdateToken={handleSaveUpdateToken}
                  onOpenExternalUrl={handleOpenExternalUrl}
                />
              )}
            </>
          )}
        </div>
      </main>

      {benchmark?.pausedForConfirmation && benchmark.pausedCandidate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-fade-slide"
          role="dialog"
          aria-modal="true"
          aria-labelledby="scan-confirm-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-emerald-500/35 bg-white dark:bg-[#111827] shadow-2xl p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2
                  id="scan-confirm-title"
                  className="text-base font-bold text-slate-900 dark:text-white"
                >
                  متصل هستی! آی‌پی سالم و پایدار پیدا شد
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  اسکن موقتاً متوقف شد و الان به این سرور متصل هستی. می‌خواهی اسکن را برای بررسی{' '}
                  <span className="font-bold text-slate-700 dark:text-slate-200">
                    {benchmark.remainingCount ?? 0} سرور دیگر
                  </span>{' '}
                  ادامه دهی یا همین‌جا متصل بمانی؟
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="fluent-subcard px-3 py-2">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">سرور / دیتاسنتر</div>
                <div className="font-mono-ltr text-right font-bold text-slate-900 dark:text-white truncate mt-0.5">
                  {benchmark.pausedCandidate.city}
                  {benchmark.pausedCandidate.nickname
                    ? ` (${benchmark.pausedCandidate.nickname})`
                    : ''}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  {getCountryLabelFa(benchmark.pausedCandidate.country)}
                </div>
              </div>

              <div className="fluent-subcard px-3 py-2">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">پروتکل و پورت</div>
                <div className="font-mono-ltr text-right font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                  {formatProtocolLabel(
                    (benchmark.pausedCandidate.actualProtocol ||
                      benchmark.pausedCandidate.protocol) as WindscribeProtocol
                  )}{' '}
                  :{' '}
                  {benchmark.pausedCandidate.actualPort && benchmark.pausedCandidate.actualPort > 0
                    ? benchmark.pausedCandidate.actualPort
                    : benchmark.pausedCandidate.port}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  <span className="font-mono-ltr">
                    {benchmark.pausedCandidate.probesPassed}/{benchmark.pausedCandidate.probesTotal}
                  </span>{' '}
                  تست موفق
                </div>
              </div>

              <div className="fluent-subcard px-3 py-2">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">آی‌پی دریافتی</div>
                <div className="font-mono-ltr text-right font-bold text-slate-900 dark:text-white truncate mt-0.5">
                  {benchmark.pausedCandidate.assignedIp || '—'}
                </div>
              </div>

              <div className="fluent-subcard px-3 py-2">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">پینگ / کیفیت</div>
                <div className="font-mono-ltr text-right font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {benchmark.pausedCandidate.avgLatencyMs !== null
                    ? `${benchmark.pausedCandidate.avgLatencyMs} ms`
                    : '—'}
                  {benchmark.pausedCandidate.jitterMs !== null &&
                    benchmark.pausedCandidate.jitterMs !== undefined && (
                      <span className="text-[10px] font-normal opacity-80">
                        {' '}
                        ±{benchmark.pausedCandidate.jitterMs}
                      </span>
                    )}
                </div>
                <div className="flex items-center justify-start gap-1.5 text-[10px] mt-0.5">
                  {benchmark.pausedCandidate.throughputMbps !== null &&
                    benchmark.pausedCandidate.throughputMbps !== undefined && (
                      <span className="font-mono-ltr text-blue-600 dark:text-blue-400 font-semibold">
                        {benchmark.pausedCandidate.throughputMbps} Mbps
                      </span>
                    )}
                  {benchmark.pausedCandidate.qualityScore !== undefined && (
                    <span className="text-slate-500 dark:text-slate-400">
                      کیفیت {benchmark.pausedCandidate.qualityScore}/100
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-start gap-2.5 pt-1">
              <button
                ref={keepConnectedBtnRef}
                id="btn-scan-keep-connected"
                type="button"
                onClick={() => void handleRespondBenchmark('stop')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 text-xs font-semibold transition-colors shadow-sm"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>نه، همین‌جا متصل بمان</span>
              </button>

              <button
                id="btn-scan-continue"
                type="button"
                onClick={() => void handleRespondBenchmark('continue')}
                className="flex-1 fluent-btn-primary justify-center rounded-xl px-4 py-2.5 text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                <span>بله، ادامه اسکن</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
