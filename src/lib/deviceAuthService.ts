import { doc, getDoc, setDoc, updateDoc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import { isMasterUser } from './masterAccount';
import { secureStorage } from './secureStorage';
import { setHardwareVaultKeySeed } from './vaultCrypto';
import type { User } from 'firebase/auth';

const DEVICE_ID_STORAGE_KEY = 'elevate_device_id_v1';
const SESSION_TOKEN_STORAGE_KEY = 'elevate_session_token_v1';
const VERIFIED_DEVICE_CACHE_KEY = 'elevate_device_verified_v1';

export function getVerifiedDeviceCache(uid: string): string | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = secureStorage.getItem(VERIFIED_DEVICE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.uid === uid && typeof parsed.deviceId === 'string') {
      return parsed.deviceId;
    }
  } catch {
    // Ignore malformed cache
  }
  return null;
}

export function setVerifiedDeviceCache(uid: string, deviceId: string): void {
  if (typeof window === 'undefined' || !uid || !deviceId) return;
  const payload = JSON.stringify({ uid, deviceId, ts: Date.now() });
  secureStorage.setItem(VERIFIED_DEVICE_CACHE_KEY, payload);
  try {
    window.localStorage.removeItem(VERIFIED_DEVICE_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearVerifiedDeviceCache(): void {
  if (typeof window === 'undefined') return;
  try {
    secureStorage.removeItem(VERIFIED_DEVICE_CACHE_KEY);
  } catch {}
  try {
    window.localStorage.removeItem(VERIFIED_DEVICE_CACHE_KEY);
  } catch {}
}

export interface DeviceSecurityProfile {
  hardwareDeviceId: string;
  deviceModel: string;
  brand?: string;
  osVersion: string;
  sdkInt?: number;
  cpuAbi?: string;
  appVersion?: string;
  isEmulator: boolean;
  isCloned: boolean;
  isRooted?: boolean;
  signatureValid: boolean;
  publicKeyB64: string;
  vaultKeySeedB64?: string;
}

export interface DeviceMetadata {
  id: string;
  label: string;
  os: string;
  browser: string;
  brand?: string;
  sdkInt?: number;
  cpuAbi?: string;
  appVersion?: string;
  hardwareKeyB64?: string;
  isNative?: boolean;
  isRooted?: boolean;
  screen?: string;
  hardwareConcurrency?: number;
  platform?: string;
  registeredAt?: string;
  lastActiveAt?: string;
}

export interface DeviceLockStatus {
  allowed: boolean;
  isMaster?: boolean;
  blockedReason?: 'device_mismatch' | 'emulator_blocked' | 'cloned_blocked' | 'tamper_blocked' | 'root_blocked';
  registeredDeviceLabel?: string;
  registeredDeviceAt?: string;
  currentDeviceLabel?: string;
  currentDeviceId?: string;
  userEmail?: string;
  userName?: string;
  sessionToken?: string;
}

/**
 * Returns or generates a persistent device UUID mirrored in secureStorage and localStorage.
 */
export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') {
    return 'dev_unknown_' + Math.random().toString(36).substring(2, 8);
  }
  let id = secureStorage.getItem(DEVICE_ID_STORAGE_KEY);
  if (!id) {
    try {
      id = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    } catch {
      id = null;
    }
  }
  if (!id) {
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
        : Math.random().toString(36).substring(2, 10);
    id = `dev_${Date.now()}_${rand}`;
  }
  secureStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
  try {
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
  } catch {
    // Ignore storage quota / private mode errors
  }
  return id;
}

export function getLocalSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  const fromSecure = secureStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
  if (fromSecure) return fromSecure;
  try {
    return window.sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function createAndStoreSessionToken(): string {
  const token =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `sess_${Date.now()}_${Math.random().toString(36).substring(2, 12)}`;
  if (typeof window !== 'undefined') {
    secureStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token);
    try {
      window.sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token);
    } catch {
      // Ignore storage errors
    }
  }
  return token;
}

/**
 * Detects device, OS, and browser to produce a human-friendly label.
 * e.g. "Chrome on Windows", "Safari on iPhone", "Edge on Android"
 */
export function getDeviceMetadata(): DeviceMetadata {
  const id = getOrCreateDeviceId();
  if (typeof navigator === 'undefined') {
    return { id, label: 'Unknown Device', os: 'Unknown', browser: 'Unknown' };
  }

  const ua = navigator.userAgent || '';
  let os = 'Unknown OS';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iPad|iPhone|iPod/.test(ua)) os = 'iOS';
  else if (/windows nt/i.test(ua)) os = 'Windows';
  else if (/macintosh|mac os x/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/edg/i.test(ua)) browser = 'Edge';
  else if (/chrome|crios/i.test(ua) && !/opr|opera/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua) && !/chrome/i.test(ua)) browser = 'Safari';
  else if (/opr|opera/i.test(ua)) browser = 'Opera';

  const screenStr =
    typeof window !== 'undefined' && window.screen
      ? `${window.screen.width}x${window.screen.height}`
      : undefined;
  const hardwareConcurrency =
    typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : undefined;
  const platform = navigator.platform || undefined;

  const label = `${browser} on ${os}`;
  return {
    id,
    label,
    os,
    browser,
    isNative: false,
    screen: screenStr,
    hardwareConcurrency,
    platform,
  };
}

/**
 * Resolves hardware-backed device security metadata on native Android via PipBridge,
 * falling back to Web/PWA metadata on browsers.
 */
export async function resolveDeviceSecurityMetadata(): Promise<{
  metadata: DeviceMetadata;
  securityProfile?: DeviceSecurityProfile;
}> {
  const fallback = getDeviceMetadata();
  if (typeof window === 'undefined') {
    return { metadata: fallback };
  }

  const cap = (window as any).Capacitor;
  const isNative = Boolean(cap?.isNativePlatform?.());
  const bridge = cap?.Plugins?.PipBridge;

  if (!isNative || !bridge || typeof bridge.getDeviceSecurityProfile !== 'function') {
    return { metadata: fallback };
  }

  try {
    const profile: DeviceSecurityProfile = await bridge.getDeviceSecurityProfile();
    if (profile && profile.vaultKeySeedB64) {
      setHardwareVaultKeySeed(profile.vaultKeySeedB64);
    }
    if (profile && profile.hardwareDeviceId) {
      const nativeId = `and_${profile.hardwareDeviceId}`;
      return {
        metadata: {
          id: nativeId,
          label: `${profile.deviceModel || 'Android Device'} (${profile.osVersion || 'Android'})`,
          os: profile.osVersion || 'Android',
          browser: 'Elevate Android App',
          brand: profile.brand || undefined,
          sdkInt: typeof profile.sdkInt === 'number' ? profile.sdkInt : undefined,
          cpuAbi: profile.cpuAbi || undefined,
          appVersion: profile.appVersion || undefined,
          hardwareKeyB64: profile.publicKeyB64 || undefined,
          isNative: true,
          isRooted: Boolean(profile.isRooted),
          screen: fallback.screen,
          hardwareConcurrency: fallback.hardwareConcurrency,
          platform: fallback.platform || 'Android',
        },
        securityProfile: profile,
      };
    }
  } catch (err) {
    console.warn('Native getDeviceSecurityProfile failed, falling back to web ID:', err);
  }

  return { metadata: fallback };
}

/**
 * Checks if the current device is authorized for this user account.
 * - Master Admin is ALWAYS allowed (bypass).
 * - Blocks emulators, cloned/virtual environments, and tampered APKs on native Android.
 * - First login on an account binds that device ID.
 * - Subsequent logins on different devices are BLOCKED.
 */
export interface EnforceDeviceLockOptions {
  prefetchedData?: Record<string, any> | null;
  isFreshLogin?: boolean;
}

function buildDeviceInfoPayload(currentDev: DeviceMetadata, now: string) {
  return {
    id: currentDev.id,
    label: currentDev.label,
    os: currentDev.os,
    browser: currentDev.browser,
    brand: currentDev.brand || null,
    sdkInt: currentDev.sdkInt || null,
    cpuAbi: currentDev.cpuAbi || null,
    appVersion: currentDev.appVersion || null,
    hardwareKeyB64: currentDev.hardwareKeyB64 || null,
    isNative: Boolean(currentDev.isNative),
    isRooted: Boolean(currentDev.isRooted),
    screen: currentDev.screen || null,
    hardwareConcurrency: currentDev.hardwareConcurrency || null,
    platform: currentDev.platform || null,
    updatedAt: now,
  };
}

export async function enforceDeviceLock(
  user: User,
  options?: EnforceDeviceLockOptions
): Promise<DeviceLockStatus> {
  if (!user || !user.uid) {
    return { allowed: true };
  }

  // Master Admin accounts are never locked to a single device
  if (isMasterUser(user)) {
    return { allowed: true, isMaster: true };
  }

  const { metadata: currentDev, securityProfile } = await resolveDeviceSecurityMetadata();

  if (securityProfile) {
    if (securityProfile.isEmulator) {
      return {
        allowed: false,
        blockedReason: 'emulator_blocked',
        currentDeviceLabel: currentDev.label,
        currentDeviceId: currentDev.id,
        userEmail: user.email || '',
        userName: user.displayName || user.email?.split('@')[0] || 'Student',
      };
    }
    if (securityProfile.isCloned) {
      return {
        allowed: false,
        blockedReason: 'cloned_blocked',
        currentDeviceLabel: currentDev.label,
        currentDeviceId: currentDev.id,
        userEmail: user.email || '',
        userName: user.displayName || user.email?.split('@')[0] || 'Student',
      };
    }
    if (!securityProfile.signatureValid) {
      return {
        allowed: false,
        blockedReason: 'tamper_blocked',
        currentDeviceLabel: currentDev.label,
        currentDeviceId: currentDev.id,
        userEmail: user.email || '',
        userName: user.displayName || user.email?.split('@')[0] || 'Student',
      };
    }
  }

  const userRef = doc(db, 'users', user.uid);

  try {
    let data: Record<string, any> | null;
    if (options && 'prefetchedData' in options) {
      data = options.prefetchedData ?? null;
    } else {
      const snap = await getDoc(userRef);
      data = snap.exists() ? snap.data() : null;
    }

    const registeredId = data?.registeredDeviceId;

    // Case 1: First-time device binding (or previous reset by admin)
    if (!registeredId) {
      const pendingResetDeviceId =
        typeof data?.pendingResetDeviceId === 'string' ? data.pendingResetDeviceId : null;
      const resetAtMs = data?.resetAt ? Date.parse(data.resetAt) : 0;
      const isRecentTargetedReset =
        Boolean(pendingResetDeviceId) &&
        pendingResetDeviceId !== currentDev.id &&
        Number.isFinite(resetAtMs) &&
        Date.now() - resetAtMs < 120_000;

      if (isRecentTargetedReset) {
        clearVerifiedDeviceCache();
        return {
          allowed: false,
          blockedReason: 'device_mismatch',
          registeredDeviceLabel: 'Approved New Device',
          registeredDeviceAt: data?.resetAt || '',
          currentDeviceLabel: currentDev.label,
          currentDeviceId: currentDev.id,
          userEmail: user.email || '',
          userName: user.displayName || user.email?.split('@')[0] || 'Student',
        };
      }

      const now = new Date().toISOString();
      const sessionToken = createAndStoreSessionToken();
      await setDoc(
        userRef,
        {
          registeredDeviceId: currentDev.id,
          registeredDeviceLabel: currentDev.label,
          registeredDeviceAt: now,
          lastActiveAt: now,
          activeSessionToken: sessionToken,
          pendingResetDeviceId: null,
          deviceInfo: buildDeviceInfoPayload(currentDev, now),
        },
        { merge: true }
      );
      setVerifiedDeviceCache(user.uid, currentDev.id);
      return {
        allowed: true,
        currentDeviceId: currentDev.id,
        currentDeviceLabel: currentDev.label,
        sessionToken,
      };
    }

    // Case 2: Matching registered device
    if (registeredId === currentDev.id) {
      setVerifiedDeviceCache(user.uid, currentDev.id);
      const existingToken = getLocalSessionToken();
      const cloudToken = typeof data?.activeSessionToken === 'string' ? data.activeSessionToken : '';
      const needsTokenWrite =
        Boolean(options?.isFreshLogin) || !existingToken || !cloudToken || existingToken !== cloudToken;

      if (needsTokenWrite) {
        const now = new Date().toISOString();
        const sessionToken = createAndStoreSessionToken();
        updateDoc(userRef, {
          registeredDeviceLabel: currentDev.label,
          lastActiveAt: now,
          activeSessionToken: sessionToken,
          deviceInfo: buildDeviceInfoPayload(currentDev, now),
        }).catch(() => {});
        return {
          allowed: true,
          currentDeviceId: currentDev.id,
          currentDeviceLabel: currentDev.label,
          sessionToken,
        };
      }

      return {
        allowed: true,
        currentDeviceId: currentDev.id,
        currentDeviceLabel: currentDev.label,
        sessionToken: existingToken || cloudToken,
      };
    }

    // Case 3: Device mismatch! Blocked!
    clearVerifiedDeviceCache();
    return {
      allowed: false,
      blockedReason: 'device_mismatch',
      registeredDeviceLabel: data?.registeredDeviceLabel || 'Another Device',
      registeredDeviceAt: data?.registeredDeviceAt || '',
      currentDeviceLabel: currentDev.label,
      currentDeviceId: currentDev.id,
      userEmail: user.email || '',
      userName: user.displayName || user.email?.split('@')[0] || 'Student',
    };
  } catch (err) {
    console.warn('Device lock verification failed, permitting fallback:', err);
    return { allowed: true };
  }
}

/**
 * Real-time single-session guard: forces logout if the admin resets the user's device lock
 * or if a newer login supersedes activeSessionToken.
 */
export function subscribeToSessionGuard(
  user: User,
  localSessionToken: string,
  onForceLogout: (reason: string) => void
): () => void {
  if (!user || !user.uid || isMasterUser(user)) {
    return () => {};
  }

  const userRef = doc(db, 'users', user.uid);
  return onSnapshot(
    userRef,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data?.registeredDeviceId === null) {
        onForceLogout('Your device lock was reset by Admin. Please sign in again to bind your device.');
        return;
      }
      if (
        localSessionToken &&
        typeof data?.activeSessionToken === 'string' &&
        data.activeSessionToken.length > 0 &&
        data.activeSessionToken !== localSessionToken
      ) {
        onForceLogout('You have been signed out because this account was opened in another session.');
      }
    },
    (err) => {
      console.warn('Session guard listener error:', err);
    }
  );
}

/**
 * Submits a device reset request to Admin.
 */
export async function submitDeviceResetRequest(
  user: User,
  reason: string = 'Device changed or upgraded'
): Promise<boolean> {
  if (!user || !user.uid) return false;
  try {
    const { metadata: currentDev } = await resolveDeviceSecurityMetadata();
    const reqRef = doc(db, 'device_reset_requests', user.uid);
    await setDoc(reqRef, {
      uid: user.uid,
      studentName: user.displayName || user.email?.split('@')[0] || 'Student',
      studentEmail: user.email || '',
      newDeviceLabel: currentDev.label,
      newDeviceId: currentDev.id,
      requestedAt: new Date().toISOString(),
      reason,
      status: 'pending',
    });
    return true;
  } catch (err) {
    console.error('Failed to submit device reset request:', err);
    return false;
  }
}

/**
 * Admin action: Resets device lock for a student so they can register their new device.
 */
export async function adminResetDeviceLock(studentUid: string, requestId?: string): Promise<boolean> {
  if (!studentUid && !requestId) return false;
  try {
    const targetRequestIds = Array.from(new Set([requestId, studentUid].filter(Boolean) as string[]));
    let pendingResetDeviceId: string | null = null;
    for (const reqId of targetRequestIds) {
      try {
        const reqSnap = await getDoc(doc(db, 'device_reset_requests', reqId));
        if (reqSnap.exists()) {
          const reqData = reqSnap.data();
          if (typeof reqData?.newDeviceId === 'string' && reqData.newDeviceId.trim().length > 0) {
            pendingResetDeviceId = reqData.newDeviceId.trim();
            break;
          }
        }
      } catch {
        // Ignore lookup error and proceed with reset
      }
    }

    if (studentUid) {
      const userRef = doc(db, 'users', studentUid);
      await setDoc(
        userRef,
        {
          registeredDeviceId: null,
          registeredDeviceLabel: null,
          registeredDeviceAt: null,
          activeSessionToken: null,
          pendingResetDeviceId,
          resetAt: new Date().toISOString(),
        },
        { merge: true }
      );
    }

    // Update the matching pending reset request document (whether keyed by requestId or studentUid)
    await Promise.all(
      targetRequestIds.map((reqId) =>
        setDoc(
          doc(db, 'device_reset_requests', reqId),
          {
            status: 'approved',
            approvedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {})
      )
    );

    return true;
  } catch (err) {
    console.error('Failed to reset student device lock:', err);
    return false;
  }
}

export interface StudentDeviceDetails {
  uid: string;
  isBound: boolean;
  registeredDeviceId: string | null;
  registeredDeviceLabel: string | null;
  registeredDeviceAt: string | null;
  lastActiveAt: string | null;
  resetAt: string | null;
  os: string | null;
  browser: string | null;
  brand: string | null;
  sdkInt: number | null;
  cpuAbi: string | null;
  appVersion: string | null;
  platform: string | null;
  screen: string | null;
  hardwareConcurrency: number | null;
  isNative: boolean;
  isRooted: boolean;
  hasHardwareKey: boolean;
}

/**
 * Fetches full device binding details for a student on demand (1 single Firestore read).
 */
export async function fetchStudentDeviceDetails(
  studentUid: string
): Promise<StudentDeviceDetails | null> {
  if (!studentUid || !db) return null;
  try {
    const snap = await getDoc(doc(db, 'users', studentUid));
    if (!snap.exists()) return null;
    const data = snap.data() || {};
    const info = (data.deviceInfo && typeof data.deviceInfo === 'object' ? data.deviceInfo : {}) as Record<string, any>;
    const registeredDeviceId =
      typeof data.registeredDeviceId === 'string' && data.registeredDeviceId.trim()
        ? data.registeredDeviceId
        : null;

    return {
      uid: studentUid,
      isBound: Boolean(registeredDeviceId),
      registeredDeviceId,
      registeredDeviceLabel:
        typeof data.registeredDeviceLabel === 'string'
          ? data.registeredDeviceLabel
          : typeof info.label === 'string'
            ? info.label
            : null,
      registeredDeviceAt: typeof data.registeredDeviceAt === 'string' ? data.registeredDeviceAt : null,
      lastActiveAt: typeof data.lastActiveAt === 'string' ? data.lastActiveAt : null,
      resetAt: typeof data.resetAt === 'string' ? data.resetAt : null,
      os: typeof info.os === 'string' ? info.os : null,
      browser: typeof info.browser === 'string' ? info.browser : null,
      brand: typeof info.brand === 'string' ? info.brand : null,
      sdkInt: typeof info.sdkInt === 'number' ? info.sdkInt : null,
      cpuAbi: typeof info.cpuAbi === 'string' ? info.cpuAbi : null,
      appVersion: typeof info.appVersion === 'string' ? info.appVersion : null,
      platform: typeof info.platform === 'string' ? info.platform : null,
      screen: typeof info.screen === 'string' ? info.screen : null,
      hardwareConcurrency:
        typeof info.hardwareConcurrency === 'number' ? info.hardwareConcurrency : null,
      isNative: Boolean(info.isNative),
      isRooted: Boolean(info.isRooted),
      hasHardwareKey: typeof info.hardwareKeyB64 === 'string' && info.hardwareKeyB64.length > 0,
    };
  } catch (err) {
    console.warn('Failed to fetch student device details:', err);
    return null;
  }
}
