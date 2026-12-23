import os from 'os';
import { CARRIER_PRESETS } from '../../shared/presets';
import { CarrierDetectionResult, CarrierId } from '../../shared/types';
import { DiagnosticsService } from './diagnostics';
import { AtomicJsonStorage } from './storage';
import { WindscribeCliService } from './windscribeCli';

export const VPN_ACTIVE_GUARD_MESSAGE_FA =
  'VPN هم‌اکنون متصل است؛ برای تشخیص دقیق اپراتور سیم‌کارت، اتصال را قطع کنید یا اپراتور را دستی انتخاب نمایید';

interface ProviderParsedInfo {
  ip: string;
  asn: string;
  isp: string;
  org: string;
  countryCode: string;
  providerName: string;
}

interface IpProviderSpec {
  name: string;
  url: string;
  parse: (data: Record<string, unknown>) => ProviderParsedInfo | null;
}

function normalizeAsn(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';
  const match = str.match(/(?:AS)?(\d{2,10})/i);
  return match ? `AS${match[1]}` : '';
}

function extractAsnDigits(asn: string): string {
  const match = asn.match(/(\d{2,10})/);
  return match ? match[1] : '';
}

const IP_PROVIDERS: IpProviderSpec[] = [
  {
    name: 'ipwho.is',
    url: 'https://ipwho.is/',
    parse: (data) => {
      if (data.success === false || typeof data.ip !== 'string' || !data.ip) return null;
      const conn = (data.connection as Record<string, unknown> | undefined) ?? {};
      return {
        ip: data.ip,
        asn: normalizeAsn(conn.asn),
        isp: typeof conn.isp === 'string' ? conn.isp : '',
        org: typeof conn.org === 'string' ? conn.org : '',
        countryCode: typeof data.country_code === 'string' ? data.country_code : '',
        providerName: 'ipwho.is',
      };
    },
  },
  {
    name: 'api.ip.sb',
    url: 'https://api.ip.sb/geoip',
    parse: (data) => {
      if (typeof data.ip !== 'string' || !data.ip) return null;
      return {
        ip: data.ip,
        asn: normalizeAsn(data.asn),
        isp:
          (typeof data.isp === 'string' && data.isp) ||
          (typeof data.organization === 'string' && data.organization) ||
          '',
        org:
          (typeof data.asn_organization === 'string' && data.asn_organization) ||
          (typeof data.organization === 'string' && data.organization) ||
          '',
        countryCode: typeof data.country_code === 'string' ? data.country_code : '',
        providerName: 'api.ip.sb',
      };
    },
  },
  {
    name: 'ipinfo.io',
    url: 'https://ipinfo.io/json',
    parse: (data) => {
      if (typeof data.ip !== 'string' || !data.ip) return null;
      const orgRaw = typeof data.org === 'string' ? data.org : '';
      const asn = normalizeAsn(orgRaw);
      const cleanedOrg = orgRaw.replace(/^AS\d+\s*/i, '').trim();
      return {
        ip: data.ip,
        asn,
        isp: cleanedOrg,
        org: cleanedOrg,
        countryCode: typeof data.country === 'string' ? data.country : '',
        providerName: 'ipinfo.io',
      };
    },
  },
  {
    name: 'ip-api.com',
    url: 'http://ip-api.com/json/?fields=status,query,isp,org,as,asname,countryCode',
    parse: (data) => {
      if (data.status !== 'success' || typeof data.query !== 'string' || !data.query) return null;
      return {
        ip: data.query,
        asn: normalizeAsn(data.as),
        isp: typeof data.isp === 'string' ? data.isp : '',
        org:
          (typeof data.org === 'string' && data.org) ||
          (typeof data.asname === 'string' && data.asname) ||
          '',
        countryCode: typeof data.countryCode === 'string' ? data.countryCode : '',
        providerName: 'ip-api.com',
      };
    },
  },
  {
    name: 'ipapi.co',
    url: 'https://ipapi.co/json/',
    parse: (data) => {
      if (data.error || typeof data.ip !== 'string' || !data.ip) return null;
      return {
        ip: data.ip,
        asn: normalizeAsn(data.asn),
        isp: typeof data.org === 'string' ? data.org : '',
        org: typeof data.org === 'string' ? data.org : '',
        countryCode: typeof data.country_code === 'string' ? data.country_code : '',
        providerName: 'ipapi.co',
      };
    },
  },
];

export function classifyIranianCarrier(asn: string, isp: string, org: string): CarrierId {
  const asnDigits = extractAsnDigits(asn);
  const combined = `${isp} ${org} ${asn}`;

  if (
    asnDigits === '197207' ||
    /\bmci\b|\bmcci\b|mobile communication company of iran|hamrah/i.test(combined)
  ) {
    return 'hamrah_aval';
  }

  if (asnDigits === '44244' || /irancell|\bmtn\b/i.test(combined)) {
    return 'irancell';
  }

  if (asnDigits === '57218' || /rightel/i.test(combined)) {
    return 'rightel';
  }

  if (asnDigits === '209596' || /samantel|kish cell pars/i.test(combined)) {
    return 'samantel';
  }

  return 'other';
}

export function computeNetworkAdapterFingerprint(): string {
  const interfaces = os.networkInterfaces();
  const entries: string[] = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.internal) continue;
      if (info.family !== 'IPv4' && info.family !== 'IPv6') continue;
      // Ignore link-local IPv6 noise (fe80::) that flaps without real carrier switches
      if (info.family === 'IPv6' && info.address.toLowerCase().startsWith('fe80:')) continue;
      entries.push(`${name}|${info.family}|${info.address}|${info.mac || ''}`);
    }
  }

  entries.sort();
  return entries.join(';');
}

type CarrierListener = (result: CarrierDetectionResult) => void;

export class CarrierDetectorService {
  private readonly diagnostics: DiagnosticsService;
  private readonly storage: AtomicJsonStorage;
  private readonly cli: WindscribeCliService;

  private readonly cacheByFingerprint = new Map<string, CarrierDetectionResult>();
  private readonly listeners = new Set<CarrierListener>();

  private pollTimer: NodeJS.Timeout | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private lastFingerprint = '';
  private currentResult: CarrierDetectionResult;
  private inFlightPromise: Promise<CarrierDetectionResult> | null = null;

  constructor(
    diagnostics: DiagnosticsService,
    storage: AtomicJsonStorage,
    cli: WindscribeCliService
  ) {
    this.diagnostics = diagnostics;
    this.storage = storage;
    this.cli = cli;

    const saved = this.storage.getState().lastDetectedCarrier;
    const override = this.storage.getState().manualCarrierOverride;
    if (saved) {
      const effectiveId = override ?? saved.autoDetectedCarrierId;
      this.currentResult = {
        ...saved,
        carrierId: effectiveId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(effectiveId, saved.isp, saved.org),
      };
    } else {
      const initialId = override ?? 'other';
      this.currentResult = {
        carrierId: initialId,
        autoDetectedCarrierId: 'other',
        isManualOverride: Boolean(override),
        carrierNameFa: CARRIER_PRESETS[initialId].nameFa,
        isp: '',
        org: '',
        asn: '',
        publicIp: '',
        countryCode: '',
        providerUsed: '',
        fingerprint: '',
        detectedAt: new Date().toISOString(),
        vpnGuardActive: false,
      };
    }
  }

  public getCurrent(): CarrierDetectionResult {
    return this.currentResult;
  }

  public subscribe(listener: CarrierListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(result: CarrierDetectionResult): void {
    this.currentResult = result;
    for (const listener of this.listeners) {
      try {
        listener(result);
      } catch {
        // ignore listener failure
      }
    }
  }

  private formatCarrierName(carrierId: CarrierId, isp: string, org: string): string {
    if (carrierId !== 'other') {
      return CARRIER_PRESETS[carrierId].nameFa;
    }
    const label = (isp || org).trim();
    return label ? `${CARRIER_PRESETS.other.nameFa} (${label})` : CARRIER_PRESETS.other.nameFa;
  }

  public startNetworkWatcher(): void {
    if (this.pollTimer) return;
    this.lastFingerprint = computeNetworkAdapterFingerprint();

    // Poll os.networkInterfaces() every 4 seconds to catch hotspot/USB/modem switches
    this.pollTimer = setInterval(() => {
      const nextFingerprint = computeNetworkAdapterFingerprint();
      if (nextFingerprint !== this.lastFingerprint) {
        this.lastFingerprint = nextFingerprint;
        this.diagnostics.log({
          source: 'carrier',
          level: 'info',
          title: 'تغییر آداپتور شبکه شناسایی شد',
          detail: nextFingerprint || '(هیچ آداپتور فعال غیرداخلی یافت نشد)',
        });

        if (this.debounceTimer) {
          clearTimeout(this.debounceTimer);
        }
        // Debounce by 2 seconds to let DHCP / routing stabilize
        this.debounceTimer = setTimeout(() => {
          void this.detect({ force: false, reason: 'interface_change' });
        }, 2000);
      }
    }, 4000);
  }

  public stopNetworkWatcher(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  public async setManualOverride(carrierId: CarrierId | null): Promise<CarrierDetectionResult> {
    await this.storage.setManualCarrierOverride(carrierId);
    const effectiveId = carrierId ?? this.currentResult.autoDetectedCarrierId;
    const updated: CarrierDetectionResult = {
      ...this.currentResult,
      carrierId: effectiveId,
      isManualOverride: Boolean(carrierId),
      carrierNameFa: this.formatCarrierName(effectiveId, this.currentResult.isp, this.currentResult.org),
    };
    this.diagnostics.log({
      source: 'carrier',
      level: 'info',
      title: carrierId
        ? `اپراتور به‌صورت دستی روی «${CARRIER_PRESETS[carrierId].nameFa}» تنظیم شد`
        : 'حالت انتخاب دستی اپراتور لغو شد',
    });
    this.emit(updated);
    return updated;
  }

  public async detect(options?: {
    force?: boolean;
    reason?: 'launch' | 'manual' | 'interface_change';
  }): Promise<CarrierDetectionResult> {
    if (this.inFlightPromise && !options?.force) {
      return this.inFlightPromise;
    }

    const promise = this.runDetection(options);
    this.inFlightPromise = promise;
    try {
      return await promise;
    } finally {
      if (this.inFlightPromise === promise) {
        this.inFlightPromise = null;
      }
    }
  }

  private async runDetection(options?: {
    force?: boolean;
    reason?: 'launch' | 'manual' | 'interface_change';
  }): Promise<CarrierDetectionResult> {
    const force = Boolean(options?.force);
    const fingerprint = computeNetworkAdapterFingerprint();
    this.lastFingerprint = fingerprint;

    // Step 1: VPN-Active Guard — check windscribe-cli status BEFORE calling external IP APIs
    const vpnStatus = await this.cli.getStatus({ quietLog: true });
    const isVpnActive =
      vpnStatus.state === 'connected' ||
      vpnStatus.state === 'connected_unverified' ||
      vpnStatus.state === 'connecting';

    if (isVpnActive) {
      const override = this.storage.getState().manualCarrierOverride;
      const base = this.storage.getState().lastDetectedCarrier ?? this.currentResult;
      const effectiveId = override ?? base.autoDetectedCarrierId;
      const guarded: CarrierDetectionResult = {
        ...base,
        carrierId: effectiveId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(effectiveId, base.isp, base.org),
        vpnGuardActive: true,
        vpnGuardMessage: VPN_ACTIVE_GUARD_MESSAGE_FA,
        fingerprint,
      };
      this.diagnostics.log({
        source: 'carrier',
        level: 'warn',
        title: 'محافظ VPN فعال: تشخیص خودکار IP متوقف شد',
        detail: `وضعیت فعلی VPN: ${vpnStatus.state} (${vpnStatus.city || vpnStatus.assignedIp || 'نامشخص'}). اپراتور قبلی (${CARRIER_PRESETS[effectiveId].nameFa}) حفظ شد.`,
      });
      this.emit(guarded);
      return guarded;
    }

    // Step 2: Memory cache per adapter fingerprint (avoid burning CGNAT IP API quota)
    if (!force && fingerprint && this.cacheByFingerprint.has(fingerprint)) {
      const cached = this.cacheByFingerprint.get(fingerprint)!;
      const override = this.storage.getState().manualCarrierOverride;
      const effectiveId = override ?? cached.autoDetectedCarrierId;
      const result: CarrierDetectionResult = {
        ...cached,
        carrierId: effectiveId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(effectiveId, cached.isp, cached.org),
        vpnGuardActive: false,
        vpnGuardMessage: undefined,
        fromCache: true,
      };
      this.emit(result);
      return result;
    }

    // If user explicitly clicked Re-detect, clear manual override so auto-detected carrier applies cleanly
    if (options?.reason === 'manual' && this.storage.getState().manualCarrierOverride) {
      await this.storage.setManualCarrierOverride(null);
    }

    // Step 3: Sequential 5-provider CGNAT-resilient fallback chain (4s strict timeout per provider)
    let matchedInfo: ProviderParsedInfo | null = null;
    const errors: string[] = [];

    for (const provider of IP_PROVIDERS) {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);

      try {
        const res = await fetch(provider.url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'WindGuide/1.0 (Windows 11)',
          },
          signal: controller.signal,
        });

        const durationMs = Date.now() - started;

        if (res.status === 429 || res.status === 403 || !res.ok) {
          const msg = `HTTP ${res.status}`;
          errors.push(`${provider.name}: ${msg}`);
          this.diagnostics.log({
            source: 'carrier',
            level: 'warn',
            title: `رد شدن سرویس ${provider.name} (${msg})`,
            command: `GET ${provider.url}`,
            durationMs,
            detail:
              res.status === 429
                ? 'محدودیت نرخ CGNAT (429) — رفتن به سرویس بعدی...'
                : `کد وضعیت ${res.status} — رفتن به سرویس بعدی...`,
          });
          continue;
        }

        const text = await res.text();
        let json: Record<string, unknown>;
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          errors.push(`${provider.name}: invalid JSON`);
          this.diagnostics.log({
            source: 'carrier',
            level: 'warn',
            title: `پاسخ غیرمعتبر JSON از ${provider.name}`,
            command: `GET ${provider.url}`,
            durationMs,
            detail: text.slice(0, 200),
          });
          continue;
        }

        const parsed = provider.parse(json);
        if (!parsed) {
          errors.push(`${provider.name}: provider returned empty/error payload`);
          this.diagnostics.log({
            source: 'carrier',
            level: 'warn',
            title: `داده ناقص از ${provider.name}`,
            command: `GET ${provider.url}`,
            durationMs,
            detail: text.slice(0, 240),
          });
          continue;
        }

        matchedInfo = parsed;
        this.diagnostics.log({
          source: 'carrier',
          level: 'success',
          title: `تشخیص شبکه از طریق ${provider.name}`,
          command: `GET ${provider.url}`,
          durationMs,
          detail: `IP: ${parsed.ip} | ASN: ${parsed.asn || 'نامشخص'} | ISP: ${parsed.isp || parsed.org || 'نامشخص'} | Country: ${parsed.countryCode || '?'}`,
        });
        break;
      } catch (err) {
        const durationMs = Date.now() - started;
        const isAbort = (err as Error)?.name === 'AbortError';
        const reasonText = isAbort ? 'تایم‌اوت ۴ ثانیه' : (err as Error)?.message || 'خطای شبکه';
        errors.push(`${provider.name}: ${reasonText}`);
        this.diagnostics.log({
          source: 'carrier',
          level: 'warn',
          title: `عدم دسترسی به ${provider.name}`,
          command: `GET ${provider.url}`,
          durationMs,
          detail: reasonText,
        });
      } finally {
        clearTimeout(timer);
      }
    }

    if (!matchedInfo) {
      const override = this.storage.getState().manualCarrierOverride;
      const effectiveId = override ?? this.currentResult.autoDetectedCarrierId;
      const failedResult: CarrierDetectionResult = {
        ...this.currentResult,
        carrierId: effectiveId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(effectiveId, this.currentResult.isp, this.currentResult.org),
        vpnGuardActive: false,
        vpnGuardMessage: undefined,
        fingerprint,
        detectedAt: new Date().toISOString(),
        error: 'اتصال به سرویس‌های تشخیص اپراتور ناموفق بود. اتصال اینترنت را بررسی کنید یا اپراتور را دستی انتخاب نمایید.',
      };
      this.diagnostics.log({
        source: 'carrier',
        level: 'error',
        title: 'همه ۵ سرویس تشخیص اپراتور ناموفق بودند',
        detail: errors.join('\n'),
      });
      this.emit(failedResult);
      return failedResult;
    }

    const autoCarrierId = classifyIranianCarrier(matchedInfo.asn, matchedInfo.isp, matchedInfo.org);
    const override = this.storage.getState().manualCarrierOverride;
    const effectiveId = override ?? autoCarrierId;

    const detected: CarrierDetectionResult = {
      carrierId: effectiveId,
      autoDetectedCarrierId: autoCarrierId,
      isManualOverride: Boolean(override),
      carrierNameFa: this.formatCarrierName(effectiveId, matchedInfo.isp, matchedInfo.org),
      isp: matchedInfo.isp || matchedInfo.org,
      org: matchedInfo.org || matchedInfo.isp,
      asn: matchedInfo.asn,
      publicIp: matchedInfo.ip,
      countryCode: matchedInfo.countryCode,
      providerUsed: matchedInfo.providerName,
      fingerprint,
      detectedAt: new Date().toISOString(),
      vpnGuardActive: false,
      fromCache: false,
    };

    if (fingerprint) {
      this.cacheByFingerprint.set(fingerprint, detected);
    }
    await this.storage.setLastDetectedCarrier(detected);
    this.emit(detected);
    return detected;
  }
}
