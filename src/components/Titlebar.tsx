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

  let dotColor = 'bg-slate-400';
  let statusSummary = 'قطع';
  if (benchmarkActive) {
    dotColor = 'bg-amber-500 animate-pulse';
    statusSummary = 'در حال اسکن هوشمند';
  } else if (isConnected) {
    dotColor = vpnStatus.unverifiedTunnel ? 'bg-amber-400' : 'bg-emerald-500';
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
    <header className="titlebar-drag h-11 shrink-0 flex items-center justify-between px-3 border-b bg-white/95 border-slate-200 dark:bg-[#080D19]/95 dark:border-[#1F2937]">
      {/* Brand & Live Mini Indicator (Start / Right side in RTL) */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-[#2563EB] flex items-center justify-center shadow-sm">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 2.5L20 6V12.2C20 17.1 16.6 21 12 22C7.4 21 4 17.1 4 12.2V6L12 2.5Z"
                fill="#0B1120"
                fillOpacity="0.92"
              />
              <path
                d="M7.5 10L9.8 16L12 11.2L14.2 16L16.5 10"
                stroke="#60A5FA"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
            WindGuide
          </span>
          <span className="font-mono-ltr text-[10px] text-slate-400 dark:text-slate-500">
            v{updater.currentVersion}
          </span>
        </div>

        <span className="h-4 w-px bg-slate-200 dark:bg-[#1F2937]" />

        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <span className={`w-2 h-2 rounded-full ${dotColor}`} />
          <span className="font-medium text-slate-700 dark:text-slate-300">{carrierLabel}</span>
          <span className="text-slate-400 dark:text-slate-600">•</span>
          <span>{statusSummary}</span>
        </div>
      </div>

      {/* Controls (End / Left side in RTL) */}
      <div className="titlebar-no-drag flex items-center gap-1">
        {hasUpdateBadge && updater.updateInfo && (
          <button
            id="btn-titlebar-update"
            type="button"
            onClick={onOpenUpdates}
            className={`h-7 px-2.5 ml-1 rounded-md inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors ${
              updater.phase === 'downloaded'
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-blue-600/15 hover:bg-blue-600/25 text-blue-600 dark:text-blue-300 border border-blue-500/30'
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
                <span>آپدیت v{updater.updateInfo.version}</span>
              </>
            )}
          </button>
        )}

        <button
          id="btn-toggle-theme"
          type="button"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'تغییر به حالت روشن' : 'تغییر به حالت تیره'}
          className="h-7 w-8 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-[#1F2937] transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          id="btn-minimize-tray"
          type="button"
          onClick={() => onWindowAction('tray')}
          title="انتقال به System Tray"
          className="h-7 px-2 rounded-md flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-[#1F2937] transition-colors"
        >
          <ArrowDownToLine className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Tray</span>
        </button>

        <span className="h-4 w-px mx-1 bg-slate-200 dark:bg-[#1F2937]" />

        <button
          id="btn-win-minimize"
          type="button"
          onClick={() => onWindowAction('minimize')}
          title="کوچک کردن"
          className="h-7 w-8 rounded-md flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#1F2937] transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          id="btn-win-maximize"
          type="button"
          onClick={() => onWindowAction('maximize')}
          title="بزرگ‌نمایی / بازگردانی"
          className="h-7 w-8 rounded-md flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#1F2937] transition-colors"
        >
          <Square className="w-3 h-3" />
        </button>

        <button
          id="btn-win-close"
          type="button"
          onClick={() => onWindowAction('close')}
          title="بستن"
          className="h-7 w-8 rounded-md flex items-center justify-center text-slate-500 hover:bg-rose-500 hover:text-white dark:text-slate-400 dark:hover:bg-rose-600 dark:hover:text-white transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
