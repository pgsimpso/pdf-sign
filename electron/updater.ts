import { app, BrowserWindow, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { autoUpdater, type ProgressInfo, type UpdateInfo } from 'electron-updater';
import {
  compareSemver,
  isPrereleaseVersion,
  normalizeUpdateChannel,
  resolveUpdaterChannelConfig,
  type UpdateChannel,
} from './releaseTrack';
import {
  buildSafeGitHubReleaseUrl,
  hasConfiguredWindowsPublisher,
  isAllowedExternalReleaseUrl,
  validateCustomUpdateUrl,
} from './security';

export type { UpdateChannel };

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'unsupported';

export interface UpdateState {
  phase: UpdatePhase;
  channel: UpdateChannel;
  currentVersion: string;
  currentIsPrerelease: boolean;
  latestVersion?: string;
  latestIsPrerelease?: boolean;
  isDowngrade?: boolean;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  percent?: number;
  transferredBytes?: number;
  totalBytes?: number;
  canAutoDownload: boolean;
  error?: string;
  lastCheckedAt?: string;
}

const DEFAULT_REPO_URL = 'https://github.com/pgsimpso/pdf-sign';

function readConfiguredReleaseBaseUrl(): string {
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
      repository?: string | { url?: string };
      homepage?: string;
    };
    const raw =
      typeof pkg.repository === 'string'
        ? pkg.repository
        : pkg.repository?.url || pkg.homepage || DEFAULT_REPO_URL;
    const cleaned = raw.replace(/^git\+/, '').replace(/\.git$/, '').replace(/\/+$/, '');
    if (cleaned.startsWith('https://github.com/')) return `${cleaned}/releases`;
  } catch {}
  return `${DEFAULT_REPO_URL}/releases`;
}

function normalizeReleaseNotes(notes: UpdateInfo['releaseNotes']): string | undefined {
  if (!notes) return undefined;
  if (typeof notes === 'string') {
    const stripped = notes.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return stripped ? stripped.slice(0, 400) : undefined;
  }
  if (Array.isArray(notes)) {
    const joined = notes
      .map((n) => (typeof n?.note === 'string' ? n.note : ''))
      .join(' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return joined ? joined.slice(0, 400) : undefined;
  }
  return undefined;
}

function hasVerifiedWindowsPublisher(): boolean {
  try {
    const appUpdatePath = path.join(process.resourcesPath || '', 'app-update.yml');
    const content = fs.readFileSync(appUpdatePath, 'utf-8');
    return hasConfiguredWindowsPublisher(content);
  } catch {
    return false;
  }
}

function isDevUpdaterEnabled(): boolean {
  return !app.isPackaged && process.env.YELLOWTAB_DEV_UPDATER === '1';
}

function supportsInPlaceAutoDownload(): boolean {
  const devEnabled = isDevUpdaterEnabled();
  if (!app.isPackaged && !devEnabled) return false;
  if (process.platform === 'win32') {
    return !process.env.PORTABLE_EXECUTABLE_DIR && (hasVerifiedWindowsPublisher() || devEnabled);
  }
  if (process.platform === 'linux') return Boolean(process.env.APPIMAGE);
  if (process.platform === 'darwin') return true;
  return false;
}

export class AppUpdaterController {
  private state: UpdateState;
  private getWindow: () => BrowserWindow | null;
  private isSilentCheck = false;
  private checkInFlight: Promise<UpdateState> | null = null;
  private releaseBaseUrl: string;
  private channel: UpdateChannel;

  constructor(getWindow: () => BrowserWindow | null, initialChannel?: UpdateChannel) {
    this.getWindow = getWindow;
    this.releaseBaseUrl = readConfiguredReleaseBaseUrl();
    const currentVersion = app.getVersion();
    this.channel = normalizeUpdateChannel(initialChannel, currentVersion);
    this.state = {
      phase: 'idle',
      channel: this.channel,
      currentVersion,
      currentIsPrerelease: isPrereleaseVersion(currentVersion),
      canAutoDownload: supportsInPlaceAutoDownload(),
      releaseUrl: this.defaultReleaseUrl(),
    };
    this.configure();
  }

  private defaultReleaseUrl(): string {
    return this.channel === 'beta' ? this.releaseBaseUrl : `${this.releaseBaseUrl}/latest`;
  }

  private applyChannelConfig() {
    const cfg = resolveUpdaterChannelConfig(this.channel, app.getVersion());
    // Note: electron-updater's `channel` setter forces `allowDowngrade = true`,
    // so `allowDowngrade` must always be applied AFTER `channel`.
    autoUpdater.channel = cfg.channel;
    autoUpdater.allowPrerelease = cfg.allowPrerelease;
    autoUpdater.allowDowngrade = cfg.allowDowngrade;
  }

  private configure() {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.disableWebInstaller = true;
    this.applyChannelConfig();

    if (isDevUpdaterEnabled()) {
      autoUpdater.forceDevUpdateConfig = true;
    }

    const customUrl = validateCustomUpdateUrl(process.env.YELLOWTAB_UPDATE_URL, app.isPackaged);
    if (customUrl) {
      autoUpdater.setFeedURL({ provider: 'generic', url: customUrl });
    }

    autoUpdater.on('checking-for-update', () => {
      if (!this.isSilentCheck) {
        this.updateState({ phase: 'checking', error: undefined });
      }
    });

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      const tag = info.version.startsWith('v') ? info.version : `v${info.version}`;
      this.updateState({
        phase: 'available',
        latestVersion: info.version,
        latestIsPrerelease: isPrereleaseVersion(info.version),
        isDowngrade: compareSemver(info.version, app.getVersion()) < 0,
        releaseName: info.releaseName || `Yellowtab ${tag}`,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes),
        releaseUrl: buildSafeGitHubReleaseUrl(this.releaseBaseUrl, info.version) ?? this.defaultReleaseUrl(),
        canAutoDownload: supportsInPlaceAutoDownload(),
        percent: undefined,
        error: undefined,
        lastCheckedAt: new Date().toISOString(),
      });
    });

    autoUpdater.on('update-not-available', (info: UpdateInfo) => {
      this.updateState({
        phase: this.isSilentCheck ? 'idle' : 'not-available',
        latestVersion: info.version,
        latestIsPrerelease: undefined,
        isDowngrade: false,
        error: undefined,
        lastCheckedAt: new Date().toISOString(),
      });
    });

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      this.updateState({
        phase: 'downloading',
        percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
        transferredBytes: progress.transferred,
        totalBytes: progress.total,
        error: undefined,
      });
    });

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      const tag = info.version.startsWith('v') ? info.version : `v${info.version}`;
      this.updateState({
        phase: 'downloaded',
        latestVersion: info.version,
        latestIsPrerelease: isPrereleaseVersion(info.version),
        isDowngrade: compareSemver(info.version, app.getVersion()) < 0,
        releaseName: info.releaseName || `Yellowtab ${tag}`,
        releaseUrl: buildSafeGitHubReleaseUrl(this.releaseBaseUrl, info.version) ?? this.defaultReleaseUrl(),
        percent: 100,
        error: undefined,
      });
    });

    autoUpdater.on('error', (err: Error) => {
      const msg = err?.message || 'Update check failed.';
      if (this.isSilentCheck) {
        // Never nag the user on startup when offline or before a first GitHub release exists.
        this.updateState({ phase: 'idle', error: undefined });
        return;
      }
      this.updateState({
        phase: 'error',
        error: msg,
        lastCheckedAt: new Date().toISOString(),
      });
    });
  }

  private updateState(patch: Partial<UpdateState>) {
    const currentVersion = app.getVersion();
    this.state = {
      ...this.state,
      ...patch,
      channel: this.channel,
      currentVersion,
      currentIsPrerelease: isPrereleaseVersion(currentVersion),
    };
    const win = this.getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('updater:state', this.state);
    }
  }

  getState(): UpdateState {
    return { ...this.state };
  }

  setChannel(nextChannel: UpdateChannel): UpdateState {
    const normalized = normalizeUpdateChannel(nextChannel, app.getVersion());
    if (normalized === this.channel) {
      return this.getState();
    }
    this.channel = normalized;
    this.applyChannelConfig();

    if (this.state.phase === 'downloading') {
      this.updateState({ channel: this.channel });
    } else {
      this.updateState({
        phase: 'idle',
        channel: this.channel,
        latestVersion: undefined,
        latestIsPrerelease: undefined,
        isDowngrade: false,
        releaseName: undefined,
        releaseNotes: undefined,
        releaseUrl: this.defaultReleaseUrl(),
        percent: undefined,
        transferredBytes: undefined,
        totalBytes: undefined,
        error: undefined,
      });
    }
    return this.getState();
  }

  async checkForUpdates(silent = false): Promise<UpdateState> {
    if (!app.isPackaged && !isDevUpdaterEnabled()) {
      if (!silent) {
        this.updateState({
          phase: 'unsupported',
          canAutoDownload: false,
          error: 'Auto-updates run in packaged builds. Install a release build to test updates.',
          lastCheckedAt: new Date().toISOString(),
        });
      }
      return this.getState();
    }

    if (this.state.phase === 'downloading' || this.state.phase === 'downloaded') {
      return this.getState();
    }

    if (this.checkInFlight) return this.checkInFlight;

    this.isSilentCheck = silent;
    this.applyChannelConfig();
    if (!silent) {
      this.updateState({ phase: 'checking', error: undefined });
    }

    this.checkInFlight = (async () => {
      try {
        await autoUpdater.checkForUpdates();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (silent) {
          this.updateState({ phase: 'idle', error: undefined });
        } else {
          this.updateState({
            phase: 'error',
            error: msg,
            lastCheckedAt: new Date().toISOString(),
          });
        }
      } finally {
        this.isSilentCheck = false;
        this.checkInFlight = null;
      }
      return this.getState();
    })();

    return this.checkInFlight;
  }

  async downloadUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (!supportsInPlaceAutoDownload()) {
      const targetUrl = this.state.releaseUrl || this.defaultReleaseUrl();
      await this.openExternalUrl(targetUrl);
      return { ok: true };
    }
    try {
      this.isSilentCheck = false;
      this.updateState({ phase: 'downloading', percent: 0, error: undefined });
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateState({ phase: 'error', error: msg });
      return { ok: false, error: msg };
    }
  }

  installUpdate(): void {
    if (this.state.phase === 'downloaded') {
      autoUpdater.quitAndInstall(true, true);
    }
  }

  async openExternalUrl(url: string): Promise<void> {
    if (isAllowedExternalReleaseUrl(url, this.releaseBaseUrl)) {
      await shell.openExternal(url);
    }
  }
}
