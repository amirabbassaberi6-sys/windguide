import { execFile } from 'child_process';
import { promises as dns } from 'dns';
import net from 'net';
import os from 'os';
import { CARRIER_PRESETS } from '../../shared/presets';
import { CarrierDetectionResult, CarrierId, WindscribeStatus } from '../../shared/types';
import { DiagnosticsService } from './diagnostics';
import { AtomicJsonStorage } from './storage';
import { WindscribeCliService } from './windscribeCli';

export const VPN_ACTIVE_GUARD_MESSAGE_FA =
  'VPN هم‌اکنون متصل است؛ برای تشخیص دقیق اپراتور سیم‌کارت، اتصال را قطع کنید یا اپراتور را دستی انتخاب نمایید';

const CACHE_TTL_MS = 90_000;
const GEOIP_TIMEOUT_MS = 5000;
const PUBLIC_IP_WATCH_INTERVAL_MS = 15_000;

const VIRTUAL_ADAPTER_NOISE_REGEX =
  /vethernet|wsl|hyper-v|vmware|virtualbox|vbox|docker|loopback|isatap|teredo|bluetooth/i;

const THIRD_PARTY_VPN_ADAPTER_REGEX =
  /wintun|wireguard|windscribe|tap-windows|openvpn|nordlynx|proton|sing-?box|sing-?tun|clash|mihomo|flclash|nekobox|nekoray|hiddify|v2ray|xray|cloudflarewarp|\bwarp\b|tailscale|zerotier|outline|amnezia|mullvad|expressvpn|surfshark|cyberghost|psiphon|softether|openconnect|anyconnect|\bvpn\b/i;

interface ProviderParsedInfo {
  ip: string;
  asn: string;
  isp: string;
  org: string;
  countryCode: string;
  providerName: string;
}

interface BgpAuthoritativeInfo {
  asn: string;
  holder: string;
  countryCode: string;
  source: 'BGP/Cymru' | 'RIPEstat';
}

interface WindowsWlanInfo {
  connected: boolean;
  ssid: string;
  bssid: string;
}

interface WindowsMbnInfo {
  connected: boolean;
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

function isValidIp(ip: string): boolean {
  return net.isIP(ip.trim()) !== 0;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout (${timeoutMs}ms)`)), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function execFileQuiet(command: string, args: string[], timeoutMs = 2500): Promise<string> {
  return new Promise((resolve) => {
    execFile(command, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout) => {
      if (err) {
        resolve('');
        return;
      }
      resolve(String(stdout ?? ''));
    });
  });
}

const IP_PROVIDERS: IpProviderSpec[] = [
  {
    name: 'ipwho.is',
    url: 'https://ipwho.is/',
    parse: (data) => {
      if (data.success === false || typeof data.ip !== 'string' || !isValidIp(data.ip)) return null;
      const conn = (data.connection as Record<string, unknown> | undefined) ?? {};
      return {
        ip: data.ip.trim(),
        asn: normalizeAsn(conn.asn),
        isp: typeof conn.isp === 'string' ? conn.isp.trim() : '',
        org: typeof conn.org === 'string' ? conn.org.trim() : '',
        countryCode: typeof data.country_code === 'string' ? data.country_code.trim().toUpperCase() : '',
        providerName: 'ipwho.is',
      };
    },
  },
  {
    name: 'api.ip.sb',
    url: 'https://api.ip.sb/geoip',
    parse: (data) => {
      if (typeof data.ip !== 'string' || !isValidIp(data.ip)) return null;
      return {
        ip: data.ip.trim(),
        asn: normalizeAsn(data.asn),
        isp:
          (typeof data.isp === 'string' && data.isp.trim()) ||
          (typeof data.organization === 'string' && data.organization.trim()) ||
          '',
        org:
          (typeof data.asn_organization === 'string' && data.asn_organization.trim()) ||
          (typeof data.organization === 'string' && data.organization.trim()) ||
          '',
        countryCode: typeof data.country_code === 'string' ? data.country_code.trim().toUpperCase() : '',
        providerName: 'api.ip.sb',
      };
    },
  },
  {
    name: 'ipinfo.io',
    url: 'https://ipinfo.io/json',
    parse: (data) => {
      if (typeof data.ip !== 'string' || !isValidIp(data.ip)) return null;
      const orgRaw = typeof data.org === 'string' ? data.org.trim() : '';
      const asn = normalizeAsn(orgRaw);
      const cleanedOrg = orgRaw.replace(/^AS\d+\s*/i, '').trim();
      return {
        ip: data.ip.trim(),
        asn,
        isp: cleanedOrg,
        org: cleanedOrg,
        countryCode: typeof data.country === 'string' ? data.country.trim().toUpperCase() : '',
        providerName: 'ipinfo.io',
      };
    },
  },
  {
    name: 'ip-api.com',
    url: 'http://ip-api.com/json/?fields=status,query,isp,org,as,asname,countryCode',
    parse: (data) => {
      if (data.status !== 'success' || typeof data.query !== 'string' || !isValidIp(data.query)) {
        return null;
      }
      return {
        ip: data.query.trim(),
        asn: normalizeAsn(data.as),
        isp: typeof data.isp === 'string' ? data.isp.trim() : '',
        org:
          (typeof data.org === 'string' && data.org.trim()) ||
          (typeof data.asname === 'string' && data.asname.trim()) ||
          '',
        countryCode: typeof data.countryCode === 'string' ? data.countryCode.trim().toUpperCase() : '',
        providerName: 'ip-api.com',
      };
    },
  },
  {
    name: 'ipapi.co',
    url: 'https://ipapi.co/json/',
    parse: (data) => {
      if (data.error || typeof data.ip !== 'string' || !isValidIp(data.ip)) return null;
      return {
        ip: data.ip.trim(),
        asn: normalizeAsn(data.asn),
        isp: typeof data.org === 'string' ? data.org.trim() : '',
        org: typeof data.org === 'string' ? data.org.trim() : '',
        countryCode: typeof data.country_code === 'string' ? data.country_code.trim().toUpperCase() : '',
        providerName: 'ipapi.co',
      };
    },
  },
  {
    name: 'ipapi.is',
    url: 'https://api.ipapi.is/',
    parse: (data) => {
      if (typeof data.ip !== 'string' || !isValidIp(data.ip)) return null;
      const asnObj = (data.asn as Record<string, unknown> | undefined) ?? {};
      const companyObj = (data.company as Record<string, unknown> | undefined) ?? {};
      const locObj = (data.location as Record<string, unknown> | undefined) ?? {};
      return {
        ip: data.ip.trim(),
        asn: normalizeAsn(asnObj.asn),
        isp:
          (typeof companyObj.name === 'string' && companyObj.name.trim()) ||
          (typeof asnObj.org === 'string' && asnObj.org.trim()) ||
          '',
        org:
          (typeof asnObj.org === 'string' && asnObj.org.trim()) ||
          (typeof asnObj.descr === 'string' && asnObj.descr.trim()) ||
          '',
        countryCode:
          (typeof locObj.country_code === 'string' && locObj.country_code.trim().toUpperCase()) ||
          (typeof asnObj.country === 'string' && asnObj.country.trim().toUpperCase()) ||
          '',
        providerName: 'ipapi.is',
      };
    },
  },
];

export function classifyIranianCarrier(asn: string, isp: string, org: string): CarrierId {
  const asnDigits = extractAsnDigits(asn);

  // 1. Authoritative ASN match ALWAYS takes precedence over free-text ISP/inetnum names
  if (asnDigits === '197207') return 'hamrah_aval';
  if (asnDigits === '44244') return 'irancell';
  if (asnDigits === '209596' || asnDigits === '57218' || asnDigits === '62140') {
    return 'samantel_rightel';
  }

  // 2. Fallback text matching (used for hardware SIM PLMN names or when ASN is unavailable)
  const combined = `${isp} ${org} ${asn}`;

  // همراه اول (Hamrah Aval / MCI / MCCI / PLMN IR-MCI, IR-TCI)
  if (
    /\bmci\b|\bmcci\b|ir-?mci|ir-?tci|mobile\s*communication\s*company|hamrahe?[\s-]*e?[\s-]*av+al|hamrah/i.test(
      combined
    )
  ) {
    return 'hamrah_aval';
  }

  // ایرانسل (Irancell / MTN / "Iran Cell Service and Communication Company" / PLMN IR-MTN)
  if (/iran\s*cell|\bmtn\b|ir-?mtn/i.test(combined)) {
    return 'irancell';
  }

  // سامانتل / رایتل (SamanTel / Kish Cell Pars Co. / Rightel / Tamin Telecom / PLMN IR-20)
  if (/saman\s*tel|kish\s*cell(\s*pars)?|kishcell|rightel|tamin\s*telecom|\bir-?20\b/i.test(combined)) {
    return 'samantel_rightel';
  }

  return 'other';
}

export function formatFriendlyOtherIspName(asn: string, isp: string, org: string): string {
  const asnDigits = extractAsnDigits(asn);
  const combined = `${isp} ${org}`.toLowerCase();

  if (asnDigits === '58224' || combined.includes('iran telecommunication') || /\btci\b/.test(combined)) {
    return 'مخابرات ایران (TCI)';
  }
  if (asnDigits === '31549' || combined.includes('shatel') || combined.includes('rasana')) {
    return 'شاتل / شاتل موبایل';
  }
  if (asnDigits === '50810' || combined.includes('mobinnet') || combined.includes('mobin net')) {
    return 'مبین‌نت (Mobinnet)';
  }
  if (asnDigits === '43754' || combined.includes('asiatech')) {
    return 'آسیاتک (Asiatech)';
  }
  if (asnDigits === '49100' || combined.includes('pishgaman')) {
    return 'پیشگامان (Pishgaman)';
  }
  if (asnDigits === '206065' || combined.includes('zi-tel') || combined.includes('zitel') || combined.includes('pasargad arian')) {
    return 'زی‌تل (Zi-Tel)';
  }
  if (asnDigits === '16322' || asnDigits === '39501' || combined.includes('parsonline') || combined.includes('hiweb') || combined.includes('dadehgostar')) {
    return 'های‌وب / پارس‌آنلاین';
  }
  if (asnDigits === '12880' || asnDigits === '49666' || combined.includes('telecommunication infrastructure') || /\bitc\b/.test(combined)) {
    return 'شرکت ارتباطات زیرساخت (ITC)';
  }
  if (asnDigits === '25124' || combined.includes('datak')) {
    return 'داتک (Datak)';
  }
  if (asnDigits === '42337' || combined.includes('respina')) {
    return 'رسپینا (Respina)';
  }
  if (asnDigits === '25184' || combined.includes('afranet')) {
    return 'افرانت (Afranet)';
  }
  if (asnDigits === '41881' || combined.includes('fanava')) {
    return 'فناوا (Fanava)';
  }
  if (asnDigits === '48434' || combined.includes('sabanet')) {
    return 'صبانت (Sabanet)';
  }
  if (asnDigits === '48159' || /\btic\b/.test(combined)) {
    return 'زیرساخت (TIC)';
  }

  const raw = (isp || org).trim();
  return raw || '';
}

export function parseNetshWlanOutput(stdout: string): WindowsWlanInfo {
  if (!stdout.trim()) return { connected: false, ssid: '', bssid: '' };
  const blocks = stdout.split(/(?=^\s*Name\s*:)/im).filter((b) => b.trim().length > 0);
  const candidates = blocks.length > 0 ? blocks : [stdout];

  for (const block of candidates) {
    const stateMatch = block.match(/^\s*State\s*:\s*(.+)$/im);
    const connected = Boolean(stateMatch && /^connected\b/i.test(stateMatch[1].trim()));
    if (!connected) continue;

    const ssidMatch = block.match(/^\s*SSID\s*:\s*(.+)$/im);
    const bssidMatch = block.match(/^\s*(?:AP\s*)?BSSID\s*:\s*([0-9a-f:-]{11,})/im);
    return {
      connected: true,
      ssid: ssidMatch ? ssidMatch[1].trim() : '',
      bssid: bssidMatch ? bssidMatch[1].trim().toLowerCase() : '',
    };
  }
  return { connected: false, ssid: '', bssid: '' };
}

export function parseNetshMbnOutput(stdout: string): WindowsMbnInfo {
  if (!stdout.trim()) return { connected: false, providerName: '' };
  const blocks = stdout.split(/(?=^\s*Name\s*:)/im).filter((b) => b.trim().length > 0);
  const candidates = blocks.length > 0 ? blocks : [stdout];

  for (const block of candidates) {
    const stateMatch = block.match(/^\s*State\s*:\s*(.+)$/im);
    const connected = Boolean(stateMatch && /^connected\b/i.test(stateMatch[1].trim()));
    if (!connected) continue;

    const providerMatch = block.match(/^\s*Provider\s+Name\s*:\s*(.+)$/im);
    return {
      connected: true,
      providerName: providerMatch ? providerMatch[1].trim() : '',
    };
  }
  return { connected: false, providerName: '' };
}

export function detectActiveThirdPartyVpnAdapters(): string[] {
  const interfaces = os.networkInterfaces();
  const activeVpn: string[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list || !THIRD_PARTY_VPN_ADAPTER_REGEX.test(name)) continue;
    const hasActiveAddr = list.some(
      (info) =>
        !info.internal &&
        info.family === 'IPv4' &&
        !info.address.startsWith('169.254.')
    );
    if (hasActiveAddr) {
      activeVpn.push(name);
    }
  }
  return activeVpn;
}

export function computeNetworkAdapterFingerprint(wlan?: WindowsWlanInfo): string {
  const interfaces = os.networkInterfaces();
  const entries: string[] = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    if (VIRTUAL_ADAPTER_NOISE_REGEX.test(name) || THIRD_PARTY_VPN_ADAPTER_REGEX.test(name)) continue;
    for (const info of list) {
      if (info.internal) continue;
      if (info.family !== 'IPv4' && info.family !== 'IPv6') continue;
      if (info.family === 'IPv4' && info.address.startsWith('169.254.')) continue;
      if (info.family === 'IPv6' && info.address.toLowerCase().startsWith('fe80:')) continue;
      entries.push(`${name}|${info.family}|${info.address}|${info.mac || ''}`);
    }
  }

  if (wlan?.connected && (wlan.ssid || wlan.bssid)) {
    entries.push(`WLAN|${wlan.ssid}|${wlan.bssid}`);
  }

  entries.sort();
  return entries.join(';');
}

function buildConnectionLabel(wlan?: WindowsWlanInfo, mbn?: WindowsMbnInfo): string {
  if (mbn?.connected && mbn.providerName) {
    return `مودم سیم‌کارت: ${mbn.providerName}`;
  }
  if (wlan?.connected && wlan.ssid) {
    return `Wi-Fi: ${wlan.ssid}`;
  }
  const interfaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list || VIRTUAL_ADAPTER_NOISE_REGEX.test(name) || THIRD_PARTY_VPN_ADAPTER_REGEX.test(name)) {
      continue;
    }
    const active = list.some(
      (i) => !i.internal && i.family === 'IPv4' && !i.address.startsWith('169.254.')
    );
    if (!active) continue;
    if (/usb|rndis|mobile|tether|iphone|android/i.test(name)) {
      return `USB Tethering (${name})`;
    }
    if (/wi-?fi|wlan|wireless/i.test(name)) {
      return `Wi-Fi (${name})`;
    }
    if (/ethernet|lan|eth/i.test(name)) {
      return `کابل / مودم (${name})`;
    }
  }
  return '';
}

function reverseIpv6Nibbles(ip: string): string | null {
  try {
    const halves = ip.split('::');
    if (halves.length > 2) return null;
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves[1] ? halves[1].split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    const full = [...left, ...Array(missing).fill('0'), ...right].map((g) => g.padStart(4, '0'));
    if (full.length !== 8) return null;
    return full.join('').split('').reverse().join('.');
  } catch {
    return null;
  }
}

/**
 * Authoritative real-time BGP Origin ASN lookup over DNS (Team Cymru).
 * Works over DNS TXT with ZERO HTTP 429 rate limits even behind heavy Iranian CGNAT.
 */
export async function lookupBgpAsnViaCymruDns(ip: string): Promise<BgpAuthoritativeInfo | null> {
  const family = net.isIP(ip.trim());
  if (family === 0) return null;

  let queryDomain = '';
  if (family === 4) {
    const rev = ip.trim().split('.').reverse().join('.');
    queryDomain = `${rev}.origin.asn.cymru.com`;
  } else {
    const nibbles = reverseIpv6Nibbles(ip.trim());
    if (!nibbles) return null;
    queryDomain = `${nibbles}.origin6.asn.cymru.com`;
  }

  try {
    const originRecords = await withTimeout(dns.resolveTxt(queryDomain), 3200);
    const firstLine = originRecords[0]?.join('').trim() ?? '';
    if (!firstLine) return null;

    // Format: "197207 | 5.210.0.0/20 | IR | ripencc | 2012-09-04"
    const parts = firstLine.split('|').map((p) => p.trim());
    const asnToken = (parts[0] ?? '').split(/\s+/)[0] ?? '';
    const asn = normalizeAsn(asnToken);
    const countryCode = (parts[2] ?? '').toUpperCase();
    if (!asn) return null;

    let holder = '';
    try {
      const asRecords = await withTimeout(dns.resolveTxt(`${asn}.asn.cymru.com`), 2500);
      const asLine = asRecords[0]?.join('').trim() ?? '';
      // Format: "197207 | IR | ripencc | 2012-09-17 | MCCI-AS - Mobile Communication Company of Iran PLC, IR"
      const asParts = asLine.split('|').map((p) => p.trim());
      if (asParts[4]) {
        holder = asParts[4].replace(/,\s*[A-Z]{2}$/i, '').trim();
      }
    } catch {
      // holder lookup optional if origin ASN succeeded
    }

    return {
      asn,
      holder,
      countryCode,
      source: 'BGP/Cymru',
    };
  } catch {
    return null;
  }
}

/**
 * Authoritative RIPE NCC RIPEstat lookup (official Regional Internet Registry for Iran).
 * Immune to stale commercial MaxMind GeoIP databases and CGNAT 429 blocks.
 */
export async function lookupBgpAsnViaRipestat(ip: string): Promise<BgpAuthoritativeInfo | null> {
  if (!isValidIp(ip)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    const url = `https://stat.ripe.net/data/prefix-overview/data.json?resource=${encodeURIComponent(ip.trim())}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'WindGuide/1.2 (Windows 11)',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: { asns?: Array<{ asn?: number | string; holder?: string }> };
    };
    const first = json?.data?.asns?.[0];
    if (!first || !first.asn) return null;

    const asn = normalizeAsn(first.asn);
    const holder = typeof first.holder === 'string' ? first.holder.trim() : '';
    if (!asn) return null;

    return {
      asn,
      holder,
      countryCode: '',
      source: 'RIPEstat',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLightweightPublicIp(): Promise<{
  ip: string;
  countryCode: string;
  source: string;
} | null> {
  // 1. Cloudflare trace (very fast in Iran, returns ip + loc, zero rate limit)
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 3200);
    try {
      const res = await fetch('https://www.cloudflare.com/cdn-cgi/trace', {
        method: 'GET',
        headers: { 'User-Agent': 'WindGuide/1.2' },
        signal: c.signal,
      });
      if (res.ok) {
        const text = await res.text();
        const ipMatch = text.match(/^ip=(.+)$/im);
        const locMatch = text.match(/^loc=(.+)$/im);
        const ip = ipMatch ? ipMatch[1].trim() : '';
        if (isValidIp(ip)) {
          return {
            ip,
            countryCode: locMatch ? locMatch[1].trim().toUpperCase() : '',
            source: 'cloudflare-trace',
          };
        }
      }
    } finally {
      clearTimeout(t);
    }
  } catch {
    // continue to next echo
  }

  // 2. api.ipify.org (IPv4 guaranteed)
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 3200);
    try {
      const res = await fetch('https://api.ipify.org?format=json', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: c.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as { ip?: string };
        if (json.ip && isValidIp(json.ip)) {
          return { ip: json.ip.trim(), countryCode: '', source: 'ipify' };
        }
      }
    } finally {
      clearTimeout(t);
    }
  } catch {
    // continue
  }

  // 3. icanhazip.com (plain text IP)
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 3200);
    try {
      const res = await fetch('https://icanhazip.com/', {
        method: 'GET',
        signal: c.signal,
      });
      if (res.ok) {
        const ip = (await res.text()).trim();
        if (isValidIp(ip)) {
          return { ip, countryCode: '', source: 'icanhazip' };
        }
      }
    } finally {
      clearTimeout(t);
    }
  } catch {
    // failed all echo endpoints
  }

  return null;
}

interface CacheEntry {
  result: CarrierDetectionResult;
  cachedAt: number;
}

type CarrierListener = (result: CarrierDetectionResult) => void;

export class CarrierDetectorService {
  private readonly diagnostics: DiagnosticsService;
  private readonly storage: AtomicJsonStorage;
  private readonly cli: WindscribeCliService;

  private readonly cacheByFingerprint = new Map<string, CacheEntry>();
  private readonly listeners = new Set<CarrierListener>();

  private pollTimer: NodeJS.Timeout | null = null;
  private publicIpTimer: NodeJS.Timeout | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private lastFingerprint = '';
  private lastObservedPublicIp = '';
  private manualOverrideBaseAsn = '';
  private currentResult: CarrierDetectionResult;
  private inFlightPromise: Promise<CarrierDetectionResult> | null = null;
  private pauseGuard?: () => boolean;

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
      this.lastObservedPublicIp = saved.publicIp || '';
      if (override) {
        this.manualOverrideBaseAsn = saved.asn || '';
      }
      this.currentResult = {
        ...saved,
        carrierId: effectiveId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(effectiveId, saved.asn, saved.isp, saved.org),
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

  public setPauseGuard(guard: () => boolean): void {
    this.pauseGuard = guard;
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

  private formatCarrierName(carrierId: CarrierId, asn: string, isp: string, org: string): string {
    if (carrierId !== 'other') {
      return CARRIER_PRESETS[carrierId].nameFa;
    }
    const friendly = formatFriendlyOtherIspName(asn, isp, org);
    return friendly ? `${CARRIER_PRESETS.other.nameFa} (${friendly})` : CARRIER_PRESETS.other.nameFa;
  }

  private async readWindowsWlanInfo(): Promise<WindowsWlanInfo | undefined> {
    if (process.platform !== 'win32') return undefined;
    const out = await execFileQuiet('netsh', ['wlan', 'show', 'interfaces'], 2500);
    return parseNetshWlanOutput(out);
  }

  private async readWindowsMbnInfo(): Promise<WindowsMbnInfo | undefined> {
    if (process.platform !== 'win32') return undefined;
    const out = await execFileQuiet('netsh', ['mbn', 'show', 'interfaces'], 2500);
    return parseNetshMbnOutput(out);
  }

  public startNetworkWatcher(): void {
    if (this.pollTimer) return;

    void this.readWindowsWlanInfo().then((wlan) => {
      this.lastFingerprint = computeNetworkAdapterFingerprint(wlan);
    });

    // Watcher 1: Poll adapters + Wi-Fi SSID/BSSID every 4 seconds (catches hotspot-to-hotspot & USB switches)
    this.pollTimer = setInterval(() => {
      if (this.pauseGuard?.()) return;
      void (async () => {
        const wlan = await this.readWindowsWlanInfo();
        if (this.pauseGuard?.()) return;
        const nextFingerprint = computeNetworkAdapterFingerprint(wlan);
        if (nextFingerprint !== this.lastFingerprint) {
          this.lastFingerprint = nextFingerprint;
          this.cacheByFingerprint.clear();
          this.diagnostics.log({
            source: 'carrier',
            level: 'info',
            title: wlan?.ssid
              ? `تغییر شبکه/هات‌اسپات شناسایی شد (Wi-Fi: ${wlan.ssid})`
              : 'تغییر آداپتور شبکه شناسایی شد',
            detail: nextFingerprint || '(هیچ آداپتور فعال غیرداخلی یافت نشد)',
          });

          if (this.debounceTimer) clearTimeout(this.debounceTimer);
          this.debounceTimer = setTimeout(() => {
            if (this.pauseGuard?.()) return;
            void this.detect({ force: true, reason: 'interface_change' });
          }, 2000);
        }
      })();
    }, 4000);

    // Watcher 2: Lightweight Public IP check every 15s when VPN is disconnected
    // Catches Dual-SIM switches (SIM 1 <-> SIM 2) on the exact same phone hotspot!
    this.publicIpTimer = setInterval(() => {
      void (async () => {
        if (this.inFlightPromise || this.pauseGuard?.()) return;
        const lastVpn = this.cli.getLastStatus();
        if (
          lastVpn &&
          (lastVpn.state === 'connected' ||
            lastVpn.state === 'connected_unverified' ||
            lastVpn.state === 'connecting')
        ) {
          return;
        }

        const quick = await fetchLightweightPublicIp();
        if (!quick || !quick.ip || this.pauseGuard?.()) return;

        if (this.lastObservedPublicIp && quick.ip !== this.lastObservedPublicIp) {
          this.diagnostics.log({
            source: 'carrier',
            level: 'info',
            title: 'تغییر IP عمومی شناسایی شد (احتمال تغییر سیم‌کارت روی هات‌اسپات)',
            detail: `${this.lastObservedPublicIp} → ${quick.ip} (منبع: ${quick.source})`,
          });
          this.lastObservedPublicIp = quick.ip;
          this.cacheByFingerprint.clear();
          void this.detect({ force: true, reason: 'public_ip_change' });
        } else if (!this.lastObservedPublicIp) {
          this.lastObservedPublicIp = quick.ip;
        }
      })();
    }, PUBLIC_IP_WATCH_INTERVAL_MS);
  }

  public stopNetworkWatcher(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.publicIpTimer) {
      clearInterval(this.publicIpTimer);
      this.publicIpTimer = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  public async setManualOverride(carrierId: CarrierId | null): Promise<CarrierDetectionResult> {
    await this.storage.setManualCarrierOverride(carrierId);
    this.manualOverrideBaseAsn = carrierId ? this.currentResult.asn || '' : '';

    const effectiveId = carrierId ?? this.currentResult.autoDetectedCarrierId;
    const updated: CarrierDetectionResult = {
      ...this.currentResult,
      carrierId: effectiveId,
      isManualOverride: Boolean(carrierId),
      carrierNameFa: this.formatCarrierName(
        effectiveId,
        this.currentResult.asn,
        this.currentResult.isp,
        this.currentResult.org
      ),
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
    reason?: 'launch' | 'manual' | 'interface_change' | 'public_ip_change';
    knownVpnStatus?: WindscribeStatus;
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
    reason?: 'launch' | 'manual' | 'interface_change' | 'public_ip_change';
    knownVpnStatus?: WindscribeStatus;
  }): Promise<CarrierDetectionResult> {
    const force = Boolean(options?.force);

    // Parallel quick local Windows hardware/Wi-Fi probes (~30ms)
    const [wlan, mbn] = await Promise.all([this.readWindowsWlanInfo(), this.readWindowsMbnInfo()]);
    const fingerprint = computeNetworkAdapterFingerprint(wlan);
    const connectionLabel = buildConnectionLabel(wlan, mbn);
    this.lastFingerprint = fingerprint;

    // Step 1: Windscribe VPN-Active Guard (avoid stalling behind locations in FIFO queue if fresh status is known)
    let vpnStatus: WindscribeStatus | null = options?.knownVpnStatus ?? null;
    if (!vpnStatus) {
      const cachedVpn = this.cli.getLastStatus();
      const freshAgeMs = cachedVpn?.checkedAt ? Date.now() - Date.parse(cachedVpn.checkedAt) : Infinity;
      if (cachedVpn && freshAgeMs < 4000 && !force) {
        vpnStatus = cachedVpn;
      } else {
        vpnStatus = await this.cli.getStatus({ quietLog: true });
      }
    }

    const isWindscribeActive =
      vpnStatus.state === 'connected' ||
      vpnStatus.state === 'connected_unverified' ||
      vpnStatus.state === 'connecting';

    // Hardware SIM modem detection on Windows (works even if VPN is connected!)
    const hardwareSimCarrierId =
      mbn?.connected && mbn.providerName
        ? classifyIranianCarrier('', mbn.providerName, mbn.providerName)
        : null;

    if (isWindscribeActive) {
      const override = this.storage.getState().manualCarrierOverride;
      const base = this.storage.getState().lastDetectedCarrier ?? this.currentResult;
      const autoId =
        hardwareSimCarrierId && hardwareSimCarrierId !== 'other'
          ? hardwareSimCarrierId
          : base.autoDetectedCarrierId;
      const effectiveId = override ?? autoId;
      const guarded: CarrierDetectionResult = {
        ...base,
        carrierId: effectiveId,
        autoDetectedCarrierId: autoId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(effectiveId, base.asn, base.isp, base.org),
        vpnGuardActive: true,
        vpnGuardMessage: VPN_ACTIVE_GUARD_MESSAGE_FA,
        connectionLabel: connectionLabel || base.connectionLabel,
        hardwareSimCarrier: mbn?.providerName || base.hardwareSimCarrier,
        fingerprint,
      };
      this.diagnostics.log({
        source: 'carrier',
        level: 'warn',
        title: 'محافظ VPN فعال: تشخیص خودکار IP متوقف شد',
        detail: `وضعیت فعلی VPN: ${vpnStatus.state} (${vpnStatus.city || vpnStatus.assignedIp || 'نامشخص'}). اپراتور (${CARRIER_PRESETS[effectiveId].nameFa}) حفظ شد.`,
      });
      this.emit(guarded);
      return guarded;
    }

    // Step 2: Memory cache per fingerprint with 90-second TTL
    if (!force && fingerprint && this.cacheByFingerprint.has(fingerprint)) {
      const entry = this.cacheByFingerprint.get(fingerprint)!;
      const isFresh = Date.now() - entry.cachedAt < CACHE_TTL_MS;
      if (isFresh && entry.result.publicIp && (entry.result.asn || entry.result.isp)) {
        const override = this.storage.getState().manualCarrierOverride;
        const effectiveId = override ?? entry.result.autoDetectedCarrierId;
        const result: CarrierDetectionResult = {
          ...entry.result,
          carrierId: effectiveId,
          isManualOverride: Boolean(override),
          carrierNameFa: this.formatCarrierName(
            effectiveId,
            entry.result.asn,
            entry.result.isp,
            entry.result.org
          ),
          connectionLabel: connectionLabel || entry.result.connectionLabel,
          vpnGuardActive: false,
          vpnGuardMessage: undefined,
          fromCache: true,
        };
        this.emit(result);
        return result;
      }
      this.cacheByFingerprint.delete(fingerprint);
    }

    // If user explicitly clicked Re-detect, clear manual override
    if (options?.reason === 'manual' && this.storage.getState().manualCarrierOverride) {
      await this.storage.setManualCarrierOverride(null);
      this.manualOverrideBaseAsn = '';
    }

    // Step 3: Multi-provider GeoIP fallback chain (5s timeout, skipping empty ASN+ISP payloads!)
    let matchedInfo: ProviderParsedInfo | null = null;
    let partialIpOnly: { ip: string; countryCode: string; providerName: string } | null = null;
    const errors: string[] = [];

    for (const provider of IP_PROVIDERS) {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GEOIP_TIMEOUT_MS);

      try {
        const res = await fetch(provider.url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'WindGuide/1.2 (Windows 11)',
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

        // CRITICAL FIX: Do NOT accept a GeoIP response with empty ASN AND empty ISP/Org!
        // Keep its IP as backup and continue to next provider / authoritative BGP lookup.
        if (!parsed.asn && !parsed.isp && !parsed.org) {
          partialIpOnly = {
            ip: parsed.ip,
            countryCode: parsed.countryCode,
            providerName: provider.name,
          };
          errors.push(`${provider.name}: missing ASN & ISP for ${parsed.ip}`);
          this.diagnostics.log({
            source: 'carrier',
            level: 'warn',
            title: `پاسخ ${provider.name} فاقد ASN و نام اپراتور بود — بررسی سرویس بعدی`,
            command: `GET ${provider.url}`,
            durationMs,
            detail: `IP دریافتی: ${parsed.ip}`,
          });
          continue;
        }

        matchedInfo = parsed;
        this.diagnostics.log({
          source: 'carrier',
          level: 'info',
          title: `پاسخ اولیه شبکه از ${provider.name}`,
          command: `GET ${provider.url}`,
          durationMs,
          detail: `IP: ${parsed.ip} | ASN: ${parsed.asn || 'نامشخص'} | ISP: ${parsed.isp || parsed.org || 'نامشخص'} | Country: ${parsed.countryCode || '?'}`,
        });
        break;
      } catch (err) {
        const durationMs = Date.now() - started;
        const isAbort = (err as Error)?.name === 'AbortError';
        const reasonText = isAbort ? `تایم‌اوت ${GEOIP_TIMEOUT_MS / 1000} ثانیه` : (err as Error)?.message || 'خطای شبکه';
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

    // Step 3b: Emergency lightweight IP echo fallback if all GeoIP JSON APIs failed/429'd
    let workingIp = matchedInfo?.ip || partialIpOnly?.ip || '';
    let workingCountry = matchedInfo?.countryCode || partialIpOnly?.countryCode || '';
    let providerChain = matchedInfo?.providerName || partialIpOnly?.providerName || '';

    if (!workingIp) {
      const quickEcho = await fetchLightweightPublicIp();
      if (quickEcho) {
        workingIp = quickEcho.ip;
        workingCountry = quickEcho.countryCode;
        providerChain = quickEcho.source;
        this.diagnostics.log({
          source: 'carrier',
          level: 'info',
          title: `دریافت IP عمومی از مسیر جایگزین ${quickEcho.source}`,
          detail: `IP: ${quickEcho.ip}${quickEcho.countryCode ? ` | Country: ${quickEcho.countryCode}` : ''}`,
        });
      } else if (vpnStatus.publicIp && isValidIp(vpnStatus.publicIp)) {
        workingIp = vpnStatus.publicIp;
        providerChain = 'windscribe-cli-public';
        this.diagnostics.log({
          source: 'carrier',
          level: 'info',
          title: 'استفاده از IP عمومی گزارش‌شده توسط Windscribe CLI',
          detail: `IP: ${workingIp}`,
        });
      }
    }

    if (!workingIp) {
      // Hardware SIM modem fallback even when offline
      if (hardwareSimCarrierId && hardwareSimCarrierId !== 'other') {
        const override = this.storage.getState().manualCarrierOverride;
        const effectiveId = override ?? hardwareSimCarrierId;
        const simOnly: CarrierDetectionResult = {
          ...this.currentResult,
          carrierId: effectiveId,
          autoDetectedCarrierId: hardwareSimCarrierId,
          isManualOverride: Boolean(override),
          carrierNameFa: CARRIER_PRESETS[effectiveId].nameFa,
          isp: mbn?.providerName || '',
          org: mbn?.providerName || '',
          providerUsed: 'Windows-SIM-Hardware',
          connectionLabel,
          hardwareSimCarrier: mbn?.providerName,
          fingerprint,
          detectedAt: new Date().toISOString(),
          vpnGuardActive: false,
        };
        this.emit(simOnly);
        return simOnly;
      }

      const override = this.storage.getState().manualCarrierOverride;
      const effectiveId = override ?? this.currentResult.autoDetectedCarrierId;
      const failedResult: CarrierDetectionResult = {
        ...this.currentResult,
        carrierId: effectiveId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(
          effectiveId,
          this.currentResult.asn,
          this.currentResult.isp,
          this.currentResult.org
        ),
        connectionLabel: connectionLabel || this.currentResult.connectionLabel,
        vpnGuardActive: false,
        vpnGuardMessage: undefined,
        fingerprint,
        detectedAt: new Date().toISOString(),
        error:
          'اتصال به سرویس‌های تشخیص اپراتور ناموفق بود. اتصال اینترنت را بررسی کنید یا اپراتور را دستی انتخاب نمایید.',
      };
      this.diagnostics.log({
        source: 'carrier',
        level: 'error',
        title: 'همه سرویس‌های تشخیص IP و اپراتور ناموفق بودند',
        detail: errors.join('\n'),
      });
      this.emit(failedResult);
      return failedResult;
    }

    // Step 4: Authoritative Live BGP Origin ASN Verification (Team Cymru DNS -> RIPE NCC RIPEstat)
    // Eliminates stale MaxMind GeoIP errors & works even when all GeoIP HTTP APIs returned 429!
    let bgpInfo: BgpAuthoritativeInfo | null = await lookupBgpAsnViaCymruDns(workingIp);
    if (!bgpInfo || !bgpInfo.holder) {
      const ripeInfo = await lookupBgpAsnViaRipestat(workingIp);
      if (ripeInfo) {
        bgpInfo = {
          asn: ripeInfo.asn || bgpInfo?.asn || '',
          holder: ripeInfo.holder || bgpInfo?.holder || '',
          countryCode: bgpInfo?.countryCode || workingCountry,
          source: bgpInfo ? bgpInfo.source : 'RIPEstat',
        };
      }
    }

    let finalAsn = matchedInfo?.asn || '';
    let finalIsp = matchedInfo?.isp || '';
    let finalOrg = matchedInfo?.org || '';
    let finalCountry = workingCountry;
    let bgpVerified = false;

    if (bgpInfo && bgpInfo.asn) {
      bgpVerified = true;
      const geoAsnDigits = extractAsnDigits(finalAsn);
      const bgpAsnDigits = extractAsnDigits(bgpInfo.asn);
      if (!geoAsnDigits || geoAsnDigits !== bgpAsnDigits) {
        if (geoAsnDigits && geoAsnDigits !== bgpAsnDigits) {
          this.diagnostics.log({
            source: 'carrier',
            level: 'info',
            title: `اصلاح ASN قدیمی GeoIP با داده زنده BGP (${finalAsn} → ${bgpInfo.asn})`,
            detail: `Holder رسمی: ${bgpInfo.holder || '—'} (${bgpInfo.source})`,
          });
        }
        finalAsn = bgpInfo.asn;
      }
      if (bgpInfo.holder) {
        if (!finalOrg || geoAsnDigits !== bgpAsnDigits) finalOrg = bgpInfo.holder;
        if (!finalIsp || geoAsnDigits !== bgpAsnDigits) finalIsp = bgpInfo.holder;
      }
      if (bgpInfo.countryCode && !finalCountry) {
        finalCountry = bgpInfo.countryCode;
      }
      providerChain = providerChain ? `${providerChain} + ${bgpInfo.source}` : bgpInfo.source;
    }

    this.lastObservedPublicIp = workingIp;

    // Step 5: External VPN / V2Ray / Clash / WARP / Foreign Exit IP Guard!
    // Never overwrite a saved Iranian SIM carrier with a foreign VPN/Proxy server (DE, NL, US, FI, etc.)
    const activeThirdPartyVpnAdapters = detectActiveThirdPartyVpnAdapters();
    const savedBefore = this.storage.getState().lastDetectedCarrier;
    const isForeignIp = Boolean(finalCountry && finalCountry !== 'IR');
    const hadIranianCarrierBefore = Boolean(
      savedBefore &&
        (savedBefore.countryCode === 'IR' ||
          savedBefore.autoDetectedCarrierId !== 'other')
    );

    if (isForeignIp && (activeThirdPartyVpnAdapters.length > 0 || hadIranianCarrierBefore)) {
      const override = this.storage.getState().manualCarrierOverride;
      const base = savedBefore ?? this.currentResult;
      const autoId =
        hardwareSimCarrierId && hardwareSimCarrierId !== 'other'
          ? hardwareSimCarrierId
          : base.autoDetectedCarrierId;
      const effectiveId = override ?? autoId;
      const adapterNote =
        activeThirdPartyVpnAdapters.length > 0
          ? ` (آداپتور فعال: ${activeThirdPartyVpnAdapters[0]})`
          : '';
      const foreignMsg = `ترافیک فعلی از طریق VPN یا پروکسی خارجی (${finalCountry} • ${workingIp}${adapterNote}) عبور می‌کند؛ برای تشخیص دقیق اپراتور سیم‌کارت ایران، VPN/پروکسی را قطع کنید یا اپراتور را دستی انتخاب نمایید.`;

      const guarded: CarrierDetectionResult = {
        ...base,
        carrierId: effectiveId,
        autoDetectedCarrierId: autoId,
        isManualOverride: Boolean(override),
        carrierNameFa: this.formatCarrierName(effectiveId, base.asn, base.isp, base.org),
        vpnGuardActive: true,
        vpnGuardMessage: foreignMsg,
        connectionLabel: connectionLabel || base.connectionLabel,
        hardwareSimCarrier: mbn?.providerName || base.hardwareSimCarrier,
        fingerprint,
      };
      this.diagnostics.log({
        source: 'carrier',
        level: 'warn',
        title: `محافظ VPN/پروکسی خارجی فعال شد (${finalCountry} — ${finalAsn || finalIsp})`,
        detail: `IP خارجی شناسایی‌شده: ${workingIp} (${finalIsp || finalOrg || 'نامشخص'}). اپراتور ایرانی قبلی حفظ شد.`,
      });
      this.emit(guarded);
      return guarded;
    }

    // Step 6: Accurate Carrier Classification (Hardware SIM priority if cellular modem is active + BGP ASN/ISP)
    let autoCarrierId = classifyIranianCarrier(finalAsn, finalIsp, finalOrg);
    if (hardwareSimCarrierId && hardwareSimCarrierId !== 'other') {
      autoCarrierId = hardwareSimCarrierId;
      providerChain = `${providerChain} + SIM-Hardware`;
    }

    // Smart Manual Override persistence: keep manual override while on the same host ASN
    // (e.g. SamanTel national roaming on MCI AS197207), auto-clear only if switched to a brand-new ASN!
    let override = this.storage.getState().manualCarrierOverride;
    if (
      override &&
      this.manualOverrideBaseAsn &&
      finalAsn &&
      this.manualOverrideBaseAsn !== finalAsn &&
      (options?.reason === 'interface_change' || options?.reason === 'public_ip_change')
    ) {
      await this.storage.setManualCarrierOverride(null);
      this.manualOverrideBaseAsn = '';
      override = null;
      this.diagnostics.log({
        source: 'carrier',
        level: 'info',
        title: `انتخاب دستی قبلی با تغییر شبکه (${finalAsn}) به‌روزرسانی خودکار شد`,
      });
    }

    const effectiveId = override ?? autoCarrierId;
    const firstLaunchForeignGuard = isForeignIp && autoCarrierId === 'other';
    const firstLaunchForeignMessage = firstLaunchForeignGuard
      ? `آی‌پی فعلی خارج از ایران (${finalCountry} • ${workingIp}) تشخیص داده شد. در صورت فعال بودن VPN، فیلترشکن یا پروکسی (روی ویندوز، گوشی یا مودم)، برای تشخیص دقیق اپراتور سیم‌کارت آن را قطع کنید یا اپراتور را دستی انتخاب نمایید.`
      : undefined;

    const detected: CarrierDetectionResult = {
      carrierId: effectiveId,
      autoDetectedCarrierId: autoCarrierId,
      isManualOverride: Boolean(override),
      carrierNameFa: this.formatCarrierName(effectiveId, finalAsn, finalIsp, finalOrg),
      isp: finalIsp || finalOrg,
      org: finalOrg || finalIsp,
      asn: finalAsn,
      publicIp: workingIp,
      countryCode: finalCountry,
      providerUsed: providerChain,
      fingerprint,
      detectedAt: new Date().toISOString(),
      vpnGuardActive: firstLaunchForeignGuard,
      vpnGuardMessage: firstLaunchForeignMessage,
      connectionLabel: connectionLabel || undefined,
      bgpVerified,
      hardwareSimCarrier: mbn?.providerName || undefined,
      fromCache: false,
    };

    this.diagnostics.log({
      source: 'carrier',
      level: firstLaunchForeignGuard ? 'warn' : 'success',
      title: firstLaunchForeignGuard
        ? `آی‌پی غیرایرانی تشخیص داده شد (${finalCountry} — ${finalAsn || detected.isp || workingIp})`
        : `اپراتور شناسایی شد: ${detected.carrierNameFa}${bgpVerified ? ' (تاییدشده با BGP)' : ''}`,
      detail: `IP: ${workingIp} | ASN: ${finalAsn || '—'} | ISP: ${detected.isp || '—'} | Country: ${finalCountry || '—'} | Source: ${providerChain}${connectionLabel ? ` | Link: ${connectionLabel}` : ''}`,
    });

    if (fingerprint && !firstLaunchForeignGuard) {
      this.cacheByFingerprint.set(fingerprint, { result: detected, cachedAt: Date.now() });
    }
    if (!firstLaunchForeignGuard) {
      await this.storage.setLastDetectedCarrier(detected);
    }
    this.emit(detected);
    return detected;
  }
}
