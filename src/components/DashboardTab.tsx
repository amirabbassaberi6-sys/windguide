import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Globe,
  Loader2,
  Lock,
  Play,
  Power,
  Radar,
  RefreshCw,
  RotateCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Star,
  ThumbsDown,
  ThumbsUp,
  Wifi,
} from 'lucide-react';
import {
  ALL_PROTOCOLS,
  CARRIER_ORDER,
  CARRIER_PRESETS,
  DEFAULT_PROTOCOL_PORTS,
  formatProtocolLabel,
} from '@shared/presets';
import { getBestRecommendationForScope } from '@shared/scoring';
import { computeScanLocationPreview, getCountryLabelFa } from '@shared/serverCatalog';
import {
  AppSettings,
  BenchmarkCandidateStatus,
  BenchmarkMode,
  BenchmarkProgress,
  CarrierDetectionResult,
  CarrierId,
  CountryFilterId,
  LocationsResult,
  ScoredRecommendation,
  ServerHistoryRecord,
  TunnelProbeResult,
  UpdaterStatus,
  WindscribeProtocol,
  WindscribeStatus,
} from '@shared/types';

interface DashboardTabProps {
  carrier: CarrierDetectionResult;
  vpnStatus: WindscribeStatus;
  locations: LocationsResult;
  history: ServerHistoryRecord[];
  proLockedCities: string[];
  recommendation: ScoredRecommendation;
  benchmark: BenchmarkProgress | null;
  settings: AppSettings;
  lastTunnelProbe: TunnelProbeResult | null;
  updater: UpdaterStatus;
  detectingCarrier: boolean;
  connectingAction: boolean;
  connectingCity: string;
  probingTunnel: boolean;
  ipActionBusy: 'rotate' | 'fav' | null;
  onRedetectCarrier: () => void;
  onSelectManualCarrier: (carrierId: CarrierId | null) => void;
  onConnect: (
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    options?: { connectTarget?: string; nickname?: string; isStatic?: boolean }
  ) => void;
  onDisconnect: () => void;
  onStartBenchmark: (mode: BenchmarkMode, countryScope?: CountryFilterId) => void;
  onCancelBenchmark: () => void;
  onRespondBenchmark: (action: 'continue' | 'stop') => void;
  onProbeTunnel: () => void;
  onRotateIp: () => void;
  onFavoriteIp: () => void;
  onSubmitFeedback: (positive: boolean) => void;
  onToggleGuiTip: (tipKey: string, checked: boolean) => void;
  onCopyText: (text: string, label: string) => void;
  onOpenSettings: () => void;
  onOpenServers: () => void;
  onLaunchWindscribe: () => void;
  onRetryStatus: () => void;
  onOpenExternal: (url: string) => void;
  onDownloadUpdate: () => void;
  onCancelUpdateDownload: () => void;
  onInstallUpdate: () => void;
}

function getFriendlyQualityLabel(score: number): string {
  if (score >= 82) return 'عالی';
  if (score >= 60) return 'خوب';
  if (score >= 40) return 'متوسط';
  return 'ناپایدار';
}

function renderCandidateBadge(status: BenchmarkCandidateStatus) {
  switch (status) {
    case 'queued':
      return (
        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-slate-400">
          در صف
        </span>
      );
    case 'disconnecting':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">
          <Loader2 className="w-3 h-3 animate-spin" />
          آماده‌سازی
        </span>
      );
    case 'connecting':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
          <Loader2 className="w-3 h-3 animate-spin" />
          اتصال...
        </span>
      );
    case 'verifying_tunnel':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400">
          <Loader2 className="w-3 h-3 animate-spin" />
          تست اینترنت
        </span>
      );
    case 'passed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
          <CheckCircle2 className="w-3 h-3" />
          سالم
        </span>
      );
    case 'pro_locked':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
          <Lock className="w-3 h-3" />
          نسخه Pro
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-slate-400">
          رد شد
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400">
          ناموفق
        </span>
      );
  }
}

export const DashboardTab: React.FC<DashboardTabProps> = ({
  carrier,
  vpnStatus,
  locations,
  history,
  proLockedCities,
  recommendation,
  benchmark,
  settings,
  lastTunnelProbe,
  updater,
  detectingCarrier,
  connectingAction,
  connectingCity,
  probingTunnel,
  ipActionBusy,
  onRedetectCarrier,
  onSelectManualCarrier,
  onConnect,
  onDisconnect,
  onStartBenchmark,
  onCancelBenchmark,
  onRespondBenchmark,
  onProbeTunnel,
  onRotateIp,
  onFavoriteIp,
  onSubmitFeedback,
  onToggleGuiTip,
  onCopyText,
  onOpenSettings,
  onOpenServers,
  onLaunchWindscribe,
  onRetryStatus,
  onOpenExternal,
  onDownloadUpdate,
  onCancelUpdateDownload,
  onInstallUpdate,
}) => {
  const [scanMode, setScanMode] = useState<BenchmarkMode>('quick');
  const [scanCountry, setScanCountry] = useState<CountryFilterId>('all');
  const [carrierDrawerOpen, setCarrierDrawerOpen] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [extrasTab, setExtrasTab] = useState<'guide' | 'manual'>('guide');
  const [customTargetId, setCustomTargetId] = useState('');
  const [customProto, setCustomProto] = useState<WindscribeProtocol>('wireguard');
  const [customPort, setCustomPort] = useState<number>(443);

  const isConnected =
    vpnStatus.state === 'connected' || vpnStatus.state === 'connected_unverified';
  const isDisconnecting = vpnStatus.state === 'disconnecting';
  const isConnecting = vpnStatus.state === 'connecting' || connectingAction;
  const isScanning = Boolean(benchmark?.active);
  const isPausedConfirm = Boolean(benchmark?.pausedForConfirmation);
  const cliReady =
    vpnStatus.cliInstalled && vpnStatus.loggedIn && vpnStatus.issue === 'none';
  const hasConnectedWarning =
    isConnected &&
    (vpnStatus.unverifiedTunnel ||
      vpnStatus.networkDisruptionWarning ||
      (lastTunnelProbe !== null && !lastTunnelProbe.ok));

  const preset = CARRIER_PRESETS[carrier.carrierId];
  const checkedCount = useMemo(() => {
    return preset.guiTips.filter(
      (tip) => settings.checkedGuiTips[`${carrier.carrierId}:${tip.id}`]
    ).length;
  }, [preset.guiTips, settings.checkedGuiTips, carrier.carrierId]);

  const selectableLocations = useMemo(() => {
    if (locations.locations.length > 0) {
      return locations.locations.filter((l) => !l.isDisabled);
    }
    const fallbackCities =
      settings.carrierProfiles[carrier.carrierId]?.candidateCities ?? preset.candidateCities;
    return fallbackCities.map((c) => ({
      id: c.toLowerCase(),
      region: '',
      city: c,
      nickname: '',
      connectTarget: c,
      country: 'other' as const,
      isProOnly: false,
      isDisabled: false,
      is10Gbps: false,
      rawLine: c,
    }));
  }, [locations.locations, settings.carrierProfiles, carrier.carrierId, preset.candidateCities]);

  const availablePortsForCustomProto = DEFAULT_PROTOCOL_PORTS[customProto] ?? [443];

  const quickPreview = useMemo(
    () =>
      computeScanLocationPreview(
        locations.locations,
        proLockedCities,
        'quick',
        scanCountry,
        settings.quickScanCount
      ),
    [locations.locations, proLockedCities, scanCountry, settings.quickScanCount]
  );

  const deepPreview = useMemo(
    () =>
      computeScanLocationPreview(
        locations.locations,
        proLockedCities,
        'deep',
        scanCountry,
        settings.quickScanCount
      ),
    [locations.locations, proLockedCities, scanCountry, settings.quickScanCount]
  );

  const activeScanPreview = scanMode === 'quick' ? quickPreview : deepPreview;

  const progressPct = useMemo(() => {
    if (!benchmark || benchmark.total <= 0) return 0;
    let units = 0;
    for (const c of benchmark.candidates) {
      switch (c.status) {
        case 'passed':
        case 'failed':
        case 'pro_locked':
        case 'cancelled':
          units += 1;
          break;
        case 'verifying_tunnel':
          units += 0.78;
          break;
        case 'connecting':
          units += 0.45;
          break;
        case 'disconnecting':
          units += 0.15;
          break;
        default:
          break;
      }
    }
    return Math.min(100, Math.round((units / benchmark.total) * 100));
  }, [benchmark]);

  const CarrierIcon = carrier.carrierId === 'other' ? Wifi : Smartphone;

  const showUpdateBanner =
    updater.updateInfo &&
    (updater.phase === 'available' ||
      updater.phase === 'downloading' ||
      updater.phase === 'downloaded' ||
      updater.phase === 'installing');

  const activeTarget = useMemo(
    () =>
      getBestRecommendationForScope(
        carrier.carrierId,
        scanCountry,
        recommendation,
        locations.locations,
        history,
        settings,
        proLockedCities
      ),
    [
      carrier.carrierId,
      scanCountry,
      recommendation,
      locations.locations,
      history,
      settings,
      proLockedCities,
    ]
  );

  const activeCustomLoc =
    selectableLocations.find((l) => l.id === customTargetId) ??
    selectableLocations.find(
      (l) => l.connectTarget.toLowerCase() === activeTarget.connectTarget.toLowerCase()
    ) ??
    selectableLocations.find((l) => l.city.toLowerCase() === activeTarget.city.toLowerCase()) ??
    selectableLocations[0];

  const selectedScopeLabel =
    scanCountry === 'all'
      ? ''
      : scanCountry === 'top5'
        ? '۵ کشور'
        : getCountryLabelFa(scanCountry);

  const scanningScopeLabel = benchmark
    ? benchmark.countryScope === 'all'
      ? ''
      : benchmark.countryScope === 'top5'
        ? '۵ کشور'
        : getCountryLabelFa(benchmark.countryScope)
    : selectedScopeLabel;

  const hasValidTarget = Boolean(activeTarget.city && activeTarget.connectTarget);

  const handleOrbClick = () => {
    if (isScanning && !isPausedConfirm) {
      onCancelBenchmark();
      return;
    }
    if (isConnected) {
      onDisconnect();
      return;
    }
    if (!cliReady || isConnecting || isDisconnecting || !hasValidTarget) return;
    onConnect(activeTarget.city, activeTarget.protocol, activeTarget.port, {
      connectTarget: activeTarget.connectTarget,
      nickname: activeTarget.nickname,
    });
  };

  // Orb visual states: active scanning (not paused) takes precedence over connected so user sees stop control clearly
  const showScanningOrb = isScanning && !isPausedConfirm;
  const orbBusy = showScanningOrb || isConnecting || isDisconnecting;
  const orbRingColor = orbBusy
    ? 'bg-amber-500/20 dark:bg-amber-500/20'
    : isConnected
      ? hasConnectedWarning
        ? 'bg-amber-500/20 dark:bg-amber-500/25'
        : 'bg-emerald-500/20 dark:bg-emerald-500/25'
      : 'bg-blue-500/15 dark:bg-blue-500/20';

  const orbSurfaceClass = showScanningOrb || isConnecting || isDisconnecting
    ? 'bg-gradient-to-b from-[#F59E0B] to-[#D97706] shadow-orb-busy text-white'
    : isConnected
      ? hasConnectedWarning
        ? 'bg-gradient-to-b from-[#F59E0B] to-[#D97706] shadow-orb-busy text-white hover:from-[#D97706] hover:to-[#B45309]'
        : 'bg-gradient-to-b from-[#10B981] to-[#059669] shadow-orb-connected text-white hover:from-[#059669] hover:to-[#047857]'
      : !cliReady || !hasValidTarget
        ? 'bg-slate-200 text-slate-400 dark:bg-white/[0.08] dark:text-slate-500 cursor-not-allowed'
        : 'bg-gradient-to-b from-[#3B82F6] to-[#1D4ED8] shadow-orb-ready text-white hover:from-[#2563EB] hover:to-[#1E40AF]';

  const activeServerTitle = isConnected
    ? vpnStatus.city || vpnStatus.locationRaw || 'سرور امن'
    : activeTarget.city || (activeTarget.isProOnly ? 'همه سرورها قفل هستند' : 'سروری یافت نشد');

  const activeServerSub = isConnected
    ? vpnStatus.nickname || ''
    : activeTarget.nickname || '';

  return (
    <div className="space-y-3.5 pb-6 animate-fade-slide">
      {/* Slim, calm actionable alerts */}
      {showUpdateBanner && updater.updateInfo && (
        <div className="rounded-2xl border border-blue-500/25 bg-blue-50/80 dark:bg-[#101C33] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-blue-950 dark:text-blue-100">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>
              نسخه جدید <strong>v{updater.updateInfo.version}</strong> آماده است.
              {updater.phase === 'downloading' && updater.downloadProgress && (
                <span className="font-mono-ltr mr-2 text-blue-700 dark:text-blue-300">
                  {updater.downloadProgress.percent}%
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {updater.phase === 'available' && (
              <button
                type="button"
                onClick={onDownloadUpdate}
                className="fluent-btn-primary rounded-full py-1 px-3.5 text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>دانلود</span>
              </button>
            )}
            {updater.phase === 'downloading' && (
              <button
                type="button"
                onClick={onCancelUpdateDownload}
                className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3 py-1 text-xs font-medium"
              >
                لغو
              </button>
            )}
            {updater.phase === 'downloaded' && (
              <button
                type="button"
                onClick={onInstallUpdate}
                className="rounded-full bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1 text-xs font-semibold"
              >
                نصب و راه‌اندازی مجدد
              </button>
            )}
          </div>
        </div>
      )}

      {vpnStatus.issue === 'corrupted_install' && (
        <div className="rounded-2xl border border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-rose-900 dark:text-rose-200 max-w-2xl">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>
              <strong>نصب Windscribe ناقص یا حذف شده است.</strong> فایل{' '}
              <code className="font-mono-ltr">Windscribe.exe</code> پیدا نشد؛ برای جلوگیری از پرش،
              WindGuide متوقف شد.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenExternal('https://windscribe.com/download')}
              className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-xs font-medium"
            >
              دانلود Windscribe رسمی
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-full border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 px-3 py-1 text-xs font-medium"
            >
              تنظیم مسیر
            </button>
          </div>
        </div>
      )}

      {vpnStatus.issue === 'updating' && (
        <div className="rounded-2xl border border-blue-500/25 bg-blue-50 dark:bg-blue-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-blue-900 dark:text-blue-200">
          <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
          <span>
            <strong>آپدیت یا نصب Windscribe در حال اجرا است.</strong> WindGuide موقتاً متوقف شده تا
            نصب بدون تداخل تمام شود.
          </span>
        </div>
      )}

      {vpnStatus.issue === 'app_not_running' && (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200 max-w-2xl">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>برنامه اصلی Windscribe باز نیست.</strong> برای جلوگیری از پرش و اجرای مکرر،
              WindGuide آن را خودکار باز نمی‌کند.
            </span>
          </div>
          <button
            type="button"
            onClick={onLaunchWindscribe}
            className="rounded-full bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-1 text-xs font-medium shrink-0"
          >
            باز کردن Windscribe
          </button>
        </div>
      )}

      {!vpnStatus.cliInstalled && vpnStatus.issue !== 'corrupted_install' && (
        <div className="rounded-2xl border border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-rose-900 dark:text-rose-200">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>
              <strong>Windscribe پیدا نشد.</strong> لطفاً آن را نصب کنید یا مسیرش را در تنظیمات
              بدهید.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenExternal('https://windscribe.com/download')}
              className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-xs font-medium"
            >
              دانلود Windscribe رسمی
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-full border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 px-3 py-1 text-xs font-medium"
            >
              تنظیم مسیر
            </button>
          </div>
        </div>
      )}

      {vpnStatus.cliInstalled && vpnStatus.issue === 'not_logged_in' && (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>ابتدا داخل برنامه Windscribe وارد حساب کاربری خود شوید.</span>
          </div>
          <button
            type="button"
            onClick={onLaunchWindscribe}
            className="rounded-full bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-1 text-xs font-medium shrink-0"
          >
            باز کردن Windscribe
          </button>
        </div>
      )}

      {vpnStatus.cliInstalled && vpnStatus.issue === 'error' && (
        <div className="rounded-2xl border border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-rose-900 dark:text-rose-200 max-w-2xl">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{vpnStatus.issueMessageFa || 'خطا در ارتباط با Windscribe CLI.'}</span>
          </div>
          <button
            type="button"
            onClick={onRetryStatus}
            className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-xs font-medium shrink-0 inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            <span>تلاش مجدد</span>
          </button>
        </div>
      )}

      {carrier.vpnGuardActive && carrier.vpnGuardMessage && (
        <div className="rounded-2xl border border-blue-500/20 bg-blue-50/70 dark:bg-blue-500/10 px-4 py-2.5 flex items-center gap-2.5 text-xs text-blue-900 dark:text-blue-200">
          <Shield className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <span>{carrier.vpnGuardMessage}</span>
        </div>
      )}

      {/* ========= MAIN MINIMALIST HERO SANCTUARY ========= */}
      <section className="fluent-card px-6 py-6 sm:py-6 flex flex-col items-center text-center gap-4 relative overflow-hidden">
        {/* Soft top-level carrier selector pill */}
        <div className="flex flex-col items-center gap-2.5 w-full max-w-xl">
          <button
            type="button"
            onClick={() => setCarrierDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/90 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] px-3.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 transition-all"
          >
            <CarrierIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="font-semibold">{carrier.carrierNameFa || preset.nameFa}</span>
            <span className="text-[10px] text-slate-400 dark:text-slate-500">
              {carrier.isManualOverride ? 'دستی' : 'خودکار'}
            </span>
            {carrierDrawerOpen ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>

          {/* Expandable carrier switcher & optional tech info */}
          {carrierDrawerOpen && (
            <div className="w-full rounded-2xl border border-slate-200/70 dark:border-white/[0.07] bg-slate-50/95 dark:bg-[#0A0F1A]/85 p-3.5 space-y-3 animate-fade-slide">
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {CARRIER_ORDER.map((cid) => {
                  const active = carrier.carrierId === cid;
                  return (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => onSelectManualCarrier(cid)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                        active
                          ? 'bg-[#2563EB] text-white shadow-sm'
                          : 'bg-white text-slate-700 border border-slate-200/80 hover:border-slate-300 dark:bg-white/[0.05] dark:text-slate-300 dark:border-white/[0.08] dark:hover:bg-white/[0.1] dark:hover:border-white/20'
                      }`}
                    >
                      {CARRIER_PRESETS[cid].shortLabel}
                    </button>
                  );
                })}
                <button
                  id="btn-redetect-carrier"
                  type="button"
                  disabled={detectingCarrier}
                  onClick={onRedetectCarrier}
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium bg-white dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 dark:hover:bg-white/[0.1] transition-colors"
                >
                  <RefreshCw className={`w-3 h-3 ${detectingCarrier ? 'animate-spin' : ''}`} />
                  <span>تشخیص مجدد</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  سرویس‌دهنده: <strong className="text-slate-700 dark:text-slate-200">{carrier.isp || '—'}</strong>
                </span>
                <span className="font-mono-ltr">{carrier.asn || '—'}</span>
                <span className="font-mono-ltr">{carrier.publicIp || '—'}</span>
                {carrier.isManualOverride && (
                  <button
                    type="button"
                    onClick={() => onSelectManualCarrier(null)}
                    className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                  >
                    بازگشت به خودکار
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* === CREATIVE CENTERPIECE: TACTILE POWER ORB === */}
        <div className="relative flex items-center justify-center my-0.5">
          {/* Outer breathing halo */}
          <div
            className={`absolute w-44 h-44 rounded-full transition-all duration-500 ${orbRingColor} ${
              isConnected && !orbBusy ? 'animate-orb-breathe' : orbBusy ? 'animate-pulse' : 'scale-95 opacity-60'
            }`}
          />

          {/* Silky rotating arc ring when connecting, disconnecting, or scanning */}
          {orbBusy && (
            <svg
              className="absolute w-44 h-44 animate-orb-spin pointer-events-none"
              viewBox="0 0 200 200"
              aria-hidden="true"
            >
              <circle
                cx="100"
                cy="100"
                r="92"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray="130 450"
                className="text-amber-500/80 dark:text-amber-400/85"
              />
            </svg>
          )}

          {/* Crisp main orb button */}
          <button
            id="btn-hero-orb"
            type="button"
            disabled={(!cliReady || !hasValidTarget) && !isConnected && !showScanningOrb}
            onClick={handleOrbClick}
            className={`relative z-10 w-36 h-36 rounded-full flex flex-col items-center justify-center gap-1.5 transition-all duration-200 active:scale-[0.95] cursor-pointer disabled:cursor-not-allowed ${orbSurfaceClass}`}
          >
            {showScanningOrb ? (
              <>
                <Square className="w-8 h-8 fill-current" />
                <span className="text-xs font-bold">توقف اسکن</span>
              </>
            ) : isDisconnecting ? (
              <>
                <Loader2 className="w-9 h-9 animate-spin" />
                <span className="text-xs font-bold">در حال قطع...</span>
              </>
            ) : isConnected ? (
              <>
                {hasConnectedWarning ? (
                  <AlertTriangle className="w-10 h-10 stroke-[1.9]" />
                ) : (
                  <ShieldCheck className="w-10 h-10 stroke-[1.9]" />
                )}
                <span className="text-sm font-bold tracking-tight">
                  {hasConnectedWarning ? 'متصل (نیازمند بررسی)' : 'متصل هستی'}
                </span>
                <span className="text-[10px] opacity-80">برای قطع کلیک کن</span>
              </>
            ) : isConnecting ? (
              <>
                <Loader2 className="w-9 h-9 animate-spin" />
                <span className="text-xs font-bold">در حال اتصال...</span>
              </>
            ) : (
              <>
                <Power className="w-10 h-10 stroke-[2]" />
                <span className="text-sm font-bold tracking-tight">شروع اتصال</span>
                {selectedScopeLabel && (
                  <span className="text-[10px] opacity-85">به {selectedScopeLabel}</span>
                )}
              </>
            )}
          </button>
        </div>

        {/* Plain-Language Headline & Calm Inline Stats */}
        <div className="space-y-2.5 max-w-lg">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {showScanningOrb
              ? scanningScopeLabel
                ? `در حال اسکن سرورهای ${scanningScopeLabel}...`
                : 'در حال پیدا کردن بهترین سرور...'
              : isDisconnecting
                ? 'در حال قطع اتصال VPN...'
                : isConnected
                  ? `متصل به ${activeServerTitle}`
                  : isConnecting
                    ? `در حال اتصال به ${connectingCity || vpnStatus.city || 'سرور انتخاب‌شده'}...`
                    : hasValidTarget
                      ? `آماده اتصال به ${activeServerTitle}`
                      : activeServerTitle}
          </h1>

          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            {!isConnected && !showScanningOrb && selectedScopeLabel && (
              <span className="rounded-full bg-blue-600/10 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 px-3 py-1 font-semibold">
                {selectedScopeLabel}
              </span>
            )}

            {activeServerSub && !showScanningOrb && (
              <span className="rounded-full bg-slate-100 dark:bg-white/[0.06] px-3 py-1 font-mono-ltr text-slate-600 dark:text-slate-300">
                {activeServerSub}
              </span>
            )}

            {isConnected && vpnStatus.assignedIp && (
              <button
                type="button"
                onClick={() => onCopyText(vpnStatus.assignedIp, 'آی‌پی VPN')}
                title="برای کپی کلیک کنید"
                className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] px-3 py-1 font-mono-ltr text-slate-700 dark:text-slate-200 transition-colors"
              >
                <span>{vpnStatus.assignedIp}</span>
                <Copy className="w-3 h-3 opacity-60" />
              </button>
            )}

            {isConnected && (
              <button
                type="button"
                disabled={probingTunnel || isScanning || isConnecting || isDisconnecting}
                onClick={onProbeTunnel}
                title="تست مجدد سرعت و پینگ"
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                  hasConnectedWarning
                    ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                <Activity className={`w-3 h-3 ${probingTunnel ? 'animate-pulse' : ''}`} />
                {lastTunnelProbe?.ok && lastTunnelProbe.avgLatencyMs !== null ? (
                  <span className="font-mono-ltr">{lastTunnelProbe.avgLatencyMs} ms</span>
                ) : lastTunnelProbe && !lastTunnelProbe.ok ? (
                  <span>تست ناموفق</span>
                ) : (
                  <span>تست اتصال</span>
                )}
              </button>
            )}

            {!isConnected && !showScanningOrb && activeTarget.isProven && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 px-3 py-1 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  کیفیت {getFriendlyQualityLabel(activeTarget.stabilityScore)}
                  {activeTarget.avgLatencyMs !== null ? ` • ${activeTarget.avgLatencyMs}ms` : ''}
                </span>
              </span>
            )}

            {!isConnected && !showScanningOrb && !activeTarget.isProven && activeTarget.isProOnly && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 px-3 py-1 font-medium">
                <Lock className="w-3 h-3" />
                <span>نیازمند اشتراک Pro</span>
              </span>
            )}

            {!isConnected && !showScanningOrb && !activeTarget.isProven && !activeTarget.isProOnly && hasValidTarget && (
              <span className="text-slate-500 dark:text-slate-400">
                پیشنهاد هوشمند برای {carrier.carrierNameFa || preset.nameFa}
              </span>
            )}
          </div>
        </div>

        {/* Connected Quick Action Row (only shown when connected) */}
        {isConnected && (
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 animate-fade-slide">
            <button
              id="btn-feedback-up"
              type="button"
              disabled={isScanning || isConnecting || isDisconnecting}
              onClick={() => onSubmitFeedback(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 dark:border-emerald-500/25 dark:text-emerald-300 px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <ThumbsUp className="w-3.5 h-3.5" />
              <span>خوب بود</span>
            </button>
            <button
              id="btn-feedback-down"
              type="button"
              disabled={isScanning || isConnecting || isDisconnecting}
              onClick={() => onSubmitFeedback(false)}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:border-rose-500/25 dark:text-rose-300 px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <ThumbsDown className="w-3.5 h-3.5" />
              <span>کند بود</span>
            </button>
            <button
              id="btn-ip-rotate"
              type="button"
              disabled={ipActionBusy !== null || isScanning || isConnecting || isDisconnecting}
              onClick={onRotateIp}
              className="inline-flex items-center gap-1.5 rounded-full bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] dark:border-white/[0.08] dark:text-slate-200 px-3.5 py-1.5 text-xs font-medium transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <RotateCw className={`w-3.5 h-3.5 ${ipActionBusy === 'rotate' ? 'animate-spin' : ''}`} />
              <span>آی‌پی جدید</span>
            </button>
            <button
              id="btn-ip-fav"
              type="button"
              disabled={ipActionBusy !== null || isScanning || isConnecting || isDisconnecting}
              onClick={onFavoriteIp}
              className="inline-flex items-center gap-1.5 rounded-full bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] dark:border-white/[0.08] dark:text-slate-200 px-3.5 py-1.5 text-xs font-medium transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Star className={`w-3.5 h-3.5 ${ipActionBusy === 'fav' ? 'animate-pulse text-amber-400' : ''}`} />
              <span>ذخیره</span>
            </button>
          </div>
        )}

        {/* Effortless Smart Scan Bar */}
        <div className="w-full max-w-xl pt-5 border-t border-slate-200/70 dark:border-white/[0.06] space-y-3.5">
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {isScanning ? (
              <button
                id="btn-cancel-benchmark"
                type="button"
                disabled={benchmark?.cancelling}
                onClick={onCancelBenchmark}
                className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm disabled:opacity-60 transition-all"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{benchmark?.cancelling ? 'در حال توقف...' : 'توقف اسکن'}</span>
              </button>
            ) : (
              <button
                id="btn-start-benchmark"
                type="button"
                disabled={!cliReady || isConnecting || isDisconnecting || activeScanPreview.locationCount === 0}
                onClick={() => onStartBenchmark(scanMode, scanCountry)}
                className="fluent-btn-secondary rounded-full px-5 py-2.5 text-xs font-semibold"
              >
                <Radar className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>
                  {selectedScopeLabel
                    ? `اسکن ${scanMode === 'quick' ? 'سریع' : 'عمیق'} ${selectedScopeLabel}`
                    : 'پیدا کردن بهترین سرور'}
                </span>
              </button>
            )}

            {/* Simple Quick / Deep Pill */}
            <div className="inline-flex rounded-full border border-slate-200/80 dark:border-white/[0.08] bg-slate-100/90 dark:bg-white/[0.04] p-0.5 text-xs">
              <button
                type="button"
                disabled={isScanning}
                onClick={() => setScanMode('quick')}
                className={`rounded-full px-3.5 py-1.5 font-semibold transition-all ${
                  scanMode === 'quick'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E293B] dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                سریع
              </button>
              <button
                type="button"
                disabled={isScanning}
                onClick={() => setScanMode('deep')}
                className={`rounded-full px-3.5 py-1.5 font-semibold transition-all ${
                  scanMode === 'deep'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E293B] dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                عمیق
              </button>
            </div>
          </div>

          {/* Calm country picker pills */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
            {(
              [
                { id: 'all', label: 'خودکار' },
                { id: 'top5', label: '۵ کشور' },
                { id: 'de', label: 'آلمان' },
                { id: 'nl', label: 'هلند' },
                { id: 'uk', label: 'انگلیس' },
                { id: 'us', label: 'آمریکا' },
                { id: 'jp', label: 'ژاپن' },
              ] as Array<{ id: CountryFilterId; label: string }>
            ).map((scope) => (
              <button
                key={scope.id}
                type="button"
                disabled={isScanning}
                onClick={() => {
                  setScanCountry(scope.id);
                  setCustomTargetId('');
                }}
                className={`rounded-full px-3 py-1 font-medium transition-all ${
                  scanCountry === scope.id
                    ? 'bg-blue-600/10 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 ring-1 ring-blue-500/30'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-slate-200'
                }`}
              >
                {scope.label}
              </button>
            ))}
          </div>

          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            {scanMode === 'quick'
              ? `اسکن سریع ${selectedScopeLabel || 'خودکار'}: ${quickPreview.locationCount} لوکیشن (حداکثر ${settings.quickScanCount} تا از هر کشور)`
              : `اسکن عمیق ${selectedScopeLabel || 'خودکار'}: تمام ${deepPreview.locationCount} لوکیشن + تست سرعت واقعی`}
          </p>
        </div>
      </section>

      {/* ========= LIVE SCAN PROGRESS & RESULTS (only when active or completed) ========= */}
      {benchmark && (benchmark.candidates.length > 0 || benchmark.phaseTextFa) && (
        <section className="fluent-card p-5 space-y-4 animate-fade-slide">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              {benchmark.pausedForConfirmation ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : benchmark.active ? (
                <Loader2 className="w-4 h-4 text-blue-500 animate-spin shrink-0" />
              ) : benchmark.winner ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                {benchmark.phaseTextFa}
              </span>
            </div>
            {benchmark.total > 0 && (
              <span className="font-mono-ltr text-xs font-semibold text-slate-500 dark:text-slate-400">
                {progressPct}%
              </span>
            )}
          </div>

          {benchmark.pausedForConfirmation && benchmark.pausedCandidate && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/90 dark:bg-emerald-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-emerald-950 dark:text-emerald-100">
                <strong>متصل هستی!</strong> روی{' '}
                <span className="font-mono-ltr font-semibold">
                  {benchmark.pausedCandidate.city}
                  {benchmark.pausedCandidate.nickname
                    ? ` (${benchmark.pausedCandidate.nickname})`
                    : ''}
                </span>{' '}
                — می‌خواهی {benchmark.remainingCount ?? 0} سرور دیگر هم تست شود؟
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onRespondBenchmark('stop')}
                  className="rounded-full bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 text-xs font-semibold"
                >
                  نه، همین خوبه
                </button>
                <button
                  type="button"
                  onClick={() => onRespondBenchmark('continue')}
                  className="fluent-btn-primary rounded-full py-1.5 px-3.5 text-xs"
                >
                  بله، ادامه بده
                </button>
              </div>
            </div>
          )}

          {benchmark.summaryNoteFa && (
            <div className="rounded-xl border border-amber-500/20 bg-amber-50/70 dark:bg-amber-500/10 px-3.5 py-2 text-[11px] text-amber-800 dark:text-amber-300">
              {benchmark.summaryNoteFa}
            </div>
          )}

          {benchmark.total > 0 && (
            <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  benchmark.pausedForConfirmation
                    ? 'bg-emerald-500'
                    : benchmark.active
                      ? 'bg-[#2563EB]'
                      : benchmark.winner
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                }`}
                style={{ width: `${Math.max(benchmark.active ? 6 : 0, progressPct)}%` }}
              />
            </div>
          )}

          {benchmark.candidates.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-slate-400 dark:text-slate-500 border-b border-slate-200/70 dark:border-white/[0.06]">
                    <th className="text-right py-2.5 font-medium">سرور</th>
                    <th className="text-right py-2.5 font-medium">وضعیت</th>
                    <th className="text-right py-2.5 font-medium">پینگ / سرعت</th>
                    <th className="text-right py-2.5 font-medium">آی‌پی</th>
                    <th className="text-left py-2.5 font-medium"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/50 dark:divide-white/[0.05]">
                  {benchmark.candidates.map((cand) => {
                    const isWinner = benchmark.winner?.id === cand.id;
                    const rowProto = (cand.actualProtocol || cand.protocol) as WindscribeProtocol;
                    const rowPort =
                      cand.actualPort && cand.actualPort > 0 ? cand.actualPort : cand.port;
                    const failoverChanged =
                      (cand.actualProtocol && cand.actualProtocol !== cand.protocol) ||
                      (cand.actualPort !== undefined &&
                        cand.actualPort !== null &&
                        cand.actualPort > 0 &&
                        cand.actualPort !== cand.port);
                    return (
                      <tr
                        key={cand.id}
                        className={
                          isWinner
                            ? 'bg-emerald-50/50 dark:bg-emerald-500/[0.06]'
                            : 'hover:bg-slate-50/80 dark:hover:bg-white/[0.02]'
                        }
                      >
                        <td className="py-2.5 text-right">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono-ltr font-semibold text-slate-900 dark:text-slate-100">
                              {cand.city}
                            </span>
                            {cand.nickname && (
                              <span className="font-mono-ltr text-[10px] text-slate-400">
                                ({cand.nickname})
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400">
                              {getCountryLabelFa(cand.country)}
                            </span>
                            {isWinner && (
                              <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                ★ بهترین
                              </span>
                            )}
                          </div>
                          {failoverChanged && (
                            <div className="font-mono-ltr text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">
                              {cand.protocol}:{cand.port} → {rowProto}:{rowPort}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5">
                          <div>{renderCandidateBadge(cand.status)}</div>
                          {cand.errorReason && cand.status !== 'passed' && (
                            <p
                              className="text-[10px] text-slate-400 truncate max-w-[180px] mt-0.5"
                              title={cand.errorReason}
                            >
                              {cand.errorReason}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 font-mono-ltr text-right">
                          {cand.avgLatencyMs !== null ? (
                            <div>
                              <span
                                className={`font-semibold ${
                                  cand.status === 'passed'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {cand.avgLatencyMs} ms
                              </span>
                              {cand.throughputMbps !== null &&
                                cand.throughputMbps !== undefined && (
                                  <span className="text-[10px] text-blue-600 dark:text-blue-400 ml-1.5">
                                    • {cand.throughputMbps} Mbps
                                  </span>
                                )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 font-mono-ltr text-right text-slate-500 dark:text-slate-400">
                          {cand.assignedIp || '—'}
                        </td>
                        <td className="py-2.5 text-left">
                          <button
                            type="button"
                            disabled={!cliReady || isScanning || isConnecting || isDisconnecting || cand.status === 'pro_locked'}
                            onClick={() => {
                              onConnect(cand.city, rowProto, rowPort, {
                                connectTarget: cand.connectTarget,
                                nickname: cand.nickname,
                              });
                            }}
                            className="rounded-full border border-slate-200 dark:border-white/[0.1] px-3 py-1 text-[11px] font-medium hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB] dark:hover:bg-[#2563EB] dark:hover:border-[#2563EB] dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            اتصال
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ========= PROGRESSIVE DISCLOSURE DRAWER: Guide & Manual Pick ========= */}
      <section className="fluent-card overflow-hidden">
        <button
          type="button"
          onClick={() => setExtrasOpen((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-right hover:bg-slate-50/70 dark:hover:bg-white/[0.03] transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              راهنمای تنظیمات Windscribe و انتخاب دستی سرور
            </span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-[11px] text-slate-400">
              {checkedCount}/{preset.guiTips.length} انجام‌شده
            </span>
            {extrasOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </div>
        </button>

        {extrasOpen && (
          <div className="px-5 pb-5 pt-2 space-y-4 border-t border-slate-200/70 dark:border-white/[0.06] animate-fade-slide">
            {/* Inner minimalist toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-full bg-slate-100 dark:bg-white/[0.05] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setExtrasTab('guide')}
                  className={`rounded-full px-3.5 py-1.5 font-medium transition-all ${
                    extrasTab === 'guide'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E293B] dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  تنظیمات پیشنهادی ({preset.shortLabel})
                </button>
                <button
                  type="button"
                  onClick={() => setExtrasTab('manual')}
                  className={`rounded-full px-3.5 py-1.5 font-medium transition-all ${
                    extrasTab === 'manual'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E293B] dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  انتخاب دستی
                </button>
              </div>

              <button
                type="button"
                onClick={onOpenServers}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>مشاهده همه سرورها</span>
              </button>
            </div>

            {extrasTab === 'guide' ? (
              <div className="space-y-2">
                {preset.guiTips.map((tip) => {
                  const tipKey = `${carrier.carrierId}:${tip.id}`;
                  const checked = Boolean(settings.checkedGuiTips[tipKey]);
                  return (
                    <button
                      key={tip.id}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => onToggleGuiTip(tipKey, !checked)}
                      className={`w-full text-right flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-slate-50/70 border-slate-200/60 opacity-70 dark:bg-white/[0.02] dark:border-white/[0.05]'
                          : 'bg-slate-50/40 border-slate-200/80 hover:border-blue-400/40 dark:bg-[#0A0F1A]/70 dark:border-white/[0.06] dark:hover:border-blue-400/40'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          checked
                            ? 'bg-[#2563EB] border-[#2563EB] text-white'
                            : 'bg-white border-slate-300 dark:bg-[#111827] dark:border-slate-600'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>

                      <div className="flex-1 min-w-0">
                        <span
                          className={`text-xs font-bold ${
                            checked
                              ? 'line-through text-slate-500 dark:text-slate-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {tip.titleFa}
                        </span>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mt-1">
                          {tip.descriptionFa}
                        </p>
                        {tip.pathHint && (
                          <div className="mt-1.5 inline-block rounded-lg bg-slate-200/70 dark:bg-white/[0.06] px-2 py-0.5 font-mono-ltr text-[11px] text-slate-700 dark:text-blue-300">
                            {tip.pathHint}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              activeCustomLoc && (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <label
                      htmlFor="custom-server-select"
                      className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                    >
                      سرور
                    </label>
                    <select
                      id="custom-server-select"
                      aria-label="انتخاب سرور دستی"
                      value={activeCustomLoc.id}
                      onChange={(e) => setCustomTargetId(e.target.value)}
                      className="fluent-input w-full font-mono-ltr text-xs"
                    >
                      {selectableLocations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.region ? `${loc.region} — ` : ''}
                          {loc.city}
                          {loc.nickname ? ` (${loc.nickname})` : ''}
                          {loc.isProOnly ? ' [Pro]' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-32">
                    <label
                      htmlFor="custom-proto-select"
                      className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                    >
                      پروتکل
                    </label>
                    <select
                      id="custom-proto-select"
                      aria-label="انتخاب پروتکل دستی"
                      value={customProto}
                      onChange={(e) => {
                        const nextP = e.target.value as WindscribeProtocol;
                        setCustomProto(nextP);
                        setCustomPort((DEFAULT_PROTOCOL_PORTS[nextP] ?? [443])[0]);
                      }}
                      className="fluent-input w-full font-mono-ltr text-xs"
                    >
                      {ALL_PROTOCOLS.map((p) => (
                        <option key={p} value={p}>
                          {formatProtocolLabel(p)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-24">
                    <label
                      htmlFor="custom-port-select"
                      className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                    >
                      پورت
                    </label>
                    <select
                      id="custom-port-select"
                      aria-label="انتخاب پورت دستی"
                      value={customPort}
                      onChange={(e) => setCustomPort(Number(e.target.value))}
                      className="fluent-input w-full font-mono-ltr text-xs"
                    >
                      {availablePortsForCustomProto.map((pt) => (
                        <option key={pt} value={pt}>
                          {pt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={!cliReady || isConnecting || isDisconnecting || isScanning}
                    onClick={() => {
                      onConnect(activeCustomLoc.city, customProto, customPort, {
                        connectTarget: activeCustomLoc.connectTarget,
                        nickname: activeCustomLoc.nickname,
                      });
                    }}
                    className="fluent-btn-primary rounded-xl py-2 px-4 text-xs"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>اتصال</span>
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </section>
    </div>
  );
};
