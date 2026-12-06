import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { auth, app } from './firebase';
import { secureStorage } from './secureStorage';
import { ELEVATE_NOTIF_PERMISSION_EVENT } from './deviceNotificationService';
import { getLiveApiBaseUrl } from '../lms/liveApiConfig';

const PRODUCTION_API_ORIGIN = 'https://labselevate.vercel.app';
const FCM_TOKEN_STORAGE_KEY = 'elevate_fcm_device_token_v1';
const FCM_SUBSCRIBED_SIG_KEY = 'elevate_fcm_subscribed_sig_v1';
const FCM_WEB_TOKEN_STORAGE_KEY = 'elevate_fcm_web_token_v1';
const FCM_WEB_SUBSCRIBED_SIG_KEY = 'elevate_fcm_web_subscribed_sig_v1';

export const ELEVATE_FCM_CHANNEL_ID = 'elevate_updates';

let nativeListenersAttached = false;
let nativePushRegistered = false;
let nativeInitPromise: Promise<void> | null = null;
let latestNativeTopics: string[] = ['all_users'];
let latestNativeTapCallback: ((data: Record<string, any>) => void) | undefined;

let webListenersAttached = false;
let webPushRegistered = false;
let webInitPromise: Promise<void> | null = null;
let latestWebTopics: string[] = ['all_users'];
let latestWebTapCallback: ((data: Record<string, any>) => void) | undefined;
let cachedRuntimeWebVapidKey: string | null | undefined = undefined;

function getApiBase(): string {
  const workerBase = getLiveApiBaseUrl();
  if (workerBase) return workerBase;
  return Capacitor.isNativePlatform() ? PRODUCTION_API_ORIGIN : '';
}

function handleRetractPayload(tagId?: string, announcementId?: string): void {
  if (typeof window === 'undefined') return;
  const cleanTagId = String(tagId || '').trim();
  const cleanAnnId = String(announcementId || '').trim();
  if (cleanTagId) {
    recordSeenPopupTagId(cleanTagId);
    window.dispatchEvent(
      new CustomEvent('elevate-inapp-notification-dismiss', { detail: { id: cleanTagId } })
    );
  }
  if (cleanTagId || cleanAnnId) {
    window.dispatchEvent(
      new CustomEvent('elevate-announcement-retracted', {
        detail: { tagId: cleanTagId, announcementId: cleanAnnId },
      })
    );
  }
  if (Capacitor.isNativePlatform() && cleanTagId) {
    PushNotifications.getDeliveredNotifications()
      .then((res) => {
        const expectedTag = `elevate-${cleanTagId}`;
        const matches = (res?.notifications || []).filter(
          (n) =>
            n?.tag === expectedTag ||
            n?.data?.tagId === cleanTagId ||
            (cleanAnnId && n?.data?.announcementId === cleanAnnId)
        );
        if (matches.length > 0) {
          return PushNotifications.removeDeliveredNotifications({ notifications: matches });
        }
      })
      .catch(() => {});
  }
}

function recordSeenPopupTagId(tagId?: string): void {
  if (!tagId || typeof window === 'undefined') return;
  try {
    const raw = secureStorage.getItem('elevate_seen_popup_ids_v2');
    const arr: string[] = raw ? JSON.parse(raw) : [];
    const set = new Set<string>(Array.isArray(arr) ? arr : []);
    if (!set.has(tagId)) {
      set.add(tagId);
      secureStorage.setItem('elevate_seen_popup_ids_v2', JSON.stringify(Array.from(set).slice(-200)));
    }
  } catch {}
}

function buildTopicsForBatches(enrolledBatchIds: string[] = []): string[] {
  return Array.from(
    new Set([
      'all_users',
      ...enrolledBatchIds
        .filter((id) => typeof id === 'string' && id.trim().length > 0)
        .map((id) => `batch_${id.trim().replace(/[^a-zA-Z0-9-_.~%]/g, '_')}`),
    ])
  );
}

export function getCachedFcmToken(): string | null {
  try {
    return secureStorage.getItem(FCM_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getCachedWebFcmToken(): string | null {
  try {
    return secureStorage.getItem(FCM_WEB_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function subscribeDeviceToTopics(
  topics: string[],
  explicitToken?: string,
  channel: 'android' | 'web' = 'android'
): Promise<void> {
  const token = explicitToken || (channel === 'web' ? getCachedWebFcmToken() : getCachedFcmToken());
  if (!token || !Array.isArray(topics) || topics.length === 0) return;

  const sortedTopics = Array.from(new Set(topics)).sort();
  const signature = `${token}::${sortedTopics.join(',')}`;
  const sigKey = channel === 'web' ? FCM_WEB_SUBSCRIBED_SIG_KEY : FCM_SUBSCRIBED_SIG_KEY;
  try {
    if (secureStorage.getItem(sigKey) === signature) {
      return;
    }
  } catch {}

  try {
    const res = await fetch(`${getApiBase()}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, topics: sortedTopics, platform: channel }),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json?.ok === true) {
        try {
          secureStorage.setItem(sigKey, signature);
        } catch {}
      }
    }
  } catch {
    // Non-fatal; retry on next app open or topic change
  }
}

async function resolveWebVapidKey(): Promise<string | null> {
  const envKey = String((import.meta as any).env?.VITE_FIREBASE_VAPID_KEY || '').trim();
  if (envKey) return envKey;
  if (cachedRuntimeWebVapidKey !== undefined) return cachedRuntimeWebVapidKey;
  try {
    const res = await fetch(`${getApiBase()}/api/push/web-config`, { method: 'GET' });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      const serverKey = typeof json?.vapidKey === 'string' && json.vapidKey.trim() ? json.vapidKey.trim() : null;
      cachedRuntimeWebVapidKey = serverKey;
      return serverKey;
    }
  } catch {}
  cachedRuntimeWebVapidKey = null;
  return null;
}

/**
 * Initializes native Android FCM push registration so notifications arrive
 * even when the app is completely closed or swiped away from Recents.
 */
export async function initNativePushNotifications(
  enrolledBatchIds: string[] = [],
  onNotificationTap?: (data: Record<string, any>) => void
): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

  latestNativeTopics = buildTopicsForBatches(enrolledBatchIds);
  if (onNotificationTap) {
    latestNativeTapCallback = onNotificationTap;
  }

  if (nativePushRegistered) {
    const cached = getCachedFcmToken();
    if (cached) {
      subscribeDeviceToTopics(latestNativeTopics, cached, 'android').catch(() => {});
    }
    return;
  }

  if (nativeInitPromise) {
    return nativeInitPromise;
  }

  nativeInitPromise = (async () => {
    try {
      // Ensure high-priority channel matches server/routes/push.ts ("elevate_updates")
      await PushNotifications.createChannel({
        id: ELEVATE_FCM_CHANNEL_ID,
        name: 'Elevate Updates',
        description: 'Live classes, new lectures, mock tests, and important announcements',
        importance: 5,
        visibility: 1,
        sound: 'default',
        vibration: true,
        lights: true,
      }).catch(() => {});

      if (!nativeListenersAttached) {
        nativeListenersAttached = true;

        PushNotifications.addListener('registration', (tokenData) => {
          const token = tokenData?.value;
          if (!token) return;
          try {
            secureStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
          } catch {}
          subscribeDeviceToTopics(latestNativeTopics, token, 'android').catch(() => {});
        });

        PushNotifications.addListener('registrationError', (err) => {
          console.warn('[FCM] Registration notice:', err);
          nativePushRegistered = false;
        });

        PushNotifications.addListener('pushNotificationReceived', (notification) => {
          try {
            const data = notification?.data || {};
            if (data.action === 'retract_notification') {
              handleRetractPayload(data.tagId, data.announcementId);
              return;
            }
            const tagId = data.tagId;
            if (tagId) recordSeenPopupTagId(String(tagId));
            window.dispatchEvent(new CustomEvent('elevate-fcm-foreground', { detail: notification }));
          } catch {}
        });

        PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
          const data = action?.notification?.data;
          if (data && latestNativeTapCallback) {
            latestNativeTapCallback(data);
          }
        });
      }

      // Check existing permission first; MainActivity startup prompt also requests POST_NOTIFICATIONS
      let permStatus = await PushNotifications.checkPermissions();
      if (permStatus.receive === 'prompt') {
        // Brief yield so MainActivity's combined startup permission dialog is not cancelled by a concurrent call
        await new Promise((r) => setTimeout(r, 900));
        permStatus = await PushNotifications.checkPermissions();
        if (permStatus.receive === 'prompt') {
          permStatus = await PushNotifications.requestPermissions();
        }
      }

      if (permStatus.receive !== 'granted') {
        nativePushRegistered = false;
        return;
      }

      nativePushRegistered = true;
      await PushNotifications.register();
    } catch (err) {
      nativePushRegistered = false;
      console.warn('[FCM] Push setup notice:', err);
    } finally {
      nativeInitPromise = null;
    }
  })();

  return nativeInitPromise;
}

/**
 * Initializes Web Push / FCM Web token registration for browsers and installed PWAs
 * so notifications continue arriving via Service Worker even when all tabs are closed.
 */
export async function initWebPushNotifications(
  enrolledBatchIds: string[] = [],
  onNotificationTap?: (data: Record<string, any>) => void
): Promise<void> {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return;

  latestWebTopics = buildTopicsForBatches(enrolledBatchIds);
  if (onNotificationTap) {
    latestWebTapCallback = onNotificationTap;
  }

  if (!webListenersAttached) {
    webListenersAttached = true;
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'NAVIGATE_NOTIFICATION' && latestWebTapCallback) {
        latestWebTapCallback(event.data.payload || {});
      } else if (event.data?.type === 'ELEVATE_PUSH_SEEN' && event.data?.payload?.tagId) {
        recordSeenPopupTagId(String(event.data.payload.tagId));
      } else if (event.data?.type === 'ELEVATE_PUSH_RETRACT' && event.data?.payload) {
        handleRetractPayload(event.data.payload.tagId, event.data.payload.announcementId);
      } else if (event.data?.type === 'ELEVATE_PUSH_RECEIVED' && event.data?.payload) {
        window.dispatchEvent(new CustomEvent('elevate-fcm-foreground', { detail: event.data.payload }));
      }
    });
  }

  if (Notification.permission !== 'granted') {
    return;
  }

  if (webPushRegistered) {
    const cached = getCachedWebFcmToken();
    if (cached) {
      subscribeDeviceToTopics(latestWebTopics, cached, 'web').catch(() => {});
    }
    return;
  }

  if (webInitPromise) {
    return webInitPromise;
  }

  webInitPromise = (async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (!reg) return;

      const messagingMod = await import('firebase/messaging');
      const supported = await messagingMod.isSupported().catch(() => false);
      if (!supported) return;

      const messaging = messagingMod.getMessaging(app);
      const vapidKey = await resolveWebVapidKey();

      messagingMod.onMessage(messaging, (payload) => {
        try {
          const data = (payload as any)?.data || {};
          if (data.action === 'retract_notification') {
            handleRetractPayload(data.tagId, data.announcementId);
            return;
          }
          const tagId = data.tagId;
          if (tagId) recordSeenPopupTagId(String(tagId));
          window.dispatchEvent(new CustomEvent('elevate-fcm-foreground', { detail: payload }));
        } catch {}
      });

      const webToken = await messagingMod
        .getToken(messaging, {
          serviceWorkerRegistration: reg,
          ...(vapidKey ? { vapidKey } : {}),
        })
        .catch((err) => {
          console.warn('[WebPush] FCM getToken notice:', err?.message || err);
          return null;
        });

      if (!webToken) {
        webPushRegistered = false;
        return;
      }

      webPushRegistered = true;
      try {
        secureStorage.setItem(FCM_WEB_TOKEN_STORAGE_KEY, webToken);
      } catch {}
      await subscribeDeviceToTopics(latestWebTopics, webToken, 'web');
    } catch (err) {
      webPushRegistered = false;
      console.warn('[WebPush] Setup notice:', err);
    } finally {
      webInitPromise = null;
    }
  })();

  return webInitPromise;
}

export function attachPermissionRetryListeners(
  getBatches: () => string[],
  onNotificationTap?: (data: Record<string, any>) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const retry = () => {
    const batchIds = getBatches();
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      initNativePushNotifications(batchIds, onNotificationTap).catch(() => {});
    } else {
      initWebPushNotifications(batchIds, onNotificationTap).catch(() => {});
    }
  };
  window.addEventListener('elevateNativePermissionsSettled', retry);
  window.addEventListener(ELEVATE_NOTIF_PERMISSION_EVENT, retry);
  return () => {
    window.removeEventListener('elevateNativePermissionsSettled', retry);
    window.removeEventListener(ELEVATE_NOTIF_PERMISSION_EVENT, retry);
  };
}

/**
 * Admin-only helper: dispatches a background FCM push notification via the backend
 * when a new Post, Lecture, Test, or Live Class is published.
 */
export async function triggerAdminPushBroadcast(payload: {
  title: string;
  body: string;
  batchId?: string;
  batchIds?: string[];
  data?: Record<string, string>;
}): Promise<void> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser || currentUser.isAnonymous) return;
    const idToken = await currentUser.getIdToken().catch(() => null);
    if (!idToken) return;

    const rawBatchIds = Array.isArray(payload.batchIds) && payload.batchIds.length > 0
      ? payload.batchIds
      : payload.batchId
      ? [payload.batchId]
      : [];

    const topics = rawBatchIds.length > 0
      ? Array.from(
          new Set(
            rawBatchIds
              .filter((id) => typeof id === 'string' && id.trim().length > 0)
              .map((id) => `batch_${id.trim().replace(/[^a-zA-Z0-9-_.~%]/g, '_')}`)
          )
        )
      : ['all_users'];

    await fetch(`${getApiBase()}/api/push/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        title: payload.title,
        body: payload.body,
        topic: topics[0] || 'all_users',
        topics,
        data: payload.data || {},
      }),
    });
  } catch {
    // Non-blocking
  }
}

/**
 * Sends a silent FCM retraction message so student devices dismiss a deleted announcement/update
 * from their OS notification tray and remove it from open app tabs immediately.
 */
export async function triggerAdminPushRetract(payload: {
  tagId: string;
  announcementId?: string;
  batchId?: string;
  batchIds?: string[];
}): Promise<void> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser || currentUser.isAnonymous || !payload.tagId) return;
    const idToken = await currentUser.getIdToken().catch(() => null);
    if (!idToken) return;

    const rawBatchIds = Array.isArray(payload.batchIds) && payload.batchIds.length > 0
      ? payload.batchIds
      : payload.batchId
      ? [payload.batchId]
      : [];

    const topics = rawBatchIds.length > 0
      ? Array.from(
          new Set(
            rawBatchIds
              .filter((id) => typeof id === 'string' && id.trim().length > 0)
              .map((id) => `batch_${id.trim().replace(/[^a-zA-Z0-9-_.~%]/g, '_')}`)
          )
        )
      : ['all_users'];

    await fetch(`${getApiBase()}/api/push/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        action: 'retract',
        topic: topics[0] || 'all_users',
        topics,
        data: {
          action: 'retract_notification',
          tagId: payload.tagId,
          ...(payload.announcementId ? { announcementId: payload.announcementId } : {}),
        },
      }),
    });
  } catch {
    // Non-blocking
  }
}
