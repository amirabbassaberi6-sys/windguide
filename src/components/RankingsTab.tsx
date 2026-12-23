import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Copy,
  Lock,
  Play,
  Radar,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Unlock,
} from 'lucide-react';
import { CARRIER_ORDER, CARRIER_PRESETS, formatProtocolLabel } from '@shared/presets';
import { computeStabilityScore } from '@shared/scoring';
import { CarrierId, ServerHistoryRecord, WindscribeLocation, WindscribeProtocol } from '@shared/types';

interface RankingsTabProps {
  activeCarrierId: CarrierId;
  history: ServerHistoryRecord[];
  locations: WindscribeLocation[];
  proLockedCities: string[];
  cliReady: boolean;
  busy: boolean;
  onConnect: (
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    options?: { connectTarget?: string; nickname?: string }
  ) => void;
  onDeleteRecord: (id: string) => void;
  onClearProLocked: () => void;
  onCopyText: (text: string, label: string) => void;
  onGoToDashboard: () => void;
}

type SortKey = 'score' | 'latency' | 'recent';

function formatRelativeTimeFa(iso: string | null): string {
  if (!iso) return '—';
  const diffMs = Date.now() - Date.parse(iso);
  if (Number.isNaN(diffMs) || diffMs < 0) return 'هم‌اکنون';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'لحظاتی پیش';
  if (mins < 60) return `${mins} دقیقه پیش`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ساعت پیش`;
  const days = Math.floor(hours / 24);
  return `${days} روز پیش`;
}

export const RankingsTab: React.FC<RankingsTabProps> = ({
  activeCarrierId,
  history,
  locations,
  proLockedCities,
  cliReady,
  busy,
  onConnect,
  onDeleteRecord,
  onClearProLocked,
  onCopyText,
  onGoToDashboard,
}) => {
  const [filterCarrier, setFilterCarrier] = useState<CarrierId | 'all'>(activeCarrierId);
  const [userPickedFilter, setUserPickedFilter] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('score');

  useEffect(() => {
    if (!userPickedFilter) {
      setFilterCarrier(activeCarrierId);
    }
  }, [activeCarrierId, userPickedFilter]);

  const countsByCarrier = useMemo(() => {
    const map: Record<string, number> = { all: history.length };
    for (const cid of CARRIER_ORDER) map[cid] = 0;
    for (const rec of history) {
      map[rec.carrierId] = (map[rec.carrierId] ?? 0) + 1;
    }
    return map;
  }, [history]);

  const rows = useMemo(() => {
    const filtered =
      filterCarrier === 'all'
        ? history
        : history.filter((r) => r.carrierId === filterCarrier);

    return filtered
      .map((rec) => ({
        rec,
        score: computeStabilityScore(rec),
      }))
      .sort((a, b) => {
        if (sortBy === 'latency') {
          const la = a.rec.avgLatencyMs ?? 99999;
          const lb = b.rec.avgLatencyMs ?? 99999;
          if (la !== lb) return la - lb;
          return b.score.total - a.score.total;
        }
        if (sortBy === 'recent') {
          const ta = a.rec.lastSuccessAt ? Date.parse(a.rec.lastSuccessAt) : 0;
          const tb = b.rec.lastSuccessAt ? Date.parse(b.rec.lastSuccessAt) : 0;
          return tb - ta;
        }
        if (b.score.total !== a.score.total) return b.score.total - a.score.total;
        return (a.rec.avgLatencyMs ?? 99999) - (b.rec.avgLatencyMs ?? 99999);
      });
  }, [history, filterCarrier, sortBy]);

  return (
    <div className="space-y-4 pb-6 animate-fade-slide">
      {/* Carrier Filter & Sort Bar */}
      <div className="fluent-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {CARRIER_ORDER.map((cid) => {
            const active = filterCarrier === cid;
            return (
              <button
                key={cid}
                type="button"
                onClick={() => {
                  setUserPickedFilter(true);
                  setFilterCarrier(cid);
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/70 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.1]'
                }`}
              >
                <span>{CARRIER_PRESETS[cid].shortLabel}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono-ltr ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-white/80 text-slate-500 dark:bg-white/[0.08] dark:text-slate-400'
                  }`}
                >
                  {countsByCarrier[cid] ?? 0}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setUserPickedFilter(true);
              setFilterCarrier('all');
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all flex items-center gap-1.5 ${
              filterCarrier === 'all'
                ? 'bg-[#2563EB] text-white shadow-sm'
                : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/70 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.1]'
            }`}
          >
            <span>همه</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono-ltr ${
                filterCarrier === 'all'
                  ? 'bg-white/20 text-white'
                  : 'bg-white/80 text-slate-500 dark:bg-white/[0.08] dark:text-slate-400'
              }`}
            >
              {countsByCarrier.all}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
          <select
            aria-label="مرتب‌سازی تاریخچه"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="fluent-input py-1.5 px-2.5 text-xs"
          >
            <option value="score">مرتب‌سازی: امتیاز پایداری</option>
            <option value="latency">مرتب‌سازی: کمترین پینگ</option>
            <option value="recent">مرتب‌سازی: آخرین اتصال موفق</option>
          </select>
        </div>
      </div>

      {/* Rankings Table */}
      <div className="fluent-card overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl mx-auto bg-slate-100 dark:bg-[#0B1120] border border-slate-200 dark:border-[#1F2937] flex items-center justify-center text-slate-400">
              <Radar className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              هنوز سابقه‌ای برای{' '}
              {filterCarrier === 'all' ? 'هیچ اپراتوری' : CARRIER_PRESETS[filterCarrier].nameFa} ثبت
              نشده است
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              WindGuide تنها نتایج واقعی اتصال‌ها و اسکن‌های هوشمند شما را ذخیره می‌کند. از داشبورد
              یک «اسکن هوشمند» اجرا کنید تا سریع‌ترین سرورها و آی‌پی‌های پایدار برای این سیم‌کارت
              ثبت شوند.
            </p>
            <button type="button" onClick={onGoToDashboard} className="fluent-btn-primary text-xs">
              رفتن به داشبورد و اجرای اسکن
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#1F2937] bg-slate-50/80 dark:bg-[#0B1120]/60 text-slate-500 dark:text-slate-400">
                  <th className="text-right px-4 py-3 font-semibold">#</th>
                  <th className="text-right px-3 py-3 font-semibold">سرور (City)</th>
                  {filterCarrier === 'all' && (
                    <th className="text-right px-3 py-3 font-semibold">اپراتور</th>
                  )}
                  <th className="text-right px-3 py-3 font-semibold">پروتکل : پورت</th>
                  <th className="text-right px-3 py-3 font-semibold">آخرین آی‌پی</th>
                  <th className="text-right px-3 py-3 font-semibold">میانگین پینگ</th>
                  <th className="text-right px-3 py-3 font-semibold">موفقیت / بازخورد</th>
                  <th className="text-right px-3 py-3 font-semibold">امتیاز پایداری</th>
                  <th className="text-left px-4 py-3 font-semibold">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1F2937]/80">
                {rows.map(({ rec, score }, index) => {
                  const barColor =
                    score.total >= 75
                      ? 'bg-emerald-500'
                      : score.total >= 45
                        ? 'bg-amber-500'
                        : 'bg-rose-500';
                  const cityLower = rec.city.toLowerCase();
                  const nickLower = (rec.nickname ?? '').toLowerCase();
                  const cityMatches = locations.filter(
                    (loc) => !loc.isDisabled && loc.city.toLowerCase() === cityLower
                  );
                  const matchedLoc = nickLower
                    ? cityMatches.find((loc) => loc.nickname.toLowerCase() === nickLower)
                    : [...cityMatches].sort((a, b) => {
                        if (a.isProOnly !== b.isProOnly) return a.isProOnly ? 1 : -1;
                        if (a.is10Gbps !== b.is10Gbps) return a.is10Gbps ? -1 : 1;
                        return 0;
                      })[0];
                  const connectTarget = matchedLoc?.connectTarget || rec.nickname || rec.city;

                  return (
                    <tr
                      key={rec.id}
                      className="hover:bg-slate-50/90 dark:hover:bg-[#162033]/50 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono-ltr text-right text-slate-400">
                        {index + 1}
                      </td>
                      <td className="px-3 py-3">
                        <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span className="font-mono-ltr font-bold text-slate-900 dark:text-white">
                            {rec.city}
                          </span>
                          {rec.nickname && (
                            <span className="font-mono-ltr text-[10px] text-slate-500 dark:text-slate-400">
                              ({rec.nickname})
                            </span>
                          )}
                          {rec.isFavoriteIp && (
                            <span title="آی‌پی ذخیره‌شده (Favorite)" className="shrink-0">
                              <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          آخرین موفقیت: {formatRelativeTimeFa(rec.lastSuccessAt)}
                        </div>
                      </td>
                      {filterCarrier === 'all' && (
                        <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                          {CARRIER_PRESETS[rec.carrierId]?.shortLabel}
                        </td>
                      )}
                      <td className="px-3 py-3 font-mono-ltr text-right font-medium text-blue-600 dark:text-blue-400">
                        {formatProtocolLabel(rec.protocol)}:{rec.port}
                      </td>
                      <td className="px-3 py-3">
                        {rec.assignedIp ? (
                          <div className="inline-flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono-ltr text-slate-700 dark:text-slate-300">
                              {rec.assignedIp}
                            </span>
                            <button
                              type="button"
                              onClick={() => onCopyText(rec.assignedIp, 'آی‌پی')}
                              className="text-slate-400 hover:text-blue-500"
                              title="کپی آی‌پی"
                              aria-label="کپی آی‌پی"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            {rec.seenIps && rec.seenIps.length > 1 && (
                              <span
                                title={`همه آی‌پی‌های ثبت‌شده: ${rec.seenIps.join(', ')}`}
                                className="rounded bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 px-1 py-0.5 font-mono-ltr text-[10px]"
                              >
                                +{rec.seenIps.length - 1} IP
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono-ltr text-right">
                        {rec.avgLatencyMs !== null ? (
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {rec.avgLatencyMs} ms
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="font-mono-ltr text-slate-700 dark:text-slate-300">
                            {rec.successCount}/{rec.successCount + rec.failCount}
                          </span>
                          {(rec.thumbsUpCount > 0 || rec.thumbsDownCount > 0) && (
                            <span className="inline-flex items-center gap-1.5 text-slate-500">
                              <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                                <ThumbsUp className="w-3 h-3" />
                                {rec.thumbsUpCount}
                              </span>
                              <span className="inline-flex items-center gap-0.5 text-rose-500">
                                <ThumbsDown className="w-3 h-3" />
                                {rec.thumbsDownCount}
                              </span>
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className="px-3 py-3"
                        title={`موفقیت: ${score.successPts}/45 • پینگ: ${score.latencyPts}/30 • تازگی: ${score.recencyPts}/15 • بازخورد: ${score.feedbackPts}/10`}
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-[#1F2937] overflow-hidden">
                            <div className={`h-full ${barColor}`} style={{ width: `${score.total}%` }} />
                          </div>
                          <span className="font-mono-ltr font-bold text-slate-800 dark:text-slate-100">
                            {score.total}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-left">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!cliReady || busy}
                            onClick={() =>
                              onConnect(rec.city, rec.protocol, rec.port, {
                                connectTarget,
                                nickname: matchedLoc?.nickname || rec.nickname,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            <Play className="w-3 h-3" />
                            <span>اتصال</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRecord(rec.id)}
                            title="حذف این رکورد"
                            aria-label="حذف این رکورد"
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pro-Locked Cities Discovered */}
      {proLockedCities.length > 0 && (
        <div className="fluent-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="text-xs">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                سرورهای نیازمند Pro (رد خودکار در اسکن‌های بعدی)
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {proLockedCities.map((city) => (
                  <span
                    key={city}
                    className="font-mono-ltr rounded-md bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25 px-2 py-0.5 text-[11px]"
                  >
                    {city}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClearProLocked}
            className="fluent-btn-secondary text-xs py-1.5 px-3"
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>بازنشانی لیست Pro</span>
          </button>
        </div>
      )}
    </div>
  );
};
