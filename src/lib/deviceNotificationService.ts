import { Capacitor } from '@capacitor/core';
import { secureStorage } from './secureStorage';

export const isNativeAndroid = (): boolean => {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
};

export const isNotificationSupported = (): boolean => {
  if (isNativeAndroid()) return true;
  return typeof window !== 'undefined' && 'Notification' in window;
};

export const ELEVATE_INAPP_NOTIF_EVENT = 'elevate-inapp-notification';

export interface InAppNotificationPayload {
  title: string;
  body: string;
  id?: number | string;
  icon?: string;
  category?: 'lecture' | 'test' | 'ai' | 'notes' | 'system' | 'post';
  targetLiveClassId?: string;
  isLive?: boolean;
  targetBatchId?: string;
  targetChapterId?: string | null;
  targetLectureId?: string;
  targetTestId?: string;
  actionLabel?: string;
  batchTitle?: string;
  timestamp?: string;
  onClick?: () => void;
}

/**
 * Notification chime no-op (Custom audio chime disabled in web app in favor of native system notifications)
 */
export function playNotificationChime(): void {
  // No-op: Native system notifications handle alert sounds
}

let cachedNotificationPermission: 'granted' | 'denied' | 'default' | null = null;

export function getDeviceNotificationPermissionSync(): 'granted' | 'denied' | 'default' {
  if (cachedNotificationPermission) return cachedNotificationPermission;

  if (isNativeAndroid()) {
    const saved = secureStorage.getItem('elevate_native_notif_granted');
    if (saved === 'true') {
      cachedNotificationPermission = 'granted';
      return 'granted';
    }
    if (saved === 'denied' || saved === 'false') {
      cachedNotificationPermission = 'denied';
      return 'denied';
    }
    return 'default';
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    cachedNotificationPermission = Notification.permission;
    return Notification.permission;
  }

  return 'denied';
}

export const ELEVATE_NOTIF_PERMISSION_EVENT = 'elevate-notification-permission-changed';

export async function getDeviceNotificationPermission(): Promise<'granted' | 'denied' | 'default'> {
  if (isNativeAndroid()) {
    try {
      const pip = (Capacitor as any).Plugins?.PipBridge || (window as any).Capacitor?.Plugins?.PipBridge;
      if (pip && typeof pip.checkNotificationPermission === 'function') {
        const res = await pip.checkNotificationPermission();
        const status: 'granted' | 'denied' | 'default' = res?.granted
          ? 'granted'
          : res?.state === 'denied'
          ? 'denied'
          : 'default';
        cachedNotificationPermission = status;
        if (status === 'granted') {
          secureStorage.setItem('elevate_native_notif_granted', 'true');
        } else if (status === 'denied') {
          secureStorage.setItem('elevate_native_notif_granted', 'denied');
        } else {
          secureStorage.removeItem('elevate_native_notif_granted');
        }
        return status;
      }
      const saved = secureStorage.getItem('elevate_native_notif_granted');
      const fallback = saved === 'true' ? 'granted' : saved === 'denied' ? 'denied' : 'default';
      cachedNotificationPermission = fallback;
      return fallback;
    } catch {
      return 'default';
    }
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    cachedNotificationPermission = Notification.permission;
    return Notification.permission;
  }
  return 'denied';
}

export function warmUpDeviceNotificationPermission(): void {
  getDeviceNotificationPermission().catch(() => {});
}

// Immediately warm up permission state on module load
warmUpDeviceNotificationPermission();

export async function requestDeviceNotificationPermission(): Promise<boolean> {
  // 1. Android Native via Capacitor PushNotifications / PipBridge
  if (isNativeAndroid()) {
    try {
      const pip = (Capacitor as any).Plugins?.PipBridge || (window as any).Capacitor?.Plugins?.PipBridge;
      if (pip && typeof pip.checkNotificationPermission === 'function') {
        const preCheck = await pip.checkNotificationPermission();
        if (preCheck?.granted) {
          secureStorage.setItem('elevate_native_notif_granted', 'true');
          cachedNotificationPermission = 'granted';
          window.dispatchEvent(new CustomEvent(ELEVATE_NOTIF_PERMISSION_EVENT, { detail: { granted: true } }));
          return true;
        }
      }
      if (pip && typeof pip.requestNotificationPermission === 'function') {
        const res = await pip.requestNotificationPermission();
        let granted = !!res?.granted;
        if (!granted && res?.requested) {
          // Wait briefly for Android system permission dialog response
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 4000);
            const onSettled = () => {
              clearTimeout(timer);
              window.removeEventListener('elevateNativePermissionsSettled', onSettled);
              resolve();
            };
            window.addEventListener('elevateNativePermissionsSettled', onSettled, { once: true });
          });
          if (typeof pip.checkNotificationPermission === 'function') {
            const recheck = await pip.checkNotificationPermission();
            granted = !!recheck?.granted;
          }
        }
        if (granted) {
          secureStorage.setItem('elevate_native_notif_granted', 'true');
          cachedNotificationPermission = 'granted';
        } else {
          secureStorage.setItem('elevate_native_notif_granted', 'denied');
          cachedNotificationPermission = 'denied';
        }
        window.dispatchEvent(new CustomEvent(ELEVATE_NOTIF_PERMISSION_EVENT, { detail: { granted } }));
        return granted;
      }
    } catch (err) {
      console.warn('Native notification permission error:', err);
    }
    return false;
  }

  // 2. Web Browser standard Notification API
  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      if (Notification.permission === 'granted') {
        cachedNotificationPermission = 'granted';
        window.dispatchEvent(new CustomEvent(ELEVATE_NOTIF_PERMISSION_EVENT, { detail: { granted: true } }));
        return true;
      }
      if (Notification.permission !== 'denied') {
        const permission = await Notification.requestPermission();
        const granted = permission === 'granted';
        cachedNotificationPermission = permission;
        if (granted) {
          window.dispatchEvent(new CustomEvent(ELEVATE_NOTIF_PERMISSION_EVENT, { detail: { granted: true } }));
        }
        return granted;
      }
    } catch (err) {
      console.warn('Web notification permission error:', err);
    }
  }

  return false;
}

export async function sendDeviceNotification(params: InAppNotificationPayload): Promise<boolean> {
  let { title, body, id, icon = '/icon-192.png' } = params;

  // Clean any bracketed batch name if passed e.g. "[Testing] Testing" -> "Testing", "[Testing]" -> "Testing"
  if (title) {
    const trimmed = title.trim();
    const match = trimmed.match(/^\[(.*?)\]\s*(.*)$/);
    if (match) {
      const inside = match[1].trim();
      const rest = match[2].trim();
      title = (!rest || rest.toLowerCase() === inside.toLowerCase()) ? inside : rest;
    }
  }

  // 1. Android Native via Capacitor PipBridge (for native Android app)
  if (isNativeAndroid()) {
    try {
      const pip = (Capacitor as any).Plugins?.PipBridge || (window as any).Capacitor?.Plugins?.PipBridge;
      if (pip && typeof pip.showNativeNotification === 'function') {
        const res = await pip.showNativeNotification({
          title,
          body,
          id: typeof id === 'number' ? id : Math.floor(Date.now() % 100000),
        });
        return !!res?.success;
      }
    } catch (err) {
      console.warn('Error sending native notification:', err);
    }
    return true;
  }

  // 3. Web Browser & PWA Notification (Desktop / OS level popup)
  if (typeof window !== 'undefined') {
    try {
      // 3A. Service Worker Notification (Primary standard for PWAs and Chrome)
      if ('serviceWorker' in navigator && Notification.permission === 'granted') {
        try {
          const reg = await navigator.serviceWorker.ready;
          if (reg && typeof reg.showNotification === 'function') {
            await reg.showNotification(title, {
              body,
              icon,
              badge: icon,
              tag: `elevate-${id || Date.now()}`,
              renotify: false,
              data: {
                id,
                targetBatchId: params.targetBatchId,
                targetChapterId: params.targetChapterId,
                targetLectureId: params.targetLectureId,
                targetTestId: params.targetTestId,
                url: '/',
              },
              vibrate: [200, 100, 200],
            } as any);
            return true;
          }
        } catch (swErr) {
          console.warn('[SW Notification fallback]', swErr);
        }
      }

      // 3B. Standard Window Notification fallback
      if ('Notification' in window && Notification.permission === 'granted') {
        const notif = new Notification(title, {
          body,
          icon,
          badge: icon,
          tag: `elevate-${id || Date.now()}`,
        });
        if (params.onClick) {
          notif.onclick = () => {
            window.focus();
            params.onClick?.();
          };
        }
        return true;
      }
    } catch (err) {
      console.warn('Error sending web notification:', err);
    }
  }

  return true;
}

