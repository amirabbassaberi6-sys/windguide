import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { AvailableUpdateInfo, UpdaterStatus } from '../../shared/types';
import { DiagnosticsService } from './diagnostics';
import { AtomicJsonStorage } from './storage';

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

/**
 * Compares two semantic version strings (e.g. "1.2.0" vs "1.1.0").
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a)
    .split('-')[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeVersion(b)
    .split('-')[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function extractSha256Digest(digest?: string): string | undefined {
  if (!digest) return undefined;
  const match = digest.trim().match(/^sha256:([a-f0-9]{64})$/i);
  return match ? match[1].toLowerCase() : undefined;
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
    } catch {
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
        : 'توکن آپدیت ذخیره شد',
    });
    return this.emit({
      hasSavedToken: true,
      needsTokenHint: false,
      messageFa: 'توکن دسترسی با امنیت ذخیره شد؛ اکنون می‌توانید «بررسی آپدیت» را بزنید.',
    });
  }

  public async checkForUpdates(): Promise<UpdaterStatus> {
    if (this.status.phase === 'downloading') {
      return this.getStatus();
    }

    const repo = this.storage.getSettings().updateRepo.trim();
    const token = this.getDecryptedToken();
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;

    this.emit({
      phase: 'checking',
      needsTokenHint: false,
      messageFa: 'در حال بررسی آخرین نسخه منتشرشده در گیت‌هاب...',
    });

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
          messageFa: msg,
        });
      }

      const data = (await res.json()) as GithubReleaseApi;
      const tagName = (data.tag_name ?? '').trim();
      const latestVersion = normalizeVersion(tagName);
      if (!latestVersion) {
        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          messageFa: 'پاسخ گیت‌هاب فاقد شماره نسخه معتبر بود.',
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
          updateInfo: null,
          downloadedFilePath: undefined,
          verifiedSha256: undefined,
          downloadProgress: undefined,
          messageFa: `شما از آخرین نسخه WindGuide (v${this.currentVersion}) استفاده می‌کنید.`,
        });
      }

      const selected = selectReleaseAsset(data.assets ?? [], this.installMode);
      if (!selected || !selected.asset.name || !selected.asset.url) {
        return this.emit({
          phase: 'error',
          checkedAt: new Date().toISOString(),
          messageFa: `نسخه جدید v${latestVersion} منتشر شده اما فایل اجرایی ویندوز (.exe) در آن یافت نشد.`,
        });
      }

      // Sanitize remote asset filename against any path traversal
      const safeAssetName = path.basename(selected.asset.name);
      const expectedSha256 = extractSha256Digest(selected.asset.digest);
      const updateInfo: AvailableUpdateInfo = {
        version: latestVersion,
        tagName,
        releaseName: (data.name || `WindGuide ${tagName}`).trim(),
        releaseNotes: (data.body || '').trim(),
        publishedAt: data.published_at || '',
        releaseUrl: data.html_url || `https://github.com/${repo}/releases/tag/${tagName}`,
        assetName: safeAssetName,
        assetSize: selected.asset.size ?? 0,
        assetApiUrl: selected.asset.url,
        assetDownloadUrl: selected.asset.browser_download_url || selected.asset.url,
        expectedSha256,
        isPortableAsset: selected.isPortableAsset,
      };

      // Check if this exact update file was already downloaded and passes SHA-256 verification
      const targetPath = path.join(this.userDataDir, 'updates', safeAssetName);
      if (fs.existsSync(targetPath)) {
        try {
          const stat = await fsp.stat(targetPath);
          const sizeMatches = updateInfo.assetSize === 0 || stat.size === updateInfo.assetSize;
          let shaOk = true;
          if (updateInfo.expectedSha256) {
            const actual = await computeFileSha256(targetPath);
            shaOk = actual === updateInfo.expectedSha256;
          }
          if (sizeMatches && shaOk) {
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
              verifiedSha256: Boolean(updateInfo.expectedSha256),
              downloadProgress: {
                percent: 100,
                downloadedBytes: stat.size,
                totalBytes: stat.size,
                speedBytesPerSec: 0,
              },
              messageFa: `نسخه جدید v${latestVersion} آماده نصب است.`,
            });
          }
        } catch {
          // ignore stale file error
        }
      }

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
        messageFa: `نسخه جدید v${latestVersion} آماده دانلود است.`,
      });
    } catch (err) {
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
        messageFa: msg,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  public async downloadUpdate(): Promise<UpdaterStatus> {
    const info = this.status.updateInfo;
    if (!info) {
      return this.emit({
        phase: 'error',
        messageFa: 'ابتدا گزینه «بررسی آپدیت» را بزنید.',
      });
    }
    if (this.status.phase === 'downloading') {
      return this.getStatus();
    }

    const updatesDir = path.join(this.userDataDir, 'updates');
    await fsp.mkdir(updatesDir, { recursive: true });
    const safeAssetName = path.basename(info.assetName);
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

    try {
      resetStallWatchdog();
      let response: Response;
      if (token) {
        // GitHub private asset download: request apiUrl with Accept: application/octet-stream + Bearer token,
        // then follow the 302 presigned URL WITHOUT the Authorization header.
        const initRes = await fetch(info.assetApiUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            Accept: 'application/octet-stream',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': `WindGuide/${this.currentVersion}`,
          },
          signal: controller.signal,
        });

        if (initRes.status >= 300 && initRes.status < 400) {
          const location = initRes.headers.get('location');
          if (!location) {
            throw new Error(`پاسخ ریدایرکت دانلود نامعتبر بود (HTTP ${initRes.status}).`);
          }
          response = await fetch(location, {
            method: 'GET',
            headers: {
              'User-Agent': `WindGuide/${this.currentVersion}`,
            },
            signal: controller.signal,
          });
        } else {
          response = initRes;
        }
      } else {
        response = await fetch(info.assetDownloadUrl, {
          method: 'GET',
          headers: {
            'User-Agent': `WindGuide/${this.currentVersion}`,
          },
          signal: controller.signal,
        });
      }

      if (!response.ok || !response.body) {
        throw new Error(`دانلود فایل با خطای HTTP ${response.status} مواجه شد.`);
      }

      const contentLenHeader = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
      const totalBytes = contentLenHeader > 0 ? contentLenHeader : info.assetSize;

      const hash = crypto.createHash('sha256');
      writeStream = fs.createWriteStream(partPath);
      const streamRef = writeStream;

      const reader = response.body.getReader();
      let downloadedBytes = 0;
      let lastEmitAt = 0;

      while (true) {
        resetStallWatchdog();
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        hash.update(buf);
        if (!streamRef.write(buf)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              streamRef.off('error', onError);
              resolve();
            };
            const onError = (streamErr: Error) => {
              streamRef.off('drain', onDrain);
              reject(streamErr);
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

      await new Promise<void>((resolve, reject) => {
        const onFinish = () => {
          streamRef.off('error', onError);
          resolve();
        };
        const onError = (streamErr: Error) => {
          streamRef.off('finish', onFinish);
          reject(streamErr);
        };
        streamRef.once('finish', onFinish);
        streamRef.once('error', onError);
        streamRef.end();
      });
      writeStream = null;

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

      // Windows-safe replace with retry backoff (handles Defender scan locks on fresh 85MB .exe)
      await fsp.unlink(finalPath).catch(() => undefined);
      const renameDelays = [100, 250, 500, 1000];
      let renameErr: unknown;
      for (let attempt = 0; attempt <= renameDelays.length; attempt++) {
        try {
          await fsp.rename(partPath, finalPath);
          renameErr = undefined;
          break;
        } catch (err) {
          renameErr = err;
          if (attempt < renameDelays.length) {
            await new Promise((r) => setTimeout(r, renameDelays[attempt]));
          }
        }
      }
      if (renameErr) {
        throw renameErr;
      }

      const durationMs = Date.now() - startedAt;
      this.diagnostics.log({
        source: 'system',
        level: 'success',
        title: `آپدیت v${info.version} با موفقیت دانلود شد${verifiedSha256 ? ' (SHA-256 تایید شد)' : ''}`,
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
          totalBytes: totalBytes || downloadedBytes,
          speedBytesPerSec: 0,
        },
        messageFa: `دانلود نسخه v${info.version} کامل شد${verifiedSha256 ? ' و صحت فایل (SHA-256) تایید گردید' : ''}. آماده نصب است.`,
      });
    } catch (err) {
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
    const filePath = this.status.downloadedFilePath;
    if (!filePath || !fs.existsSync(filePath)) {
      return {
        ok: false,
        messageFa: 'فایل دانلودشده آپدیت یافت نشد. لطفاً دوباره دانلود کنید.',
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

    try {
      if (this.installMode === 'portable' && this.portableExePath) {
        // Portable swap: write UTF-8 WITH BOM PowerShell helper (critical for Persian/Unicode paths on Win PowerShell 5.1)
        // Wait for BOTH current Electron PID and outer Portable SFX wrapper PPID before replacing the .exe.
        const scriptPath = path.join(this.userDataDir, 'updates', 'apply-portable-update.ps1');
        const escapePs = (s: string) => s.replace(/'/g, "''");
        const psScript = [
          `$targetPid = ${process.pid}`,
          `$parentPid = ${process.ppid || 0}`,
          `$sourceExe = '${escapePs(filePath)}'`,
          `$destExe = '${escapePs(this.portableExePath)}'`,
          'for ($i = 0; $i -lt 50; $i++) {',
          '  $p1 = Get-Process -Id $targetPid -ErrorAction SilentlyContinue',
          '  $p2 = if ($parentPid -gt 0) { Get-Process -Id $parentPid -ErrorAction SilentlyContinue } else { $null }',
          '  if (-not $p1 -and -not $p2) { break }',
          '  Start-Sleep -Milliseconds 400',
          '}',
          'Start-Sleep -Milliseconds 600',
          '$copied = $false',
          'for ($r = 0; $r -lt 20; $r++) {',
          '  try {',
          '    Copy-Item -LiteralPath $sourceExe -Destination $destExe -Force -ErrorAction Stop',
          '    $copied = $true',
          '    break',
          '  } catch {',
          '    Start-Sleep -Milliseconds 600',
          '  }',
          '}',
          'if ($copied) {',
          '  Remove-Item -LiteralPath $sourceExe -Force -ErrorAction SilentlyContinue',
          '  Start-Process -FilePath $destExe',
          '} else {',
          '  Start-Process -FilePath $sourceExe',
          '}',
        ].join('\r\n');

        // Prepend UTF-8 BOM (\uFEFF) so Windows PowerShell 5.1 parses Persian/Unicode folder paths properly
        await fsp.writeFile(scriptPath, `\uFEFF${psScript}`, 'utf-8');

        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
          { detached: true, stdio: 'ignore', windowsHide: true }
        );
        child.unref();
      } else {
        // NSIS Setup installer: launch detached and quit WindGuide so installer can overwrite cleanly
        const child = spawn(filePath, [], {
          detached: true,
          stdio: 'ignore',
        });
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
