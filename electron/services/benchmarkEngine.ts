import { performance } from 'perf_hooks';
import { CARRIER_PRESETS } from '../../shared/presets';
import { buildRecordId, computeStabilityScore } from '../../shared/scoring';
import {
  classifyLocationCountry,
  getCountryLabelFa,
  matchesCountryFilter,
} from '../../shared/serverCatalog';
import {
  BenchmarkCandidateResult,
  BenchmarkMode,
  BenchmarkProgress,
  CarrierId,
  CountryFilterId,
  LocationsResult,
  ProtocolPort,
  TunnelProbeResult,
  WindscribeProtocol,
} from '../../shared/types';
import { DiagnosticsService } from './diagnostics';
import { AtomicJsonStorage } from './storage';
import { WindscribeCliService } from './windscribeCli';

const PRIMARY_PROBE_URL = 'https://cp.cloudflare.com/generate_204';
const FALLBACK_PROBE_URL = 'https://www.gstatic.com/generate_204';
const DEEP_THROUGHPUT_URL = 'https://speed.cloudflare.com/__down?bytes=150000';

const QUICK_PROBE_COUNT = 3;
const DEEP_PROBE_COUNT = 4;
const PROBE_TIMEOUT_MS = 4000;
const DEEP_THROUGHPUT_TIMEOUT_MS = 3500;
const MAX_ACCEPTABLE_MEDIAN_MS = 3000;

const VALID_PROTOCOL_SET = new Set<WindscribeProtocol>([
  'wireguard',
  'ikev2',
  'udp',
  'tcp',
  'stealth',
  'wstunnel',
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Math.round(sorted[mid]);
  }
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function computeJitter(values: number[]): number {
  if (values.length < 2) return 0;
  let totalDiff = 0;
  for (let i = 1; i < values.length; i++) {
    totalDiff += Math.abs(values[i] - values[i - 1]);
  }
  return Math.round(totalDiff / (values.length - 1));
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes a transparent 0-100 real-time quality score for a passed benchmark candidate:
 * - Reliability / zero packet loss: up to 40 pts
 * - Median tunnel RTT: up to 30 pts
 * - Low jitter (stability of ping): up to 15 pts
 * - Deep Scan real throughput OR Quick Scan connect speed: up to 15 pts
 */
export function computeBenchmarkQualityScore(input: {
  probesPassed: number;
  probesTotal: number;
  avgLatencyMs: number | null;
  jitterMs?: number | null;
  connectTimeMs: number | null;
  throughputMbps?: number | null;
}): number {
  const passRatio = input.probesTotal > 0 ? input.probesPassed / input.probesTotal : 0;
  const reliabilityPts = Math.round(clamp(passRatio, 0, 1) * 40);

  let latencyPts = 0;
  if (typeof input.avgLatencyMs === 'number' && Number.isFinite(input.avgLatencyMs)) {
    if (input.avgLatencyMs <= 120) {
      latencyPts = 30;
    } else if (input.avgLatencyMs >= 1000) {
      latencyPts = 0;
    } else {
      latencyPts = Math.round(((1000 - input.avgLatencyMs) / (1000 - 120)) * 30);
    }
  }

  let jitterPts = 10;
  if (typeof input.jitterMs === 'number' && Number.isFinite(input.jitterMs)) {
    if (input.jitterMs <= 15) {
      jitterPts = 15;
    } else if (input.jitterMs >= 250) {
      jitterPts = 0;
    } else {
      jitterPts = Math.round(((250 - input.jitterMs) / (250 - 15)) * 15);
    }
  }

  let speedPts = 8;
  if (typeof input.throughputMbps === 'number' && Number.isFinite(input.throughputMbps)) {
    if (input.throughputMbps >= 8) {
      speedPts = 15;
    } else if (input.throughputMbps <= 0.3) {
      speedPts = 1;
    } else {
      speedPts = Math.round(1 + ((input.throughputMbps - 0.3) / (8 - 0.3)) * 14);
    }
  } else if (typeof input.connectTimeMs === 'number' && Number.isFinite(input.connectTimeMs)) {
    if (input.connectTimeMs <= 2500) {
      speedPts = 15;
    } else if (input.connectTimeMs >= 12000) {
      speedPts = 2;
    } else {
      speedPts = Math.round(2 + ((12000 - input.connectTimeMs) / (12000 - 2500)) * 13);
    }
  }

  return clamp(reliabilityPts + latencyPts + jitterPts + speedPts, 0, 100);
}

async function runSingleHttpProbe(
  url: string,
  method: 'HEAD' | 'GET',
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<{ ok: boolean; latencyMs: number; status?: number; error?: string; aborted?: boolean }> {
  if (externalSignal?.aborted) {
    return { ok: false, latencyMs: 0, error: 'Cancelled', aborted: true };
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const res = await fetch(url, {
      method,
      redirect: 'manual',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    await res.body?.cancel().catch(() => undefined);
    const ok = res.status === 204 || (res.status >= 200 && res.status < 300);
    return { ok, latencyMs, status: res.status };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const abortedByCaller = Boolean(externalSignal?.aborted);
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      ok: false,
      latencyMs,
      aborted: abortedByCaller,
      error: abortedByCaller
        ? 'Cancelled'
        : isAbort
          ? `Timeout (${timeoutMs}ms)`
          : (err as Error)?.message || 'Network error',
    };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function runSingleEndpointPairProbe(
  preferredUrl: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; latencyMs: number; endpointUsed: string; error?: string; aborted?: boolean }> {
  const secondaryUrl =
    preferredUrl === PRIMARY_PROBE_URL ? FALLBACK_PROBE_URL : PRIMARY_PROBE_URL;
  const preferredMethod = preferredUrl === PRIMARY_PROBE_URL ? 'HEAD' : 'GET';

  let primary = await runSingleHttpProbe(preferredUrl, preferredMethod, timeoutMs, signal);
  if (primary.aborted || signal?.aborted) {
    return { ok: false, latencyMs: 0, endpointUsed: preferredUrl, aborted: true, error: 'Cancelled' };
  }

  if (!primary.ok && primary.status === 405) {
    primary = await runSingleHttpProbe(preferredUrl, 'GET', timeoutMs, signal);
    if (primary.aborted || signal?.aborted) {
      return { ok: false, latencyMs: 0, endpointUsed: preferredUrl, aborted: true, error: 'Cancelled' };
    }
  }

  if (primary.ok) {
    return { ok: true, latencyMs: primary.latencyMs, endpointUsed: preferredUrl };
  }

  const fallback = await runSingleHttpProbe(secondaryUrl, 'GET', timeoutMs, signal);
  if (fallback.aborted || signal?.aborted) {
    return { ok: false, latencyMs: 0, endpointUsed: secondaryUrl, aborted: true, error: 'Cancelled' };
  }

  if (fallback.ok) {
    return { ok: true, latencyMs: fallback.latencyMs, endpointUsed: secondaryUrl };
  }

  return {
    ok: false,
    latencyMs: primary.latencyMs,
    endpointUsed: preferredUrl,
    error: `primary=${primary.error || `HTTP ${primary.status}`}, fallback=${fallback.error || `HTTP ${fallback.status}`}`,
  };
}

/**
 * Lightweight real download throughput probe for Deep Scan (150 KB, strict timeout, abortable).
 * Detects severely throttled tunnels that pass 0-byte 204 pings but stall on actual payloads.
 */
async function measureRealDownloadThroughputMbps(
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<number | null> {
  if (externalSignal?.aborted) return null;

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const res = await fetch(DEEP_THROUGHPUT_URL, {
      method: 'GET',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }

    const buf = await res.arrayBuffer();
    const durationMs = Math.max(performance.now() - start, 1);
    const bytes = buf.byteLength;
    if (bytes < 10_000) return null;

    const mbps = (bytes * 8) / (durationMs / 1000) / 1_000_000;
    return Number(mbps.toFixed(2));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Executes real end-to-end tunnel verification:
 * 1. Warm-up 204 probe (not counted in RTT stats — removes cold DNS/TCP/TLS handshake skew).
 * 2. 3 measured RTT probes (Quick) or 4 measured RTT probes (Deep) -> Median RTT, Jitter, Packet Loss.
 * 3. Strict reliability gate: requires >= 60% packet pass rate and median RTT < 3000ms.
 * 4. In Deep mode, also runs a real 150KB download throughput probe.
 */
export async function verifyTunnelConnectivity(
  diagnostics: DiagnosticsService,
  options?: {
    signal?: AbortSignal;
    mode?: BenchmarkMode;
    skipThroughput?: boolean;
    probeCountOverride?: number;
  }
): Promise<TunnelProbeResult> {
  const signal = options?.signal;
  const mode = options?.mode ?? 'quick';
  const probeCount =
    options?.probeCountOverride ?? (mode === 'deep' ? DEEP_PROBE_COUNT : QUICK_PROBE_COUNT);

  const latencies: number[] = [];
  const errors: string[] = [];
  let endpointUsed = PRIMARY_PROBE_URL;
  let consecutiveFailures = 0;

  // Step 1: Warm-up probe to eliminate cold DNS + TCP + TLS handshake distortion
  if (!signal?.aborted) {
    const warmup = await runSingleEndpointPairProbe(endpointUsed, PROBE_TIMEOUT_MS, signal);
    if (!warmup.aborted && !signal?.aborted) {
      if (warmup.ok) {
        endpointUsed = warmup.endpointUsed;
        consecutiveFailures = 0;
      } else {
        consecutiveFailures += 1;
        errors.push(`Warm-up: ${warmup.error}`);
      }
    }
  }

  // Step 2: Measured RTT samples
  for (let i = 1; i <= probeCount; i++) {
    if (signal?.aborted) break;

    if (i > 1) {
      await sleep(80);
      if (signal?.aborted) break;
    }

    const probe = await runSingleEndpointPairProbe(endpointUsed, PROBE_TIMEOUT_MS, signal);
    if (probe.aborted || signal?.aborted) break;

    if (probe.ok) {
      latencies.push(probe.latencyMs);
      endpointUsed = probe.endpointUsed;
      consecutiveFailures = 0;
    } else {
      consecutiveFailures += 1;
      errors.push(`Probe #${i}: ${probe.error}`);
      // Fast short-circuit on dead/blackholed tunnel (warm-up + first probe both failed, or 2 consecutive fails with 0 passes)
      if (latencies.length === 0 && consecutiveFailures >= 2) {
        break;
      }
    }
  }

  const probesPassed = latencies.length;
  const minRequiredPasses = Math.max(1, Math.ceil(probeCount * 0.6));
  const packetLossPct = Math.round(((probeCount - probesPassed) / probeCount) * 100);
  const medianLatencyMs = probesPassed > 0 ? computeMedian(latencies) : null;
  const minLatencyMs = probesPassed > 0 ? Math.min(...latencies) : null;
  const maxLatencyMs = probesPassed > 0 ? Math.max(...latencies) : null;
  const jitterMs = probesPassed > 0 ? computeJitter(latencies) : null;

  const passedReliability =
    probesPassed >= minRequiredPasses &&
    medianLatencyMs !== null &&
    medianLatencyMs < MAX_ACCEPTABLE_MEDIAN_MS;

  // Step 3: Deep Scan real download throughput check
  let throughputMbps: number | null = null;
  if (mode === 'deep' && passedReliability && !options?.skipThroughput && !signal?.aborted) {
    throughputMbps = await measureRealDownloadThroughputMbps(DEEP_THROUGHPUT_TIMEOUT_MS, signal);
  }

  let errorMsg: string | undefined;
  if (!passedReliability) {
    if (probesPassed === 0) {
      errorMsg = 'تونل متصل شد اما اینترنت عبور نکرد (Blackhole)';
    } else if (probesPassed < minRequiredPasses) {
      errorMsg = `پکت‌لاس بالا (${probesPassed}/${probeCount} پکت موفق — ناپایدار)`;
    } else if (medianLatencyMs !== null && medianLatencyMs >= MAX_ACCEPTABLE_MEDIAN_MS) {
      errorMsg = `پینگ بسیار بالا (${medianLatencyMs}ms)`;
    } else {
      errorMsg = errors[0] || 'عبور ترافیک از تونل تایید نشد';
    }
  }

  const checkedAt = new Date().toISOString();

  if (!signal?.aborted) {
    const speedPart = throughputMbps !== null ? ` • سرعت ${throughputMbps} Mbps` : '';
    const jitterPart = jitterMs !== null ? ` • جیتر ${jitterMs}ms` : '';
    diagnostics.log({
      source: 'benchmark',
      level: passedReliability ? 'success' : 'error',
      title: passedReliability
        ? `تست تونل موفق (${probesPassed}/${probeCount} — میانه ${medianLatencyMs}ms${jitterPart}${speedPart})`
        : `تست تونل ناموفق (${probesPassed}/${probeCount} — ${errorMsg})`,
      command: `HTTP 204 Probe (${mode}) → ${endpointUsed}`,
      durationMs: medianLatencyMs ?? undefined,
      detail:
        probesPassed > 0
          ? `نمونه‌ها: ${latencies.map((l) => `${l}ms`).join(' ، ')} (کمترین: ${minLatencyMs}ms، بیشترین: ${maxLatencyMs}ms، پکت‌لاس: ${packetLossPct}%)`
          : errors.join('\n'),
    });
  }

  return {
    ok: passedReliability,
    avgLatencyMs: medianLatencyMs,
    minLatencyMs,
    maxLatencyMs,
    jitterMs,
    throughputMbps,
    packetLossPct,
    probesPassed,
    probesTotal: probeCount,
    endpointUsed,
    error: errorMsg,
    checkedAt,
  };
}

type ProgressListener = (progress: BenchmarkProgress) => void;
type HistoryChangedListener = () => void;
type ConfirmedConnectListener = (payload: {
  candidate: BenchmarkCandidateResult;
  probe: TunnelProbeResult;
}) => void;

export interface PlannedCandidate {
  city: string;
  nickname?: string;
  connectTarget: string;
  country: Exclude<CountryFilterId, 'all' | 'top5'>;
  protocol: WindscribeProtocol;
  port: number;
  isProven?: boolean;
}

export interface CandidateMatrixPlan {
  initial: PlannedCandidate[];
  reserve: PlannedCandidate[];
}

interface CandidateLocationItem {
  city: string;
  nickname?: string;
  connectTarget: string;
  country: Exclude<CountryFilterId, 'all' | 'top5'>;
  isProOnly: boolean;
  is10Gbps: boolean;
}

function normalizeValidProtocol(raw: string | undefined): WindscribeProtocol | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase() as WindscribeProtocol;
  return VALID_PROTOCOL_SET.has(lower) ? lower : null;
}

/**
 * Orders protocols so distinct anti-censorship protocol families appear early
 * (e.g. wireguard:443, wstunnel:443, stealth:443, tcp:443, ikev2:500)
 * followed by secondary ports of already-seen protocols (e.g. wireguard:53, wireguard:123).
 */
function orderProtocolsForDiversity(rawProtos: ProtocolPort[]): ProtocolPort[] {
  const firstPerFamily: ProtocolPort[] = [];
  const secondaryPorts: ProtocolPort[] = [];
  const seenFamily = new Set<WindscribeProtocol>();

  for (const p of rawProtos) {
    if (!seenFamily.has(p.protocol)) {
      seenFamily.add(p.protocol);
      firstPerFamily.push(p);
    } else {
      secondaryPorts.push(p);
    }
  }
  return [...firstPerFamily, ...secondaryPorts];
}

export class BenchmarkEngine {
  private readonly diagnostics: DiagnosticsService;
  private readonly storage: AtomicJsonStorage;
  private readonly cli: WindscribeCliService;

  private readonly progressListeners = new Set<ProgressListener>();
  private readonly historyListeners = new Set<HistoryChangedListener>();
  private readonly confirmedConnectListeners = new Set<ConfirmedConnectListener>();

  private currentProgress: BenchmarkProgress | null = null;
  private cancelRequested = false;
  private activeProbeAbort: AbortController | null = null;
  private pauseResolver: ((action: 'continue' | 'stop') => void) | null = null;
  private running = false;

  constructor(
    diagnostics: DiagnosticsService,
    storage: AtomicJsonStorage,
    cli: WindscribeCliService
  ) {
    this.diagnostics = diagnostics;
    this.storage = storage;
    this.cli = cli;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public isPaused(): boolean {
    return this.pauseResolver !== null;
  }

  public isActivelyScanning(): boolean {
    return this.running && this.pauseResolver === null;
  }

  public getCurrentProgress(): BenchmarkProgress | null {
    return this.currentProgress;
  }

  public subscribeProgress(listener: ProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  public subscribeHistoryChanged(listener: HistoryChangedListener): () => void {
    this.historyListeners.add(listener);
    return () => {
      this.historyListeners.delete(listener);
    };
  }

  public subscribeConfirmedConnect(listener: ConfirmedConnectListener): () => void {
    this.confirmedConnectListeners.add(listener);
    return () => {
      this.confirmedConnectListeners.delete(listener);
    };
  }

  private notifyConfirmedConnect(candidate: BenchmarkCandidateResult, probe: TunnelProbeResult): void {
    for (const listener of this.confirmedConnectListeners) {
      try {
        listener({ candidate: { ...candidate }, probe: { ...probe } });
      } catch {
        // ignore listener failure
      }
    }
  }

  private emitProgress(progress: BenchmarkProgress): void {
    this.currentProgress = {
      ...progress,
      pausedCandidate: progress.pausedCandidate ? { ...progress.pausedCandidate } : null,
      candidates: progress.candidates.map((c) => ({ ...c })),
      winner: progress.winner ? { ...progress.winner } : null,
    };
    for (const listener of this.progressListeners) {
      try {
        listener(this.currentProgress);
      } catch {
        // ignore listener failure
      }
    }
  }

  private notifyHistoryChanged(): void {
    for (const listener of this.historyListeners) {
      try {
        listener();
      } catch {
        // ignore
      }
    }
  }

  public respondToConfirmation(action: 'continue' | 'stop'): boolean {
    if (!this.pauseResolver) return false;
    const resolve = this.pauseResolver;
    this.pauseResolver = null;
    resolve(action);
    return true;
  }

  private waitForUserConfirmation(): Promise<'continue' | 'stop'> {
    return new Promise((resolve) => {
      this.pauseResolver = resolve;
    });
  }

  public requestCancel(): void {
    if (!this.running || !this.currentProgress) return;
    if (this.pauseResolver) {
      this.diagnostics.log({
        source: 'benchmark',
        level: 'info',
        title: 'اسکن در حالت انتظار متوقف شد؛ اتصال سالم فعلی حفظ می‌شود',
      });
      this.respondToConfirmation('stop');
      return;
    }
    this.cancelRequested = true;
    this.activeProbeAbort?.abort();
    this.diagnostics.log({
      source: 'benchmark',
      level: 'warn',
      title: 'درخواست توقف اسکن هوشمند توسط کاربر ثبت شد',
    });
    this.emitProgress({
      ...this.currentProgress,
      cancelling: true,
      phaseTextFa: 'در حال توقف اسکن و بازگردانی بهترین سرور یافت‌شده...',
    });
  }

  /**
   * Builds a diverse, Pro-aware candidate plan (`initial` + `reserve`):
   * - Always prioritizes unlocked (`!isProOnly`) servers first in ALL scopes.
   * - Caps proven history slots so Quick & Deep scans always explore fresh cities & alternate protocols.
   * - Interleaves distinct cities and distinct protocol families (never sweeps 6× wireguard:443 blindly).
   * - Builds a rich reserve pool to replace Pro-locked or adaptively pivoted candidates live.
   */
  public buildCandidateMatrix(
    carrierId: CarrierId,
    mode: BenchmarkMode,
    countryScope: CountryFilterId,
    locationsResult: LocationsResult
  ): CandidateMatrixPlan {
    const settings = this.storage.getSettings();
    const limit = Math.max(
      1,
      mode === 'quick' ? settings.quickScanCount : settings.deepScanCount
    );
    const poolTarget = Math.min(Math.max(limit * 3 + 6, 18), 40);
    const lockedSet = new Set(this.storage.getProLockedCities().map((c) => c.toLowerCase()));

    const customProfile = settings.carrierProfiles[carrierId] ?? CARRIER_PRESETS[carrierId];
    const preset = CARRIER_PRESETS[carrierId];
    const rawProtos: ProtocolPort[] =
      customProfile.priorityProtocols.length > 0
        ? customProfile.priorityProtocols
        : preset.priorityProtocols;

    const diverseProtos = orderProtocolsForDiversity(
      rawProtos.length > 0 ? rawProtos : [{ protocol: 'wireguard', port: 443 }]
    );
    const primaryProto = rawProtos[0] ?? { protocol: 'wireguard' as WindscribeProtocol, port: 443 };
    const altProtos = diverseProtos.filter((p) => p.protocol !== primaryProto.protocol);
    const secondarySameProto = rawProtos.find(
      (p) => p.protocol === primaryProto.protocol && p.port !== primaryProto.port
    );

    const scopedLocs = locationsResult.locations.filter(
      (loc) =>
        !loc.isDisabled &&
        !lockedSet.has(loc.city.toLowerCase()) &&
        !lockedSet.has(loc.connectTarget.toLowerCase()) &&
        matchesCountryFilter(loc.country, countryScope)
    );

    // Build ordered candidate location list
    let orderedLocations: CandidateLocationItem[] = [];

    if (countryScope !== 'all') {
      const sortedLocs = [...scopedLocs].sort((a, b) => {
        if (a.isProOnly !== b.isProOnly) return a.isProOnly ? 1 : -1;
        if (a.is10Gbps !== b.is10Gbps) return a.is10Gbps ? -1 : 1;
        return 0;
      });

      const distinctCityFirst: CandidateLocationItem[] = [];
      const secondaryDatacenters: CandidateLocationItem[] = [];
      const seenCity = new Set<string>();
      for (const loc of sortedLocs) {
        const item: CandidateLocationItem = {
          city: loc.city,
          nickname: loc.nickname,
          connectTarget: loc.connectTarget,
          country: loc.country,
          isProOnly: loc.isProOnly,
          is10Gbps: loc.is10Gbps,
        };
        const key = loc.city.toLowerCase();
        if (!seenCity.has(key)) {
          seenCity.add(key);
          distinctCityFirst.push(item);
        } else {
          secondaryDatacenters.push(item);
        }
      }
      orderedLocations = [...distinctCityFirst, ...secondaryDatacenters];
    } else {
      const rawCities =
        customProfile.candidateCities.length > 0
          ? customProfile.candidateCities
          : preset.candidateCities;

      const locByCity = new Map<string, (typeof scopedLocs)[number]>();
      for (const loc of scopedLocs) {
        const k = loc.city.toLowerCase();
        const existing = locByCity.get(k);
        if (
          !existing ||
          (!loc.isProOnly && existing.isProOnly) ||
          (loc.isProOnly === existing.isProOnly && loc.is10Gbps && !existing.is10Gbps)
        ) {
          locByCity.set(k, loc);
        }
      }

      const cityItems: CandidateLocationItem[] = [];
      const seenCity = new Set<string>();

      for (const c of rawCities) {
        const key = c.toLowerCase();
        if (seenCity.has(key) || lockedSet.has(key)) continue;
        if (locationsResult.supported && !locByCity.has(key)) continue;
        const matched = locByCity.get(key);
        seenCity.add(key);
        cityItems.push({
          city: matched?.city ?? c,
          nickname: matched?.nickname,
          connectTarget: matched?.connectTarget ?? c,
          country: matched?.country ?? classifyLocationCountry('', c),
          isProOnly: matched?.isProOnly ?? false,
          is10Gbps: matched?.is10Gbps ?? false,
        });
      }

      // Append additional unlocked cities from live locations so reserve pool is never starved
      for (const loc of scopedLocs) {
        const key = loc.city.toLowerCase();
        if (seenCity.has(key)) continue;
        seenCity.add(key);
        cityItems.push({
          city: loc.city,
          nickname: loc.nickname,
          connectTarget: loc.connectTarget,
          country: loc.country,
          isProOnly: loc.isProOnly,
          is10Gbps: loc.is10Gbps,
        });
      }

      // Always prioritize unlocked (!isProOnly) cities first while preserving carrier city order within each group
      const unlocked = cityItems.filter((item) => !item.isProOnly);
      const proOnly = cityItems.filter((item) => item.isProOnly);
      orderedLocations = [...unlocked, ...proOnly];
    }

    if (orderedLocations.length === 0) {
      const defaults: CandidateLocationItem[] = [
        { city: 'Frankfurt', connectTarget: 'Frankfurt', country: 'de', isProOnly: false, is10Gbps: true },
        { city: 'Amsterdam', connectTarget: 'Amsterdam', country: 'nl', isProOnly: false, is10Gbps: true },
        { city: 'London', connectTarget: 'London', country: 'uk', isProOnly: false, is10Gbps: true },
        { city: 'New York', connectTarget: 'New York', country: 'us', isProOnly: false, is10Gbps: true },
        { city: 'Tokyo', connectTarget: 'Tokyo', country: 'jp', isProOnly: false, is10Gbps: true },
      ];
      orderedLocations = defaults.filter((d) => !lockedSet.has(d.city.toLowerCase()));
    }

    const allPlanned: PlannedCandidate[] = [];
    const seenKeys = new Set<string>();

    const tryPush = (item: PlannedCandidate, maxLen = poolTarget): boolean => {
      if (allPlanned.length >= maxLen) return false;
      if (
        lockedSet.has(item.city.toLowerCase()) ||
        lockedSet.has(item.connectTarget.toLowerCase())
      ) {
        return false;
      }
      const key = `${item.connectTarget.toLowerCase()}::${item.protocol}:${item.port}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      allPlanned.push(item);
      return true;
    };

    // 1. Cap proven history re-verification slots so Quick & Deep Scans always explore fresh servers & protocols
    const maxProvenInitial =
      limit <= 1
        ? 1
        : mode === 'quick'
          ? Math.min(limit >= 4 ? 2 : 1, limit - 1)
          : Math.min(2, Math.max(1, Math.floor(limit / 3)));

    const provenRecords = this.storage
      .getHistory()
      .filter((r) => {
        const c = r.country ?? classifyLocationCountry('', r.city);
        return (
          r.carrierId === carrierId &&
          r.successCount > 0 &&
          !lockedSet.has(r.city.toLowerCase()) &&
          (!r.nickname || !lockedSet.has(r.nickname.toLowerCase())) &&
          matchesCountryFilter(c, countryScope)
        );
      })
      .sort((a, b) => computeStabilityScore(b).total - computeStabilityScore(a).total);

    const overflowProven: PlannedCandidate[] = [];
    let provenAddedToInitial = 0;

    for (const rec of provenRecords) {
      const matchedLoc = scopedLocs.find(
        (l) =>
          l.city.toLowerCase() === rec.city.toLowerCase() &&
          (!rec.nickname || l.nickname.toLowerCase() === rec.nickname.toLowerCase())
      );
      const planned: PlannedCandidate = {
        city: matchedLoc?.city ?? rec.city,
        nickname: matchedLoc?.nickname ?? rec.nickname,
        connectTarget: matchedLoc?.connectTarget ?? rec.city,
        country: matchedLoc?.country ?? rec.country ?? classifyLocationCountry('', rec.city),
        protocol: rec.protocol,
        port: rec.port,
        isProven: true,
      };
      if (provenAddedToInitial < maxProvenInitial) {
        if (tryPush(planned, limit)) {
          provenAddedToInitial += 1;
        }
      } else {
        overflowProven.push(planned);
      }
    }

    // 2. Diverse Core Waves (interleaving distinct cities AND distinct protocol families)
    // Wave A: Top 2 distinct locations on Primary Protocol
    if (orderedLocations[0]) {
      tryPush({ ...orderedLocations[0], protocol: primaryProto.protocol, port: primaryProto.port });
    }
    if (orderedLocations[1]) {
      tryPush({ ...orderedLocations[1], protocol: primaryProto.protocol, port: primaryProto.port });
    }

    // Wave B: Anti-censorship alternative protocol #1 (e.g. wstunnel or stealth) on best location
    if (orderedLocations[0] && altProtos[0]) {
      tryPush({ ...orderedLocations[0], protocol: altProtos[0].protocol, port: altProtos[0].port });
    }

    // Wave C (Deep & larger scans): 3rd distinct city on Primary Protocol + alt protocol #2 on 2nd location
    if (orderedLocations[2]) {
      tryPush({ ...orderedLocations[2], protocol: primaryProto.protocol, port: primaryProto.port });
    }
    if (orderedLocations[1] && altProtos[1]) {
      tryPush({ ...orderedLocations[1], protocol: altProtos[1].protocol, port: altProtos[1].port });
    } else if (orderedLocations[1] && altProtos[0]) {
      tryPush({ ...orderedLocations[1], protocol: altProtos[0].protocol, port: altProtos[0].port });
    }

    // Wave D: Secondary port on Primary Protocol (e.g., wireguard:53 or wireguard:123)
    if (orderedLocations[0] && secondarySameProto) {
      tryPush({
        ...orderedLocations[0],
        protocol: secondarySameProto.protocol,
        port: secondarySameProto.port,
      });
    }

    // Wave E: Remaining distinct protocol families on top locations (interleaved round-robin)
    const maxCityIndex = Math.min(orderedLocations.length, 10);
    for (let cityIdx = 0; cityIdx < maxCityIndex && allPlanned.length < poolTarget; cityIdx++) {
      const loc = orderedLocations[cityIdx];
      for (const proto of diverseProtos) {
        tryPush({ ...loc, protocol: proto.protocol, port: proto.port });
        if (allPlanned.length >= poolTarget) break;
      }
    }

    // Wave F: Overflow proven records into reserve pool (useful if Pro-locked or pivot replacements trigger)
    for (const p of overflowProven) {
      tryPush(p, poolTarget);
    }

    const initial = allPlanned.slice(0, limit);
    const reserve = allPlanned.slice(limit);

    return { initial, reserve };
  }

  private toCandidateResult(
    carrierId: CarrierId,
    item: PlannedCandidate,
    probeCount: number
  ): BenchmarkCandidateResult {
    return {
      id: `${buildRecordId(carrierId, item.city, item.protocol, item.port)}::${item.connectTarget.toLowerCase()}`,
      city: item.city,
      nickname: item.nickname,
      connectTarget: item.connectTarget,
      country: item.country,
      protocol: item.protocol,
      port: item.port,
      status: 'queued',
      assignedIp: '',
      connectTimeMs: null,
      avgLatencyMs: null,
      jitterMs: null,
      throughputMbps: null,
      probesPassed: 0,
      probesTotal: probeCount,
    };
  }

  public async runBenchmark(
    carrierId: CarrierId,
    mode: BenchmarkMode,
    countryScope: CountryFilterId = 'all'
  ): Promise<BenchmarkProgress> {
    if (this.running && this.currentProgress) {
      return this.currentProgress;
    }

    this.running = true;
    this.cancelRequested = false;

    const runId = `scan-${Date.now()}`;
    const startedAt = new Date().toISOString();
    const probeCount = mode === 'deep' ? DEEP_PROBE_COUNT : QUICK_PROBE_COUNT;
    const scopeLabel =
      countryScope === 'all'
        ? 'پیشنهاد اپراتور'
        : countryScope === 'top5'
          ? '۵ کشور منتخب (آمریکا، آلمان، هلند، ژاپن، انگلیس)'
          : getCountryLabelFa(countryScope);

    this.diagnostics.log({
      source: 'benchmark',
      level: 'info',
      title: `شروع اسکن هوشمند (${mode === 'quick' ? 'سریع' : 'عمیق'} • ${scopeLabel}) برای ${CARRIER_PRESETS[carrierId].nameFa}`,
    });

    try {
      const initialStatus = await this.cli.getStatus({ quietLog: true });
      if (!initialStatus.cliInstalled || !initialStatus.loggedIn) {
        const failedProgress: BenchmarkProgress = {
          runId,
          active: false,
          cancelling: false,
          mode,
          countryScope,
          carrierId,
          currentIndex: 0,
          total: 0,
          phaseTextFa: initialStatus.issueMessageFa || 'امکان اجرای اسکن وجود ندارد.',
          candidates: [],
          winner: null,
          startedAt,
          finishedAt: new Date().toISOString(),
        };
        this.emitProgress(failedProgress);
        return failedProgress;
      }

      const locationsResult = await this.cli.getLocations(false);
      const plan = this.buildCandidateMatrix(carrierId, mode, countryScope, locationsResult);
      const reserveQueue: PlannedCandidate[] = [...plan.reserve];
      const scheduledIds = new Set<string>();

      const candidates: BenchmarkCandidateResult[] = plan.initial.map((item) => {
        const c = this.toCandidateResult(carrierId, item, probeCount);
        scheduledIds.add(c.id);
        return c;
      });

      const progress: BenchmarkProgress = {
        runId,
        active: true,
        cancelling: false,
        mode,
        countryScope,
        carrierId,
        currentIndex: 0,
        total: candidates.length,
        phaseTextFa: `آماده‌سازی ${candidates.length} کاندیدا (${scopeLabel}) برای اسکن ${mode === 'quick' ? 'سریع' : 'عمیق'}...`,
        candidates,
        winner: null,
        startedAt,
      };
      this.emitProgress(progress);

      const settings = this.storage.getSettings();
      const targetTestCount = Math.max(
        1,
        mode === 'quick' ? settings.quickScanCount : settings.deepScanCount
      );
      const connectTimeoutMs = settings.scanConnectTimeoutSec * 1000;
      const runLockedCities = new Set(this.storage.getProLockedCities().map((c) => c.toLowerCase()));

      // Adaptive protocol pivot tracking
      const protocolFailedCities = new Map<WindscribeProtocol, Set<string>>();
      const protocolSucceeded = new Set<WindscribeProtocol>();
      const blockedProtocols = new Set<WindscribeProtocol>();
      const notes: string[] = [];

      let proLockedReplacements = 0;
      const maxProReplacements = Math.max(targetTestCount, 4);
      let currentlyConnectedCandidateId: string | null = null;
      let stoppedByUserChoice = false;
      let preferredKeepCandidate: BenchmarkCandidateResult | null = null;

      const popNextReserve = (excludeBlockedProtos: boolean): BenchmarkCandidateResult | null => {
        for (let idx = 0; idx < reserveQueue.length; idx++) {
          const item = reserveQueue[idx];
          if (
            runLockedCities.has(item.city.toLowerCase()) ||
            runLockedCities.has(item.connectTarget.toLowerCase())
          ) {
            continue;
          }
          if (excludeBlockedProtos && blockedProtocols.has(item.protocol)) {
            continue;
          }
          const built = this.toCandidateResult(carrierId, item, probeCount);
          if (scheduledIds.has(built.id)) {
            continue;
          }
          reserveQueue.splice(idx, 1);
          scheduledIds.add(built.id);
          return built;
        }
        return null;
      };

      const triggerAdaptiveProtocolPivot = (
        failedProto: WindscribeProtocol,
        failedCity: string,
        currentIdx: number
      ) => {
        if (protocolSucceeded.has(failedProto) || blockedProtocols.has(failedProto)) return;
        const citySet = protocolFailedCities.get(failedProto) ?? new Set<string>();
        citySet.add(failedCity.toLowerCase());
        protocolFailedCities.set(failedProto, citySet);

        // If 2 distinct cities failed on this protocol with 0 successes, pivot remaining queued slots away from it
        if (citySet.size >= 2) {
          blockedProtocols.add(failedProto);
          let replacedCount = 0;
          for (let j = currentIdx + 1; j < candidates.length; j++) {
            if (candidates[j].status === 'queued' && candidates[j].protocol === failedProto) {
              const alt = popNextReserve(true);
              if (alt) {
                candidates[j] = alt;
                replacedCount += 1;
              } else {
                candidates[j].status = 'cancelled';
                candidates[j].errorReason = `پروتکل ${failedProto} روی این اینترنت ناپایدار/مسدود تشخیص داده شد`;
              }
            }
          }
          const note =
            replacedCount > 0
              ? `پروتکل ${failedProto} روی ۲ سرور متوالی ناموفق بود؛ ${replacedCount} اسلات باقی‌مانده به پروتکل‌های جایگزین منتقل شد.`
              : `پروتکل ${failedProto} روی ۲ سرور متوالی ناموفق بود؛ ادامه با پروتکل‌های جایگزین.`;
          notes.push(note);
          progress.summaryNoteFa = notes.join(' • ');
          this.diagnostics.log({
            source: 'benchmark',
            level: 'warn',
            title: `چرخش هوشمند پروتکل (Adaptive Pivot): ${failedProto}`,
            detail: note,
          });
        }
      };

      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        progress.currentIndex = i;
        progress.total = candidates.length;
        const displayName = cand.nickname ? `${cand.city} (${cand.nickname})` : cand.city;

        if (this.cancelRequested) {
          for (let j = i; j < candidates.length; j++) {
            if (candidates[j].status === 'queued') {
              candidates[j].status = 'cancelled';
            }
          }
          this.emitProgress(progress);
          break;
        }

        if (cand.status !== 'queued') {
          continue;
        }

        if (
          runLockedCities.has(cand.city.toLowerCase()) ||
          runLockedCities.has(cand.connectTarget.toLowerCase())
        ) {
          cand.status = 'pro_locked';
          cand.errorReason = 'نیازمند اشتراک Pro (رد شد)';
          if (proLockedReplacements < maxProReplacements) {
            const replacement = popNextReserve(true);
            if (replacement) {
              candidates.push(replacement);
              proLockedReplacements += 1;
              progress.total = candidates.length;
            }
          }
          this.emitProgress(progress);
          continue;
        }

        // Step 1: Clean Pre-State — skip redundant CLI disconnect if already Disconnected
        cand.status = 'disconnecting';
        progress.phaseTextFa = `[${i + 1}/${candidates.length}] آماده‌سازی اتصال برای ${displayName} (${cand.protocol}:${cand.port})...`;
        this.emitProgress(progress);

        await this.cli.ensureDisconnected(5000);
        currentlyConnectedCandidateId = null;

        if (this.cancelRequested) {
          cand.status = 'cancelled';
          continue;
        }

        // Step 2: Connect Attempt (targeting specific datacenter nickname or city)
        cand.status = 'connecting';
        progress.phaseTextFa = `[${i + 1}/${candidates.length}] در حال اتصال به ${displayName} با ${cand.protocol}:${cand.port}...`;
        this.emitProgress(progress);

        const connectOutcome = await this.cli.connect(cand.connectTarget, cand.protocol, cand.port, {
          timeoutMs: connectTimeoutMs,
          shouldCancel: () => this.cancelRequested,
        });

        cand.connectTimeMs = connectOutcome.connectTimeMs;

        if (connectOutcome.proLocked) {
          const lockedTargetLower = cand.connectTarget.toLowerCase();
          runLockedCities.add(lockedTargetLower);
          await this.storage.markCityProLocked(cand.connectTarget);
          cand.status = 'pro_locked';
          cand.errorReason = connectOutcome.errorFa || 'نیازمند اشتراک Pro';

          // Replace any remaining queued candidates targeting the same newly locked server in-place
          for (let j = i + 1; j < candidates.length; j++) {
            if (
              candidates[j].status === 'queued' &&
              candidates[j].connectTarget.toLowerCase() === lockedTargetLower
            ) {
              const inPlaceAlt = popNextReserve(true);
              if (inPlaceAlt) {
                candidates[j] = inPlaceAlt;
              } else {
                candidates[j].status = 'pro_locked';
                candidates[j].errorReason = 'نیازمند اشتراک Pro (رد شد)';
              }
            }
          }

          // Dynamically promote a reserve candidate so Quick/Deep Scan still tests the full target count
          if (proLockedReplacements < maxProReplacements) {
            const replacement = popNextReserve(true);
            if (replacement) {
              candidates.push(replacement);
              proLockedReplacements += 1;
              progress.total = candidates.length;
              this.diagnostics.log({
                source: 'benchmark',
                level: 'info',
                title: `جایگزینی خودکار سرور Pro (${displayName} ← ${replacement.city})`,
              });
            }
          }

          this.notifyHistoryChanged();
          this.emitProgress(progress);
          continue;
        }

        if (connectOutcome.cancelled || this.cancelRequested) {
          cand.status = 'cancelled';
          this.emitProgress(progress);
          await this.cli.ensureDisconnected(4000);
          continue;
        }

        if (!connectOutcome.ok) {
          cand.status = 'failed';
          cand.errorReason = connectOutcome.errorFa || 'اتصال ناموفق بود';
          await this.storage.recordAttempt({
            carrierId,
            city: cand.city,
            nickname: cand.nickname,
            country: cand.country,
            protocol: cand.protocol,
            port: cand.port,
            success: false,
            connectTimeMs: connectOutcome.connectTimeMs,
          });
          triggerAdaptiveProtocolPivot(cand.protocol, cand.city, i);
          this.notifyHistoryChanged();
          this.emitProgress(progress);
          continue;
        }

        // Detect silent Windscribe protocol/port auto-failover
        const actualProto = normalizeValidProtocol(connectOutcome.status.protocol);
        const actualPort = connectOutcome.status.port;
        if (actualProto && (actualProto !== cand.protocol || (actualPort && actualPort !== cand.port))) {
          cand.actualProtocol = actualProto;
          cand.actualPort = actualPort;
          this.diagnostics.log({
            source: 'benchmark',
            level: 'info',
            title: `تغییر خودکار پروتکل توسط Windscribe: ${cand.protocol}:${cand.port} ← ${actualProto}:${actualPort ?? cand.port}`,
          });
        }

        // Step 3: Real End-to-End Tunnel Verification (warm-up + median RTT + jitter + Deep throughput)
        cand.status = 'verifying_tunnel';
        cand.assignedIp = connectOutcome.status.assignedIp;
        progress.phaseTextFa =
          mode === 'deep'
            ? `[${i + 1}/${candidates.length}] تست دقیق پینگ، جیتر و سرعت دانلود روی ${displayName}...`
            : `[${i + 1}/${candidates.length}] تست واقعی عبور ترافیک و پینگ تونل روی ${displayName}...`;
        this.emitProgress(progress);

        await sleep(900);

        if (this.cancelRequested) {
          cand.status = 'cancelled';
          this.emitProgress(progress);
          await this.cli.ensureDisconnected(4000);
          continue;
        }

        const probeAbort = new AbortController();
        this.activeProbeAbort = probeAbort;
        let probe: TunnelProbeResult;
        try {
          probe = await verifyTunnelConnectivity(this.diagnostics, {
            signal: probeAbort.signal,
            mode,
          });
        } finally {
          if (this.activeProbeAbort === probeAbort) {
            this.activeProbeAbort = null;
          }
        }

        if (this.cancelRequested) {
          cand.status = 'cancelled';
          this.emitProgress(progress);
          await this.cli.ensureDisconnected(4000);
          continue;
        }

        cand.probesPassed = probe.probesPassed;
        cand.probesTotal = probe.probesTotal;
        cand.avgLatencyMs = probe.avgLatencyMs;
        cand.jitterMs = probe.jitterMs ?? null;
        cand.throughputMbps = probe.throughputMbps ?? null;

        if (!cand.assignedIp) {
          const freshStatus = await this.cli.getStatus({ quietLog: true });
          cand.assignedIp = freshStatus.assignedIp;
        }

        const effectiveProto = actualProto ?? cand.protocol;
        const effectivePort = actualPort && actualPort > 0 ? actualPort : cand.port;

        if (!probe.ok) {
          cand.status = 'failed';
          cand.errorReason = probe.error || 'تونل متصل شد اما اینترنت عبور نکرد (Blackhole)';
          await this.storage.recordAttempt({
            carrierId,
            city: cand.city,
            nickname: cand.nickname,
            country: cand.country,
            protocol: effectiveProto,
            port: effectivePort,
            success: false,
            assignedIp: cand.assignedIp,
            connectTimeMs: cand.connectTimeMs,
          });
          triggerAdaptiveProtocolPivot(cand.protocol, cand.city, i);
          this.notifyHistoryChanged();
          this.emitProgress(progress);
          continue;
        }

        // Success!
        protocolSucceeded.add(cand.protocol);
        protocolSucceeded.add(effectiveProto);

        const updatedHistory = await this.storage.recordAttempt({
          carrierId,
          city: cand.city,
          nickname: cand.nickname,
          country: cand.country,
          protocol: effectiveProto,
          port: effectivePort,
          success: true,
          assignedIp: cand.assignedIp,
          avgLatencyMs: probe.avgLatencyMs,
          connectTimeMs: cand.connectTimeMs,
        });
        const recId = buildRecordId(carrierId, cand.city, effectiveProto, effectivePort);
        const matchedRec = updatedHistory.find((r) => r.id === recId);
        cand.stabilityScore = matchedRec ? computeStabilityScore(matchedRec).total : 70;
        cand.qualityScore = computeBenchmarkQualityScore({
          probesPassed: cand.probesPassed,
          probesTotal: cand.probesTotal,
          avgLatencyMs: cand.avgLatencyMs,
          jitterMs: cand.jitterMs,
          connectTimeMs: cand.connectTimeMs,
          throughputMbps: cand.throughputMbps,
        });
        cand.status = 'passed';
        currentlyConnectedCandidateId = cand.id;

        this.notifyHistoryChanged();
        this.notifyConfirmedConnect(cand, probe);

        const remainingQueuedCount = candidates
          .slice(i + 1)
          .filter((c) => c.status === 'queued').length;

        if (remainingQueuedCount > 0) {
          const passedLabel = cand.nickname ? `${cand.city} (${cand.nickname})` : cand.city;
          const speedBadge =
            cand.throughputMbps !== null && cand.throughputMbps !== undefined
              ? ` • ${cand.throughputMbps} Mbps`
              : '';
          progress.winner = cand;
          progress.pausedForConfirmation = true;
          progress.pausedCandidate = cand;
          progress.remainingCount = remainingQueuedCount;
          progress.phaseTextFa = `متصل هستی به ${passedLabel} (${effectiveProto}:${effectivePort} • پینگ ${cand.avgLatencyMs}ms${speedBadge}) — می‌خواهی اسکن ادامه یابد؟`;
          this.diagnostics.log({
            source: 'benchmark',
            level: 'success',
            title: `آی‌پی سالم و پایدار پیدا شد؛ اسکن متوقف و منتظر پاسخ کاربر است`,
            detail: `${passedLabel} | ${cand.assignedIp || '—'} | ${effectiveProto}:${effectivePort} | پینگ ${cand.avgLatencyMs}ms${speedBadge} | باقی‌مانده: ${remainingQueuedCount}`,
          });
          const choicePromise = this.waitForUserConfirmation();
          this.emitProgress(progress);

          const choice = await choicePromise;
          progress.pausedForConfirmation = false;
          progress.pausedCandidate = null;
          progress.remainingCount = 0;

          if (choice === 'stop') {
            stoppedByUserChoice = true;
            preferredKeepCandidate = cand;
            for (let j = i + 1; j < candidates.length; j++) {
              if (candidates[j].status === 'queued') {
                candidates[j].status = 'cancelled';
              }
            }
            this.diagnostics.log({
              source: 'benchmark',
              level: 'info',
              title: `کاربر توقف اسکن را انتخاب کرد — اتصال به ${passedLabel} حفظ شد`,
            });
            this.emitProgress(progress);
            break;
          }

          this.diagnostics.log({
            source: 'benchmark',
            level: 'info',
            title: `کاربر ادامه اسکن را انتخاب کرد (${remainingQueuedCount} سرور باقی‌مانده)`,
          });
          progress.phaseTextFa = `در حال ادامه اسکن (${remainingQueuedCount} سرور باقی‌مانده)...`;
          this.emitProgress(progress);
        } else {
          this.emitProgress(progress);
        }
      }

      // Rank passed candidates by real-time composite qualityScore -> packet pass rate -> median RTT -> stabilityScore
      const passed = candidates
        .filter((c) => c.status === 'passed')
        .sort((a, b) => {
          const qa = a.qualityScore ?? 0;
          const qb = b.qualityScore ?? 0;
          if (Math.abs(qb - qa) >= 3) return qb - qa;
          const rateA = a.probesTotal > 0 ? a.probesPassed / a.probesTotal : 0;
          const rateB = b.probesTotal > 0 ? b.probesPassed / b.probesTotal : 0;
          if (Math.abs(rateB - rateA) > 0.01) return rateB - rateA;
          const latA = a.avgLatencyMs ?? 9999;
          const latB = b.avgLatencyMs ?? 9999;
          if (Math.abs(latA - latB) > 20) return latA - latB;
          return (b.stabilityScore ?? 0) - (a.stabilityScore ?? 0);
        });

      let activeWinner: BenchmarkCandidateResult | null =
        stoppedByUserChoice && preferredKeepCandidate
          ? preferredKeepCandidate
          : (passed[0] ?? null);
      progress.winner = activeWinner;
      progress.stoppedByUserChoice = stoppedByUserChoice;

      if (stoppedByUserChoice && preferredKeepCandidate) {
        const keepProto =
          normalizeValidProtocol(preferredKeepCandidate.actualProtocol) ??
          preferredKeepCandidate.protocol;
        const keepPort =
          preferredKeepCandidate.actualPort && preferredKeepCandidate.actualPort > 0
            ? preferredKeepCandidate.actualPort
            : preferredKeepCandidate.port;
        const keepLabel = preferredKeepCandidate.nickname
          ? `${preferredKeepCandidate.city} (${preferredKeepCandidate.nickname})`
          : preferredKeepCandidate.city;
        const speedBadge =
          preferredKeepCandidate.throughputMbps !== null &&
          preferredKeepCandidate.throughputMbps !== undefined
            ? ` • ${preferredKeepCandidate.throughputMbps} Mbps`
            : '';
        progress.phaseTextFa = `متصل هستی به ${keepLabel} (${keepProto}:${keepPort}) با پینگ ${preferredKeepCandidate.avgLatencyMs}ms${speedBadge} — اسکن متوقف شد.`;
      } else if (passed.length > 0) {
        let connectedWinner: BenchmarkCandidateResult | null = null;
        const maxFallbackTries = Math.min(passed.length, 3);

        for (let idx = 0; idx < maxFallbackTries; idx++) {
          const targetWinner = passed[idx];
          const winProto = normalizeValidProtocol(targetWinner.actualProtocol) ?? targetWinner.protocol;
          const winPort =
            targetWinner.actualPort && targetWinner.actualPort > 0
              ? targetWinner.actualPort
              : targetWinner.port;
          const winLabel = targetWinner.nickname
            ? `${targetWinner.city} (${targetWinner.nickname})`
            : targetWinner.city;

          if (currentlyConnectedCandidateId === targetWinner.id) {
            connectedWinner = targetWinner;
            const speedBadge =
              targetWinner.throughputMbps !== null && targetWinner.throughputMbps !== undefined
                ? ` • ${targetWinner.throughputMbps} Mbps`
                : '';
            progress.phaseTextFa = `برنده اسکن: ${winLabel} (${winProto}:${winPort}) با پینگ ${targetWinner.avgLatencyMs}ms${speedBadge} — اتصال فعال ماند.`;
            break;
          }

          progress.phaseTextFa =
            idx === 0
              ? `در حال اتصال به بهترین سرور یافت‌شده: ${winLabel} (${winProto}:${winPort})...`
              : `اتصال به برنده قبلی ناموفق بود؛ تلاش برای اتصال به نفر ${idx + 1}: ${winLabel}...`;
          this.emitProgress(progress);

          await this.cli.ensureDisconnected(5000);
          const finalConnect = await this.cli.connect(targetWinner.connectTarget, winProto, winPort, {
            timeoutMs: connectTimeoutMs,
          });

          if (finalConnect.ok) {
            if (finalConnect.status.assignedIp) {
              targetWinner.assignedIp = finalConnect.status.assignedIp;
              await this.storage.recordRotatedIp(
                carrierId,
                targetWinner.city,
                winProto,
                winPort,
                finalConnect.status.assignedIp
              );
              this.notifyHistoryChanged();
            }
            connectedWinner = targetWinner;
            const speedBadge =
              targetWinner.throughputMbps !== null && targetWinner.throughputMbps !== undefined
                ? ` • ${targetWinner.throughputMbps} Mbps`
                : '';
            progress.phaseTextFa = `اسکن تکمیل شد — متصل به برنده: ${winLabel} (${winProto}:${winPort}) با پینگ ${targetWinner.avgLatencyMs}ms${speedBadge}`;
            break;
          }

          this.diagnostics.log({
            source: 'benchmark',
            level: 'warn',
            title: `اتصال مجدد به برنده #${idx + 1} (${winLabel}) ناموفق بود`,
            detail: finalConnect.errorFa,
          });
        }

        if (connectedWinner) {
          activeWinner = connectedWinner;
          progress.winner = connectedWinner;
        } else if (activeWinner) {
          const winLabel = activeWinner.nickname
            ? `${activeWinner.city} (${activeWinner.nickname})`
            : activeWinner.city;
          progress.phaseTextFa = `اسکن تکمیل شد؛ اتصال مجدد به ${winLabel} انجام نشد — می‌توانید از جدول زیر دستی متصل شوید.`;
        }
      } else {
        await this.cli.ensureDisconnected(5000);
        progress.phaseTextFa = this.cancelRequested
          ? 'اسکن متوقف شد و سرور سالمی پیش از توقف ثبت نشده بود.'
          : 'هیچ‌یک از سرورهای تست‌شده ترافیک سالم نداشتند. تنظیمات AmneziaWG در Windscribe را بررسی کرده یا حالت عمیق را امتحان کنید.';
      }

      progress.active = false;
      progress.cancelling = false;
      progress.pausedForConfirmation = false;
      progress.pausedCandidate = null;
      progress.remainingCount = 0;
      progress.finishedAt = new Date().toISOString();
      this.emitProgress(progress);

      this.diagnostics.log({
        source: 'benchmark',
        level: activeWinner ? 'success' : 'warn',
        title: activeWinner
          ? `پایان اسکن هوشمند — برنده: ${activeWinner.city} (${activeWinner.protocol}:${activeWinner.port}, ${activeWinner.avgLatencyMs}ms, کیفیت ${activeWinner.qualityScore ?? '—'}/100)`
          : 'پایان اسکن هوشمند بدون سرور موفق',
      });

      return this.currentProgress!;
    } finally {
      if (this.pauseResolver) {
        const resolve = this.pauseResolver;
        this.pauseResolver = null;
        resolve('stop');
      }
      this.activeProbeAbort = null;
      this.running = false;
      this.cancelRequested = false;
    }
  }
}
