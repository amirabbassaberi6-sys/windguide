import fs from 'fs/promises';
import path from 'path';
import { createDefaultCarrierProfiles, createDefaultSettings } from '../../shared/presets';
import { buildRecordId } from '../../shared/scoring';
import {
  AppSettings,
  CarrierDetectionResult,
  CarrierId,
  PersistedState,
  ServerHistoryRecord,
  WindscribeProtocol,
} from '../../shared/types';

const SCHEMA_VERSION = 1;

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

function mergeSettings(raw?: Partial<AppSettings>): AppSettings {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const defaultProfiles = createDefaultCarrierProfiles();
  const mergedProfiles = { ...defaultProfiles };
  if (raw.carrierProfiles && typeof raw.carrierProfiles === 'object') {
    (Object.keys(defaultProfiles) as CarrierId[]).forEach((cid) => {
      const incoming = raw.carrierProfiles?.[cid];
      if (incoming) {
        mergedProfiles[cid] = {
          priorityProtocols:
            Array.isArray(incoming.priorityProtocols) && incoming.priorityProtocols.length > 0
              ? incoming.priorityProtocols
              : defaultProfiles[cid].priorityProtocols,
          candidateCities:
            Array.isArray(incoming.candidateCities) && incoming.candidateCities.length > 0
              ? incoming.candidateCities
              : defaultProfiles[cid].candidateCities,
        };
      }
    });
  }

  return {
    cliPath: typeof raw.cliPath === 'string' ? raw.cliPath : defaults.cliPath,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    minimizeToTray:
      typeof raw.minimizeToTray === 'boolean' ? raw.minimizeToTray : defaults.minimizeToTray,
    scanConnectTimeoutSec:
      typeof raw.scanConnectTimeoutSec === 'number' &&
      raw.scanConnectTimeoutSec >= 6 &&
      raw.scanConnectTimeoutSec <= 45
        ? raw.scanConnectTimeoutSec
        : defaults.scanConnectTimeoutSec,
    quickScanCount:
      typeof raw.quickScanCount === 'number' && raw.quickScanCount >= 1 && raw.quickScanCount <= 12
        ? raw.quickScanCount
        : defaults.quickScanCount,
    deepScanCount:
      typeof raw.deepScanCount === 'number' && raw.deepScanCount >= 1 && raw.deepScanCount <= 20
        ? raw.deepScanCount
        : defaults.deepScanCount,
    carrierProfiles: mergedProfiles,
    checkedGuiTips:
      raw.checkedGuiTips && typeof raw.checkedGuiTips === 'object' ? { ...raw.checkedGuiTips } : {},
  };
}

/**
 * Zero-dependency, atomic JSON persistence service using Node's built-in fs/promises.
 * Writes are serialized through an internal async queue and committed via .tmp -> rename().
 */
export class AtomicJsonStorage {
  private readonly filePath: string;
  private state: PersistedState = createInitialState();
  private writeQueue: Promise<void> = Promise.resolve();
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
    try {
      const rawText = await fs.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(rawText) as Partial<PersistedState>;
      this.state = {
        schemaVersion: SCHEMA_VERSION,
        settings: mergeSettings(parsed.settings),
        history: Array.isArray(parsed.history) ? parsed.history : [],
        proLockedCities: Array.isArray(parsed.proLockedCities)
          ? Array.from(new Set(parsed.proLockedCities.filter((x): x is string => typeof x === 'string')))
          : [],
        lastDetectedCarrier: parsed.lastDetectedCarrier ?? null,
        manualCarrierOverride: parsed.manualCarrierOverride ?? null,
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        // Backup corrupt file before reinitializing cleanly
        try {
          await fs.copyFile(this.filePath, `${this.filePath}.corrupt.${Date.now()}.bak`);
        } catch {
          // ignore backup error
        }
      }
      this.state = createInitialState();
      await this.persist();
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

  public async updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
    this.state.settings = mergeSettings({
      ...this.state.settings,
      ...partial,
      carrierProfiles: partial.carrierProfiles ?? this.state.settings.carrierProfiles,
      checkedGuiTips: partial.checkedGuiTips
        ? { ...this.state.settings.checkedGuiTips, ...partial.checkedGuiTips }
        : this.state.settings.checkedGuiTips,
    });
    await this.persist();
    return this.state.settings;
  }

  public async setLastDetectedCarrier(carrier: CarrierDetectionResult): Promise<void> {
    this.state.lastDetectedCarrier = carrier;
    await this.persist();
  }

  public async setManualCarrierOverride(carrierId: CarrierId | null): Promise<void> {
    this.state.manualCarrierOverride = carrierId;
    await this.persist();
  }

  public async markCityProLocked(city: string): Promise<string[]> {
    const clean = city.trim();
    if (!clean) return this.state.proLockedCities;
    const exists = this.state.proLockedCities.some((c) => c.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      this.state.proLockedCities = [...this.state.proLockedCities, clean];
      await this.persist();
    }
    return this.state.proLockedCities;
  }

  public async clearProLockedCities(): Promise<string[]> {
    this.state.proLockedCities = [];
    await this.persist();
    return this.state.proLockedCities;
  }

  public async recordAttempt(input: {
    carrierId: CarrierId;
    city: string;
    protocol: WindscribeProtocol;
    port: number;
    success: boolean;
    assignedIp?: string;
    avgLatencyMs?: number | null;
    connectTimeMs?: number | null;
  }): Promise<ServerHistoryRecord[]> {
    const id = buildRecordId(input.carrierId, input.city, input.protocol, input.port);
    const now = new Date().toISOString();
    const existingIndex = this.state.history.findIndex((r) => r.id === id);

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
        city: input.city,
        assignedIp: input.assignedIp || prev.assignedIp,
        avgLatencyMs: nextAvgLatency,
        connectTimeMs: nextConnectTime,
        successCount: prev.successCount + (input.success ? 1 : 0),
        failCount: prev.failCount + (input.success ? 0 : 1),
        lastSuccessAt: input.success ? now : prev.lastSuccessAt,
        lastTestedAt: now,
      };
      this.state.history = [
        ...this.state.history.slice(0, existingIndex),
        updated,
        ...this.state.history.slice(existingIndex + 1),
      ];
    } else {
      const created: ServerHistoryRecord = {
        id,
        carrierId: input.carrierId,
        city: input.city,
        protocol: input.protocol,
        port: input.port,
        assignedIp: input.assignedIp || '',
        avgLatencyMs:
          input.success && typeof input.avgLatencyMs === 'number'
            ? Math.round(input.avgLatencyMs)
            : null,
        connectTimeMs:
          input.success && typeof input.connectTimeMs === 'number'
            ? Math.round(input.connectTimeMs)
            : null,
        successCount: input.success ? 1 : 0,
        failCount: input.success ? 0 : 1,
        thumbsUpCount: 0,
        thumbsDownCount: 0,
        lastSuccessAt: input.success ? now : null,
        lastTestedAt: now,
      };
      this.state.history = [created, ...this.state.history];
    }

    await this.persist();
    return this.state.history;
  }

  public async recordFeedback(input: {
    carrierId: CarrierId;
    city: string;
    protocol: WindscribeProtocol;
    port: number;
    assignedIp?: string;
    positive: boolean;
  }): Promise<ServerHistoryRecord[]> {
    const id = buildRecordId(input.carrierId, input.city, input.protocol, input.port);
    const now = new Date().toISOString();
    const existingIndex = this.state.history.findIndex((r) => r.id === id);

    if (existingIndex >= 0) {
      const prev = this.state.history[existingIndex];
      const updated: ServerHistoryRecord = {
        ...prev,
        assignedIp: input.assignedIp || prev.assignedIp,
        thumbsUpCount: prev.thumbsUpCount + (input.positive ? 1 : 0),
        thumbsDownCount: prev.thumbsDownCount + (input.positive ? 0 : 1),
        lastSuccessAt: input.positive ? now : prev.lastSuccessAt,
        lastTestedAt: now,
      };
      this.state.history = [
        ...this.state.history.slice(0, existingIndex),
        updated,
        ...this.state.history.slice(existingIndex + 1),
      ];
    } else {
      const created: ServerHistoryRecord = {
        id,
        carrierId: input.carrierId,
        city: input.city,
        protocol: input.protocol,
        port: input.port,
        assignedIp: input.assignedIp || '',
        avgLatencyMs: null,
        connectTimeMs: null,
        successCount: input.positive ? 1 : 0,
        failCount: input.positive ? 0 : 1,
        thumbsUpCount: input.positive ? 1 : 0,
        thumbsDownCount: input.positive ? 0 : 1,
        lastSuccessAt: input.positive ? now : null,
        lastTestedAt: now,
      };
      this.state.history = [created, ...this.state.history];
    }

    await this.persist();
    return this.state.history;
  }

  public async markFavoriteIp(
    carrierId: CarrierId,
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    assignedIp: string
  ): Promise<ServerHistoryRecord[]> {
    const id = buildRecordId(carrierId, city, protocol, port);
    const idx = this.state.history.findIndex((r) => r.id === id);
    if (idx >= 0) {
      const updated = {
        ...this.state.history[idx],
        assignedIp: assignedIp || this.state.history[idx].assignedIp,
        isFavoriteIp: true,
      };
      this.state.history = [
        ...this.state.history.slice(0, idx),
        updated,
        ...this.state.history.slice(idx + 1),
      ];
      await this.persist();
    }
    return this.state.history;
  }

  public async deleteHistoryRecord(id: string): Promise<ServerHistoryRecord[]> {
    this.state.history = this.state.history.filter((r) => r.id !== id);
    await this.persist();
    return this.state.history;
  }

  public async resetHistory(): Promise<ServerHistoryRecord[]> {
    this.state.history = [];
    this.state.proLockedCities = [];
    await this.persist();
    return this.state.history;
  }

  public async exportHistoryToFile(targetPath: string): Promise<void> {
    const payload = {
      exportedAt: new Date().toISOString(),
      schemaVersion: SCHEMA_VERSION,
      history: this.state.history,
      proLockedCities: this.state.proLockedCities,
    };
    const tmpPath = `${targetPath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
    await fs.rename(tmpPath, targetPath);
  }

  public async importHistoryFromFile(sourcePath: string): Promise<ServerHistoryRecord[]> {
    const raw = await fs.readFile(sourcePath, 'utf-8');
    const parsed = JSON.parse(raw) as {
      history?: ServerHistoryRecord[];
      proLockedCities?: string[];
    };
    if (!parsed || !Array.isArray(parsed.history)) {
      throw new Error('ساختار فایل JSON معتبر نیست (فیلد history یافت نشد).');
    }

    const byId = new Map<string, ServerHistoryRecord>();
    for (const existing of this.state.history) {
      byId.set(existing.id, existing);
    }
    for (const incoming of parsed.history) {
      if (
        incoming &&
        typeof incoming.carrierId === 'string' &&
        typeof incoming.city === 'string' &&
        typeof incoming.protocol === 'string' &&
        typeof incoming.port === 'number'
      ) {
        const id = buildRecordId(
          incoming.carrierId,
          incoming.city,
          incoming.protocol,
          incoming.port
        );
        byId.set(id, { ...incoming, id });
      }
    }

    this.state.history = Array.from(byId.values());
    if (Array.isArray(parsed.proLockedCities)) {
      this.state.proLockedCities = Array.from(
        new Set([...this.state.proLockedCities, ...parsed.proLockedCities])
      );
    }

    await this.persist();
    return this.state.history;
  }

  private async persist(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmpPath, snapshot, 'utf-8');
      await fs.rename(tmpPath, this.filePath);
    });
    await this.writeQueue;
  }
}
