import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Globe,
  Lock,
  Play,
  Radar,
  RefreshCw,
  Search,
  Server,
  Star,
  Zap,
} from 'lucide-react';
import {
  ALL_PROTOCOLS,
  CARRIER_PRESETS,
  DEFAULT_PROTOCOL_PORTS,
  formatProtocolLabel,
} from '@shared/presets';
import { computeStabilityScore } from '@shared/scoring';
import {
  getCountryLabelFa,
  matchesCountryFilter,
  PRIORITY_COUNTRIES,
} from '@shared/serverCatalog';
import {
  BenchmarkMode,
  CarrierId,
  CountryFilterId,
  LocationsResult,
  ServerHistoryRecord,
  WindscribeLocation,
  WindscribeProtocol,
} from '@shared/types';

interface ServersTabProps {
  activeCarrierId: CarrierId;
  locations: LocationsResult;
  history: ServerHistoryRecord[];
  proLockedCities: string[];
  cliReady: boolean;
  busy: boolean;
  refreshingLocations: boolean;
  onRefreshLocations: () => void;
  onConnect: (
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    options?: { connectTarget?: string; nickname?: string; isStatic?: boolean }
  ) => void;
  onScanCountry: (mode: BenchmarkMode, countryScope: CountryFilterId) => void;
  onCopyText: (text: string, label: string) => void;
}

const BASE_COUNTRY_TABS: Array<{ id: CountryFilterId; label: string; code?: string }> = [
  { id: 'top5', label: '۵ کشور منتخب' },
  { id: 'us', label: 'آمریکا', code: 'US' },
  { id: 'de', label: 'آلمان', code: 'DE' },
  { id: 'nl', label: 'هلند', code: 'NL' },
  { id: 'jp', label: 'ژاپن', code: 'JP' },
  { id: 'uk', label: 'انگلیس', code: 'GB' },
];

export const ServersTab: React.FC<ServersTabProps> = ({
  activeCarrierId,
  locations,
  history,
  proLockedCities,
  cliReady,
  busy,
  refreshingLocations,
  onRefreshLocations,
  onConnect,
  onScanCountry,
  onCopyText,
}) => {
  const defaultProto = CARRIER_PRESETS[activeCarrierId].priorityProtocols[0] ?? {
    protocol: 'wireguard' as WindscribeProtocol,
    port: 443,
  };

  const [countryFilter, setCountryFilter] = useState<CountryFilterId>('top5');
  const [searchQuery, setSearchQuery] = useState('');
  const [hideProLocked, setHideProLocked] = useState(false);
  const [selectedProto, setSelectedProto] = useState<WindscribeProtocol>(defaultProto.protocol);
  const [selectedPort, setSelectedPort] = useState<number>(defaultProto.port);

  const lockedSet = useMemo(
    () => new Set(proLockedCities.map((c) => c.toLowerCase())),
    [proLockedCities]
  );

  // Index recorded IPs & best stats per city::nickname (falling back to city::* only for nickname-less records)
  const serverMetrics = useMemo(() => {
    const ipsByKey = new Map<string, Set<string>>();
    const bestStatsByKey = new Map<
      string,
      { avgLatencyMs: number | null; score: number; successCount: number }
    >();

    const addIps = (key: string, rec: ServerHistoryRecord) => {
      if (!ipsByKey.has(key)) ipsByKey.set(key, new Set());
      const ipSet = ipsByKey.get(key)!;
      if (rec.assignedIp) ipSet.add(rec.assignedIp);
      if (rec.seenIps) {
        for (const ip of rec.seenIps) {
          if (ip) ipSet.add(ip);
        }
      }
    };

    const addStat = (key: string, rec: ServerHistoryRecord) => {
      if (rec.carrierId === activeCarrierId && rec.successCount > 0) {
        const sc = computeStabilityScore(rec).total;
        const prev = bestStatsByKey.get(key);
        if (!prev || sc > prev.score) {
          bestStatsByKey.set(key, {
            avgLatencyMs: rec.avgLatencyMs,
            score: sc,
            successCount: rec.successCount,
          });
        }
      }
    };

    for (const rec of history) {
      const cityLower = rec.city.toLowerCase();
      const nickLower = rec.nickname?.trim().toLowerCase();
      const key = nickLower ? `${cityLower}::${nickLower}` : `${cityLower}::*`;
      addIps(key, rec);
      addStat(key, rec);
    }

    const getIpsForLoc = (loc: WindscribeLocation) => {
      const cityLower = loc.city.toLowerCase();
      const nickLower = loc.nickname?.trim().toLowerCase();
      const out = new Set<string>();
      if (loc.pinnedIp) out.add(loc.pinnedIp);
      if (nickLower) {
        ipsByKey.get(`${cityLower}::${nickLower}`)?.forEach((ip) => out.add(ip));
      }
      ipsByKey.get(`${cityLower}::*`)?.forEach((ip) => out.add(ip));
      return Array.from(out);
    };

    const getStatsForLoc = (loc: WindscribeLocation) => {
      const cityLower = loc.city.toLowerCase();
      const nickLower = loc.nickname?.trim().toLowerCase();
      if (nickLower) {
        const exact = bestStatsByKey.get(`${cityLower}::${nickLower}`);
        if (exact) return exact;
      }
      return bestStatsByKey.get(`${cityLower}::*`);
    };

    return { getIpsForLoc, getStatsForLoc };
  }, [history, activeCarrierId]);

  const countsByFilter = useMemo(() => {
    const map: Record<CountryFilterId, number> = {
      all: locations.locations.length,
      top5: 0,
      us: 0,
      de: 0,
      nl: 0,
      jp: 0,
      uk: 0,
      other: 0,
    };
    for (const loc of locations.locations) {
      map[loc.country] = (map[loc.country] ?? 0) + 1;
      if (loc.country !== 'other') map.top5 += 1;
    }
    return map;
  }, [locations.locations]);

  const countryTabs = useMemo(() => {
    if (countsByFilter.other > 0) {
      return [...BASE_COUNTRY_TABS, { id: 'other' as CountryFilterId, label: 'سایر کشورها', code: 'INTL' }];
    }
    return BASE_COUNTRY_TABS;
  }, [countsByFilter.other]);

  useEffect(() => {
    if (countryFilter === 'other' && countsByFilter.other === 0) {
      setCountryFilter('top5');
    }
  }, [countryFilter, countsByFilter.other]);

  const filteredLocations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return locations.locations.filter((loc) => {
      // When searching, search across ALL countries (including "other") so nothing is hidden
      if (!q && !matchesCountryFilter(loc.country, countryFilter)) return false;
      const isLockedOnAccount =
        lockedSet.has(loc.city.toLowerCase()) || lockedSet.has(loc.connectTarget.toLowerCase());
      if (hideProLocked && (isLockedOnAccount || loc.isProOnly || loc.isDisabled)) return false;

      if (!q) return true;
      const locIps = serverMetrics.getIpsForLoc(loc);
      return (
        loc.city.toLowerCase().includes(q) ||
        loc.nickname.toLowerCase().includes(q) ||
        loc.region.toLowerCase().includes(q) ||
        getCountryLabelFa(loc.country).includes(q) ||
        locIps.some((ip) => ip.includes(q))
      );
    });
  }, [locations.locations, countryFilter, searchQuery, hideProLocked, lockedSet, serverMetrics]);

  // Group filtered locations by Country (USA -> Germany -> Netherlands -> Japan -> UK -> Others)
  const groupedSections = useMemo(() => {
    const order: Array<Exclude<CountryFilterId, 'all' | 'top5'>> = [
      'us',
      'de',
      'nl',
      'jp',
      'uk',
      'other',
    ];
    const buckets = new Map<Exclude<CountryFilterId, 'all' | 'top5'>, WindscribeLocation[]>();
    for (const k of order) buckets.set(k, []);
    for (const loc of filteredLocations) {
      buckets.get(loc.country)?.push(loc);
    }
    return order
      .map((countryId) => ({
        countryId,
        labelFa: getCountryLabelFa(countryId),
        code: PRIORITY_COUNTRIES.find((p) => p.id === countryId)?.code ?? 'INTL',
        items: buckets.get(countryId) ?? [],
      }))
      .filter((sec) => sec.items.length > 0);
  }, [filteredLocations]);

  const availablePorts = DEFAULT_PROTOCOL_PORTS[selectedProto] ?? [443];

  const activeFilterLabel =
    countryTabs.find((t) => t.id === countryFilter)?.label ?? 'کشورهای منتخب';

  return (
    <div className="space-y-4 pb-8 animate-fade-slide">
      {/* Top Info & Live Refresh Banner */}
      <div className="fluent-card p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>سرورها و آی‌پی‌ها</span>
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                  locations.supported
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                }`}
              >
                {locations.supported
                  ? `${locations.locations.length} سرور در ${locations.cities.length} شهر`
                  : `${locations.locations.length} سرور پایه`}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              کشور دلخواهتان را انتخاب کنید و با یک کلیک وصل شوید یا همه سرورهایش را اسکن کنید.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={refreshingLocations || busy}
              onClick={onRefreshLocations}
              className="fluent-btn-secondary rounded-full py-1.5 px-3.5 text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingLocations ? 'animate-spin' : ''}`} />
              <span>بروزرسانی لیست</span>
            </button>

            <button
              type="button"
              disabled={!cliReady || busy}
              onClick={() => onScanCountry('deep', countryFilter)}
              className="fluent-btn-primary rounded-full py-1.5 px-4 text-xs"
            >
              <Radar className="w-3.5 h-3.5" />
              <span>اسکن عمیق همه {activeFilterLabel}</span>
            </button>
          </div>
        </div>

        {/* Country Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-200/70 dark:border-white/[0.06]">
          {countryTabs.map((tab) => {
            const active = countryFilter === tab.id;
            const count = countsByFilter[tab.id] ?? 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCountryFilter(tab.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/70 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.1]'
                }`}
              >
                {tab.code && (
                  <span
                    className={`font-mono-ltr text-[10px] font-bold ${
                      active ? 'text-blue-100' : 'text-slate-400'
                    }`}
                  >
                    {tab.code}
                  </span>
                )}
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono-ltr ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-white/80 text-slate-500 dark:bg-white/[0.08] dark:text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + Protocol/Port Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="جستجوی شهر، دیتاسنتر یا آی‌پی"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجو در همه کشورها (شهر، دیتاسنتر یا آی‌پی)..."
              className="fluent-input w-full pr-9 pl-3 py-1.5 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400">پروتکل اتصال:</span>
            <select
              aria-label="پروتکل اتصال سرور"
              value={selectedProto}
              onChange={(e) => {
                const nextP = e.target.value as WindscribeProtocol;
                setSelectedProto(nextP);
                setSelectedPort((DEFAULT_PROTOCOL_PORTS[nextP] ?? [443])[0]);
              }}
              className="fluent-input py-1.5 px-2.5 text-xs font-mono-ltr"
            >
              {ALL_PROTOCOLS.map((p) => (
                <option key={p} value={p}>
                  {formatProtocolLabel(p)}
                </option>
              ))}
            </select>

            <select
              aria-label="پورت اتصال سرور"
              value={selectedPort}
              onChange={(e) => setSelectedPort(Number(e.target.value))}
              className="fluent-input py-1.5 px-2 text-xs font-mono-ltr w-20"
            >
              {availablePorts.map((pt) => (
                <option key={pt} value={pt}>
                  {pt}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none mr-1">
              <input
                type="checkbox"
                checked={hideProLocked}
                onChange={(e) => setHideProLocked(e.target.checked)}
                className="rounded border-slate-300 accent-[#2563EB]"
              />
              <span>مخفی کردن Pro و قفل‌شده‌ها</span>
            </label>
          </div>
        </div>
      </div>

      {/* Pro Static IPs Section (when present in user's Windscribe account) */}
      {locations.staticIps.length > 0 && (
        <section className="fluent-card p-4 space-y-2.5 border-blue-500/30">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
            <span>آی‌پی‌های ثابت اختصاصی شما (Static IPs)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {locations.staticIps.map((st) => (
              <div
                key={`${st.city}-${st.ip}`}
                className="fluent-subcard p-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-mono-ltr text-right text-xs font-bold text-slate-900 dark:text-white">
                    {st.city}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="font-mono-ltr text-xs text-blue-600 dark:text-blue-400">
                      {st.ip}
                    </span>
                    <button
                      type="button"
                      aria-label={`کپی آی‌پی ${st.ip}`}
                      onClick={() => onCopyText(st.ip, 'Static IP')}
                      className="text-slate-400 hover:text-blue-500"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!cliReady || busy}
                  onClick={() =>
                    onConnect(st.city, selectedProto, selectedPort, {
                      connectTarget: st.ip,
                      isStatic: true,
                    })
                  }
                  className="fluent-btn-primary py-1.5 px-3 text-[11px]"
                >
                  <Play className="w-3 h-3" />
                  <span>اتصال</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Grouped Countries & Datacenters List */}
      {groupedSections.length === 0 ? (
        <div className="fluent-card p-10 text-center space-y-2">
          <Server className="w-7 h-7 mx-auto text-slate-400" />
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            سروری با این فیلتر یا عبارت جستجو یافت نشد.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {groupedSections.map((section) => (
            <section key={section.countryId} className="fluent-card overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-[#1F2937] bg-slate-50/90 dark:bg-[#0B1120]/70 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono-ltr rounded bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/25 px-1.5 py-0.5 text-[10px] font-bold">
                    {section.code}
                  </span>
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                    {section.labelFa}
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    ({section.items.length} سرور / دیتاسنتر)
                  </span>
                </div>

                <button
                  type="button"
                  disabled={!cliReady || busy}
                  onClick={() => onScanCountry('deep', section.countryId)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400 disabled:opacity-40"
                >
                  <Radar className="w-3 h-3" />
                  <span>اسکن سرورهای {section.labelFa}</span>
                </button>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-[#1F2937]/80">
                {section.items.map((loc) => {
                  const isLockedOnAccount =
                    lockedSet.has(loc.city.toLowerCase()) ||
                    lockedSet.has(loc.connectTarget.toLowerCase());
                  const stats = serverMetrics.getStatsForLoc(loc);
                  const recordedIps = serverMetrics.getIpsForLoc(loc);

                  return (
                    <div
                      key={loc.id}
                      className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                        loc.isDisabled
                          ? 'opacity-50'
                          : 'hover:bg-slate-50/90 dark:hover:bg-[#162033]/45'
                      }`}
                    >
                      {/* City + Datacenter Nickname + Badges */}
                      <div className="min-w-[210px] flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono-ltr text-xs font-bold text-slate-900 dark:text-white">
                            {loc.city}
                          </span>
                          {loc.nickname && (
                            <span className="font-mono-ltr text-[11px] text-slate-500 dark:text-slate-400">
                              — {loc.nickname}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono-ltr">
                            ({loc.region})
                          </span>
                          {loc.is10Gbps && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25 px-1.5 py-0.5 font-mono-ltr text-[10px] font-semibold">
                              <Zap className="w-2.5 h-2.5" />
                              10G
                            </span>
                          )}
                          {loc.isProOnly && (
                            <span className="rounded bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25 px-1.5 py-0.5 font-mono-ltr text-[10px] font-semibold">
                              Pro
                            </span>
                          )}
                          {isLockedOnAccount && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300 px-1.5 py-0.5 text-[10px] font-medium">
                              <Lock className="w-2.5 h-2.5" />
                              قفل روی اکانت
                            </span>
                          )}
                          {loc.isDisabled && (
                            <span className="rounded bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400 px-1.5 py-0.5 text-[10px]">
                              غیرفعال
                            </span>
                          )}
                        </div>

                        {/* Real Recorded / Pinned IPs for this server */}
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          {recordedIps.length > 0 ? (
                            <>
                              {recordedIps.slice(0, 4).map((ip) => (
                                <button
                                  key={ip}
                                  type="button"
                                  onClick={() => onCopyText(ip, `آی‌پی ${loc.city}`)}
                                  title="کلیک برای کپی آی‌پی"
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono-ltr text-[10px] transition-colors ${
                                    loc.pinnedIp === ip
                                      ? 'border-amber-400/50 bg-amber-50 text-amber-800 hover:border-amber-500 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:border-amber-400'
                                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-blue-400 dark:border-[#1F2937] dark:bg-[#0B1120] dark:text-slate-300 dark:hover:border-blue-400'
                                  }`}
                                >
                                  {loc.pinnedIp === ip && <Star className="w-2.5 h-2.5 fill-current" />}
                                  <span>{ip}</span>
                                </button>
                              ))}
                              {recordedIps.length > 4 && (
                                <span className="text-[10px] text-slate-400 font-mono-ltr">
                                  +{recordedIps.length - 4} IP
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-[10px] text-slate-400 dark:text-slate-500">
                              آی‌پی واقعی پس از اتصال یا اسکن ثبت می‌شود
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Real Measured Ping & 1-Click Connect */}
                      <div className="flex items-center gap-3 shrink-0">
                        {stats && (
                          <div className="text-left">
                            <div className="font-mono-ltr text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                              {stats.avgLatencyMs !== null ? `${stats.avgLatencyMs} ms` : '—'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              امتیاز {stats.score}/100
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={!cliReady || busy || loc.isDisabled}
                          onClick={() =>
                            onConnect(loc.city, selectedProto, selectedPort, {
                              connectTarget: loc.connectTarget,
                              nickname: loc.nickname,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-[#273449] bg-white dark:bg-[#162033] hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB] dark:hover:bg-[#2563EB] dark:hover:border-[#2563EB] dark:hover:text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          <Play className="w-3 h-3" />
                          <span>اتصال</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
