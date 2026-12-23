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
const PROBE_COUNT = 3;
const PROBE_TIMEOUT_MS = 4000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/**
 * Executes up to 3 real end-to-end HTTP 204 timing probes through the active network/tunnel.
 * Catches blackholed/dead WireGuard handshakes where the CLI reports Connected but no traffic passes.
 * Supports instant cancellation via AbortSignal and short-circuits dead blackholes after 2 failed rounds.
 */
export async function verifyTunnelConnectivity(
  diagnostics: DiagnosticsService,
  options?: { signal?: AbortSignal }
): Promise<TunnelProbeResult> {
  const signal = options?.signal;
  const latencies: number[] = [];
  const errors: string[] = [];
  let endpointUsed = PRIMARY_PROBE_URL;
  let consecutiveFailures = 0;

  for (let i = 1; i <= PROBE_COUNT; i++) {
    if (signal?.aborted) break;

    let probe = await runSingleHttpProbe(PRIMARY_PROBE_URL, 'HEAD', PROBE_TIMEOUT_MS, signal);
    if (probe.aborted || signal?.aborted) break;

    if (!probe.ok && probe.status === 405) {
      probe = await runSingleHttpProbe(PRIMARY_PROBE_URL, 'GET', PROBE_TIMEOUT_MS, signal);
      if (probe.aborted || signal?.aborted) break;
    }

    if (probe.ok) {
      latencies.push(probe.latencyMs);
      endpointUsed = PRIMARY_PROBE_URL;
      consecutiveFailures = 0;
      continue;
    }

    const fallback = await runSingleHttpProbe(FALLBACK_PROBE_URL, 'GET', PROBE_TIMEOUT_MS, signal);
    if (fallback.aborted || signal?.aborted) break;

    if (fallback.ok) {
      latencies.push(fallback.latencyMs);
      endpointUsed = FALLBACK_PROBE_URL;
      consecutiveFailures = 0;
    } else {
      consecutiveFailures += 1;
      errors.push(
        `Probe #${i}: primary=${probe.error || `HTTP ${probe.status}`}, fallback=${fallback.error || `HTTP ${fallback.status}`}`
      );
      // If both Cloudflare and Google 204 failed twice consecutively with 0 passes, tunnel is dead/blackholed
      if (latencies.length === 0 && consecutiveFailures >= 2) {
        break;
      }
    }
  }

  const probesPassed = latencies.length;
  const ok = probesPassed > 0;
  const avgLatencyMs = ok
    ? Math.round(latencies.reduce((sum, x) => sum + x, 0) / latencies.length)
    : null;
  const minLatencyMs = ok ? Math.min(...latencies) : null;
  const maxLatencyMs = ok ? Math.max(...latencies) : null;
  const checkedAt = new Date().toISOString();

  if (!signal?.aborted) {
    diagnostics.log({
      source: 'benchmark',
      level: ok ? 'success' : 'error',
      title: ok
        ? `تست عبور ترافیک تونل موفق (${probesPassed}/${PROBE_COUNT} — میانگین ${avgLatencyMs}ms)`
        : `تست تونل ناموفق (0/${PROBE_COUNT} — احتمال Blackhole)`,
      command: `HTTP 204 Probe → ${endpointUsed}`,
      durationMs: avgLatencyMs ?? undefined,
      detail: ok
        ? `نمونه‌ها: ${latencies.map((l) => `${l}ms`).join(' ، ')} (کمترین: ${minLatencyMs}ms، بیشترین: ${maxLatencyMs}ms)`
        : errors.join('\n'),
    });
  }

  return {
    ok,
    avgLatencyMs,
    minLatencyMs,
    maxLatencyMs,
    probesPassed,
    probesTotal: PROBE_COUNT,
    endpointUsed,
    error: ok ? undefined : errors[0] || 'عبور ترافیک از تونل تایید نشد',
    checkedAt,
  };
}

type ProgressListener = (progress: BenchmarkProgress) => void;
type HistoryChangedListener = () => void;

interface PlannedCandidate {
  city: string;
  nickname?: string;
  connectTarget: string;
  country: Exclude<CountryFilterId, 'all' | 'top5'>;
  protocol: WindscribeProtocol;
  port: number;
}

export class BenchmarkEngine {
  private readonly diagnostics: DiagnosticsService;
  private readonly storage: AtomicJsonStorage;
  private readonly cli: WindscribeCliService;

  private readonly progressListeners = new Set<ProgressListener>();
  private readonly historyListeners = new Set<HistoryChangedListener>();

  private currentProgress: BenchmarkProgress | null = null;
  private cancelRequested = false;
  private activeProbeAbort: AbortController | null = null;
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

  private emitProgress(progress: BenchmarkProgress): void {
    this.currentProgress = {
      ...progress,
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

  public requestCancel(): void {
    if (!this.running || !this.currentProgress) return;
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

  private buildCandidateMatrix(
    carrierId: CarrierId,
    mode: BenchmarkMode,
    countryScope: CountryFilterId,
    locationsResult: LocationsResult
  ): PlannedCandidate[] {
    const settings = this.storage.getSettings();
    const limit = mode === 'quick' ? settings.quickScanCount : settings.deepScanCount;
    const lockedSet = new Set(this.storage.getProLockedCities().map((c) => c.toLowerCase()));

    const customProfile = settings.carrierProfiles[carrierId] ?? CARRIER_PRESETS[carrierId];
    const preset = CARRIER_PRESETS[carrierId];
    const rawProtos: ProtocolPort[] =
      customProfile.priorityProtocols.length > 0
        ? customProfile.priorityProtocols
        : preset.priorityProtocols;

    const firstProto = rawProtos[0] ?? { protocol: 'wireguard' as WindscribeProtocol, port: 443 };
    const secondProto = rawProtos[1];
    const altProtocol = rawProtos.find((p) => p.protocol !== firstProto.protocol);

    // Filter active non-disabled locations matching countryScope
    const scopedLocs = locationsResult.locations.filter(
      (loc) =>
        !loc.isDisabled &&
        !lockedSet.has(loc.city.toLowerCase()) &&
        !lockedSet.has(loc.connectTarget.toLowerCase()) &&
        matchesCountryFilter(loc.country, countryScope)
    );

    const chosen: PlannedCandidate[] = [];
    const seenKeys = new Set<string>();

    const tryPush = (item: PlannedCandidate) => {
      if (chosen.length >= limit) return;
      if (
        lockedSet.has(item.city.toLowerCase()) ||
        lockedSet.has(item.connectTarget.toLowerCase())
      ) {
        return;
      }
      const key = `${item.connectTarget.toLowerCase()}::${item.protocol}:${item.port}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      chosen.push(item);
    };

    // 1. Prioritize previously proven successful combos matching carrier + countryScope first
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

    for (const rec of provenRecords) {
      const matchedLoc = scopedLocs.find(
        (l) =>
          l.city.toLowerCase() === rec.city.toLowerCase() &&
          (!rec.nickname || l.nickname.toLowerCase() === rec.nickname.toLowerCase())
      );
      tryPush({
        city: matchedLoc?.city ?? rec.city,
        nickname: matchedLoc?.nickname ?? rec.nickname,
        connectTarget: matchedLoc?.connectTarget ?? rec.city,
        country: matchedLoc?.country ?? rec.country ?? classifyLocationCountry('', rec.city),
        protocol: rec.protocol,
        port: rec.port,
      });
    }

    // 2. When scanning a specific country (US/DE/NL/JP/UK) or top5, prioritize distinct datacenters/cities in that scope
    if (countryScope !== 'all') {
      // Order scoped locations: free/unlocked first when available, then 10Gbps, then distinct cities
      const orderedLocs = [...scopedLocs].sort((a, b) => {
        if (a.isProOnly !== b.isProOnly) return a.isProOnly ? 1 : -1;
        if (a.is10Gbps !== b.is10Gbps) return a.is10Gbps ? -1 : 1;
        return 0;
      });

      // Spread across distinct cities first before repeating another datacenter in the same city
      const distinctCityFirst: typeof orderedLocs = [];
      const secondaryDatacenters: typeof orderedLocs = [];
      const seenCity = new Set<string>();
      for (const loc of orderedLocs) {
        const key = loc.city.toLowerCase();
        if (!seenCity.has(key)) {
          seenCity.add(key);
          distinctCityFirst.push(loc);
        } else {
          secondaryDatacenters.push(loc);
        }
      }
      const prioritizedLocs = [...distinctCityFirst, ...secondaryDatacenters];

      // Wave A: top locations with #1 protocol + fallback protocol on #1 location
      if (prioritizedLocs[0]) {
        const l0 = prioritizedLocs[0];
        tryPush({
          city: l0.city,
          nickname: l0.nickname,
          connectTarget: l0.connectTarget,
          country: l0.country,
          protocol: firstProto.protocol,
          port: firstProto.port,
        });
      }
      if (prioritizedLocs[1]) {
        const l1 = prioritizedLocs[1];
        tryPush({
          city: l1.city,
          nickname: l1.nickname,
          connectTarget: l1.connectTarget,
          country: l1.country,
          protocol: firstProto.protocol,
          port: firstProto.port,
        });
      }
      if (prioritizedLocs[0] && altProtocol) {
        const l0 = prioritizedLocs[0];
        tryPush({
          city: l0.city,
          nickname: l0.nickname,
          connectTarget: l0.connectTarget,
          country: l0.country,
          protocol: altProtocol.protocol,
          port: altProtocol.port,
        });
      }

      // Wave B: sweep all prioritized datacenters across protocols
      for (const proto of rawProtos) {
        for (const loc of prioritizedLocs) {
          tryPush({
            city: loc.city,
            nickname: loc.nickname,
            connectTarget: loc.connectTarget,
            country: loc.country,
            protocol: proto.protocol,
            port: proto.port,
          });
          if (chosen.length >= limit) break;
        }
        if (chosen.length >= limit) break;
      }

      return chosen;
    }

    // 3. Default carrier-wide scan (intersected with real CLI locations when supported)
    const rawCities =
      customProfile.candidateCities.length > 0 ? customProfile.candidateCities : preset.candidateCities;
    const locByCity = new Map<string, (typeof scopedLocs)[number]>();
    for (const loc of scopedLocs) {
      const k = loc.city.toLowerCase();
      if (!locByCity.has(k) || (!loc.isProOnly && locByCity.get(k)?.isProOnly)) {
        locByCity.set(k, loc);
      }
    }

    const candidateEntries: Array<{
      city: string;
      nickname?: string;
      connectTarget: string;
      country: Exclude<CountryFilterId, 'all' | 'top5'>;
    }> = rawCities
      .filter((c) => !lockedSet.has(c.toLowerCase()))
      .filter((c) => !locationsResult.supported || locByCity.has(c.toLowerCase()))
      .map((c) => {
        const matched = locByCity.get(c.toLowerCase());
        return {
          city: matched?.city ?? c,
          nickname: matched?.nickname,
          connectTarget: matched?.connectTarget ?? c,
          country: matched?.country ?? classifyLocationCountry('', c),
        };
      });

    if (candidateEntries.length === 0) {
      const defaults: Array<{
        city: string;
        connectTarget: string;
        country: Exclude<CountryFilterId, 'all' | 'top5'>;
      }> = [
        { city: 'Frankfurt', connectTarget: 'Frankfurt', country: 'de' },
        { city: 'Amsterdam', connectTarget: 'Amsterdam', country: 'nl' },
        { city: 'London', connectTarget: 'London', country: 'uk' },
        { city: 'New York', connectTarget: 'New York', country: 'us' },
        { city: 'Tokyo', connectTarget: 'Tokyo', country: 'jp' },
      ];
      for (const d of defaults) {
        if (!lockedSet.has(d.city.toLowerCase())) {
          candidateEntries.push(d);
        }
      }
    }

    if (candidateEntries[0]) {
      tryPush({ ...candidateEntries[0], protocol: firstProto.protocol, port: firstProto.port });
    }
    if (candidateEntries[1]) {
      tryPush({ ...candidateEntries[1], protocol: firstProto.protocol, port: firstProto.port });
    }
    if (candidateEntries[0] && altProtocol) {
      tryPush({ ...candidateEntries[0], protocol: altProtocol.protocol, port: altProtocol.port });
    }
    if (candidateEntries[0] && secondProto) {
      tryPush({ ...candidateEntries[0], protocol: secondProto.protocol, port: secondProto.port });
    }

    for (const proto of rawProtos) {
      for (const entry of candidateEntries) {
        tryPush({ ...entry, protocol: proto.protocol, port: proto.port });
        if (chosen.length >= limit) break;
      }
      if (chosen.length >= limit) break;
    }

    return chosen;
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
      const matrix = this.buildCandidateMatrix(carrierId, mode, countryScope, locationsResult);

      const candidates: BenchmarkCandidateResult[] = matrix.map((item) => ({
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
        probesPassed: 0,
        probesTotal: PROBE_COUNT,
      }));

      const progress: BenchmarkProgress = {
        runId,
        active: true,
        cancelling: false,
        mode,
        countryScope,
        carrierId,
        currentIndex: 0,
        total: candidates.length,
        phaseTextFa: `آماده‌سازی ${candidates.length} کاندیدا (${scopeLabel}) برای اسکن...`,
        candidates,
        winner: null,
        startedAt,
      };
      this.emitProgress(progress);

      const settings = this.storage.getSettings();
      const connectTimeoutMs = settings.scanConnectTimeoutSec * 1000;
      const runLockedCities = new Set(this.storage.getProLockedCities().map((c) => c.toLowerCase()));
      let currentlyConnectedCandidateId: string | null = null;

      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        progress.currentIndex = i;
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

        if (
          runLockedCities.has(cand.city.toLowerCase()) ||
          runLockedCities.has(cand.connectTarget.toLowerCase())
        ) {
          cand.status = 'pro_locked';
          cand.errorReason = 'نیازمند اشتراک Pro (رد شد)';
          this.emitProgress(progress);
          continue;
        }

        // Step 1: Clean Pre-State — explicitly disconnect and verify Disconnected (max 5s)
        cand.status = 'disconnecting';
        progress.phaseTextFa = `[${i + 1}/${candidates.length}] قطع اتصال قبلی پیش از تست ${displayName} (${cand.protocol}:${cand.port})...`;
        this.emitProgress(progress);

        await this.cli.disconnect(5000);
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
          runLockedCities.add(cand.connectTarget.toLowerCase());
          await this.storage.markCityProLocked(cand.connectTarget);
          cand.status = 'pro_locked';
          cand.errorReason = connectOutcome.errorFa || 'نیازمند اشتراک Pro';
          this.notifyHistoryChanged();
          this.emitProgress(progress);
          await this.cli.disconnect(5000);
          continue;
        }

        if (connectOutcome.cancelled || this.cancelRequested) {
          cand.status = 'cancelled';
          this.emitProgress(progress);
          await this.cli.disconnect(5000);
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
          this.notifyHistoryChanged();
          this.emitProgress(progress);
          await this.cli.disconnect(5000);
          continue;
        }

        // Step 3: Real End-to-End Tunnel Verification (wait 1s settle + abortable 204 HTTP probes)
        cand.status = 'verifying_tunnel';
        cand.assignedIp = connectOutcome.status.assignedIp;
        progress.phaseTextFa = `[${i + 1}/${candidates.length}] تست واقعی عبور ترافیک تونل روی ${displayName}...`;
        this.emitProgress(progress);

        await sleep(1000);

        if (this.cancelRequested) {
          cand.status = 'cancelled';
          this.emitProgress(progress);
          await this.cli.disconnect(5000);
          continue;
        }

        const probeAbort = new AbortController();
        this.activeProbeAbort = probeAbort;
        let probe: TunnelProbeResult;
        try {
          probe = await verifyTunnelConnectivity(this.diagnostics, { signal: probeAbort.signal });
        } finally {
          if (this.activeProbeAbort === probeAbort) {
            this.activeProbeAbort = null;
          }
        }

        if (this.cancelRequested) {
          cand.status = 'cancelled';
          this.emitProgress(progress);
          await this.cli.disconnect(5000);
          continue;
        }

        cand.probesPassed = probe.probesPassed;
        cand.probesTotal = probe.probesTotal;
        cand.avgLatencyMs = probe.avgLatencyMs;

        if (!cand.assignedIp) {
          const freshStatus = await this.cli.getStatus({ quietLog: true });
          cand.assignedIp = freshStatus.assignedIp;
        }

        if (!probe.ok) {
          cand.status = 'failed';
          cand.errorReason = 'تونل متصل شد اما اینترنت عبور نکرد (Blackhole)';
          await this.storage.recordAttempt({
            carrierId,
            city: cand.city,
            nickname: cand.nickname,
            country: cand.country,
            protocol: cand.protocol,
            port: cand.port,
            success: false,
            assignedIp: cand.assignedIp,
            connectTimeMs: cand.connectTimeMs,
          });
          this.notifyHistoryChanged();
          this.emitProgress(progress);
          await this.cli.disconnect(5000);
          continue;
        }

        const updatedHistory = await this.storage.recordAttempt({
          carrierId,
          city: cand.city,
          nickname: cand.nickname,
          country: cand.country,
          protocol: cand.protocol,
          port: cand.port,
          success: true,
          assignedIp: cand.assignedIp,
          avgLatencyMs: probe.avgLatencyMs,
          connectTimeMs: cand.connectTimeMs,
        });
        const recId = buildRecordId(carrierId, cand.city, cand.protocol, cand.port);
        const matchedRec = updatedHistory.find((r) => r.id === recId);
        cand.stabilityScore = matchedRec ? computeStabilityScore(matchedRec).total : 70;
        cand.status = 'passed';
        currentlyConnectedCandidateId = cand.id;

        this.notifyHistoryChanged();
        this.emitProgress(progress);
      }

      const passed = candidates
        .filter((c) => c.status === 'passed')
        .sort((a, b) => {
          if (b.probesPassed !== a.probesPassed) return b.probesPassed - a.probesPassed;
          const latA = a.avgLatencyMs ?? 9999;
          const latB = b.avgLatencyMs ?? 9999;
          if (Math.abs(latA - latB) > 25) return latA - latB;
          return (b.stabilityScore ?? 0) - (a.stabilityScore ?? 0);
        });

      const winner = passed[0] ?? null;
      progress.winner = winner;

      if (winner) {
        const winLabel = winner.nickname ? `${winner.city} (${winner.nickname})` : winner.city;
        if (currentlyConnectedCandidateId === winner.id) {
          progress.phaseTextFa = `برنده اسکن: ${winLabel} (${winner.protocol}:${winner.port}) با پینگ ${winner.avgLatencyMs}ms — اتصال فعال ماند.`;
        } else {
          progress.phaseTextFa = `در حال اتصال به بهترین سرور یافت‌شده: ${winLabel} (${winner.protocol}:${winner.port})...`;
          this.emitProgress(progress);
          await this.cli.disconnect(5000);
          const finalConnect = await this.cli.connect(
            winner.connectTarget,
            winner.protocol,
            winner.port,
            { timeoutMs: connectTimeoutMs }
          );
          if (finalConnect.ok) {
            if (finalConnect.status.assignedIp) {
              winner.assignedIp = finalConnect.status.assignedIp;
              await this.storage.recordRotatedIp(
                carrierId,
                winner.city,
                winner.protocol,
                winner.port,
                finalConnect.status.assignedIp
              );
              this.notifyHistoryChanged();
            }
            progress.phaseTextFa = `اسکن تکمیل شد — متصل به برنده: ${winLabel} (${winner.protocol}:${winner.port}) با پینگ ${winner.avgLatencyMs}ms`;
          } else {
            progress.phaseTextFa = `اسکن تکمیل شد؛ اتصال مجدد به ${winLabel} انجام نشد — می‌توانید از جدول زیر دستی متصل شوید.`;
          }
        }
      } else {
        await this.cli.disconnect(5000);
        progress.phaseTextFa = this.cancelRequested
          ? 'اسکن متوقف شد و سرور سالمی پیش از توقف ثبت نشده بود.'
          : 'هیچ‌یک از سرورهای تست‌شده ترافیک سالم نداشتند. تنظیمات AmneziaWG در Windscribe را بررسی کرده یا حالت عمیق را امتحان کنید.';
      }

      progress.active = false;
      progress.cancelling = false;
      progress.finishedAt = new Date().toISOString();
      this.emitProgress(progress);

      this.diagnostics.log({
        source: 'benchmark',
        level: winner ? 'success' : 'warn',
        title: winner
          ? `پایان اسکن هوشمند — برنده: ${winner.city} (${winner.protocol}:${winner.port}, ${winner.avgLatencyMs}ms)`
          : 'پایان اسکن هوشمند بدون سرور موفق',
      });

      return this.currentProgress!;
    } finally {
      this.activeProbeAbort = null;
      this.running = false;
      this.cancelRequested = false;
    }
  }
}
