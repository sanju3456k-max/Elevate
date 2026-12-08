/**
 * ============================================================================
 * ENTERPRISE VISIBILITY-AWARE SINGLETON LISTENER MANAGER
 * ============================================================================
 * 
 * Performance & Quota Optimization Guarantees:
 * 1. Singleton Listener per Document: Eliminates duplicate concurrent `onSnapshot`
 *    listeners for the same Firestore document across React components & views.
 * 2. Visibility-Aware Lifecycle: Automatically pauses non-critical active listeners
 *    when the browser tab is hidden or minimized (`document.visibilityState === 'hidden'`),
 *    stopping billable reads and connection overhead while the student is away.
 * 3. Safe Reconnect: Resumes subscriptions seamlessly when the student focuses back.
 * 4. Quota Guard: Respects `smartCoordinator.shouldAttachLiveListener()` to prevent
 *    quota drain during network outages or quota caps.
 */

import { onSnapshot, type DocumentReference, type DocumentSnapshot } from 'firebase/firestore';
import { smartCoordinator } from './smartLocalCoordinator';

interface SharedListenerRecord {
  path: string;
  docRefFactory: () => DocumentReference;
  subscribers: Set<{
    onNext: (snap: DocumentSnapshot) => void;
    onError?: (err: any) => void;
  }>;
  unsubFirestore: (() => void) | null;
  lastSnapshot: DocumentSnapshot | null;
  pauseWhenHidden: boolean;
}

class EnterpriseListenerManager {
  private registry: Map<string, SharedListenerRecord> = new Map();
  private isVisibilityListenerAttached = false;
  private hiddenGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private foregroundReattachTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly HIDDEN_DETACH_GRACE_MS = 5 * 60 * 1000; // 5m cooldown to avoid re-read bursts on brief app switches

  constructor() {
    this.initVisibilityListener();
  }

  private initVisibilityListener(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined' || this.isVisibilityListenerAttached) {
      return;
    }

    this.isVisibilityListenerAttached = true;
    document.addEventListener('visibilitychange', () => {
      const isHidden = document.visibilityState === 'hidden';
      this.handleVisibilityChange(isHidden);
    });
  }

  private handleVisibilityChange(isHidden: boolean): void {
    if (isHidden) {
      // Wait 30s before detaching streams so brief app/tab switches don't trigger re-read bursts
      if (this.hiddenGraceTimer) clearTimeout(this.hiddenGraceTimer);
      this.hiddenGraceTimer = setTimeout(() => {
        this.hiddenGraceTimer = null;
        if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') return;
        this.registry.forEach((record) => {
          if (!record.pauseWhenHidden) return;
          if (record.unsubFirestore) {
            try {
              record.unsubFirestore();
            } catch {}
            record.unsubFirestore = null;
          }
        });
      }, this.HIDDEN_DETACH_GRACE_MS);
    } else {
      // Tab/app foregrounded: cancel pending detach and re-attach only streams that actually detached
      if (this.hiddenGraceTimer) {
        clearTimeout(this.hiddenGraceTimer);
        this.hiddenGraceTimer = null;
      }
      if (this.foregroundReattachTimer) {
        clearTimeout(this.foregroundReattachTimer);
      }
      // Small debounce prevents rapid visibilitychange toggles from racing Firestore watch targets (ca9/b815)
      this.foregroundReattachTimer = setTimeout(() => {
        this.foregroundReattachTimer = null;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        this.registry.forEach((record) => {
          if (!record.pauseWhenHidden) return;
          if (!record.unsubFirestore && record.subscribers.size > 0) {
            this.attachFirestoreStream(record);
          }
        });
      }, 150);
    }
  }

  private attachFirestoreStream(record: SharedListenerRecord): void {
    if (!smartCoordinator.shouldAttachLiveListener()) {
      return;
    }

    try {
      const docRef = record.docRefFactory();
      record.unsubFirestore = onSnapshot(
        docRef,
        (snap) => {
          record.lastSnapshot = snap;
          record.subscribers.forEach((sub) => {
            try {
              sub.onNext(snap);
            } catch (err) {
              console.warn(`[ListenerManager] Subscriber handler error on ${record.path}:`, err);
            }
          });
        },
        (error) => {
          console.warn(`[ListenerManager] Stream error on ${record.path}:`, error);
          record.subscribers.forEach((sub) => {
            try {
              sub.onError?.(error);
            } catch {}
          });
        }
      );
    } catch (err) {
      console.warn(`[ListenerManager] Failed to attach stream on ${record.path}:`, err);
    }
  }

  /**
   * Subscribes to a Firestore document with singleton deduplication & visibility lifecycle.
   */
  public subscribeDocument(
    docPath: string,
    docRefFactory: () => DocumentReference,
    onNext: (snap: DocumentSnapshot) => void,
    onError?: (err: any) => void,
    options: { pauseWhenHidden?: boolean } = { pauseWhenHidden: true }
  ): () => void {
    const subscriber = { onNext, onError };
    let record = this.registry.get(docPath);

    if (!record) {
      record = {
        path: docPath,
        docRefFactory,
        subscribers: new Set([subscriber]),
        unsubFirestore: null,
        lastSnapshot: null,
        pauseWhenHidden: options.pauseWhenHidden ?? true,
      };
      this.registry.set(docPath, record);

      // Only attach if tab is currently visible (or if pauseWhenHidden is false)
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (!isHidden || !record.pauseWhenHidden) {
        this.attachFirestoreStream(record);
      }
    } else {
      record.subscribers.add(subscriber);

      // Immediately replay last known snapshot if available for instant 0ms response
      if (record.lastSnapshot) {
        try {
          onNext(record.lastSnapshot);
        } catch {}
      }

      // If existing record was paused and now someone is subscribing while tab is visible, attach
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (!record.unsubFirestore && (!isHidden || !record.pauseWhenHidden)) {
        this.attachFirestoreStream(record);
      }
    }

    // Return cleanup function for the individual subscriber
    return () => {
      const current = this.registry.get(docPath);
      if (!current) return;

      current.subscribers.delete(subscriber);
      if (current.subscribers.size === 0) {
        if (current.unsubFirestore) {
          try {
            current.unsubFirestore();
          } catch {}
          current.unsubFirestore = null;
        }
        this.registry.delete(docPath);
      }
    };
  }

  /**
   * Returns active listener metrics for telemetry & debugging.
   */
  public getActiveListenerStats(): { activePaths: string[]; totalSubscribers: number } {
    let totalSubscribers = 0;
    const activePaths: string[] = [];
    this.registry.forEach((rec, path) => {
      if (rec.unsubFirestore) activePaths.push(path);
      totalSubscribers += rec.subscribers.size;
    });
    return { activePaths, totalSubscribers };
  }
}

export const listenerManager = new EnterpriseListenerManager();
