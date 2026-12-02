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

export async function getDeviceNotificationPermission(): Promise<'granted' | 'denied' | 'default'> {
  if (isNativeAndroid()) {
    try {
      const pip = (Capacitor as any).Plugins?.PipBridge || (window as any).Capacitor?.Plugins?.PipBridge;
      if (pip) {
        if (typeof pip.checkNotificationPermission === 'function') {
          const res = await pip.checkNotificationPermission();
          const status = res?.granted ? 'granted' : 'denied';
          cachedNotificationPermission = status;
          secureStorage.setItem('elevate_native_notif_granted', status === 'granted' ? 'true' : 'denied');
          return status;
        }
        if (typeof pip.requestNotificationPermission === 'function') {
          const res = await pip.requestNotificationPermission();
          if (res && res.granted) {
            cachedNotificationPermission = 'granted';
            secureStorage.setItem('elevate_native_notif_granted', 'true');
            return 'granted';
          }
        }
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
  // 1. Android Native via Capacitor PipBridge
  if (isNativeAndroid()) {
    try {
      const pip = (Capacitor as any).Plugins?.PipBridge || (window as any).Capacitor?.Plugins?.PipBridge;
      if (pip && typeof pip.requestNotificationPermission === 'function') {
        const res = await pip.requestNotificationPermission();
        const granted = !!res?.granted;
        if (granted) {
          secureStorage.setItem('elevate_native_notif_granted', 'true');
          cachedNotificationPermission = 'granted';
        } else {
          secureStorage.setItem('elevate_native_notif_granted', 'denied');
          cachedNotificationPermission = 'denied';
        }
        return granted;
      }
    } catch (err) {
      console.warn('Native notification permission error:', err);
    }
    secureStorage.setItem('elevate_native_notif_granted', 'true');
    cachedNotificationPermission = 'granted';
    return true;
  }

  // 2. Web Browser standard Notification API
  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      if (Notification.permission === 'granted') {
        return true;
      }
      if (Notification.permission !== 'denied') {
        const permission = await Notification.requestPermission();
        return permission === 'granted';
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

