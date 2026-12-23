import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { AvailableUpdateInfo, UpdaterStatus } from '../../shared/types';
import { DiagnosticsService } from './diagnostics';
import { AtomicJsonStorage, GITHUB_REPO_REGEX } from './storage';

export interface TokenCipher {
  isAvailable: () => boolean;
  encrypt: (plain: string) => string;
  decrypt: (encoded: string) => string;
}

interface GithubReleaseAssetApi {
  name?: string;
  size?: number;
  url?: string;
  browser_download_url?: string;
  digest?: string;
  state?: string;
}

interface GithubReleaseApi {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GithubReleaseAssetApi[];
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

interface ParsedSemver {
  core: [number, number, number];
  prerelease: string[];
}

export function parseSemver(raw: string): ParsedSemver | null {
  const clean = normalizeVersion(raw);
  const match = clean.match(
    /^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/
  );
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease = match[4] ? match[4].split('.') : [];
  return { core: [major, minor, patch], prerelease };
}

/**
 * Compares two semantic version strings (e.g. "1.2.0" vs "1.1.0", "1.2.0-beta.1" < "1.2.0").
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new Error(`Invalid semantic version comparison: "${a}" vs "${b}"`);
  }
  for (let i = 0; i < 3; i++) {
    const diff = pa.core[i] - pb.core[i];
    if (diff !== 0) return diff;
  }
  const preA = pa.prerelease;
  const preB = pb.prerelease;
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;

  const len = Math.max(preA.length, preB.length);
  for (let i = 0; i < len; i++) {
    if (i >= preA.length) return -1;
    if (i >= preB.length) return 1;
    const idA = preA[i];
    const idB = preB[i];
    if (idA === idB) continue;
    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      const diff = Number(idA) - Number(idB);
      if (diff !== 0) return diff;
    } else if (numA) {
      return -1;
    } else if (numB) {
      return 1;
    } else {
      return idA < idB ? -1 : 1;
    }
  }
  return 0;
}

export function extractSha256Digest(digest?: string): string | undefined {
  if (!digest) return undefined;
  const match = digest.trim().match(/^sha256:([a-f0-9]{64})$/i);
  return match ? match[1].toLowerCase() : undefined;
}

function encodeGithubRepoPath(repo: string): string {
  return repo
    .trim()
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function parseValidatedHttpsUrl(rawUrl: string, requiredHostname?: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('آدرس دانلود آپدیت نامعتبر است.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('آدرس دانلود آپدیت باید از پروتکل امن HTTPS استفاده کند.');
  }
  if (requiredHostname && parsed.hostname.toLowerCase() !== requiredHostname.toLowerCase()) {
    throw new Error(`دامنه دانلود آپدیت غیرمجاز است (${parsed.hostname}).`);
  }
  return parsed;
}

export function selectReleaseAsset(
  assets: GithubReleaseAssetApi[],
  installMode: 'setup' | 'portable' | 'dev'
): { asset: GithubReleaseAssetApi; isPortableAsset: boolean } | null {
  const exeAssets = assets.filter(
    (a) => typeof a.name === 'string' && /\.exe$/i.test(a.name) && a.state !== 'starter'
  );
  if (exeAssets.length === 0) return null;

  const portable = exeAssets.find((a) => /portable/i.test(a.name ?? ''));
  const setup = exeAssets.find((a) => /(setup|nsis|installer)/i.test(a.name ?? ''));
  const nonPortable = exeAssets.find((a) => !/portable/i.test(a.name ?? ''));

  if (installMode === 'portable') {
    if (portable) return { asset: portable, isPortableAsset: true };
    return { asset: exeAssets[0], isPortableAsset: /portable/i.test(exeAssets[0].name ?? '') };
  }

  if (setup) return { asset: setup, isPortableAsset: false };
  if (nonPortable) return { asset: nonPortable, isPortableAsset: false };
  return { asset: exeAssets[0], isPortableAsset: /portable/i.test(exeAssets[0].name ?? '') };
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

type StatusListener = (status: UpdaterStatus) => void;

export class AppUpdaterService {
  private readonly diagnostics: DiagnosticsService;
  private readonly storage: AtomicJsonStorage;
  private readonly cipher: TokenCipher;
  private readonly userDataDir: string;
  private readonly currentVersion: string;
  private readonly installMode: 'setup' | 'portable' | 'dev';
  private readonly portableExePath: string;
  private readonly isPackaged: boolean;

  private readonly listeners = new Set<StatusListener>();
  private status: UpdaterStatus;
  private downloadAbort: AbortController | null = null;
  private checkSeq = 0;

  constructor(options: {
    diagnostics: DiagnosticsService;
    storage: AtomicJsonStorage;
    cipher: TokenCipher;
    userDataDir: string;
    currentVersion: string;
    isPackaged: boolean;
    portableExePath?: string;
  }) {
    this.diagnostics = options.diagnostics;
    this.storage = options.storage;
    this.cipher = options.cipher;
    this.userDataDir = options.userDataDir;
    this.currentVersion = normalizeVersion(options.currentVersion);
    this.isPackaged = options.isPackaged;
    this.portableExePath = (options.portableExePath ?? '').trim();

    if (!options.isPackaged) {
      this.installMode = 'dev';
    } else if (this.portableExePath) {
      this.installMode = 'portable';
    } else {
      this.installMode = 'setup';
    }

    this.status = {
      phase: 'idle',
      currentVersion: this.currentVersion,
      installMode: this.installMode,
      repo: this.storage.getSettings().updateRepo,
      hasSavedToken: Boolean(this.storage.getEncryptedGithubToken()),
      updateInfo: null,
    };
  }

  public getStatus(): UpdaterStatus {
    return {
      ...this.status,
      repo: this.storage.getSettings().updateRepo,
      hasSavedToken: Boolean(this.storage.getEncryptedGithubToken()),
    };
  }

  public clearStaleForRepoChange(): UpdaterStatus {
    this.checkSeq += 1;
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      this.downloadAbort = null;
    }
    return this.emit({
      phase: 'idle',
      updateInfo: null,
      downloadedFilePath: undefined,
      verifiedSha256: undefined,
      downloadProgress: undefined,
      needsTokenHint: false,
      messageFa: 'ریپوزیتوری آپدیت تغییر کرد؛ برای بررسی نسخه جدید روی «بررسی آپدیت» بزنید.',
    });
  }

  public subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(next: Partial<UpdaterStatus>): UpdaterStatus {
    this.status = {
      ...this.status,
      ...next,
      repo: this.storage.getSettings().updateRepo,
      hasSavedToken: Boolean(this.storage.getEncryptedGithubToken()),
    };
    for (const listener of this.listeners) {
      try {
        listener(this.status);
      } catch {
        // ignore listener failure
      }
    }
    return this.status;
  }

  private getDecryptedToken(): string | null {
    const encoded = this.storage.getEncryptedGithubToken();
    if (!encoded) return null;
    try {
      const plain = this.cipher.decrypt(encoded).trim();
      return plain || null;
    } catch (err) {
      this.diagnostics.log({
        source: 'system',
        level: 'warn',
        title: 'رمزگشایی توکن گیت‌هاب ناموفق بود',
        detail: (err as Error)?.message || 'لطفاً توکن را دوباره وارد کنید.',
      });
      return null;
    }
  }

  public async setToken(plainToken: string | null): Promise<UpdaterStatus> {
    const clean = (plainToken ?? '').trim();
    if (!clean) {
      await this.storage.setEncryptedGithubToken(undefined);
      this.diagnostics.log({
        source: 'system',
        level: 'info',
        title: 'توکن دسترسی آپدیت گیت‌هاب حذف شد',
      });
      return this.emit({
        hasSavedToken: false,
        needsTokenHint: false,
        messageFa: 'توکن دسترسی حذف شد.',
      });
    }

    const encoded = this.cipher.encrypt(clean);
    await this.storage.setEncryptedGithubToken(encoded);
    this.diagnostics.log({
      source: 'system',
      level: 'success',
      title: this.cipher.isAvailable()
        ? 'توکن آپدیت با رمزنگاری سیستم‌عامل (DPAPI) ذخیره شد'
        : 'توکن آپدیت با کدگذاری پایه ذخیره شد (DPAPI در دسترس نبود)',
    });
    return this.emit({
      hasSavedToken: true,
      needsTokenHint: false,
      messageFa: this.cipher.isAvailable()
        ? 'توکن دسترسی با امنیت ذخیره شد؛ اکنون می‌توانید «بررسی آپدیت» را بزنید.'
        : 'توکن ذخیره شد (هشدار: رمزنگاری سیستم‌عامل در دسترس نبود).',
    });
  }

  public async checkForUpdates(): Promise<UpdaterStatus> {
    if (this.status.phase === 'downloading' || this.status.phase === 'installing') {
      return this.getStatus();
    }

    const seq = ++this.checkSeq;
    const isStale = () =>
      seq !== this.checkSeq ||
      this.status.phase === 'downloading' ||
      this.status.phase === 'installing';

    const repo = this.storage.getSettings().updateRepo.trim();
    if (!GITHUB_REPO_REGEX.test(repo)) {
      return this.emit({
        phase: 'error',
        checkedAt: new Date().toISOString(),
        updateInfo: null,
        downloadedFilePath: undefined,
        verifiedSha256: undefined,
        downloadProgress: undefined,
        needsTokenHint: false,
        messageFa: 'فرمت نام ریپوزیتوری گیت‌هاب نامعتبر است (مثال: owner/repo).',
      });
    }

    const encodedRepo = encodeGithubRepoPath(repo);
    const token = this.getDecryptedToken();
    const apiUrl = `https://api.github.com/repos/${encodedRepo}/releases/latest`;

    this.emit({
      phase: 'checking',
      updateInfo: this.status.repo === repo ? this.status.updateInfo : null,
      downloadedFilePath: this.status.repo === repo ? this.status.downloadedFilePath : undefined,
      verifiedSha256: this.status.repo === repo ? this.status.verifiedSha256 : undefined,
      downloadProgress: undefined,
      needsTokenHint: false,
      messageFa: 'در حال بررسی آخرین نسخه منتشرشده در گیت‌هاب...',
    });

    const clearStaleFields = {
      updateInfo: null,
      downloadedFilePath: undefined,
      verifiedSha256: undefined,
      downloadProgress: undefined,
    };

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);

    try {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': `WindGuide/${this.currentVersion}`,
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch(apiUrl, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (isStale()) return this.getStatus();
      const durationMs = Date.now() - started;

      if (res.status === 404) {
        const msg = token
          ? `انتشار (Release) یا ریپوزیتوری ${repo} یافت نشد. نام ریپو و دسترسی توکن به Contents (Read-only) را بررسی کنید.`
          : `انتشار (Release) برای ریپوزیتوری ${repo} یافت نشد. نام ریپو را بررسی کنید (در صورت خصوصی بودن ریپو، توکن Read-only وارد نمایید).`;

        this.diagnostics.log({
          source: 'system',
          level: 'warn',
          title: 'عدم دسترسی به آخرین نسخه گیت‌هاب (HTTP 404)',
          command: `GET ${apiUrl}`,
          durationMs,
          detail: msg,
        });

        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          needsTokenHint: !token,
          messageFa: msg,
        });
      }

      if (res.status === 401 || res.status === 403) {
        const msg =
          res.status === 401
            ? 'توکن گیت‌هاب نامعتبر یا منقضی شده است. لطفاً توکن جدید وارد کنید.'
            : 'محدودیت نرخ (Rate Limit) یا عدم دسترسی به GitHub API. دقایقی بعد دوباره تلاش کنید یا توکن معتبر وارد نمایید.';

        this.diagnostics.log({
          source: 'system',
          level: 'warn',
          title: `خطای احراز هویت/دسترسی گیت‌هاب (HTTP ${res.status})`,
          command: `GET ${apiUrl}`,
          durationMs,
          detail: msg,
        });

        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          needsTokenHint: true,
          messageFa: msg,
        });
      }

      if (!res.ok) {
        const msg = `خطا در ارتباط با سرور گیت‌هاب (کد HTTP ${res.status}).`;
        this.diagnostics.log({
          source: 'system',
          level: 'error',
          title: 'خطا در بررسی آپدیت',
          command: `GET ${apiUrl}`,
          durationMs,
          detail: msg,
        });
        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          messageFa: msg,
        });
      }

      const data = (await res.json()) as GithubReleaseApi;
      if (isStale()) return this.getStatus();

      const tagName = (data.tag_name ?? '').trim();
      const latestVersion = normalizeVersion(tagName);
      if (!latestVersion || !parseSemver(latestVersion)) {
        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          messageFa: 'پاسخ گیت‌هاب فاقد شماره نسخه (SemVer) معتبر بود.',
        });
      }

      if (!parseSemver(this.currentVersion)) {
        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          messageFa: 'شماره نسخه فعلی برنامه نامعتبر است.',
        });
      }

      const cmp = compareSemver(latestVersion, this.currentVersion);
      if (cmp <= 0) {
        this.diagnostics.log({
          source: 'system',
          level: 'success',
          title: `برنامه به‌روز است (نسخه فعلی v${this.currentVersion}، آخرین نسخه v${latestVersion})`,
          command: `GET ${apiUrl}`,
          durationMs,
        });
        return this.emit({
          phase: 'up_to_date',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          messageFa: `شما از آخرین نسخه WindGuide (v${this.currentVersion}) استفاده می‌کنید.`,
        });
      }

      const selected = selectReleaseAsset(data.assets ?? [], this.installMode);
      if (!selected || !selected.asset.name || !selected.asset.url) {
        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          messageFa: `نسخه جدید v${latestVersion} منتشر شده اما فایل اجرایی ویندوز (.exe) در آن یافت نشد.`,
        });
      }

      // Sanitize remote asset filename against path traversal
      const safeAssetName = path.basename(selected.asset.name).trim();
      if (
        !safeAssetName ||
        safeAssetName === '.' ||
        safeAssetName === '..' ||
        !/\.exe$/i.test(safeAssetName)
      ) {
        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          ...clearStaleFields,
          messageFa: 'نام فایل انتشاریافته در گیت‌هاب نامعتبر است.',
        });
      }

      const validatedApiUrl = parseValidatedHttpsUrl(selected.asset.url, 'api.github.com').toString();
      const validatedDownloadUrl = parseValidatedHttpsUrl(
        selected.asset.browser_download_url || selected.asset.url
      ).toString();

      const assetSize =
        typeof selected.asset.size === 'number' &&
        Number.isFinite(selected.asset.size) &&
        selected.asset.size > 0
          ? Math.floor(selected.asset.size)
          : 0;

      const expectedSha256 = extractSha256Digest(selected.asset.digest);
      const releaseUrlRaw =
        data.html_url || `https://github.com/${encodedRepo}/releases/tag/${encodeURIComponent(tagName)}`;

      const updateInfo: AvailableUpdateInfo = {
        version: latestVersion,
        tagName,
        releaseName: (data.name || `WindGuide ${tagName}`).trim(),
        releaseNotes: (data.body || '').trim(),
        publishedAt: data.published_at || '',
        releaseUrl: releaseUrlRaw,
        assetName: safeAssetName,
        assetSize,
        assetApiUrl: validatedApiUrl,
        assetDownloadUrl: validatedDownloadUrl,
        expectedSha256,
        isPortableAsset: selected.isPortableAsset,
      };

      // Only reuse a cached file if BOTH positive asset size AND expected SHA-256 digest match!
      const targetPath = path.join(this.userDataDir, 'updates', safeAssetName);
      if (updateInfo.expectedSha256 && updateInfo.assetSize > 0 && fs.existsSync(targetPath)) {
        try {
          const stat = await fsp.stat(targetPath);
          if (isStale()) return this.getStatus();
          if (stat.isFile() && stat.size === updateInfo.assetSize) {
            const actual = await computeFileSha256(targetPath);
            if (isStale()) return this.getStatus();
            if (actual === updateInfo.expectedSha256) {
              this.diagnostics.log({
                source: 'system',
                level: 'success',
                title: `نسخه جدید v${latestVersion} از قبل دانلود و تایید شده است`,
                detail: targetPath,
              });
              return this.emit({
                phase: 'downloaded',
                checkedAt: new Date().toISOString(),
                updateInfo,
                downloadedFilePath: targetPath,
                verifiedSha256: true,
                downloadProgress: {
                  percent: 100,
                  downloadedBytes: stat.size,
                  totalBytes: stat.size,
                  speedBytesPerSec: 0,
                },
                messageFa: `نسخه جدید v${latestVersion} آماده نصب است.`,
              });
            }
          }
        } catch {
          // ignore stale file error
        }
      }

      if (isStale()) return this.getStatus();
      this.diagnostics.log({
        source: 'system',
        level: 'info',
        title: `نسخه جدید WindGuide v${latestVersion} در دسترس است (${updateInfo.assetName})`,
        command: `GET ${apiUrl}`,
        durationMs,
      });

      return this.emit({
        phase: 'available',
        checkedAt: new Date().toISOString(),
        updateInfo,
        downloadedFilePath: undefined,
        verifiedSha256: undefined,
        downloadProgress: undefined,
        messageFa: expectedSha256
          ? `نسخه جدید v${latestVersion} آماده دانلود است.`
          : `نسخه جدید v${latestVersion} یافت شد (فاقد امضای SHA-256 برای نصب خودکار).`,
      });
    } catch (err) {
      if (isStale()) return this.getStatus();
      const isAbort = (err as Error)?.name === 'AbortError';
      const msg = isAbort
        ? 'زمان بررسی آپدیت به پایان رسید. اتصال اینترنت یا VPN خود را بررسی کنید.'
        : `خطا در بررسی آپدیت: ${(err as Error).message}`;
      this.diagnostics.log({
        source: 'system',
        level: 'error',
        title: 'خطای شبکه هنگام بررسی آپدیت',
        command: `GET ${apiUrl}`,
        detail: msg,
      });
      return this.emit({
        phase: 'error',
        checkedAt: new Date().toISOString(),
        ...clearStaleFields,
        messageFa: msg,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchWithHttpsRedirects(
    initialUrl: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    requiredFirstHost?: string
  ): Promise<Response> {
    let currentUrl = parseValidatedHttpsUrl(initialUrl, requiredFirstHost);
    let currentHeaders: Record<string, string> = { ...headers };

    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: currentHeaders,
        signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!location) {
          throw new Error(`پاسخ ریدایرکت دانلود نامعتبر بود (HTTP ${res.status}).`);
        }
        const resolved = new URL(location, currentUrl);
        currentUrl = parseValidatedHttpsUrl(resolved.toString());
        // Strip Authorization header on redirect to presigned asset storage
        delete currentHeaders.Authorization;
        delete currentHeaders.Accept;
        delete currentHeaders['X-GitHub-Api-Version'];
        continue;
      }

      return res;
    }

    throw new Error('تعداد ریدایرکت‌های دانلود آپدیت بیش از حد مجاز بود.');
  }

  public async downloadUpdate(): Promise<UpdaterStatus> {
    const info = this.status.updateInfo;
    if (!info) {
      return this.emit({
        phase: 'error',
        messageFa: 'ابتدا گزینه «بررسی آپدیت» را بزنید.',
      });
    }
    if (this.status.phase === 'downloading' || this.status.phase === 'installing') {
      return this.getStatus();
    }

    // Invalidate any pending checkForUpdates result
    this.checkSeq += 1;

    const updatesDir = path.join(this.userDataDir, 'updates');
    const safeAssetName = path.basename(info.assetName).trim();
    if (!safeAssetName || safeAssetName === '.' || safeAssetName === '..' || !/\.exe$/i.test(safeAssetName)) {
      return this.emit({
        phase: 'error',
        messageFa: 'نام فایل آپدیت نامعتبر است.',
      });
    }

    const finalPath = path.join(updatesDir, safeAssetName);
    const partPath = `${finalPath}.${Date.now()}.part`;

    const controller = new AbortController();
    this.downloadAbort = controller;

    this.emit({
      phase: 'downloading',
      downloadedFilePath: undefined,
      verifiedSha256: undefined,
      downloadProgress: {
        percent: 0,
        downloadedBytes: 0,
        totalBytes: info.assetSize,
        speedBytesPerSec: 0,
      },
      messageFa: `در حال دانلود ${safeAssetName}...`,
    });

    const token = this.getDecryptedToken();
    const startedAt = Date.now();
    let stalledOut = false;
    let stallTimer: NodeJS.Timeout | null = null;
    const resetStallWatchdog = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        stalledOut = true;
        controller.abort();
      }, 45_000);
    };

    this.diagnostics.log({
      source: 'system',
      level: 'info',
      title: `شروع دانلود آپدیت v${info.version} (${safeAssetName})`,
      command: token ? `GET ${info.assetApiUrl} (Authenticated Asset)` : `GET ${info.assetDownloadUrl}`,
    });

    let writeStream: fs.WriteStream | null = null;
    let streamError: Error | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    try {
      await fsp.mkdir(updatesDir, { recursive: true });
      resetStallWatchdog();

      const response = token
        ? await this.fetchWithHttpsRedirects(
            info.assetApiUrl,
            {
              Accept: 'application/octet-stream',
              Authorization: `Bearer ${token}`,
              'X-GitHub-Api-Version': '2022-11-28',
              'User-Agent': `WindGuide/${this.currentVersion}`,
            },
            controller.signal,
            'api.github.com'
          )
        : await this.fetchWithHttpsRedirects(
            info.assetDownloadUrl,
            {
              'User-Agent': `WindGuide/${this.currentVersion}`,
            },
            controller.signal
          );

      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`دانلود فایل با خطای HTTP ${response.status} مواجه شد.`);
      }

      const contentLenRaw = response.headers.get('content-length');
      const contentLenHeader = contentLenRaw ? Number.parseInt(contentLenRaw, 10) : 0;
      const validContentLen = Number.isFinite(contentLenHeader) && contentLenHeader > 0 ? contentLenHeader : 0;
      const totalBytes = validContentLen || info.assetSize;

      const hash = crypto.createHash('sha256');
      writeStream = fs.createWriteStream(partPath);
      const streamRef = writeStream;
      streamRef.on('error', (err) => {
        streamError = err;
      });

      reader = response.body.getReader();
      let downloadedBytes = 0;
      let lastEmitAt = 0;

      while (true) {
        resetStallWatchdog();
        const { done, value } = await reader.read();
        if (done) break;
        if (streamError) throw streamError;
        if (!value || value.byteLength === 0) continue;

        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        hash.update(buf);
        if (!streamRef.write(buf)) {
          await new Promise<void>((resolve, reject) => {
            if (streamError) {
              reject(streamError);
              return;
            }
            const onDrain = () => {
              streamRef.off('error', onError);
              resolve();
            };
            const onError = (err: Error) => {
              streamRef.off('drain', onDrain);
              reject(err);
            };
            streamRef.once('drain', onDrain);
            streamRef.once('error', onError);
          });
        }

        downloadedBytes += buf.byteLength;
        const now = Date.now();
        if (now - lastEmitAt >= 180) {
          lastEmitAt = now;
          const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
          const speedBytesPerSec = Math.round(downloadedBytes / elapsedSec);
          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
          this.emit({
            phase: 'downloading',
            downloadProgress: {
              percent,
              downloadedBytes,
              totalBytes,
              speedBytesPerSec,
            },
          });
        }
      }

      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }

      if (streamError) throw streamError;

      await new Promise<void>((resolve, reject) => {
        const onFinish = () => {
          streamRef.off('error', onError);
          resolve();
        };
        const onError = (err: Error) => {
          streamRef.off('finish', onFinish);
          reject(err);
        };
        streamRef.once('finish', onFinish);
        streamRef.once('error', onError);
        streamRef.end();
      });
      writeStream = null;
      reader = null;

      if (validContentLen > 0 && downloadedBytes !== validContentLen) {
        throw new Error(
          `حجم فایل دانلودشده ناقص است (${downloadedBytes} از ${validContentLen} بایت).`
        );
      }

      if (info.assetSize <= 0 || downloadedBytes !== info.assetSize) {
        throw new Error(
          info.assetSize > 0
            ? `حجم فایل دانلودشده با گیت‌هاب مطابقت ندارد (${downloadedBytes} از ${info.assetSize} بایت).`
            : 'اندازه رسمی فایل آپدیت از گیت‌هاب نامشخص است؛ دانلود لغو شد.'
        );
      }

      // Cryptographic SHA-256 verification against GitHub asset digest
      const actualSha256 = hash.digest('hex').toLowerCase();
      let verifiedSha256 = false;
      if (info.expectedSha256) {
        if (actualSha256 !== info.expectedSha256) {
          await fsp.unlink(partPath).catch(() => undefined);
          throw new Error(
            'تطابق امنیتی SHA-256 فایل دانلودشده تایید نشد! فایل ناقص حذف شد؛ لطفاً دوباره دانلود کنید.'
          );
        }
        verifiedSha256 = true;
      }

      // Windows-safe atomic replace with retry backoff ONLY on lock errors (never unlink previous good file first)
      const renameDelays = [100, 250, 500, 1000];
      let renameErr: unknown;
      for (let attempt = 0; attempt <= renameDelays.length; attempt++) {
        try {
          await fsp.rename(partPath, finalPath);
          renameErr = undefined;
          break;
        } catch (err) {
          renameErr = err;
          const code = (err as NodeJS.ErrnoException)?.code;
          const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
          if (!retryable || attempt === renameDelays.length) {
            break;
          }
          await new Promise((r) => setTimeout(r, renameDelays[attempt]));
        }
      }
      if (renameErr) {
        throw renameErr;
      }

      const durationMs = Date.now() - startedAt;
      this.diagnostics.log({
        source: 'system',
        level: verifiedSha256 ? 'success' : 'warn',
        title: `آپدیت v${info.version} دانلود شد${verifiedSha256 ? ' (SHA-256 تایید شد)' : ' (بدون SHA-256 گیت‌هاب)'}`,
        durationMs,
        detail: `مسیر: ${finalPath}\nSHA-256: ${actualSha256}`,
      });

      return this.emit({
        phase: 'downloaded',
        downloadedFilePath: finalPath,
        verifiedSha256,
        downloadProgress: {
          percent: 100,
          downloadedBytes,
          totalBytes: info.assetSize,
          speedBytesPerSec: 0,
        },
        messageFa: verifiedSha256
          ? `دانلود نسخه v${info.version} کامل شد و صحت فایل (SHA-256) تایید گردید. آماده نصب است.`
          : `دانلود نسخه v${info.version} کامل شد اما فاقد امضای SHA-256 رسمی است؛ فقط به‌صورت دستی قابل بررسی است.`,
      });
    } catch (err) {
      controller.abort();
      if (reader) {
        await reader.cancel().catch(() => undefined);
      }
      if (writeStream) {
        try {
          writeStream.destroy();
        } catch {
          // ignore
        }
      }
      await fsp.unlink(partPath).catch(() => undefined);

      const isAbort = (err as Error)?.name === 'AbortError';
      if (isAbort && !stalledOut) {
        this.diagnostics.log({
          source: 'system',
          level: 'warn',
          title: 'دانلود آپدیت توسط کاربر متوقف شد',
        });
        return this.emit({
          phase: 'available',
          downloadProgress: undefined,
          messageFa: 'دانلود آپدیت لغو شد.',
        });
      }

      const msg = stalledOut
        ? 'دانلود آپدیت به دلیل توقف انتقال داده (۴۵ ثانیه بدون پاسخ) متوقف شد. اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.'
        : `خطا در دانلود آپدیت: ${(err as Error).message}`;
      this.diagnostics.log({
        source: 'system',
        level: 'error',
        title: 'دانلود آپدیت ناموفق بود',
        detail: msg,
      });
      return this.emit({
        phase: 'error',
        downloadProgress: undefined,
        messageFa: msg,
      });
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      if (this.downloadAbort === controller) {
        this.downloadAbort = null;
      }
    }
  }

  public cancelDownload(): UpdaterStatus {
    if (this.downloadAbort) {
      this.downloadAbort.abort();
    }
    return this.getStatus();
  }

  public async installDownloadedUpdate(callbacks: {
    onQuitForInstall: () => void;
    onRevealFile: (filePath: string) => void;
  }): Promise<{ ok: boolean; messageFa: string }> {
    if (this.status.phase === 'installing' || this.status.phase === 'downloading') {
      return {
        ok: false,
        messageFa: 'عملیات دانلود یا نصب آپدیت در حال انجام است.',
      };
    }

    const info = this.status.updateInfo;
    const filePath = this.status.downloadedFilePath;
    if (!info || !filePath || !fs.existsSync(filePath)) {
      return {
        ok: false,
        messageFa: 'فایل دانلودشده آپدیت یافت نشد. لطفاً دوباره دانلود کنید.',
      };
    }

    // Refuse auto-install if GitHub did not provide a SHA-256 digest
    if (!info.expectedSha256 || !this.status.verifiedSha256) {
      callbacks.onRevealFile(filePath);
      return {
        ok: false,
        messageFa:
          'به دلیل نبود امضای SHA-256 رسمی در انتشار گیت‌هاب، نصب خودکار انجام نشد. پوشه فایل برای بررسی دستی باز شد.',
      };
    }

    // Re-verify exact file size AND SHA-256 right before executing!
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile() || info.assetSize <= 0 || stat.size !== info.assetSize) {
        this.emit({
          phase: 'error',
          downloadedFilePath: undefined,
          verifiedSha256: false,
          messageFa: 'حجم فایل آپدیت تغییر کرده یا ناقص است؛ لطفاً دوباره دانلود کنید.',
        });
        return {
          ok: false,
          messageFa: 'حجم فایل آپدیت تغییر کرده یا ناقص است؛ لطفاً دوباره دانلود کنید.',
        };
      }
      const actualSha = await computeFileSha256(filePath);
      if (actualSha !== info.expectedSha256) {
        this.emit({
          phase: 'error',
          downloadedFilePath: undefined,
          verifiedSha256: false,
          messageFa: 'تاییدیه امنیتی SHA-256 فایل پیش از نصب رد شد! لطفاً دوباره دانلود کنید.',
        });
        return {
          ok: false,
          messageFa: 'تاییدیه امنیتی SHA-256 فایل پیش از نصب رد شد! لطفاً دوباره دانلود کنید.',
        };
      }
    } catch (err) {
      const msg = `خطا در بررسی نهایی فایل آپدیت: ${(err as Error).message}`;
      this.emit({ phase: 'error', messageFa: msg });
      return { ok: false, messageFa: msg };
    }

    // Prevent overwriting Portable exe with Setup installer or launching Portable as Setup
    if (this.installMode === 'portable' && !info.isPortableAsset) {
      callbacks.onRevealFile(filePath);
      return {
        ok: false,
        messageFa:
          'فایل دانلودشده نسخه نصبی (Setup) است و نمی‌تواند جایگزین نسخه پرتابل شود. پوشه فایل باز شد تا آن را دستی اجرا کنید.',
      };
    }
    if (this.installMode === 'setup' && info.isPortableAsset) {
      callbacks.onRevealFile(filePath);
      return {
        ok: false,
        messageFa:
          'فایل دانلودشده نسخه پرتابل است و جایگزین نسخه نصبی نمی‌شود. پوشه فایل باز شد.',
      };
    }

    if (process.platform !== 'win32' || !this.isPackaged) {
      callbacks.onRevealFile(filePath);
      return {
        ok: true,
        messageFa: 'پوشه فایل آپدیت باز شد (نصب خودکار در نسخه بسته‌بندی‌شده ویندوز ۱۱ اجرا می‌شود).',
      };
    }

    this.emit({
      phase: 'installing',
      messageFa: 'در حال اجرای نصب‌کننده و بستن نسخه فعلی WindGuide...',
    });

    const waitForSpawn = (child: ReturnType<typeof spawn>) =>
      new Promise<void>((resolve, reject) => {
        const onSpawn = () => {
          child.off('error', onError);
          resolve();
        };
        const onError = (err: Error) => {
          child.off('spawn', onSpawn);
          reject(err);
        };
        child.once('spawn', onSpawn);
        child.once('error', onError);
      });

    try {
      if (this.installMode === 'portable' && this.portableExePath) {
        // Portable swap: UTF-8 WITH BOM PowerShell helper + .new/.bak safe swap.
        // Wait for BOTH current Electron PID and outer Portable SFX wrapper PPID before replacing the .exe.
        const scriptPath = path.join(this.userDataDir, 'updates', 'apply-portable-update.ps1');
        const escapePs = (s: string) => s.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&');
        const psScript = [
          `$targetPid = ${process.pid}`,
          `$parentPid = ${process.ppid || 0}`,
          `$sourceExe = '${escapePs(filePath)}'`,
          `$destExe = '${escapePs(this.portableExePath)}'`,
          '$newExe = "$destExe.new"',
          '$bakExe = "$destExe.bak"',
          'for ($i = 0; $i -lt 50; $i++) {',
          '  $p1 = Get-Process -Id $targetPid -ErrorAction SilentlyContinue',
          '  $p2 = if ($parentPid -gt 0) { Get-Process -Id $parentPid -ErrorAction SilentlyContinue } else { $null }',
          '  if (-not $p1 -and -not $p2) { break }',
          '  Start-Sleep -Milliseconds 400',
          '}',
          'Start-Sleep -Milliseconds 600',
          '$swapped = $false',
          'for ($r = 0; $r -lt 20; $r++) {',
          '  try {',
          '    Copy-Item -LiteralPath $sourceExe -Destination $newExe -Force -ErrorAction Stop',
          '    if (Test-Path -LiteralPath $bakExe) { Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }',
          '    if (Test-Path -LiteralPath $destExe) { Move-Item -LiteralPath $destExe -Destination $bakExe -Force -ErrorAction Stop }',
          '    try {',
          '      Move-Item -LiteralPath $newExe -Destination $destExe -Force -ErrorAction Stop',
          '    } catch {',
          '      if (Test-Path -LiteralPath $bakExe) { Move-Item -LiteralPath $bakExe -Destination $destExe -Force -ErrorAction SilentlyContinue }',
          '      throw',
          '    }',
          '    $swapped = $true',
          '    break',
          '  } catch {',
          '    Start-Sleep -Milliseconds 600',
          '  }',
          '}',
          'if ($swapped) {',
          '  Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue',
          '  Remove-Item -LiteralPath $sourceExe -Force -ErrorAction SilentlyContinue',
          '  Start-Process -FilePath $destExe',
          '} else {',
          '  Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue',
          '  Start-Process -FilePath $sourceExe',
          '}',
        ].join('\r\n');

        // Prepend UTF-8 BOM (\uFEFF) so Windows PowerShell 5.1 parses Persian/Unicode folder paths properly
        await fsp.writeFile(scriptPath, `\uFEFF${psScript}`, 'utf-8');

        const psExe = path.join(
          process.env.SystemRoot || 'C:\\Windows',
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'powershell.exe'
        );
        const child = spawn(
          psExe,
          ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
          { detached: true, stdio: 'ignore', windowsHide: true }
        );
        await waitForSpawn(child);
        child.unref();
      } else {
        // NSIS Setup installer: launch detached and wait for 'spawn' before quitting WindGuide
        const child = spawn(filePath, [], {
          detached: true,
          stdio: 'ignore',
        });
        await waitForSpawn(child);
        child.unref();
      }

      this.diagnostics.log({
        source: 'system',
        level: 'success',
        title: `اجرای فرآیند نصب آپدیت (${this.installMode === 'portable' ? 'Portable' : 'NSIS Setup'})`,
        detail: filePath,
      });

      setTimeout(() => {
        callbacks.onQuitForInstall();
      }, 450);

      return {
        ok: true,
        messageFa: 'نصب آپدیت آغاز شد؛ برنامه برای تکمیل بروزرسانی بسته می‌شود.',
      };
    } catch (err) {
      const msg = `خطا در اجرای فایل نصب آپدیت: ${(err as Error).message}`;
      this.emit({ phase: 'error', messageFa: msg });
      return { ok: false, messageFa: msg };
    }
  }
}
