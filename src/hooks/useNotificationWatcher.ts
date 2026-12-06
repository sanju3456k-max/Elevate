import { useEffect, useRef } from 'react';
import {
  deriveRealBatchNotifications,
  type AppNotification,
  getReadNotificationIds,
} from '../lib/notifications';
import {
  sendDeviceNotification,
  isNativeAndroid,
  ELEVATE_INAPP_NOTIF_EVENT,
  type InAppNotificationPayload,
} from '../lib/deviceNotificationService';
import { getCachedWebFcmToken } from '../lib/pushNotificationBridge';
import { secureStorage } from '../lib/secureStorage';
import type { Batch, Chapter, Lecture, Announcement, BatchTestCard } from '../lms/types';
import type { MathTest } from '../types';

const SEEN_POPUP_IDS_KEY = 'elevate_seen_popup_ids_v2';

function getSeenPopupIds(): Set<string> {
  try {
    const raw = secureStorage.getItem(SEEN_POPUP_IDS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveSeenPopupIds(set: Set<string>): void {
  try {
    const arr = Array.from(set).slice(-200);
    secureStorage.setItem(SEEN_POPUP_IDS_KEY, JSON.stringify(arr));
  } catch {}
}

interface UseNotificationWatcherParams {
  batches: Batch[];
  lectures: Lecture[];
  chapters?: Chapter[];
  announcements?: Announcement[];
  batchTests?: BatchTestCard[];
  availableTests?: MathTest[];
  enrolledBatchIds?: string[];
  isMaster?: boolean;
  isAppLoaded: boolean;
}

export function useNotificationWatcher({
  batches,
  lectures,
  chapters,
  announcements,
  batchTests,
  availableTests,
  enrolledBatchIds,
  isMaster = false,
  isAppLoaded,
}: UseNotificationWatcherParams): void {
  const appOpenedAtRef = useRef<number>(Date.now());
  const isHydrationSettledRef = useRef<boolean>(false);
  const hydratedBatchIdsRef = useRef<Set<string>>(new Set());

  // Allow initial local + Firestore hydration (batches, lectures, batchTests, announcements)
  // to settle for 5 seconds after app load before treating any new arrival as a live pop-up.
  useEffect(() => {
    if (!isAppLoaded) return;
    isHydrationSettledRef.current = false;
    const timer = setTimeout(() => {
      isHydrationSettledRef.current = true;
    }, 5000);
    return () => clearTimeout(timer);
  }, [isAppLoaded]);

  useEffect(() => {
    if (!isAppLoaded) return;

    const notifs = deriveRealBatchNotifications({
      batches,
      lectures,
      chapters,
      announcements,
      batchTests,
      availableTests,
      enrolledBatchIds,
      isMaster,
    });

    if (notifs.length === 0) return;

    const seenSet = getSeenPopupIds();
    const readSet = getReadNotificationIds();

    // During initial app open / cloud hydration, silently mark existing pending updates as seen
    // so they appear cleanly in the Updates tab WITHOUT firing pop-up notifications on app launch.
    if (!isHydrationSettledRef.current) {
      let added = false;
      notifs.forEach((n) => {
        if (n.targetBatchId) hydratedBatchIdsRef.current.add(n.targetBatchId);
        if (!seenSet.has(n.id)) {
          seenSet.add(n.id);
          added = true;
        }
      });
      if (added) saveSeenPopupIds(seenSet);
      return;
    }

    // Per-batch lazy-hydration guard: when a student opens a specific batch later in the session
    // and its chapters/lectures/tests load for the first time, mark its existing items seen silently
    // so opening a batch never triggers stale pop-ups.
    const newlyHydratedBatches = new Set<string>();
    let batchHydrationAdded = false;
    notifs.forEach((n) => {
      const bId = n.targetBatchId;
      if (bId && !hydratedBatchIdsRef.current.has(bId)) {
        newlyHydratedBatches.add(bId);
        if (!seenSet.has(n.id)) {
          seenSet.add(n.id);
          batchHydrationAdded = true;
        }
      }
    });
    if (newlyHydratedBatches.size > 0) {
      newlyHydratedBatches.forEach((bId) => hydratedBatchIdsRef.current.add(bId));
      if (batchHydrationAdded) saveSeenPopupIds(seenSet);
    }

    // After hydration settles, only pop up genuinely live updates created AFTER app open
    // so previously missed updates never burst as pop-ups on launch.
    const liveThresholdMs = appOpenedAtRef.current;
    const unreadUnseen = notifs.filter((n) => {
      if (n.targetBatchId && newlyHydratedBatches.has(n.targetBatchId)) return false;
      if (n.read || readSet.has(n.id) || seenSet.has(n.id)) return false;
      const ts = new Date(n.timestamp).getTime();
      return Number.isFinite(ts) && ts >= liveThresholdMs;
    });

    // Silently record any older unseen items so they don't re-trigger later
    let hasSilentAdditions = false;
    notifs.forEach((n) => {
      if (!seenSet.has(n.id) && !unreadUnseen.some((u) => u.id === n.id)) {
        seenSet.add(n.id);
        hasSilentAdditions = true;
      }
    });

    if (unreadUnseen.length > 0) {
      unreadUnseen.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      const notifsToPop = unreadUnseen.slice(0, 2);

      // When Web Push (FCM + Service Worker) is registered and granted on Web, sw.js already delivers
      // the single push popup cleanly; skip duplicate client-side Web popup so the browser never shows two.
      const isWebPushOwningDelivery =
        !isNativeAndroid() &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        Boolean(getCachedWebFcmToken());

      notifsToPop.forEach((notif) => {
        seenSet.add(notif.id);
        const payload: InAppNotificationPayload = {
          id: notif.id,
          title: notif.title,
          body: notif.message,
          category: notif.category,
          isLive: notif.isLive,
          targetLiveClassId: notif.targetLiveClassId,
          targetBatchId: notif.targetBatchId,
          targetChapterId: notif.targetChapterId,
          targetLectureId: notif.targetLectureId,
          targetTestId: notif.targetTestId,
          actionLabel: notif.actionLabel,
          batchTitle: notif.batchTitle,
          timestamp: notif.timestamp,
        };
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          window.dispatchEvent(new CustomEvent(ELEVATE_INAPP_NOTIF_EVENT, { detail: payload }));
        }
        if (isWebPushOwningDelivery) return;
        sendDeviceNotification(payload);
      });

      saveSeenPopupIds(seenSet);
    } else if (hasSilentAdditions) {
      saveSeenPopupIds(seenSet);
    }
  }, [
    isAppLoaded,
    batches,
    lectures,
    chapters,
    announcements,
    batchTests,
    availableTests,
    enrolledBatchIds,
    isMaster,
  ]);
}
