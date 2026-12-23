import React from 'react';
import {
  ArrowDownToLine,
  Download,
  Minus,
  Moon,
  Sparkles,
  Square,
  Sun,
  X,
} from 'lucide-react';
import { CARRIER_PRESETS } from '@shared/presets';
import { CarrierDetectionResult, UpdaterStatus, WindscribeStatus } from '@shared/types';

interface TitlebarProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  carrier: CarrierDetectionResult;
  vpnStatus: WindscribeStatus;
  benchmarkActive: boolean;
  updater: UpdaterStatus;
  onOpenUpdates: () => void;
  onWindowAction: (action: 'minimize' | 'maximize' | 'close' | 'tray') => void;
}

export const Titlebar: React.FC<TitlebarProps> = ({
  theme,
  onToggleTheme,
  carrier,
  vpnStatus,
  benchmarkActive,
  updater,
  onOpenUpdates,
  onWindowAction,
}) => {
  const isConnected =
    vpnStatus.state === 'connected' || vpnStatus.state === 'connected_unverified';
  const carrierLabel = CARRIER_PRESETS[carrier.carrierId]?.shortLabel ?? 'سایر';

  let dotColor = 'bg-slate-400/80';
  let statusSummary = 'آماده';
  if (benchmarkActive) {
    dotColor = 'bg-amber-500 animate-pulse';
    statusSummary = 'در حال اسکن';
  } else if (vpnStatus.issue === 'corrupted_install') {
    dotColor = 'bg-rose-500';
    statusSummary = 'نصب ناقص';
  } else if (vpnStatus.issue === 'not_installed') {
    dotColor = 'bg-rose-500';
    statusSummary = 'نصب نیست';
  } else if (vpnStatus.issue === 'updating') {
    dotColor = 'bg-blue-500 animate-pulse';
    statusSummary = 'در حال آپدیت';
  } else if (vpnStatus.issue === 'app_not_running') {
    dotColor = 'bg-amber-500';
    statusSummary = 'Windscribe بسته';
  } else if (vpnStatus.issue === 'not_logged_in') {
    dotColor = 'bg-amber-500';
    statusSummary = 'نیاز به ورود';
  } else if (vpnStatus.issue === 'error') {
    dotColor = 'bg-rose-500';
    statusSummary = 'خطای CLI';
  } else if (vpnStatus.state === 'disconnecting') {
    dotColor = 'bg-amber-500 animate-pulse';
    statusSummary = 'در حال قطع...';
  } else if (isConnected) {
    dotColor =
      vpnStatus.unverifiedTunnel || vpnStatus.networkDisruptionWarning
        ? 'bg-amber-400'
        : 'bg-emerald-500';
    statusSummary = vpnStatus.city ? `متصل • ${vpnStatus.city}` : 'متصل';
  } else if (vpnStatus.state === 'connecting') {
    dotColor = 'bg-amber-500 animate-pulse';
    statusSummary = 'در حال اتصال...';
  }

  const hasUpdateBadge =
    updater.phase === 'available' ||
    updater.phase === 'downloading' ||
    updater.phase === 'downloaded';

  return (
    <header className="titlebar-drag h-11 shrink-0 flex items-center justify-between px-4 bg-[#F6F8FB]/90 dark:bg-[#0A0F1A]/90 backdrop-blur-md">
      {/* Minimal Brand & Quiet Status Pill (Right side in RTL) */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-[#3B82F6] to-[#1D4ED8] flex items-center justify-center shadow-sm">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 2.5L20 6V12.2C20 17.1 16.6 21 12 22C7.4 21 4 17.1 4 12.2V6L12 2.5Z"
                fill="#FFFFFF"
                fillOpacity="0.16"
              />
              <path
                d="M7.5 10L9.8 16L12 11.2L14.2 16L16.5 10"
                stroke="#FFFFFF"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span className="text-[13px] font-bold tracking-tight text-slate-900 dark:text-slate-100">
            WindGuide
          </span>
        </div>

        <div className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white/80 dark:bg-white/[0.05] border border-slate-200/60 dark:border-white/[0.06] px-2.5 py-0.5 text-[11px] text-slate-600 dark:text-slate-300">
          <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
          <span className="font-medium">{carrierLabel}</span>
          <span className="opacity-40">·</span>
          <span className="text-slate-500 dark:text-slate-400">{statusSummary}</span>
        </div>
      </div>

      {/* Clean Window & Utility Controls (Left side in RTL) */}
      <div className="titlebar-no-drag flex items-center gap-1">
        {hasUpdateBadge && updater.updateInfo && (
          <button
            id="btn-titlebar-update"
            type="button"
            onClick={onOpenUpdates}
            className={`h-7 px-2.5 ml-1 rounded-full inline-flex items-center gap-1.5 text-[11px] font-semibold transition-all ${
              updater.phase === 'downloaded'
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                : 'bg-blue-600/10 hover:bg-blue-600/20 text-blue-600 dark:text-blue-300'
            }`}
          >
            {updater.phase === 'downloaded' ? (
              <>
                <Sparkles className="w-3 h-3" />
                <span>نصب v{updater.updateInfo.version}</span>
              </>
            ) : updater.phase === 'downloading' ? (
              <>
                <Download className="w-3 h-3 animate-bounce" />
                <span className="font-mono-ltr">{updater.downloadProgress?.percent ?? 0}%</span>
              </>
            ) : (
              <>
                <Download className="w-3 h-3" />
                <span>نسخه جدید {updater.updateInfo.version}</span>
              </>
            )}
          </button>
        )}

        <button
          id="btn-toggle-theme"
          type="button"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'حالت روشن' : 'حالت تیره'}
          aria-label={theme === 'dark' ? 'تغییر به حالت روشن' : 'تغییر به حالت تیره'}
          className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.07] transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        <button
          id="btn-minimize-tray"
          type="button"
          onClick={() => onWindowAction('tray')}
          title="کوچک کردن در نوار ساعت (Tray)"
          aria-label="انتقال به نوار ساعت"
          className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.07] transition-colors"
        >
          <ArrowDownToLine className="w-3.5 h-3.5" />
        </button>

        <button
          id="btn-win-minimize"
          type="button"
          onClick={() => onWindowAction('minimize')}
          title="کوچک کردن"
          aria-label="کوچک کردن پنجره"
          className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-white/[0.07] transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          id="btn-win-maximize"
          type="button"
          onClick={() => onWindowAction('maximize')}
          title="بزرگ‌نمایی"
          aria-label="بزرگ‌نمایی پنجره"
          className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-white/[0.07] transition-colors"
        >
          <Square className="w-3 h-3" />
        </button>

        <button
          id="btn-win-close"
          type="button"
          onClick={() => onWindowAction('close')}
          title="بستن"
          aria-label="بستن پنجره"
          className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-rose-500 hover:text-white dark:text-slate-400 dark:hover:bg-rose-600 dark:hover:text-white transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
