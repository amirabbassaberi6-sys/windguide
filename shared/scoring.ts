import { CARRIER_PRESETS } from './presets';
import { classifyLocationCountry, matchesCountryFilter } from './serverCatalog';
import {
  AppSettings,
  CarrierId,
  CountryFilterId,
  ScoredRecommendation,
  ServerHistoryRecord,
  StabilityScoreBreakdown,
  WindscribeLocation,
  WindscribeProtocol,
} from './types';

export function buildRecordId(
  carrierId: CarrierId,
  city: string,
  protocol: WindscribeProtocol,
  port: number
): string {
  return `${carrierId}::${city.trim().toLowerCase()}::${protocol.toLowerCase()}:${port}`;
}

export function computeStabilityScore(
  record: Pick<
    ServerHistoryRecord,
    'successCount' | 'failCount' | 'avgLatencyMs' | 'lastSuccessAt' | 'thumbsUpCount' | 'thumbsDownCount'
  >,
  nowMs: number = Date.now()
): StabilityScoreBreakdown {
  const totalAttempts = record.successCount + record.failCount;

  // 1. Success rate component (0..45 pts) using Bayesian smoothing so 1/1 doesn't outweigh 10/10
  const smoothedRate =
    totalAttempts > 0 ? (record.successCount + 0.5) / (totalAttempts + 1) : 0;
  const successPts = record.successCount > 0 ? Math.round(smoothedRate * 45) : 0;
  const successRatePct = totalAttempts > 0 ? Math.round((record.successCount / totalAttempts) * 100) : 0;

  // 2. Latency component (0..30 pts): <=80ms => 30pts, >=800ms => 0pts
  let latencyPts = 0;
  if (record.avgLatencyMs !== null && Number.isFinite(record.avgLatencyMs) && record.successCount > 0) {
    const clamped = Math.max(80, Math.min(800, record.avgLatencyMs));
    latencyPts = Math.round(((800 - clamped) / 720) * 30);
  }

  // 3. Recency component (0..15 pts)
  let recencyPts = 0;
  if (record.lastSuccessAt && record.successCount > 0) {
    const ageHours = Math.max(0, (nowMs - Date.parse(record.lastSuccessAt)) / 3_600_000);
    if (!Number.isNaN(ageHours)) {
      if (ageHours <= 24) recencyPts = 15;
      else if (ageHours <= 72) recencyPts = 12;
      else if (ageHours <= 168) recencyPts = 9;
      else if (ageHours <= 336) recencyPts = 5;
      else recencyPts = 2;
    }
  }

  // 4. User feedback component (0..10 pts, neutral = 5)
  const up = record.thumbsUpCount || 0;
  const down = record.thumbsDownCount || 0;
  const feedbackRatio = (up - down) / (up + down + 2);
  const feedbackPts = Math.round(5 + feedbackRatio * 5);

  const rawTotal =
    record.successCount === 0
      ? Math.max(0, Math.min(15, feedbackPts))
      : successPts + latencyPts + recencyPts + feedbackPts;

  const total = Math.max(0, Math.min(100, rawTotal));

  return {
    total,
    successPts,
    latencyPts,
    recencyPts,
    feedbackPts,
    successRatePct,
  };
}

export function getBestRecommendationForCarrier(
  carrierId: CarrierId,
  history: ServerHistoryRecord[],
  settings: AppSettings,
  proLockedCities: string[],
  availableCities: string[] = []
): ScoredRecommendation {
  const lockedSet = new Set(proLockedCities.map((c) => c.toLowerCase()));
  const availableLowerMap = new Map(availableCities.map((c) => [c.toLowerCase(), c]));

  const provenCandidates = history
    .filter(
      (r) =>
        r.carrierId === carrierId &&
        r.successCount > 0 &&
        !lockedSet.has(r.city.toLowerCase()) &&
        (!r.nickname || !lockedSet.has(r.nickname.toLowerCase())) &&
        (availableCities.length === 0 || availableLowerMap.has(r.city.toLowerCase()))
    )
    .map((record) => {
      const breakdown = computeStabilityScore(record);
      return { record, breakdown };
    })
    .sort((a, b) => {
      if (b.breakdown.total !== a.breakdown.total) return b.breakdown.total - a.breakdown.total;
      const latA = a.record.avgLatencyMs ?? 9999;
      const latB = b.record.avgLatencyMs ?? 9999;
      return latA - latB;
    });

  if (provenCandidates.length > 0) {
    const top = provenCandidates[0];
    return {
      carrierId,
      city: top.record.city,
      nickname: top.record.nickname,
      protocol: top.record.protocol,
      port: top.record.port,
      assignedIp: top.record.assignedIp,
      avgLatencyMs: top.record.avgLatencyMs,
      connectTimeMs: top.record.connectTimeMs,
      stabilityScore: top.breakdown.total,
      scoreBreakdown: top.breakdown,
      isProven: true,
      record: top.record,
    };
  }

  // Fallback to carrier baseline profile (#1 city intersected with available cities + #1 protocol:port)
  const customProfile = settings.carrierProfiles[carrierId] ?? CARRIER_PRESETS[carrierId];
  const preset = CARRIER_PRESETS[carrierId];
  const candidateCities =
    customProfile.candidateCities.length > 0 ? customProfile.candidateCities : preset.candidateCities;
  const candidateProtocols =
    customProfile.priorityProtocols.length > 0
      ? customProfile.priorityProtocols
      : preset.priorityProtocols;

  let chosenCity = candidateCities.find((c) => !lockedSet.has(c.toLowerCase())) ?? 'Frankfurt';
  if (availableCities.length > 0) {
    const matched = candidateCities.find(
      (c) => !lockedSet.has(c.toLowerCase()) && availableLowerMap.has(c.toLowerCase())
    );
    if (matched) {
      chosenCity = availableLowerMap.get(matched.toLowerCase()) ?? matched;
    } else {
      const firstUnlocked = availableCities.find((c) => !lockedSet.has(c.toLowerCase()));
      if (firstUnlocked) chosenCity = firstUnlocked;
    }
  }

  const chosenProto = candidateProtocols[0] ?? { protocol: 'wireguard' as WindscribeProtocol, port: 443 };

  return {
    carrierId,
    city: chosenCity,
    protocol: chosenProto.protocol,
    port: chosenProto.port,
    assignedIp: '',
    avgLatencyMs: null,
    connectTimeMs: null,
    stabilityScore: 0,
    scoreBreakdown: {
      total: 0,
      successPts: 0,
      latencyPts: 0,
      recencyPts: 0,
      feedbackPts: 5,
      successRatePct: 0,
    },
    isProven: false,
  };
}

export interface ScopedConnectTarget extends ScoredRecommendation {
  connectTarget: string;
  country: Exclude<CountryFilterId, 'all' | 'top5'>;
  isProOnly: boolean;
}

/**
 * Returns the best server target strictly INSIDE `countryScope`.
 * When `countryScope === 'all'`, delegates to the global carrier recommendation.
 * When a specific country (e.g. `'us'`) or `'top5'` is selected, it NEVER falls back
 * to a server outside that country (e.g. Frankfurt Germany when USA is selected).
 */
export function getBestRecommendationForScope(
  carrierId: CarrierId,
  countryScope: CountryFilterId,
  globalRecommendation: ScoredRecommendation,
  locations: WindscribeLocation[],
  history: ServerHistoryRecord[],
  settings: AppSettings,
  proLockedCities: string[]
): ScopedConnectTarget {
  const lockedSet = new Set(proLockedCities.map((c) => c.toLowerCase()));

  if (countryScope === 'all') {
    const matchedGlobal = locations.find(
      (l) =>
        l.city.toLowerCase() === globalRecommendation.city.toLowerCase() &&
        (!globalRecommendation.nickname ||
          l.nickname.toLowerCase() === globalRecommendation.nickname.toLowerCase())
    );
    return {
      ...globalRecommendation,
      connectTarget:
        matchedGlobal?.connectTarget || globalRecommendation.nickname || globalRecommendation.city,
      country:
        matchedGlobal?.country ??
        classifyLocationCountry(matchedGlobal?.region ?? '', globalRecommendation.city),
      isProOnly: matchedGlobal?.isProOnly ?? false,
    };
  }

  const scopedLocs = locations.filter(
    (loc) =>
      !loc.isDisabled &&
      matchesCountryFilter(loc.country, countryScope)
  );
  const unlockedScoped = scopedLocs.filter(
    (loc) =>
      !lockedSet.has(loc.city.toLowerCase()) &&
      !lockedSet.has(loc.connectTarget.toLowerCase())
  );
  const pool = unlockedScoped.length > 0 ? unlockedScoped : scopedLocs;

  // 1. Check proven history records strictly matching a location inside this countryScope
  const provenInScope = history
    .filter((r) => {
      if (r.carrierId !== carrierId || r.successCount <= 0) return false;
      if (lockedSet.has(r.city.toLowerCase())) return false;
      if (r.nickname && lockedSet.has(r.nickname.toLowerCase())) return false;
      const locMatch = pool.find(
        (l) =>
          l.city.toLowerCase() === r.city.toLowerCase() &&
          (!r.nickname || l.nickname.toLowerCase() === r.nickname.toLowerCase())
      );
      if (locMatch) return true;
      const recCountry = r.country ?? classifyLocationCountry('', r.city);
      return pool.length === 0 && matchesCountryFilter(recCountry, countryScope);
    })
    .map((record) => ({ record, breakdown: computeStabilityScore(record) }))
    .sort((a, b) => {
      if (b.breakdown.total !== a.breakdown.total) return b.breakdown.total - a.breakdown.total;
      return (a.record.avgLatencyMs ?? 9999) - (b.record.avgLatencyMs ?? 9999);
    });

  if (provenInScope.length > 0) {
    const top = provenInScope[0];
    const matchedLoc = pool.find(
      (l) =>
        l.city.toLowerCase() === top.record.city.toLowerCase() &&
        (!top.record.nickname || l.nickname.toLowerCase() === top.record.nickname.toLowerCase())
    );
    return {
      carrierId,
      city: matchedLoc?.city ?? top.record.city,
      nickname: matchedLoc?.nickname ?? top.record.nickname,
      connectTarget: matchedLoc?.connectTarget ?? top.record.nickname ?? top.record.city,
      country:
        matchedLoc?.country ?? top.record.country ?? classifyLocationCountry('', top.record.city),
      isProOnly: matchedLoc?.isProOnly ?? false,
      protocol: top.record.protocol,
      port: top.record.port,
      assignedIp: top.record.assignedIp,
      avgLatencyMs: top.record.avgLatencyMs,
      connectTimeMs: top.record.connectTimeMs,
      stabilityScore: top.breakdown.total,
      scoreBreakdown: top.breakdown,
      isProven: true,
      record: top.record,
    };
  }

  // 2. Otherwise pick the best unlocked (!isProOnly), 10Gbps-preferred location strictly inside this countryScope
  const customProfile = settings.carrierProfiles[carrierId] ?? CARRIER_PRESETS[carrierId];
  const preset = CARRIER_PRESETS[carrierId];
  const candidateProtocols =
    customProfile.priorityProtocols.length > 0
      ? customProfile.priorityProtocols
      : preset.priorityProtocols;
  const chosenProto = candidateProtocols[0] ?? {
    protocol: 'wireguard' as WindscribeProtocol,
    port: 443,
  };

  const sortedPool = [...pool].sort((a, b) => {
    if (a.isProOnly !== b.isProOnly) return a.isProOnly ? 1 : -1;
    if (a.is10Gbps !== b.is10Gbps) return a.is10Gbps ? -1 : 1;
    return 0;
  });

  const bestLoc = sortedPool[0];
  if (bestLoc) {
    return {
      carrierId,
      city: bestLoc.city,
      nickname: bestLoc.nickname || undefined,
      connectTarget: bestLoc.connectTarget,
      country: bestLoc.country,
      isProOnly: bestLoc.isProOnly,
      protocol: chosenProto.protocol,
      port: chosenProto.port,
      assignedIp: '',
      avgLatencyMs: null,
      connectTimeMs: null,
      stabilityScore: 0,
      scoreBreakdown: {
        total: 0,
        successPts: 0,
        latencyPts: 0,
        recencyPts: 0,
        feedbackPts: 5,
        successRatePct: 0,
      },
      isProven: false,
    };
  }

  const fallbackByCountry: Record<
    Exclude<CountryFilterId, 'all' | 'top5'>,
    { city: string; country: Exclude<CountryFilterId, 'all' | 'top5'> }
  > = {
    us: { city: 'New York', country: 'us' },
    de: { city: 'Frankfurt', country: 'de' },
    nl: { city: 'Amsterdam', country: 'nl' },
    jp: { city: 'Tokyo', country: 'jp' },
    uk: { city: 'London', country: 'uk' },
    other: { city: 'Frankfurt', country: 'de' },
  };
  const fallback = countryScope === 'top5' ? fallbackByCountry.de : fallbackByCountry[countryScope];

  return {
    carrierId,
    city: fallback.city,
    connectTarget: fallback.city,
    country: fallback.country,
    isProOnly: false,
    protocol: chosenProto.protocol,
    port: chosenProto.port,
    assignedIp: '',
    avgLatencyMs: null,
    connectTimeMs: null,
    stabilityScore: 0,
    scoreBreakdown: {
      total: 0,
      successPts: 0,
      latencyPts: 0,
      recencyPts: 0,
      feedbackPts: 5,
      successRatePct: 0,
    },
    isProven: false,
  };
}
