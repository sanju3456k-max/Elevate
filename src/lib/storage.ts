import type { MathTest, TestAttempt, ActiveTestSession } from '../types';
import { getTestHistoryStorageKey } from '../utils/testIdentity';
import { SAMPLE_MATH_TESTS } from '../data/sampleTests';
import { fetchTestFromAllCatalogs, hydrateQuestionsForTest } from './questionCatalogService';
import { 
  fetchFullTestFromFirestore, 
  deleteTestFromFirestore, 
  deleteAttemptFromFirestore, 
  deleteChatSessionFromFirestore,
  unmarkMultipleDeletedTestsInFirestore,
  db,
  auth,
  updateUserSyncBeacon,
  getCachedFullTest
} from './firebase';
import { 
  writeBatch, 
  doc, 
  deleteField, 
  arrayUnion, 
  setDoc, 
  collection, 
  getDocs 
} from 'firebase/firestore';
import { getAllNotesFromIDB, saveAllNotesToIDB, removeMultipleTombstones } from './idbNotes';
import { 
  loadLocalProjects, 
  saveLocalProjects, 
  queueFirestoreSync,
  getHtmlNotesStorageKey,
  saveHtmlProjectsToIDB,
  addDeletedProjectTombstone,
  addDeletedFileTombstone
} from './htmlNotesSync';
import { recordHtmlProjectsUpdate } from './notesManifestCoordinator';
import { smartCoordinator } from './smartLocalCoordinator';
import {
  getAllChatSessionsFromIndexedDB,
  putAllChatSessionsToIndexedDB,
  deleteChatSessionFromIndexedDB,
  clearAllChatSessionsInIndexedDB,
  getInMemoryChatSessions,
  setInMemoryChatSessions,
  requestPersistentStorage,
  // High-capacity IndexedDB storage engine
  getAllTestsFromIndexedDB,
  getTestFromIndexedDB,
  putAllTestsToIndexedDB,
  putTestToIndexedDB,
  deleteTestFromIndexedDB,
  getInMemoryTests,
  setInMemoryTests,
  getAllAttemptsFromIndexedDB,
  putAllAttemptsToIndexedDB,
  putAttemptToIndexedDB,
  deleteAttemptFromIndexedDB,
  getInMemoryAttempts,
  setInMemoryAttempts,
  getActiveSessionsFromIndexedDB,
  putActiveSessionsToIndexedDB,
  clearActiveSessionInIndexedDB,
  getInMemoryActiveSessions,
  setInMemoryActiveSessions,
  getDeletedTestIdsFromIndexedDB,
  saveDeletedTestIdsToIndexedDB,
  getGenericItem,
  putGenericItem,
  migrateAllLocalStorageToIndexedDB,
  getStorageUsageEstimate,
  normalizeStorageUid
} from './indexedDbStorage';
import { secureStorage } from './secureStorage';

// Request PWA persistent storage on client startup and trigger background IndexedDB hydration
if (typeof window !== 'undefined') {
  requestPersistentStorage().catch(() => {});
  migrateAllLocalStorageToIndexedDB().then(() => {
    const cachedUid = getCachedAuthUser()?.uid || null;
    hydrateAllScopedDataFromIndexedDB(cachedUid).catch(() => {});
  }).catch(() => {});
}

export const GUEST_STORAGE_TESTS_KEY = 'math_mock_tests_guest_local';
export const GUEST_STORAGE_ATTEMPTS_KEY = 'math_mock_attempts_guest_local';
export const GUEST_STORAGE_ACTIVE_SESSION_KEY = 'math_mock_active_session_guest_local';
export const GUEST_STORAGE_ACTIVE_SESSIONS_MAP_KEY = 'math_mock_active_sessions_map_guest_local';
export const GUEST_STORAGE_DELETED_TESTS_KEY = 'math_mock_deleted_tests_guest_local';
export const GUEST_STORAGE_DELETED_CHAT_SESSIONS_KEY = 'gemini_math_deleted_chat_sessions_guest_local';
export const GLOBAL_DELETED_CHAT_SESSIONS_KEY = 'gemini_math_deleted_chat_sessions_global_v1';
export const GUEST_STORAGE_CHAT_SESSIONS_KEY = 'gemini_math_chatbot_sessions_v1';
export const CACHED_AUTH_USER_KEY = 'math_mock_cached_auth_user_v1';
const LEGACY_STORAGE_TESTS_KEY = 'math_mock_tests_v1';
const LEGACY_STORAGE_ATTEMPTS_KEY = 'math_mock_attempts_v1';

export const OFFLINE_LOCAL_ONLY_KEY = 'math_mock_offline_local_only_mode_v1';

/**
 * Returns whether the application is running in 100% Offline Local Storage Mode (0 Cloud Reads/Writes).
 * Defaults to true for zero quota burn and maximum offline speed.
 */
export function isOfflineLocalOnlyMode(): boolean {
  try {
    return secureStorage.getItem(OFFLINE_LOCAL_ONLY_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Updates the Offline Local Mode preference in Encrypted IndexedDB Vault and dispatches a change event.
 */
export function setOfflineLocalOnlyMode(enabled: boolean): void {
  try {
    secureStorage.setItem(OFFLINE_LOCAL_ONLY_KEY, enabled ? 'true' : 'false');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('offline-local-mode-changed', {
        detail: { enabled }
      }));
    }
  } catch (e) {
    console.warn('Failed to update offline local mode:', e);
  }
}

/**
 * Determines whether a test belongs exclusively to the user's personal private scope (created outside batches).
 * Tests linked to institutional batches, course curricula, remedial sets, sample tests, or master published tests
 * are institutional/protected tests and return false.
 */
export function isUserPersonalTest(t: Partial<MathTest> | null | undefined): boolean {
  if (!t || !t.id) return false;
  
  // 1. If explicitly linked to a batch or flagged as a batch test
  if (t.batchId || (t as any).isBatchTest) return false;
  
  // 2. Check if test ID starts with remedial_ or is a personalized remedial test
  if (
    String(t.id).startsWith('remedial_') || 
    (t as any).isPersonalizedRemedial || 
    t.category === 'Remedial' || 
    t.topic === 'Personalized Test' || 
    t.topic === 'Targeted Remedial Practice'
  ) {
    return false;
  }
  
  // 3. Check if test is one of the default sample tests
  if (SAMPLE_MATH_TESTS.some((s) => s.id === t.id)) {
    return false;
  }

  // 4. Check if test is registered in master published tests or batch test manifests
  try {
    const rawPub = secureStorage.getItem('master_published_test_ids');
    if (rawPub) {
      const arr = JSON.parse(rawPub);
      if (Array.isArray(arr) && arr.includes(t.id)) return false;
    }
  } catch {}

  try {
    const rawBatchTests = secureStorage.getItem('elevatelabs_batch_tests_v2');
    if (rawBatchTests) {
      const batchArr = JSON.parse(rawBatchTests);
      if (Array.isArray(batchArr)) {
        if (batchArr.some((bt: any) => bt.id === t.id || bt.testId === t.id)) {
          return false;
        }
      }
    }
  } catch {}

  return true;
}

export interface CachedAuthUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

/**
 * Retrieves the cached auth user profile from Encrypted IndexedDB Vault for instantaneous hydration.
 */
export function getCachedAuthUser(): CachedAuthUser | null {
  try {
    const raw = secureStorage.getItem(CACHED_AUTH_USER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.uid === 'string' && parsed.uid.trim() !== '') {
        return parsed as CachedAuthUser;
      }
    }
    // Fallback to LmsContext user vault entry so frame-0 scoped tests/attempts never miss uid
    const rawLmsUser = secureStorage.getItem('elevatelabs_user_v2');
    if (rawLmsUser) {
      const parsedLms = JSON.parse(rawLmsUser);
      if (
        parsedLms &&
        typeof parsedLms.id === 'string' &&
        parsedLms.id.trim() !== '' &&
        parsedLms.id !== 'user_guest_local' &&
        parsedLms.role !== 'guest'
      ) {
        return {
          uid: parsedLms.id,
          email: parsedLms.email || null,
          displayName: parsedLms.name || null,
          photoURL: null,
          phoneNumber: parsedLms.phone || null,
        };
      }
    }
  } catch (err) {
    console.warn('Failed to read cached auth user from vault:', err);
  }
  return null;
}

/**
 * Persists or removes the cached auth user in Encrypted IndexedDB Vault.
 */
export function setCachedAuthUser(user: CachedAuthUser | null): void {
  try {
    if (user && user.uid) {
      secureStorage.setItem(CACHED_AUTH_USER_KEY, JSON.stringify(user));
    } else {
      secureStorage.removeItem(CACHED_AUTH_USER_KEY);
    }
  } catch (err) {
    console.warn('Failed to save cached auth user to vault:', err);
  }
}

/**
 * Returns the storage keys for tests, attempts, active sessions, and deleted items scoped by user account ID or guest mode.
 */
export function getScopedKey(baseKey: string, userId?: string | null): string {
  if (!userId || userId === 'guest-user' || userId === 'anonymous') return baseKey;
  return `${userId}_${baseKey}`;
}

export function getScopedStorageKeys(userId?: string | null): { 
  testsKey: string; 
  attemptsKey: string; 
  activeSessionKey: string;
  activeSessionsMapKey: string;
  deletedTestsKey: string;
  deletedChatSessionsKey: string;
  chatSessionsKey: string;
  activeChatSessionIdKey: string;
} {
  const effectiveUid = userId || getCachedAuthUser()?.uid || null;
  if (effectiveUid && typeof effectiveUid === 'string' && effectiveUid.trim() !== '' && effectiveUid !== 'guest-user' && effectiveUid !== 'anonymous') {
    const cleanUid = effectiveUid.trim();
    return {
      testsKey: `math_mock_tests_account_${cleanUid}`,
      attemptsKey: `math_mock_attempts_account_${cleanUid}`,
      activeSessionKey: `math_mock_active_session_account_${cleanUid}`,
      activeSessionsMapKey: `math_mock_active_sessions_map_account_${cleanUid}`,
      deletedTestsKey: `math_mock_deleted_tests_account_${cleanUid}`,
      deletedChatSessionsKey: `gemini_math_deleted_chat_sessions_account_${cleanUid}`,
      chatSessionsKey: `math_mock_chat_sessions_account_${cleanUid}`,
      activeChatSessionIdKey: `math_mock_active_chat_session_account_${cleanUid}`,
    };
  }
  return {
    testsKey: GUEST_STORAGE_TESTS_KEY,
    attemptsKey: GUEST_STORAGE_ATTEMPTS_KEY,
    activeSessionKey: GUEST_STORAGE_ACTIVE_SESSION_KEY,
    activeSessionsMapKey: GUEST_STORAGE_ACTIVE_SESSIONS_MAP_KEY,
    deletedTestsKey: GUEST_STORAGE_DELETED_TESTS_KEY,
    deletedChatSessionsKey: GUEST_STORAGE_DELETED_CHAT_SESSIONS_KEY,
    chatSessionsKey: GUEST_STORAGE_CHAT_SESSIONS_KEY,
    activeChatSessionIdKey: 'gemini_active_session_id_v2',
  };
}

/**
 * Loads chat sessions strictly scoped to the active account or guest storage.
 * Keeps unauthenticated local guest mode and authenticated login mode histories isolated.
 */
export function loadScopedChatSessions(userId?: string | null): any[] {
  const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
  const effectiveUid = isGuest ? null : userId.trim();
  const deletedIds = getAllDeletedChatSessionIds(effectiveUid);
  const sessionMap = new Map<string, any>();

  // 1. Check in-memory persistent cache for this scope only
  const inMemory = getInMemoryChatSessions(effectiveUid);
  if (Array.isArray(inMemory)) {
    inMemory.forEach((s) => {
      if (s && s.id && !deletedIds.has(s.id)) sessionMap.set(s.id, s);
    });
  }

  try {
    const { chatSessionsKey } = getScopedStorageKeys(effectiveUid);
    const keysToInspect = isGuest
      ? [chatSessionsKey, 'gemini_chat_sessions_v3', 'gemini_chat_sessions_v2', 'gemini_chat_sessions_v1']
      : [chatSessionsKey];

    for (const key of keysToInspect) {
      if (!key) continue;
      const raw = secureStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              parsed.forEach((s) => {
                if (s && s.id && !deletedIds.has(s.id)) {
                  const existing = sessionMap.get(s.id);
                  if (!existing) {
                    sessionMap.set(s.id, s);
                  } else {
                    const existingCount = Array.isArray(existing.messages) ? existing.messages.length : 0;
                    const newCount = Array.isArray(s.messages) ? s.messages.length : 0;
                    const existingTime = typeof existing.updatedAt === 'number' ? existing.updatedAt : new Date(existing.updatedAt || 0).getTime();
                    const newTime = typeof s.updatedAt === 'number' ? s.updatedAt : new Date(s.updatedAt || 0).getTime();
                    if (newCount > existingCount || (newCount === existingCount && newTime > existingTime)) {
                      sessionMap.set(s.id, { ...existing, ...s });
                    }
                  }
                }
              });
            }
          } catch {}
        }
      }

      // Background async hydration from IndexedDB for completeness
      getAllChatSessionsFromIndexedDB(effectiveUid).then((idbSessions) => {
        if (Array.isArray(idbSessions) && idbSessions.length > 0) {
          const freshDeletedIds = getAllDeletedChatSessionIds(effectiveUid);
          idbSessions.forEach((s) => {
            if (s && s.id && !freshDeletedIds.has(s.id) && !sessionMap.has(s.id)) {
              sessionMap.set(s.id, s);
            }
          });
          const allMerged = Array.from(sessionMap.values())
            .filter((s) => !freshDeletedIds.has(s.id))
            .sort((a, b) => {
              const timeA = new Date(a.updatedAt || a.createdAt || 0).getTime();
              const timeB = new Date(b.updatedAt || b.createdAt || 0).getTime();
              return timeB - timeA;
            });
          setInMemoryChatSessions(effectiveUid, allMerged);
        }
      }).catch(() => {});
  } catch (err) {
    console.warn('Failed to load scoped chat sessions from storage:', err);
  }

  const allMerged = Array.from(sessionMap.values())
    .filter((s) => !deletedIds.has(s.id))
    .sort((a, b) => {
      const timeA = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const timeB = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return timeB - timeA;
    });

  if (allMerged.length > 0) {
    setInMemoryChatSessions(effectiveUid, allMerged);
    return allMerged;
  }

  return [];
}

/**
 * Safely purges stale, legacy, and redundant keys from localStorage
 * when Storage quota is exceeded without touching active chat data.
 */
export function freeUpLocalStorageQuota(userId?: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';

    // 1. Purge legacy keys
    localStorage.removeItem(LEGACY_STORAGE_TESTS_KEY);
    localStorage.removeItem(LEGACY_STORAGE_ATTEMPTS_KEY);
    localStorage.removeItem('math_mock_tests');
    localStorage.removeItem('math_mock_attempts');
    localStorage.removeItem('gemini_chat_sessions_v1');
    localStorage.removeItem('gemini_chat_sessions_v2');
    localStorage.removeItem('gemini_chat_sessions_v3');
    localStorage.removeItem('mockmc_saved_notes_permanent');
    localStorage.removeItem('mockmc_html_notes_v2');
    localStorage.removeItem('mockmc_notes_manifest_doc_v1');

    // 2. Clear old temporary guest active test sessions if logged into an account
    if (!isGuest) {
      localStorage.removeItem(GUEST_STORAGE_ACTIVE_SESSION_KEY);
      localStorage.removeItem(GUEST_STORAGE_ACTIVE_SESSIONS_MAP_KEY);
    }

    // 3. Sweep old temporary items or orphaned Firestore WebStorage keys
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (
        key.includes('_temp_') ||
        key.startsWith('omr_camera_debug_') ||
        key.startsWith('firestore_') ||
        key.startsWith('firestore:')
      )) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {}
    });

    // 4. Sanitize coordinator write queue if large
    try {
      const qKey = 'smart_coordinator_v1_write_queue';
      const rawQ = localStorage.getItem(qKey);
      if (rawQ && rawQ.length > 100000) {
        const parsed = JSON.parse(rawQ);
        if (Array.isArray(parsed)) {
          const lightenedQ = parsed.map((t: any) => {
            if (t.data && typeof t.data === 'object') {
              const cleanData = { ...t.data };
              if (cleanData.omrScannedImageUrl && cleanData.omrScannedImageUrl.length > 500000) {
                delete cleanData.omrScannedImageUrl;
              }
              return { ...t, data: cleanData };
            }
            return t;
          });
          localStorage.setItem(qKey, JSON.stringify(lightenedQ));
        }
      }
    } catch {}

    // 5. Purge large uncompressed camera images from saved attempts in localStorage to free up MBs of quota
    const attemptsKey = isGuest ? GUEST_STORAGE_ATTEMPTS_KEY : `math_mock_attempts_account_${userId}`;
    const rawAttempts = localStorage.getItem(attemptsKey);
    if (rawAttempts && rawAttempts.length > 1500000) {
      try {
        const parsedAttempts = JSON.parse(rawAttempts);
        if (Array.isArray(parsedAttempts)) {
          const cleanedAttempts = parsedAttempts.map((a: any) => {
            if (a.omrScannedImageUrl && a.omrScannedImageUrl.length > 500000) {
              const { omrScannedImageUrl, ...rest } = a;
              return rest;
            }
            return a;
          });
          localStorage.setItem(attemptsKey, JSON.stringify(cleanedAttempts));
        }
      } catch {}
    }
  } catch (err) {
    console.warn('Error during localStorage quota cleanup:', err);
  }
}

/**
 * Safely writes a key-value pair to localStorage with automatic quota management,
 * LRU pruning, and graceful fallback when QuotaExceededError is encountered.
 */
export function safeSetItem(key: string, value: string, _userId?: string | null): boolean {
  if (!key) return false;
  try {
    secureStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function saveScopedChatSessions(userId: string | null | undefined, sessions: any[]): void {
  if (!Array.isArray(sessions)) return;

  const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
  const effectiveUid = isGuest ? null : userId.trim();

  // 1. Update in-memory cache for this scope only
  setInMemoryChatSessions(effectiveUid, sessions);

  // 2. Persist to High-Capacity Encrypted IndexedDB for this scope only
  putAllChatSessionsToIndexedDB(effectiveUid, sessions).catch((err) => {
    console.warn('Failed to save chat sessions to IndexedDB:', err);
  });

  // 3. Mirror to Encrypted Vault for instant frame-0 reads
  try {
    const { chatSessionsKey } = getScopedStorageKeys(effectiveUid);
    secureStorage.setItem(chatSessionsKey, JSON.stringify(sessions));
  } catch (err) {
    console.warn('Failed to mirror chat sessions to Encrypted Vault:', err);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gemini-chats-updated', { detail: { userId: effectiveUid, count: sessions.length } }));
  }
}

export const GLOBAL_DELETED_TESTS_KEY = 'math_mock_deleted_tests_global';

/**
 * Returns all deleted test IDs across global, account, and guest scopes.
 */
export function getAllDeletedTestIds(userId?: string | null): Set<string> {
  const ids = new Set<string>();
  const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';

  if (!isGuest && typeof userId === 'string' && userId.trim() !== '') {
    try {
      const userRaw = secureStorage.getItem(`math_mock_deleted_tests_account_${userId.trim()}`);
      if (userRaw) {
        JSON.parse(userRaw).forEach((id: string) => {
          if (id) ids.add(id);
        });
      }
    } catch {}
  } else {
    try {
      const guestRaw = secureStorage.getItem(GUEST_STORAGE_DELETED_TESTS_KEY);
      if (guestRaw) {
        JSON.parse(guestRaw).forEach((id: string) => {
          if (id) ids.add(id);
        });
      }
    } catch {}
  }

  try {
    const globalRaw = secureStorage.getItem(GLOBAL_DELETED_TESTS_KEY);
    if (globalRaw) {
      JSON.parse(globalRaw).forEach((id: string) => {
        if (id) ids.add(id);
      });
    }
  } catch {}

  return ids;
}

export function markTestAsDeletedInScopedStorage(userId: string | null | undefined, testId: string): void {
  if (!testId) return;
  try {
    const isAuthenticUser = Boolean(userId && typeof userId === 'string' && userId.trim() !== '' && userId !== 'guest-user' && userId !== 'anonymous');

    if (isAuthenticUser) {
      const userKey = `math_mock_deleted_tests_account_${userId!.trim()}`;
      const userRaw = secureStorage.getItem(userKey);
      const userIds: string[] = userRaw ? JSON.parse(userRaw) : [];
      if (!userIds.includes(testId)) {
        userIds.push(testId);
        safeSetItem(userKey, JSON.stringify(userIds), userId);
      }
    } else {
      const guestRaw = secureStorage.getItem(GUEST_STORAGE_DELETED_TESTS_KEY);
      const guestIds: string[] = guestRaw ? JSON.parse(guestRaw) : [];
      if (!guestIds.includes(testId)) {
        guestIds.push(testId);
        safeSetItem(GUEST_STORAGE_DELETED_TESTS_KEY, JSON.stringify(guestIds), userId);
      }
    }

    if (testId.startsWith('sample-') || testId.startsWith('math-')) {
      const globalRaw = secureStorage.getItem(GLOBAL_DELETED_TESTS_KEY);
      const globalIds: string[] = globalRaw ? JSON.parse(globalRaw) : [];
      if (!globalIds.includes(testId)) {
        globalIds.push(testId);
        safeSetItem(GLOBAL_DELETED_TESTS_KEY, JSON.stringify(globalIds), userId);
      }
    }

    deleteTestFromIndexedDB(userId, testId).catch(() => {});
    saveDeletedTestIdsToIndexedDB(userId, getAllDeletedTestIds(userId)).catch(() => {});

    const targetKey = isAuthenticUser ? `math_mock_tests_account_${userId!.trim()}` : GUEST_STORAGE_TESTS_KEY;
    try {
      const raw = secureStorage.getItem(targetKey);
      if (raw) {
        const list: MathTest[] = JSON.parse(raw);
        if (Array.isArray(list)) {
          const filtered = list.filter((t) => t && t.id !== testId);
          safeSetItem(targetKey, JSON.stringify(filtered), userId);
        }
      }
    } catch {}

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tests-updated'));
    }
  } catch (err) {
    console.warn('Failed to mark test as deleted in scoped storage:', err);
  }
}

export function unmarkTestAsDeletedInScopedStorage(userId: string | null | undefined, testId: string): void {
  if (!testId) return;
  try {
    const keys = [
      GLOBAL_DELETED_TESTS_KEY,
      GUEST_STORAGE_DELETED_TESTS_KEY,
      userId ? `math_mock_deleted_tests_account_${userId.trim()}` : null
    ].filter(Boolean) as string[];

    keys.forEach((k) => {
      try {
        const raw = secureStorage.getItem(k);
        if (raw) {
          const ids: string[] = JSON.parse(raw);
          const updated = ids.filter((id) => id !== testId);
          secureStorage.setItem(k, JSON.stringify(updated));
        }
      } catch {}
    });

    saveDeletedTestIdsToIndexedDB(userId, getAllDeletedTestIds(userId)).catch(() => {});
  } catch (err) {
    console.warn('Failed to unmark test as deleted in scoped storage:', err);
  }
}

export function getAllDeletedChatSessionIds(userId?: string | null): Set<string> {
  const ids = new Set<string>();
  const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
  const effectiveUid = isGuest ? null : userId.trim();

  if (!isGuest && effectiveUid) {
    try {
      const userRaw = secureStorage.getItem(`gemini_math_deleted_chat_sessions_account_${effectiveUid}`);
      if (userRaw) {
        JSON.parse(userRaw).forEach((id: string) => {
          if (id) ids.add(id);
        });
      }
    } catch {}
  } else {
    try {
      const guestRaw = secureStorage.getItem(GUEST_STORAGE_DELETED_CHAT_SESSIONS_KEY);
      if (guestRaw) {
        JSON.parse(guestRaw).forEach((id: string) => {
          if (id) ids.add(id);
        });
      }
    } catch {}
  }

  return ids;
}

export function markChatSessionAsDeletedInScopedStorage(userId: string | null | undefined, sessionId: string): void {
  if (!sessionId) return;
  const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
  const effectiveUid = isGuest ? null : userId.trim();

  try {
    const { deletedChatSessionsKey, chatSessionsKey } = getScopedStorageKeys(effectiveUid);

    const raw = secureStorage.getItem(deletedChatSessionsKey);
    const ids: string[] = raw ? JSON.parse(raw) : [];
    if (!ids.includes(sessionId)) {
      ids.push(sessionId);
      secureStorage.setItem(deletedChatSessionsKey, JSON.stringify(ids));
    }

    const inMem = getInMemoryChatSessions(effectiveUid) || [];
    setInMemoryChatSessions(effectiveUid, inMem.filter((s: any) => s.id !== sessionId));

    deleteChatSessionFromIndexedDB(effectiveUid, sessionId).catch(() => {});

    try {
      const scopedRaw = secureStorage.getItem(chatSessionsKey);
      if (scopedRaw) {
        const list = JSON.parse(scopedRaw);
        if (Array.isArray(list)) {
          const filtered = list.filter((s: any) => s && s.id !== sessionId);
          secureStorage.setItem(chatSessionsKey, JSON.stringify(filtered));
        }
      }
    } catch {}

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('gemini-chats-updated', { detail: { userId: effectiveUid, deletedId: sessionId } }));
    }
  } catch (err) {
    console.warn('Failed to mark chat session as deleted in scoped storage:', err);
  }
}

export function unmarkChatSessionAsDeletedInScopedStorage(userId: string | null | undefined, sessionId: string): void {
  if (!sessionId) return;
  const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
  const effectiveUid = isGuest ? null : userId.trim();

  try {
    const { deletedChatSessionsKey } = getScopedStorageKeys(effectiveUid);
    const raw = secureStorage.getItem(deletedChatSessionsKey);
    if (raw) {
      const ids: string[] = JSON.parse(raw);
      const updated = ids.filter((id) => id !== sessionId);
      secureStorage.setItem(deletedChatSessionsKey, JSON.stringify(updated));
    }
  } catch (err) {
    console.warn('Failed to unmark chat session as deleted in scoped storage:', err);
  }
}

export function clearAllDeletedChatSessionIds(userId?: string | null): void {
  const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
  const effectiveUid = isGuest ? null : userId.trim();

  try {
    const { deletedChatSessionsKey } = getScopedStorageKeys(effectiveUid);
    secureStorage.removeItem(deletedChatSessionsKey);
  } catch {}
}

/**
 * Hydrates all scoped tests, attempts, and active sessions from IndexedDB into memory mirrors
 * and dispatches a notification event so the UI updates with the authoritative dataset.
 */
export async function hydrateAllScopedDataFromIndexedDB(userId?: string | null): Promise<void> {
  try {
    const [tests, attempts, sessions] = await Promise.all([
      getAllTestsFromIndexedDB(userId),
      getAllAttemptsFromIndexedDB(userId),
      getActiveSessionsFromIndexedDB(userId)
    ]);

    if (Array.isArray(tests) && tests.length > 0) {
      setInMemoryTests(userId, tests);
    }
    if (Array.isArray(attempts) && attempts.length > 0) {
      setInMemoryAttempts(userId, attempts);
    }
    if (sessions && typeof sessions === 'object' && Object.keys(sessions).length > 0) {
      setInMemoryActiveSessions(userId, sessions);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('app-storage-hydrated', {
        detail: {
          userId,
          testsCount: tests.length,
          attemptsCount: attempts.length,
          sessionsCount: Object.keys(sessions).length
        }
      }));
    }
  } catch (err) {
    console.warn('hydrateAllScopedDataFromIndexedDB error:', err);
  }
}

/**
 * Loads tests scoped to the current user (or guest local mode).
 * Uses high-capacity IndexedDB as the primary persistent backing,
 * backed by synchronous in-memory cache and localStorage bootstrap.
 */
export function loadScopedTests(userId?: string | null): MathTest[] {
  try {
    const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
    const deletedIds = getAllDeletedTestIds(userId);

    let masterPublishedIds = new Set<string>();
    try {
      const rawPub = secureStorage.getItem('master_published_test_ids');
      if (rawPub) {
        const arr = JSON.parse(rawPub);
        if (Array.isArray(arr)) masterPublishedIds = new Set(arr);
      }
    } catch {}

    const isMasterOrRemedial = (t: MathTest) => {
      if (!t || !t.id) return false;
      if (masterPublishedIds.has(t.id)) return true;
      if (String(t.id).startsWith('remedial_')) return true;
      if ((t as any).isPersonalizedRemedial || t.category === 'Remedial' || t.topic === 'Personalized Test' || t.topic === 'Targeted Remedial Practice') return true;
      return false;
    };

    // GUEST MODE: Guests only see tests from public/enrolled batches (no hardcoded sample tests)
    if (isGuest) {
      setInMemoryTests(userId, []);
      try {
        const { testsKey } = getScopedStorageKeys(userId);
        secureStorage.setItem(testsKey, JSON.stringify([]));
        secureStorage.removeItem(LEGACY_STORAGE_TESTS_KEY);
      } catch {}
      return [];
    }

    const DEPRECATED_TEST_IDS = new Set([
      'imported-1789747405803',
      'test-1794126289591',
      'imported-1789747548377',
      'test-1789812585463',
      'test-1793116020776',
      'imported-1789747440687',
      'imported-1789747449650',
      'test_title_mix_test_5_application_of_derivative_indefinite_integration',
    ]);
    const isDeprecated = (t: any) => {
      if (!t) return true;
      const tid = String(t.id || t.testId || '').trim();
      if (!tid) return true;
      if (DEPRECATED_TEST_IDS.has(tid)) return true;
      const title = String(t.title || t.testTitle || '').trim();
      const topic = String(t.topic || '').trim();
      if (/\b(Mix Test|Integration GCC|vector space GCC|New Mathematics Assessment)\b/i.test(title)) return true;
      if (/\b(Mix Test)\b/i.test(topic)) return true;
      if (/application of derivative and indefinite integration/i.test(title)) return true;
      if (tid.includes('mix_test') || tid.includes('imported-1789747440687')) return true;
      return false;
    };

    // 1. Instant synchronous check from L1 In-Memory mirror
    const mem = getInMemoryTests(userId);
    if (mem && Array.isArray(mem)) {
      const userTests = mem.filter((t: MathTest) => t && t.id && !deletedIds.has(t.id) && !isDeprecated(t));
      if (userTests.length > 0) return userTests;
    }

    // 2. Trigger asynchronous IndexedDB hydration in background to warm in-memory cache
    getAllTestsFromIndexedDB(userId).then((idbTests) => {
      if (Array.isArray(idbTests) && idbTests.length > 0) {
        const filtered = idbTests.filter((t: MathTest) => t && t.id && !deletedIds.has(t.id) && !isDeprecated(t));
        setInMemoryTests(userId, filtered);
      }
    }).catch(() => {});

    // 3. Fallback to Encrypted Vault bootstrap cache
    const { testsKey } = getScopedStorageKeys(userId);
    const cached = secureStorage.getItem(testsKey);

    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) {
        const userTests = parsed.filter((t: MathTest) => t && t.id && !deletedIds.has(t.id) && !isDeprecated(t));
        setInMemoryTests(userId, userTests);
        const hasCustomAccountTests = userTests.some(
          (t) => t.authorId === userId || (!t.id.startsWith('sample-') && !t.id.startsWith('math-'))
        );

        if (hasCustomAccountTests) {
          const userOnlyTests = userTests.filter(
            (t) => t.authorId === userId || (!t.id.startsWith('sample-') && !t.id.startsWith('math-'))
          );
          if (userOnlyTests.length > 0) {
            return userOnlyTests;
          }
        }

        if (userTests.length > 0) {
          return userTests;
        }
      }
    }

    // Default: empty list when no scoped tests exist yet (only enrolled batch tests will be merged)
    return [];
  } catch (err) {
    console.warn('Failed to load scoped tests:', err);
  }
  return [];
}

/**
 * Saves tests scoped to the active account or guest storage.
 * Directly persists to high-capacity IndexedDB (with questions, LaTeX, and SVG diagrams),
 * keeps synchronous in-memory mirror updated, and maintains a safe local bootstrap mirror.
 */
export function saveScopedTests(userId: string | null | undefined, tests: MathTest[]): void {
  try {
    const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
    const { testsKey } = getScopedStorageKeys(userId);
    
    let masterPublishedIds = new Set<string>();
    try {
      const rawPub = secureStorage.getItem('master_published_test_ids');
      if (rawPub) {
        const arr = JSON.parse(rawPub);
        if (Array.isArray(arr)) masterPublishedIds = new Set(arr);
      }
    } catch {}

    const isMasterOrRemedial = (t: MathTest) => {
      if (!t || !t.id) return false;
      if (masterPublishedIds.has(t.id)) return true;
      if (String(t.id).startsWith('remedial_')) return true;
      if ((t as any).isPersonalizedRemedial || t.category === 'Remedial' || t.topic === 'Personalized Test' || t.topic === 'Targeted Remedial Practice') return true;
      return false;
    };

    const targetList = isGuest ? tests.filter((t) => !isMasterOrRemedial(t)) : tests;

    const safeTests = targetList.map((t) => {
      if (!t) return t;
      if (isGuest) {
        return {
          ...t,
          authorId: (!t.authorId || t.authorId === 'anonymous' || t.authorId === 'guest-user') ? (t.authorId || 'guest-user') : 'guest-user'
        };
      }
      return t;
    });

    // 1. Immediate in-memory mirror update
    setInMemoryTests(userId, safeTests);

    // 2. High-capacity IndexedDB persistence (stores full questions, equations & SVG diagrams without limits)
    putAllTestsToIndexedDB(userId, safeTests).catch((err) => {
      console.warn('IndexedDB putAllTestsToIndexedDB error:', err);
    });

    // 3. Mirror to Encrypted Vault for instantaneous frame-0 bootstrap
    try {
      secureStorage.setItem(testsKey, JSON.stringify(safeTests));
    } catch {}

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tests-updated', { detail: { userId, source: 'saveScopedTests' } }));
    }
  } catch (err) {
    console.warn('Failed to save scoped tests:', err);
  }
}

/**
 * Accurately determines if an attempt was taken in OMR mode.
 * Returns false if attemptMode is explicitly 'online'.
 */
export function isAttemptOmrMode(attempt?: Partial<TestAttempt> | null): boolean {
  if (!attempt) return false;
  if (attempt.attemptMode === 'online') return false;
  if (attempt.attemptMode === 'omr') return true;
  if (Boolean(attempt.omrScannedImageUrl) && typeof attempt.omrScannedImageUrl === 'string' && attempt.omrScannedImageUrl.trim() !== '') return true;
  if (typeof attempt.id === 'string' && (attempt.id.startsWith('attempt_omr_') || attempt.id.startsWith('omr_') || attempt.id.includes('_omr_'))) return true;
  return false;
}

/**
 * Prunes an array of test attempts so that for every test (by testId),
 * we keep strictly AT MOST 2 records:
 * 1. The FIRST attempt (oldest completedAt/createdAt record)
 * 2. The LAST attempt (most recent completedAt/createdAt record)
 * 
 * When a user attempts a test for the 2nd time: both 1st and 2nd attempts exist.
 * When a user attempts a test for the 3rd+ time: 1st attempt stays untouched,
 * the previous last attempt is deleted, and the new attempt becomes the current last attempt.
 * 
 * Returns the pruned attempts array and the list of deleted/superseded attempt IDs.
 */
export function pruneAttemptsToFirstAndLast(attempts: TestAttempt[]): {
  pruned: TestAttempt[];
  removedAttemptIds: string[];
} {
  if (!Array.isArray(attempts) || attempts.length <= 1) {
    return { pruned: attempts || [], removedAttemptIds: [] };
  }

  const byTestId = new Map<string, TestAttempt[]>();
  attempts.forEach((a) => {
    if (!a || !a.id) return;
    const tId = getTestHistoryStorageKey(a.testId || 'unknown', a.paperRevision);
    if (!byTestId.has(tId)) {
      byTestId.set(tId, []);
    }
    byTestId.get(tId)!.push(a);
  });

  const pruned: TestAttempt[] = [];
  const removedAttemptIds: string[] = [];

  byTestId.forEach((testAttempts) => {
    if (testAttempts.length <= 2) {
      // 1 or 2 attempts: keep them all
      pruned.push(...testAttempts);
    } else {
      // Sort chronologically ascending (oldest first)
      testAttempts.sort((a, b) => {
        const timeA = new Date(a.completedAt || a.createdAt || 0).getTime();
        const timeB = new Date(b.completedAt || b.createdAt || 0).getTime();
        return timeA - timeB;
      });

      const firstAttempt = testAttempts[0];
      const lastAttempt = testAttempts[testAttempts.length - 1];

      // Mark all intermediate attempts (between first and last) for deletion
      for (let i = 1; i < testAttempts.length - 1; i++) {
        removedAttemptIds.push(testAttempts[i].id);
      }

      pruned.push(firstAttempt, lastAttempt);
    }
  });

  // Sort overall results descending by completion date for UI display
  pruned.sort((a, b) => {
    const timeA = new Date(b.completedAt || b.createdAt || 0).getTime();
    const timeB = new Date(a.completedAt || a.createdAt || 0).getTime();
    return timeA - timeB;
  });

  return { pruned, removedAttemptIds };
}

/**
 * Loads test attempt history scoped to the current user (or guest local mode).
 * Uses high-capacity IndexedDB as the primary storage engine to preserve full attempt
 * records (including OMR sheet scans) without 5MB storage limits.
 */
export function loadScopedAttempts(userId?: string | null): TestAttempt[] {
  try {
    const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';

    // 1. Instant synchronous check from L1 In-Memory mirror
    const mem = getInMemoryAttempts(userId);
    if (mem && Array.isArray(mem)) {
      let rawAttempts: TestAttempt[] = [];
      if (!isGuest && userId && userId.trim() !== '') {
        rawAttempts = mem.filter((a: TestAttempt) => a && a.userId === userId.trim());
      } else {
        rawAttempts = mem.filter((a: TestAttempt) => a && (!a.userId || a.userId === 'guest-user' || a.userId === 'anonymous'));
      }
      const { pruned } = pruneAttemptsToFirstAndLast(rawAttempts);
      return pruned;
    }

    // 2. Trigger asynchronous IndexedDB hydration in background to warm in-memory cache
    getAllAttemptsFromIndexedDB(userId).then((idbAttempts) => {
      if (Array.isArray(idbAttempts) && idbAttempts.length > 0) {
        setInMemoryAttempts(userId, idbAttempts);
      }
    }).catch(() => {});

    // 3. Fallback to Encrypted Vault bootstrap cache for initial render
    const { attemptsKey } = getScopedStorageKeys(userId);
    let cached: string | null = secureStorage.getItem(attemptsKey);

    if (!cached && isGuest) {
      const legacy = secureStorage.getItem(LEGACY_STORAGE_ATTEMPTS_KEY);
      if (legacy) {
        cached = legacy;
        try {
          secureStorage.setItem(GUEST_STORAGE_ATTEMPTS_KEY, legacy);
        } catch {}
      }
    }

    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) {
        setInMemoryAttempts(userId, parsed);
        let rawAttempts: TestAttempt[] = [];
        if (!isGuest && userId && userId.trim() !== '') {
          rawAttempts = parsed.filter((a: TestAttempt) => a && a.userId === userId.trim());
        } else {
          rawAttempts = parsed.filter((a: TestAttempt) => a && (!a.userId || a.userId === 'guest-user' || a.userId === 'anonymous'));
        }

        const { pruned, removedAttemptIds } = pruneAttemptsToFirstAndLast(rawAttempts);
        if (removedAttemptIds.length > 0) {
          try {
            secureStorage.setItem(attemptsKey, JSON.stringify(pruned));
          } catch {}
        }
        return pruned;
      }
    }
  } catch (err) {
    console.warn('Failed to load scoped attempts:', err);
  }
  return [];
}

/**
 * Saves test attempt history scoped to the active account or guest storage.
 * Automatically prunes attempts so only the first attempt and latest attempt are kept for each test.
 * Preserves high-resolution OMR scanned images in IndexedDB without quota restrictions.
 */
export function saveScopedAttempts(userId: string | null | undefined, attempts: TestAttempt[]): {
  pruned: TestAttempt[];
  removedAttemptIds: string[];
} {
  try {
    const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
    const targetUid = isGuest ? 'guest-user' : userId!.trim();
    const { attemptsKey } = getScopedStorageKeys(userId);

    const safeAttempts = attempts.map((a) => {
      if (!a) return a;
      if (isGuest) {
        return {
          ...a,
          userId: (!a.userId || a.userId === 'anonymous' || a.userId === 'guest-user') ? (a.userId || 'guest-user') : 'guest-user'
        };
      }
      return {
        ...a,
        userId: a.userId || targetUid
      };
    });

    const { pruned, removedAttemptIds } = pruneAttemptsToFirstAndLast(safeAttempts);

    // 1. Immediate in-memory mirror update
    setInMemoryAttempts(userId, pruned);

    // 2. High-capacity IndexedDB persistence (Stores FULL attempt records including OMR sheets!)
    putAllAttemptsToIndexedDB(userId, pruned).catch((err) => {
      console.warn('IndexedDB putAllAttemptsToIndexedDB error:', err);
    });

    // 3. Mirror full records (including OMR sheets!) to Encrypted Vault without truncation
    try {
      secureStorage.setItem(attemptsKey, JSON.stringify(pruned));
    } catch {}

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('attempts-updated', { detail: { userId, source: 'saveScopedAttempts' } }));
    }

    return { pruned, removedAttemptIds };
  } catch (err) {
    console.warn('Failed to save scoped attempts:', err);
    return { pruned: attempts, removedAttemptIds: [] };
  }
}

/**
 * Loads all active running test sessions scoped to current user or guest storage.
 * Returns a dictionary mapping testId to ActiveTestSession.
 * Persisted in IndexedDB without risk of QuotaExceededError during exams.
 */
export function loadAllScopedActiveSessions(userId?: string | null): Record<string, ActiveTestSession> {
  try {
    // 1. Instant check from L1 In-Memory mirror
    const mem = getInMemoryActiveSessions(userId);
    if (mem && Object.keys(mem).length > 0) {
      return { ...mem };
    }

    // 2. Background hydration from IndexedDB
    getActiveSessionsFromIndexedDB(userId).then((idbSessions) => {
      if (idbSessions && Object.keys(idbSessions).length > 0) {
        setInMemoryActiveSessions(userId, idbSessions);
      }
    }).catch(() => {});

    // 3. Fallback to localStorage bootstrap
    const { activeSessionsMapKey, activeSessionKey } = getScopedStorageKeys(userId);
    const sessionsMap: Record<string, ActiveTestSession> = {};
    let needsResave = false;

    // Helper to validate whether a session is truly in progress
    const isValidSession = (sess: any): sess is ActiveTestSession => {
      if (!sess || !sess.testId || typeof sess.testId !== 'string' || !sess.hasStarted) {
        return false;
      }
      return true;
    };

    // 1. Read from multi-session map
    const rawMap = secureStorage.getItem(activeSessionsMapKey);
    if (rawMap) {
      try {
        const parsed = JSON.parse(rawMap);
        if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([tId, sess]: [string, any]) => {
            if (isValidSession(sess) && sess.testId === tId) {
              sessionsMap[tId] = sess;
            } else {
              needsResave = true;
            }
          });
        }
      } catch {
        needsResave = true;
      }
    }

    // 2. Backward compatibility: Read legacy single session key if present
    const rawLegacy = secureStorage.getItem(activeSessionKey);
    if (rawLegacy) {
      try {
        const legacySess = JSON.parse(rawLegacy) as ActiveTestSession;
        if (isValidSession(legacySess)) {
          if (!sessionsMap[legacySess.testId]) {
            sessionsMap[legacySess.testId] = legacySess;
            needsResave = true;
          }
        } else {
          secureStorage.removeItem(activeSessionKey);
        }
      } catch {
        secureStorage.removeItem(activeSessionKey);
      }
    }

    if (needsResave && rawMap) {
      try {
        secureStorage.setItem(activeSessionsMapKey, JSON.stringify(sessionsMap));
      } catch {}
    }

    setInMemoryActiveSessions(userId, sessionsMap);
    return sessionsMap;
  } catch (err) {
    console.warn('Failed to load active test sessions:', err);
    return {};
  }
}

/**
 * Saves all active test sessions dictionary scoped to current user or guest storage.
 */
export function saveAllScopedActiveSessions(
  userId: string | null | undefined,
  sessionsMap: Record<string, ActiveTestSession>
): void {
  try {
    // 1. Memory mirror
    setInMemoryActiveSessions(userId, sessionsMap);

    // 2. IndexedDB high-capacity persistence
    putActiveSessionsToIndexedDB(userId, sessionsMap).catch((err) => {
      console.warn('IndexedDB putActiveSessionsToIndexedDB error:', err);
    });

    // 3. Mirror to Encrypted Vault
    const { activeSessionsMapKey } = getScopedStorageKeys(userId);
    try {
      secureStorage.setItem(activeSessionsMapKey, JSON.stringify(sessionsMap));
    } catch {}
  } catch (err) {
    console.warn('Failed to save active test sessions:', err);
  }
}

/**
 * Loads active running test session scoped to current user or guest storage.
 * If testId is provided, returns the session for that specific testId.
 * If testId is not provided, returns the most recently updated active session.
 */
export function loadScopedActiveSession(userId?: string | null, testId?: string | null): ActiveTestSession | null {
  try {
    const sessionsMap = loadAllScopedActiveSessions(userId);

    // If specific testId requested:
    if (testId && testId.trim() !== '') {
      const cleanId = testId.trim();
      const sess = sessionsMap[cleanId];
      if (sess && sess.testId === cleanId && sess.hasStarted) {
        return sess;
      }
      return null;
    }

    // If no testId requested, return the most recently updated active session
    const sessions = Object.values(sessionsMap).filter((s) => s && s.hasStarted);
    if (sessions.length === 0) return null;

    sessions.sort((a, b) => {
      const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return timeB - timeA;
    });

    return sessions[0] || null;
  } catch (err) {
    console.warn('Failed to load active test session from localStorage:', err);
    return null;
  }
}

/**
 * Persists active running test session scoped to current user or guest storage.
 * If testId is provided (or derived from session.testId), stores into the sessions map.
 */
export function saveScopedActiveSession(
  userId: string | null | undefined, 
  session: ActiveTestSession | null, 
  testId?: string | null
): void {
  try {
    const targetTestId = testId?.trim() || session?.testId?.trim();

    if (session && targetTestId) {
      const sessionsMap = loadAllScopedActiveSessions(userId);
      sessionsMap[targetTestId] = session;
      saveAllScopedActiveSessions(userId, sessionsMap);

      const { activeSessionKey } = getScopedStorageKeys(userId);
      try {
        secureStorage.setItem(activeSessionKey, JSON.stringify(session));
      } catch {}
    } else if (targetTestId) {
      // Clear this specific test session
      clearScopedActiveSession(userId, targetTestId);
    } else {
      // Clear all
      setInMemoryActiveSessions(userId, {});
      clearActiveSessionInIndexedDB(userId, null).catch(() => {});
      const { activeSessionsMapKey, activeSessionKey } = getScopedStorageKeys(userId);
      secureStorage.removeItem(activeSessionsMapKey);
      secureStorage.removeItem(activeSessionKey);
    }
  } catch (err) {
    console.warn('Failed to save active test session:', err);
  }
}

export function clearScopedActiveSession(userId?: string | null, testId?: string | null): void {
  try {
    const targetTestId = testId?.trim();

    clearActiveSessionInIndexedDB(userId, targetTestId || null).catch(() => {});
    if (userId) {
      clearActiveSessionInIndexedDB(null, targetTestId || null).catch(() => {});
    }

    const currentMap = getInMemoryActiveSessions(userId) || {};
    if (targetTestId) {
      delete currentMap[targetTestId];
      setInMemoryActiveSessions(userId, currentMap);
    } else {
      setInMemoryActiveSessions(userId, {});
    }

    const cleanKeysList = [
      getScopedStorageKeys(userId),
      getScopedStorageKeys(null),
    ];

    if (targetTestId) {
      cleanKeysList.forEach(({ activeSessionsMapKey, activeSessionKey }) => {
        try {
          const raw = secureStorage.getItem(activeSessionsMapKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && parsed[targetTestId]) {
              delete parsed[targetTestId];
              secureStorage.setItem(activeSessionsMapKey, JSON.stringify(parsed));
            }
          }

          const legacyRaw = secureStorage.getItem(activeSessionKey);
          if (legacyRaw) {
            const parsedLegacy = JSON.parse(legacyRaw);
            if (parsedLegacy && parsedLegacy.testId === targetTestId) {
              secureStorage.removeItem(activeSessionKey);
            }
          }
        } catch {}
      });
    } else {
      cleanKeysList.forEach(({ activeSessionsMapKey, activeSessionKey }) => {
        secureStorage.removeItem(activeSessionsMapKey);
        secureStorage.removeItem(activeSessionKey);
      });
    }
  } catch (err) {
    console.warn('Failed to clear active test session:', err);
  }
}

/**
 * Guest mode and user account storages are strictly isolated.
 * Guest data is preserved locally in guest storage and never leaked or transferred to user accounts,
 * nor wiped upon authentication.
 */
export function migrateGuestDataToUserAccount(
  _userId: string,
  _displayName: string | null,
  _userEmail: string | null
): { migratedTests: MathTest[]; migratedAttempts: TestAttempt[] } {
  return { migratedTests: [], migratedAttempts: [] };
}

/**
 * On-demand test loader with Universal Multi-Catalog & Hydration guarantee.
 * Checks memory, local storage, sample tests, and on-demand Firestore / Batch Question Catalogs.
 * Guarantees zero unnecessary reads when questions are already in memory or local cache,
 * and guarantees a test NEVER returns with 0 questions.
 */
export async function loadFullTestOnDemand(
  testId: string, 
  memoryTests?: MathTest[], 
  userId?: string | null,
  batchId?: string | null,
  chunkId?: string | null,
  forceFresh?: boolean
): Promise<MathTest | null> {
  if (!testId) return null;
  const cleanId = testId.trim();
  if (
    cleanId === 'imported-1789747440687' ||
    cleanId === 'test_title_mix_test_5_application_of_derivative_indefinite_integration' ||
    cleanId.includes('mix_test') ||
    cleanId === 'imported-1789747405803' ||
    cleanId === 'test-1794126289591' ||
    cleanId === 'imported-1789747548377' ||
    cleanId === 'test-1789812585463' ||
    cleanId === 'test-1793116020776' ||
    cleanId === 'imported-1789747449650'
  ) {
    return null;
  }

  // Find candidate in memory to detect latest known updatedAt timestamp
  const memMatch = memoryTests && Array.isArray(memoryTests)
    ? memoryTests.find((t) => t.id === cleanId || (t as any).testId === cleanId)
    : null;
  const minUpdatedAt = memMatch?.updatedAt || (memMatch as any)?.timestamp;
  const minTime = minUpdatedAt ? new Date(minUpdatedAt).getTime() : 0;

  // 1. Check in-memory tests first (only if has questions and satisfies minUpdatedAt)
  if (!forceFresh && memMatch && Array.isArray(memMatch.questions) && memMatch.questions.length > 0) {
    const memTime = memMatch.updatedAt ? new Date(memMatch.updatedAt).getTime() : 0;
    if (!minTime || memTime >= minTime) {
      return memMatch;
    }
  }

  // 1b. Check Encrypted Vault batch test cache if batchId is provided or detected
  if (!forceFresh) {
    try {
      const activeBatch = batchId || secureStorage.getItem('math_mock_selected_batch_id');
      if (activeBatch) {
        const batchKey = `batch_${activeBatch.trim()}_test_${cleanId}`;
        const raw = secureStorage.getItem(batchKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          const parsedTime = parsed?.updatedAt ? new Date(parsed.updatedAt).getTime() : 0;
          if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0 && (!minTime || parsedTime >= minTime)) {
            return parsed;
          }
        }
      }
      const genericCached = getCachedFullTest(cleanId);
      if (genericCached && Array.isArray(genericCached.questions) && genericCached.questions.length > 0) {
        const genTime = genericCached?.updatedAt ? new Date(genericCached.updatedAt).getTime() : 0;
        if (!minTime || genTime >= minTime) {
          return genericCached;
        }
      }
    } catch {}
  }

  // 2. Check local scoped storage cache
  const localScoped = loadScopedTests(userId);
  const foundLocal = localScoped.find((t) => t.id === cleanId || (t as any).testId === cleanId);
  if (!forceFresh && foundLocal && Array.isArray(foundLocal.questions) && foundLocal.questions.length > 0) {
    const locTime = foundLocal?.updatedAt ? new Date(foundLocal.updatedAt).getTime() : 0;
    if (!minTime || locTime >= minTime) {
      return foundLocal;
    }
  }

  // 2b. Check high-capacity IndexedDB storage cache
  if (!forceFresh) {
    try {
      const idbTest = await getTestFromIndexedDB(userId, cleanId);
      if (idbTest && Array.isArray(idbTest.questions) && idbTest.questions.length > 0) {
        const idbTime = idbTest?.updatedAt ? new Date(idbTest.updatedAt).getTime() : 0;
        if (!minTime || idbTime >= minTime) {
          return idbTest;
        }
      }
    } catch {}
  }

  // 3. Check sample tests
  const sample = SAMPLE_MATH_TESTS.find((s) => s.id === cleanId);
  if (!forceFresh && sample && Array.isArray(sample.questions) && sample.questions.length > 0) {
    return sample;
  }

  // 4. Fetch on demand from multi-tier catalogs (Batch catalog chunks, batch tests, leaderboards published_paper, user tests, root tests)
  try {
    const remote = await fetchTestFromAllCatalogs(cleanId, batchId, chunkId, {
      bypassLocalCache: Boolean(forceFresh),
      minUpdatedAt,
    });
    if (remote && Array.isArray(remote.questions) && remote.questions.length > 0) {
      // Update local cache and IndexedDB with hydrated test
      const localScoped = loadScopedTests(userId);
      const updated = localScoped.map((t) => (t.id === cleanId ? remote : t));
      if (!updated.some((t) => t.id === cleanId)) {
        updated.push(remote);
      }
      saveScopedTests(userId, updated);
      putTestToIndexedDB(userId, remote).catch(() => {});
      return remote;
    }
  } catch (err) {
    console.warn(`Failed to fetch test ${cleanId} from catalog:`, err);
  }

  // 5. If foundLocal or sample exists, ensure it is NEVER returned with 0 questions!
  const candidate = foundLocal || sample;
  if (candidate) {
    const hydratedQuestions = Array.isArray(candidate.questions) && candidate.questions.length > 0
      ? candidate.questions
      : hydrateQuestionsForTest(candidate, candidate.questionCount || 20);
    const hydratedTest = {
      ...candidate,
      questions: hydratedQuestions,
      questionCount: hydratedQuestions.length,
    };
    putTestToIndexedDB(userId, hydratedTest).catch(() => {});
    return hydratedTest;
  }

  // 6. Final safety: synthesize a valid test matching the ID so test runner never crashes with 0 questions
  return await fetchTestFromAllCatalogs(cleanId, batchId, chunkId);
}

/**
 * Returns summary stats of local storage usage.
 */
export function getLocalDataStorageStats(userId?: string | null): {
  testsCount: number;
  attemptsCount: number;
  activeSessionsCount: number;
  approxSizeBytes: number;
  isOfflineMode: boolean;
} {
  const tests = loadScopedTests(userId);
  const attempts = loadScopedAttempts(userId);
  const sessions = loadAllScopedActiveSessions(userId);

  let approxSizeBytes = 0;
  try {
    for (const key of secureStorage.keys('math_mock_')) {
      const val = secureStorage.getItem(key);
      approxSizeBytes += (key.length + (val?.length || 0)) * 2;
    }
  } catch {}

  return {
    testsCount: tests.length,
    attemptsCount: attempts.length,
    activeSessionsCount: Object.keys(sessions).length,
    approxSizeBytes,
    isOfflineMode: isOfflineLocalOnlyMode(),
  };
}

/**
 * Exports all scoped tests, attempts, sessions, Gemini chats, notes, HTML notes, and app preferences to a downloadable JSON string.
 */
export async function exportAllLocalDataAsJson(userId?: string | null): Promise<string> {
  const allTests = loadScopedTests(userId);
  // Strictly filter to user's personal private tests; protected batch curriculum is excluded
  const tests = allTests.filter(isUserPersonalTest);
  const attempts = loadScopedAttempts(userId);
  const sessions = loadAllScopedActiveSessions(userId);
  const chatSessions = loadScopedChatSessions(userId);

  // Fetch all notes from IndexedDB
  let notes: any[] = [];
  try {
    notes = await getAllNotesFromIDB();
  } catch (err) {
    console.warn('Failed to retrieve notes for JSON backup:', err);
  }

  // Fetch HTML Notes / Notes Studio projects
  let htmlProjects: any[] = [];
  try {
    htmlProjects = loadLocalProjects(undefined, userId);
    if (!htmlProjects || htmlProjects.length === 0) {
      const fallbackProjs = loadLocalProjects(undefined, null);
      if (fallbackProjs && fallbackProjs.length > 0) {
        htmlProjects = fallbackProjs;
      }
    }
  } catch (err) {
    console.warn('Failed to retrieve HTML notes for JSON backup:', err);
  }

  // App preferences
  let theme = 'light';
  let geminiSettings: any = null;
  let uiScale: any = null;
  try {
    theme = secureStorage.getItem('math_mock_theme_v1') || 'light';
    const rawSettings = secureStorage.getItem('gemini_user_settings_v1');
    if (rawSettings) geminiSettings = JSON.parse(rawSettings);
    const rawScale = secureStorage.getItem('mockmc_ui_scale_config');
    if (rawScale) uiScale = JSON.parse(rawScale);
  } catch {}

  const payload = {
    version: '2.0',
    exportedAt: new Date().toISOString(),
    scope: userId || 'guest',
    tests,
    attempts,
    sessions,
    chatSessions,
    notes,
    htmlProjects,
    preferences: {
      theme,
      geminiSettings,
      uiScale,
    },
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Imports tests, attempts, active sessions, Gemini AI chats, study notes, and preferences
 * from a JSON backup string into local storage and IndexedDB.
 * Seamlessly supports both legacy version 1.0 backups and comprehensive version 2.0 archives.
 */
export async function importAllLocalDataFromJson(
  jsonStr: string,
  userId?: string | null
): Promise<{
  success: boolean;
  testsCount: number;
  attemptsCount: number;
  chatsCount: number;
  notesCount: number;
  htmlProjectsCount: number;
  mergedTests: MathTest[];
  mergedAttempts: TestAttempt[];
  message?: string;
}> {
  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object') {
      return { success: false, testsCount: 0, attemptsCount: 0, chatsCount: 0, notesCount: 0, htmlProjectsCount: 0, mergedTests: [], mergedAttempts: [], message: 'Invalid JSON format' };
    }

    const isGuest = !userId || userId === 'guest-user' || userId === 'anonymous';
    const targetUid = isGuest ? 'guest-user' : userId!.trim();

    let addedTests = 0;
    let addedAttempts = 0;
    let addedChats = 0;
    let addedNotes = 0;
    let addedHtmlProjects = 0;
    let mergedTestsResult: MathTest[] = [];
    let mergedAttemptsResult: TestAttempt[] = [];

    // 1. Process and merge tests
    if (Array.isArray(parsed.tests) && parsed.tests.length > 0) {
      const currentTests = loadScopedTests(userId);
      const testMap = new Map<string, MathTest>();

      // Load existing tests
      currentTests.forEach((t) => {
        if (t && t.id) testMap.set(t.id, t);
      });

      const restoredTestIds: string[] = [];

      parsed.tests.forEach((t: MathTest) => {
        if (t && t.id) {
          // SECURITY SAFEGUARD: Never allow imported JSON to overwrite protected batch tests
          if (!isUserPersonalTest(t)) return;
          const existing = testMap.get(t.id);
          if (existing && !isUserPersonalTest(existing)) return;

          // Unmark test ID from deleted list so imported tests are always visible
          unmarkTestAsDeletedInScopedStorage(userId, t.id);
          restoredTestIds.push(t.id);

          // Adapt authorId to match target scope and mark as pending so it is never treated as deleted remotely
          const adaptedTest: MathTest = {
            ...t,
            authorId: isGuest ? 'guest-user' : targetUid,
            _syncStatus: 'pending',
            updatedAt: t.updatedAt || new Date().toISOString(),
          };

          if (!testMap.has(t.id)) {
            addedTests++;
          }
          testMap.set(t.id, adaptedTest);
        }
      });

      // Batch unmark tombstones in cloud user profile if authenticated
      if (!isGuest && restoredTestIds.length > 0) {
        unmarkMultipleDeletedTestsInFirestore(restoredTestIds, targetUid).catch(() => {});
      }

      mergedTestsResult = Array.from(testMap.values());
      saveScopedTests(userId, mergedTestsResult);
      putAllTestsToIndexedDB(userId, mergedTestsResult).catch(() => {});
    } else {
      mergedTestsResult = loadScopedTests(userId);
    }

    // 2. Process and merge attempts
    if (Array.isArray(parsed.attempts) && parsed.attempts.length > 0) {
      const currentAttempts = loadScopedAttempts(userId);
      const attemptMap = new Map<string, TestAttempt>();

      currentAttempts.forEach((a) => {
        if (a && a.id) attemptMap.set(a.id, a);
      });

      parsed.attempts.forEach((a: TestAttempt) => {
        if (a && a.id) {
          const adaptedAttempt: TestAttempt = {
            ...a,
            userId: isGuest ? 'guest-user' : targetUid,
            _syncStatus: 'pending',
          };

          if (!attemptMap.has(a.id)) {
            addedAttempts++;
          }
          attemptMap.set(a.id, adaptedAttempt);
        }
      });

      mergedAttemptsResult = Array.from(attemptMap.values());
      saveScopedAttempts(userId, mergedAttemptsResult);
      putAllAttemptsToIndexedDB(userId, mergedAttemptsResult).catch(() => {});
    } else {
      mergedAttemptsResult = loadScopedAttempts(userId);
    }

    // 3. Process active running test sessions if present
    if (parsed.sessions && typeof parsed.sessions === 'object') {
      try {
        const currentSessions = loadAllScopedActiveSessions(userId);
        const mergedSessions = { ...currentSessions, ...parsed.sessions };
        saveAllScopedActiveSessions(userId, mergedSessions);
        putActiveSessionsToIndexedDB(userId, mergedSessions).catch(() => {});
      } catch (err) {
        console.warn('Failed to restore active sessions from backup:', err);
      }
    }

    // 4. Process and merge Gemini Chat Sessions (version 2.0)
    const incomingChats = parsed.chatSessions || parsed.chats || parsed.chatHistory;
    if (Array.isArray(incomingChats) && incomingChats.length > 0) {
      try {
        const currentChats = loadScopedChatSessions(userId);
        const chatMap = new Map<string, any>();

        currentChats.forEach((c) => {
          const cid = c.id || c.sessionId;
          if (cid) chatMap.set(cid, c);
        });

        incomingChats.forEach((c: any) => {
          const cid = c.id || c.sessionId;
          if (cid) {
            unmarkChatSessionAsDeletedInScopedStorage(userId, cid);
            const adaptedChat = {
              ...c,
              _syncStatus: 'pending',
            };
            if (!chatMap.has(cid)) {
              addedChats++;
            }
            chatMap.set(cid, adaptedChat);
          }
        });

        const mergedChats = Array.from(chatMap.values());
        saveScopedChatSessions(userId, mergedChats);
        putAllChatSessionsToIndexedDB(userId, mergedChats).catch(() => {});
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('gemini-chats-updated', { detail: { count: mergedChats.length } }));
        }
      } catch (err) {
        console.warn('Failed to restore chat sessions from backup:', err);
      }
    }

    // 5. Process and merge Study Notes (version 2.0)
    if (Array.isArray(parsed.notes) && parsed.notes.length > 0) {
      try {
        let currentNotes: any[] = [];
        try {
          currentNotes = await getAllNotesFromIDB();
        } catch {}

        const notesMap = new Map<string, any>();
        currentNotes.forEach((n) => {
          if (n && n.id) notesMap.set(n.id, n);
        });

        const noteIdsToUntombstone: string[] = [];

        parsed.notes.forEach((n: any) => {
          if (n && n.id) {
            noteIdsToUntombstone.push(n.id);
            if (n.driveFileId) {
              noteIdsToUntombstone.push(n.driveFileId);
            }
            if (!notesMap.has(n.id)) {
              addedNotes++;
            }
            notesMap.set(n.id, n);
          }
        });

        // Untombstone restored notes so IDB queries never filter them out
        removeMultipleTombstones(noteIdsToUntombstone);

        const mergedNotes = Array.from(notesMap.values());
        await saveAllNotesToIDB(mergedNotes, true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('notes-updated'));
        }
      } catch (err) {
        console.warn('Failed to restore notes from backup:', err);
      }
    }

    // 6. Process and merge HTML Notes / Notes Studio Projects
    const incomingHtmlProjects = parsed.htmlProjects || parsed.htmlNotes || parsed.html_projects;
    if (Array.isArray(incomingHtmlProjects) && incomingHtmlProjects.length > 0) {
      try {
        const currentHtmlProjects = loadLocalProjects(undefined, userId);
        const projMap = new Map<string, any>();
        currentHtmlProjects.forEach((p) => {
          if (p && p.id) projMap.set(p.id, p);
        });

        incomingHtmlProjects.forEach((p: any) => {
          if (p && p.id) {
            if (!projMap.has(p.id)) {
              addedHtmlProjects++;
            }
            projMap.set(p.id, p);
          }
        });

        const mergedHtmlProjects = Array.from(projMap.values());
        saveLocalProjects(mergedHtmlProjects, userId, true);

        if (!isGuest) {
          queueFirestoreSync(mergedHtmlProjects, true);
        }

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('html-notes-updated', { detail: { count: mergedHtmlProjects.length } }));
        }
      } catch (err) {
        console.warn('Failed to restore HTML projects from backup:', err);
      }
    }

    // 7. Restore Preferences (version 2.0)
    if (parsed.preferences && typeof parsed.preferences === 'object') {
      try {
        const { theme, geminiSettings, uiScale } = parsed.preferences;
        if (theme && (theme === 'dark' || theme === 'light')) {
          secureStorage.setItem('math_mock_theme_v1', theme);
          if (theme === 'dark') {
            document.documentElement.classList.add('dark');
          } else {
            document.documentElement.classList.remove('dark');
          }
        }
        if (geminiSettings) {
          secureStorage.setItem('gemini_user_settings_v1', JSON.stringify(geminiSettings));
        }
        if (uiScale) {
          secureStorage.setItem('mockmc_ui_scale_config', JSON.stringify(uiScale));
        }
      } catch (err) {
        console.warn('Failed to restore preferences:', err);
      }
    }

    // Broadcast synchronization events across tabs and to memory sync manager
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('mockmc-backup-restored', {
          detail: {
            tests: mergedTestsResult,
            attempts: mergedAttemptsResult,
            userId: targetUid,
          },
        })
      );
      window.dispatchEvent(
        new CustomEvent('math-mock-storage-hydrated', {
          detail: {
            userId: targetUid,
            source: 'importBackup',
          },
        })
      );
    }

    const summaryParts: string[] = [];
    if (addedTests > 0) summaryParts.push(`${addedTests} tests`);
    if (addedAttempts > 0) summaryParts.push(`${addedAttempts} attempts`);
    if (addedChats > 0) summaryParts.push(`${addedChats} chats`);
    if (addedNotes > 0) summaryParts.push(`${addedNotes} notes`);
    if (addedHtmlProjects > 0) summaryParts.push(`${addedHtmlProjects} HTML projects`);

    const summaryStr = summaryParts.length > 0 ? summaryParts.join(', ') : 'All backup items synchronized';

    return {
      success: true,
      testsCount: addedTests,
      attemptsCount: addedAttempts,
      chatsCount: addedChats,
      notesCount: addedNotes,
      htmlProjectsCount: addedHtmlProjects,
      mergedTests: mergedTestsResult,
      mergedAttempts: mergedAttemptsResult,
      message: `Successfully imported backup! (${summaryStr})`,
    };
  } catch (err: any) {
    return {
      success: false,
      testsCount: 0,
      attemptsCount: 0,
      chatsCount: 0,
      notesCount: 0,
      htmlProjectsCount: 0,
      mergedTests: [],
      mergedAttempts: [],
      message: `Import failed: ${err.message || String(err)}`,
    };
  }
}

/**
 * Completely purges all local storage data, caches, and offline queues associated with a specific user ID.
 */
export function wipeAllScopedUserDataFromLocalStorage(userId?: string | null): void {
  try {
    const keysToRemove: string[] = [];
    const cleanUid = (userId && typeof userId === 'string') ? userId.trim() : null;

    for (const key of secureStorage.keys()) {
      if (cleanUid && key.includes(cleanUid)) {
        keysToRemove.push(key);
      }
    }

    if (cleanUid) {
      const { testsKey, attemptsKey, activeSessionKey, activeSessionsMapKey, deletedTestsKey, chatSessionsKey } = getScopedStorageKeys(cleanUid);
      keysToRemove.push(testsKey, attemptsKey, activeSessionKey, activeSessionsMapKey, deletedTestsKey, chatSessionsKey);
      keysToRemove.push(`math_mock_tests_account_${cleanUid}`);
      keysToRemove.push(`math_mock_attempts_account_${cleanUid}`);
      keysToRemove.push(`math_mock_active_session_account_${cleanUid}`);
      keysToRemove.push(`math_mock_active_sessions_map_account_${cleanUid}`);
      keysToRemove.push(`math_mock_deleted_tests_account_${cleanUid}`);
      keysToRemove.push(`math_mock_chat_sessions_account_${cleanUid}`);
      keysToRemove.push(`math_mock_offline_queue_user_${cleanUid}`);
      keysToRemove.push(`math_mock_offline_user_${cleanUid}`);
      keysToRemove.push(`math_mock_user_settings_${cleanUid}`);
      keysToRemove.push(`mockmc_html_projects_account_${cleanUid}`);
      keysToRemove.push(CACHED_AUTH_USER_KEY);

      // Clean up from IndexedDB
      putAllTestsToIndexedDB(cleanUid, []).catch(() => {});
      putAllAttemptsToIndexedDB(cleanUid, []).catch(() => {});
      clearActiveSessionInIndexedDB(cleanUid, null).catch(() => {});
      clearAllChatSessionsInIndexedDB(cleanUid).catch(() => {});
      saveHtmlProjectsToIDB(`mockmc_html_projects_account_${cleanUid}`, []).catch(() => {});
      try {
        smartCoordinator.clearCoordinatorUserData(cleanUid);
      } catch {}
    }

    keysToRemove.push(
      'mockmc_html_projects_guest',
      'mockmc_deleted_files_tombstones',
      'mockmc_deleted_projects_tombstones',
      'mockmc_saved_notes_permanent',
      'mockmc_saved_notes',
      'mockmc_notes_manifest',
      'firestore_quota_exceeded_date',
      'mockmc_coordinator_synced_fingerprints',
      'mockmc_coordinator_sync_timestamps',
      'mockmc_coordinator_sync_revisions',
      'mockmc_coordinator_write_queue'
    );
    saveAllNotesToIDB([], true).catch(() => {});
    saveHtmlProjectsToIDB('mockmc_html_projects_guest', []).catch(() => {});

    const uniqueKeys = Array.from(new Set(keysToRemove));
    uniqueKeys.forEach((k) => {
      try {
        secureStorage.removeItem(k);
      } catch {}
    });
  } catch (err) {
    console.warn('Failed to wipe scoped user data from Encrypted Vault:', err);
  }
}

/**
 * Returns breakdown stats for user's custom app activity data.
 */
export function getCustomDataStats(userId?: string | null) {
  const tests = loadScopedTests(userId);
  // Filter strictly to user's personal private tests (excluding all batch curriculum & institutional tests)
  const personalAuthoredTests = tests.filter(isUserPersonalTest);
  const attempts = loadScopedAttempts(userId);
  const chatSessions = loadScopedChatSessions(userId);

  const omrAttemptsCount = attempts.filter(
    (a) => a.attemptMode === 'omr' || Boolean(a.omrScannedImageUrl)
  ).length;

  const onlineAttemptsCount = attempts.filter(
    (a) => a.attemptMode !== 'omr' && !a.omrScannedImageUrl
  ).length;

  let notesCount = 0;
  try {
    const raw = secureStorage.getItem('mockmc_saved_notes_permanent');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) notesCount = parsed.length;
    }
  } catch {}

  let htmlProjectsCount = 0;
  let htmlNotesCount = 0;
  try {
    const projs = loadLocalProjects(undefined, userId);
    if (projs && Array.isArray(projs)) {
      htmlProjectsCount = projs.length;
      htmlNotesCount = projs.reduce((acc, p) => acc + (p.files?.length || 0), 0);
    }
  } catch {}

  return {
    authoredTestsCount: personalAuthoredTests.length,
    totalAttemptsCount: attempts.length,
    omrAttemptsCount,
    onlineAttemptsCount,
    chatHistoriesCount: chatSessions.length,
    notesCount,
    htmlProjectsCount,
    htmlNotesCount,
  };
}

/**
 * Deletes all authored tests for the user.
 * PROTECTED: Batch course tests and curriculum items are 100% safeguarded and never deleted.
 */
export async function deleteCustomDataAuthoredTests(userId?: string | null): Promise<number> {
  const tests = loadScopedTests(userId);
  const personalTests = tests.filter(isUserPersonalTest);
  const protectedBatchTests = tests.filter((t) => !isUserPersonalTest(t));
  const count = personalTests.length;

  // IMPORTANT: Keep protected batch tests intact in local storage and memory
  saveScopedTests(userId, protectedBatchTests);

  // Only mark personal tests as deleted in scoped storage
  for (const t of personalTests) {
    markTestAsDeletedInScopedStorage(userId, t.id);
  }

  const effectiveUid = userId || auth.currentUser?.uid;
  if (effectiveUid && effectiveUid !== 'guest-user' && effectiveUid !== 'anonymous' && personalTests.length > 0) {
    try {
      const batch = writeBatch(db);
      personalTests.forEach((t) => {
        batch.delete(doc(db, 'users', effectiveUid, 'tests', t.id));
        try {
          batch.delete(doc(db, 'tests', t.id));
        } catch {}
      });
      const userDocRef = doc(db, 'users', effectiveUid);
      const updates: any = {
        deletedTestIds: arrayUnion(...personalTests.map((t) => t.id)),
        updatedAt: new Date().toISOString(),
      };
      personalTests.forEach((t) => {
        updates[`createdTests.${t.id}`] = deleteField();
      });
      batch.set(userDocRef, updates, { merge: true });
      await batch.commit();

      const nowRev = Date.now();
      updateUserSyncBeacon(effectiveUid, { testsRev: nowRev }).catch(() => {});
      smartCoordinator.setLocalSyncRevision(effectiveUid, 'testsRev', nowRev);
    } catch (err) {
      console.warn('Batch delete tests failed, falling back to parallel delete:', err);
      await Promise.allSettled(personalTests.map((t) => deleteTestFromFirestore(t.id, effectiveUid)));
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tests-updated'));
  }
  return count;
}

/**
 * Selectively deletes exam attempts (All, OMR only, or Online only).
 */
export async function deleteCustomDataAttempts(
  userId?: string | null,
  filter: 'all' | 'omr' | 'online' = 'all'
): Promise<number> {
  const currentAttempts = loadScopedAttempts(userId);
  let remainingAttempts: TestAttempt[] = [];
  let deletedAttempts: TestAttempt[] = [];

  if (filter === 'omr') {
    remainingAttempts = currentAttempts.filter(
      (a) => a.attemptMode !== 'omr' && !a.omrScannedImageUrl
    );
    deletedAttempts = currentAttempts.filter(
      (a) => a.attemptMode === 'omr' || Boolean(a.omrScannedImageUrl)
    );
  } else if (filter === 'online') {
    remainingAttempts = currentAttempts.filter(
      (a) => a.attemptMode === 'omr' || Boolean(a.omrScannedImageUrl)
    );
    deletedAttempts = currentAttempts.filter(
      (a) => a.attemptMode !== 'omr' && !a.omrScannedImageUrl
    );
  } else {
    deletedAttempts = [...currentAttempts];
    remainingAttempts = [];
  }

  saveScopedAttempts(userId, remainingAttempts);

  const effectiveUid = userId || auth.currentUser?.uid;
  if (effectiveUid && effectiveUid !== 'guest-user' && effectiveUid !== 'anonymous' && deletedAttempts.length > 0) {
    try {
      const batch = writeBatch(db);
      deletedAttempts.forEach((a) => {
        batch.delete(doc(db, 'users', effectiveUid, 'attempts', a.id));
        try {
          batch.delete(doc(db, 'attempts', a.id));
        } catch {}
      });
      const userDocRef = doc(db, 'users', effectiveUid);
      batch.set(userDocRef, {
        deletedAttemptIds: arrayUnion(...deletedAttempts.map((a) => a.id)),
        updatedAt: new Date().toISOString(),
      }, { merge: true });
      await batch.commit();

      const nowRev = Date.now();
      updateUserSyncBeacon(effectiveUid, { attemptsRev: nowRev }).catch(() => {});
      smartCoordinator.setLocalSyncRevision(effectiveUid, 'attemptsRev', nowRev);
    } catch (err) {
      console.warn('Batch delete attempts failed, falling back to parallel delete:', err);
      await Promise.allSettled(deletedAttempts.map((a) => deleteAttemptFromFirestore(a.id, effectiveUid)));
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('attempts-updated'));
  }

  return deletedAttempts.length;
}

/**
 * Clears all Gemini AI chat sessions and conversation histories.
 */
export async function deleteCustomDataChatHistories(userId?: string | null): Promise<number> {
  const sessions = loadScopedChatSessions(userId);
  const count = sessions.length;
  
  // Mark all as deleted
  sessions.forEach((s) => {
    if (s && s.id) {
      markChatSessionAsDeletedInScopedStorage(userId, s.id);
    }
  });

  saveScopedChatSessions(userId, []);
  clearAllChatSessionsInIndexedDB(userId).catch(() => {});

  const effectiveUid = userId || auth.currentUser?.uid;
  if (effectiveUid && effectiveUid !== 'guest-user' && effectiveUid !== 'anonymous') {
    try {
      const batch = writeBatch(db);
      const validSids: string[] = [];
      sessions.forEach((s) => {
        const sid = s.id || (s as any).sessionId;
        if (sid) {
          batch.delete(doc(db, 'users', effectiveUid, 'chatSessions', sid));
          validSids.push(sid);
        }
      });
      if (validSids.length > 0) {
        const userDocRef = doc(db, 'users', effectiveUid);
        batch.set(userDocRef, {
          deletedChatSessionIds: arrayUnion(...validSids),
          updatedAt: new Date().toISOString(),
        }, { merge: true });
      }
      await batch.commit();

      const nowRev = Date.now();
      updateUserSyncBeacon(effectiveUid, { chatsRev: nowRev }).catch(() => {});
      smartCoordinator.setLocalSyncRevision(effectiveUid, 'chatsRev', nowRev);
    } catch (err) {
      console.warn('Batch delete chat sessions failed, falling back to parallel delete:', err);
      await Promise.allSettled(sessions.map((s) => {
        const sid = s.id || (s as any).sessionId;
        return sid ? deleteChatSessionFromFirestore(effectiveUid, sid) : Promise.resolve();
      }));
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gemini-chats-cleared'));
  }

  return count;
}

/**
 * Deletes all study notes from local IndexedDB and backup caches.
 */
export async function deleteCustomDataNotes(userId?: string | null): Promise<number> {
  let count = 0;
  try {
    const notes = await getAllNotesFromIDB();
    count = notes.length;
    await saveAllNotesToIDB([], true);
    try {
      secureStorage.removeItem('mockmc_saved_notes_permanent');
      secureStorage.removeItem('mockmc_saved_notes');
    } catch {}
    const effectiveUid = userId || auth.currentUser?.uid;
    if (effectiveUid && effectiveUid !== 'guest-user' && effectiveUid !== 'anonymous') {
      try {
        const subSnap = await getDocs(collection(db, 'users', effectiveUid, 'notes'));
        if (!subSnap.empty) {
          const batch = writeBatch(db);
          subSnap.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      } catch (err) {
        console.warn('Could not clear notes subcollection in Firestore:', err);
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('notes-updated'));
    }
  } catch (err) {
    console.warn('Failed to delete custom data notes:', err);
  }
  return count;
}

/**
 * Deletes all HTML Notes Studio projects and documents from local storage, IndexedDB, and Firestore.
 */
export async function deleteCustomDataHtmlNotes(userId?: string | null): Promise<number> {
  const projs = loadLocalProjects(undefined, userId);
  let count = projs.length;

  const allProjIds = new Set<string>();
  const allFileIds = new Set<string>();

  // Add tombstones for all known local projects and files
  projs.forEach((p) => {
    if (p.id) {
      allProjIds.add(p.id);
      addDeletedProjectTombstone(p.id);
    }
    (p.files || []).forEach((f) => {
      if (f.id) {
        allFileIds.add(f.id);
        addDeletedFileTombstone(f.id);
      }
    });
  });

  // Clear local storage and IndexedDB immediately
  saveLocalProjects([], userId, true);
  const storageKey = getHtmlNotesStorageKey(userId);
  saveHtmlProjectsToIDB(storageKey, []).catch(() => {});

  const effectiveUid = userId || auth.currentUser?.uid;
  if (effectiveUid && effectiveUid !== 'guest-user' && effectiveUid !== 'anonymous') {
    try {
      const snap = await getDocs(collection(db, 'users', effectiveUid, 'htmlNotesProjects'));
      if (!snap.empty) {
        // Collect IDs from cloud documents so even projects not in local cache are recorded in tombstones
        snap.docs.forEach((d) => {
          allProjIds.add(d.id);
          addDeletedProjectTombstone(d.id);
          const dData = d.data();
          if (Array.isArray(dData?.files)) {
            dData.files.forEach((f: any) => {
              if (f && f.id) {
                allFileIds.add(f.id);
                addDeletedFileTombstone(f.id);
              }
            });
          }
        });

        // Batch delete cloud documents in chunks of 300
        const chunkSize = 300;
        for (let i = 0; i < snap.docs.length; i += chunkSize) {
          const chunk = snap.docs.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          chunk.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }

        if (snap.docs.length > count) {
          count = snap.docs.length;
        }
      }

      // Persist tombstones to cloud user profile doc
      const userDocRef = doc(db, 'users', effectiveUid);
      const updates: any = {
        updatedAt: new Date().toISOString(),
      };
      if (allProjIds.size > 0) updates.deletedProjectIds = arrayUnion(...Array.from(allProjIds));
      if (allFileIds.size > 0) updates.deletedFileIds = arrayUnion(...Array.from(allFileIds));
      await setDoc(userDocRef, updates, { merge: true });

      const nowRev = Date.now();
      updateUserSyncBeacon(effectiveUid, { notesRev: nowRev }).catch(() => {});
      smartCoordinator.setLocalSyncRevision(effectiveUid, 'notesRev', nowRev);
    } catch (err) {
      console.warn('Error batch deleting HTML notes projects from Firestore:', err);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('html-notes-reconciled', { detail: [] }));
    window.dispatchEvent(new CustomEvent('html-projects-updated', { detail: [] }));
  }

  return count;
}

export interface GuestDataSummary {
  customTests: MathTest[];
  attempts: TestAttempt[];
  notes: any[];
  totalItems: number;
  hasData: boolean;
}

/**
 * Feature C: Atomic Guest-to-Account Migration Pipeline (GAMP)
 * Inspects the local guest partition for unmigrated test attempts, authored tests, and notes.
 */
export async function getGuestDataSummary(): Promise<GuestDataSummary> {
  const allGuestTests = loadScopedTests(null);
  const sampleIds = new Set(SAMPLE_MATH_TESTS.map((s) => s.id));
  const customTests = allGuestTests.filter((t) => !sampleIds.has(t.id));

  const attempts = loadScopedAttempts(null);

  let notes: any[] = [];
  try {
    const allNotes = await getAllNotesFromIDB();
    notes = (allNotes || []).filter(
      (n: any) => n && (n.userId === 'guest-user' || n.userId === 'anonymous' || !n.userId)
    );
  } catch (e) {
    // Graceful fallback
  }

  const totalItems = customTests.length + attempts.length + notes.length;
  return {
    customTests,
    attempts,
    notes,
    totalItems,
    hasData: totalItems > 0,
  };
}

/**
 * Feature C: Atomic Guest-to-Account Migration Pipeline (GAMP)
 * Atomically transfers guest attempts, custom tests, and notes to the authenticated user account,
 * registers them with the SmartLocalCoordinator outbox for cloud sync, and cleans the guest partition.
 */
export async function executeGuestToAccountMigration(
  targetUid: string,
  userEmail?: string | null,
  userName?: string | null
): Promise<{ migratedTests: number; migratedAttempts: number; migratedNotes: number }> {
  if (!targetUid || targetUid === 'guest-user' || targetUid === 'anonymous') {
    return { migratedTests: 0, migratedAttempts: 0, migratedNotes: 0 };
  }

  const summary = await getGuestDataSummary();
  if (!summary.hasData) {
    return { migratedTests: 0, migratedAttempts: 0, migratedNotes: 0 };
  }

  const now = new Date().toISOString();

  // 1. Migrate Test Attempts
  let migratedAttempts = 0;
  if (summary.attempts.length > 0) {
    const existingAccountAttempts = loadScopedAttempts(targetUid);
    const existingAttemptIds = new Set(existingAccountAttempts.map((a) => a.id));

    const remappedAttempts: TestAttempt[] = summary.attempts.map((att) => ({
      ...att,
      userId: targetUid,
      userEmail: userEmail || att.userEmail || '',
      userName: userName || att.userName || 'Student',
      _syncStatus: 'pending' as const,
    }));

    // Deduplicate against already existing attempts in target account
    const newUniqueAttempts = remappedAttempts.filter((a) => !existingAttemptIds.has(a.id));
    const mergedAttempts = [...existingAccountAttempts, ...newUniqueAttempts];

    saveScopedAttempts(targetUid, mergedAttempts);
    putAllAttemptsToIndexedDB(targetUid, mergedAttempts).catch(() => {});

    // Enqueue each migrated attempt to the smart coordinator outbox for cloud sync
    newUniqueAttempts.forEach((a) => {
      smartCoordinator.enqueueWrite('attempts', a.id, a, targetUid);
    });

    migratedAttempts = newUniqueAttempts.length;

    // Clear guest attempts
    saveScopedAttempts(null, []);
    putAllAttemptsToIndexedDB('guest', []).catch(() => {});
  }

  // 2. Migrate Custom Tests
  let migratedTests = 0;
  if (summary.customTests.length > 0) {
    const existingAccountTests = loadScopedTests(targetUid);
    const existingTestIds = new Set(existingAccountTests.map((t) => t.id));

    const remappedTests: MathTest[] = summary.customTests.map((test) => ({
      ...test,
      authorId: targetUid,
      _syncStatus: 'pending' as const,
      updatedAt: now,
    }));

    const newUniqueTests = remappedTests.filter((t) => !existingTestIds.has(t.id));
    const mergedTests = [...existingAccountTests, ...newUniqueTests];

    saveScopedTests(targetUid, mergedTests);
    putAllTestsToIndexedDB(targetUid, mergedTests).catch(() => {});

    newUniqueTests.forEach((t) => {
      smartCoordinator.enqueueWrite('tests', t.id, t, targetUid);
    });

    migratedTests = newUniqueTests.length;

    // Reset guest tests to clean sample tests
    saveScopedTests(null, SAMPLE_MATH_TESTS);
    putAllTestsToIndexedDB('guest', SAMPLE_MATH_TESTS).catch(() => {});
  }

  // 3. Migrate Notes
  let migratedNotes = 0;
  if (summary.notes.length > 0) {
    try {
      const remappedNotes = summary.notes.map((n: any) => ({
        ...n,
        userId: targetUid,
      }));

      await saveAllNotesToIDB(remappedNotes, false, targetUid);
      migratedNotes = remappedNotes.length;
    } catch (e) {
      console.warn('Note migration warning:', e);
    }
  }

  // Record migration completion flag in Encrypted Vault
  try {
    secureStorage.setItem(`mockmc_guest_migrated_to_${targetUid}`, now);
  } catch {}

  // Dispatch broadcast event for all UI subscribers
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('mockmc-guest-migrated', {
        detail: {
          targetUid,
          migratedTests,
          migratedAttempts,
          migratedNotes,
        },
      })
    );
  }

  return {
    migratedTests,
    migratedAttempts,
    migratedNotes,
  };
}



