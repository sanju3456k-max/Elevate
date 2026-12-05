import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { APP_BRAND } from '../config/appBrand';
import { GENERATED_ELEVATE_APK_META } from '../config/institutesRegistry.generated';

const PRODUCTION_UPDATE_ORIGIN = 'https://labselevate.vercel.app';
const DEFAULT_APK_RELEASE_ORIGIN = 'https://github.com/sanju3456k-max/Elevate/releases/latest/download';

const rawOrigin = (
  ((import.meta as any).env?.VITE_APK_RELEASE_ORIGIN as string | undefined) ||
  DEFAULT_APK_RELEASE_ORIGIN
)
  .trim()
  .replace(/\/+$/, '');

export const APK_RELEASE_ORIGIN = rawOrigin.includes('labselevate.vercel.app')
  ? DEFAULT_APK_RELEASE_ORIGIN
  : rawOrigin;

/**
 * Resolves a relative APK path (e.g. `./elevate.apk`, `/elevate.apk`) to the
 * GitHub Releases download endpoint while preserving explicit external URLs.
 */
export function resolveApkDownloadUrl(rawUrl?: string, fallbackFilename = 'elevate.apk'): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return `${APK_RELEASE_ORIGIN}/${fallbackFilename}`;
  const vercelApkMatch = trimmed.match(/^https?:\/\/labselevate\.vercel\.app\/([^/?#]+\.apk)(?:[?#].*)?$/i);
  if (vercelApkMatch?.[1]) {
    return `${APK_RELEASE_ORIGIN}/${vercelApkMatch[1]}`;
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const cleanFile = trimmed.replace(/^\.?\//, '');
  return `${APK_RELEASE_ORIGIN}/${cleanFile}`;
}

export interface InstalledAppInfo {
  isNativeAndroid: boolean;
  packageName: string;
  appName: string;
  versionName: string;
  versionCode: number;
}

export interface RemoteReleaseEntry {
  packageName: string;
  appName: string;
  versionName: string;
  versionCode: number;
  apkUrl: string;
  sizeLabel?: string;
  updatedAt?: string;
  releaseNotes?: string;
}

export interface AppVersionManifest {
  primary: RemoteReleaseEntry;
  tenants?: Record<string, RemoteReleaseEntry>;
}

export interface AppUpdateCheckResult {
  status: 'update_available' | 'up_to_date' | 'error';
  installed: InstalledAppInfo;
  latest?: RemoteReleaseEntry;
  checkedAt: number;
  errorMessage?: string;
}

export interface ApkDownloadProgress {
  progress: number; // 0..100 or -1 when unknown total
  downloadedBytes: number;
  totalBytes: number;
  phase: 'downloading' | 'ready' | 'permission_required';
}

export const APP_UPDATE_STATUS_EVENT = 'elevate-app-update-status';

let cachedLatestUpdateResult: AppUpdateCheckResult | null = null;

export function getCachedUpdateCheckResult(): AppUpdateCheckResult | null {
  return cachedLatestUpdateResult;
}

function getPipBridge(): any {
  if (typeof window === 'undefined') return null;
  return (Capacitor as any).Plugins?.PipBridge || (window as any).Capacitor?.Plugins?.PipBridge || null;
}

/**
 * Compares dotted version strings like "1.2", "1.10.1".
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    String(v || '0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const n = parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const pa = clean(a);
  const pb = clean(b);
  const maxLen = Math.max(pa.length, pb.length);
  for (let i = 0; i < maxLen; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

/**
 * Determines whether remote release is strictly newer than the installed APK.
 */
export function isNewerRelease(installed: InstalledAppInfo, remote: RemoteReleaseEntry): boolean {
  if (remote.versionCode > 0 && installed.versionCode > 0 && remote.versionCode !== installed.versionCode) {
    return remote.versionCode > installed.versionCode;
  }
  return compareSemver(remote.versionName, installed.versionName) > 0;
}

/**
 * Reads the currently installed native Android version (via @capacitor/app) or Web build version.
 */
export async function getInstalledAppInfo(): Promise<InstalledAppInfo> {
  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const fallbackVersion = (GENERATED_ELEVATE_APK_META as any).apkVersion || '1.2';
  const fallbackCode = Number((GENERATED_ELEVATE_APK_META as any).apkVersionCode || 3);

  if (isNativeAndroid) {
    try {
      const info = await App.getInfo();
      const parsedCode = parseInt(String(info.build || ''), 10);
      return {
        isNativeAndroid: true,
        packageName: info.id || 'com.elevate.app',
        appName: info.name || APP_BRAND.name || 'Elevate',
        versionName: info.version || fallbackVersion,
        versionCode: Number.isFinite(parsedCode) && parsedCode > 0 ? parsedCode : fallbackCode,
      };
    } catch {
      // Fallback if Capacitor App.getInfo() unavailable
    }
  }

  return {
    isNativeAndroid,
    packageName: APP_BRAND.instituteId ? `com.elevate.${APP_BRAND.instituteId}` : 'com.elevate.app',
    appName: APP_BRAND.name || 'Elevate',
    versionName: fallbackVersion,
    versionCode: fallbackCode,
  };
}

/**
 * Checks production manifest (`app-version.json`) for any newer Android APK release.
 */
export async function checkForAppUpdate(): Promise<AppUpdateCheckResult> {
  const installed = await getInstalledAppInfo();
  const cacheBust = Date.now();
  const candidates = installed.isNativeAndroid
    ? [`${PRODUCTION_UPDATE_ORIGIN}/app-version.json?t=${cacheBust}`]
    : [`./app-version.json?t=${cacheBust}`, `${PRODUCTION_UPDATE_ORIGIN}/app-version.json?t=${cacheBust}`];

  let lastError = 'Unable to reach update server.';

  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) {
        lastError = `Update check returned HTTP ${res.status}.`;
        continue;
      }
      const manifest: AppVersionManifest = await res.json();
      const latest = manifest?.tenants?.[installed.packageName] || manifest?.primary;
      if (!latest || !latest.versionName) {
        lastError = 'Invalid release manifest received.';
        continue;
      }

      const updateAvailable = isNewerRelease(installed, latest);
      const result: AppUpdateCheckResult = {
        status: updateAvailable ? 'update_available' : 'up_to_date',
        installed,
        latest,
        checkedAt: Date.now(),
      };
      cachedLatestUpdateResult = result;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(APP_UPDATE_STATUS_EVENT, { detail: result }));
      }
      return result;
    } catch (err: any) {
      lastError =
        err?.name === 'AbortError'
          ? 'Update check timed out. Check your internet connection.'
          : err?.message || 'Network unavailable.';
    } finally {
      clearTimeout(timer);
    }
  }

  const errResult: AppUpdateCheckResult = {
    status: 'error',
    installed,
    checkedAt: Date.now(),
    errorMessage: lastError,
  };
  return errResult;
}

/**
 * Downloads the APK natively inside the Android app with progress callbacks
 * and launches the system Package Installer prompt.
 */
export async function downloadAndInstallAndroidUpdate(
  apkUrl: string,
  fileName: string,
  onProgress?: (progress: ApkDownloadProgress) => void
): Promise<{ success: boolean; status: 'installing' | 'permission_required' | 'browser_fallback' | 'error'; errorMessage?: string }> {
  const bridge = getPipBridge();

  // If native bridge is unavailable (e.g. mobile browser / old APK without downloadAndInstallApk), open APK URL cleanly
  if (!bridge || typeof bridge.downloadAndInstallApk !== 'function') {
    if (typeof window !== 'undefined') {
      window.open(apkUrl, '_blank', 'noopener,noreferrer');
    }
    return { success: true, status: 'browser_fallback' };
  }

  let listenerHandle: { remove: () => Promise<void> } | null = null;
  try {
    if (typeof bridge.addListener === 'function' && onProgress) {
      listenerHandle = await bridge.addListener('apkDownloadProgress', (evt: ApkDownloadProgress) => {
        onProgress(evt);
      });
    }

    const res = await bridge.downloadAndInstallApk({
      url: apkUrl,
      fileName: fileName || 'elevate-update.apk',
    });

    if (res?.status === 'permission_required') {
      return { success: false, status: 'permission_required' };
    }
    return { success: true, status: 'installing' };
  } catch (err: any) {
    return {
      success: false,
      status: 'error',
      errorMessage: err?.message || 'Failed to download or install update.',
    };
  } finally {
    if (listenerHandle && typeof listenerHandle.remove === 'function') {
      listenerHandle.remove().catch(() => {});
    }
  }
}

/**
 * Re-triggers Android Package Installer on an already-downloaded pending update APK.
 */
export async function retryPendingApkInstall(): Promise<{
  success: boolean;
  status: 'installing' | 'permission_required' | 'error';
  errorMessage?: string;
}> {
  const bridge = getPipBridge();
  if (!bridge || typeof bridge.retryPendingApkInstall !== 'function') {
    return { success: false, status: 'error', errorMessage: 'Native update installer unavailable.' };
  }
  try {
    const res = await bridge.retryPendingApkInstall();
    if (res?.status === 'permission_required') {
      return { success: false, status: 'permission_required' };
    }
    return { success: true, status: 'installing' };
  } catch (err: any) {
    return {
      success: false,
      status: 'error',
      errorMessage: err?.message || 'Failed to relaunch installer.',
    };
  }
}
