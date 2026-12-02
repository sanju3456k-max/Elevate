import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { auth } from './firebase';
import { secureStorage } from './secureStorage';

const PRODUCTION_API_ORIGIN = 'https://labselevate.vercel.app';
const FCM_TOKEN_STORAGE_KEY = 'elevate_fcm_device_token_v1';
const FCM_SUBSCRIBED_SIG_KEY = 'elevate_fcm_subscribed_sig_v1';

let isPushBridgeInitialized = false;

function getApiBase(): string {
  return Capacitor.isNativePlatform() ? PRODUCTION_API_ORIGIN : '';
}

export function getCachedFcmToken(): string | null {
  try {
    return secureStorage.getItem(FCM_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function subscribeDeviceToTopics(topics: string[], explicitToken?: string): Promise<void> {
  const token = explicitToken || getCachedFcmToken();
  if (!token || !Array.isArray(topics) || topics.length === 0) return;

  const sortedTopics = Array.from(new Set(topics)).sort();
  const signature = `${token}::${sortedTopics.join(',')}`;
  try {
    if (secureStorage.getItem(FCM_SUBSCRIBED_SIG_KEY) === signature) {
      return;
    }
  } catch {}

  try {
    const res = await fetch(`${getApiBase()}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, topics: sortedTopics }),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json?.ok === true) {
        try {
          secureStorage.setItem(FCM_SUBSCRIBED_SIG_KEY, signature);
        } catch {}
      }
    }
  } catch {
    // Non-fatal; retry on next app open
  }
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

  const topics = Array.from(
    new Set([
      'all_users',
      ...enrolledBatchIds
        .filter((id) => typeof id === 'string' && id.trim().length > 0)
        .map((id) => `batch_${id.trim().replace(/[^a-zA-Z0-9-_.~%]/g, '_')}`),
    ])
  );

  if (isPushBridgeInitialized) {
    const cached = getCachedFcmToken();
    if (cached) {
      subscribeDeviceToTopics(topics, cached).catch(() => {});
    }
    return;
  }
  isPushBridgeInitialized = true;

  try {
    let permStatus = await PushNotifications.checkPermissions();
    if (permStatus.receive === 'prompt') {
      permStatus = await PushNotifications.requestPermissions();
    }
    if (permStatus.receive !== 'granted') {
      return;
    }

    PushNotifications.addListener('registration', (tokenData) => {
      const token = tokenData?.value;
      if (!token) return;
      try {
        secureStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
      } catch {}
      subscribeDeviceToTopics(topics, token).catch(() => {});
    });

    PushNotifications.addListener('registrationError', (err) => {
      console.warn('[FCM] Registration notice:', err);
    });

    PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
      const data = action?.notification?.data;
      if (data && onNotificationTap) {
        onNotificationTap(data);
      }
    });

    await PushNotifications.register();
  } catch (err) {
    console.warn('[FCM] Push setup notice:', err);
  }
}

/**
 * Admin-only helper: dispatches a background FCM push notification via the backend
 * when a new Post, Lecture, Test, or Live Class is published.
 */
export async function triggerAdminPushBroadcast(payload: {
  title: string;
  body: string;
  batchId?: string;
  data?: Record<string, string>;
}): Promise<void> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser || currentUser.isAnonymous) return;
    const idToken = await currentUser.getIdToken().catch(() => null);
    if (!idToken) return;

    const topic = payload.batchId
      ? `batch_${payload.batchId.trim().replace(/[^a-zA-Z0-9-_.~%]/g, '_')}`
      : 'all_users';

    await fetch(`${getApiBase()}/api/push/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        title: payload.title,
        body: payload.body,
        topic,
        data: payload.data || {},
      }),
    });
  } catch {
    // Non-blocking
  }
}
