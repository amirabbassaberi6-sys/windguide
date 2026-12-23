import { execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { DEFAULT_PROTOCOL_PORTS } from '../../shared/presets';
import {
  classifyLocationCountry,
  getFallbackWindscribeLocations,
} from '../../shared/serverCatalog';
import {
  CliTestResult,
  IpActionResult,
  LocationsResult,
  VpnConnectionState,
  WindscribeFavoriteLocation,
  WindscribeLocation,
  WindscribeProtocol,
  WindscribeStaticIp,
  WindscribeStatus,
} from '../../shared/types';
import { DiagnosticsService } from './diagnostics';

const ANSI_REGEX = /\x1B\[[0-?]*[ -/]*[@-~]/g;
const PRO_LOCKED_REGEX =
  /pro\s*(only|account|plan|location|feature|upgrade)|upgrade\s+to\s+pro|requires?\s+pro|location\s+is\s+locked|unavailable\s+on\s+free|not\s+available\s+for\s+free|build\s+a\s+plan|need\s+pro/i;
const BUSY_REGEX =
  /windscribe\s*cli\s+is\s+already\s+running|already\s+running|another\s+instance|cli\s+is\s+busy/i;
const NOT_LOGGED_IN_REGEX =
  /not\s+logged\s+in|please\s+log\s*in|logged\s+out|login\s+required|you\s+are\s+not\s+logged\s+in/i;

export const OUTDATED_CLI_LOCATIONS_WARNING_FA =
  'نسخه فعلی Windscribe از لیست ترمینالی پشتیبانی نمی‌کند؛ لطفاً Windscribe Desktop را به آخرین نسخه آپدیت کنید (فعلاً لیست پایه ۵ کشور آمریکا، آلمان، هلند، ژاپن و انگلیس نمایش داده می‌شود).';

export const WINDSCRIBE_NOT_RUNNING_FA =
  'برنامه اصلی Windscribe باز نیست. برای جلوگیری از پرش و اجرای خودکار مکرر، WindGuide تا زمان باز شدن Windscribe صبر می‌کند.';

export const WINDSCRIBE_UPDATING_FA =
  'نصب‌کننده یا آپدیت Windscribe در حال اجرا است؛ WindGuide موقتاً ارتباط با CLI را متوقف کرد تا نصب/آپدیت بدون تداخل کامل شود.';

export const WINDSCRIBE_CORRUPTED_INSTALL_FA =
  'فایل اجرایی اصلی Windscribe.exe در پوشه نصب پیدا نشد (احتمال نصب ناقص، آپدیت نیمه‌تمام یا حذف توسط آنتی‌ویروس). برای جلوگیری از پرش، WindGuide متوقف شد؛ لطفاً Windscribe Desktop را دوباره نصب کنید.';

const WINDSCRIBE_UPDATER_PROC_REGEX =
  /^windscribe(?:[-_ ]?(?:(?:setup|install\w*|updat\w*|uninst\w*)(?:[-_ ].*)?|v?\d+\.\d+.*))\.exe$/i;

export interface WindscribeProcessState {
  appRunning: boolean | 'unknown';
  updating: boolean;
  updaterProcessName?: string;
  checkedAt: number;
}

export function isValidIpv4(ip: string): boolean {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

export function parseTasklistProcessNames(csvOutput: string): string[] {
  const names: string[] = [];
  for (const rawLine of stripAnsi(csvOutput).split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    // tasklist /FO CSV /NH outputs: "Image Name","PID","Session Name","Session#","Mem Usage"
    const quotedMatch = trimmed.match(/^"([^"]+)"/);
    if (quotedMatch && quotedMatch[1]) {
      names.push(quotedMatch[1].trim());
      continue;
    }
    const firstCol = trimmed.split(',')[0]?.trim();
    if (firstCol) {
      names.push(firstCol);
    }
  }
  return names;
}

export function detectWindscribeProcessStateFromNames(names: string[]): WindscribeProcessState {
  const cleaned = names.map((n) => n.trim()).filter(Boolean);
  if (cleaned.length === 0) {
    return {
      appRunning: 'unknown',
      updating: false,
      checkedAt: Date.now(),
    };
  }

  let appRunning = false;
  let updating = false;
  let updaterProcessName: string | undefined;

  for (const name of cleaned) {
    const lower = name.toLowerCase();
    if (lower === 'windscribe.exe') {
      appRunning = true;
      continue;
    }
    if (lower === 'windscribeservice.exe' || lower === 'windscribe-cli.exe') {
      continue;
    }
    if (WINDSCRIBE_UPDATER_PROC_REGEX.test(name)) {
      updating = true;
      if (!updaterProcessName) updaterProcessName = name;
    }
  }

  return {
    appRunning,
    updating,
    updaterProcessName,
    checkedAt: Date.now(),
  };
}

export interface RawCliOutput {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  spawnErrorCode?: string;
  cliPath: string;
}

export interface ConnectAttemptOutcome {
  ok: boolean;
  proLocked: boolean;
  cancelled: boolean;
  timedOut: boolean;
  connectTimeMs: number;
  status: WindscribeStatus;
  errorFa?: string;
}

function stripAnsi(text: string): string {
  return text.replace(ANSI_REGEX, '').replace(/\r\n/g, '\n');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const st = await fs.stat(filePath);
    return st.isFile();
  } catch {
    return false;
  }
}

export function isProLockedMessage(text: string): boolean {
  return PRO_LOCKED_REGEX.test(text);
}

/**
 * Type-safe, Windows-safe wrapper around windscribe-cli.exe.
 * - Uses child_process.execFile(..., { windowsHide: true, timeout }) ONLY (never shell/exec)
 * - Enforces a strict async FIFO mutex queue so concurrent CLI calls never collide
 * - Guards against calling windscribe-cli.exe when Windscribe.exe is closed, updating, or corrupted
 *   (because windscribe-cli auto-starts the GUI app on Windows and can collide with self-updates!)
 * - Applies gentle retry & circuit-breaker backoff to avoid hammering a crashing/stuck instance
 */
export class WindscribeCliService {
  private readonly diagnostics: DiagnosticsService;
  private customCliPath = '';
  private cachedResolvedPath: string | null = null;
  private queueTail: Promise<unknown> = Promise.resolve();
  private cachedLocations: LocationsResult | null = null;
  private lastStatus: WindscribeStatus | null = null;
  private cachedProcessState: WindscribeProcessState | null = null;
  private processProbeOverride: (() => Promise<WindscribeProcessState>) | null = null;
  private integrityCheckEnabledOnNonWin = false;
  private consecutiveCliErrors = 0;
  private lastBlockedNoticeKey = '';

  constructor(diagnostics: DiagnosticsService, customCliPath = '') {
    this.diagnostics = diagnostics;
    this.customCliPath = customCliPath;
  }

  public setProcessProbeForTesting(
    probe: (() => Promise<WindscribeProcessState>) | null,
    enableIntegrityCheck = false
  ): void {
    this.processProbeOverride = probe;
    this.integrityCheckEnabledOnNonWin = enableIntegrityCheck;
    this.cachedProcessState = null;
  }

  public getConsecutiveCliErrors(): number {
    return this.consecutiveCliErrors;
  }

  public getSuggestedPollDelayMs(): number {
    const issue = this.lastStatus?.issue ?? 'none';
    if (
      issue === 'not_installed' ||
      issue === 'corrupted_install' ||
      issue === 'updating' ||
      issue === 'app_not_running'
    ) {
      return 15_000;
    }
    if (this.consecutiveCliErrors >= 4) return 120_000;
    if (this.consecutiveCliErrors === 3) return 60_000;
    if (this.consecutiveCliErrors === 2) return 30_000;
    return 10_000;
  }

  public setCustomCliPath(cliPath: string): void {
    this.customCliPath = cliPath.trim();
    this.cachedResolvedPath = null;
    this.cachedProcessState = null;
    this.lastBlockedNoticeKey = '';
  }

  public getLastStatus(): WindscribeStatus | null {
    return this.lastStatus;
  }

  public getCachedLocations(): LocationsResult | null {
    return this.cachedLocations;
  }

  public async resolveCliPath(overridePath?: string): Promise<string | null> {
    const explicit = (overridePath ?? this.customCliPath).trim();
    if (explicit) {
      if (await fileExists(explicit)) {
        return explicit;
      }
      return null;
    }

    if (this.cachedResolvedPath && (await fileExists(this.cachedResolvedPath))) {
      return this.cachedResolvedPath;
    }

    const candidates: string[] = [];
    if (process.platform === 'win32') {
      candidates.push(
        'C:\\Program Files\\Windscribe\\windscribe-cli.exe',
        'C:\\Program Files (x86)\\Windscribe\\windscribe-cli.exe'
      );
      if (process.env.LOCALAPPDATA) {
        candidates.push(path.join(process.env.LOCALAPPDATA, 'Windscribe', 'windscribe-cli.exe'));
      }
      const envPath = process.env.PATH || process.env.Path || '';
      for (const dir of envPath.split(path.delimiter)) {
        if (dir.trim()) {
          candidates.push(path.join(dir.trim(), 'windscribe-cli.exe'));
        }
      }
    } else {
      candidates.push(
        '/usr/bin/windscribe-cli',
        '/usr/local/bin/windscribe-cli',
        '/opt/windscribe/windscribe-cli'
      );
      const envPath = process.env.PATH || '';
      for (const dir of envPath.split(path.delimiter)) {
        if (dir.trim()) {
          candidates.push(path.join(dir.trim(), 'windscribe-cli'));
        }
      }
    }

    const seen = new Set<string>();
    for (const candidate of candidates) {
      const normalized = candidate.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      if (await fileExists(candidate)) {
        this.cachedResolvedPath = candidate;
        return candidate;
      }
    }

    return null;
  }

  public async resolveGuiExePath(overrideCliPath?: string): Promise<string | null> {
    const cliPath = await this.resolveCliPath(overrideCliPath);
    const candidates: string[] = [];
    if (cliPath) {
      candidates.push(path.join(path.dirname(cliPath), 'Windscribe.exe'));
    }
    if (process.platform === 'win32') {
      candidates.push(
        'C:\\Program Files\\Windscribe\\Windscribe.exe',
        'C:\\Program Files (x86)\\Windscribe\\Windscribe.exe'
      );
      if (process.env.LOCALAPPDATA) {
        candidates.push(path.join(process.env.LOCALAPPDATA, 'Windscribe', 'Windscribe.exe'));
      }
    }
    for (const candidate of candidates) {
      if (await fileExists(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private async checkExecutableIntegrity(cliPath: string): Promise<boolean> {
    if (process.platform !== 'win32' && !this.integrityCheckEnabledOnNonWin) {
      return true;
    }
    const dir = path.dirname(cliPath);
    const dirLower = dir.toLowerCase();
    // On official Windows installs (e.g. C:\Program Files\Windscribe), Windscribe.exe sits next to windscribe-cli.exe
    if (dirLower.includes('windscribe') || dirLower.includes('program files')) {
      return fileExists(path.join(dir, 'Windscribe.exe'));
    }
    return true;
  }

  public async probeWindowsProcessState(force = false): Promise<WindscribeProcessState> {
    if (!force && this.cachedProcessState && Date.now() - this.cachedProcessState.checkedAt < 2500) {
      return this.cachedProcessState;
    }

    if (this.processProbeOverride) {
      const next = await this.processProbeOverride();
      this.cachedProcessState = next;
      return next;
    }

    if (process.platform !== 'win32') {
      const fallback: WindscribeProcessState = {
        appRunning: true,
        updating: false,
        checkedAt: Date.now(),
      };
      this.cachedProcessState = fallback;
      return fallback;
    }

    const state = await new Promise<WindscribeProcessState>((resolve) => {
      execFile(
        'tasklist.exe',
        ['/FO', 'CSV', '/NH'],
        { windowsHide: true, timeout: 3000, maxBuffer: 2 * 1024 * 1024 },
        (error, stdout) => {
          if (error) {
            resolve({ appRunning: 'unknown', updating: false, checkedAt: Date.now() });
            return;
          }
          const names = parseTasklistProcessNames(String(stdout ?? ''));
          resolve(detectWindscribeProcessStateFromNames(names));
        }
      );
    });

    if (state.appRunning !== 'unknown') {
      this.cachedProcessState = state;
    } else {
      this.cachedProcessState = null;
    }
    return state;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queueTail.then(task, task);
    this.queueTail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private execFileOnce(
    cliPath: string,
    args: string[],
    timeoutMs: number
  ): Promise<RawCliOutput> {
    const started = Date.now();
    return new Promise((resolve) => {
      execFile(
        cliPath,
        args,
        {
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: 4 * 1024 * 1024,
        },
        (error, stdout, stderr) => {
          const durationMs = Date.now() - started;
          const cleanStdout = stripAnsi(String(stdout ?? ''));
          const cleanStderr = stripAnsi(String(stderr ?? ''));
          if (!error) {
            resolve({
              stdout: cleanStdout,
              stderr: cleanStderr,
              exitCode: 0,
              timedOut: false,
              durationMs,
              cliPath,
            });
            return;
          }

          const errObj = error as NodeJS.ErrnoException & {
            code?: number | string;
            killed?: boolean;
            signal?: string | null;
          };
          const exitCode = typeof errObj.code === 'number' ? errObj.code : null;
          const spawnErrorCode = typeof errObj.code === 'string' ? errObj.code : undefined;
          const timedOut = Boolean(errObj.killed && errObj.signal === 'SIGTERM');

          resolve({
            stdout: cleanStdout,
            stderr: cleanStderr || error.message,
            exitCode,
            timedOut,
            durationMs,
            spawnErrorCode,
            cliPath,
          });
        }
      );
    });
  }

  public async runCommand(
    args: string[],
    options?: {
      timeoutMs?: number;
      allowBusyRetry?: boolean;
      overridePath?: string;
      quietLog?: boolean;
    }
  ): Promise<RawCliOutput> {
    const timeoutMs = options?.timeoutMs ?? 12_000;
    const allowBusyRetry = options?.allowBusyRetry ?? true;

    return this.enqueue(async () => {
      const cliPath = await this.resolveCliPath(options?.overridePath);
      if (!cliPath) {
        const expected =
          options?.overridePath ||
          this.customCliPath ||
          'C:\\Program Files\\Windscribe\\windscribe-cli.exe';
        if (!options?.quietLog) {
          this.diagnostics.log({
            source: 'cli',
            level: 'warn',
            title: 'فایل windscribe-cli.exe یافت نشد',
            command: `${expected} ${args.join(' ')}`,
            detail: 'Windscribe Desktop نصب نیست یا مسیر CLI در تنظیمات مشخص نشده است.',
          });
        }
        return {
          stdout: '',
          stderr: 'ENOENT: windscribe-cli executable not found',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          spawnErrorCode: 'ENOENT',
          cliPath: expected,
        };
      }

      // Guard 1: On Windows official installs, confirm Windscribe.exe sits beside windscribe-cli.exe
      // so we never invoke a dangling CLI from a half-uninstalled/corrupted Windscribe folder.
      const integrityOk = await this.checkExecutableIntegrity(cliPath);
      if (!integrityOk) {
        if (this.lastBlockedNoticeKey !== 'corrupted') {
          this.lastBlockedNoticeKey = 'corrupted';
          this.diagnostics.log({
            source: 'cli',
            level: 'error',
            title: 'فایل Windscribe.exe در پوشه نصب یافت نشد (توقف خودکار CLI)',
            command: cliPath,
            detail: WINDSCRIBE_CORRUPTED_INSTALL_FA,
          });
        }
        return {
          stdout: '',
          stderr: 'WINDSCRIBE_CORRUPTED: Windscribe.exe missing beside windscribe-cli.exe',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          spawnErrorCode: 'WINDSCRIBE_CORRUPTED',
          cliPath,
        };
      }

      // Guard 2: Never call windscribe-cli.exe when Windscribe is confirmed closed or updating!
      const procState = await this.probeWindowsProcessState(false);
      if (procState.updating) {
        const key = `updating:${procState.updaterProcessName ?? ''}`;
        if (this.lastBlockedNoticeKey !== key) {
          this.lastBlockedNoticeKey = key;
          this.diagnostics.log({
            source: 'cli',
            level: 'warn',
            title: 'آپدیت یا نصب‌کننده Windscribe شناسایی شد — CLI متوقف شد',
            detail: `${WINDSCRIBE_UPDATING_FA}${procState.updaterProcessName ? ` (${procState.updaterProcessName})` : ''}`,
          });
        }
        return {
          stdout: '',
          stderr: `WINDSCRIBE_UPDATING: ${procState.updaterProcessName || 'installer running'}`,
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          spawnErrorCode: 'WINDSCRIBE_UPDATING',
          cliPath,
        };
      }

      if (procState.appRunning === false) {
        if (this.lastBlockedNoticeKey !== 'not_running') {
          this.lastBlockedNoticeKey = 'not_running';
          this.diagnostics.log({
            source: 'cli',
            level: 'warn',
            title: 'برنامه Windscribe باز نیست — جلوگیری از اجرای خودکار GUI توسط CLI',
            detail: WINDSCRIBE_NOT_RUNNING_FA,
          });
        }
        return {
          stdout: '',
          stderr: 'WINDSCRIBE_NOT_RUNNING: Windscribe.exe is not running',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          spawnErrorCode: 'WINDSCRIBE_NOT_RUNNING',
          cliPath,
        };
      }

      this.lastBlockedNoticeKey = '';

      const maxAttempts = allowBusyRetry ? 2 : 1;
      let lastRes: RawCliOutput | null = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const res = await this.execFileOnce(cliPath, args, timeoutMs);
        lastRes = res;

        const combined = `${res.stdout}\n${res.stderr}`;
        const isTransientBusy = BUSY_REGEX.test(combined);

        if (isTransientBusy && attempt < maxAttempts) {
          this.diagnostics.log({
            source: 'cli',
            level: 'warn',
            title: `صف CLI مشغول بود — تلاش مجدد (${attempt}/${maxAttempts - 1})`,
            command: `windscribe-cli ${args.join(' ')}`,
            durationMs: res.durationMs,
            exitCode: res.exitCode,
            detail: combined.trim(),
          });
          await sleep(1000);
          continue;
        }

        const isHealthy = !res.timedOut && !res.spawnErrorCode && (res.exitCode === 0 || args[0] === 'ip');
        if (res.timedOut || res.spawnErrorCode) {
          this.consecutiveCliErrors += 1;
          if (this.consecutiveCliErrors === 2) {
            this.diagnostics.log({
              source: 'cli',
              level: 'warn',
              title: 'پاسخ‌دهی مکرر CLI با خطا/تایم‌اوت مواجه شد — کاهش خودکار سرعت بررسی',
              detail: 'برای جلوگیری از فشار یا پرش Windscribe، فاصله بررسی خودکار وضعیت موقتاً افزایش یافت.',
            });
          }
        } else if (isHealthy) {
          this.consecutiveCliErrors = 0;
        }

        if (!options?.quietLog) {
          const isOk = res.exitCode === 0 && !res.timedOut && !res.spawnErrorCode;
          this.diagnostics.log({
            source: 'cli',
            level: isOk ? 'info' : res.timedOut ? 'warn' : 'error',
            title: `اجرای windscribe-cli ${args[0] ?? ''}`,
            command: `"${cliPath}" ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`,
            durationMs: res.durationMs,
            exitCode: res.exitCode,
            detail: [
              res.stdout.trim() ? `STDOUT:\n${res.stdout.trim()}` : '',
              res.stderr.trim() ? `STDERR:\n${res.stderr.trim()}` : '',
              res.timedOut ? '(تایم‌اوت فرمان)' : '',
            ]
              .filter(Boolean)
              .join('\n\n'),
          });
        }

        return res;
      }

      return lastRes!;
    });
  }

  public parseStatusOutput(raw: RawCliOutput): WindscribeStatus {
    const checkedAt = new Date().toISOString();
    const combined = `${raw.stdout}\n${raw.stderr}`.trim();

    if (raw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED') {
      return {
        cliInstalled: false,
        cliPath: raw.cliPath,
        appRunning: false,
        loggedIn: false,
        state: 'unknown',
        locationRaw: '',
        city: '',
        nickname: '',
        protocol: '',
        port: null,
        assignedIp: '',
        firewallState: '',
        dataUsage: '',
        unverifiedTunnel: false,
        networkDisruptionWarning: false,
        rawOutput: combined,
        checkedAt,
        issue: 'corrupted_install',
        issueMessageFa: WINDSCRIBE_CORRUPTED_INSTALL_FA,
      };
    }

    if (raw.spawnErrorCode === 'WINDSCRIBE_UPDATING') {
      return {
        cliInstalled: true,
        cliPath: raw.cliPath,
        appRunning: false,
        loggedIn: true,
        state: 'unknown',
        locationRaw: '',
        city: '',
        nickname: '',
        protocol: '',
        port: null,
        assignedIp: '',
        firewallState: '',
        dataUsage: '',
        unverifiedTunnel: false,
        networkDisruptionWarning: false,
        rawOutput: combined,
        checkedAt,
        issue: 'updating',
        issueMessageFa: WINDSCRIBE_UPDATING_FA,
      };
    }

    if (raw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING') {
      return {
        cliInstalled: true,
        cliPath: raw.cliPath,
        appRunning: false,
        loggedIn: true,
        state: 'disconnected',
        locationRaw: '',
        city: '',
        nickname: '',
        protocol: '',
        port: null,
        assignedIp: '',
        firewallState: '',
        dataUsage: '',
        unverifiedTunnel: false,
        networkDisruptionWarning: false,
        rawOutput: combined,
        checkedAt,
        issue: 'app_not_running',
        issueMessageFa: WINDSCRIBE_NOT_RUNNING_FA,
      };
    }

    if (raw.spawnErrorCode === 'ENOENT') {
      return {
        cliInstalled: false,
        cliPath: raw.cliPath,
        appRunning: false,
        loggedIn: false,
        state: 'unknown',
        locationRaw: '',
        city: '',
        nickname: '',
        protocol: '',
        port: null,
        assignedIp: '',
        firewallState: '',
        dataUsage: '',
        unverifiedTunnel: false,
        networkDisruptionWarning: false,
        rawOutput: combined,
        checkedAt,
        issue: 'not_installed',
        issueMessageFa:
          'برنامه Windscribe Desktop یا فایل windscribe-cli.exe یافت نشد. آن را نصب کنید یا مسیر فایل را در بخش تنظیمات انتخاب نمایید.',
      };
    }

    if (NOT_LOGGED_IN_REGEX.test(combined)) {
      return {
        cliInstalled: true,
        cliPath: raw.cliPath,
        loggedIn: false,
        state: 'disconnected',
        locationRaw: '',
        city: '',
        nickname: '',
        protocol: '',
        port: null,
        assignedIp: '',
        firewallState: '',
        dataUsage: '',
        unverifiedTunnel: false,
        networkDisruptionWarning: false,
        rawOutput: combined,
        checkedAt,
        issue: 'not_logged_in',
        issueMessageFa:
          'وارد حساب Windscribe نشده‌اید. ابتدا Windscribe Desktop را باز کنید و وارد حساب کاربری خود شوید.',
      };
    }

    const lines = raw.stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    let state: VpnConnectionState = 'unknown';
    let unverifiedTunnel = false;
    let locationRaw = '';
    let city = '';
    let nickname = '';
    let protocol = '';
    let port: number | null = null;
    let assignedIp = '';
    let publicIp = '';
    let firewallState = '';
    let dataUsage = '';
    const networkDisruptionWarning =
      /disrupt|network\s+interference|no\s+internet|connectivity\s+issue|internet\s+connectivity|unable\s+to\s+verify/i.test(
        combined
      );

    // 1. Parse Connect state / Connection line (prioritize explicit connect state/connection over generic "Status: Logged in")
    const stateLine =
      lines.find((l) => /^(?:connect\s*state|connection)\s*:/i.test(l)) ??
      lines.find(
        (l) =>
          /^(?:status|state)\s*:/i.test(l) &&
          /(connected|disconnected|connecting|disconnecting)/i.test(l)
      ) ??
      lines.find((l) => /(\*?\s*connected|disconnected|connecting|disconnecting)/i.test(l)) ??
      '';

    const stateValue = stateLine.includes(':')
      ? stateLine.slice(stateLine.indexOf(':') + 1).trim()
      : stateLine.trim();

    if (/disconnecting/i.test(stateValue)) {
      state = 'disconnecting';
    } else if (/disconnected/i.test(stateValue)) {
      state = 'disconnected';
    } else if (/connecting/i.test(stateValue)) {
      state = 'connecting';
    } else if (
      /^\*\s*connected\b/i.test(stateValue) ||
      /\*connected\b/i.test(stateValue) ||
      /\(checking\s+the\s+connection\.*\)/i.test(stateValue)
    ) {
      state = 'connected_unverified';
      unverifiedTunnel = true;
    } else if (/\bconnected\b/i.test(stateValue)) {
      state = 'connected';
    }

    const isVpnConnectedState = state === 'connected' || state === 'connected_unverified';
    const isActiveOrConnecting = isVpnConnectedState || state === 'connecting';

    if (isActiveOrConnecting) {
      const inlineLocMatch = stateValue.match(/(?:^|\s|\*)connected\b\s*(?::|-|\bto\b)?\s*(.+)$/i);
      if (inlineLocMatch && inlineLocMatch[1]) {
        const candidateLoc = inlineLocMatch[1]
          .replace(/\(checking\s+the\s+connection\.*\)/gi, '')
          .replace(/\(network\s+interference\s+detected\)/gi, '')
          .replace(/^[-:\s]+/, '')
          .trim();
        if (candidateLoc && !/^(on|off|yes|no)$/i.test(candidateLoc)) {
          locationRaw = candidateLoc;
        }
      }
    }

    // 2. Parse remaining structured lines
    for (const line of lines) {
      const locLine = line.match(/^(?:location|server|city)\s*:\s*(.+)$/i);
      if (isActiveOrConnecting && locLine && locLine[1] && !locationRaw) {
        locationRaw = locLine[1].trim();
      }

      const protoLine = line.match(/^(?:protocol|connection\s*mode|tunnel)\s*:\s*(.+)$/i);
      if (protoLine && protoLine[1]) {
        const val = protoLine[1].trim();
        const combinedProtoPort = val.match(
          /\b(wireguard|ikev2|wstunnel|stealth|udp|tcp)\b(?:\s*(?::|\/|\(|\bport\b\s*)\s*(\d{1,5})\b\)?)?/i
        );
        if (combinedProtoPort) {
          protocol = combinedProtoPort[1].toLowerCase();
          if (combinedProtoPort[2]) {
            const p = Number.parseInt(combinedProtoPort[2], 10);
            if (p >= 1 && p <= 65535) port = p;
          }
        } else if (!protocol) {
          protocol = val;
        }
      }

      const portLine = line.match(/^port\s*[:\s]\s*(\d{1,5})\b/i);
      if (portLine && portLine[1]) {
        const p = Number.parseInt(portLine[1], 10);
        if (p >= 1 && p <= 65535) port = p;
      }

      // Windscribe v2.20+ may print "IP: 1.2.3.4 (public)" when disconnected and "IP: 203.0.113.5 (VPN)" when connected
      const isPublicIpMarker =
        /\((?:public|real|original)\)|\b(?:public|real|original)\s*ip\b/i.test(line);
      const ipMatch = line.match(
        /^(?:ip|vpn\s*ip|assigned\s*ip|tunnel\s*ip|external\s*ip)\s*:\s*([0-9]{1,3}(?:\.[0-9]{1,3}){3})\b/i
      );
      if (isPublicIpMarker && ipMatch && ipMatch[1] && isValidIpv4(ipMatch[1])) {
        publicIp = ipMatch[1].trim();
      } else if (isVpnConnectedState && !isPublicIpMarker) {
        if (ipMatch && ipMatch[1] && isValidIpv4(ipMatch[1])) {
          assignedIp = ipMatch[1].trim();
        } else if (!assignedIp && /\bip\b/i.test(line)) {
          const fallbackIp = line.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
          if (fallbackIp && isValidIpv4(fallbackIp[1])) {
            assignedIp = fallbackIp[1];
          }
        }
      }

      const fwLine = line.match(/^firewall(?:\s*state)?\s*:\s*(.+)$/i);
      if (fwLine && fwLine[1]) {
        firewallState = fwLine[1].trim();
      }

      const dataLine = line.match(/^(?:data(?:\s*usage|\s*transferred|\s*used|\s*left)?|bandwidth)\s*:\s*(.+)$/i);
      if (dataLine && dataLine[1]) {
        dataUsage = dataLine[1].trim();
      }
    }

    if (locationRaw) {
      const cleanedLoc = locationRaw.replace(/^\[.*?\]\s*/, '').trim();
      if (cleanedLoc.includes(' - ')) {
        const parts = cleanedLoc
          .split(' - ')
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length >= 3) {
          city = parts[1];
          nickname = parts.slice(2).join(' - ');
        } else if (parts.length === 2) {
          city = parts[0];
          nickname = parts[1];
        } else {
          city = cleanedLoc;
        }
      } else {
        const parenMatch = cleanedLoc.match(/^(.+?)\s*\((.+?)\)$/);
        if (parenMatch) {
          city = parenMatch[1].trim();
          nickname = parenMatch[2].trim();
        } else {
          city = cleanedLoc;
        }
      }
    }

    const issue =
      raw.timedOut || (raw.exitCode !== 0 && state === 'unknown') ? 'error' : 'none';
    const issueMessageFa =
      issue === 'error'
        ? raw.timedOut
          ? 'پاسخ‌گویی windscribe-cli.exe بیش از حد طول کشید.'
          : `خطا در خواندن وضعیت Windscribe CLI: ${raw.stderr.trim() || `کد خروجی ${raw.exitCode}`}`
        : '';

    return {
      cliInstalled: true,
      cliPath: raw.cliPath,
      loggedIn: true,
      state,
      locationRaw,
      city,
      nickname,
      protocol,
      port,
      assignedIp,
      publicIp: publicIp || undefined,
      firewallState,
      dataUsage,
      unverifiedTunnel,
      networkDisruptionWarning,
      rawOutput: combined,
      checkedAt,
      issue,
      issueMessageFa,
    };
  }

  private stripLocationMarkers(text: string): string {
    return text
      .replace(/^\*+\s*/g, '')
      .replace(
        /\[pro\]|\(pro\)|\(disabled\)|\[disabled\]|\(10\s*gbps\)|\[10\s*gbps\]|\(10g\)|\[10g\]/gi,
        ''
      )
      .replace(/\*+$/g, '')
      .trim();
  }

  public async getStatus(options?: { quietLog?: boolean; overridePath?: string }): Promise<WindscribeStatus> {
    const raw = await this.runCommand(['status'], {
      timeoutMs: 8000,
      quietLog: options?.quietLog,
      overridePath: options?.overridePath,
    });
    const parsed = this.parseStatusOutput(raw);
    if (!options?.overridePath) {
      this.lastStatus = parsed;
    }
    return parsed;
  }

  public async testCliConnection(overridePath?: string): Promise<CliTestResult> {
    const resolved = await this.resolveCliPath(overridePath);
    const status = await this.getStatus({ overridePath });

    if (!status.cliInstalled) {
      return {
        ok: false,
        resolvedPath: resolved || overridePath || status.cliPath,
        status,
        messageFa: status.issueMessageFa,
      };
    }

    if (!status.loggedIn) {
      return {
        ok: false,
        resolvedPath: status.cliPath,
        status,
        messageFa: status.issueMessageFa,
      };
    }

    if (status.issue !== 'none') {
      return {
        ok: false,
        resolvedPath: resolved || status.cliPath,
        status,
        messageFa: status.issueMessageFa,
      };
    }

    return {
      ok: true,
      resolvedPath: status.cliPath,
      status,
      messageFa: `اتصال به Windscribe CLI برقرار است (وضعیت فعلی: ${
        status.state === 'connected' || status.state === 'connected_unverified'
          ? `متصل به ${status.city || status.locationRaw}`
          : status.state === 'disconnected'
            ? 'قطع'
            : status.state
      }).`,
    };
  }

  public parseFavoritesOutput(rawOutput: string): WindscribeFavoriteLocation[] {
    const cleaned = stripAnsi(rawOutput).trim();
    if (!cleaned || /^no\s+locations/i.test(cleaned)) return [];

    const favorites: WindscribeFavoriteLocation[] = [];
    for (const rawLine of cleaned.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed || /^[-=_*#]+$/.test(trimmed)) continue;

      const ipMatch = trimmed.match(/\[(\d{1,3}(?:\.\d{1,3}){3})\]/);
      const pinnedIp = ipMatch && isValidIpv4(ipMatch[1]) ? ipMatch[1] : '';
      const withoutIp = this.stripLocationMarkers(trimmed.replace(/\[[^\]]*\]/g, '').trim());
      const parts = withoutIp
        .split(' - ')
        .map((p) => p.trim())
        .filter(Boolean);

      if (parts.length >= 3) {
        favorites.push({
          city: parts[1],
          nickname: parts.slice(2).join(' - '),
          pinnedIp,
          rawLine: trimmed,
        });
      } else if (parts.length === 2) {
        favorites.push({
          city: parts[0],
          nickname: parts[1],
          pinnedIp,
          rawLine: trimmed,
        });
      }
    }
    return favorites;
  }

  public parseStaticIpsOutput(rawOutput: string): WindscribeStaticIp[] {
    const cleaned = stripAnsi(rawOutput).trim();
    if (!cleaned || /^no\s+(locations|static)/i.test(cleaned)) return [];

    const result: WindscribeStaticIp[] = [];
    for (const rawLine of cleaned.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed || /^device\s+name\s*:/i.test(trimmed) || /^[-=_*#]+$/.test(trimmed)) continue;

      const cleanLine = this.stripLocationMarkers(trimmed);
      const match = cleanLine.match(/^(.+?)\s*-\s*(\d{1,3}(?:\.\d{1,3}){3})\b/);
      if (match && isValidIpv4(match[2])) {
        const label = match[1].trim();
        const segs = label.split(' - ').map((s) => s.trim()).filter(Boolean);
        const city = segs.length >= 2 ? segs[1] : label;
        const region = segs.length >= 2 ? segs[0] : '';
        const ip = match[2].trim();
        result.push({
          city,
          ip,
          country: classifyLocationCountry(region, city),
          rawLine: trimmed,
        });
      }
    }
    return result;
  }

  public parseLocationsOutput(
    rawOutput: string,
    extras?: {
      favorites?: WindscribeFavoriteLocation[];
      staticIps?: WindscribeStaticIp[];
    }
  ): LocationsResult {
    const fetchedAt = new Date().toISOString();
    const favorites = extras?.favorites ?? [];
    const staticIps = extras?.staticIps ?? [];
    const cleaned = stripAnsi(rawOutput).trim();

    if (!cleaned || /^no\s+locations/i.test(cleaned)) {
      const fallbackLocs = getFallbackWindscribeLocations();
      return {
        locations: fallbackLocs,
        cities: Array.from(new Set(fallbackLocs.map((l) => l.city))),
        staticIps,
        favorites,
        supported: false,
        isFallbackCatalog: true,
        warningMessageFa: OUTDATED_CLI_LOCATIONS_WARNING_FA,
        fetchedAt,
      };
    }

    const pinnedByNickname = new Map<string, string>();
    for (const fav of favorites) {
      if (fav.pinnedIp && fav.nickname) {
        pinnedByNickname.set(fav.nickname.toLowerCase(), fav.pinnedIp);
      }
    }

    const lines = cleaned.split('\n');
    const locations: WindscribeLocation[] = [];
    const seenIds = new Set<string>();
    let currentRegion = '';

    const pushLocation = (
      region: string,
      city: string,
      nickname: string,
      flags: { isProOnly: boolean; isDisabled: boolean; is10Gbps: boolean },
      rawLine: string
    ) => {
      if (
        !city ||
        /^best(\s+location)?$/i.test(city) ||
        /^best(\s+location)?$/i.test(region)
      ) {
        return;
      }
      const id = `${region}::${city}::${nickname}`.toLowerCase();
      if (seenIds.has(id)) return;
      seenIds.add(id);

      const pinnedIp = nickname ? pinnedByNickname.get(nickname.toLowerCase()) : undefined;
      locations.push({
        id,
        region,
        city,
        nickname,
        // Use exact datacenter nickname when present so each datacenter IP pool is individually selectable
        connectTarget: nickname || city,
        country: classifyLocationCountry(region, city),
        isProOnly: flags.isProOnly,
        isDisabled: flags.isDisabled,
        is10Gbps: flags.is10Gbps,
        pinnedIp,
        rawLine,
      });
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (/^[-=_*#]+$/.test(trimmed)) continue;

      const isProOnly =
        /^\*+\s+|\s\*+$|\*+$|\[pro\]|\(pro\)|\bpro\s+only\b/i.test(trimmed);
      const isDisabled = /\(disabled\)|\[disabled\]/i.test(trimmed);
      const is10Gbps = /\(10\s*gbps\)|\[10\s*gbps\]|\(10g\)|\[10g\]/i.test(trimmed);
      const lineNoMarkers = this.stripLocationMarkers(trimmed);

      if (
        !lineNoMarkers ||
        /^(region|country|location|city|nickname|status|best(\s+location)?|static\s+ips?)\b/i.test(
          lineNoMarkers
        )
      ) {
        continue;
      }

      // Pattern 1: Official Windscribe CLI v2 format "Region - City - Nickname"
      if (lineNoMarkers.includes(' - ')) {
        const parts = lineNoMarkers
          .split(' - ')
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length >= 3) {
          if (!/^best(\s+location)?$/i.test(parts[0])) {
            currentRegion = parts[0];
          }
          pushLocation(
            parts[0],
            parts[1],
            parts.slice(2).join(' - '),
            { isProOnly, isDisabled, is10Gbps },
            trimmed
          );
          continue;
        } else if (parts.length === 2) {
          pushLocation(
            currentRegion || parts[0],
            parts[0],
            parts[1],
            { isProOnly, isDisabled, is10Gbps },
            trimmed
          );
          continue;
        }
      }

      // Pattern 2: Tab or multi-space separated columns
      const cols = lineNoMarkers
        .split(/\t+|\s{2,}/)
        .map((c) => c.trim())
        .filter(Boolean);
      const isIndented = rawLine.startsWith(' ') || rawLine.startsWith('\t');
      if (cols.length >= 3) {
        if (!/^best(\s+location)?$/i.test(cols[0])) {
          currentRegion = cols[0];
        }
        pushLocation(
          cols[0],
          cols[1],
          cols.slice(2).join(' '),
          { isProOnly, isDisabled, is10Gbps },
          trimmed
        );
        continue;
      } else if (cols.length === 2 && isIndented) {
        pushLocation(
          currentRegion || 'Unknown',
          cols[0],
          cols[1],
          { isProOnly, isDisabled, is10Gbps },
          trimmed
        );
        continue;
      }

      if (!isIndented && cols.length === 1) {
        const regionCandidate = cols[0].replace(/:$/, '').trim();
        if (regionCandidate && !/^best(\s+location)?$/i.test(regionCandidate)) {
          currentRegion = regionCandidate;
        }
      }
    }

    const citySet = new Set<string>();
    for (const loc of locations) {
      if (loc.city) citySet.add(loc.city);
    }
    const cities = Array.from(citySet);

    if (cities.length === 0) {
      const fallbackLocs = getFallbackWindscribeLocations();
      return {
        locations: fallbackLocs,
        cities: Array.from(new Set(fallbackLocs.map((l) => l.city))),
        staticIps,
        favorites,
        supported: false,
        isFallbackCatalog: true,
        warningMessageFa: OUTDATED_CLI_LOCATIONS_WARNING_FA,
        fetchedAt,
      };
    }

    return {
      locations,
      cities,
      staticIps,
      favorites,
      supported: true,
      isFallbackCatalog: false,
      fetchedAt,
    };
  }

  public async getLocations(force = false): Promise<LocationsResult> {
    if (!force && this.cachedLocations && this.cachedLocations.supported && this.cachedLocations.locations.length > 0) {
      return this.cachedLocations;
    }

    const raw = await this.runCommand(['locations'], { timeoutMs: 12_000 });
    if (
      raw.spawnErrorCode === 'ENOENT' ||
      raw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED' ||
      raw.spawnErrorCode === 'WINDSCRIBE_UPDATING' ||
      raw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING'
    ) {
      this.lastStatus = this.parseStatusOutput(raw);
      const fallbackLocs = getFallbackWindscribeLocations();
      const warningMessageFa =
        raw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED'
          ? WINDSCRIBE_CORRUPTED_INSTALL_FA
          : raw.spawnErrorCode === 'WINDSCRIBE_UPDATING'
            ? WINDSCRIBE_UPDATING_FA
            : raw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING'
              ? WINDSCRIBE_NOT_RUNNING_FA
              : 'windscribe-cli.exe یافت نشد؛ لیست پایه ۵ کشور (آمریکا، آلمان، هلند، ژاپن، انگلیس) نمایش داده می‌شود.';
      return {
        locations: fallbackLocs,
        cities: Array.from(new Set(fallbackLocs.map((l) => l.city))),
        staticIps: [],
        favorites: [],
        supported: false,
        isFallbackCatalog: true,
        warningMessageFa,
        fetchedAt: new Date().toISOString(),
      };
    }

    const combined = `${raw.stdout}\n${raw.stderr}`.trim();
    if (NOT_LOGGED_IN_REGEX.test(combined)) {
      this.lastStatus = this.parseStatusOutput(raw);
      const fallbackLocs = getFallbackWindscribeLocations();
      return {
        locations: fallbackLocs,
        cities: Array.from(new Set(fallbackLocs.map((l) => l.city))),
        staticIps: [],
        favorites: [],
        supported: false,
        isFallbackCatalog: true,
        warningMessageFa:
          'وارد حساب Windscribe نشده‌اید؛ پس از ورود در Windscribe Desktop روی تازه‌سازی سرورها بزنید.',
        fetchedAt: new Date().toISOString(),
      };
    }

    if (raw.timedOut || raw.exitCode !== 0) {
      const fallbackLocs = getFallbackWindscribeLocations();
      return {
        locations: fallbackLocs,
        cities: Array.from(new Set(fallbackLocs.map((l) => l.city))),
        staticIps: [],
        favorites: [],
        supported: false,
        isFallbackCatalog: true,
        warningMessageFa: raw.timedOut
          ? 'دریافت لیست سرورها از Windscribe بیش از حد طول کشید (فعلاً لیست پایه نمایش داده می‌شود).'
          : OUTDATED_CLI_LOCATIONS_WARNING_FA,
        fetchedAt: new Date().toISOString(),
      };
    }

    // Only query fav & static subcommands if primary `locations` command returned actual output
    let favorites: WindscribeFavoriteLocation[] = [];
    let staticIps: WindscribeStaticIp[] = [];
    if (raw.stdout.trim().length > 0) {
      const [favRaw, staticRaw] = await Promise.all([
        this.runCommand(['locations', 'fav'], { timeoutMs: 8000, quietLog: true }),
        this.runCommand(['locations', 'static'], { timeoutMs: 8000, quietLog: true }),
      ]);
      favorites = favRaw.exitCode === 0 ? this.parseFavoritesOutput(favRaw.stdout) : [];
      staticIps = staticRaw.exitCode === 0 ? this.parseStaticIpsOutput(staticRaw.stdout) : [];
    }

    const parsed = this.parseLocationsOutput(raw.stdout, { favorites, staticIps });
    if (!parsed.supported) {
      this.diagnostics.log({
        source: 'cli',
        level: 'warn',
        title: 'لیست زنده سرورها از ترمینال قابل خواندن نبود — استفاده از کاتالوگ پایه',
        detail: parsed.warningMessageFa,
      });
      return parsed;
    }

    this.diagnostics.log({
      source: 'cli',
      level: 'success',
      title: `دریافت ${parsed.locations.length} دیتاسنتر زنده از Windscribe (${parsed.cities.length} شهر${staticIps.length ? `، ${staticIps.length} آی‌پی ثابت` : ''})`,
    });
    this.cachedLocations = parsed;
    return parsed;
  }

  public async getPorts(protocol: WindscribeProtocol): Promise<number[]> {
    const raw = await this.runCommand(['ports', protocol], { timeoutMs: 8000 });
    if (
      raw.spawnErrorCode === 'ENOENT' ||
      raw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED' ||
      raw.spawnErrorCode === 'WINDSCRIBE_UPDATING' ||
      raw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING'
    ) {
      this.lastStatus = this.parseStatusOutput(raw);
      return DEFAULT_PROTOCOL_PORTS[protocol] ?? [443];
    }
    if (raw.exitCode !== 0 || raw.timedOut) {
      return DEFAULT_PROTOCOL_PORTS[protocol] ?? [443];
    }

    const ports: number[] = [];
    for (const line of stripAnsi(raw.stdout).split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // Accept pure port tokens or comma/space-separated port lists; reject prose/version lines
      const cleanedLine = trimmed.replace(/^ports?(?:\s+for\s+\w+)?\s*:\s*/i, '').trim();
      if (!/^\d{1,5}(?:[\s,;|]+\d{1,5})*$/.test(cleanedLine)) continue;
      for (const tok of cleanedLine.split(/[\s,;|]+/)) {
        const p = Number.parseInt(tok, 10);
        if (p >= 1 && p <= 65535 && !ports.includes(p)) {
          ports.push(p);
        }
      }
    }

    if (ports.length === 0) {
      return DEFAULT_PROTOCOL_PORTS[protocol] ?? [443];
    }
    return ports;
  }

  public async disconnect(maxWaitMs = 5000): Promise<WindscribeStatus> {
    const discRaw = await this.runCommand(['disconnect'], { timeoutMs: 8000 });
    if (
      discRaw.spawnErrorCode === 'ENOENT' ||
      discRaw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED' ||
      discRaw.spawnErrorCode === 'WINDSCRIBE_UPDATING' ||
      discRaw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING'
    ) {
      const guardStatus = this.parseStatusOutput(discRaw);
      this.lastStatus = guardStatus;
      return guardStatus;
    }

    const deadline = Date.now() + maxWaitMs;
    let status = await this.getStatus({ quietLog: true });
    while (
      status.cliInstalled &&
      status.issue === 'none' &&
      status.state !== 'disconnected' &&
      Date.now() < deadline
    ) {
      await sleep(500);
      status = await this.getStatus({ quietLog: true });
    }
    return status;
  }

  /**
   * Ensures a clean Disconnected state without firing redundant `disconnect` CLI commands
   * when Windscribe is already disconnected, closed, updating, or corrupted.
   */
  public async ensureDisconnected(maxWaitMs = 6000): Promise<WindscribeStatus> {
    const current = await this.getStatus({ quietLog: true });
    if (!current.cliInstalled || current.issue !== 'none' || current.state === 'disconnected') {
      return current;
    }
    return this.disconnect(maxWaitMs);
  }

  private statusMatchesTarget(status: WindscribeStatus, targetLocation: string): boolean {
    const t = targetLocation.trim().toLowerCase();
    if (!t) return false;
    if (status.nickname && status.nickname.trim().toLowerCase() === t) return true;
    if (status.city && status.city.trim().toLowerCase() === t) return true;
    if (status.locationRaw && status.locationRaw.toLowerCase().includes(t)) return true;
    return false;
  }

  public async connect(
    targetLocation: string,
    protocol: WindscribeProtocol,
    port: number,
    options?: {
      timeoutMs?: number;
      shouldCancel?: () => boolean;
      isStatic?: boolean;
    }
  ): Promise<ConnectAttemptOutcome> {
    const timeoutMs = options?.timeoutMs ?? 14_000;
    const startedAt = Date.now();
    const protoArg = `${protocol}:${port}`;

    const preStatus = this.lastStatus;
    const wasAlreadyConnected =
      preStatus?.state === 'connected' || preStatus?.state === 'connected_unverified';
    let sawTransition = !wasAlreadyConnected;

    // Strictly pass args as an array: ['connect', '-n', ('static'), targetLocation, `${protocol}:${port}`]
    const cliArgs = options?.isStatic
      ? ['connect', '-n', 'static', targetLocation, protoArg]
      : ['connect', '-n', targetLocation, protoArg];

    let raw = await this.runCommand(cliArgs, {
      timeoutMs: Math.max(timeoutMs, 12_000),
    });

    let combined = `${raw.stdout}\n${raw.stderr}`.trim();

    // Compatibility fallback for older Windscribe CLI versions that do not accept `-n` (non-blocking)
    if (
      raw.exitCode !== 0 &&
      /(?:unknown|unrecognized|invalid)\s+(?:option|flag|argument)[^\n]*-n|unexpected\s+argument[^\n]*-n/i.test(
        combined
      )
    ) {
      const legacyArgs = options?.isStatic
        ? ['connect', 'static', targetLocation, protoArg]
        : ['connect', targetLocation, protoArg];
      this.diagnostics.log({
        source: 'cli',
        level: 'warn',
        title: 'نسخه قدیمی CLI از پرچم -n پشتیبانی نکرد؛ تلاش با دستور سازگار...',
        command: `windscribe-cli ${legacyArgs.join(' ')}`,
      });
      raw = await this.runCommand(legacyArgs, {
        timeoutMs: Math.max(timeoutMs, 14_000),
      });
      combined = `${raw.stdout}\n${raw.stderr}`.trim();
    }

    if (
      raw.spawnErrorCode === 'ENOENT' ||
      raw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED' ||
      raw.spawnErrorCode === 'WINDSCRIBE_UPDATING' ||
      raw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING'
    ) {
      const status = this.parseStatusOutput(raw);
      this.lastStatus = status;
      return {
        ok: false,
        proLocked: false,
        cancelled: false,
        timedOut: false,
        connectTimeMs: Date.now() - startedAt,
        status,
        errorFa: status.issueMessageFa,
      };
    }

    if (NOT_LOGGED_IN_REGEX.test(combined)) {
      const status = await this.getStatus({ quietLog: true });
      return {
        ok: false,
        proLocked: false,
        cancelled: false,
        timedOut: false,
        connectTimeMs: Date.now() - startedAt,
        status,
        errorFa: 'ابتدا در برنامه Windscribe Desktop وارد حساب کاربری خود شوید.',
      };
    }

    if (isProLockedMessage(combined)) {
      const status = await this.getStatus({ quietLog: true });
      return {
        ok: false,
        proLocked: true,
        cancelled: false,
        timedOut: false,
        connectTimeMs: Date.now() - startedAt,
        status,
        errorFa: `سرور ${targetLocation} نیازمند اشتراک Pro است و در اسکن‌های بعدی رد می‌شود.`,
      };
    }

    // Fast-fail immediately on definitive CLI validation/location/protocol errors
    if (
      raw.exitCode !== 0 &&
      /location\s+not\s+found|no\s+matching\s+location|invalid\s+(protocol|port|location|argument)|unknown\s+option|not\s+a\s+valid\s+(protocol|port)|firewall\s+is\s+blocking|cannot\s+connect\s+to\s+disabled/i.test(
        combined
      )
    ) {
      const status = await this.getStatus({ quietLog: true });
      return {
        ok: false,
        proLocked: false,
        cancelled: false,
        timedOut: false,
        connectTimeMs: Date.now() - startedAt,
        status,
        errorFa: `خطای Windscribe CLI برای ${targetLocation} (${protoArg}): ${combined}`,
      };
    }

    // Poll status every 850ms until Connected to target / definitive Drop/Fail / Timeout
    const deadline = startedAt + timeoutMs;
    let latestStatus = await this.getStatus({ quietLog: true });
    let sawConnecting = false;
    let consecutiveDisconnected = 0;

    while (Date.now() < deadline) {
      if (options?.shouldCancel?.()) {
        return {
          ok: false,
          proLocked: false,
          cancelled: true,
          timedOut: false,
          connectTimeMs: Date.now() - startedAt,
          status: latestStatus,
          errorFa: 'اتصال توسط کاربر متوقف شد.',
        };
      }

      if (
        latestStatus.issue === 'not_installed' ||
        latestStatus.issue === 'corrupted_install' ||
        latestStatus.issue === 'updating' ||
        latestStatus.issue === 'app_not_running'
      ) {
        return {
          ok: false,
          proLocked: false,
          cancelled: false,
          timedOut: false,
          connectTimeMs: Date.now() - startedAt,
          status: latestStatus,
          errorFa: latestStatus.issueMessageFa,
        };
      }

      if (latestStatus.state === 'connected' || latestStatus.state === 'connected_unverified') {
        // Require either a state transition (disconnected/connecting) OR matching the target city/nickname
        // so we never falsely report success when still attached to a previous server!
        if (sawTransition || this.statusMatchesTarget(latestStatus, targetLocation)) {
          if (!latestStatus.assignedIp && Date.now() + 450 < deadline) {
            await sleep(400);
            const refreshed = await this.getStatus({ quietLog: true });
            if (refreshed.state === 'connected' || refreshed.state === 'connected_unverified') {
              latestStatus = refreshed;
            }
          }
          return {
            ok: true,
            proLocked: false,
            cancelled: false,
            timedOut: false,
            connectTimeMs: Date.now() - startedAt,
            status: latestStatus,
          };
        }
      }

      if (isProLockedMessage(latestStatus.rawOutput)) {
        return {
          ok: false,
          proLocked: true,
          cancelled: false,
          timedOut: false,
          connectTimeMs: Date.now() - startedAt,
          status: latestStatus,
          errorFa: `سرور ${targetLocation} نیازمند اشتراک Pro است.`,
        };
      }

      const elapsed = Date.now() - startedAt;

      if (latestStatus.state === 'connecting' || latestStatus.state === 'disconnecting') {
        sawTransition = true;
        sawConnecting = true;
        consecutiveDisconnected = 0;
      } else if (latestStatus.state === 'disconnected') {
        sawTransition = true;
        consecutiveDisconnected += 1;

        if (raw.exitCode !== 0 && elapsed >= 2500) {
          return {
            ok: false,
            proLocked: false,
            cancelled: false,
            timedOut: false,
            connectTimeMs: elapsed,
            status: latestStatus,
            errorFa: combined || `اتصال به ${targetLocation} (${protoArg}) ناموفق بود.`,
          };
        }

        if (sawConnecting && consecutiveDisconnected >= 2 && elapsed >= 2500) {
          return {
            ok: false,
            proLocked: false,
            cancelled: false,
            timedOut: false,
            connectTimeMs: elapsed,
            status: latestStatus,
            errorFa: `اتصال به ${targetLocation} (${protoArg}) توسط سرور/شبکه قطع شد.`,
          };
        }

        if (!sawConnecting && consecutiveDisconnected >= 5 && elapsed >= 5500) {
          return {
            ok: false,
            proLocked: false,
            cancelled: false,
            timedOut: false,
            connectTimeMs: elapsed,
            status: latestStatus,
            errorFa: `درخواست اتصال به ${targetLocation} (${protoArg}) شروع نشد (احتمال مسدودی یا خطای لوکیشن).`,
          };
        }
      }

      await sleep(850);
      latestStatus = await this.getStatus({ quietLog: true });
    }

    if (
      (latestStatus.state === 'connected' || latestStatus.state === 'connected_unverified') &&
      (sawTransition || this.statusMatchesTarget(latestStatus, targetLocation))
    ) {
      return {
        ok: true,
        proLocked: false,
        cancelled: false,
        timedOut: false,
        connectTimeMs: Date.now() - startedAt,
        status: latestStatus,
      };
    }

    return {
      ok: false,
      proLocked: false,
      cancelled: false,
      timedOut: true,
      connectTimeMs: Date.now() - startedAt,
      status: latestStatus,
      errorFa: `زمان اتصال به ${targetLocation} (${protoArg}) به پایان رسید (${Math.round(timeoutMs / 1000)} ثانیه).`,
    };
  }

  public async rotateIp(): Promise<IpActionResult> {
    const raw = await this.runCommand(['ip', 'rotate'], {
      timeoutMs: 16_000,
      allowBusyRetry: false,
    });
    const combined = `${raw.stdout}\n${raw.stderr}`.trim();

    if (
      raw.spawnErrorCode === 'ENOENT' ||
      raw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED' ||
      raw.spawnErrorCode === 'WINDSCRIBE_UPDATING' ||
      raw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING'
    ) {
      const status = this.parseStatusOutput(raw);
      this.lastStatus = status;
      return {
        status: 'error',
        messageFa: status.issueMessageFa,
        rawOutput: combined,
      };
    }

    if (raw.exitCode === 2 || /already\s+in\s+progress|rotation\s+in\s+progress/i.test(combined)) {
      return {
        status: 'already_in_progress',
        messageFa: 'تعویض آی‌پی هم‌اکنون در حال انجام است؛ چند لحظه صبر کنید.',
        rawOutput: combined,
      };
    }

    if (
      isProLockedMessage(combined) ||
      /\b(?:free\s+user|only\s+for\s+pro|not\s+available\s+(?:for|on|to)\s+(?:free|your\s+plan))\b/i.test(
        combined
      )
    ) {
      return {
        status: 'pro_required',
        messageFa: 'تعویض آی‌پی برای حساب رایگان یا این لوکیشن در دسترس نیست (نیازمند اشتراک Pro).',
        rawOutput: combined,
      };
    }

    if (raw.exitCode !== 0) {
      return {
        status: 'error',
        messageFa: combined || 'تعویض آی‌پی ناموفق بود.',
        rawOutput: combined,
      };
    }

    await sleep(1400);
    const updatedStatus = await this.getStatus({ quietLog: true });
    return {
      status: 'ok',
      newIp: updatedStatus.assignedIp,
      messageFa: updatedStatus.assignedIp
        ? `آی‌پی با موفقیت به ${updatedStatus.assignedIp} تغییر کرد.`
        : 'درخواست تعویض آی‌پی با موفقیت اجرا شد.',
      rawOutput: combined,
    };
  }

  public async favoriteIp(): Promise<IpActionResult> {
    const raw = await this.runCommand(['ip', 'fav'], {
      timeoutMs: 10_000,
      allowBusyRetry: true,
    });
    const combined = `${raw.stdout}\n${raw.stderr}`.trim();

    if (
      raw.spawnErrorCode === 'ENOENT' ||
      raw.spawnErrorCode === 'WINDSCRIBE_CORRUPTED' ||
      raw.spawnErrorCode === 'WINDSCRIBE_UPDATING' ||
      raw.spawnErrorCode === 'WINDSCRIBE_NOT_RUNNING'
    ) {
      const status = this.parseStatusOutput(raw);
      this.lastStatus = status;
      return {
        status: 'error',
        messageFa: status.issueMessageFa,
        rawOutput: combined,
      };
    }

    if (raw.exitCode === 2 || /already\s+in\s+progress|rotation\s+in\s+progress/i.test(combined)) {
      return {
        status: 'already_in_progress',
        messageFa: 'تعویض آی‌پی در حال انجام است؛ چند ثانیه بعد دوباره ذخیره کنید.',
        rawOutput: combined,
      };
    }

    if (
      isProLockedMessage(combined) ||
      /\b(?:free\s+user|only\s+for\s+pro|not\s+available\s+(?:for|on|to)\s+(?:free|your\s+plan))\b/i.test(
        combined
      )
    ) {
      return {
        status: 'pro_required',
        messageFa: 'ذخیره آی‌پی ثابت (Favorite IP) در این نسخه/پلن در دسترس نیست.',
        rawOutput: combined,
      };
    }

    if (raw.exitCode !== 0) {
      return {
        status: 'error',
        messageFa: combined || 'ذخیره آی‌پی ناموفق بود.',
        rawOutput: combined,
      };
    }

    return {
      status: 'ok',
      messageFa: 'آی‌پی فعلی در علاقه‌مندی‌های Windscribe ذخیره شد.',
      rawOutput: combined,
    };
  }
}
