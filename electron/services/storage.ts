import fs from 'fs/promises';
import path from 'path';
import { createDefaultCarrierProfiles, createDefaultSettings } from '../../shared/presets';
import { buildRecordId } from '../../shared/scoring';
import { classifyLocationCountry } from '../../shared/serverCatalog';
import {
  AppSettings,
  CarrierDetectionResult,
  CarrierId,
  CountryFilterId,
  PersistedState,
  ServerHistoryRecord,
  WindscribeProtocol,
} from '../../shared/types';

const SCHEMA_VERSION = 4;

export function normalizeCarrierId(raw: unknown): CarrierId | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (clean === 'samantel' || clean === 'rightel' || clean === 'samantel_rightel') {
    return 'samantel_rightel';
  }
  if (clean === 'hamrah_aval' || clean === 'irancell' || clean === 'other') {
    return clean;
  }
  return null;
}

function mergeHistoryRecords(
  existing: ServerHistoryRecord,
  incoming: ServerHistoryRecord
): ServerHistoryRecord {
  const existingMs = Date.parse(existing.lastTestedAt) || 0;
  const incomingMs = Date.parse(incoming.lastTestedAt) || 0;
  const newer = incomingMs >= existingMs ? incoming : existing;
  const older = newer === incoming ? existing : incoming;

  const existingSuccMs = existing.lastSuccessAt ? Date.parse(existing.lastSuccessAt) || 0 : 0;
  const incomingSuccMs = incoming.lastSuccessAt ? Date.parse(incoming.lastSuccessAt) || 0 : 0;
  const lastSuccessAt =
    incomingSuccMs >= existingSuccMs ? incoming.lastSuccessAt : existing.lastSuccessAt;

  const mergedIps: string[] = [];
  for (const ip of [
    newer.assignedIp,
    ...(newer.seenIps ?? []),
    older.assignedIp,
    ...(older.seenIps ?? []),
  ]) {
    const clean = (ip ?? '').trim();
    if (clean && !mergedIps.includes(clean)) {
      mergedIps.push(clean);
    }
  }

  let avgLatencyMs: number | null = newer.avgLatencyMs ?? older.avgLatencyMs;
  if (existing.avgLatencyMs !== null && incoming.avgLatencyMs !== null) {
    const wA = Math.max(1, existing.successCount);
    const wB = Math.max(1, incoming.successCount);
    avgLatencyMs = Math.round((existing.avgLatencyMs * wA + incoming.avgLatencyMs * wB) / (wA + wB));
  }

  let connectTimeMs: number | null = newer.connectTimeMs ?? older.connectTimeMs;
  if (existing.connectTimeMs !== null && incoming.connectTimeMs !== null) {
    const wA = Math.max(1, existing.successCount);
    const wB = Math.max(1, incoming.successCount);
    connectTimeMs = Math.round((existing.connectTimeMs * wA + incoming.connectTimeMs * wB) / (wA + wB));
  }

  return {
    ...newer,
    nickname: newer.nickname || older.nickname,
    assignedIp: newer.assignedIp || older.assignedIp,
    seenIps: mergedIps.slice(0, 25),
    avgLatencyMs,
    connectTimeMs,
    successCount: existing.successCount + incoming.successCount,
    failCount: existing.failCount + incoming.failCount,
    thumbsUpCount: existing.thumbsUpCount + incoming.thumbsUpCount,
    thumbsDownCount: existing.thumbsDownCount + incoming.thumbsDownCount,
    lastSuccessAt,
    lastTestedAt: newer.lastTestedAt,
    isFavoriteIp: Boolean(existing.isFavoriteIp || incoming.isFavoriteIp),
  };
}

function createInitialState(): PersistedState {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: createDefaultSettings(),
    history: [],
    proLockedCities: [],
    lastDetectedCarrier: null,
    manualCarrierOverride: null,
  };
}

function mergeSettings(
  raw?: Partial<AppSettings>,
  migrateFromV1 = false,
  migrateQuickCap = false
): AppSettings {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const defaultProfiles = createDefaultCarrierProfiles();
  const mergedProfiles = { ...defaultProfiles };
  if (raw.carrierProfiles && typeof raw.carrierProfiles === 'object') {
    const rawProfilesMap = raw.carrierProfiles as Record<
      string,
      { priorityProtocols?: AppSettings['carrierProfiles']['other']['priorityProtocols']; candidateCities?: string[] } | undefined
    >;

    (Object.keys(defaultProfiles) as CarrierId[]).forEach((cid) => {
      let incoming = rawProfilesMap[cid];
      // Migrate legacy samantel/rightel profiles into samantel_rightel on upgrade
      if (!incoming && cid === 'samantel_rightel') {
        const legacyS = rawProfilesMap.samantel;
        const legacyR = rawProfilesMap.rightel;
        if (legacyS || legacyR) {
          const combinedCities: string[] = [];
          const seenCity = new Set<string>();
          for (const c of [...(Array.isArray(legacyS?.candidateCities) ? legacyS.candidateCities : []), ...(Array.isArray(legacyR?.candidateCities) ? legacyR.candidateCities : [])]) {
            if (typeof c !== 'string' || !c.trim()) continue;
            const trimmed = c.trim();
            const lower = trimmed.toLowerCase();
            if (!seenCity.has(lower)) {
              seenCity.add(lower);
              combinedCities.push(trimmed);
            }
          }
          const combinedProtos: AppSettings['carrierProfiles']['other']['priorityProtocols'] = [];
          const seenProto = new Set<string>();
          for (const p of [...(Array.isArray(legacyS?.priorityProtocols) ? legacyS.priorityProtocols : []), ...(Array.isArray(legacyR?.priorityProtocols) ? legacyR.priorityProtocols : [])]) {
            if (!p || typeof p !== 'object' || typeof p.protocol !== 'string' || typeof p.port !== 'number') continue;
            if (!VALID_PROTOCOLS.has(p.protocol as WindscribeProtocol) || !Number.isInteger(p.port) || p.port < 1 || p.port > 65535) continue;
            const k = `${p.protocol}:${p.port}`;
            if (!seenProto.has(k)) {
              seenProto.add(k);
              combinedProtos.push({ protocol: p.protocol as WindscribeProtocol, port: p.port });
            }
          }
          incoming = {
            candidateCities: combinedCities,
            priorityProtocols: combinedProtos,
          };
        }
      }

      if (incoming && typeof incoming === 'object') {
        const validCities = Array.isArray(incoming.candidateCities)
          ? incoming.candidateCities.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim())
          : [];
        let cities =
          validCities.length > 0
            ? [...validCities]
            : [...defaultProfiles[cid].candidateCities];

        // On upgrade from v1 -> v2+, append newly introduced priority cities (US/DE/NL/JP/UK) cleanly
        if (migrateFromV1) {
          const existingLower = new Set(cities.map((c) => c.toLowerCase()));
          for (const defCity of defaultProfiles[cid].candidateCities) {
            if (!existingLower.has(defCity.toLowerCase())) {
              cities.push(defCity);
              existingLower.add(defCity.toLowerCase());
            }
          }
        }

        const validProtos = Array.isArray(incoming.priorityProtocols)
          ? incoming.priorityProtocols.filter(
              (p): p is AppSettings['carrierProfiles']['other']['priorityProtocols'][number] =>
                Boolean(
                  p &&
                    typeof p === 'object' &&
                    typeof p.protocol === 'string' &&
                    VALID_PROTOCOLS.has(p.protocol as WindscribeProtocol) &&
                    typeof p.port === 'number' &&
                    Number.isInteger(p.port) &&
                    p.port >= 1 &&
                    p.port <= 65535
                )
            )
          : [];

        mergedProfiles[cid] = {
          priorityProtocols:
            validProtos.length > 0
              ? validProtos
              : defaultProfiles[cid].priorityProtocols,
          candidateCities: cities,
        };
      }
    });
  }

  const checkedGuiTips: Record<string, boolean> = {};
  if (raw.checkedGuiTips && typeof raw.checkedGuiTips === 'object') {
    for (const [k, v] of Object.entries(raw.checkedGuiTips)) {
      if (!v) continue;
      if (k.startsWith('samantel:') || k.startsWith('rightel:')) {
        if (k.includes('amnezia')) checkedGuiTips['samantel_rightel:sr_amnezia'] = true;
        else if (k.includes('circumvent')) checkedGuiTips['samantel_rightel:sr_circumvent'] = true;
        else if (k.includes('mtu')) checkedGuiTips['samantel_rightel:sr_mtu'] = true;
        else if (k.includes('fallback')) checkedGuiTips['samantel_rightel:sr_fallback'] = true;
      } else {
        checkedGuiTips[k] = true;
      }
    }
  }

  const cleanRepo = typeof raw.updateRepo === 'string' ? raw.updateRepo.trim() : '';

  return {
    cliPath: typeof raw.cliPath === 'string' ? raw.cliPath : defaults.cliPath,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    minimizeToTray:
      typeof raw.minimizeToTray === 'boolean' ? raw.minimizeToTray : defaults.minimizeToTray,
    scanConnectTimeoutSec:
      typeof raw.scanConnectTimeoutSec === 'number' &&
      Number.isFinite(raw.scanConnectTimeoutSec) &&
      raw.scanConnectTimeoutSec >= 6 &&
      raw.scanConnectTimeoutSec <= 45
        ? Math.round(raw.scanConnectTimeoutSec)
        : defaults.scanConnectTimeoutSec,
    quickScanCount:
      typeof raw.quickScanCount === 'number' &&
      Number.isFinite(raw.quickScanCount) &&
      raw.quickScanCount >= 1 &&
      raw.quickScanCount <= 25
        ? migrateQuickCap && raw.quickScanCount === 3
          ? 10
          : Math.round(raw.quickScanCount)
        : defaults.quickScanCount,
    deepScanCount:
      typeof raw.deepScanCount === 'number' &&
      Number.isFinite(raw.deepScanCount) &&
      raw.deepScanCount >= 1 &&
      raw.deepScanCount <= 30
        ? Math.round(raw.deepScanCount)
        : defaults.deepScanCount,
    carrierProfiles: mergedProfiles,
    checkedGuiTips,
    autoCheckUpdates:
      typeof raw.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : defaults.autoCheckUpdates,
    updateRepo:
      GITHUB_REPO_REGEX.test(cleanRepo) ? cleanRepo : defaults.updateRepo,
  };
}

export const GITHUB_REPO_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const VALID_PROTOCOLS = new Set<WindscribeProtocol>([
  'wireguard',
  'ikev2',
  'udp',
  'tcp',
  'stealth',
  'wstunnel',
]);

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function toNonNegInt(val: unknown): number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
}

function toNullablePositiveInt(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
}

function sanitizeHistoryRecord(raw: unknown): ServerHistoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<ServerHistoryRecord>;
  const carrierId = normalizeCarrierId(r.carrierId);
  if (
    !carrierId ||
    typeof r.city !== 'string' ||
    !r.city.trim() ||
    typeof r.protocol !== 'string' ||
    !VALID_PROTOCOLS.has(r.protocol as WindscribeProtocol) ||
    typeof r.port !== 'number' ||
    !Number.isInteger(r.port) ||
    r.port < 1 ||
    r.port > 65535
  ) {
    return null;
  }

  const protocol = r.protocol as WindscribeProtocol;
  const city = r.city.trim();
  const id = buildRecordId(carrierId, city, protocol, r.port);
  const assignedIp = typeof r.assignedIp === 'string' ? r.assignedIp.trim() : '';
  const lastTestedAt =
    typeof r.lastTestedAt === 'string' && !Number.isNaN(Date.parse(r.lastTestedAt))
      ? r.lastTestedAt
      : new Date().toISOString();
  const lastSuccessAt =
    typeof r.lastSuccessAt === 'string' && !Number.isNaN(Date.parse(r.lastSuccessAt))
      ? r.lastSuccessAt
      : null;

  return {
    id,
    carrierId,
    city,
    nickname: typeof r.nickname === 'string' && r.nickname.trim() ? r.nickname.trim() : undefined,
    country: r.country ?? classifyLocationCountry('', city),
    protocol,
    port: r.port,
    assignedIp,
    seenIps: appendUniqueIp(
      Array.isArray(r.seenIps) ? r.seenIps.filter((x): x is string => typeof x === 'string') : [],
      assignedIp
    ),
    avgLatencyMs: toNullablePositiveInt(r.avgLatencyMs),
    connectTimeMs: toNullablePositiveInt(r.connectTimeMs),
    successCount: toNonNegInt(r.successCount),
    failCount: toNonNegInt(r.failCount),
    thumbsUpCount: toNonNegInt(r.thumbsUpCount),
    thumbsDownCount: toNonNegInt(r.thumbsDownCount),
    lastSuccessAt,
    lastTestedAt,
    isFavoriteIp: Boolean(r.isFavoriteIp),
  };
}

function appendUniqueIp(existing: string[] | undefined, ip: string | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushUnique = (val: string | undefined) => {
    const clean = typeof val === 'string' ? val.trim() : '';
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  pushUnique(ip);
  if (Array.isArray(existing)) {
    for (const item of existing) {
      pushUnique(item);
      if (out.length >= 25) break;
    }
  }
  return out.slice(0, 25);
}

async function atomicRenameWithRetry(tmpPath: string, targetPath: string): Promise<void> {
  const delays = [40, 80, 160, 320];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      await fs.rename(tmpPath, targetPath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
      if (!retryable || attempt === delays.length) {
        break;
      }
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
  await fs.unlink(tmpPath).catch(() => undefined);
  throw lastErr;
}

/**
 * Zero-dependency, atomic JSON persistence service using Node's built-in fs/promises.
 * Writes are serialized through an internal async queue and committed via .tmp -> rename()
 * with Windows EPERM/EBUSY retry backoff and non-poisoning queue isolation.
 */
export class AtomicJsonStorage {
  private readonly filePath: string;
  private state: PersistedState = createInitialState();
  private writeQueue: Promise<void> = Promise.resolve();
  private tmpSeq = 0;
  private initialized = false;

  constructor(userDataDir: string, fileName = 'windguide-data.json') {
    this.filePath = path.join(userDataDir, fileName);
  }

  public getFilePath(): string {
    return this.filePath;
  }

  public async init(): Promise<PersistedState> {
    if (this.initialized) return this.state;

    await fs.mkdir(path.dirname(this.filePath), { recursive: true });

    let rawText: string | null = null;
    try {
      rawText = await fs.readFile(this.filePath, 'utf-8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        this.state = createInitialState();
        await this.persistState(this.state);
        this.initialized = true;
        return this.state;
      }
      // Transient Windows lock / permission / IO error: DO NOT wipe user data!
      throw err;
    }

    let parsedRaw: unknown;
    let corruptFile = false;
    try {
      parsedRaw = JSON.parse(stripUtf8Bom(rawText));
      if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
        corruptFile = true;
      }
    } catch {
      corruptFile = true;
    }

    if (corruptFile) {
      try {
        await fs.copyFile(this.filePath, `${this.filePath}.corrupt.${Date.now()}.bak`);
      } catch {
        // ignore backup error
      }
      this.state = createInitialState();
      await this.persistState(this.state);
      this.initialized = true;
      return this.state;
    }

    const parsed = parsedRaw as Partial<PersistedState>;
    const rawVersion =
      typeof parsed.schemaVersion === 'number' && Number.isFinite(parsed.schemaVersion)
        ? parsed.schemaVersion
        : 1;
    const isV1Upgrade = rawVersion < 2;
    const needsPersist = rawVersion < SCHEMA_VERSION;

    const byId = new Map<string, ServerHistoryRecord>();
    if (Array.isArray(parsed.history)) {
      for (const rec of parsed.history) {
        const clean = sanitizeHistoryRecord(rec);
        if (!clean) continue;
        const prev = byId.get(clean.id);
        byId.set(clean.id, prev ? mergeHistoryRecords(prev, clean) : clean);
      }
    }
    const hydratedHistory = Array.from(byId.values());

    const manualCarrierOverride = normalizeCarrierId(parsed.manualCarrierOverride);

    let lastDetectedCarrier: CarrierDetectionResult | null = null;
    if (parsed.lastDetectedCarrier && typeof parsed.lastDetectedCarrier === 'object' && !Array.isArray(parsed.lastDetectedCarrier)) {
      const rawLast = parsed.lastDetectedCarrier as unknown as Record<string, unknown>;
      const normCarrier = normalizeCarrierId(rawLast.carrierId) ?? 'other';
      const normAuto = normalizeCarrierId(rawLast.autoDetectedCarrierId) ?? 'other';
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      lastDetectedCarrier = {
        carrierId: normCarrier,
        autoDetectedCarrierId: normAuto,
        carrierNameFa:
          normCarrier === 'samantel_rightel'
            ? 'سامانتل / رایتل'
            : str(rawLast.carrierNameFa) || 'نامشخص',
        isp: str(rawLast.isp),
        org: str(rawLast.org),
        asn: str(rawLast.asn),
        publicIp: str(rawLast.publicIp),
        countryCode: str(rawLast.countryCode),
        providerUsed: str(rawLast.providerUsed),
        detectedAt:
          typeof rawLast.detectedAt === 'string' && !Number.isNaN(Date.parse(rawLast.detectedAt))
            ? rawLast.detectedAt
            : new Date().toISOString(),
        fingerprint: str(rawLast.fingerprint),
        isManualOverride: Boolean(rawLast.isManualOverride),
        vpnGuardActive: Boolean(rawLast.vpnGuardActive),
        vpnGuardMessage: typeof rawLast.vpnGuardMessage === 'string' ? rawLast.vpnGuardMessage : undefined,
        connectionLabel: typeof rawLast.connectionLabel === 'string' ? rawLast.connectionLabel : undefined,
        bgpVerified: typeof rawLast.bgpVerified === 'boolean' ? rawLast.bgpVerified : undefined,
        hardwareSimCarrier: typeof rawLast.hardwareSimCarrier === 'string' ? rawLast.hardwareSimCarrier : undefined,
        error: undefined,
        fromCache: false,
      };
    }

    this.state = {
      schemaVersion: Math.max(SCHEMA_VERSION, rawVersion),
      settings: mergeSettings(parsed.settings, isV1Upgrade, rawVersion < 4),
      history: hydratedHistory,
      proLockedCities: Array.isArray(parsed.proLockedCities)
        ? Array.from(new Set(parsed.proLockedCities.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)))
        : [],
      lastDetectedCarrier,
      manualCarrierOverride,
      encryptedGithubToken:
        typeof parsed.encryptedGithubToken === 'string' ? parsed.encryptedGithubToken : undefined,
    };

    if (needsPersist) {
      // Outside corruption-reset catch so a failed migration write never wipes valid data!
      await this.persistState(this.state).catch(() => undefined);
    }

    this.initialized = true;
    return this.state;
  }

  public getState(): PersistedState {
    return this.state;
  }

  public getSettings(): AppSettings {
    return this.state.settings;
  }

  public getHistory(): ServerHistoryRecord[] {
    return this.state.history;
  }

  public getProLockedCities(): string[] {
    return this.state.proLockedCities;
  }

  public getEncryptedGithubToken(): string | undefined {
    return this.state.encryptedGithubToken;
  }

  public async setEncryptedGithubToken(encoded: string | undefined): Promise<void> {
    const nextState: PersistedState = {
      ...this.state,
      encryptedGithubToken: encoded || undefined,
    };
    await this.commitNextState(nextState);
  }

  public async updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
    const mergedCarrierProfiles: AppSettings['carrierProfiles'] = {
      ...this.state.settings.carrierProfiles,
    };
    if (partial.carrierProfiles && typeof partial.carrierProfiles === 'object') {
      for (const [k, v] of Object.entries(partial.carrierProfiles)) {
        const cid = normalizeCarrierId(k);
        if (cid && v && typeof v === 'object') {
          mergedCarrierProfiles[cid] = v;
        }
      }
    }

    const nextSettings = mergeSettings({
      ...this.state.settings,
      ...partial,
      carrierProfiles: mergedCarrierProfiles,
      checkedGuiTips: partial.checkedGuiTips
        ? { ...this.state.settings.checkedGuiTips, ...partial.checkedGuiTips }
        : this.state.settings.checkedGuiTips,
    });
    const nextState: PersistedState = {
      ...this.state,
      settings: nextSettings,
    };
    await this.commitNextState(nextState);
    return this.state.settings;
  }

  public async setLastDetectedCarrier(carrier: CarrierDetectionResult): Promise<void> {
    await this.commitNextState({
      ...this.state,
      lastDetectedCarrier: carrier,
    });
  }

  public async setManualCarrierOverride(carrierId: CarrierId | null): Promise<void> {
    await this.commitNextState({
      ...this.state,
      manualCarrierOverride: carrierId,
    });
  }

  public async markCityProLocked(city: string): Promise<string[]> {
    const clean = city.trim();
    if (!clean) return this.state.proLockedCities;
    const exists = this.state.proLockedCities.some((c) => c.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      await this.commitNextState({
        ...this.state,
        proLockedCities: [...this.state.proLockedCities, clean],
      });
    }
    return this.state.proLockedCities;
  }

  public async clearProLockedCities(): Promise<string[]> {
    await this.commitNextState({
      ...this.state,
      proLockedCities: [],
    });
    return this.state.proLockedCities;
  }

  public async recordAttempt(input: {
    carrierId: CarrierId;
    city: string;
    nickname?: string;
    country?: Exclude<CountryFilterId, 'all' | 'top5'>;
    protocol: WindscribeProtocol;
    port: number;
    success: boolean;
    assignedIp?: string;
    avgLatencyMs?: number | null;
    connectTimeMs?: number | null;
  }): Promise<ServerHistoryRecord[]> {
    const cleanCity = input.city.trim();
    if (!cleanCity) return this.state.history;
    const cleanIp = (input.assignedIp ?? '').trim();
    const cleanNickname = input.nickname?.trim() || undefined;
    const id = buildRecordId(input.carrierId, cleanCity, input.protocol, input.port);
    const now = new Date().toISOString();
    const country = input.country ?? classifyLocationCountry('', cleanCity);
    const existingIndex = this.state.history.findIndex((r) => r.id === id);

    let nextHistory: ServerHistoryRecord[];
    if (existingIndex >= 0) {
      const prev = this.state.history[existingIndex];
      const nextAvgLatency =
        input.success && typeof input.avgLatencyMs === 'number' && Number.isFinite(input.avgLatencyMs)
          ? prev.avgLatencyMs !== null
            ? Math.round(prev.avgLatencyMs * 0.4 + input.avgLatencyMs * 0.6)
            : Math.round(input.avgLatencyMs)
          : prev.avgLatencyMs;

      const nextConnectTime =
        input.success && typeof input.connectTimeMs === 'number' && Number.isFinite(input.connectTimeMs)
          ? prev.connectTimeMs !== null
            ? Math.round(prev.connectTimeMs * 0.4 + input.connectTimeMs * 0.6)
            : Math.round(input.connectTimeMs)
          : prev.connectTimeMs;

      const updated: ServerHistoryRecord = {
        ...prev,
        city: cleanCity,
        nickname: input.success ? cleanNickname || prev.nickname : prev.nickname || cleanNickname,
        country: prev.country ?? country,
        assignedIp: input.success ? cleanIp || prev.assignedIp : prev.assignedIp || cleanIp,
        seenIps: input.success
          ? appendUniqueIp(prev.seenIps, cleanIp || prev.assignedIp)
          : appendUniqueIp(prev.seenIps, prev.assignedIp),
        avgLatencyMs: nextAvgLatency,
        connectTimeMs: nextConnectTime,
        successCount: prev.successCount + (input.success ? 1 : 0),
        failCount: prev.failCount + (input.success ? 0 : 1),
        lastSuccessAt: input.success ? now : prev.lastSuccessAt,
        lastTestedAt: now,
      };
      nextHistory = [
        ...this.state.history.slice(0, existingIndex),
        updated,
        ...this.state.history.slice(existingIndex + 1),
      ];
    } else {
      const created: ServerHistoryRecord = {
        id,
        carrierId: input.carrierId,
        city: cleanCity,
        nickname: cleanNickname,
        country,
        protocol: input.protocol,
        port: input.port,
        assignedIp: cleanIp,
        seenIps: appendUniqueIp([], cleanIp),
        avgLatencyMs:
          input.success && typeof input.avgLatencyMs === 'number' && Number.isFinite(input.avgLatencyMs)
            ? Math.round(input.avgLatencyMs)
            : null,
        connectTimeMs:
          input.success && typeof input.connectTimeMs === 'number' && Number.isFinite(input.connectTimeMs)
            ? Math.round(input.connectTimeMs)
            : null,
        successCount: input.success ? 1 : 0,
        failCount: input.success ? 0 : 1,
        thumbsUpCount: 0,
        thumbsDownCount: 0,
        lastSuccessAt: input.success ? now : null,
        lastTestedAt: now,
      };
      nextHistory = [created, ...this.state.history];
    }

    await this.commitNextState({
      ...this.state,
      history: nextHistory,
    });
    return this.state.history;
  }

  public async recordRotatedIp(
    carrierId: CarrierId,
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    newIp: string
  ): Promise<ServerHistoryRecord[]> {
    const cleanIp = newIp.trim();
    const cleanCity = city.trim();
    if (!cleanIp || !cleanCity) return this.state.history;
    const id = buildRecordId(carrierId, cleanCity, protocol, port);
    const idx = this.state.history.findIndex((r) => r.id === id);
    if (idx >= 0) {
      const prev = this.state.history[idx];
      const updated: ServerHistoryRecord = {
        ...prev,
        assignedIp: cleanIp,
        seenIps: appendUniqueIp(prev.seenIps, cleanIp),
        lastTestedAt: new Date().toISOString(),
      };
      await this.commitNextState({
        ...this.state,
        history: [
          ...this.state.history.slice(0, idx),
          updated,
          ...this.state.history.slice(idx + 1),
        ],
      });
    }
    return this.state.history;
  }

  public async recordFeedback(input: {
    carrierId: CarrierId;
    city: string;
    nickname?: string;
    country?: Exclude<CountryFilterId, 'all' | 'top5'>;
    protocol: WindscribeProtocol;
    port: number;
    assignedIp?: string;
    positive: boolean;
  }): Promise<ServerHistoryRecord[]> {
    const cleanCity = input.city.trim();
    if (!cleanCity) return this.state.history;
    const cleanIp = (input.assignedIp ?? '').trim();
    const cleanNickname = input.nickname?.trim() || undefined;
    const id = buildRecordId(input.carrierId, cleanCity, input.protocol, input.port);
    const now = new Date().toISOString();
    const existingIndex = this.state.history.findIndex((r) => r.id === id);

    let nextHistory: ServerHistoryRecord[];
    if (existingIndex >= 0) {
      const prev = this.state.history[existingIndex];
      const updated: ServerHistoryRecord = {
        ...prev,
        nickname: cleanNickname || prev.nickname,
        country: prev.country ?? input.country ?? classifyLocationCountry('', cleanCity),
        assignedIp: cleanIp || prev.assignedIp,
        seenIps: appendUniqueIp(prev.seenIps, cleanIp || prev.assignedIp),
        thumbsUpCount: prev.thumbsUpCount + (input.positive ? 1 : 0),
        thumbsDownCount: prev.thumbsDownCount + (input.positive ? 0 : 1),
        lastSuccessAt: input.positive ? now : prev.lastSuccessAt,
        lastTestedAt: now,
      };
      nextHistory = [
        ...this.state.history.slice(0, existingIndex),
        updated,
        ...this.state.history.slice(existingIndex + 1),
      ];
    } else {
      const created: ServerHistoryRecord = {
        id,
        carrierId: input.carrierId,
        city: cleanCity,
        nickname: cleanNickname,
        country: input.country ?? classifyLocationCountry('', cleanCity),
        protocol: input.protocol,
        port: input.port,
        assignedIp: cleanIp,
        seenIps: appendUniqueIp([], cleanIp),
        avgLatencyMs: null,
        connectTimeMs: null,
        successCount: input.positive ? 1 : 0,
        failCount: input.positive ? 0 : 1,
        thumbsUpCount: input.positive ? 1 : 0,
        thumbsDownCount: input.positive ? 0 : 1,
        lastSuccessAt: input.positive ? now : null,
        lastTestedAt: now,
      };
      nextHistory = [created, ...this.state.history];
    }

    await this.commitNextState({
      ...this.state,
      history: nextHistory,
    });
    return this.state.history;
  }

  public async markFavoriteIp(
    carrierId: CarrierId,
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    assignedIp: string
  ): Promise<ServerHistoryRecord[]> {
    const id = buildRecordId(carrierId, city.trim(), protocol, port);
    const idx = this.state.history.findIndex((r) => r.id === id);
    if (idx >= 0) {
      const updated = {
        ...this.state.history[idx],
        assignedIp: assignedIp.trim() || this.state.history[idx].assignedIp,
        seenIps: appendUniqueIp(this.state.history[idx].seenIps, assignedIp),
        isFavoriteIp: true,
      };
      await this.commitNextState({
        ...this.state,
        history: [
          ...this.state.history.slice(0, idx),
          updated,
          ...this.state.history.slice(idx + 1),
        ],
      });
    }
    return this.state.history;
  }

  public async deleteHistoryRecord(id: string): Promise<ServerHistoryRecord[]> {
    await this.commitNextState({
      ...this.state,
      history: this.state.history.filter((r) => r.id !== id),
    });
    return this.state.history;
  }

  public async resetHistory(): Promise<ServerHistoryRecord[]> {
    await this.commitNextState({
      ...this.state,
      history: [],
      proLockedCities: [],
    });
    return this.state.history;
  }

  public async exportHistoryToFile(targetPath: string): Promise<void> {
    const payload = {
      exportedAt: new Date().toISOString(),
      schemaVersion: SCHEMA_VERSION,
      history: this.state.history,
      proLockedCities: this.state.proLockedCities,
    };
    const tmpPath = `${targetPath}.${process.pid}.${++this.tmpSeq}.tmp`;
    try {
      await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
      await atomicRenameWithRetry(tmpPath, targetPath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => undefined);
      throw err;
    }
  }

  public async importHistoryFromFile(sourcePath: string): Promise<ServerHistoryRecord[]> {
    const raw = await fs.readFile(sourcePath, 'utf-8');
    const parsed = JSON.parse(stripUtf8Bom(raw)) as {
      history?: unknown[];
      proLockedCities?: unknown[];
    };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.history)) {
      throw new Error('ساختار فایل JSON معتبر نیست (فیلد history یافت نشد).');
    }

    const byId = new Map<string, ServerHistoryRecord>();
    for (const existing of this.state.history) {
      byId.set(existing.id, existing);
    }
    for (const incoming of parsed.history) {
      const clean = sanitizeHistoryRecord(incoming);
      if (clean) {
        const prev = byId.get(clean.id);
        byId.set(clean.id, prev ? mergeHistoryRecords(prev, clean) : clean);
      }
    }

    const nextLocked = Array.isArray(parsed.proLockedCities)
      ? Array.from(
          new Set([
            ...this.state.proLockedCities,
            ...parsed.proLockedCities
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x) => x.trim()),
          ])
        )
      : this.state.proLockedCities;

    await this.commitNextState({
      ...this.state,
      history: Array.from(byId.values()),
      proLockedCities: nextLocked,
    });
    return this.state.history;
  }

  private async commitNextState(nextState: PersistedState): Promise<void> {
    await this.persistState(nextState);
    this.state = nextState;
  }

  private async persistState(targetState: PersistedState): Promise<void> {
    const snapshot = JSON.stringify(targetState, null, 2);
    const writeOp = this.writeQueue.then(async () => {
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${++this.tmpSeq}.tmp`;
      try {
        await fs.writeFile(tmpPath, snapshot, 'utf-8');
        await atomicRenameWithRetry(tmpPath, this.filePath);
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => undefined);
        throw err;
      }
    });
    // Never allow a single transient filesystem error to poison future queued writes
    this.writeQueue = writeOp.catch(() => undefined);
    await writeOp;
  }
}
