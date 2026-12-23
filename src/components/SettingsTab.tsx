import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  KeyRound,
  Loader2,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  ALL_PROTOCOLS,
  CARRIER_ORDER,
  CARRIER_PRESETS,
  DEFAULT_PROTOCOL_PORTS,
  formatProtocolLabel,
} from '@shared/presets';
import {
  AppSettings,
  CarrierId,
  CliTestResult,
  UpdaterStatus,
  WindscribeProtocol,
} from '@shared/types';

interface SettingsTabProps {
  settings: AppSettings;
  updater: UpdaterStatus;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onPickCliPath: () => Promise<string | null>;
  onTestCli: (customPath?: string) => Promise<CliTestResult>;
  onFetchPorts: (protocol: WindscribeProtocol) => Promise<number[]>;
  onExportHistory: () => Promise<void>;
  onImportHistory: () => Promise<void>;
  onResetHistory: () => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onDownloadUpdate: () => Promise<void>;
  onCancelUpdateDownload: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onRevealDownloadedUpdate: () => Promise<void>;
  onSaveUpdateToken: (token: string | null) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settings,
  updater,
  onUpdateSettings,
  onPickCliPath,
  onTestCli,
  onFetchPorts,
  onExportHistory,
  onImportHistory,
  onResetHistory,
  onCheckUpdates,
  onDownloadUpdate,
  onCancelUpdateDownload,
  onInstallUpdate,
  onRevealDownloadedUpdate,
  onSaveUpdateToken,
  onOpenExternalUrl,
}) => {
  const [cliPathDraft, setCliPathDraft] = useState(settings.cliPath);
  const [testingCli, setTestingCli] = useState(false);
  const [cliTestResult, setCliTestResult] = useState<CliTestResult | null>(null);

  const [repoDraft, setRepoDraft] = useState(settings.updateRepo);
  const [tokenDraft, setTokenDraft] = useState('');
  const [showTokenPanel, setShowTokenPanel] = useState(false);
  const [savingToken, setSavingToken] = useState(false);

  const [timeoutDraft, setTimeoutDraft] = useState(String(settings.scanConnectTimeoutSec));
  const [quickDraft, setQuickDraft] = useState(String(settings.quickScanCount));
  const [deepDraft, setDeepDraft] = useState(String(settings.deepScanCount));

  const [selectedCarrier, setSelectedCarrier] = useState<CarrierId>('hamrah_aval');
  const [newCityInput, setNewCityInput] = useState('');
  const [newProto, setNewProto] = useState<WindscribeProtocol>('wireguard');
  const [newPort, setNewPort] = useState<number>(443);
  const [livePorts, setLivePorts] = useState<number[]>(DEFAULT_PROTOCOL_PORTS.wireguard);
  const [loadingPorts, setLoadingPorts] = useState(false);

  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    setCliPathDraft(settings.cliPath);
  }, [settings.cliPath]);

  useEffect(() => {
    setRepoDraft(settings.updateRepo);
  }, [settings.updateRepo]);

  useEffect(() => {
    setTimeoutDraft(String(settings.scanConnectTimeoutSec));
  }, [settings.scanConnectTimeoutSec]);

  useEffect(() => {
    setQuickDraft(String(settings.quickScanCount));
  }, [settings.quickScanCount]);

  useEffect(() => {
    setDeepDraft(String(settings.deepScanCount));
  }, [settings.deepScanCount]);

  const activeProfile = settings.carrierProfiles[selectedCarrier];

  const handleBrowseCli = async () => {
    const picked = await onPickCliPath();
    if (picked) {
      setCliPathDraft(picked);
      await onUpdateSettings({ cliPath: picked });
    }
  };

  const handleSaveCliPath = async () => {
    await onUpdateSettings({ cliPath: cliPathDraft.trim() });
  };

  const handleRunCliTest = async () => {
    setTestingCli(true);
    try {
      await onUpdateSettings({ cliPath: cliPathDraft.trim() });
      const res = await onTestCli(cliPathDraft.trim() || undefined);
      setCliTestResult(res);
    } finally {
      setTestingCli(false);
    }
  };

  const updateCarrierProfile = async (
    carrierId: CarrierId,
    nextCities: string[],
    nextProtos: { protocol: WindscribeProtocol; port: number }[]
  ) => {
    await onUpdateSettings({
      carrierProfiles: {
        ...settings.carrierProfiles,
        [carrierId]: {
          candidateCities: nextCities,
          priorityProtocols: nextProtos,
        },
      },
    });
  };

  const handleAddCity = async () => {
    const clean = newCityInput.trim();
    if (!clean) return;
    if (activeProfile.candidateCities.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setNewCityInput('');
      return;
    }
    await updateCarrierProfile(
      selectedCarrier,
      [...activeProfile.candidateCities, clean],
      activeProfile.priorityProtocols
    );
    setNewCityInput('');
  };

  const handleRemoveCity = async (city: string) => {
    if (activeProfile.candidateCities.length <= 1) return;
    await updateCarrierProfile(
      selectedCarrier,
      activeProfile.candidateCities.filter((c) => c !== city),
      activeProfile.priorityProtocols
    );
  };

  const handleMoveCity = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= activeProfile.candidateCities.length) return;
    const copy = [...activeProfile.candidateCities];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    await updateCarrierProfile(selectedCarrier, copy, activeProfile.priorityProtocols);
  };

  const handleAddProtocolPort = async () => {
    if (!Number.isFinite(newPort) || newPort < 1 || newPort > 65535) return;
    const exists = activeProfile.priorityProtocols.some(
      (p) => p.protocol === newProto && p.port === newPort
    );
    if (exists) return;
    await updateCarrierProfile(selectedCarrier, activeProfile.candidateCities, [
      ...activeProfile.priorityProtocols,
      { protocol: newProto, port: newPort },
    ]);
  };

  const handleRemoveProtocolPort = async (idx: number) => {
    if (activeProfile.priorityProtocols.length <= 1) return;
    await updateCarrierProfile(
      selectedCarrier,
      activeProfile.candidateCities,
      activeProfile.priorityProtocols.filter((_, i) => i !== idx)
    );
  };

  const handleMoveProtocolPort = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= activeProfile.priorityProtocols.length) return;
    const copy = [...activeProfile.priorityProtocols];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    await updateCarrierProfile(selectedCarrier, activeProfile.candidateCities, copy);
  };

  const handleLoadCliPorts = async (proto: WindscribeProtocol) => {
    setLoadingPorts(true);
    try {
      const ports = await onFetchPorts(proto);
      setLivePorts(ports);
      if (ports.length > 0 && !ports.includes(newPort)) {
        setNewPort(ports[0]);
      }
    } finally {
      setLoadingPorts(false);
    }
  };

  const handleResetCarrierProfile = async () => {
    const preset = CARRIER_PRESETS[selectedCarrier];
    await updateCarrierProfile(
      selectedCarrier,
      [...preset.candidateCities],
      preset.priorityProtocols.map((p) => ({ ...p }))
    );
  };

  const handleSaveToken = async () => {
    setSavingToken(true);
    try {
      await onSaveUpdateToken(tokenDraft.trim() || null);
      setTokenDraft('');
    } finally {
      setSavingToken(false);
    }
  };

  const handleSaveRepo = async () => {
    const clean = repoDraft.trim();
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean)) {
      await onUpdateSettings({ updateRepo: clean });
    } else {
      setRepoDraft(settings.updateRepo);
    }
  };

  const commitScanNumber = (
    field: 'scanConnectTimeoutSec' | 'quickScanCount' | 'deepScanCount',
    raw: string,
    min: number,
    max: number,
    setter: (v: string) => void
  ) => {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      setter(String(settings[field]));
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setter(String(clamped));
    if (clamped !== settings[field]) {
      void onUpdateSettings({ [field]: clamped });
    }
  };

  const installModeLabel =
    updater.installMode === 'portable'
      ? 'نسخه پرتابل (Portable)'
      : updater.installMode === 'setup'
        ? 'نسخه نصبی (NSIS Setup)'
        : 'حالت توسعه (Dev)';

  const tokenPanelVisible = showTokenPanel || Boolean(updater.needsTokenHint);

  return (
    <div className="space-y-4 pb-8 animate-fade-slide max-w-4xl">
      {/* 0. In-App Update Check, Download & Install */}
      <section className="fluent-card p-5 space-y-4 border-blue-500/25">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>بروزرسانی WindGuide از درون برنامه</span>
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                نسخه فعلی:{' '}
                <strong className="font-mono-ltr text-slate-800 dark:text-slate-200">
                  v{updater.currentVersion}
                </strong>
              </span>
              <span>•</span>
              <span>{installModeLabel}</span>
              {updater.checkedAt && (
                <>
                  <span>•</span>
                  <span className="font-mono-ltr text-[11px]">
                    آخرین بررسی: {new Date(updater.checkedAt).toLocaleTimeString('en-GB', { hour12: false })}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-check-updates"
              type="button"
              disabled={updater.phase === 'checking' || updater.phase === 'downloading'}
              onClick={() => void onCheckUpdates()}
              className="fluent-btn-primary py-2 px-3.5 text-xs"
            >
              {updater.phase === 'checking' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>بررسی آپدیت</span>
            </button>

            <button
              type="button"
              onClick={() => setShowTokenPanel((v) => !v)}
              className="fluent-btn-secondary py-2 px-3 text-xs"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>تنظیمات ریپو / توکن</span>
            </button>
          </div>
        </div>

        {/* Live Update Status Card */}
        {updater.phase === 'up_to_date' && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>{updater.messageFa}</span>
          </div>
        )}

        {updater.phase === 'error' && updater.messageFa && (
          <div className="rounded-lg border border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2.5">
            <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1 leading-relaxed">
              <p>{updater.messageFa}</p>
            </div>
          </div>
        )}

        {updater.updateInfo &&
          (updater.phase === 'available' ||
            updater.phase === 'downloading' ||
            updater.phase === 'downloaded' ||
            updater.phase === 'installing') && (
            <div className="fluent-subcard p-4 space-y-3 border-blue-500/30">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="rounded-md bg-blue-600 text-white px-2 py-0.5 font-mono-ltr text-[11px] font-bold">
                      v{updater.updateInfo.version}
                    </span>
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {updater.updateInfo.releaseName}
                    </span>
                    {updater.verifiedSha256 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold">
                        <ShieldCheck className="w-3 h-3" />
                        SHA-256 تایید شد
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-mono-ltr">{updater.updateInfo.assetName}</span>
                    {updater.updateInfo.assetSize > 0 && (
                      <span className="font-mono-ltr">
                        ({(updater.updateInfo.assetSize / (1024 * 1024)).toFixed(1)} MB)
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void onOpenExternalUrl(updater.updateInfo!.releaseUrl)}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <span>صفحه Release</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {updater.phase === 'available' && (
                    <button
                      id="btn-download-update"
                      type="button"
                      onClick={() => void onDownloadUpdate()}
                      className="fluent-btn-primary py-2 px-4 text-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>دانلود آپدیت</span>
                    </button>
                  )}

                  {updater.phase === 'downloading' && (
                    <button
                      id="btn-cancel-update-download"
                      type="button"
                      onClick={() => void onCancelUpdateDownload()}
                      className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-2 text-xs font-semibold transition-colors"
                    >
                      لغو دانلود
                    </button>
                  )}

                  {updater.phase === 'downloaded' && (
                    <>
                      <button
                        id="btn-install-update"
                        type="button"
                        onClick={() => void onInstallUpdate()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-semibold transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>نصب و راه‌اندازی مجدد</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRevealDownloadedUpdate()}
                        className="fluent-btn-secondary py-2 px-3 text-xs"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>پوشه فایل</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {updater.updateInfo.releaseNotes && (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line border-t border-slate-200/70 dark:border-[#1F2937] pt-2">
                  {updater.updateInfo.releaseNotes}
                </p>
              )}

              {updater.phase === 'downloading' && updater.downloadProgress && (
                <div className="space-y-1.5 pt-1">
                  <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#1F2937] overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] transition-all duration-150"
                      style={{ width: `${updater.downloadProgress.percent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono-ltr text-[11px] text-slate-600 dark:text-slate-300">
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

        {/* Auto-check on launch switch */}
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200/80 dark:border-[#1F2937]">
          <div>
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              بررسی خودکار آپدیت هنگام باز شدن برنامه
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              در صورت انتشار نسخه جدید، اعلان آن در نوار بالا و داشبورد نمایش داده می‌شود
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoCheckUpdates}
            onClick={() => void onUpdateSettings({ autoCheckUpdates: !settings.autoCheckUpdates })}
            className={`relative w-11 h-6 rounded-full transition-colors ${
              settings.autoCheckUpdates ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                settings.autoCheckUpdates ? 'right-0.5' : 'right-[22px]'
              }`}
            />
          </button>
        </div>

        {/* Repository & Private Repo Encrypted Token Config */}
        {tokenPanelVisible && (
          <div className="fluent-subcard p-4 space-y-3 animate-fade-slide">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                تنظیمات ریپوزیتوری گیت‌هاب و دسترسی Private
              </div>
              <button
                type="button"
                onClick={() =>
                  void onOpenExternalUrl('https://github.com/settings/personal-access-tokens/new')
                }
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                <span>ساخت توکن Read-only در گیت‌هاب</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  نام ریپوزیتوری (owner/repo)
                </label>
                <input
                  type="text"
                  value={repoDraft}
                  onChange={(e) => setRepoDraft(e.target.value)}
                  onBlur={() => void handleSaveRepo()}
                  placeholder="amirabbassaberi6-sys/windguide"
                  className="fluent-input w-full font-mono-ltr text-xs text-left"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-slate-500 dark:text-slate-400">
                    توکن گیت‌هاب (فقط برای ریپوی خصوصی Private)
                  </label>
                  {updater.hasSavedToken && (
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      ذخیره شده (رمزنگاری DPAPI)
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="password"
                    value={tokenDraft}
                    onChange={(e) => setTokenDraft(e.target.value)}
                    placeholder={
                      updater.hasSavedToken
                        ? '•••••••••••••••• (برای تغییر وارد کنید)'
                        : 'github_pat_... (Contents: Read-only)'
                    }
                    className="fluent-input flex-1 font-mono-ltr text-xs text-left"
                  />
                  <button
                    type="button"
                    disabled={savingToken || !tokenDraft.trim()}
                    onClick={() => void handleSaveToken()}
                    className="fluent-btn-primary py-1.5 px-3 text-xs"
                  >
                    ذخیره
                  </button>
                  {updater.hasSavedToken && (
                    <button
                      type="button"
                      disabled={savingToken}
                      onClick={() => void onSaveUpdateToken(null)}
                      title="حذف توکن"
                      className="fluent-btn-secondary py-1.5 px-2.5 text-xs hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              اگر ریپوزیتوری را روی گیت‌هاب <strong>Public</strong> کنید هیچ نیازی به توکن نیست. در
              حالت <strong>Private</strong>، یک Fine-grained Token فقط با دسترسی{' '}
              <code className="font-mono-ltr">Contents: Read-only</code> بسازید؛ WindGuide آن را با
              رمزنگاری بومی ویندوز (DPAPI) ذخیره می‌کند.
            </p>
          </div>
        )}
      </section>

      {/* 1. Windscribe CLI Path & Health Check */}
      <section className="fluent-card p-5 space-y-3.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>مسیر اجرایی Windscribe CLI</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            در صورت خالی گذاشتن، WindGuide به‌صورت خودکار مسیر پیش‌فرض Windows را جستجو می‌کند.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={cliPathDraft}
            onChange={(e) => setCliPathDraft(e.target.value)}
            onBlur={handleSaveCliPath}
            placeholder="C:\Program Files\Windscribe\windscribe-cli.exe"
            className="fluent-input flex-1 min-w-[260px] font-mono-ltr text-xs text-left"
          />
          <button
            id="btn-pick-cli"
            type="button"
            onClick={handleBrowseCli}
            className="fluent-btn-secondary text-xs"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>انتخاب فایل</span>
          </button>
          <button
            id="btn-test-cli"
            type="button"
            disabled={testingCli}
            onClick={handleRunCliTest}
            className="fluent-btn-primary text-xs py-2"
          >
            {testingCli ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>تست اتصال CLI</span>
          </button>
        </div>

        {cliTestResult && (
          <div
            className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
              cliTestResult.ok
                ? 'border-emerald-500/35 bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200'
                : 'border-rose-500/35 bg-rose-50 text-rose-900 dark:bg-rose-500/10 dark:text-rose-200'
            }`}
          >
            {cliTestResult.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5 min-w-0">
              <p className="font-medium">{cliTestResult.messageFa}</p>
              <p className="font-mono-ltr text-left text-[11px] opacity-80 truncate">
                {cliTestResult.resolvedPath}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* 2. Appearance, Tray & Scan Parameters */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="fluent-card p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">ظاهر و رفتار سیستم</h2>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                پوسته رابط کاربری
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                حالت تیره Obsidian یا روشن Fluent
              </div>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#1F2937] bg-slate-100 dark:bg-[#0B1120] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => void onUpdateSettings({ theme: 'dark' })}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  settings.theme === 'dark'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>تیره</span>
              </button>
              <button
                type="button"
                onClick={() => void onUpdateSettings({ theme: 'light' })}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  settings.theme === 'light'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>روشن</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200/80 dark:border-[#1F2937]">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                انتقال به System Tray هنگام بستن
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                برنامه در پس‌زمینه کنار ساعت ویندوز فعال می‌ماند
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.minimizeToTray}
              onClick={() => void onUpdateSettings({ minimizeToTray: !settings.minimizeToTray })}
              className={`relative w-11 h-6 rounded-full transition-colors ${
                settings.minimizeToTray ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  settings.minimizeToTray ? 'right-0.5' : 'right-[22px]'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="fluent-card p-5 space-y-3.5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">پارامترهای اسکن هوشمند</h2>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                تایم‌اوت اتصال (ثانیه)
              </label>
              <input
                type="number"
                min={8}
                max={30}
                value={timeoutDraft}
                onChange={(e) => {
                  const v = e.target.value;
                  setTimeoutDraft(v);
                  const num = Number.parseInt(v, 10);
                  if (num >= 8 && num <= 30 && String(num) === v.trim()) {
                    void onUpdateSettings({ scanConnectTimeoutSec: num });
                  }
                }}
                onBlur={() =>
                  commitScanNumber('scanConnectTimeoutSec', timeoutDraft, 8, 30, setTimeoutDraft)
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitScanNumber('scanConnectTimeoutSec', timeoutDraft, 8, 30, setTimeoutDraft);
                  }
                }}
                className="fluent-input w-full font-mono-ltr text-center text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                تعداد اسکن سریع
              </label>
              <input
                type="number"
                min={1}
                max={15}
                value={quickDraft}
                onChange={(e) => {
                  const v = e.target.value;
                  setQuickDraft(v);
                  const num = Number.parseInt(v, 10);
                  if (num >= 1 && num <= 15 && String(num) === v.trim()) {
                    void onUpdateSettings({ quickScanCount: num });
                  }
                }}
                onBlur={() => commitScanNumber('quickScanCount', quickDraft, 1, 15, setQuickDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitScanNumber('quickScanCount', quickDraft, 1, 15, setQuickDraft);
                  }
                }}
                className="fluent-input w-full font-mono-ltr text-center text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                تعداد اسکن عمیق
              </label>
              <input
                type="number"
                min={2}
                max={30}
                value={deepDraft}
                onChange={(e) => {
                  const v = e.target.value;
                  setDeepDraft(v);
                  const num = Number.parseInt(v, 10);
                  if (num >= 2 && num <= 30 && String(num) === v.trim()) {
                    void onUpdateSettings({ deepScanCount: num });
                  }
                }}
                onBlur={() => commitScanNumber('deepScanCount', deepDraft, 2, 30, setDeepDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitScanNumber('deepScanCount', deepDraft, 2, 30, setDeepDraft);
                  }
                }}
                className="fluent-input w-full font-mono-ltr text-center text-xs"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            برای هر کاندیدا ابتدا قطع اتصال کامل تایید می‌شود و سپس ۳ تست واقعی HTTP 204 از داخل تونل
            اجرا می‌گردد.
          </p>
        </div>
      </section>

      {/* 3. Editable Carrier Candidate Cities & Priority Protocols */}
      <section className="fluent-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              سفارشی‌سازی شهرها و پروتکل‌های پیشنهادی هر اپراتور
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              اولویت کاندیداها در اسکن هوشمند و پیشنهاد پایه بر اساس این لیست تنظیم می‌شود.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetCarrierProfile}
            className="fluent-btn-secondary py-1.5 px-3 text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>بازگردانی پیش‌فرض {CARRIER_PRESETS[selectedCarrier].shortLabel}</span>
          </button>
        </div>

        {/* Carrier Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {CARRIER_ORDER.map((cid) => (
            <button
              key={cid}
              type="button"
              onClick={() => setSelectedCarrier(cid)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors ${
                selectedCarrier === cid
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-[#0B1120] dark:text-slate-300 dark:border-[#1F2937]'
              }`}
            >
              {CARRIER_PRESETS[cid].shortLabel}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Candidate Cities Editor */}
          <div className="fluent-subcard p-3.5 space-y-3">
            <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
              شهرهای اولویت‌دار ({activeProfile.candidateCities.length})
            </h3>

            <div className="flex gap-1.5">
              <input
                type="text"
                value={newCityInput}
                onChange={(e) => setNewCityInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAddCity();
                }}
                placeholder="مثلاً: Munich یا Milan"
                className="fluent-input flex-1 text-xs font-mono-ltr text-left"
              />
              <button
                type="button"
                onClick={() => void handleAddCity()}
                className="fluent-btn-primary px-3 py-1.5 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن</span>
              </button>
            </div>

            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {activeProfile.candidateCities.map((city, idx) => (
                <div
                  key={city}
                  className="flex items-center justify-between rounded-md border border-slate-200/80 dark:border-[#1F2937] bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono-ltr text-[10px] text-slate-400 w-4">{idx + 1}.</span>
                    <span className="font-mono-ltr font-semibold text-slate-800 dark:text-slate-100">
                      {city}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void handleMoveCity(idx, -1)}
                      className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-30"
                      title="اولویت بالاتر"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeProfile.candidateCities.length - 1}
                      onClick={() => void handleMoveCity(idx, 1)}
                      className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-30"
                      title="اولویت پایین‌تر"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={activeProfile.candidateCities.length <= 1}
                      onClick={() => void handleRemoveCity(city)}
                      className="p-1 text-slate-400 hover:text-rose-500 disabled:opacity-30"
                      title="حذف شهر"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Priority Protocol:Port Editor */}
          <div className="fluent-subcard p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                اولویت پروتکل و پورت ({activeProfile.priorityProtocols.length})
              </h3>
              <button
                type="button"
                disabled={loadingPorts}
                onClick={() => void handleLoadCliPorts(newProto)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loadingPorts ? 'animate-spin' : ''}`} />
                <span>دریافت پورت از CLI</span>
              </button>
            </div>

            <div className="flex gap-1.5">
              <select
                value={newProto}
                onChange={(e) => {
                  const p = e.target.value as WindscribeProtocol;
                  setNewProto(p);
                  const defaults = DEFAULT_PROTOCOL_PORTS[p] ?? [443];
                  setLivePorts(defaults);
                  setNewPort(defaults[0]);
                }}
                className="fluent-input flex-1 text-xs font-mono-ltr"
              >
                {ALL_PROTOCOLS.map((p) => (
                  <option key={p} value={p}>
                    {formatProtocolLabel(p)}
                  </option>
                ))}
              </select>

              <select
                value={newPort}
                onChange={(e) => setNewPort(Number(e.target.value))}
                className="fluent-input w-24 text-xs font-mono-ltr"
              >
                {livePorts.map((pt) => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => void handleAddProtocolPort()}
                className="fluent-btn-primary px-3 py-1.5 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن</span>
              </button>
            </div>

            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {activeProfile.priorityProtocols.map((item, idx) => (
                <div
                  key={`${item.protocol}:${item.port}`}
                  className="flex items-center justify-between rounded-md border border-slate-200/80 dark:border-[#1F2937] bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono-ltr text-[10px] text-slate-400 w-4">{idx + 1}.</span>
                    <span className="font-mono-ltr font-semibold text-blue-600 dark:text-blue-400">
                      {formatProtocolLabel(item.protocol)}:{item.port}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void handleMoveProtocolPort(idx, -1)}
                      className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-30"
                      title="اولویت بالاتر"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeProfile.priorityProtocols.length - 1}
                      onClick={() => void handleMoveProtocolPort(idx, 1)}
                      className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-30"
                      title="اولویت پایین‌تر"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={activeProfile.priorityProtocols.length <= 1}
                      onClick={() => void handleRemoveProtocolPort(idx)}
                      className="p-1 text-slate-400 hover:text-rose-500 disabled:opacity-30"
                      title="حذف"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Personal History Backup (Export / Import / Reset JSON) */}
      <section className="fluent-card p-5 space-y-3.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            مدیریت و پشتیبان‌گیری تاریخچه یادگیری (JSON)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            تمام سوابق امتیاز پایداری و آی‌پی‌ها به‌صورت اتمیک و بدون وابستگی بومی در پوشه کاربر ذخیره
            می‌شوند.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            id="btn-export-history"
            type="button"
            onClick={() => void onExportHistory()}
            className="fluent-btn-secondary text-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>خروجی گرفتن (Export JSON)</span>
          </button>

          <button
            id="btn-import-history"
            type="button"
            onClick={() => void onImportHistory()}
            className="fluent-btn-secondary text-xs"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>بازیابی (Import JSON)</span>
          </button>

          {!confirmReset ? (
            <button
              id="btn-reset-history"
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:text-rose-300 px-3.5 py-2 text-xs font-medium transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>بازنشانی کامل تاریخچه</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 px-3 py-1.5 text-xs">
              <span className="text-rose-800 dark:text-rose-200 font-medium">
                مطمئنید؟ تمام سوابق پاک می‌شود
              </span>
              <button
                type="button"
                onClick={async () => {
                  await onResetHistory();
                  setConfirmReset(false);
                }}
                className="rounded bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1 text-[11px] font-semibold"
              >
                بله، پاک کن
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="text-slate-600 dark:text-slate-300 hover:underline text-[11px]"
              >
                انصراف
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
