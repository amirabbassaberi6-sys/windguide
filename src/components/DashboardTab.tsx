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
  Server,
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
  Zap,
} from 'lucide-react';
import {
  ALL_PROTOCOLS,
  CARRIER_ORDER,
  CARRIER_PRESETS,
  DEFAULT_PROTOCOL_PORTS,
  formatProtocolLabel,
} from '@shared/presets';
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
  TunnelProbeResult,
  UpdaterStatus,
  WindscribeProtocol,
  WindscribeStatus,
} from '@shared/types';

interface DashboardTabProps {
  carrier: CarrierDetectionResult;
  vpnStatus: WindscribeStatus;
  locations: LocationsResult;
  proLockedCities: string[];
  recommendation: ScoredRecommendation;
  benchmark: BenchmarkProgress | null;
  settings: AppSettings;
  lastTunnelProbe: TunnelProbeResult | null;
  updater: UpdaterStatus;
  detectingCarrier: boolean;
  connectingAction: boolean;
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
  onDownloadUpdate: () => void;
  onCancelUpdateDownload: () => void;
  onInstallUpdate: () => void;
}

function getScoreColorClasses(score: number, isProven: boolean): string {
  if (!isProven) {
    return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700';
  }
  if (score >= 75) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/30';
  }
  if (score >= 45) {
    return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/30';
  }
  return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/30';
}

function renderCandidateBadge(status: BenchmarkCandidateStatus) {
  switch (status) {
    case 'queued':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          در صف
        </span>
      );
    case 'disconnecting':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <Loader2 className="w-3 h-3 animate-spin" />
          قطع قبلی
        </span>
      );
    case 'connecting':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
          <Loader2 className="w-3 h-3 animate-spin" />
          در حال اتصال
        </span>
      );
    case 'verifying_tunnel':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400">
          <Loader2 className="w-3 h-3 animate-spin" />
          تست عبور اینترنت
        </span>
      );
    case 'passed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
          <CheckCircle2 className="w-3 h-3" />
          سالم و پایدار
        </span>
      );
    case 'pro_locked':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
          <Lock className="w-3 h-3" />
          نیازمند Pro
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          لغو شد
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400">
          ناموفق
        </span>
      );
  }
}

export const DashboardTab: React.FC<DashboardTabProps> = ({
  carrier,
  vpnStatus,
  locations,
  proLockedCities,
  recommendation,
  benchmark,
  settings,
  lastTunnelProbe,
  updater,
  detectingCarrier,
  connectingAction,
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
  onDownloadUpdate,
  onCancelUpdateDownload,
  onInstallUpdate,
}) => {
  const [scanMode, setScanMode] = useState<BenchmarkMode>('quick');
  const [scanCountry, setScanCountry] = useState<CountryFilterId>('all');
  const [checklistOpen, setChecklistOpen] = useState(true);
  const [customConnectOpen, setCustomConnectOpen] = useState(false);
  const [customTargetId, setCustomTargetId] = useState('');
  const [customProto, setCustomProto] = useState<WindscribeProtocol>('wireguard');
  const [customPort, setCustomPort] = useState<number>(443);

  const isConnected =
    vpnStatus.state === 'connected' || vpnStatus.state === 'connected_unverified';
  const isConnecting = vpnStatus.state === 'connecting' || connectingAction;
  const isScanning = Boolean(benchmark?.active);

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

  const activeCustomLoc =
    selectableLocations.find((l) => l.id === customTargetId) ??
    selectableLocations.find((l) => l.city.toLowerCase() === recommendation.city.toLowerCase()) ??
    selectableLocations[0];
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

  const CarrierIcon = carrier.carrierId === 'other' ? Wifi : Smartphone;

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

  const showUpdateBanner =
    updater.updateInfo &&
    (updater.phase === 'available' ||
      updater.phase === 'downloading' ||
      updater.phase === 'downloaded' ||
      updater.phase === 'installing');

  return (
    <div className="space-y-4 pb-6 animate-fade-slide">
      {/* In-App Update Available / Downloading / Ready Banner */}
      {showUpdateBanner && updater.updateInfo && (
        <div className="rounded-xl border border-blue-500/35 bg-blue-50/90 dark:bg-[#0F1B33] px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed text-blue-950 dark:text-blue-100">
                <p className="font-bold">
                  نسخه جدید WindGuide v{updater.updateInfo.version} آماده است
                  {updater.updateInfo.assetSize > 0 && (
                    <span className="font-mono-ltr font-normal opacity-80 mr-2">
                      ({(updater.updateInfo.assetSize / (1024 * 1024)).toFixed(1)} MB)
                    </span>
                  )}
                </p>
                {updater.messageFa && <p className="opacity-85 mt-0.5">{updater.messageFa}</p>}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {updater.phase === 'available' && (
                <button
                  type="button"
                  onClick={onDownloadUpdate}
                  className="fluent-btn-primary py-1.5 px-3 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>دانلود آپدیت</span>
                </button>
              )}
              {updater.phase === 'downloading' && (
                <button
                  type="button"
                  onClick={onCancelUpdateDownload}
                  className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 text-xs font-medium"
                >
                  لغو دانلود
                </button>
              )}
              {updater.phase === 'downloaded' && (
                <button
                  type="button"
                  onClick={onInstallUpdate}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 text-xs font-semibold transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>نصب و راه‌اندازی مجدد</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline px-1.5"
              >
                جزئیات
              </button>
            </div>
          </div>

          {updater.phase === 'downloading' && updater.downloadProgress && (
            <div className="space-y-1">
              <div className="w-full h-1.5 rounded-full bg-blue-200/80 dark:bg-[#1E293B] overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-150"
                  style={{ width: `${updater.downloadProgress.percent}%` }}
                />
              </div>
              <div className="flex items-center justify-between font-mono-ltr text-[11px] text-blue-800 dark:text-blue-300">
                <span>
                  {(updater.downloadProgress.downloadedBytes / (1024 * 1024)).toFixed(1)} /{' '}
                  {(updater.downloadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MB (
                  {updater.downloadProgress.percent}%)
                </span>
                <span>
                  {updater.downloadProgress.speedBytesPerSec >= 1024 * 1024
                    ? `${(updater.downloadProgress.speedBytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`
                    : `${Math.round(updater.downloadProgress.speedBytesPerSec / 1024)} KB/s`}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Actionable CLI Health & Guard Alerts */}
      {!vpnStatus.cliInstalled && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed text-rose-900 dark:text-rose-200">
              <p className="font-semibold">فایل Windscribe CLI یافت نشد</p>
              <p className="opacity-90 mt-0.5">{vpnStatus.issueMessageFa}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 text-xs font-medium transition-colors"
          >
            تنظیم مسیر CLI
          </button>
        </div>
      )}

      {vpnStatus.cliInstalled && !vpnStatus.loggedIn && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed text-amber-900 dark:text-amber-200">
            <p className="font-semibold">حساب Windscribe وارد نشده است</p>
            <p className="opacity-90 mt-0.5">{vpnStatus.issueMessageFa}</p>
          </div>
        </div>
      )}

      {vpnStatus.cliInstalled && vpnStatus.loggedIn && locations.warningMessageFa && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-50/90 dark:bg-amber-500/10 px-4 py-2.5 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            {locations.warningMessageFa}
          </p>
        </div>
      )}

      {carrier.vpnGuardActive && carrier.vpnGuardMessage && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-50/80 dark:bg-blue-500/10 px-4 py-2.5 flex items-start gap-2.5">
          <Shield className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <p className="text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
            {carrier.vpnGuardMessage}
          </p>
        </div>
      )}

      {/* Top Status Hero: Active Carrier + Live Windscribe Status */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Active Carrier Card */}
        <div className="fluent-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 border border-blue-200/80 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/20 flex items-center justify-center shrink-0">
                  <CarrierIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      اپراتور / شبکه فعال
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        carrier.isManualOverride
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-400'
                      }`}
                    >
                      {carrier.isManualOverride ? 'انتخاب دستی' : 'تشخیص خودکار'}
                    </span>
                    {carrier.bgpVerified && !carrier.isManualOverride && (
                      <span
                        title="ASN و مالکیت آی‌پی به‌صورت زنده از جدول BGP / RIPE تایید شده است"
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300"
                      >
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        <span>تایید BGP</span>
                      </span>
                    )}
                  </div>
                  <h2
                    className="text-lg font-bold text-slate-900 dark:text-white mt-0.5 truncate"
                    title={carrier.carrierNameFa || preset.nameFa}
                  >
                    {carrier.carrierNameFa || preset.nameFa}
                  </h2>
                  {(carrier.connectionLabel || carrier.providerUsed) && (
                    <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
                      {carrier.connectionLabel && (
                        <span className="inline-flex items-center gap-1 truncate max-w-[220px]">
                          <Wifi className="w-3 h-3 shrink-0 text-blue-500 dark:text-blue-400" />
                          <span className="truncate" title={carrier.connectionLabel}>
                            {carrier.connectionLabel}
                          </span>
                        </span>
                      )}
                      {carrier.providerUsed && (
                        <span
                          className="font-mono-ltr text-[10px] text-slate-400 dark:text-slate-500 truncate max-w-[200px]"
                          title={`منبع تشخیص: ${carrier.providerUsed}`}
                        >
                          {carrier.providerUsed}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <button
                id="btn-redetect-carrier"
                type="button"
                disabled={detectingCarrier}
                onClick={onRedetectCarrier}
                className="fluent-btn-secondary px-3 py-1.5 text-xs shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${detectingCarrier ? 'animate-spin' : ''}`} />
                <span>تشخیص مجدد شبکه</span>
              </button>
            </div>

            {/* Carrier Technical Metadata */}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <div className="fluent-subcard px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">سرویس‌دهنده (ISP)</div>
                <div
                  className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate mt-0.5"
                  title={carrier.isp || carrier.org || 'نامشخص'}
                >
                  {carrier.isp || carrier.org || '—'}
                </div>
              </div>
              <div className="fluent-subcard px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">شناسه ASN</div>
                <div className="font-mono-ltr text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5 text-right">
                  {carrier.asn || '—'}
                </div>
              </div>
              <div className="fluent-subcard px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">IP عمومی سیم‌کارت</div>
                <div className="font-mono-ltr text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5 text-right truncate">
                  {carrier.publicIp || '—'}
                </div>
              </div>
            </div>

            {carrier.error && (
              <p className="mt-2.5 text-[11px] text-rose-600 dark:text-rose-400 leading-relaxed">
                {carrier.error}
              </p>
            )}
          </div>

          {/* 1-Click Manual Override Pills */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-[#1F2937]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                تغییر سریع اپراتور (سامانتل و رایتل ادغام شده‌اند):
              </span>
              {carrier.isManualOverride && (
                <button
                  type="button"
                  onClick={() => onSelectManualCarrier(null)}
                  className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  بازگشت به خودکار
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CARRIER_ORDER.map((cid) => {
                const active = carrier.carrierId === cid;
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => onSelectManualCarrier(cid)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium border transition-all ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-sm'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300 dark:bg-[#0B1120] dark:text-slate-300 dark:border-[#1F2937] dark:hover:border-slate-600'
                    }`}
                  >
                    {CARRIER_PRESETS[cid].shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Live Windscribe Status Card */}
        <div className="fluent-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                    isConnected
                      ? 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                      : isConnecting || isScanning
                        ? 'bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25'
                        : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700'
                  }`}
                >
                  {isConnected ? (
                    <ShieldCheck className="w-5 h-5" />
                  ) : isConnecting || isScanning ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Shield className="w-5 h-5" />
                  )}
                </div>

                <div>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    وضعیت زنده Windscribe VPN
                  </span>
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {isConnected
                        ? vpnStatus.city || vpnStatus.locationRaw || 'متصل'
                        : isConnecting
                          ? 'در حال برقراری اتصال...'
                          : !vpnStatus.cliInstalled
                            ? 'نصب نشده'
                            : 'قطع (Disconnected)'}
                    </h2>
                    {isConnected && (
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          vpnStatus.unverifiedTunnel
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-400'
                        }`}
                      >
                        {vpnStatus.unverifiedTunnel ? '*Connected (در انتظار تایید)' : 'متصل'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {isConnected ? (
                <button
                  id="btn-vpn-disconnect"
                  type="button"
                  disabled={connectingAction || isScanning}
                  onClick={onDisconnect}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 transition-colors shrink-0"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>قطع اتصال</span>
                </button>
              ) : (
                <button
                  id="btn-vpn-quick-connect-top"
                  type="button"
                  disabled={!vpnStatus.cliInstalled || !vpnStatus.loggedIn || isConnecting || isScanning}
                  onClick={() =>
                    onConnect(recommendation.city, recommendation.protocol, recommendation.port, {
                      connectTarget: recommendation.nickname || recommendation.city,
                      nickname: recommendation.nickname,
                    })
                  }
                  className="fluent-btn-primary px-3.5 py-2 text-xs shrink-0"
                >
                  {isConnecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  <span>اتصال سریع</span>
                </button>
              )}
            </div>

            {/* Live VPN Metrics */}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <div className="fluent-subcard px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">آی‌پی فعلی VPN</div>
                <div className="mt-0.5 flex items-center justify-between gap-1">
                  <span className="font-mono-ltr text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {vpnStatus.assignedIp || '—'}
                  </span>
                  {vpnStatus.assignedIp && (
                    <button
                      type="button"
                      onClick={() => onCopyText(vpnStatus.assignedIp, 'آی‌پی VPN')}
                      className="text-slate-400 hover:text-blue-500 transition-colors shrink-0"
                      title="کپی آی‌پی"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="fluent-subcard px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">پروتکل و پورت</div>
                <div className="font-mono-ltr text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5 text-right truncate">
                  {vpnStatus.protocol
                    ? `${formatProtocolLabel(vpnStatus.protocol)}${vpnStatus.port ? `:${vpnStatus.port}` : ''}`
                    : '—'}
                </div>
              </div>

              <div className="fluent-subcard px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">پینگ واقعی تونل</span>
                  {isConnected && (
                    <button
                      type="button"
                      disabled={probingTunnel}
                      onClick={onProbeTunnel}
                      title="تست مجدد عبور ترافیک (HTTP 204)"
                      className="text-slate-400 hover:text-blue-500 transition-colors disabled:opacity-40"
                    >
                      <Activity className={`w-3 h-3 ${probingTunnel ? 'animate-pulse text-blue-500' : ''}`} />
                    </button>
                  )}
                </div>
                <div className="font-mono-ltr text-xs font-semibold mt-0.5 text-right">
                  {lastTunnelProbe && isConnected ? (
                    lastTunnelProbe.ok && lastTunnelProbe.avgLatencyMs !== null ? (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {lastTunnelProbe.avgLatencyMs} ms ({lastTunnelProbe.probesPassed}/{lastTunnelProbe.probesTotal})
                      </span>
                    ) : (
                      <span className="text-rose-500">ناموفق (0/3)</span>
                    )
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Firewall & Data Usage Footer */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-[#1F2937] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-3 flex-wrap">
              <span>
                فایروال:{' '}
                <strong className="text-slate-700 dark:text-slate-300 font-mono-ltr">
                  {vpnStatus.firewallState || '—'}
                </strong>
              </span>
              {vpnStatus.dataUsage && (
                <span>
                  مصرف:{' '}
                  <strong className="text-slate-700 dark:text-slate-300 font-mono-ltr">
                    {vpnStatus.dataUsage}
                  </strong>
                </span>
              )}
            </div>
            {vpnStatus.networkDisruptionWarning && (
              <span className="text-amber-600 dark:text-amber-400 font-medium">
                هشدار اختلال شبکه
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Connected Action Bar (smoothly appears when connected) */}
      {isConnected && (
        <section className="fluent-card px-4 py-3 animate-fade-slide flex flex-wrap items-center justify-between gap-3 border-emerald-500/30 dark:border-emerald-500/25">
          <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>
              کیفیت اتصال فعلی روی{' '}
              <strong className="text-slate-900 dark:text-white">
                {carrier.carrierNameFa || preset.nameFa}
              </strong>{' '}
              چطور است؟
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-feedback-up"
              type="button"
              onClick={() => onSubmitFeedback(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 dark:text-emerald-300 px-3 py-1.5 text-xs font-medium transition-colors"
            >
              <ThumbsUp className="w-3.5 h-3.5" />
              <span>عالی و پایدار</span>
            </button>

            <button
              id="btn-feedback-down"
              type="button"
              onClick={() => onSubmitFeedback(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:text-rose-300 px-3 py-1.5 text-xs font-medium transition-colors"
            >
              <ThumbsDown className="w-3.5 h-3.5" />
              <span>کند یا ناپایدار</span>
            </button>

            <span className="h-5 w-px bg-slate-200 dark:bg-[#1F2937] hidden sm:inline-block" />

            <button
              id="btn-ip-rotate"
              type="button"
              disabled={ipActionBusy !== null}
              onClick={onRotateIp}
              className="fluent-btn-secondary px-3 py-1.5 text-xs"
            >
              <RotateCw className={`w-3.5 h-3.5 ${ipActionBusy === 'rotate' ? 'animate-spin' : ''}`} />
              <span>تعویض آی‌پی</span>
            </button>

            <button
              id="btn-ip-fav"
              type="button"
              disabled={ipActionBusy !== null}
              onClick={onFavoriteIp}
              className="fluent-btn-secondary px-3 py-1.5 text-xs"
            >
              <Star className={`w-3.5 h-3.5 ${ipActionBusy === 'fav' ? 'animate-pulse text-amber-400' : ''}`} />
              <span>ذخیره این آی‌پی</span>
            </button>
          </div>
        </section>
      )}

      {/* Main #1 Recommendation Hero Card */}
      <section className="fluent-card p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200/80 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/25 px-2 py-0.5 text-[11px] font-semibold">
                <Server className="w-3 h-3" />
                پیشنهاد شماره ۱
              </span>
              {recommendation.isProven ? (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  آزموده‌شده روی این سیم‌کارت
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  پیشنهاد پایه اپراتور (برای ثبت پینگ واقعی اسکن هوشمند بزنید)
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white mt-1.5">
              بهترین پیشنهاد برای {carrier.carrierNameFa || preset.nameFa}
            </h1>
          </div>

          {/* Stability Score Pill */}
          <div
            className={`rounded-xl border px-3.5 py-2 flex items-center gap-3 ${getScoreColorClasses(
              recommendation.stabilityScore,
              recommendation.isProven
            )}`}
            title={
              recommendation.isProven
                ? `موفقیت: ${recommendation.scoreBreakdown.successPts}/45 | پینگ: ${recommendation.scoreBreakdown.latencyPts}/30 | تازگی: ${recommendation.scoreBreakdown.recencyPts}/15 | بازخورد: ${recommendation.scoreBreakdown.feedbackPts}/10`
                : 'پس از اولین اتصال یا اسکن محاسبه می‌شود'
            }
          >
            <div>
              <div className="text-[10px] opacity-80 font-medium">امتیاز پایداری</div>
              <div className="text-lg font-bold leading-tight font-mono-ltr text-right">
                {recommendation.isProven ? `${recommendation.stabilityScore} / 100` : 'جدید'}
              </div>
            </div>
            {recommendation.isProven && (
              <div className="text-[10px] opacity-85 border-r border-current/20 pr-2.5 space-y-0.5">
                <div>موفقیت: {recommendation.scoreBreakdown.successRatePct}%</div>
                <div className="font-mono-ltr text-right">
                  {recommendation.avgLatencyMs !== null ? `${recommendation.avgLatencyMs} ms` : '—'}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Recommended Parameters Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="fluent-subcard p-3.5">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Globe className="w-3.5 h-3.5" />
              <span>سرور / شهر پیشنهادی</span>
            </div>
            <div className="mt-1.5 text-base font-bold text-slate-900 dark:text-white font-mono-ltr text-right truncate">
              {recommendation.city}
              {recommendation.nickname ? (
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                  {' '}
                  ({recommendation.nickname})
                </span>
              ) : null}
            </div>
          </div>

          <div className="fluent-subcard p-3.5">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>پروتکل و پورت</span>
            </div>
            <div className="mt-1.5 text-base font-bold text-blue-600 dark:text-blue-400 font-mono-ltr text-right">
              {formatProtocolLabel(recommendation.protocol)} : {recommendation.port}
            </div>
          </div>

          <div className="fluent-subcard p-3.5">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Activity className="w-3.5 h-3.5" />
              <span>آخرین آی‌پی سالم ثبت‌شده</span>
            </div>
            <div className="mt-1.5 text-base font-bold text-slate-900 dark:text-white font-mono-ltr text-right truncate">
              {recommendation.assignedIp || '—'}
            </div>
          </div>
        </div>

        {/* Primary Action Row: Quick Connect + Smart Scan + Quick/Deep Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              id="btn-hero-quick-connect"
              type="button"
              disabled={!vpnStatus.cliInstalled || !vpnStatus.loggedIn || isConnecting || isScanning}
              onClick={() =>
                onConnect(recommendation.city, recommendation.protocol, recommendation.port, {
                  connectTarget: recommendation.nickname || recommendation.city,
                  nickname: recommendation.nickname,
                })
              }
              className="fluent-btn-primary px-5 py-2.5 shadow-sm"
            >
              {isConnecting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Zap className="w-4 h-4" />
              )}
              <span>اتصال سریع به {recommendation.city}</span>
            </button>

            {isScanning ? (
              <button
                id="btn-cancel-benchmark"
                type="button"
                disabled={benchmark?.cancelling}
                onClick={onCancelBenchmark}
                className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-60 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{benchmark?.cancelling ? 'در حال توقف...' : 'توقف اسکن'}</span>
              </button>
            ) : (
              <button
                id="btn-start-benchmark"
                type="button"
                disabled={!vpnStatus.cliInstalled || !vpnStatus.loggedIn || isConnecting}
                onClick={() => onStartBenchmark(scanMode, scanCountry)}
                className="fluent-btn-secondary py-2.5 px-4 font-semibold"
              >
                <Radar className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>پیدا کردن بهترین سرور برای این اینترنت</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Quick / Deep Mode Segmented Toggle */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#1F2937] bg-slate-100/80 dark:bg-[#0B1120] p-0.5 text-xs">
              <button
                type="button"
                disabled={isScanning}
                onClick={() => setScanMode('quick')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  scanMode === 'quick'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E293B] dark:text-white'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                }`}
              >
                سریع ({quickPreview.locationCount} لوکیشن • تا {settings.quickScanCount}/کشور)
              </button>
              <button
                type="button"
                disabled={isScanning}
                onClick={() => setScanMode('deep')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  scanMode === 'deep'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E293B] dark:text-white'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                }`}
              >
                عمیق (همه • {deepPreview.locationCount} لوکیشن)
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenServers}
              className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400 px-2 py-1"
            >
              همه سرورها و آی‌پی‌ها ({locations.locations.length})
            </button>

            <button
              type="button"
              onClick={() => setCustomConnectOpen((v) => !v)}
              className="text-xs font-medium text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 px-2 py-1"
            >
              اتصال دستی
            </button>
          </div>
        </div>

        {/* Country Scope Strip + Scan Mode Hint */}
        <div className="space-y-2 pt-1 border-t border-slate-200/70 dark:border-[#1F2937]/80">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400 ml-1">محدوده اسکن هوشمند:</span>
            {(
              [
                { id: 'all', label: 'پیشنهاد اپراتور' },
                { id: 'top5', label: '۵ کشور منتخب' },
                { id: 'us', label: 'آمریکا' },
                { id: 'de', label: 'آلمان' },
                { id: 'nl', label: 'هلند' },
                { id: 'jp', label: 'ژاپن' },
                { id: 'uk', label: 'انگلیس' },
              ] as Array<{ id: CountryFilterId; label: string }>
            ).map((scope) => (
              <button
                key={scope.id}
                type="button"
                disabled={isScanning}
                onClick={() => setScanCountry(scope.id)}
                className={`rounded-md px-2.5 py-1 font-medium border transition-colors ${
                  scanCountry === scope.id
                    ? 'bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/40'
                    : 'bg-transparent text-slate-500 border-slate-200 hover:text-slate-800 dark:text-slate-400 dark:border-[#1F2937] dark:hover:text-slate-200'
                }`}
              >
                {scope.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {scanMode === 'quick'
              ? `حالت سریع (${quickPreview.locationCount} لوکیشن در ${quickPreview.countryCount} کشور • سقف ${settings.quickScanCount} لوکیشن از هر کشور): گرم‌کردن تونل + ۳ تست پینگ میانه و جیتر + جایگزینی خودکار سرورهای Pro از همان کشور.`
              : `حالت عمیق (${deepPreview.locationCount} لوکیشن — تمام لوکیشن‌های ${scanCountry === 'all' ? 'موجود' : scanCountry === 'top5' ? '۵ کشور منتخب' : getCountryLabelFa(scanCountry)}): ۴ تست پینگ + جیتر + تست سرعت دانلود واقعی و چرخش هوشمند پروتکل در صورت مسدودی.`}
          </p>
        </div>

        {/* Optional Manual Quick-Connect Bar */}
        {customConnectOpen && activeCustomLoc && (
          <div className="fluent-subcard p-3.5 flex flex-wrap items-end gap-3 animate-fade-slide">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                سرور / دیتاسنتر (آمریکا، آلمان، هلند، ژاپن، انگلیس و سایر)
              </label>
              <select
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
            <div className="w-36">
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                پروتکل
              </label>
              <select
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
            <div className="w-28">
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                پورت
              </label>
              <select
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
              disabled={!vpnStatus.cliInstalled || !vpnStatus.loggedIn || isConnecting || isScanning}
              onClick={() =>
                onConnect(activeCustomLoc.city, customProto, customPort, {
                  connectTarget: activeCustomLoc.connectTarget,
                  nickname: activeCustomLoc.nickname,
                })
              }
              className="fluent-btn-primary py-2 px-4 text-xs"
            >
              <Play className="w-3.5 h-3.5" />
              <span>اتصال</span>
            </button>
          </div>
        )}

        {/* Live Benchmark Progress & Results Table */}
        {benchmark && (benchmark.candidates.length > 0 || benchmark.phaseTextFa) && (
          <div className="fluent-subcard p-4 space-y-3 border-blue-500/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {benchmark.pausedForConfirmation ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                ) : benchmark.active ? (
                  <Loader2 className="w-4 h-4 text-amber-500 animate-spin shrink-0" />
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
                <span className="font-mono-ltr text-xs text-slate-500 dark:text-slate-400">
                  {progressPct}%
                </span>
              )}
            </div>

            {benchmark.pausedForConfirmation && benchmark.pausedCandidate && (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-50/90 dark:bg-emerald-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                  <span className="font-bold">متصل هستی! </span>
                  <span>
                    سرور{' '}
                    <span className="font-mono-ltr font-semibold">
                      {benchmark.pausedCandidate.city}
                      {benchmark.pausedCandidate.nickname
                        ? ` (${benchmark.pausedCandidate.nickname})`
                        : ''}
                    </span>{' '}
                    تایید شد. می‌خواهی اسکن ({benchmark.remainingCount ?? 0} سرور باقی‌مانده) ادامه
                    یابد؟
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onRespondBenchmark('stop')}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold transition-colors"
                  >
                    نه، همین‌جا بمان
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespondBenchmark('continue')}
                    className="fluent-btn-primary py-1.5 px-3 text-xs"
                  >
                    ادامه اسکن
                  </button>
                </div>
              </div>
            )}

            {benchmark.summaryNoteFa && (
              <div className="rounded-lg border border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                {benchmark.summaryNoteFa}
              </div>
            )}

            {benchmark.total > 0 && (
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#1F2937] overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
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
                    <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-200/80 dark:border-[#1F2937]">
                      <th className="text-right py-2 font-medium">سرور</th>
                      <th className="text-right py-2 font-medium">پروتکل:پورت</th>
                      <th className="text-right py-2 font-medium">وضعیت</th>
                      <th className="text-right py-2 font-medium">آی‌پی دریافتی</th>
                      <th className="text-right py-2 font-medium">پینگ / کیفیت</th>
                      <th className="text-right py-2 font-medium">زمان اتصال</th>
                      <th className="text-left py-2 font-medium">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-[#1F2937]/70">
                    {benchmark.candidates.map((cand) => {
                      const isWinner = benchmark.winner?.id === cand.id;
                      const failoverChanged = Boolean(
                        cand.actualProtocol &&
                          (cand.actualProtocol !== cand.protocol ||
                            (cand.actualPort && cand.actualPort !== cand.port))
                      );
                      return (
                        <tr
                          key={cand.id}
                          className={
                            isWinner
                              ? 'bg-emerald-50/60 dark:bg-emerald-500/5'
                              : 'hover:bg-slate-100/50 dark:hover:bg-[#162033]/50'
                          }
                        >
                          <td className="py-2 text-right">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono-ltr font-semibold text-slate-900 dark:text-slate-100">
                                {cand.city}
                              </span>
                              {cand.nickname && (
                                <span className="font-mono-ltr text-[10px] text-slate-500 dark:text-slate-400">
                                  ({cand.nickname})
                                </span>
                              )}
                              <span className="text-[10px] text-slate-400">
                                • {getCountryLabelFa(cand.country)}
                              </span>
                              {isWinner && (
                                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  ★ برنده
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 font-mono-ltr text-right text-slate-700 dark:text-slate-300">
                            <div>
                              {formatProtocolLabel(cand.protocol)}:{cand.port}
                            </div>
                            {failoverChanged && (
                              <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                → {cand.actualProtocol}:{cand.actualPort ?? cand.port}
                              </div>
                            )}
                          </td>
                          <td className="py-2">
                            <div className="flex flex-col gap-0.5">
                              <div>{renderCandidateBadge(cand.status)}</div>
                              {cand.errorReason && cand.status !== 'passed' && (
                                <span
                                  className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[210px]"
                                  title={cand.errorReason}
                                >
                                  {cand.errorReason}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 font-mono-ltr text-right text-slate-600 dark:text-slate-300">
                            {cand.assignedIp || '—'}
                          </td>
                          <td className="py-2 font-mono-ltr text-right font-semibold">
                            {cand.avgLatencyMs !== null ? (
                              <div className="space-y-0.5">
                                <div
                                  className={
                                    cand.status === 'passed'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                  }
                                >
                                  {cand.avgLatencyMs} ms
                                  {cand.jitterMs !== null && cand.jitterMs !== undefined && (
                                    <span className="text-[10px] font-normal opacity-80">
                                      {' '}
                                      ±{cand.jitterMs}ms
                                    </span>
                                  )}{' '}
                                  <span className="text-[10px] font-normal opacity-80">
                                    ({cand.probesPassed}/{cand.probesTotal})
                                  </span>
                                </div>
                                <div className="flex items-center justify-end gap-1.5 text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                  {cand.throughputMbps !== null &&
                                    cand.throughputMbps !== undefined && (
                                      <span className="text-blue-600 dark:text-blue-400 font-semibold">
                                        {cand.throughputMbps} Mbps
                                      </span>
                                    )}
                                  {cand.qualityScore !== undefined && (
                                    <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.25 text-slate-600 dark:text-slate-300">
                                      کیفیت {cand.qualityScore}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2 font-mono-ltr text-right text-slate-500 dark:text-slate-400">
                            {cand.connectTimeMs !== null ? `${(cand.connectTimeMs / 1000).toFixed(1)}s` : '—'}
                          </td>
                          <td className="py-2 text-left">
                            <button
                              type="button"
                              disabled={isScanning || isConnecting || cand.status === 'pro_locked'}
                              onClick={() =>
                                onConnect(cand.city, cand.protocol, cand.port, {
                                  connectTarget: cand.connectTarget,
                                  nickname: cand.nickname,
                                })
                              }
                              className="rounded-md border border-slate-300 dark:border-[#273449] px-2.5 py-1 text-[11px] font-medium hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB] disabled:opacity-40 transition-colors"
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
          </div>
        )}
      </section>

      {/* Collapsible Checkable Windscribe GUI Settings Checklist */}
      <section className="fluent-card overflow-hidden">
        <button
          type="button"
          onClick={() => setChecklistOpen((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-right hover:bg-slate-50/80 dark:hover:bg-[#162033]/50 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                تنظیمات ضروری داخل برنامه Windscribe ({preset.nameFa})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                تفکیک دقیق تنظیمات ضد‌فیلترینگ تونل (AmneziaWG) از دسترسی خود اپ (Circumvent Censorship)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="rounded-full bg-slate-100 dark:bg-[#0B1120] border border-slate-200 dark:border-[#1F2937] px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              {checkedCount} از {preset.guiTips.length} انجام شده
            </span>
            {checklistOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </div>
        </button>

        {checklistOpen && (
          <div className="px-5 pb-4 pt-1 space-y-2.5 border-t border-slate-200/80 dark:border-[#1F2937]">
            {preset.guiTips.map((tip) => {
              const tipKey = `${carrier.carrierId}:${tip.id}`;
              const checked = Boolean(settings.checkedGuiTips[tipKey]);
              const badgeColor =
                tip.category === 'tunnel'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                  : tip.category === 'app'
                    ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25'
                    : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/25';

              return (
                <label
                  key={tip.id}
                  className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                    checked
                      ? 'bg-slate-50/70 border-slate-200/70 opacity-75 dark:bg-[#0B1120]/50 dark:border-[#1F2937]/70'
                      : 'bg-slate-50/40 border-slate-200 hover:border-blue-400/50 dark:bg-[#0B1120]/80 dark:border-[#1F2937] dark:hover:border-blue-500/40'
                  }`}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => onToggleGuiTip(tipKey, !checked)}
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      checked
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : 'bg-white border-slate-300 dark:bg-[#111827] dark:border-slate-600'
                    }`}
                  >
                    {checked && <Check className="w-3.5 h-3.5" />}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badgeColor}`}>
                        {tip.badgeFa}
                      </span>
                      <span
                        className={`text-xs font-bold ${
                          checked
                            ? 'line-through text-slate-500 dark:text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {tip.titleFa}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mt-1">
                      {tip.descriptionFa}
                    </p>
                    {tip.pathHint && (
                      <div className="mt-1.5 inline-block rounded bg-slate-200/70 dark:bg-[#162033] px-2 py-0.5 font-mono-ltr text-[11px] text-slate-700 dark:text-blue-300">
                        {tip.pathHint}
                      </div>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
