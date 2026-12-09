import { 
  type MathTest, 
  type MathQuestion, 
  type TestAttempt, 
  type UserProfile,
  type AssignedRemedialTest, 
  type QuestionPointer, 
  type RemedialFilterType,
  type DifficultyLevel,
  type LeaderboardEntry,
  normalizeQuestions,
  checkIsOptionCorrect
} from '../types';
import { doesAttemptBelongToTestPaper, ensureUniqueTestAndQuestionIds, getBatchScopedTestId, getSourceTestId } from '../utils/testIdentity';
import { isOfflineLocalOnlyMode, getScopedKey, loadScopedTests, loadScopedAttempts, getAllDeletedTestIds } from './storage';
import { secureStorage } from './secureStorage';
import { SAMPLE_MATH_TESTS } from '../data/sampleTests';
import { syncBatchTestToFirestore, touchBatchCatalogBeacon } from './batchCloudSync';
import { triggerAdminPushBroadcast } from './pushNotificationBridge';
import { getTestDurationMinutes } from '../utils/testFormatConverter';
import { getAllAttemptsAcrossAllUsersFromIndexedDB } from './indexedDbStorage';
import { isQuestionDynamicEligible, instantiateQuestion, interpolateQuestionWithFixedVars } from './dynamicMathEngine';
import { 
  auth, 
  db, 
  sanitizeForFirestore, 
  getCanonicalLeaderboardId, 
  getLocalLeaderboardEntries,
  fetchFullTestFromFirestore,
  getCachedFullTest
} from './firebase';
import { 
  doc, 
  setDoc, 
  updateDoc,
  deleteDoc, 
  getDoc, 
  getDocs, 
  collection, 
  query, 
  limit, 
  arrayUnion, 
  arrayRemove, 
  deleteField, 
  increment,
  onSnapshot, 
  writeBatch,
  type Unsubscribe 
} from 'firebase/firestore';
import { listenerManager } from './listenerManager';
import {
  PRIMARY_WORKSPACE_ID,
  isMasterWorkspaceMember,
  canEmailUnlockInstituteWeb,
  getActiveAppInstituteIdOrPrimary,
} from './masterWorkspace';

import { APP_BRAND } from '../config/appBrand';
import { isFeatureEnabled } from '../config/featureSwitches';
import {
  isCloudflareApiConfigured,
  cfFetchAdminCohort,
  cfSeedLeaderboardEntries,
  cfListMasterDirectives,
  cfListStudentDirectives,
  cfUpsertRemedialDirective,
  cfPatchRemedialDirective,
  cfDeleteRemedialDirective,
  cfPurgeRemedialDirectives,
  cfFetchBatchManifest,
  cfFetchCatalogTest,
  cfPublishCatalogTest,
  cfFetchPublishedCatalog,
  cfPublishMasterCatalogEntry,
  cfSeedPublishedCatalog,
  cfDeletePublishedCatalogEntry,
} from './cloudflareApiClient';

/**
 * Designated Master Enterprise Account Email
 * Uses APP_BRAND.ownerEmail so white-label institute builds grant Master authority
 * exclusively to that institute's owner (independent of Sanju's account).
 */
export const MASTER_ADMIN_EMAIL = APP_BRAND.ownerEmail;
export const AUTHORIZED_MASTER_EMAILS = [
  APP_BRAND.ownerEmail,
];

/** Storage Keys */
export const MASTER_PUBLISHED_TESTS_KEY = 'elevate_master_published_test_ids';
export const GLOBAL_PUBLISHED_TESTS_KEY = 'elevate_global_published_tests';
export const MASTER_DISPATCH_LEDGER_KEY = 'elevate_master_remedial_ledger';
export const SHARED_REMEDIAL_DIRECTIVES_KEY = 'elevate_shared_remedial_directives_v1';
export const REMEDIAL_COMPLETED_MAP_KEY = 'elevate_completed_remedial_map_v1';
export const REMEDIAL_SYNC_TTL_MS = 15 * 1000; // 15-second pull-on-open TTL cooldown
export const ELEVATE_DELETED_REMEDIAL_IDS_KEY = 'elevate_deleted_remedial_ids';
export const ELEVATE_MASTER_DISMISSED_LEDGER_IDS_KEY = 'elevate_master_dismissed_ledger_ids';

function getDirectiveCloudTargetRef(directive: Partial<AssignedRemedialTest>) {
  const bId = (directive.batchId || (directive as any).sourceBatchId || '').trim();
  if (bId) {
    return doc(db, 'test_leaderboards', `REMEDIAL_BATCH_${bId.replace(/[/.[\]*~#$]/g, '_')}`, 'summary', 'directives');
  }
  return doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_DIRECTIVES', 'summary', 'active');
}

export function getSharedRemedialDirectivesLocal(): AssignedRemedialTest[] {
  try {
    const raw = secureStorage.getItem(SHARED_REMEDIAL_DIRECTIVES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list: AssignedRemedialTest[] = Array.isArray(parsed) ? parsed : Object.values(parsed || {});
    const deletedIds = getDeletedRemedialIds();
    return list.filter((d) => d && d.id && !deletedIds.has(d.id) && !d.isUnassigned);
  } catch {
    return [];
  }
}

export function saveSharedRemedialDirectivesLocal(directives: AssignedRemedialTest[]): void {
  try {
    const deletedIds = getDeletedRemedialIds();
    const byId = new Map<string, AssignedRemedialTest>();
    directives.forEach((d) => {
      if (d && d.id && !deletedIds.has(d.id)) byId.set(d.id, d);
    });
    secureStorage.setItem(SHARED_REMEDIAL_DIRECTIVES_KEY, JSON.stringify(Array.from(byId.values())));
  } catch {}
}

export function isDirectiveEligibleForStudent(
  directive: AssignedRemedialTest,
  studentId?: string | null,
  studentEmail?: string | null,
  enrolledBatchIds?: Set<string>
): boolean {
  if (!directive || directive.isUnassigned) return false;
  const deletedIds = getDeletedRemedialIds();
  if (deletedIds.has(directive.id)) return false;

  const normUid = (studentId || '').trim();
  const normEmail = (studentEmail || '').trim().toLowerCase();
  const emailSlug = normEmail.replace(/[@.]/g, '_');

  if (isMasterUser({ email: normEmail })) return true;

  const isGuest = isGuestUser({ uid: normUid, email: normEmail });
  const targetId = (directive.studentId || '').trim();
  const targetEmail = (directive.studentEmail || '').trim().toLowerCase();
  if (normUid && targetId && (targetId === normUid || targetId === emailSlug)) return true;
  if (normEmail && (targetEmail === normEmail || targetId === normEmail || targetId === emailSlug)) return true;

  if (!directive.isSharedDirective && targetId !== '*') {
    return isGuest && Boolean((directive as any).isGuest) && Boolean(directive.batchId);
  }

  const batchId = (directive.batchId || (directive as any).sourceBatchId || '').trim();
  const targetScope = directive.targetScope || (batchId ? 'batch' : 'cohort');
  const targets = Array.isArray(directive.targetStudentIds) ? directive.targetStudentIds : [];

  if (targetScope === 'selected' && targets.length > 0) {
    return Boolean(
      (normUid && targets.includes(normUid)) ||
      (normEmail && targets.some((t) => t.toLowerCase() === normEmail || t === emailSlug))
    );
  }

  if (batchId) {
    if (enrolledBatchIds && enrolledBatchIds.size > 0 && enrolledBatchIds.has(batchId)) {
      return true;
    }
    if (isGuest) return true;
  }

  if (targets.length > 0) {
    return Boolean(
      (normUid && targets.includes(normUid)) ||
      (normEmail && targets.some((t) => t.toLowerCase() === normEmail || t === emailSlug)) ||
      (targetScope === 'batch' && batchId && (!enrolledBatchIds || enrolledBatchIds.size === 0 || enrolledBatchIds.has(batchId)))
    );
  }

  return targetScope === 'cohort' || targetScope === 'batch';
}

export function getLocalCompletedRemedialMap(): Record<string, { score: number; percentage: number; completedAt: string }> {
  try {
    const raw = secureStorage.getItem(REMEDIAL_COMPLETED_MAP_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export const CHUNK_SAFE_THRESHOLD_BYTES = 716800; // 700 KB safe ceiling

export function estimateByteSize(data: any): number {
  try {
    const str = typeof data === 'string' ? data : JSON.stringify(data);
    return new TextEncoder().encode(str).length;
  } catch {
    try {
      return JSON.stringify(data).length * 2;
    } catch {
      return 1024;
    }
  }
}

export type RemedialDeleteScope = 'both' | 'master_only';

export function getMasterDismissedLedgerIds(): Set<string> {
  try {
    const raw = secureStorage.getItem(ELEVATE_MASTER_DISMISSED_LEDGER_IDS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch {}
  return new Set();
}

export function recordMasterDismissedLedgerId(id: string): void {
  try {
    const set = getMasterDismissedLedgerIds();
    set.add(id);
    secureStorage.setItem(ELEVATE_MASTER_DISMISSED_LEDGER_IDS_KEY, JSON.stringify(Array.from(set)));
  } catch {}
}

export function getDeletedRemedialIds(): Set<string> {
  try {
    const raw = secureStorage.getItem(ELEVATE_DELETED_REMEDIAL_IDS_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch {
    return new Set();
  }
}

export function recordDeletedRemedialId(id: string): void {
  recordDeletedRemedialIds([id]);
}

export function recordDeletedRemedialIds(ids: Iterable<string>): void {
  try {
    const set = getDeletedRemedialIds();
    let changed = false;
    for (const id of ids) {
      if (id && !set.has(id)) {
        set.add(id);
        changed = true;
      }
    }
    if (changed) {
      const arr = Array.from(set);
      const trimmed = arr.length > 500 ? arr.slice(arr.length - 500) : arr;
      secureStorage.setItem(ELEVATE_DELETED_REMEDIAL_IDS_KEY, JSON.stringify(trimmed));
    }
  } catch {}
}

export function mergeTombstoneDeletedIds(
  existing: Record<string, string> | undefined,
  additions: string[],
  nowIso: string = new Date().toISOString()
): Record<string, string> {
  const merged: Record<string, string> = { ...(existing || {}) };
  additions.forEach((id) => {
    if (id) merged[id] = nowIso;
  });
  const entries = Object.entries(merged);
  if (entries.length <= 200) return merged;
  entries.sort((a, b) => new Date(b[1] || 0).getTime() - new Date(a[1] || 0).getTime());
  return Object.fromEntries(entries.slice(0, 200));
}

export interface CloudDirectiveDocSnapshot {
  scopeKey: 'global' | 'catalog' | 'batch';
  batchId?: string;
  docExists: boolean;
  entries: Record<string, any>;
  deletedIds?: Record<string, string>;
  purgedBeforeAt?: string;
}

function getDirectiveTimestampMs(item?: Partial<AssignedRemedialTest> | null): number {
  if (!item) return 0;
  const raw = item.updatedAt || item.unassignedAt || item.createdAt || '';
  const ts = raw ? new Date(raw).getTime() : 0;
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Pure multi-device reconciliation for Master Console dispatch ledger and cloud directive docs.
 * Authoritatively applies cloud deletion tombstones & bulk-purge watermarks so deleted/unassigned
 * directives never resurrect or duplicate across devices.
 */
export function reconcileMasterDispatchLedgerWithCloud(params: {
  localLedger: AssignedRemedialTest[];
  cloudDocs: CloudDirectiveDocSnapshot[];
  localDeletedIds: Set<string>;
  localDismissedIds: Set<string>;
}): {
  mergedLedger: AssignedRemedialTest[];
  newlyDeletedIds: string[];
  purgedBeforeMsByScope: Record<string, number>;
} {
  const { localLedger, cloudDocs, localDeletedIds, localDismissedIds } = params;
  const allDeletedIds = new Set<string>(localDeletedIds);
  const newlyDeletedIds = new Set<string>();
  const purgedBeforeMsByScope: Record<string, number> = {};
  let globalPurgedBeforeMs = 0;

  const cloudByScopeKey = new Map<string, Set<string>>();

  // 1. Harvest authoritative tombstones & purge watermarks from fetched cloud docs
  for (const snap of cloudDocs) {
    if (!snap.docExists) continue;
    const scopeId = snap.scopeKey === 'batch' ? `batch:${snap.batchId || ''}` : snap.scopeKey;
    const scopeIds = new Set<string>();
    Object.values(snap.entries || {}).forEach((raw: any) => {
      if (raw && raw.id) scopeIds.add(raw.id);
    });
    cloudByScopeKey.set(scopeId, scopeIds);

    if (snap.deletedIds && typeof snap.deletedIds === 'object') {
      Object.keys(snap.deletedIds).forEach((delId) => {
        if (!delId) return;
        allDeletedIds.add(delId);
        if (!localDeletedIds.has(delId)) {
          newlyDeletedIds.add(delId);
        }
      });
    }

    if (snap.purgedBeforeAt) {
      const pMs = new Date(snap.purgedBeforeAt).getTime();
      if (Number.isFinite(pMs) && pMs > 0) {
        purgedBeforeMsByScope[scopeId] = Math.max(purgedBeforeMsByScope[scopeId] || 0, pMs);
        if (snap.scopeKey === 'global' || snap.scopeKey === 'catalog') {
          globalPurgedBeforeMs = Math.max(globalPurgedBeforeMs, pMs);
        }
      }
    }
  }

  const isSupersededByCloudPurge = (item: AssignedRemedialTest): boolean => {
    const createdMs = item.createdAt ? new Date(item.createdAt).getTime() : 0;
    const bId = (item.batchId || (item as any).sourceBatchId || '').trim();
    const scopePurgeMs = bId
      ? Math.max(purgedBeforeMsByScope[`batch:${bId}`] || 0, purgedBeforeMsByScope['catalog'] || 0)
      : globalPurgedBeforeMs;

    if (scopePurgeMs > 0 && createdMs > 0 && createdMs <= scopePurgeMs) {
      return true;
    }

    // If this directive's authoritative cloud doc was fetched and exists, and this shared directive is absent from it,
    // treat absence as deleted on another device unless it was created very recently offline (< 10s ago) and never synced.
    if (item.isSharedDirective) {
      const targetScope = bId ? `batch:${bId}` : 'global';
      const cloudDocSnap = cloudDocs.find(
        (d) => (bId ? d.scopeKey === 'batch' && d.batchId === bId : d.scopeKey === 'global')
      );
      const presentIds = cloudByScopeKey.get(targetScope);
      if (cloudDocSnap?.docExists && presentIds && !presentIds.has(item.id)) {
        return true;
      }
    }
    return false;
  };

  const mergedMap = new Map<string, AssignedRemedialTest>();

  // 2. Apply all live cloud items first (skipping deleted/dismissed/purged items)
  for (const snap of cloudDocs) {
    if (!snap.docExists) continue;
    Object.values(snap.entries || {}).forEach((raw: any) => {
      if (!raw || !raw.id) return;
      if (allDeletedIds.has(raw.id) || localDismissedIds.has(raw.id) || raw.deletedFromMaster) {
        return;
      }
      const item = raw as AssignedRemedialTest;
      const bId = (item.batchId || (item as any).sourceBatchId || '').trim();
      const createdMs = item.createdAt ? new Date(item.createdAt).getTime() : 0;
      const scopePurgeMs = bId
        ? purgedBeforeMsByScope[`batch:${bId}`] || 0
        : purgedBeforeMsByScope['global'] || 0;
      if (scopePurgeMs > 0 && createdMs > 0 && createdMs <= scopePurgeMs) {
        return;
      }

      const existing = mergedMap.get(item.id);
      if (!existing || getDirectiveTimestampMs(item) >= getDirectiveTimestampMs(existing)) {
        mergedMap.set(item.id, item);
      }
    });
  }

  // 3. Reconcile local items WITHOUT resurrecting cloud-deleted or cloud-purged directives,
  //    and WITHOUT letting older local isUnassigned flags overwrite newer cloud state.
  for (const localItem of localLedger) {
    if (!localItem || !localItem.id) continue;
    if (allDeletedIds.has(localItem.id) || localDismissedIds.has(localItem.id) || (localItem as any).deletedFromMaster) {
      continue;
    }
    if (isSupersededByCloudPurge(localItem)) {
      newlyDeletedIds.add(localItem.id);
      allDeletedIds.add(localItem.id);
      continue;
    }

    const cloudExisting = mergedMap.get(localItem.id);
    if (!cloudExisting) {
      mergedMap.set(localItem.id, localItem);
    } else {
      const localTs = getDirectiveTimestampMs(localItem);
      const cloudTs = getDirectiveTimestampMs(cloudExisting);
      if (localTs > cloudTs) {
        mergedMap.set(localItem.id, { ...cloudExisting, ...localItem });
      }
    }
  }

  const mergedLedger = Array.from(mergedMap.values()).sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  return {
    mergedLedger,
    newlyDeletedIds: Array.from(newlyDeletedIds),
    purgedBeforeMsByScope,
  };
}

export const ALL_BATCHES_CONTEXT_ID = 'all';

/**
 * Locally filter non-deprecated workspace tests against the selected Active Batch Context.
 * Returns all workspace tests when `selectedBatchId === 'all'`.
 */
export function filterTestsByActiveBatch(params: {
  tests: MathTest[];
  batchTests?: Array<{ id?: string; testId?: string; originalTestId?: string; batchId?: string; title?: string }>;
  selectedBatchId: string;
  workspaceId?: string;
}): MathTest[] {
  const { tests, batchTests = [], selectedBatchId, workspaceId } = params;
  const activeWsId = workspaceId || PRIMARY_WORKSPACE_ID;
  const validWorkspaceTests = (tests || []).filter(
    (t) =>
      t &&
      t.id &&
      !isDeprecatedTest(t) &&
      (((t as any).workspaceId || PRIMARY_WORKSPACE_ID) === activeWsId)
  );

  if (!selectedBatchId || selectedBatchId === ALL_BATCHES_CONTEXT_ID) {
    return validWorkspaceTests;
  }

  const linkedIds = new Set<string>();
  const linkedTitles = new Set<string>();
  batchTests
    .filter((bt) => bt && bt.batchId === selectedBatchId && !isDeprecatedTest(bt))
    .forEach((bt) => {
      if (bt.id) linkedIds.add(bt.id);
      if (bt.testId) linkedIds.add(bt.testId);
      if (bt.originalTestId) linkedIds.add(bt.originalTestId);
      if (bt.title) linkedTitles.add(bt.title.trim().toLowerCase());
    });

  return validWorkspaceTests.filter((t) => {
    const tBatch = ((t as any).batchId || '').trim();
    if (tBatch === selectedBatchId) return true;
    if (linkedIds.has(t.id)) return true;
    if (t.title && linkedTitles.has(t.title.trim().toLowerCase())) return true;
    return false;
  });
}

/**
 * Strictly filter cohort attempts by the Active Batch Context.
 * When `selectedBatchId === 'all'`, all attempts are preserved (Global View).
 */
export function filterAttemptsByActiveBatch(params: {
  attempts: TestAttempt[];
  selectedBatchId: string;
  enrolledUserIds: Set<string>;
  enrolledEmails: Set<string>;
  batchTestIds: Set<string>;
}): TestAttempt[] {
  const { attempts, selectedBatchId, enrolledUserIds, enrolledEmails, batchTestIds } = params;
  if (!selectedBatchId || selectedBatchId === ALL_BATCHES_CONTEXT_ID) {
    return attempts;
  }

  return attempts.filter((a) => {
    if (!a) return false;
    const attBatchId = ((a as any).batchId || '').trim();
    if (attBatchId === selectedBatchId) return true;
    if (a.testId && batchTestIds.has(a.testId)) return true;
    const isGuest = Boolean((a as any).isGuest);
    if (!isGuest) {
      if (a.userId && enrolledUserIds.has(a.userId)) return true;
      if (a.userEmail && enrolledEmails.has(a.userEmail.toLowerCase())) return true;
    }
    return false;
  });
}

/**
 * Filter Master Dispatch Ledger entries locally by workspace and Active Batch Context.
 */
export function filterDispatchLedgerByActiveBatch(
  ledger: AssignedRemedialTest[],
  selectedBatchId: string,
  workspaceId?: string
): AssignedRemedialTest[] {
  const activeWsId = workspaceId || PRIMARY_WORKSPACE_ID;
  const scoped = (ledger || []).filter(
    (d) => d && (((d as any).workspaceId || PRIMARY_WORKSPACE_ID) === activeWsId)
  );
  if (!selectedBatchId || selectedBatchId === ALL_BATCHES_CONTEXT_ID) {
    return scoped;
  }
  return scoped.filter(
    (d) => ((d.batchId || (d as any).sourceBatchId || '').trim()) === selectedBatchId
  );
}

/**
 * Verify whether an authenticated or cached user is the Master Enterprise Account.
 * Strictly limited to sanju3456k@gmail.com.
 * Guests, students, and other accounts are strictly prohibited from accessing Master Console.
 */
/**
 * Institute-Scoped Master / Admin Authorization Check:
 * - Root Super-Admin (sanju3456k@gmail.com) is Master in ALL institutes.
 * - Institute Owner / Team Admin is Master ONLY inside their own institute (targetInstituteId).
 * - Inside any other institute, they are treated as a normal student.
 */
export function isMasterUser(
  user: { email?: string | null } | null | undefined,
  instituteId?: string | null
): boolean {
  if (!user || !user.email) return false;
  const targetInstituteId = instituteId || getActiveAppInstituteIdOrPrimary();
  return canEmailUnlockInstituteWeb(user.email, targetInstituteId);
}

/**
 * Check whether a user is a guest, anonymous, or unauthenticated session.
 * Master Console implements (published tests, remedial tests, cohort tracking)
 * are strictly reserved for logged-in, authenticated users.
 */
export function isGuestUser(user?: { uid?: string | null; email?: string | null; isAnonymous?: boolean } | null): boolean {
  if (!user) return true;
  if (user.isAnonymous) return true;
  const uid = (user.uid || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();

  // If neither UID nor email is provided, treat as unauthenticated / guest
  if (!uid && !email) return true;

  const isGuestUid = !uid || uid === 'guest-user' || uid === 'guest_user' || uid === 'anonymous' || uid === 'local-user';
  const isGuestEmail = !email || email === 'guest@local' || email.startsWith('guest_') || !email.includes('@');

  // Both UID and email must match guest credentials for an account to be quarantined as a guest.
  // If a user has a valid authenticated UID (e.g. Firebase Auth UID), they are NOT a guest even if email was omitted from the record.
  if (isGuestUid && isGuestEmail) {
    return true;
  }
  return false;
}

/**
 * Check if a test is explicitly published by the Master Account.
 * STRICT: Only returns true if its testId has been added to MASTER_PUBLISHED_TESTS_KEY.
 * Never defaults to true based on authorEmail alone!
 */
export function isTestPublished(testId: string): boolean {
  if (!testId) return false;
  const publishedIds = new Set(getMasterPublishedTestIds());
  return publishedIds.has(testId);
}

/**
 * Alias for isTestPublished for backwards compatibility
 */
export function isMasterTest(test: Partial<MathTest> | null | undefined): boolean {
  if (!test || !test.id) return false;
  return isTestPublished(test.id);
}

/**
 * Check if a test is a personalized remedial practice test.
 * Remedial practice sets are customized to individual students and do not participate in public rankings.
 */
export function isRemedialTest(test: Partial<MathTest> | null | undefined): boolean {
  if (!test) return false;
  return Boolean(
    (test as any).isPersonalizedRemedial ||
    test.category === 'Remedial' ||
    (test.id && String(test.id).startsWith('remedial_')) ||
    (test as any).remedialAssignment ||
    test.topic === 'Personalized Test' ||
    test.topic === 'Targeted Remedial Practice'
  );
}

export const DEPRECATED_TEST_IDS = new Set([
  'imported-1789747405803',
  'test-1794126289591',
  'imported-1789747548377',
  'test-1789812585463',
  'test-1793116020776',
  'imported-1789747440687',
  'imported-1789747449650',
  'test_title_mix_test_5_application_of_derivative_indefinite_integration',
]);

export const isDeprecatedTest = (t: any): boolean => {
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

/**
 * Retrieve the set of test IDs marked as Master Published.
 */
export function getMasterPublishedTestIds(): string[] {
  try {
    const raw = secureStorage.getItem(MASTER_PUBLISHED_TESTS_KEY);
    if (!raw) return [];
    const parsed: string[] = JSON.parse(raw);
    const cleaned = parsed.filter(id => !DEPRECATED_TEST_IDS.has(id));
    if (cleaned.length !== parsed.length) {
      secureStorage.setItem(MASTER_PUBLISHED_TESTS_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function getGlobalPublishedTestsMap(): Record<string, MathTest> {
  try {
    const raw = secureStorage.getItem(GLOBAL_PUBLISHED_TESTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const cleaned: Record<string, MathTest> = {};
    let changed = false;
    for (const [k, v] of Object.entries(parsed)) {
      const t = v as MathTest;
      if (isDeprecatedTest(t) || DEPRECATED_TEST_IDS.has(k)) {
        changed = true;
      } else {
        cleaned[k] = t;
      }
    }
    if (changed) {
      secureStorage.setItem(GLOBAL_PUBLISHED_TESTS_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return {};
  }
}

/**
 * Get array of all published tests for students.
 */
export function getGlobalPublishedTests(): MathTest[] {
  const map = getGlobalPublishedTestsMap();
  const publishedIds = new Set(getMasterPublishedTestIds());
  return Object.values(map)
    .filter((t) => t && t.id && publishedIds.has(t.id) && !isDeprecatedTest(t))
    .map((t) => {
      const qLen = Array.isArray(t.questions) && t.questions.length > 0 ? t.questions.length : 0;
      const count = qLen || t.questionCount || (t as any).questionsCount || t.timeLimitMinutes || 50;
      return {
        ...t,
        questionCount: count,
      };
    });
}

/**
 * Filter a list of tests down to only Master-published tests.
 */
export function filterMasterTests(allTests: MathTest[]): MathTest[] {
  const publishedIds = new Set(getMasterPublishedTestIds());
  return allTests.filter((t) => publishedIds.has(t.id));
}

/**
 * Publish a test globally for all students.
 * In a normalized architecture, this test paper is stored once globally (~40 KB)
 * and accessible by all students who create lightweight ~1 KB attempt records.
 */
export async function publishMasterTest(rawTest: MathTest): Promise<{ success: boolean; test: MathTest }> {
  const test = ensureUniqueTestAndQuestionIds(rawTest);
  const masterTest: MathTest = {
    ...test,
    authorName: test.authorName || 'Academic Master',
    authorEmail: test.authorEmail || MASTER_ADMIN_EMAIL,
    ownerEmail: test.ownerEmail || test.authorEmail || MASTER_ADMIN_EMAIL,
    workspaceId: test.workspaceId || getActiveAppInstituteIdOrPrimary(),
    isPublic: true,
    updatedAt: new Date().toISOString(),
  };
  (masterTest as any).isMasterTest = true;
  (masterTest as any).isOfficial = true;
  (masterTest as any).publishedToStudents = true;

  // 1. Update Master published IDs registry in Encrypted Vault
  try {
    const ids = getMasterPublishedTestIds();
    if (!ids.includes(masterTest.id)) {
      ids.push(masterTest.id);
      secureStorage.setItem(MASTER_PUBLISHED_TESTS_KEY, JSON.stringify(ids));
    }

    // 2. Save full test paper into global shared Encrypted Vault
    const globalMap = getGlobalPublishedTestsMap();
    globalMap[masterTest.id] = masterTest;
    secureStorage.setItem(GLOBAL_PUBLISHED_TESTS_KEY, JSON.stringify(globalMap));
  } catch (err) {
    console.warn('Failed to save master published test to Encrypted Vault:', err);
  }

  // 3. Persist to Cloudflare Workers KV + Edge Cache (or Firestore fallback)
  if (!isOfflineLocalOnlyMode() && auth.currentUser) {
    let publishedToKv = false;
    if (isFeatureEnabled('CLOUDFLARE_PUBLISHED_CATALOG_KV') && isCloudflareApiConfigured()) {
      publishedToKv = await cfPublishMasterCatalogEntry(
        masterTest as unknown as Record<string, unknown>,
        getActiveAppInstituteIdOrPrimary()
      ).catch(() => false);
    }

    if (!publishedToKv) {
    try {
      // Enterprise Diamond Plan: Light metadata pointer stored in catalog (~1 KB)
      const resolvedQuestions = (Array.isArray(masterTest.questions) && masterTest.questions.length > 0)
        ? masterTest.questions
        : (getCachedFullTest(masterTest.id)?.questions || []);
      const resolvedCount = resolvedQuestions.length || (masterTest as any).questionCount || masterTest.timeLimitMinutes || 50;

      const catalogPointer: MathTest = {
        ...masterTest,
        questions: [], // Stripped from catalog to prevent 1 MB overflow & heavy download bloat
        questionCount: resolvedCount,
      };
      (catalogPointer as any).hasFullPaper = true;
      const sanitizedPointer = sanitizeForFirestore(catalogPointer);
      const sanitizedFullPaper = sanitizeForFirestore(masterTest);

      // Channel A: MASTER_CATALOG summary document (stores strictly lightweight pointers)
      // Scientific Chunking: checks 700 KB safe threshold; auto-spills to Part 2 if limit reached
      const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests');
      const catalogPart2DocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests_part_2');
      const catalogBackupDocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'backup', 'latest_snapshot');

      const catalogSnap = await getDoc(catalogDocRef).catch(() => null);
      let targetRef = catalogDocRef;
      let isPart2 = false;

      if (catalogSnap && catalogSnap.exists()) {
        const catData = catalogSnap.data() || {};
        const existsInPart1 = Boolean(catData?.tests && catData.tests[masterTest.id]);
        const currentSize = estimateByteSize(catData);
        if (!existsInPart1 && (currentSize >= CHUNK_SAFE_THRESHOLD_BYTES || catData.hasPart2)) {
          targetRef = catalogPart2DocRef;
          isPart2 = true;
          // Mark Part 1 with manifest metadata pointing to Part 2
          await setDoc(catalogDocRef, {
            hasPart2: true,
            totalParts: 2,
            updatedAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});
        }
      }

      await setDoc(targetRef, {
        part: isPart2 ? 2 : 1,
        tests: {
          [masterTest.id]: sanitizedPointer,
        },
        publishedIds: arrayUnion(masterTest.id),
        updatedAt: new Date().toISOString(),
      }, { merge: true });

      // Channel B: Authoritative Full Paper (stored ONCE globally under test_leaderboards/{id}/summary/published_paper)
      const docRef = doc(db, 'test_leaderboards', masterTest.id, 'summary', 'published_paper');
      await setDoc(docRef, sanitizedFullPaper, { merge: true });

      // Channel C: Atomic Backup Snapshot (Mirror state for disaster recovery)
      await setDoc(catalogBackupDocRef, {
        testId: masterTest.id,
        testTitle: masterTest.title,
        snapshotAction: 'publish',
        lastPublishedTest: sanitizedPointer,
        backupTimestamp: new Date().toISOString(),
      }, { merge: true }).catch(() => {});
    } catch (err) {
      console.warn('Could not sync published test paper to cloud:', err);
    }
    }
  }

  // 4. Notify app components that published tests have changed
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tests-published-updated', { detail: { testId: masterTest.id, isPublished: true } }));
  }

  return { success: true, test: masterTest };
}

/**
 * Unpublish a test from the Master Global library.
 */
export async function unpublishMasterTest(testId: string): Promise<void> {
  try {
    const ids = getMasterPublishedTestIds().filter((id) => id !== testId);
    secureStorage.setItem(MASTER_PUBLISHED_TESTS_KEY, JSON.stringify(ids));

    const globalMap = getGlobalPublishedTestsMap();
    delete globalMap[testId];
    secureStorage.setItem(GLOBAL_PUBLISHED_TESTS_KEY, JSON.stringify(globalMap));
  } catch (err) {
    console.warn('Failed to unpublish test from Encrypted Vault:', err);
  }

  // Remove from Cloudflare Workers KV (primary) or Firestore fallback
  if (!isOfflineLocalOnlyMode() && auth.currentUser) {
    let deletedFromKv = false;
    if (isFeatureEnabled('CLOUDFLARE_PUBLISHED_CATALOG_KV') && isCloudflareApiConfigured()) {
      deletedFromKv = await cfDeletePublishedCatalogEntry(
        testId,
        getActiveAppInstituteIdOrPrimary()
      ).catch(() => false);
    }
    if (!deletedFromKv) {
    try {
      // 1. Fetch current catalog and cleanly remove the test from Part 1
      const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests');
      const catalogSnap = await getDoc(catalogDocRef).catch(() => null);
      if (catalogSnap && catalogSnap.exists()) {
        const catData = catalogSnap.data() || {};
        const currentTests = { ...(catData.tests || {}) };
        delete currentTests[testId];
        const currentIds = (catData.publishedIds || []).filter((id: string) => id !== testId);
        await setDoc(catalogDocRef, {
          tests: currentTests,
          publishedIds: currentIds,
          updatedAt: new Date().toISOString(),
        }, { merge: true });
      }

      // 1b. Check and remove from Part 2 if present
      try {
        const catalogPart2DocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests_part_2');
        const part2Snap = await getDoc(catalogPart2DocRef).catch(() => null);
        if (part2Snap && part2Snap.exists()) {
          const p2Data = part2Snap.data() || {};
          const p2Tests = { ...(p2Data.tests || {}) };
          if (p2Tests[testId]) {
            delete p2Tests[testId];
            const p2Ids = (p2Data.publishedIds || []).filter((id: string) => id !== testId);
            await setDoc(catalogPart2DocRef, {
              tests: p2Tests,
              publishedIds: p2Ids,
              updatedAt: new Date().toISOString(),
            }, { merge: true });
          }
        }
      } catch {}

      // 1c. Mirror disaster recovery snapshot backup
      try {
        const catalogBackupDocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'backup', 'latest_snapshot');
        await setDoc(catalogBackupDocRef, {
          testId,
          snapshotAction: 'unpublish',
          backupTimestamp: new Date().toISOString(),
        }, { merge: true }).catch(() => {});
      } catch {}

      // 2. Delete discrete paper doc under test_leaderboards
      const docRef = doc(db, 'test_leaderboards', testId, 'summary', 'published_paper');
      await deleteDoc(docRef).catch(() => {});


    } catch (err) {
      console.warn('Could not complete cloud unpublish:', err);
    }
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tests-published-updated', { detail: { testId, isPublished: false } }));
  }
}

/**
 * Toggle publish status of a test by the Master Account.
 */
export async function toggleTestPublishStatus(test: MathTest): Promise<{ isPublished: boolean; test: MathTest }> {
  const isCurrentlyPublished = isTestPublished(test.id);

  if (isCurrentlyPublished) {
    await unpublishMasterTest(test.id);
    const updatedTest = { ...test, isPublic: false };
    (updatedTest as any).isMasterTest = false;
    (updatedTest as any).isOfficial = false;
    (updatedTest as any).publishedToStudents = false;
    return { isPublished: false, test: updatedTest };
  } else {
    const result = await publishMasterTest(test);
    return { isPublished: true, test: result.test };
  }
}

function mergeAndCachePublishedTests(rawTests: Record<string, any>): MathTest[] {
  const list: MathTest[] = [];
  const ids: string[] = [];
  const existingMap = getGlobalPublishedTestsMap();
  const mergedMap: Record<string, MathTest> = {};

  Object.values(rawTests || {}).forEach((t: any) => {
    if (t && t.id && !isDeprecatedTest(t)) {
      const existing = existingMap[t.id];
      const cached = getCachedFullTest(t.id);
      const hasQ = Array.isArray(t.questions) && t.questions.length > 0;
      const existingHasQ = existing && Array.isArray(existing.questions) && existing.questions.length > 0;
      const cachedHasQ = cached && Array.isArray(cached.questions) && cached.questions.length > 0;

      const resolvedQuestions = hasQ
        ? t.questions
        : (existingHasQ ? existing.questions : (cachedHasQ ? cached.questions : (t.questions || [])));

      const resolvedCount =
        resolvedQuestions.length ||
        t.questionCount ||
        (existing as any)?.questionCount ||
        (cached as any)?.questionCount ||
        t.timeLimitMinutes ||
        50;

      const testWithQuestions: MathTest = {
        ...t,
        questions: resolvedQuestions,
        questionCount: resolvedCount,
      };
      mergedMap[t.id] = testWithQuestions;
      list.push(testWithQuestions);
      ids.push(t.id);
    }
  });

  try {
    secureStorage.setItem(GLOBAL_PUBLISHED_TESTS_KEY, JSON.stringify(mergedMap));
    secureStorage.setItem(MASTER_PUBLISHED_TESTS_KEY, JSON.stringify(ids));
  } catch {}
  return list;
}

/**
 * Synchronously load published master tests from local storage,
 * and asynchronously fetch / listen for real-time cloud updates.
 */
export async function fetchPublishedMasterTestsFromCloud(): Promise<MathTest[]> {
  if (isOfflineLocalOnlyMode()) return getGlobalPublishedTests();

  let kvReachableButEmpty = false;
  if (isFeatureEnabled('CLOUDFLARE_PUBLISHED_CATALOG_KV') && isCloudflareApiConfigured()) {
    try {
      const cfCatalog = await cfFetchPublishedCatalog();
      if (cfCatalog) {
        const entriesCount = Object.keys(cfCatalog.tests || {}).length;
        if (entriesCount > 0) {
          return mergeAndCachePublishedTests(cfCatalog.tests);
        }
        kvReachableButEmpty = true;
      }
    } catch {}
  }

  try {
    // 1. Primary Firestore fallback: MASTER_CATALOG summary (1 Read for all published tests)
    const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests');
    const snap = await getDoc(catalogDocRef).catch(() => null);

    if (snap && snap.exists()) {
      const data = snap.data();
      let rawTests = { ...(data.tests || {}) };

      // Scientific Part 2 Chunking: If hasPart2 is true, read Part 2 and merge seamlessly
      if (data.hasPart2) {
        try {
          const catalogPart2DocRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests_part_2');
          const part2Snap = await getDoc(catalogPart2DocRef).catch(() => null);
          if (part2Snap && part2Snap.exists()) {
            const p2Data = part2Snap.data();
            if (p2Data && p2Data.tests) {
              rawTests = { ...rawTests, ...p2Data.tests };
            }
          }
        } catch (p2Err) {
          console.warn('Could not read published_tests_part_2:', p2Err);
        }
      }

      const list = mergeAndCachePublishedTests(rawTests);
      if (
        kvReachableButEmpty &&
        list.length > 0 &&
        auth.currentUser &&
        isMasterUser({ email: auth.currentUser.email || '' })
      ) {
        void cfSeedPublishedCatalog(
          list as unknown as Record<string, unknown>[],
          getActiveAppInstituteIdOrPrimary()
        ).catch(() => {});
      }
      return list;
    }
  } catch (err) {
    console.warn('Failed to fetch published master tests from cloud:', err);
  }

  return getGlobalPublishedTests();
}

function subscribeToPublishedMasterTestsFirestoreFallback(
  onUpdate: (tests: MathTest[]) => void
): () => void {
  try {
    const catalogPath = 'test_leaderboards/MASTER_CATALOG/summary/published_tests';
    const unsubscribe = listenerManager.subscribeDocument(
      catalogPath,
      () => doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          let rawTests = { ...(data.tests || {}) };

          const processAndNotify = (allMap: Record<string, any>) => {
            const list = mergeAndCachePublishedTests(allMap);
            onUpdate(list);
            window.dispatchEvent(new CustomEvent('tests-published-updated', { detail: { count: list.length } }));
          };

          if (data.hasPart2) {
            getDoc(doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', 'published_tests_part_2'))
              .then((p2Snap) => {
                if (p2Snap && p2Snap.exists()) {
                  const p2Data = p2Snap.data();
                  if (p2Data?.tests) {
                    rawTests = { ...rawTests, ...p2Data.tests };
                  }
                }
              })
              .catch(() => {})
              .finally(() => {
                processAndNotify(rawTests);
              });
          } else {
            processAndNotify(rawTests);
          }
        }
      },
      (error) => {
        console.warn('Published master tests subscription notice:', error?.message);
      }
    );

    return unsubscribe;
  } catch (e) {
    console.warn('Could not establish real-time published master tests listener:', e);
    return () => {};
  }
}

/**
 * Real-time subscription to published master tests for all students.
 * Routes via Workers KV + Edge Cache when CLOUDFLARE_PUBLISHED_CATALOG_KV is enabled,
 * falling back to Firestore on cold KV state.
 */
export function subscribeToPublishedMasterTests(
  onUpdate: (tests: MathTest[]) => void
): () => void {
  if (isOfflineLocalOnlyMode() || typeof window === 'undefined') {
    return () => {};
  }

  if (isFeatureEnabled('CLOUDFLARE_PUBLISHED_CATALOG_KV') && isCloudflareApiConfigured()) {
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let fallbackUnsub: (() => void) | null = null;

    const pullKv = async (): Promise<boolean> => {
      const cfCatalog = await cfFetchPublishedCatalog().catch(() => null);
      if (cancelled) return true;
      if (cfCatalog && Object.keys(cfCatalog.tests || {}).length > 0) {
        const list = mergeAndCachePublishedTests(cfCatalog.tests);
        onUpdate(list);
        window.dispatchEvent(new CustomEvent('tests-published-updated', { detail: { count: list.length } }));
        return true;
      }
      return false;
    };

    void pullKv().then((hasKvEntries) => {
      if (cancelled) return;
      if (hasKvEntries) {
        pollTimer = setInterval(() => {
          void pullKv();
        }, 30000);
      } else {
        fallbackUnsub = subscribeToPublishedMasterTestsFirestoreFallback(onUpdate);
      }
    });

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (fallbackUnsub) fallbackUnsub();
    };
  }

  return subscribeToPublishedMasterTestsFirestoreFallback(onUpdate);
}

/**
 * Helper to determine which batch IDs the current user is enrolled in or authorized to access.
 */
export function getUserEnrolledBatchIds(currentUser?: any, isUserMaster?: boolean): Set<string> {
  const set = new Set<string>();
  if (isUserMaster) return set; // Master has universal access

  // 1. Check user state in Encrypted Vault
  try {
    const rawUser = secureStorage.getItem('elevatelabs_user_v2');
    if (rawUser) {
      const u = JSON.parse(rawUser);
      if (Array.isArray(u?.enrolledBatchIds)) {
        u.enrolledBatchIds.forEach((id: string) => {
          if (id) set.add(id);
        });
      }
    }
  } catch {}

  // 2. Check direct currentUser object
  if (currentUser) {
    if (Array.isArray(currentUser.enrolledBatchIds)) {
      currentUser.enrolledBatchIds.forEach((id: string) => {
        if (id) set.add(id);
      });
    }
  }

  // 3. Check enrollments list in storage
  try {
    const rawEnr = secureStorage.getItem('elevatelabs_enrollments_v2');
    if (rawEnr) {
      const enrollments = JSON.parse(rawEnr);
      if (Array.isArray(enrollments)) {
        const email = (currentUser?.email || '').toLowerCase().trim();
        const phone = (currentUser?.phoneNumber || (currentUser as any)?.phone || '').trim();
        const uid = currentUser?.uid || (currentUser as any)?.id;

        enrollments.forEach((e: any) => {
          if (e && e.batchId && e.status === 'active') {
            if (!uid || uid === 'guest' || String(uid).startsWith('guest') || isGuestUser(currentUser)) {
              // Guest enrollment
              if (e.userId === uid || e.id?.includes('guest') || e.studentEmail === 'guest@elevate.internal') {
                set.add(e.batchId);
              }
            } else {
              // Authenticated student enrollment
              if (
                (email && e.studentEmail && e.studentEmail.toLowerCase().trim() === email) ||
                (phone && e.studentPhone && e.studentPhone.trim() === phone) ||
                (uid && e.userId === uid)
              ) {
                set.add(e.batchId);
              }
            }
          }
        });
      }
    }
  } catch {}

  // 4. Batches allowing open guest access
  try {
    const rawBatches = secureStorage.getItem('elevatelabs_batches_v2') || secureStorage.getItem('elevatelabs_cloud_batches_cache');
    const guestMode = secureStorage.getItem('elevatelabs_guest_access_mode_v2');
    if (rawBatches) {
      const batches = JSON.parse(rawBatches);
      if (Array.isArray(batches)) {
        batches.forEach((b: any) => {
          if (b && b.id && b.isPublished !== false) {
            if (guestMode === 'all_batches' || b.allowGuestAccess) {
              set.add(b.id);
            }
          }
        });
      }
    }
  } catch {}

  return set;
}

/**
 * Merge published master tests into a student's tests list.
 * If user is master, includes master-published tests, user tests, and all batch tests.
 * If user is guest, returns sample tests plus tests from batches in which the visitor is enrolled.
 * If user is authenticated student, combines student's tests with published tests and tests for their enrolled batches.
 */
export function mergePublishedMasterTests(
  userTests: MathTest[],
  isUserMaster: boolean,
  isGuest: boolean = false,
  currentUser?: any
): MathTest[] {
  const published = getGlobalPublishedTests();
  const testMap = new Map<string, MathTest>();
  const enrolledBatchIds = getUserEnrolledBatchIds(currentUser, isUserMaster);
  const deletedIds = getAllDeletedTestIds(currentUser?.uid || null);

  // Read available batch tests from Encrypted Vault
  let rawBatchTests: any[] = [];
  try {
    const savedBatchTests = secureStorage.getItem('elevatelabs_batch_tests_v2');
    if (savedBatchTests) {
      const parsed = JSON.parse(savedBatchTests);
      if (Array.isArray(parsed)) {
        rawBatchTests = parsed.filter((b) => !isDeprecatedTest(b));
      }
    }
  } catch {}

  let rawBatches: any[] = [];
  let rawChapters: any[] = [];
  try {
    const savedBatches = secureStorage.getItem('elevatelabs_batches_v2') || secureStorage.getItem('elevatelabs_cloud_batches_cache');
    if (savedBatches) {
      rawBatches = JSON.parse(savedBatches);
    }
    const savedChapters = secureStorage.getItem('elevatelabs_chapters_v2') || secureStorage.getItem('elevatelabs_cloud_chapters_cache');
    if (savedChapters) {
      rawChapters = JSON.parse(savedChapters);
    }
  } catch {}

  // Helper to add a batch test card to testMap
  const addBatchTestToMap = (bt: any) => {
    const tid = bt.testId || bt.id;
    if (!tid || isDeprecatedTest(bt) || deletedIds.has(tid)) return;

    // Filter by enrollment: If not Master, user must be enrolled in bt.batchId
    if (!isUserMaster && bt.batchId && !enrolledBatchIds.has(bt.batchId)) {
      return;
    }

    const batchObj = Array.isArray(rawBatches) ? rawBatches.find((b: any) => b.id === bt.batchId) : null;
    const batchTitle = batchObj?.title || (bt as any).batchTitle || null;
    const targetChapterId = bt.chapterId || bt.folderId || null;
    const chapterObj = Array.isArray(rawChapters)
      ? rawChapters.find(
          (c: any) =>
            (targetChapterId && c.id === targetChapterId) ||
            (c.batchId === bt.batchId && Array.isArray(c.testIds) && c.testIds.includes(tid))
        )
      : null;
    const folderName = chapterObj?.title || (bt as any).folderName || (bt as any).chapterTitle || null;
    const resolvedChapterId = chapterObj?.id || targetChapterId || null;

    const mapKey = bt.batchId ? `${bt.batchId}::${tid}` : tid;
    const existing = testMap.get(mapKey);
    if (existing) {
      if (!existing.batchTitle && batchTitle) {
        existing.batchTitle = batchTitle;
      }
      if (!existing.batchId && bt.batchId) {
        existing.batchId = bt.batchId;
      }
      if (!existing.folderName && folderName) {
        existing.folderName = folderName;
      }
      if (!existing.chapterId && resolvedChapterId) {
        existing.chapterId = resolvedChapterId;
      }
      (existing as any).isBatchTest = true;
    } else {
      // Resolve questions from cached full test or bt.questions
      let cachedQuestions: any[] = [];
      if (Array.isArray(bt.questions) && bt.questions.length > 0) {
        cachedQuestions = bt.questions;
      } else {
        try {
          const rawCached = secureStorage.getItem(`batch_${bt.batchId}_test_${tid}`);
          if (rawCached) {
            const parsedCached = JSON.parse(rawCached);
            if (Array.isArray(parsedCached?.questions)) {
              cachedQuestions = parsedCached.questions;
            }
          }
        } catch {}
      }

      const qLen = cachedQuestions.length;
      const count = qLen || bt.questionCount || (bt as any).questionsCount || 20;
      const dur = getTestDurationMinutes(bt) || 25;

      testMap.set(mapKey, {
        id: tid,
        testId: tid,
        originalTestId: (bt as any).originalTestId || getSourceTestId({ id: tid, batchId: bt.batchId }),
        batchId: bt.batchId,
        batchTitle,
        folderName: folderName || undefined,
        chapterId: resolvedChapterId || undefined,
        title: bt.title || 'Batch Test',
        topic: bt.topic || (batchTitle ? `${batchTitle} Test` : 'Batch Assessment'),
        difficulty: ((bt.difficulty as any) || 'Medium') as any,
        timeLimitMinutes: dur,
        time: dur,
        durationMinutes: dur,
        questionCount: count,
        questions: cachedQuestions,
        isPublic: true,
        isBatchTest: true,
        catalogChunkId: bt.catalogChunkId || (bt as any).chunkId || 'chunk_1',
        chunkId: (bt as any).chunkId || bt.catalogChunkId || 'chunk_1',
        passingScorePercentage: bt.passingScorePercentage || 40,
        paperRevision: (bt as any).paperRevision || 1,
        revisionNumber: (bt as any).revisionNumber || 1,
        publishedAt: bt.publishedAt,
        createdAt: bt.publishedAt || (bt as any).createdAt,
      } as any);
    }
  };

  // GUEST PRIVILEGE: In guest mode, visitors strictly see ONLY tests from public/guest-accessible batches
  if (isGuest) {
    if (Array.isArray(rawBatchTests) && rawBatchTests.length > 0) {
      rawBatchTests.forEach(addBatchTestToMap);
    }
    return Array.from(testMap.values());
  }

  // 1. Master-only global published tests (Students NEVER see Master Console tests unless published to their enrolled batch)
  if (isUserMaster) {
    published.forEach((t) => {
      if (t && t.id && !isDeprecatedTest(t) && !deletedIds.has(t.id)) {
        const qLen = Array.isArray(t.questions) && t.questions.length > 0 ? t.questions.length : 0;
        const count = qLen || t.questionCount || (t as any).questionsCount || 25;
        const dur = getTestDurationMinutes(t);
        testMap.set(t.id, {
          ...t,
          timeLimitMinutes: dur,
          time: dur,
          durationMinutes: dur,
          questionCount: count,
        });
      }
    });
  }

  // 2. Add user's own authored tests (e.g. created via enabled Test Creator / Custom Builder)
  const sampleIds = new Set(SAMPLE_MATH_TESTS.map((s) => s.id));
  const currentUid = currentUser?.uid || null;
  const liveBatchTestIds = new Set(
    rawBatchTests.map((bt: any) => bt?.testId || bt?.id).filter(Boolean)
  );
  userTests.forEach((t) => {
    if (!t || !t.id || isDeprecatedTest(t) || deletedIds.has(t.id)) return;
    if (!isUserMaster) {
      // Never leak hardcoded sample tests or other users' / global master tests to students
      if (sampleIds.has(t.id) || t.id.startsWith('sample-') || t.id.startsWith('math-')) return;
      if (t.batchId && !enrolledBatchIds.has(t.batchId)) return;
      if (!t.batchId && currentUid && t.authorId && t.authorId !== currentUid) return;
      // Never resurrect unpublished/deleted batch tests from cached scoped userTests
      if (((t as any).isBatchTest || (t.batchId && t.authorId !== currentUid)) && !liveBatchTestIds.has(t.id)) {
        return;
      }
    }
    const existing = testMap.get(t.id);
    const qLen = Array.isArray(t.questions) && t.questions.length > 0
      ? t.questions.length
      : (existing && Array.isArray(existing.questions) && existing.questions.length > 0 ? existing.questions.length : 0);
    const count = qLen || t.questionCount || existing?.questionCount || (t as any).questionsCount || 25;
    const dur = getTestDurationMinutes(t) || (existing ? getTestDurationMinutes(existing) : 25);
    testMap.set(t.id, {
      ...existing,
      ...t,
      timeLimitMinutes: dur,
      time: dur,
      durationMinutes: dur,
      questions: (Array.isArray(t.questions) && t.questions.length > 0) ? t.questions : (existing?.questions || []),
      questionCount: count,
    });
  });

  // 3. Add Batch Tests (filtered by user's enrolled batches, or all batches for Master)
  try {
    if (Array.isArray(rawBatchTests) && rawBatchTests.length > 0) {
      rawBatchTests.forEach(addBatchTestToMap);
    }
  } catch (err) {
    console.warn('Error merging batch tests in masterAccount:', err);
  }

  return Array.from(testMap.values());
}

/**
 * Helper to get the assigned remedial tests key for a student.
 */
function getStudentAssignedKey(studentId: string): string {
  const sanitized = studentId || 'local-user';
  return `elevate_assigned_tests_${sanitized}`;
}

/**
 * Retrieve all remedial tests assigned to a specific student.
 * Filters out unassigned tests automatically.
 * Returns empty array for guest users.
 */
export function getAssignedRemedialTestsForStudent(studentId: string): AssignedRemedialTest[] {
  if (!studentId || !studentId.trim()) return [];
  try {
    const key = getStudentAssignedKey(studentId);
    const raw = secureStorage.getItem(key);
    if (!raw) return [];
    const list: AssignedRemedialTest[] = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((a) => !a.isUnassigned);
  } catch {
    return [];
  }
}

export function removeAssignedRemedialTestForStudent(assignmentId: string, studentId?: string): void {
  try {
    if (studentId) {
      const key = getStudentAssignedKey(studentId);
      const raw = secureStorage.getItem(key);
      if (raw) {
        const current: AssignedRemedialTest[] = JSON.parse(raw);
        if (Array.isArray(current)) {
          const updated = current.filter((a) => a.id !== assignmentId);
          secureStorage.setItem(key, JSON.stringify(updated));
        }
      }
    }

    // Also scan all elevate_assigned_tests_* keys and purge completely
    for (const k of secureStorage.keys('elevate_assigned_tests_')) {
      try {
        const raw = secureStorage.getItem(k);
        if (raw) {
          const current: AssignedRemedialTest[] = JSON.parse(raw);
          if (Array.isArray(current)) {
            const updated = current.filter((a) => a.id !== assignmentId);
            secureStorage.setItem(k, JSON.stringify(updated));
          }
        }
      } catch {}
    }
  } catch {}
}

export function saveAssignedRemedialTestForStudent(assignment: AssignedRemedialTest): void {
  try {
    if (!assignment || !assignment.studentId) {
      return;
    }

    const ledger = getMasterDispatchLedger();
    const ledgerItem = ledger.find((a) => a.id === assignment.id);
    if ((ledgerItem && ledgerItem.isUnassigned) || assignment.isUnassigned) {
      removeAssignedRemedialTestForStudent(assignment.id, assignment.studentId);
      return;
    }

    const key = getStudentAssignedKey(assignment.studentId);
    const current = getAssignedRemedialTestsForStudent(assignment.studentId);
    const index = current.findIndex((a) => a.id === assignment.id);
    if (index >= 0) {
      current[index] = assignment;
    } else {
      current.unshift(assignment);
    }
    secureStorage.setItem(key, JSON.stringify(current));
  } catch (err) {
    console.warn('Failed to save assigned remedial test:', err);
  }
}

export async function markRemedialTestCompleted(
  assignmentId: string, 
  studentId: string, 
  score: number, 
  percentage: number
): Promise<void> {
  const completedAt = new Date().toISOString();

  // Save into local completion map (0 Firestore shared-doc writes / 0 snapshot fan-out)
  try {
    const completedMap = getLocalCompletedRemedialMap();
    completedMap[assignmentId] = { score, percentage, completedAt };
    secureStorage.setItem(REMEDIAL_COMPLETED_MAP_KEY, JSON.stringify(completedMap));
  } catch {}

  const assigned = getAssignedRemedialTestsForStudent(studentId);
  const target = assigned.find((a) => a.id === assignmentId);
  if (target) {
    target.isCompleted = true;
    target.completedScore = score;
    target.completedPercentage = percentage;
    target.completedAt = completedAt;
    saveAssignedRemedialTestForStudent(target);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { completedId: assignmentId } }));
  }
}

export function getMasterDispatchLedger(): AssignedRemedialTest[] {
  try {
    const raw = secureStorage.getItem(MASTER_DISPATCH_LEDGER_KEY);
    const parsed: AssignedRemedialTest[] = raw ? JSON.parse(raw) : [];
    const deletedIds = getDeletedRemedialIds();
    const dismissedIds = getMasterDismissedLedgerIds();
    return parsed.filter(
      (a) => a && a.id && !deletedIds.has(a.id) && !dismissedIds.has(a.id) && !(a as any).deletedFromMaster
    );
  } catch {
    return [];
  }
}

export async function fetchMasterDispatchLedgerFromCloud(
  workspaceBatchIds?: string[]
): Promise<AssignedRemedialTest[]> {
  const local = getMasterDispatchLedger();
  const deletedIds = getDeletedRemedialIds();
  const dismissedIds = getMasterDismissedLedgerIds();
  const filteredLocal = local.filter(
    (a) => a && a.id && !deletedIds.has(a.id) && !dismissedIds.has(a.id) && !(a as any).deletedFromMaster
  );

  if (filteredLocal.length !== local.length) {
    secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(filteredLocal));
  }

  if (isOfflineLocalOnlyMode()) return filteredLocal;

  try {
    if (!auth.currentUser && typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady().catch(() => {});
    }

    // Phase 2: Cloudflare D1 strongly consistent master dispatch ledger
    let cfD1Empty = false;
    if (auth.currentUser && isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      const cfData = await cfListMasterDirectives({
        workspaceId: getActiveAppInstituteIdOrPrimary(),
        batchIds: workspaceBatchIds,
      });
      if (cfData) {
        const hasD1State =
          cfData.directives.length > 0 ||
          cfData.deletedIds.length > 0 ||
          Object.keys(cfData.purgedBeforeByScope || {}).length > 0;
        if (hasD1State) {
          const entriesMap: Record<string, any> = {};
          cfData.directives.forEach((d: any) => {
            if (d?.id) entriesMap[d.id] = d;
          });
          const deletedMap: Record<string, string> = {};
          const nowStr = new Date().toISOString();
          cfData.deletedIds.forEach((id) => {
            deletedMap[id] = nowStr;
          });
          const d1Docs: CloudDirectiveDocSnapshot[] = [
            {
              scopeKey: 'global',
              docExists: true,
              entries: entriesMap,
              deletedIds: deletedMap,
              purgedBeforeAt: cfData.purgedBeforeByScope?.global,
            },
          ];
          Object.entries(cfData.purgedBeforeByScope || {}).forEach(([scopeKey, purgedAt]) => {
            if (scopeKey.startsWith('batch:')) {
              d1Docs.push({
                scopeKey: 'batch',
                batchId: scopeKey.slice(6),
                docExists: true,
                entries: {},
                purgedBeforeAt: purgedAt,
              });
            }
          });
          const reconciledD1 = reconcileMasterDispatchLedgerWithCloud({
            localLedger: filteredLocal,
            cloudDocs: d1Docs,
            localDeletedIds: deletedIds,
            localDismissedIds: dismissedIds,
          });
          if (reconciledD1.newlyDeletedIds.length > 0) {
            recordDeletedRemedialIds(reconciledD1.newlyDeletedIds);
            reconciledD1.newlyDeletedIds.forEach((delId) => removeAssignedRemedialTestForStudent(delId));
          }
          secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(reconciledD1.mergedLedger));
          saveSharedRemedialDirectivesLocal(
            reconciledD1.mergedLedger.filter((d) => d.isSharedDirective && !d.isUnassigned)
          );
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { synced: true } }));
          }
          return reconciledD1.mergedLedger;
        }
        cfD1Empty = true;
      }
    }

    const batchIdSet = new Set<string>();
    (workspaceBatchIds || []).forEach((bId) => {
      if (bId && bId !== 'all') batchIdSet.add(bId.trim());
    });
    filteredLocal.forEach((item) => {
      const bId = (item.batchId || (item as any).sourceBatchId || '').trim();
      if (bId) batchIdSet.add(bId);
    });
    getSharedRemedialDirectivesLocal().forEach((item) => {
      const bId = (item.batchId || (item as any).sourceBatchId || '').trim();
      if (bId) batchIdSet.add(bId);
    });

    const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments');
    const globalDirRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_DIRECTIVES', 'summary', 'active');
    const batchIdsArr = Array.from(batchIdSet);
    const batchDirRefs = batchIdsArr.map((bId) =>
      doc(db, 'test_leaderboards', `REMEDIAL_BATCH_${bId.replace(/[/.[\]*~#$]/g, '_')}`, 'summary', 'directives')
    );

    const [catalogSnap, globalDirSnap, ...batchSnaps] = await Promise.all([
      getDoc(catalogDocRef).catch(() => null),
      getDoc(globalDirRef).catch(() => null),
      ...batchDirRefs.map((ref) => getDoc(ref).catch(() => null)),
    ]);

    const cloudDocs: CloudDirectiveDocSnapshot[] = [];

    if (catalogSnap) {
      const data = catalogSnap.exists() ? catalogSnap.data() || {} : {};
      const allAsgs: Record<string, any> = { ...(data.assignments || {}) };
      Object.keys(data).forEach((k) => {
        if (k.startsWith('assignments.') && typeof data[k] === 'object' && data[k]?.id) {
          const subKey = k.replace('assignments.', '');
          if (!allAsgs[subKey]) allAsgs[subKey] = data[k];
        }
      });
      cloudDocs.push({
        scopeKey: 'catalog',
        docExists: catalogSnap.exists(),
        entries: allAsgs,
        deletedIds: data.deletedIds,
        purgedBeforeAt: data.purgedBeforeAt,
      });
    }

    if (globalDirSnap) {
      const dData = globalDirSnap.exists() ? globalDirSnap.data() || {} : {};
      cloudDocs.push({
        scopeKey: 'global',
        docExists: globalDirSnap.exists(),
        entries: dData.directives || {},
        deletedIds: dData.deletedIds,
        purgedBeforeAt: dData.purgedBeforeAt,
      });
    }

    batchSnaps.forEach((bSnap, idx) => {
      if (!bSnap) return;
      const bData = bSnap.exists() ? bSnap.data() || {} : {};
      cloudDocs.push({
        scopeKey: 'batch',
        batchId: batchIdsArr[idx],
        docExists: bSnap.exists(),
        entries: bData.directives || {},
        deletedIds: bData.deletedIds,
        purgedBeforeAt: bData.purgedBeforeAt,
      });
    });

    const reconciled = reconcileMasterDispatchLedgerWithCloud({
      localLedger: filteredLocal,
      cloudDocs,
      localDeletedIds: deletedIds,
      localDismissedIds: dismissedIds,
    });

    if (reconciled.newlyDeletedIds.length > 0) {
      recordDeletedRemedialIds(reconciled.newlyDeletedIds);
      reconciled.newlyDeletedIds.forEach((delId) => removeAssignedRemedialTestForStudent(delId));
    }

    secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(reconciled.mergedLedger));
    saveSharedRemedialDirectivesLocal(
      reconciled.mergedLedger.filter((d) => d.isSharedDirective && !d.isUnassigned)
    );

    if (cfD1Empty && reconciled.mergedLedger.length > 0 && auth.currentUser) {
      Promise.all(
        reconciled.mergedLedger.slice(0, 100).map((d) =>
          cfUpsertRemedialDirective(d as unknown as Record<string, unknown>).catch(() => false)
        )
      ).catch(() => {});
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { synced: true } }));
    }

    return reconciled.mergedLedger;
  } catch (err) {
    console.warn('Could not fetch master dispatch ledger from cloud:', err);
  }

  return filteredLocal;
}

/**
 * Toggle assigned vs unassigned status of a dispatched remedial test.
 * When unassigned, it is immediately revoked from the student's mock tests library.
 */
export async function toggleRemedialAssignmentStatus(
  assignmentId: string
): Promise<{ isAssigned: boolean }> {
  try {
    const ledger = getMasterDispatchLedger();
    const item = ledger.find((a) => a.id === assignmentId);
    if (!item) return { isAssigned: false };

    const wasUnassigned = Boolean(item.isUnassigned);
    const newIsUnassigned = !wasUnassigned;
    const nowIso = new Date().toISOString();

    item.isUnassigned = newIsUnassigned;
    item.unassignedAt = newIsUnassigned ? nowIso : undefined;
    item.updatedAt = nowIso;

    // 1. Save updated ledger locally
    secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(ledger));

    // 1b. Update shared directives local store
    if (item.isSharedDirective) {
      const sharedList = getSharedRemedialDirectivesLocal().filter((d) => d.id !== assignmentId);
      if (!newIsUnassigned) sharedList.unshift({ ...item, isUnassigned: false });
      saveSharedRemedialDirectivesLocal(sharedList);
    }

    // 2. Update Encrypted Vault across ALL student keys
    try {
      for (const k of secureStorage.keys('elevate_assigned_tests_')) {
        try {
          const raw = secureStorage.getItem(k);
          if (raw) {
            const list: AssignedRemedialTest[] = JSON.parse(raw);
            if (Array.isArray(list)) {
              if (newIsUnassigned) {
                const filtered = list.filter((a) => a.id !== assignmentId);
                secureStorage.setItem(k, JSON.stringify(filtered));
              } else {
                const idx = list.findIndex((a) => a.id === assignmentId);
                if (idx >= 0) {
                  list[idx].isUnassigned = false;
                  delete list[idx].unassignedAt;
                } else if (
                  k.includes(item.studentId) ||
                  (item.studentEmail && k.includes(item.studentEmail.toLowerCase().replace(/[@.]/g, '_')))
                ) {
                  list.unshift({ ...item, isUnassigned: false });
                }
                secureStorage.setItem(k, JSON.stringify(list));
              }
            }
          }
        } catch {}
      }
    } catch {}

    // When re-assigning non-shared assignment, ensure student gets the assigned test
    if (!newIsUnassigned && !item.isSharedDirective) {
      saveAssignedRemedialTestForStudent({ ...item, isUnassigned: false });
    }

    // 3. Synchronize status with Cloudflare D1 (primary) or Firestore fallback
    if (!isOfflineLocalOnlyMode() && auth.currentUser) {
      let syncedToD1 = false;
      if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
        syncedToD1 = await cfPatchRemedialDirective(assignmentId, {
          workspaceId: item.workspaceId || getActiveAppInstituteIdOrPrimary(),
          isUnassigned: newIsUnassigned,
          unassignedAt: item.unassignedAt,
          directive: item as unknown as Record<string, unknown>,
        }).catch(() => false);
      }

      if (!syncedToD1 && item.isSharedDirective) {
        try {
          const targetRef = getDirectiveCloudTargetRef(item);
          const nowIso = new Date().toISOString();
          await setDoc(
            targetRef,
            {
              directives: {
                [assignmentId]: sanitizeForFirestore({
                  ...item,
                  isUnassigned: newIsUnassigned,
                  ...(newIsUnassigned ? { unassignedAt: item.unassignedAt } : {}),
                  updatedAt: nowIso,
                }),
              },
              updatedAt: nowIso,
            },
            { merge: true }
          ).catch(() => {});
        } catch (err) {
          console.warn('Cloud sync for shared directive toggle notice:', err);
        }
      } else if (!syncedToD1) {
        try {
          const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments');
        
        // Fetch current catalog doc to update the assignments map accurately
        const catSnap = await getDoc(catalogDocRef).catch(() => null);
        const catData = catSnap?.exists() ? catSnap.data() : {};
        const catAssignments = { ...(catData.assignments || {}) };

        // Also normalize any legacy dotted keys
        Object.keys(catData).forEach((k) => {
          if (k.startsWith('assignments.') && typeof catData[k] === 'object' && catData[k]?.id) {
            const asgKey = k.replace('assignments.', '');
            if (!catAssignments[asgKey]) catAssignments[asgKey] = catData[k];
          }
        });

        if (newIsUnassigned) {
          if (catAssignments[assignmentId]) {
            catAssignments[assignmentId].isUnassigned = true;
            catAssignments[assignmentId].unassignedAt = item.unassignedAt;
          } else {
            catAssignments[assignmentId] = { ...sanitizeForFirestore(item), isUnassigned: true, unassignedAt: item.unassignedAt };
          }
          await setDoc(catalogDocRef, {
            assignments: catAssignments,
            updatedAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});

          // Clean up student doc
          const safeStudentId = (item.studentId || '').replace(/[/.[\]*~#$]/g, '_');
          if (safeStudentId) {
            const studentDocRef = doc(db, 'test_leaderboards', `REMEDIAL_${safeStudentId}`, 'summary', 'assignment');
            const snap = await getDoc(studentDocRef).catch(() => null);
            if (snap && snap.exists()) {
              const d = snap.data();
              if (Array.isArray(d.assignments)) {
                const updated = d.assignments.filter((a: any) => a.id !== assignmentId);
                await setDoc(studentDocRef, { assignments: sanitizeForFirestore(updated), updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
              }
            }
          }

          if (item.studentEmail) {
            const emailSlug = item.studentEmail.toLowerCase().replace(/[@.]/g, '_').replace(/[/.[\]*~#$]/g, '_');
            const emailDocRef = doc(db, 'test_leaderboards', `REMEDIAL_${emailSlug}`, 'summary', 'assignment');
            const snap = await getDoc(emailDocRef).catch(() => null);
            if (snap && snap.exists()) {
              const d = snap.data();
              if (Array.isArray(d.assignments)) {
                const updated = d.assignments.filter((a: any) => a.id !== assignmentId);
                await setDoc(emailDocRef, { assignments: sanitizeForFirestore(updated), updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
              }
            }
          }

          const allRemedialDocRef = doc(db, 'test_leaderboards', 'REMEDIAL_ALL', 'summary', 'assignment');
          const allSnap = await getDoc(allRemedialDocRef).catch(() => null);
          if (allSnap && allSnap.exists()) {
            const d = allSnap.data();
            if (Array.isArray(d.assignments)) {
              const updated = d.assignments.filter((a: any) => a.id !== assignmentId);
              await setDoc(allRemedialDocRef, { assignments: sanitizeForFirestore(updated), updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
            }
          }
        } else {
          // Re-assigned
          catAssignments[assignmentId] = sanitizeForFirestore({ ...item, isUnassigned: false });
          delete catAssignments[assignmentId].unassignedAt;

          await setDoc(catalogDocRef, {
            assignments: catAssignments,
            updatedAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});
        }
        } catch (err) {
          console.warn('Cloud sync for toggle remedial status notice:', err);
        }
      }
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { assignmentId, isAssigned: !newIsUnassigned } }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'remedial-tests-updated' }));
    }

    return { isAssigned: !newIsUnassigned };
  } catch (err) {
    console.warn('Failed to toggle remedial assignment status:', err);
    return { isAssigned: false };
  }
}

/**
 * Bulk action: Unassign all dispatched remedial tests matching targetIds (or entire ledger).
 * Performs atomic per-document cloud updates instead of N sequential writes.
 */
export async function unassignAllRemedialTests(targetIds?: string[]): Promise<void> {
  const ledger = getMasterDispatchLedger();
  const targetSet = targetIds && targetIds.length > 0 ? new Set(targetIds) : null;
  const nowIso = new Date().toISOString();
  const modifiedShared: AssignedRemedialTest[] = [];
  const modifiedLegacy: AssignedRemedialTest[] = [];

  for (const asg of ledger) {
    if (targetSet && !targetSet.has(asg.id)) continue;
    if (!asg.isUnassigned) {
      asg.isUnassigned = true;
      asg.unassignedAt = nowIso;
      asg.updatedAt = nowIso;
      if (asg.isSharedDirective) {
        modifiedShared.push({ ...asg });
      } else {
        modifiedLegacy.push({ ...asg });
      }
    }
  }

  secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(ledger));

  // Sync shared directives local cache
  if (modifiedShared.length > 0) {
    const modIds = new Set(modifiedShared.map((d) => d.id));
    saveSharedRemedialDirectivesLocal(getSharedRemedialDirectivesLocal().filter((d) => !modIds.has(d.id)));
  }

  // Revoke from any local student keys matching modified IDs
  const allModifiedIds = new Set([...modifiedShared, ...modifiedLegacy].map((d) => d.id));
  if (allModifiedIds.size > 0) {
    try {
      for (const k of secureStorage.keys('elevate_assigned_tests_')) {
        try {
          const raw = secureStorage.getItem(k);
          if (raw) {
            const list: AssignedRemedialTest[] = JSON.parse(raw);
            if (Array.isArray(list)) {
              secureStorage.setItem(k, JSON.stringify(list.filter((a) => a && !allModifiedIds.has(a.id))));
            }
          }
        } catch {}
      }
    } catch {}
  }

  // Group cloud writes: 1 write per affected directive doc + 1 write for legacy catalog if needed
  if (!isOfflineLocalOnlyMode() && auth.currentUser && allModifiedIds.size > 0) {
    try {
      const groupedShared = new Map<string, { ref: any; directivesPatch: Record<string, any> }>();
      for (const item of modifiedShared) {
        const bId = (item.batchId || (item as any).sourceBatchId || '').trim();
        const groupKey = bId || '__global__';
        if (!groupedShared.has(groupKey)) {
          groupedShared.set(groupKey, { ref: getDirectiveCloudTargetRef(item), directivesPatch: {} });
        }
        groupedShared.get(groupKey)!.directivesPatch[item.id] = sanitizeForFirestore({
          ...item,
          isUnassigned: true,
          unassignedAt: nowIso,
          updatedAt: nowIso,
        });
      }

      const cloudOps: Promise<any>[] = [];
      groupedShared.forEach(({ ref, directivesPatch }) => {
        cloudOps.push(
          setDoc(ref, { directives: directivesPatch, updatedAt: nowIso }, { merge: true }).catch(() => {})
        );
      });

      if (modifiedLegacy.length > 0) {
        const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments');
        const legacyPatch: Record<string, any> = {};
        modifiedLegacy.forEach((item) => {
          legacyPatch[item.id] = sanitizeForFirestore({
            ...item,
            isUnassigned: true,
            unassignedAt: nowIso,
            updatedAt: nowIso,
          });
        });
        cloudOps.push(
          setDoc(catalogDocRef, { assignments: legacyPatch, updatedAt: nowIso }, { merge: true }).catch(() => {})
        );
      }

      await Promise.all(cloudOps);
    } catch (err) {
      console.warn('Bulk unassign cloud sync notice:', err);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { bulkUnassigned: true } }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'remedial-tests-updated' }));
  }
}

/**
 * Permanently delete a specific dispatched remedial practice test.
 * Scope can be:
 * - 'both': Deletes from both user/student account and Master Console ledger everywhere (with cloud tombstone).
 * - 'master_only': Removes from Master Console tracking only; student keeps the test.
 */
export async function deleteRemedialAssignment(
  assignmentId: string,
  studentId?: string,
  studentEmail?: string,
  scope: RemedialDeleteScope = 'both'
): Promise<{ success: boolean }> {
  try {
    // Always dismiss from master ledger tracking
    recordMasterDismissedLedgerId(assignmentId);

    // 1. Remove from local Master Dispatch Ledger
    const ledger = getMasterDispatchLedger();
    const targetItem = ledger.find((a) => a.id === assignmentId);
    const updatedLedger = ledger.filter((a) => a.id !== assignmentId);
    secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(updatedLedger));

    const sId = studentId || targetItem?.studentId;
    const sEmail = studentEmail || targetItem?.studentEmail;
    const nowIso = new Date().toISOString();

    if (scope === 'master_only') {
      // In master_only mode, student keeps the test!
      if (!isOfflineLocalOnlyMode() && auth.currentUser) {
        let deletedInD1 = false;
        if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
          deletedInD1 = await cfDeleteRemedialDirective(
            assignmentId,
            'master_only',
            targetItem?.workspaceId || getActiveAppInstituteIdOrPrimary()
          ).catch(() => false);
        }
        if (!deletedInD1) {
        try {
          if (targetItem?.isSharedDirective) {
            const targetRef = getDirectiveCloudTargetRef(targetItem);
            await setDoc(
              targetRef,
              {
                directives: {
                  [assignmentId]: {
                    ...sanitizeForFirestore(targetItem),
                    deletedFromMaster: true,
                    updatedAt: nowIso,
                  },
                },
                updatedAt: nowIso,
              },
              { merge: true }
            ).catch(() => {});
          } else {
            const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments');
            const catSnap = await getDoc(catalogDocRef).catch(() => null);
            if (catSnap && catSnap.exists()) {
              const catData = catSnap.data();
              const currentAsgs: Record<string, any> = { ...(catData.assignments || {}) };
              if (currentAsgs[assignmentId]) {
                currentAsgs[assignmentId] = {
                  ...currentAsgs[assignmentId],
                  deletedFromMaster: true,
                  updatedAt: nowIso,
                };
                await setDoc(catalogDocRef, { assignments: currentAsgs, updatedAt: nowIso }, { merge: true });
              }
            }
          }
        } catch (err) {
          console.warn('Master-only delete notice:', err);
        }
        }
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { masterDismissedId: assignmentId } }));
      }
      return { success: true };
    }

    // scope === 'both': Delete from BOTH student and master account
    // 0. Add to persistent blacklist so it can never be resurrected from cloud or cache
    recordDeletedRemedialId(assignmentId);

    // 2. Remove from shared directives + student local storage keys
    saveSharedRemedialDirectivesLocal(getSharedRemedialDirectivesLocal().filter((d) => d.id !== assignmentId));
    removeAssignedRemedialTestForStudent(assignmentId, sId);
    if (sEmail) {
      removeAssignedRemedialTestForStudent(assignmentId, sEmail);
      const emailSlug = sEmail.toLowerCase().replace(/[@.]/g, '_');
      removeAssignedRemedialTestForStudent(assignmentId, emailSlug);
    }

    // 3. Cloudflare D1 soft-delete tombstone (primary) or Cloud Firestore deletion + Tombstone fallback
    if (!isOfflineLocalOnlyMode() && auth.currentUser) {
      let deletedInD1 = false;
      if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
        deletedInD1 = await cfDeleteRemedialDirective(
          assignmentId,
          'both',
          targetItem?.workspaceId || getActiveAppInstituteIdOrPrimary()
        ).catch(() => false);
      }

      if (!deletedInD1 && targetItem?.isSharedDirective) {
        try {
          const targetRef = getDirectiveCloudTargetRef(targetItem);
          const snap = await getDoc(targetRef).catch(() => null);
          const curData = snap && snap.exists() ? snap.data() || {} : {};
          const curDirectives = { ...(curData.directives || {}) };
          delete curDirectives[assignmentId];
          const updatedDeletedIds = mergeTombstoneDeletedIds(curData.deletedIds, [assignmentId], nowIso);
          await setDoc(
            targetRef,
            {
              ...(targetItem.batchId ? { batchId: targetItem.batchId } : {}),
              directives: curDirectives,
              deletedIds: updatedDeletedIds,
              updatedAt: nowIso,
            },
            { merge: false }
          ).catch(async () => {
            await updateDoc(targetRef, {
              [`directives.${assignmentId}`]: deleteField(),
              [`deletedIds.${assignmentId}`]: nowIso,
              updatedAt: nowIso,
            }).catch(() => {});
          });
        } catch {}
      } else if (!deletedInD1) {
        try {
          // A. Delete from MASTER_REMEDIAL_CATALOG with tombstone
          const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments');
          const catSnap = await getDoc(catalogDocRef).catch(() => null);
          const catData = catSnap && catSnap.exists() ? catSnap.data() || {} : {};
          const currentAsgs: Record<string, any> = { ...(catData.assignments || {}) };

          delete currentAsgs[assignmentId];
          delete catData[`assignments.${assignmentId}`];

          Object.keys(catData).forEach((k) => {
            if (k === `assignments.${assignmentId}` || (k.startsWith('assignments.') && catData[k]?.id === assignmentId)) {
              delete catData[k];
            }
          });

          const updatedCatDeleted = mergeTombstoneDeletedIds(catData.deletedIds, [assignmentId], nowIso);
          await setDoc(catalogDocRef, {
            ...catData,
            assignments: currentAsgs,
            deletedIds: updatedCatDeleted,
            updatedAt: nowIso,
          }).catch(() => {});

          await updateDoc(catalogDocRef, {
            [`assignments.${assignmentId}`]: deleteField(),
            [`deletedIds.${assignmentId}`]: nowIso,
          }).catch(() => {});

          // C. Clean from student's personal cloud doc
          const safeStudentId = (sId || '').replace(/[/.[\]*~#$]/g, '_');
          if (safeStudentId) {
            const studentDocRef = doc(db, 'test_leaderboards', `REMEDIAL_${safeStudentId}`, 'summary', 'assignment');
            const snap = await getDoc(studentDocRef).catch(() => null);
            if (snap && snap.exists()) {
              const data = snap.data();
              const asgs = (data.assignments || []).filter((a: any) => a && a.id !== assignmentId);
              await setDoc(studentDocRef, { assignments: sanitizeForFirestore(asgs), updatedAt: nowIso }, { merge: true }).catch(() => {});
            }
          }

          if (sEmail) {
            const emailSlug = sEmail.toLowerCase().replace(/[@.]/g, '_').replace(/[/.[\]*~#$]/g, '_');
            const emailDocRef = doc(db, 'test_leaderboards', `REMEDIAL_${emailSlug}`, 'summary', 'assignment');
            const snap = await getDoc(emailDocRef).catch(() => null);
            if (snap && snap.exists()) {
              const data = snap.data();
              const asgs = (data.assignments || []).filter((a: any) => a && a.id !== assignmentId);
              await setDoc(emailDocRef, { assignments: sanitizeForFirestore(asgs), updatedAt: nowIso }, { merge: true }).catch(() => {});
            }
          }
        } catch (err) {
          console.warn('Cloud deletion of remedial assignment notice:', err);
        }
      }
    }

    // 4. Notify UI everywhere
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { deletedId: assignmentId } }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'remedial-tests-updated' }));
    }

    return { success: true };
  } catch (err) {
    console.error('Failed to delete remedial assignment:', err);
    return { success: false };
  }
}

/**
 * Bulk action: Permanently delete dispatched remedial tests (all batches or filtered to active batch).
 * Writes authoritative `purgedBeforeAt` / `deletedIds` tombstones so secondary devices clear cleanly.
 */
export async function deleteAllRemedialAssignments(
  scope: RemedialDeleteScope = 'both',
  options?: { batchIds?: string[]; filterBatchId?: string }
): Promise<{ count: number }> {
  const filterBId = options?.filterBatchId && options.filterBatchId !== 'all' ? options.filterBatchId.trim() : undefined;
  const ledger = getMasterDispatchLedger();
  const targetItems = filterBId
    ? ledger.filter((a) => (a.batchId || (a as any).sourceBatchId || '').trim() === filterBId)
    : ledger;
  const remainingItems = filterBId
    ? ledger.filter((a) => (a.batchId || (a as any).sourceBatchId || '').trim() !== filterBId)
    : [];

  const targetIds: string[] = [];
  let count = 0;
  for (const asg of targetItems) {
    recordMasterDismissedLedgerId(asg.id);
    if (scope === 'both') {
      targetIds.push(asg.id);
    }
    count++;
  }
  if (scope === 'both' && targetIds.length > 0) {
    recordDeletedRemedialIds(targetIds);
  }

  secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(remainingItems));
  const nowIso = new Date().toISOString();

  if (scope === 'master_only') {
    if (!isOfflineLocalOnlyMode() && auth.currentUser) {
      let purgedD1 = false;
      if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
        purgedD1 = await cfPurgeRemedialDirectives({
          batchId: filterBId,
          workspaceId: getActiveAppInstituteIdOrPrimary(),
          scope: 'master_only',
        }).catch(() => false);
      }
      if (!purgedD1) {
      try {
        const targetIdSet = new Set(targetItems.map((t) => t.id));
        const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments');
        const catSnap = await getDoc(catalogDocRef).catch(() => null);
        if (catSnap && catSnap.exists()) {
          const catData = catSnap.data();
          const currentAsgs: Record<string, any> = { ...(catData.assignments || {}) };
          Object.keys(currentAsgs).forEach((k) => {
            if (currentAsgs[k] && (!filterBId || targetIdSet.has(k))) {
              currentAsgs[k].deletedFromMaster = true;
              currentAsgs[k].updatedAt = nowIso;
            }
          });
          await setDoc(catalogDocRef, { assignments: currentAsgs, updatedAt: nowIso }, { merge: true });
        }
      } catch {}
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { masterCleared: true } }));
    }
    return { count };
  }

  // scope === 'both': Purge from local shared directive + student keys
  const deletedIdSet = new Set(targetIds);
  if (filterBId) {
    saveSharedRemedialDirectivesLocal(
      getSharedRemedialDirectivesLocal().filter(
        (d) => !deletedIdSet.has(d.id) && (d.batchId || (d as any).sourceBatchId || '').trim() !== filterBId
      )
    );
    targetIds.forEach((id) => removeAssignedRemedialTestForStudent(id));
  } else {
    saveSharedRemedialDirectivesLocal([]);
    for (const k of secureStorage.keys('elevate_assigned_tests_')) {
      secureStorage.setItem(k, JSON.stringify([]));
    }
  }

  // Clean D1 directives (primary) or cloud directives + tombstones fallback
  if (!isOfflineLocalOnlyMode() && auth.currentUser) {
    let purgedD1 = false;
    if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      purgedD1 = await cfPurgeRemedialDirectives({
        batchId: filterBId,
        workspaceId: getActiveAppInstituteIdOrPrimary(),
        scope: 'both',
      }).catch(() => false);
    }
    if (!purgedD1) {
    try {
      if (filterBId) {
        const batchRef = doc(db, 'test_leaderboards', `REMEDIAL_BATCH_${filterBId.replace(/[/.[\]*~#$]/g, '_')}`, 'summary', 'directives');
        await setDoc(batchRef, {
          batchId: filterBId,
          directives: {},
          purgedBeforeAt: nowIso,
          deletedIds: mergeTombstoneDeletedIds(undefined, targetIds, nowIso),
          updatedAt: nowIso,
        }).catch(() => {});

        // Also purge any matching-batch items inside MASTER_REMEDIAL_DIRECTIVES or CATALOG if present
        const catalogDocRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments');
        const catSnap = await getDoc(catalogDocRef).catch(() => null);
        if (catSnap && catSnap.exists()) {
          const catData = catSnap.data() || {};
          const curAsgs: Record<string, any> = { ...(catData.assignments || {}) };
          Object.keys(curAsgs).forEach((k) => {
            const b = (curAsgs[k]?.batchId || curAsgs[k]?.sourceBatchId || '').trim();
            if (deletedIdSet.has(k) || b === filterBId) {
              delete curAsgs[k];
            }
          });
          await setDoc(catalogDocRef, {
            assignments: curAsgs,
            deletedIds: mergeTombstoneDeletedIds(catData.deletedIds, targetIds, nowIso),
            updatedAt: nowIso,
          }).catch(() => {});
        }
      } else {
        const batchTargets = new Set<string>();
        (options?.batchIds || []).forEach((bId) => {
          if (bId && bId !== 'all') batchTargets.add(bId.trim());
        });
        ledger.forEach((a) => {
          const bId = (a.batchId || (a as any).sourceBatchId || '').trim();
          if (bId) batchTargets.add(bId);
        });

        await Promise.all([
          setDoc(doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_DIRECTIVES', 'summary', 'active'), {
            directives: {},
            purgedBeforeAt: nowIso,
            deletedIds: mergeTombstoneDeletedIds(undefined, targetIds, nowIso),
            updatedAt: nowIso,
          }).catch(() => {}),
          ...Array.from(batchTargets).map((bId) =>
            setDoc(doc(db, 'test_leaderboards', `REMEDIAL_BATCH_${bId.replace(/[/.[\]*~#$]/g, '_')}`, 'summary', 'directives'), {
              batchId: bId,
              directives: {},
              purgedBeforeAt: nowIso,
              updatedAt: nowIso,
            }).catch(() => {})
          ),
          setDoc(doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_CATALOG', 'summary', 'assignments'), {
            assignments: {},
            purgedBeforeAt: nowIso,
            deletedIds: mergeTombstoneDeletedIds(undefined, targetIds, nowIso),
            updatedAt: nowIso,
          }).catch(() => {}),
        ]);
      }
    } catch {}
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { count: remainingItems.length, filterBatchId: filterBId } }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'remedial-tests-updated' }));
  }

  return { count };
}

/**
 * Strict attempt-to-test matcher for cohort diagnostics & remedial extraction.
 * Requires matching testId (and paperRevision/paperSignature when present).
 * Never conflates distinct tests with identical or similar titles.
 */
export function doesAttemptMatchTest(att: TestAttempt, test: MathTest): boolean {
  if (!att || !test) return false;
  return doesAttemptBelongToTestPaper(att, test);
}

/**
 * Extract targeted Question Pointers for a student based on their attempts across source tests.
 * Zero question duplication: stores only unique references and question data.
 * Supports multiple weakness categories simultaneously (wrong, unattempted, marked).
 */
export function extractStudentQuestionPointers(params: {
  sourceTests: MathTest[];
  studentAttempts: TestAttempt[];
  filterType: RemedialFilterType | RemedialFilterType[];
}): QuestionPointer[] {
  const { sourceTests, studentAttempts, filterType } = params;
  const pointers: QuestionPointer[] = [];
  const seenKeys = new Set<string>();

  // Normalize filter categories into an array of active categories
  const activeCategories: string[] = Array.isArray(filterType)
    ? filterType
    : (filterType === 'all_errors' ? ['wrong', 'unattempted', 'marked'] : [filterType]);

  for (const test of sourceTests) {
    let questions = normalizeQuestions(test.questions || []);

    // 1. First-tier hydration from global published tests cache
    if (questions.length === 0) {
      try {
        const globalMap = getGlobalPublishedTestsMap();
        if (globalMap[test.id]?.questions && globalMap[test.id].questions.length > 0) {
          questions = normalizeQuestions(globalMap[test.id].questions);
        }
      } catch {}
    }

    // 2. Second-tier hydration from in-memory full test cache
    if (questions.length === 0) {
      try {
        const cached = getCachedFullTest(test.id);
        if (cached?.questions && cached.questions.length > 0) {
          questions = normalizeQuestions(cached.questions);
        }
      } catch {}
    }

    // 3. Third-tier hydration from local scoped storage
    if (questions.length === 0) {
      try {
        const localList = loadScopedTests(null);
        const match = localList.find((t) => t.id === test.id);
        if (match?.questions && match.questions.length > 0) {
          questions = normalizeQuestions(match.questions);
        }
      } catch {}
    }

    // STRICT: Select ONLY the user's FIRST-EVER attempt of this test
    const matchingAttempts = studentAttempts.filter((att) => doesAttemptMatchTest(att, test));
    let attempt: TestAttempt | undefined;

    if (matchingAttempts.length > 0) {
      // 1. Look for explicit attemptNumber === 1 or isFirstAttempt === true
      const explicitFirst = matchingAttempts.find(
        (a) => (a as any).attemptNumber === 1 || (a as any).isFirstAttempt === true
      );
      if (explicitFirst) {
        attempt = explicitFirst;
      } else {
        // 2. Sort chronologically ascending: oldest is the first-ever attempt
        matchingAttempts.sort((a, b) => {
          const tA = new Date(a.completedAt || a.createdAt || 0).getTime();
          const tB = new Date(b.completedAt || b.createdAt || 0).getTime();
          return tA - tB;
        });
        attempt = matchingAttempts[0];
      }
    } else if (sourceTests.length === 1 && studentAttempts.length > 0) {
      const sorted = [...studentAttempts].sort((a, b) => {
        const tA = new Date(a.completedAt || a.createdAt || 0).getTime();
        const tB = new Date(b.completedAt || b.createdAt || 0).getTime();
        return tA - tB;
      });
      attempt = sorted[0];
    }

    // 4. Fourth-tier synthetic fallback: If test questions have not yet loaded over the network,
    // synthesize question index stubs from the student's attempt or questionCount so diagnostics never return 0 Qs
    if (questions.length === 0) {
      const qCountFromAttempt = (attempt as any)?.answers ? Object.keys(attempt.answers).length : 0;
      const qCountFromPoints = attempt?.totalPoints ? Math.round(attempt.totalPoints / 4) : 0;
      const count = (test as any).questionCount || qCountFromAttempt || qCountFromPoints || 50;
      const ansKeys = attempt?.answers ? Object.keys(attempt.answers) : [];

      questions = Array.from({ length: count }, (_, idx) => ({
        id: ansKeys[idx] || `q_${idx + 1}`,
        text: `Question ${idx + 1}`,
        questionText: `Question ${idx + 1}`,
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctAnswer: 'Option A',
        topic: test.topic || 'General Mathematics',
        qtopic: test.topic || 'General Mathematics',
        difficulty: test.difficulty || 'medium',
      } as unknown as MathQuestion));
    }

    if (questions.length === 0) continue;

    const answersMap = attempt?.answers || {};
    const answersList = Array.isArray(answersMap) ? answersMap : Object.values(answersMap);

    questions.forEach((q, qIndex) => {
      let matchesFilter = false;

      if (!attempt) {
        // If student or master has no previous attempt on this test:
        // - 'unattempted' or 'all_errors' or 'unmarked': all questions qualify
        // - 'wrong' / 'marked': student has not attempted, so no wrong or marked questions exist
        if (activeCategories.includes('unattempted') || activeCategories.includes('all_errors') || activeCategories.includes('unmarked')) {
          matchesFilter = true;
        }
      } else {
        // Attempt exists: extract strictly from actual performance
        const qId = q.id;
        const qIdVariants = [
          qId,
          (test.questions && test.questions[qIndex]?.id) ? test.questions[qIndex].id : undefined,
          `q_${qIndex + 1}`,
          `q${qIndex + 1}`,
          String(qIndex),
          String(qIndex + 1),
          `question_${qIndex + 1}`,
        ].filter(Boolean) as string[];

        let ansObj: any = undefined;
        for (const variant of qIdVariants) {
          if (answersMap[variant] !== undefined) {
            ansObj = answersMap[variant];
            break;
          }
        }

        if (!ansObj && Array.isArray(answersList)) {
          ansObj = answersList.find((a: any) =>
            a && (
              qIdVariants.includes(a.questionId) ||
              qIdVariants.includes(a.id) ||
              a.questionIndex === qIndex
            )
          ) || answersList[qIndex];
        }

        let isAnswered = false;
        let isCorrect = false;
        let isFlagged = false;

        // 1. High-precision attempt-level index array analysis
        const hasUnattemptedArray = Array.isArray((attempt as any).unattemptedQuestionIndices);
        const hasWrongArray = Array.isArray((attempt as any).wrongQuestionIndices);

        if (hasUnattemptedArray) {
          const isExplicitlyUnattempted = (attempt as any).unattemptedQuestionIndices.some((idx: any) => Number(idx) === qIndex);
          if (isExplicitlyUnattempted) {
            isAnswered = false;
          } else {
            // Not in unattempted list = was answered/attempted!
            isAnswered = true;
            if (hasWrongArray && (attempt as any).wrongQuestionIndices.length > 0) {
              const isExplicitlyWrong = (attempt as any).wrongQuestionIndices.some((idx: any) => Number(idx) === qIndex);
              isCorrect = !isExplicitlyWrong;
            } else {
              // 0 wrong questions listed in attempt record = attempted & correct!
              isCorrect = true;
            }
          }
        }

        // Secondary check from ansObj / answersMap if index arrays were not provided
        if (!hasUnattemptedArray) {
          if (ansObj) {
            const opt = ansObj.selectedOption ?? ansObj.userAnswer ?? ansObj.answer;
            isAnswered = opt !== null && opt !== undefined && String(opt).trim() !== '';
            if (ansObj.isCorrect !== undefined) {
              isCorrect = Boolean(ansObj.isCorrect);
            } else if (isAnswered && (q.correctAnswer !== undefined || (q as any).correctOptionIndex !== undefined)) {
              isCorrect = checkIsOptionCorrect(String(opt).trim(), -1, q);
            }
          } else if (attempt.userAnswers) {
            for (const variant of qIdVariants) {
              const uAns = attempt.userAnswers[variant];
              if (uAns !== null && uAns !== undefined && String(uAns).trim() !== '') {
                isAnswered = true;
                isCorrect = checkIsOptionCorrect(String(uAns).trim(), -1, q);
                break;
              }
            }
          }
        }

        // 2. High-precision flagged / marked evaluation
        if (ansObj?.flagged || ansObj?.isFlagged || ansObj?.markedForReview || ansObj?.marked) {
          isFlagged = true;
        }
        if (
          Array.isArray((attempt as any).flaggedQuestionIndices) &&
          (attempt as any).flaggedQuestionIndices.some((idx: any) => Number(idx) === qIndex)
        ) {
          isFlagged = true;
        }
        if (Array.isArray((attempt as any).flaggedQuestions)) {
          const strFlags = (attempt as any).flaggedQuestions.map((v: any) => String(v));
          if (qIdVariants.some((v) => strFlags.includes(String(v)))) {
            isFlagged = true;
          }
        }
        if (Array.isArray((attempt as any).markedQuestions)) {
          const strMarked = (attempt as any).markedQuestions.map((v: any) => String(v));
          if (qIdVariants.some((v) => strMarked.includes(String(v)))) {
            isFlagged = true;
          }
        }

        // 3. Multi-Category evaluation with zero leakage
        for (const cat of activeCategories) {
          if (cat === 'wrong') {
            // STRICT: Must be attempted AND answered incorrectly
            if (isAnswered && !isCorrect) matchesFilter = true;
          } else if (cat === 'unattempted') {
            // STRICT: Must be skipped or unattempted
            if (!isAnswered) matchesFilter = true;
          } else if (cat === 'marked') {
            // STRICT: Must be marked/flagged for review (whether correct, incorrect, or skipped)
            if (isFlagged) matchesFilter = true;
          } else if (cat === 'unmarked') {
            // STRICT: Must NOT be marked/flagged for review by the student
            if (!isFlagged) matchesFilter = true;
          } else if (cat === 'all_errors') {
            if ((isAnswered && !isCorrect) || !isAnswered || isFlagged) matchesFilter = true;
          }
        }
      }

      if (matchesFilter) {
        const uniqueKey = `${test.id}_${qIndex}`;
        const questionKey = q.id || uniqueKey;
        if (!seenKeys.has(uniqueKey) && !seenKeys.has(questionKey)) {
          seenKeys.add(uniqueKey);
          seenKeys.add(questionKey);
          pointers.push({
            sourceTestId: test.id,
            questionIndex: qIndex,
            originalQuestionId: q.id,
            topic: q.topic || q.qtopic || test.topic,
            difficulty: q.difficulty || test.difficulty,
            sourceTestTitle: test.title,
            questionData: q,
          });
        }
      }
    });
  }

  return pointers;
}

export interface StudentCohortSummary {
  studentId: string;
  studentName: string;
  studentEmail?: string;
  attemptCount: number;
  matchingQuestionsCount: number;
  pointers: QuestionPointer[];
}

/**
 * Preview how many questions will be assigned to each student in the cohort
 * before executing the dispatch.
 * 
 * Strict Cohort Rules:
 * 1. ALWAYS allows and includes the Master Account in the preview.
 * 2. Includes all students who attempted any of the selected source tests.
 * 3. Each recipient gets user-specific practice tailored to their error data.
 */
export function previewRemedialCohort(params: {
  sourceTests: MathTest[];
  filterType: RemedialFilterType | RemedialFilterType[];
  allAttempts: TestAttempt[];
  currentStudentId?: string;
  currentStudentName?: string;
  currentUserEmail?: string;
}): StudentCohortSummary[] {
  const { sourceTests, filterType, allAttempts, currentStudentId, currentStudentName, currentUserEmail } = params;

  if (!sourceTests || sourceTests.length === 0) return [];

  // Group attempts by student
  const studentMap = new Map<string, { name: string; email?: string; attempts: TestAttempt[] }>();

  const masterId = currentStudentId || 'master-academic-admin';
  const masterName = currentStudentName || 'Master Admin (Sanju)';
  const masterEmail = currentUserEmail || MASTER_ADMIN_EMAIL;

  // 1. Discover all students who attempted any of the selected source tests
  // STRICT: Sort chronologically ascending so the student's 1st-ever attempt is always evaluated first!
  const sortedAttempts = [...allAttempts].sort((a, b) => {
    const tA = new Date(a.completedAt || a.createdAt || 0).getTime();
    const tB = new Date(b.completedAt || b.createdAt || 0).getTime();
    return tA - tB;
  });

  sortedAttempts.forEach((att) => {
    if (!att) return;
    const matchingTest = sourceTests.find((t) => doesAttemptMatchTest(att, t));
    if (!matchingTest) return;

    const sId = (att.userId || '').trim();
    const sEmail = (att.userEmail || (att as any).studentEmail || '').trim();

    if (!sId && !sEmail) {
      return;
    }

    const isGuest = isGuestUser({ uid: sId, email: sEmail });
    const sName = (att.userName || '').trim() || (isGuest ? 'Guest Learner' : sEmail.split('@')[0]) || 'Student';

    // If attempt belongs to Master Account
    const isMasterAttempt = (sEmail && sEmail.toLowerCase() === masterEmail.toLowerCase()) || (sId && sId === masterId);
    const resolvedId = isMasterAttempt ? masterId : (sId || sEmail);

    const existing = studentMap.get(resolvedId);
    if (existing) {
      // STRICT: For each test, only retain the student's 1st-ever attempt (ignore subsequent retakes)
      const existingIdx = existing.attempts.findIndex((a) => doesAttemptMatchTest(a, matchingTest));
      if (existingIdx === -1) {
        existing.attempts.push(att);
      } else {
        // Upgrade synthetic leaderboard attempts with authentic attempt data if available
        const curr = existing.attempts[existingIdx];
        const currIsSynthetic = (curr.id || '').startsWith('cohort_') || !curr.answers || Object.keys(curr.answers).length === 0;
        const newIsAuthentic = !(att.id || '').startsWith('cohort_') && att.answers && Object.keys(att.answers).length > 0;
        const currHasFlags = (Array.isArray((curr as any).flaggedQuestionIndices) && (curr as any).flaggedQuestionIndices.length > 0) ||
                             (curr.answers && Object.values(curr.answers).some((a: any) => a?.flagged));
        const newHasFlags = (Array.isArray((att as any).flaggedQuestionIndices) && (att as any).flaggedQuestionIndices.length > 0) ||
                            (Array.isArray((att as any).flaggedQuestions) && (att as any).flaggedQuestions.length > 0) ||
                            (att.answers && Object.values(att.answers).some((a: any) => a?.flagged));

        if ((currIsSynthetic && newIsAuthentic) || (!currHasFlags && newHasFlags)) {
          existing.attempts[existingIdx] = att;
        }
      }
      if (!existing.email && sEmail) existing.email = sEmail;
      if ((!existing.name || existing.name === 'Student') && sName && sName !== 'Student') {
        existing.name = sName;
      }
    } else {
      studentMap.set(resolvedId, { name: isMasterAttempt ? masterName : sName, email: sEmail || undefined, attempts: [att] });
    }
  });

  // If no student attempts exist for the selected tests, include Master Account so admin can test & preview solo
  if (studentMap.size === 0) {
    studentMap.set(masterId, { name: masterName, email: masterEmail, attempts: [] });
  }

  const summaries: StudentCohortSummary[] = [];

  studentMap.forEach((data, sId) => {
    const pointers = extractStudentQuestionPointers({
      sourceTests,
      studentAttempts: data.attempts,
      filterType,
    });

    summaries.push({
      studentId: sId,
      studentName: data.name,
      studentEmail: data.email,
      attemptCount: data.attempts.length,
      matchingQuestionsCount: pointers.length,
      pointers,
    });
  });

  return summaries;
}

/**
 * Master Action: Generate and dispatch personalized remedial tests to all students in the cohort.
 * Stored strictly as lightweight pointers with embedded question data.
 */
export async function dispatchAdaptiveRemedialTests(params: {
  sourceTests: MathTest[];
  filterType: RemedialFilterType | RemedialFilterType[];
  customTitle: string;
  customDescription?: string;
  timeLimitMinutes?: number;
  allAttempts: TestAttempt[];
  currentStudentId?: string;
  currentStudentName?: string;
  isDynamic?: boolean;
  batchId?: string;
}): Promise<{
  success: boolean;
  dispatchedCount: number;
  totalPointers: number;
  assignments: AssignedRemedialTest[];
}> {
  const {
    sourceTests,
    filterType,
    customTitle,
    customDescription,
    timeLimitMinutes,
    allAttempts,
    currentStudentId,
    currentStudentName,
    isDynamic,
    batchId,
  } = params;

  const cohort = previewRemedialCohort({
    sourceTests,
    filterType,
    allAttempts,
    currentStudentId,
    currentStudentName,
  });

  const sourceTestIds = sourceTests.map((t) => t.id);
  const filterLabel = Array.isArray(filterType)
    ? filterType.join(' + ').toUpperCase()
    : String(filterType).toUpperCase();

  // Compute local cohort metrics without amplifying cloud writes
  const eligibleStudents: Array<{ studentId: string; pointersCount: number }> = [];
  let totalPointers = 0;

  for (const student of cohort) {
    let studentPointers = student.pointers;
    if ((!studentPointers || studentPointers.length === 0) && student.attemptCount === 0) {
      studentPointers = extractStudentQuestionPointers({
        sourceTests,
        studentAttempts: [],
        filterType,
      });
    }
    if (!studentPointers || studentPointers.length === 0) continue;
    eligibleStudents.push({ studentId: student.studentId, pointersCount: studentPointers.length });
    totalPointers += studentPointers.length;
  }

  const explicitBatchId = batchId && batchId !== 'all' ? batchId.trim() : undefined;
  const sourceBatchIds = Array.from(new Set(sourceTests.map((t) => (t as any).batchId).filter(Boolean))) as string[];
  const primaryBatchId = explicitBatchId || (sourceBatchIds.length === 1 ? sourceBatchIds[0] : undefined);
  const targetStudentIds = Array.from(
    new Set(
      eligibleStudents
        .map((s) => s.studentId)
        .filter((id) => id && !id.startsWith('guest_'))
    )
  );

  const nowIso = new Date().toISOString();
  const directiveId = `remedial_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const targetScope: 'cohort' | 'batch' | 'selected' = primaryBatchId ? 'batch' : 'cohort';
  const sharedDirective: AssignedRemedialTest = {
    id: directiveId,
    isSharedDirective: true,
    studentId: '*',
    studentName: primaryBatchId
      ? `Batch Directive (${eligibleStudents.length} learner${eligibleStudents.length === 1 ? '' : 's'})`
      : `Cohort Directive (${eligibleStudents.length} learner${eligibleStudents.length === 1 ? '' : 's'})`,
    targetScope,
    targetStudentIds,
    title: customTitle || `Adaptive Practice (${filterLabel})`,
    description:
      customDescription ||
      `Targeted practice extracted dynamically on each student's device from ${sourceTests.length} source test(s).`,
    sourceTestIds,
    batchId: primaryBatchId,
    sourceBatchId: primaryBatchId,
    filterType: Array.isArray(filterType) ? filterType.join(',') : filterType,
    categories: Array.isArray(filterType) ? filterType : [filterType],
    pointers: [], // Extracted client-side from already-loaded sourceTests + attempts (0 extra Firestore storage)
    totalQuestions: totalPointers,
    timeLimitMinutes: timeLimitMinutes ?? 30,
    createdAt: nowIso,
    updatedAt: nowIso,
    dispatchedBy: MASTER_ADMIN_EMAIL,
    isCompleted: false,
    isDynamic: Boolean(isDynamic),
    workspaceId: getActiveAppInstituteIdOrPrimary(),
  };

  // Persist locally in shared directive store & Master Dispatch Ledger
  const existingShared = getSharedRemedialDirectivesLocal().filter((d) => d.id !== sharedDirective.id);
  saveSharedRemedialDirectivesLocal([sharedDirective, ...existingShared]);

  // 1-Write Cloud Sync: Write ONE compact directive rule (replaces N+2 per-student writes)
  if (!isOfflineLocalOnlyMode()) {
    if (!auth.currentUser && typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady().catch(() => {});
    }

    if (auth.currentUser) {
      if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
        await cfUpsertRemedialDirective(sharedDirective as unknown as Record<string, unknown>).catch(() => false);
      }
      // Always sync to Firestore as authoritative fallback so D1 & Firestore never diverge
      try {
        const targetRef = getDirectiveCloudTargetRef(sharedDirective);
        await setDoc(
          targetRef,
          {
            ...(primaryBatchId ? { batchId: primaryBatchId } : {}),
            directives: {
              [sharedDirective.id]: sanitizeForFirestore(sharedDirective),
            },
            updatedAt: nowIso,
          },
          { merge: true }
        );
      } catch (err) {
        console.warn('Could not sync shared remedial directive to cloud:', err);
      }
    }
  }

  // Update local Master Dispatch Ledger with the single compact Shared Directive
  try {
    const rawLedger = secureStorage.getItem(MASTER_DISPATCH_LEDGER_KEY);
    const ledger: AssignedRemedialTest[] = rawLedger ? JSON.parse(rawLedger) : [];
    const idx = ledger.findIndex((a) => a.id === sharedDirective.id);
    if (idx >= 0) {
      ledger[idx] = sharedDirective;
    } else {
      ledger.unshift(sharedDirective);
    }
    secureStorage.setItem(MASTER_DISPATCH_LEDGER_KEY, JSON.stringify(ledger));
  } catch (e) {
    console.warn('Failed to update local master dispatch ledger:', e);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { count: eligibleStudents.length, directiveId } }));
  }

  return {
    success: true,
    dispatchedCount: Math.max(eligibleStudents.length, 1),
    totalPointers,
    assignments: [sharedDirective],
  };
}

/**
 * Materialize an AssignedRemedialTest into a runnable MathTest.
 * Resolves question pointers against test bank, global cache, or embedded questionData.
 * Strictly guarantees ZERO duplicate questions.
 */
export function materializeRemedialTest(
  assignment: AssignedRemedialTest, 
  testBank: MathTest[],
  extraAttempts: TestAttempt[] = [],
  userProfile?: UserProfile | null
): MathTest {
  const testMap = new Map<string, MathTest>();
  testBank.forEach((t) => {
    testMap.set(t.id, t);
  });
  const globalMap = getGlobalPublishedTestsMap();

  let pointers = assignment.pointers || [];

  // Client-side personalized extraction: builds student-specific questions locally from
  // already-loaded sourceTests + attempts + userProfile.testHistories (0 extra Firestore reads).
  if (pointers.length === 0 && assignment.sourceTestIds && assignment.sourceTestIds.length > 0) {
    const attemptById = new Map<string, TestAttempt>();
    const activeUid = (userProfile?.id || (assignment.studentId !== '*' ? assignment.studentId : '') || '').trim();
    const activeEmail = (userProfile?.email || assignment.studentEmail || '').trim().toLowerCase();

    const addAttemptIfOwned = (att?: TestAttempt | null) => {
      if (!att || !att.id || attemptById.has(att.id)) return;
      if (!activeUid && !activeEmail) {
        attemptById.set(att.id, att);
        return;
      }
      const ownerMatches =
        (activeUid && att.userId === activeUid) ||
        (activeEmail && (att.userEmail || '').toLowerCase() === activeEmail) ||
        !att.userId ||
        att.userId === 'guest-user';
      if (ownerMatches) {
        attemptById.set(att.id, att);
      }
    };

    extraAttempts.forEach(addAttemptIfOwned);
    if (activeUid) {
      loadScopedAttempts(activeUid).forEach(addAttemptIfOwned);
    }
    if (userProfile?.testHistories) {
      Object.values(userProfile.testHistories).forEach((entry) => {
        if (entry?.firstAttempt) addAttemptIfOwned(entry.firstAttempt);
        if (entry?.lastAttempt) addAttemptIfOwned(entry.lastAttempt);
      });
    }
    getAllLocalAttemptsAcrossAccounts().forEach(addAttemptIfOwned);

    const sourceTests = assignment.sourceTestIds
      .map((id) => testMap.get(id) || globalMap[id])
      .filter((t): t is MathTest => Boolean(t));

    pointers = extractStudentQuestionPointers({
      sourceTests,
      studentAttempts: Array.from(attemptById.values()),
      filterType: (assignment.categories as any) || assignment.filterType || 'wrong',
    });
  }

  const resolvedQuestions: MathQuestion[] = [];
  const seenQKeys = new Set<string>();

  for (const ptr of pointers) {
    let sourceTest = testMap.get(ptr.sourceTestId) || globalMap[ptr.sourceTestId];
    if (!sourceTest || !sourceTest.questions || sourceTest.questions.length === 0) {
      const cached = getCachedFullTest(ptr.sourceTestId);
      if (cached?.questions && cached.questions.length > 0) {
        sourceTest = cached;
      } else {
        const local = loadScopedTests(null).find((t) => t.id === ptr.sourceTestId);
        if (local?.questions && local.questions.length > 0) {
          sourceTest = local;
        }
      }
    }
    let q: MathQuestion | null = null;

    if (sourceTest && sourceTest.questions && sourceTest.questions.length > 0) {
      // 1. Dual-Keying: First match by exact originalQuestionId
      if (ptr.originalQuestionId) {
        q = sourceTest.questions.find((item) => item.id === ptr.originalQuestionId) || null;
      }
      // 2. Fall back to questionIndex
      if (!q && sourceTest.questions[ptr.questionIndex]) {
        q = sourceTest.questions[ptr.questionIndex];
      }
    }

    // 3. Fallback to embedded questionData if present
    if (!q && ptr.questionData) {
      q = ptr.questionData;
    }

    if (q) {
      let finalQ = q;
      // Respect assignment.isDynamic strictly:
      // - When ON (true): generate a fresh randomized instance per student/assignment
      // - When OFF (false): keep the exact concrete baseline version cleanly without randomizing
      if (Boolean(assignment.isDynamic) && isQuestionDynamicEligible(q)) {
        const studentSeedPart = userProfile?.id || (assignment.studentId !== '*' ? assignment.studentId : '') || 'local';
        const seedStr = `${assignment.id}_${ptr.sourceTestId}_${ptr.questionIndex}_${studentSeedPart}`;
        let hash = 0;
        for (let i = 0; i < seedStr.length; i++) {
          hash = (Math.imul(31, hash) + seedStr.charCodeAt(i)) | 0;
        }

        const assignedDifficulty: DifficultyLevel =
          (assignment.difficulty as DifficultyLevel) ||
          (q.difficulty as DifficultyLevel) ||
          'Easy';

        finalQ = instantiateQuestion(q, {
          seed: Math.abs(hash) || 1,
          difficulty: assignedDifficulty,
          preferFreshVariation: true,
        });
      } else {
        const concrete = interpolateQuestionWithFixedVars(q);
        finalQ = {
          ...concrete,
          isDynamic: false,
        };
      }

      const qKey = finalQ.id || `${ptr.sourceTestId}_${ptr.questionIndex}`;
      if (!seenQKeys.has(qKey)) {
        seenQKeys.add(qKey);
        resolvedQuestions.push({
          ...finalQ,
          id: finalQ.id || `remedial_q_${ptr.sourceTestId}_${ptr.questionIndex}`,
          qtopic: finalQ.qtopic || ptr.topic || sourceTest?.topic || 'Targeted Practice',
          topic: finalQ.topic || ptr.topic || sourceTest?.topic || 'Targeted Practice',
        });
      }
    }
  }

  const completedLocal = getLocalCompletedRemedialMap()[assignment.id];
  const historyAtt = userProfile?.testHistories?.[assignment.id]?.lastAttempt || userProfile?.testHistories?.[assignment.id]?.firstAttempt;
  const completedFromProfile =
    userProfile?.completedRemedialIds?.[assignment.id] ||
    (historyAtt
      ? {
          score: historyAtt.score,
          percentage: historyAtt.percentage || 0,
          completedAt: historyAtt.completedAt || historyAtt.createdAt || '',
        }
      : undefined);
  const resolvedAssignment: AssignedRemedialTest =
    completedFromProfile || completedLocal
      ? {
          ...assignment,
          isCompleted: true,
          completedScore: completedFromProfile?.score ?? completedLocal?.score,
          completedPercentage: completedFromProfile?.percentage ?? completedLocal?.percentage,
          completedAt: completedFromProfile?.completedAt ?? completedLocal?.completedAt,
        }
      : assignment;

  return {
    id: assignment.id,
    title: assignment.title,
    description: assignment.description,
    topic: 'Personalized Test',
    category: 'Remedial',
    difficulty: 'Medium',
    timeLimitMinutes: assignment.timeLimitMinutes || Math.max(10, resolvedQuestions.length * 2),
    questions: resolvedQuestions,
    questionCount: resolvedQuestions.length,
    isDynamic: Boolean(assignment.isDynamic),
    isPersonalizedRemedial: true,
    remedialAssignment: resolvedAssignment,
    batchId: assignment.batchId,
    authorName: 'Academic Head (Master)',
    authorEmail: MASTER_ADMIN_EMAIL,
    isPublic: false,
    createdAt: assignment.createdAt,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Data structures for deep Per-Test Cohort Performance Mappings.
 */
export interface StudentAttemptRow {
  attemptId: string;
  studentId: string;
  studentName: string;
  studentEmail?: string;
  isGuest?: boolean;
  attemptMode: 'online' | 'omr';
  score: number;
  totalPoints: number;
  percentage: number;
  timeSpentSeconds: number;
  completedAt: string;
  wrongQuestionNumbers: number[]; // 1-based question numbers: e.g. [3, 7, 12]
  unattemptedQuestionNumbers: number[];
  flaggedQuestionNumbers: number[];
}

export interface QuestionErrorStat {
  questionIndex: number; // 0-based
  questionNumber: number; // 1-based
  wrongCount: number;
  unattemptedCount: number;
  correctCount: number;
  totalAttempts: number;
  errorRatePercentage: number;
}

export interface PerTestCohortAnalytics {
  testId: string;
  testTitle: string;
  totalAttempts: number;
  uniqueStudentsCount: number;
  averageScore: number;
  averagePercentage: number;
  highestScore: number;
  averageTimeSeconds: number;
  onlineAttemptsCount: number;
  omrAttemptsCount: number;
  studentRows: StudentAttemptRow[];
  questionErrorStats: QuestionErrorStat[];
}

/**
 * Calculate comprehensive cohort analytics for a specific test across all student attempts.
 */
export function getPerTestCohortAnalytics(
  test: MathTest,
  allAttempts: TestAttempt[]
): PerTestCohortAnalytics {
  const matchingAttempts = allAttempts.filter((a) => doesAttemptMatchTest(a, test));

  const totalAttempts = matchingAttempts.length;
  const uniqueStudents = new Set<string>();
  let totalScore = 0;
  let totalPercentage = 0;
  let highestScore = 0;
  let totalTime = 0;
  let onlineCount = 0;
  let omrCount = 0;

  const questionsCount = test.questions?.length || 10;
  const questionErrorStats: QuestionErrorStat[] = Array.from({ length: questionsCount }, (_, i) => ({
    questionIndex: i,
    questionNumber: i + 1,
    wrongCount: 0,
    unattemptedCount: 0,
    correctCount: 0,
    totalAttempts: 0,
    errorRatePercentage: 0,
  }));

  const studentRows: StudentAttemptRow[] = [];

  for (const att of matchingAttempts) {
    const sId = att.userId || 'anonymous';
    uniqueStudents.add(sId);

    const score = Number(att.score) || 0;
    const totalPoints = att.totalPoints || (questionsCount * 4);
    const percentage = typeof att.percentage === 'number' ? att.percentage : (totalPoints > 0 ? (score / totalPoints) * 100 : 0);
    const timeSpent = att.timeSpentSeconds || 0;
    const isOmr = att.attemptMode === 'omr';

    totalScore += score;
    totalPercentage += percentage;
    totalTime += timeSpent;
    if (score > highestScore) highestScore = score;
    if (isOmr) omrCount++;
    else onlineCount++;

    const wrongNums: number[] = [];
    const unattemptedNums: number[] = [];
    const flaggedNums: number[] = [];

    for (let qIdx = 0; qIdx < questionsCount; qIdx++) {
      const qStat = questionErrorStats[qIdx];
      qStat.totalAttempts++;

      const q = test.questions ? test.questions[qIdx] : undefined;
      const ansObj = att.answers
        ? (q ? att.answers[q.id] : undefined) || att.answers[String(qIdx)] || (Array.isArray(att.answers) ? (att.answers as any)[qIdx] : undefined)
        : undefined;

      const isAnswered = ansObj && ansObj.selectedOption !== null && ansObj.selectedOption !== undefined && ansObj.selectedOption !== '';
      const isCorrect = ansObj ? Boolean(ansObj.isCorrect) : false;
      const isFlagged = ansObj ? Boolean(ansObj.flagged) : false;

      if (!isAnswered) {
        unattemptedNums.push(qIdx + 1);
        qStat.unattemptedCount++;
      } else if (!isCorrect) {
        wrongNums.push(qIdx + 1);
        qStat.wrongCount++;
      } else {
        qStat.correctCount++;
      }

      if (isFlagged) {
        flaggedNums.push(qIdx + 1);
      }
    }

    studentRows.push({
      attemptId: att.id || `att_${Math.random()}`,
      studentId: sId,
      studentName: att.userName || 'Student',
      studentEmail: (att as any).userEmail || undefined,
      isGuest: Boolean((att as any).isGuest || isGuestUser({ uid: sId, email: (att as any).userEmail })),
      attemptMode: isOmr ? 'omr' : 'online',
      score,
      totalPoints,
      percentage: Math.round(percentage * 10) / 10,
      timeSpentSeconds: timeSpent,
      completedAt: att.completedAt || att.createdAt || new Date().toISOString(),
      wrongQuestionNumbers: wrongNums,
      unattemptedQuestionNumbers: unattemptedNums,
      flaggedQuestionNumbers: flaggedNums,
    });
  }

  // Calculate final question error percentages
  for (const qStat of questionErrorStats) {
    if (qStat.totalAttempts > 0) {
      const totalErrors = qStat.wrongCount + qStat.unattemptedCount;
      qStat.errorRatePercentage = Math.round((totalErrors / qStat.totalAttempts) * 100);
    }
  }

  // Sort student rows by completedAt descending
  studentRows.sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());

  return {
    testId: test.id,
    testTitle: test.title,
    totalAttempts,
    uniqueStudentsCount: uniqueStudents.size,
    averageScore: totalAttempts > 0 ? Math.round((totalScore / totalAttempts) * 10) / 10 : 0,
    averagePercentage: totalAttempts > 0 ? Math.round((totalPercentage / totalAttempts) * 10) / 10 : 0,
    highestScore,
    averageTimeSeconds: totalAttempts > 0 ? Math.round(totalTime / totalAttempts) : 0,
    onlineAttemptsCount: onlineCount,
    omrAttemptsCount: omrCount,
    studentRows,
    questionErrorStats,
  };
}

/**
 * Pull-on-open sync for Shared Remedial Directives (0 background onSnapshot listeners).
 * Fetches at most 1 compact directive document per enrolled batch + 1 global institute directive doc,
 * guarded by a 5-minute TTL cooldown unless `forceRefresh` is passed.
 */
export async function syncSharedRemedialDirectivesOnOpen(params: {
  studentId?: string | null;
  studentEmail?: string | null;
  batchIds?: string[];
  forceRefresh?: boolean;
}): Promise<AssignedRemedialTest[]> {
  const { studentId, studentEmail, batchIds, forceRefresh = false } = params;
  const normUid = (studentId || '').trim();
  const normEmail = (studentEmail || '').trim().toLowerCase();
  const safeUid = normUid.replace(/[/.[\]*~#$]/g, '_');
  const emailSlug = normEmail.replace(/[@.]/g, '_').replace(/[/.[\]*~#$]/g, '_');
  const enrolledBatchIds = new Set<string>(
    Array.isArray(batchIds) && batchIds.length > 0
      ? batchIds
      : Array.from(getUserEnrolledBatchIds({ uid: normUid, email: normEmail }, isMasterUser({ email: normEmail })))
  );

  const localEligible = () => {
    const shared = getSharedRemedialDirectivesLocal().filter((d) =>
      isDirectiveEligibleForStudent(d, normUid, normEmail, enrolledBatchIds)
    );
    const legacy = normUid ? getAssignedRemedialTestsForStudent(normUid) : [];
    const byId = new Map<string, AssignedRemedialTest>();
    [...shared, ...legacy].forEach((a) => {
      if (a && a.id && !a.isUnassigned) byId.set(a.id, a);
    });
    return Array.from(byId.values());
  };

  if (isOfflineLocalOnlyMode()) {
    return localEligible();
  }

  // Respect 5-minute TTL cooldown to avoid duplicate cloud reads on rapid tab switches,
  // but bypass TTL whenever the student's enrolled batch set expands (e.g. LmsContext finishes hydrating).
  const syncMetaKey = `elevate_remedial_sync_ts_${safeUid || emailSlug || 'guest'}`;
  const syncBatchesKey = `elevate_remedial_sync_batches_${safeUid || emailSlug || 'guest'}`;
  const currentBatchesSig = Array.from(enrolledBatchIds).sort().join(',');
  try {
    if (!forceRefresh) {
      const lastSyncRaw = secureStorage.getItem(syncMetaKey);
      const lastSyncTs = lastSyncRaw ? Number(lastSyncRaw) : 0;
      const lastBatchesSig = secureStorage.getItem(syncBatchesKey) || '';
      const batchesExpanded =
        currentBatchesSig.length > 0 && currentBatchesSig !== lastBatchesSig;
      if (!batchesExpanded && lastSyncTs > 0 && Date.now() - lastSyncTs < REMEDIAL_SYNC_TTL_MS) {
        return localEligible();
      }
    }
  } catch {}

  try {
    const deletedIds = getDeletedRemedialIds();
    const collectedDirectives = new Map<string, AssignedRemedialTest>();

    // Phase 2: Cloudflare D1 student directives pull (1 HTTP request, strongly consistent tombstones + purges)
    if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      const cfStudent = await cfListStudentDirectives(Array.from(enrolledBatchIds), normUid || undefined);
      if (cfStudent) {
        const hasD1Data =
          cfStudent.directives.length > 0 ||
          cfStudent.deletedIds.length > 0 ||
          Object.keys(cfStudent.purgedBeforeByScope || {}).length > 0;
        if (hasD1Data) {
          const newlyDeleted: string[] = [];
          cfStudent.deletedIds.forEach((delId) => {
            if (delId && !deletedIds.has(delId)) {
              deletedIds.add(delId);
              newlyDeleted.push(delId);
            }
          });
          if (newlyDeleted.length > 0) {
            recordDeletedRemedialIds(newlyDeleted);
            newlyDeleted.forEach((delId) => removeAssignedRemedialTestForStudent(delId));
          }
          const purgedBeforeByScope: Record<string, number> = {};
          let globalPurgeMs = 0;
          Object.entries(cfStudent.purgedBeforeByScope || {}).forEach(([k, v]) => {
            const pMs = new Date(v).getTime();
            if (Number.isFinite(pMs) && pMs > 0) {
              if (k === 'global') globalPurgeMs = Math.max(globalPurgeMs, pMs);
              else if (k.startsWith('batch:')) purgedBeforeByScope[k.slice(6)] = pMs;
            }
          });
          cfStudent.directives.forEach((raw: any) => {
            if (!raw || !raw.id || deletedIds.has(raw.id) || raw.isUnassigned) return;
            const createdMs = raw.createdAt ? new Date(raw.createdAt).getTime() : 0;
            const bId = (raw.batchId || raw.sourceBatchId || '').trim();
            const cutoff = bId ? purgedBeforeByScope[bId] || 0 : globalPurgeMs;
            if (cutoff > 0 && createdMs > 0 && createdMs <= cutoff) return;
            collectedDirectives.set(raw.id, raw as AssignedRemedialTest);
          });
          saveSharedRemedialDirectivesLocal(Array.from(collectedDirectives.values()));
          if (cfStudent.directives.length > 0) {
            try {
              secureStorage.setItem(syncMetaKey, String(Date.now()));
              secureStorage.setItem(syncBatchesKey, currentBatchesSig);
            } catch {}
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('remedial-tests-updated'));
            }
            return localEligible();
          }
        }
      }
    }

    // Preserve any existing shared directives from unrelated batches untouched when updating fetched docs
    const existingShared = getSharedRemedialDirectivesLocal();
    const fetchedBatchTargets = new Set<string>();

    // 1. Read 1 global directive doc (cross-batch / institute-wide dispatches)
    const globalRef = doc(db, 'test_leaderboards', 'MASTER_REMEDIAL_DIRECTIVES', 'summary', 'active');
    // 2. Read 1 directive doc per enrolled batch
    const batchTargetRefs = Array.from(enrolledBatchIds).map((bId) => {
      const safeBId = bId.replace(/[/.[\]*~#$]/g, '_');
      fetchedBatchTargets.add(bId);
      return doc(db, 'test_leaderboards', `REMEDIAL_BATCH_${safeBId}`, 'summary', 'directives');
    });

    const snaps = await Promise.all([
      getDoc(globalRef).catch(() => null),
      ...batchTargetRefs.map((ref) => getDoc(ref).catch(() => null)),
    ]);

    const readGlobalOk = Boolean(snaps[0]);
    const batchTargetsArr = Array.from(fetchedBatchTargets);
    const newlyDiscoveredDeletions: string[] = [];
    const purgedBeforeByScope: Record<string, number> = {};
    let globalPurgeMs = 0;

    snaps.forEach((snap, idx) => {
      if (!snap || !snap.exists()) return;
      const dData = snap.data() || {};
      const isGlobal = idx === 0;
      const scopeBId = isGlobal ? '' : batchTargetsArr[idx - 1] || '';

      if (dData.deletedIds && typeof dData.deletedIds === 'object') {
        Object.keys(dData.deletedIds).forEach((delId) => {
          if (delId && !deletedIds.has(delId)) {
            deletedIds.add(delId);
            newlyDiscoveredDeletions.push(delId);
          }
        });
      }
      if (dData.purgedBeforeAt) {
        const pMs = new Date(dData.purgedBeforeAt).getTime();
        if (Number.isFinite(pMs) && pMs > 0) {
          if (isGlobal) globalPurgeMs = Math.max(globalPurgeMs, pMs);
          else if (scopeBId) purgedBeforeByScope[scopeBId] = Math.max(purgedBeforeByScope[scopeBId] || 0, pMs);
        }
      }

      const dirMap = dData.directives || dData.assignments || {};
      Object.values(dirMap).forEach((raw: any) => {
        if (!raw || !raw.id || deletedIds.has(raw.id)) return;
        const createdMs = raw.createdAt ? new Date(raw.createdAt).getTime() : 0;
        const bId = (raw.batchId || raw.sourceBatchId || scopeBId || '').trim();
        const purgeCutoff = bId ? purgedBeforeByScope[bId] || 0 : globalPurgeMs;
        if (purgeCutoff > 0 && createdMs > 0 && createdMs <= purgeCutoff) return;
        if (!raw.isUnassigned) {
          collectedDirectives.set(raw.id, raw as AssignedRemedialTest);
        }
      });
    });

    if (newlyDiscoveredDeletions.length > 0) {
      recordDeletedRemedialIds(newlyDiscoveredDeletions);
      newlyDiscoveredDeletions.forEach((delId) => removeAssignedRemedialTestForStudent(delId));
    }

    // Keep cached directives from batches not queried in this call if any, while replacing fetched scopes authoritatively
    existingShared.forEach((prev) => {
      const prevBatch = (prev.batchId || (prev as any).sourceBatchId || '').trim();
      const wasFetched = prevBatch ? fetchedBatchTargets.has(prevBatch) : readGlobalOk;
      const createdMs = prev.createdAt ? new Date(prev.createdAt).getTime() : 0;
      const purgeCutoff = prevBatch ? purgedBeforeByScope[prevBatch] || 0 : globalPurgeMs;
      if (purgeCutoff > 0 && createdMs > 0 && createdMs <= purgeCutoff) return;
      if (!wasFetched && !deletedIds.has(prev.id) && !prev.isUnassigned && !collectedDirectives.has(prev.id)) {
        collectedDirectives.set(prev.id, prev);
      }
    });

    const allShared = Array.from(collectedDirectives.values());
    saveSharedRemedialDirectivesLocal(allShared);

    // One-time legacy inbox fallback ONLY if zero shared directives found and user has no legacy local entries
    if (allShared.length === 0 && normUid && getAssignedRemedialTestsForStudent(normUid).length === 0 && (safeUid || emailSlug)) {
      const indDocRef = doc(db, 'test_leaderboards', `REMEDIAL_${safeUid || emailSlug}`, 'summary', 'assignment');
      const indSnap = await getDoc(indDocRef).catch(() => null);
      if (indSnap && indSnap.exists()) {
        const indAsgs = indSnap.data()?.assignments || [];
        const asgList = Array.isArray(indAsgs) ? indAsgs : Object.values(indAsgs);
        asgList.forEach((raw: any) => {
          if (raw && raw.id && !raw.isUnassigned && !deletedIds.has(raw.id)) {
            saveAssignedRemedialTestForStudent({ ...(raw as AssignedRemedialTest), studentId: normUid });
          }
        });
      }
    }

    try {
      secureStorage.setItem(syncMetaKey, String(Date.now()));
    } catch {}

    const eligible = localEligible();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('remedial-tests-updated', { detail: { count: eligible.length } }));
    }
    return eligible;
  } catch (err) {
    console.warn('Shared remedial pull-on-open notice:', err);
    return localEligible();
  }
}

/**
 * Asynchronously fetch assigned remedial tests for a student (Pull-on-Open + TTL).
 */
export async function fetchCloudAssignedRemedialTests(
  studentId?: string | null,
  studentEmail?: string | null,
  forceRefresh = false,
  batchIds?: string[]
): Promise<AssignedRemedialTest[]> {
  return syncSharedRemedialDirectivesOnOpen({
    studentId,
    studentEmail,
    batchIds,
    forceRefresh,
  });
}

const hydratedRemedialSourceIds = new Set<string>();

/**
 * Ensures source test papers referenced by assigned remedial directives are hydrated
 * locally (from Cloudflare D1 or Firestore published_paper) so materializeRemedialTest
 * never returns 0 questions on fresh/uncached devices.
 */
export async function hydrateMissingRemedialSourceTests(
  assignments: AssignedRemedialTest[],
  testBank: MathTest[]
): Promise<number> {
  if (!Array.isArray(assignments) || assignments.length === 0 || isOfflineLocalOnlyMode()) {
    return 0;
  }
  const testMap = new Map<string, MathTest>();
  testBank.forEach((t) => {
    if (t?.id) testMap.set(t.id, t);
  });
  const globalMap = getGlobalPublishedTestsMap();

  const missingIds = new Set<string>();
  for (const asg of assignments) {
    if (!asg || !Array.isArray(asg.sourceTestIds)) continue;
    for (const sId of asg.sourceTestIds) {
      if (!sId || hydratedRemedialSourceIds.has(sId)) continue;
      const inBank = testMap.get(sId);
      const inGlobal = globalMap[sId];
      const inMem = getCachedFullTest(sId);
      const hasQs =
        (inBank?.questions && inBank.questions.length > 0) ||
        (inGlobal?.questions && inGlobal.questions.length > 0) ||
        (inMem?.questions && inMem.questions.length > 0);
      if (!hasQs) {
        missingIds.add(sId);
      }
    }
  }

  if (missingIds.size === 0) return 0;

  let hydratedCount = 0;
  await Promise.all(
    Array.from(missingIds).map(async (sId) => {
      hydratedRemedialSourceIds.add(sId);
      try {
        const full = await fetchFullTestFromFirestore(sId);
        if (full && Array.isArray(full.questions) && full.questions.length > 0) {
          globalMap[sId] = full;
          hydratedCount++;
        }
      } catch {}
    })
  );

  if (hydratedCount > 0) {
    try {
      secureStorage.setItem(GLOBAL_PUBLISHED_TESTS_KEY, JSON.stringify(globalMap));
      window.dispatchEvent(new CustomEvent('remedial-tests-updated'));
    } catch {}
  }
  return hydratedCount;
}

/**
 * Legacy compatibility shim: triggers at most ONE pull-on-open check (honoring TTL cooldown)
 * with ZERO persistent onSnapshot background listeners across student devices.
 */
export function subscribeToAssignedRemedialTests(
  studentId?: string | null,
  studentEmailOrUpdate?: string | null | ((assignments: AssignedRemedialTest[]) => void),
  callback?: (assignments: AssignedRemedialTest[]) => void
): () => void {
  if (isOfflineLocalOnlyMode() || typeof window === 'undefined') {
    return () => {};
  }

  let studentEmail: string | null = null;
  let onUpdate: ((assignments: AssignedRemedialTest[]) => void) | undefined = callback;

  if (typeof studentEmailOrUpdate === 'function') {
    onUpdate = studentEmailOrUpdate;
    studentEmail = null;
  } else if (typeof studentEmailOrUpdate === 'string') {
    studentEmail = studentEmailOrUpdate;
  }

  if (!studentId && !studentEmail) {
    return () => {};
  }

  syncSharedRemedialDirectivesOnOpen({
    studentId,
    studentEmail,
    forceRefresh: false,
  })
    .then((list) => {
      onUpdate?.(list);
    })
    .catch(() => {});

  return () => {};
}

/**
 * Scans localStorage across authenticated user accounts.
 * Strictly excludes guest sessions and guest attempts.
 */
export function getAllLocalAttemptsAcrossAccounts(): TestAttempt[] {
  const results: TestAttempt[] = [];
  const seenAttemptIds = new Set<string>();

  try {
    for (const key of secureStorage.keys()) {
      if (
        key.startsWith('math_mock_attempts_account_') ||
        key.startsWith('math_mock_attempts_') ||
        key.startsWith('elevate_attempts_')
      ) {
        try {
          const raw = secureStorage.getItem(key);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              parsed.forEach((att: TestAttempt) => {
                if (att && att.id && !seenAttemptIds.has(att.id)) {
                  seenAttemptIds.add(att.id);
                  results.push(att);
                }
              });
            }
          }
        } catch {}
      }
    }
  } catch (err) {
    console.warn('Error reading local attempts across accounts:', err);
  }

  return results;
}

/**
 * In-memory & session-storage cache for cohort attempts to eliminate repetitive Firestore read spikes
 * during Master Console test selections and remedial previews.
 */
const cohortAttemptsMemoryCache = new Map<string, { timestamp: number; attempts: TestAttempt[] }>();
const activeCohortFetchPromises = new Map<string, Promise<TestAttempt[]>>();
const COHORT_CACHE_TTL_MS = 15 * 60 * 1000; // 15-minute cache

function getSessionCachedCohortAttempts(testId: string): TestAttempt[] | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`elevate_cohort_cache_${testId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.attempts) && (Date.now() - parsed.timestamp < COHORT_CACHE_TTL_MS)) {
      return parsed.attempts;
    }
  } catch {}
  return null;
}

function setSessionCachedCohortAttempts(testId: string, attempts: TestAttempt[]): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(`elevate_cohort_cache_${testId}`, JSON.stringify({
      timestamp: Date.now(),
      attempts,
    }));
  } catch {}
}

/**
 * Retrieve cached cohort attempts for a specific student across all loaded batch tests.
 * Enables instant 0-read Student 360 inspection.
 */
export function getCachedCohortAttemptsForUser(userId: string, userEmail?: string): TestAttempt[] {
  const matched: TestAttempt[] = [];
  const lowerEmail = (userEmail || '').toLowerCase();
  cohortAttemptsMemoryCache.forEach((entry) => {
    if (entry && Array.isArray(entry.attempts)) {
      entry.attempts.forEach((a) => {
        if (
          (userId && a.userId === userId) ||
          (lowerEmail && a.userEmail && a.userEmail.toLowerCase() === lowerEmail)
        ) {
          matched.push(a);
        }
      });
    }
  });
  return matched;
}

/**
 * Convert a Firestore LeaderboardEntry into a lightweight synthetic TestAttempt
 * for Master Console cohort analytics and remedial engine.
 */
export function convertLeaderboardEntryToAttempt(e: LeaderboardEntry, test: MathTest): TestAttempt {
  // 1. BEST EFFORT: If the student took this test locally on this machine, retrieve their full authentic attempt!
  try {
    const allLocal = getAllLocalAttemptsAcrossAccounts();
    const realAtt = allLocal.find(
      (a) =>
        (a.userId === e.userId || (a.userEmail && e.userEmail && a.userEmail.toLowerCase() === e.userEmail.toLowerCase())) &&
        doesAttemptMatchTest(a, test)
    );
    if (realAtt && realAtt.answers && Object.keys(realAtt.answers).length > 0) {
      return realAtt;
    }
  } catch {}

  const answers: Record<string, any> = {};
  const questionsCount = test.questions?.length || e.questionsCount || 10;
  const hasExplicitIndices = Array.isArray(e.wrongQuestionIndices) || Array.isArray(e.unattemptedQuestionIndices);

  const wrongSet = new Set((e.wrongQuestionIndices || []).map(Number));
  const unattemptedSet = new Set((e.unattemptedQuestionIndices || []).map(Number));
  const flaggedSet = new Set(((e as any).flaggedQuestionIndices || []).map(Number));
  const flaggedQuestionsSet = new Set(
    (Array.isArray((e as any).flaggedQuestions) ? (e as any).flaggedQuestions : []).map(String)
  );

  // If explicit index arrays were NOT provided (e.g. legacy or summary leaderboard entries):
  // Reconstruct performance strictly from percentage and score:
  const correctCount = !hasExplicitIndices
    ? (e.percentage !== undefined ? Math.round((e.percentage / 100) * questionsCount) : Math.min(e.score || 0, questionsCount))
    : 0;

  const wrongIndicesList: number[] = [];
  const unattemptedIndicesList: number[] = [];
  const flaggedIndicesList: number[] = [];

  if (Array.isArray(test.questions)) {
    test.questions.forEach((q, idx) => {
      let isWrong = false;
      let isUnattempted = false;
      let isCorrect = false;

      if (hasExplicitIndices) {
        isWrong = wrongSet.has(idx);
        isUnattempted = unattemptedSet.has(idx);
        isCorrect = !isWrong && !isUnattempted;
      } else {
        if (idx < correctCount) {
          isCorrect = true;
          isUnattempted = false;
          isWrong = false;
        } else {
          isCorrect = false;
          isUnattempted = true;
          isWrong = false;
        }
      }

      if (isWrong) wrongIndicesList.push(idx);
      if (isUnattempted) unattemptedIndicesList.push(idx);

      const isFlagged = flaggedSet.has(idx) || (q.id && flaggedQuestionsSet.has(String(q.id)));
      if (isFlagged) flaggedIndicesList.push(idx);

      const userAns = e.userAnswers ? e.userAnswers[q.id] : undefined;
      const selectedOption = isUnattempted
        ? ''
        : (userAns !== undefined ? String(userAns) : (isCorrect ? String(q.correctAnswer ?? '') : ''));

      answers[q.id] = {
        questionId: q.id,
        selectedOption,
        isCorrect,
        flagged: isFlagged,
        timeSpentSeconds: e.timeSpentSeconds ? Math.round(e.timeSpentSeconds / questionsCount) : 30,
      };
    });
  }

  return {
    id: e.firstAttemptId || `cohort_${e.userId}_${test.id}`,
    testId: test.id,
    testTitle: e.testTitle || test.title,
    batchId: (e as any).batchId || (test as any).batchId || (test as any).enrolledBatchId || 'batch_testing_01',
    testTopic: test.topic || 'General Mathematics',
    userId: e.userId,
    userEmail: e.userEmail || '',
    userName: e.userName || 'Student',
    score: e.score,
    totalPoints: e.totalPoints || questionsCount * 4,
    percentage: e.percentage,
    passed: e.percentage >= (test.passingScorePercentage || 60),
    timeSpentSeconds: e.timeSpentSeconds || 0,
    answers,
    attemptMode: e.attemptMode || 'online',
    completedAt: e.completedAt,
    createdAt: e.completedAt,
    wrongQuestionIndices: e.wrongQuestionIndices || wrongIndicesList,
    unattemptedQuestionIndices: e.unattemptedQuestionIndices || unattemptedIndicesList,
    flaggedQuestionIndices: (e as any).flaggedQuestionIndices || (flaggedIndicesList.length > 0 ? flaggedIndicesList : undefined),
    flaggedQuestions: (e as any).flaggedQuestions || (flaggedIndicesList.length > 0 ? flaggedIndicesList.map((i) => test.questions?.[i]?.id).filter(Boolean) : undefined),
    userAnswers: e.userAnswers,
  } as TestAttempt;
}

export function convertCompactRecordToAttempt(rec: any, activeTest: MathTest): TestAttempt {
  const qCount = activeTest.questions?.length || (activeTest as any).questionCount || 50;
  const answersMap: Record<number, any> = {};

  if (Array.isArray(rec.wrongIndices)) {
    rec.wrongIndices.forEach((qIdx: number) => {
      answersMap[qIdx] = { selectedOption: 1, isCorrect: false };
    });
  }
  if (Array.isArray(rec.unattemptedIndices)) {
    rec.unattemptedIndices.forEach((qIdx: number) => {
      answersMap[qIdx] = { selectedOption: null, isCorrect: false };
    });
  }

  const duration = typeof rec.durationSeconds === 'number'
    ? rec.durationSeconds
    : (typeof rec.timeSpentSeconds === 'number' ? rec.timeSpentSeconds : 0);

  const completed = rec.completedAt || (rec.timestamp ? new Date(rec.timestamp).toISOString() : new Date().toISOString());

  return {
    id: `cohort_att_${rec.uid || 'user'}_${activeTest.id}`,
    testId: activeTest.id,
    testTitle: activeTest.title,
    testTopic: activeTest.topic || 'General Mathematics',
    passed: typeof rec.percentage === 'number' ? rec.percentage >= 40 : true,
    batchId: rec.batchId || (activeTest as any).batchId || (activeTest as any).enrolledBatchId || 'batch_testing_01',
    userId: rec.uid || rec.userId || 'learner',
    userName: rec.name || rec.userName || 'Learner',
    userEmail: rec.email || rec.userEmail || '',
    score: typeof rec.score === 'number' ? rec.score : 0,
    totalPoints: typeof rec.totalPoints === 'number' ? rec.totalPoints : qCount * 4,
    percentage: typeof rec.percentage === 'number' ? rec.percentage : 0,
    timeSpentSeconds: duration,
    attemptMode: rec.mode === 'omr' ? 'omr' : 'online',
    completedAt: completed,
    createdAt: completed,
    answers: answersMap,
    wrongQuestionIndices: Array.isArray(rec.wrongIndices) ? rec.wrongIndices : undefined,
    unattemptedQuestionIndices: Array.isArray(rec.unattemptedIndices) ? rec.unattemptedIndices : undefined,
    flaggedQuestionIndices: Array.isArray(rec.flaggedIndices) ? rec.flaggedIndices : undefined,
  } as unknown as TestAttempt;
}

/**
 * Fetch all student cohort attempts for a test from available sources:
 * 1. Local storage across authenticated accounts
 * 2. High-capacity IndexedDB storage across all student accounts
 * 3. Local leaderboard entries (elevate_lb_*)
 * 4. Local server API (/api/leaderboard/:testId)
 * 5. Firestore cloud test_leaderboards (Optimized: 1 Read Top-Bucket with in-memory caching)
 *
 * Drastically minimizes Firestore reads down to 1 doc per test with 5-minute memory caching.
 */
export async function fetchCohortAttemptsForTest(
  test: MathTest,
  forceRefresh: boolean = false,
  options?: { includeGuests?: boolean }
): Promise<TestAttempt[]> {
  if (!test || !test.id) return [];

  const includeGuests = Boolean(options?.includeGuests);
  const cacheKey = includeGuests ? `${test.id}_with_guests` : test.id;
  const now = Date.now();
  if (!forceRefresh) {
    const cached = cohortAttemptsMemoryCache.get(cacheKey);
    if (cached && (now - cached.timestamp < COHORT_CACHE_TTL_MS)) {
      return cached.attempts;
    }
    const sessionCached = getSessionCachedCohortAttempts(cacheKey);
    if (sessionCached) {
      cohortAttemptsMemoryCache.set(cacheKey, { timestamp: now, attempts: sessionCached });
      return sessionCached;
    }
  }

  if (activeCohortFetchPromises.has(cacheKey)) {
    return activeCohortFetchPromises.get(cacheKey)!;
  }

  const fetchPromise = (async () => {
    let activeTest = test;
    if (!activeTest.questions || activeTest.questions.length === 0) {
      const cached = getCachedFullTest(test.id);
      if (cached && cached.questions && cached.questions.length > 0) {
        activeTest = cached;
      } else {
        const full = await fetchFullTestFromFirestore(test.id).catch(() => null);
        if (full && full.questions && full.questions.length > 0) {
          activeTest = full;
        }
      }
    }

    const results: TestAttempt[] = [];
    const seenUserIds = new Set<string>();

    const canonicalId = getCanonicalLeaderboardId(
      activeTest.id,
      activeTest.title,
      activeTest.paperRevision,
      (activeTest as any).batchId || null
    );
    const targetIds = Array.from(new Set([canonicalId, ...(activeTest.batchId ? [] : [activeTest.id])])).filter(Boolean);

    // 1. Check local storage across all accounts and sessions on this browser
    try {
      const allLocal = getAllLocalAttemptsAcrossAccounts();
      allLocal.sort((a, b) => new Date(a.completedAt || a.createdAt || 0).getTime() - new Date(b.completedAt || b.createdAt || 0).getTime());
      allLocal.forEach((att) => {
        if (!att) return;
        const matches = doesAttemptMatchTest(att, activeTest);
        if (matches && att.userId && !seenUserIds.has(att.userId)) {
          seenUserIds.add(att.userId);
          if (att.userEmail) seenUserIds.add(att.userEmail.toLowerCase());
          results.push(att);
        }
      });
    } catch (e) {
      console.warn('Local attempts extraction notice:', e);
    }

    // 2. Check IndexedDB across all accounts
    try {
      const idbAttempts = await getAllAttemptsAcrossAllUsersFromIndexedDB();
      idbAttempts.forEach((att) => {
        if (!att) return;
        const matches = doesAttemptMatchTest(att, activeTest);
        const emailKey = (att.userEmail || '').toLowerCase();
        const isAlreadySeen = (att.userId && seenUserIds.has(att.userId)) || (emailKey && seenUserIds.has(emailKey));
        if (matches && !isAlreadySeen) {
          if (att.userId) seenUserIds.add(att.userId);
          if (emailKey) seenUserIds.add(emailKey);
          results.push(att);
        }
      });
    } catch (e) {
      console.warn('IndexedDB cohort attempts notice:', e);
    }

    // 3. Check local leaderboard entries (saved by saveLocalLeaderboardEntry)
    try {
      const localLeaderboardEntries = getLocalLeaderboardEntries(activeTest.id, activeTest.title);
      localLeaderboardEntries.forEach((e) => {
        if (!e) return;
        const emailKey = (e.userEmail || '').toLowerCase();
        const isAlreadySeen = (e.userId && seenUserIds.has(e.userId)) || (emailKey && seenUserIds.has(emailKey));
        if (!isAlreadySeen) {
          if (e.userId) seenUserIds.add(e.userId);
          if (emailKey) seenUserIds.add(emailKey);
          results.push(convertLeaderboardEntryToAttempt(e, activeTest));
        }
      });
    } catch (e) {
      console.warn('Local leaderboard extraction notice:', e);
    }

    // 4. Check local backend server API (/api/leaderboard/:testId)
    try {
      const res = await fetch(`/api/leaderboard/${encodeURIComponent(canonicalId)}?title=${encodeURIComponent(activeTest.title || '')}`).catch(() => null);
      if (res && res.ok) {
        const apiData = await res.json().catch(() => null);
        if (apiData && Array.isArray(apiData.entries)) {
          apiData.entries.forEach((e: LeaderboardEntry) => {
            if (!e) return;
            const emailKey = (e.userEmail || '').toLowerCase();
            const isAlreadySeen = (e.userId && seenUserIds.has(e.userId)) || (emailKey && seenUserIds.has(emailKey));
            if (!isAlreadySeen) {
              if (e.userId) seenUserIds.add(e.userId);
              if (emailKey) seenUserIds.add(emailKey);
              results.push(convertLeaderboardEntryToAttempt(e, activeTest));
            }
          });
        }
      }
    } catch {}

    // 4b. Cloudflare TestLeaderboardDO cohort retrieval (zero Firestore reads when active)
    let loadedCohortFromCloudflare = false;
    let cfReachableButEmpty = false;
    if (!isOfflineLocalOnlyMode() && isFeatureEnabled('CLOUDFLARE_LEADERBOARDS') && isCloudflareApiConfigured()) {
      try {
        const workspaceId = getActiveAppInstituteIdOrPrimary();
        const cfCohort = await cfFetchAdminCohort(canonicalId, {
          includeGuests,
          workspaceId,
        });
        if (cfCohort && Array.isArray(cfCohort.entries)) {
          if (cfCohort.entries.length > 0) {
            loadedCohortFromCloudflare = true;
            cfCohort.entries.forEach((e: LeaderboardEntry) => {
              if (!e) return;
              const emailKey = (e.userEmail || '').toLowerCase();
              const isAlreadySeen = (e.userId && seenUserIds.has(e.userId)) || (emailKey && seenUserIds.has(emailKey));
              if (!isAlreadySeen) {
                if (e.userId) seenUserIds.add(e.userId);
                if (emailKey) seenUserIds.add(emailKey);
                results.push(convertLeaderboardEntryToAttempt(e, activeTest));
              }
            });
          } else {
            cfReachableButEmpty = true;
          }
        }
      } catch {}
    }

    // 5. Firestore cloud test_leaderboards (Master Enterprise 1-Read Compact Bucket Architecture)
    if (!isOfflineLocalOnlyMode() && !loadedCohortFromCloudflare) {
      try {
        let cohortFound = false;

        // A0. Compact Cohort Bucket 1..N (Primary Dynamic N-Bucket Architecture)
        for (const targetId of targetIds) {
          const cohortBucketRef = doc(db, 'test_leaderboards', targetId, 'summary', 'cohort_bucket_1');
          const cohortSnap = await getDoc(cohortBucketRef).catch(() => null);
          if (cohortSnap && cohortSnap.exists()) {
            cohortFound = true;
            const cData = cohortSnap.data() || {};
            let compactList: any[] = Array.isArray(cData.attempts) ? [...cData.attempts] : [];
            let allEntriesList: any[] = Array.isArray(cData.entries) ? [...cData.entries] : [];

            // Dynamic N-Bucket Parallel Retrieval: Merge Parts 2..N
            const totalParts = typeof cData.totalParts === 'number' ? cData.totalParts : (cData.hasPart2 ? 2 : 1);
            if (totalParts > 1) {
              try {
                const partRefs = [];
                for (let p = 2; p <= totalParts; p++) {
                  partRefs.push(doc(db, 'test_leaderboards', targetId, 'summary', `cohort_bucket_${p}`));
                }
                const snaps = await Promise.all(partRefs.map((r) => getDoc(r).catch(() => null)));
                snaps.forEach((s) => {
                  if (s && s.exists()) {
                    const data = s.data() || {};
                    if (Array.isArray(data.attempts) && data.attempts.length > 0) {
                      compactList = compactList.concat(data.attempts);
                    }
                    if (Array.isArray(data.entries) && data.entries.length > 0) {
                      allEntriesList = allEntriesList.concat(data.entries);
                    }
                  }
                });
              } catch {}
            }

            // 1. First process high-fidelity compact attempt records (with detailed wrong/unattempted question indices)
            compactList.forEach((rec) => {
              if (!rec) return;
              const uid = rec.uid || rec.userId;
              const emailKey = (rec.email || rec.userEmail || '').toLowerCase();
              const isAlreadySeen = (uid && seenUserIds.has(uid)) || (emailKey && seenUserIds.has(emailKey));
              if (!isAlreadySeen) {
                if (uid) seenUserIds.add(uid);
                if (emailKey) seenUserIds.add(emailKey);
                results.push(convertCompactRecordToAttempt(rec, activeTest));
              }
            });

            // 2. Then merge all remaining leaderboard entries so 100% of the 4,000 cohort participants are included
            allEntriesList.forEach((entry) => {
              if (!entry) return;
              const uid = entry.userId || entry.uid;
              const emailKey = (entry.userEmail || entry.email || '').toLowerCase();
              const isAlreadySeen = (uid && seenUserIds.has(uid)) || (emailKey && seenUserIds.has(emailKey));
              if (!isAlreadySeen) {
                if (uid) seenUserIds.add(uid);
                if (emailKey) seenUserIds.add(emailKey);
                results.push(convertLeaderboardEntryToAttempt(entry, activeTest));
              }
            });
            break; // Merged all buckets successfully!
          }
        }

        // A0.1 Batch-Scoped Attempt Dynamic Buckets (batches/{batchId}/tests/{testId}/attempts/bucket_1..N)
        const possibleBatchIds = Array.from(new Set([
          (activeTest as any).batchId,
          (activeTest as any).enrolledBatchId,
          'batch_testing_01',
          'batch_explorer_01'
        ])).filter(Boolean) as string[];

        for (const bId of possibleBatchIds) {
          try {
            const manifestRef = doc(db, 'batches', bId, 'tests', targetIds[0] || activeTest.id, 'attempts', 'manifest');
            const manifestSnap = await getDoc(manifestRef).catch(() => null);
            if (manifestSnap && manifestSnap.exists()) {
              const mData = manifestSnap.data() || {};
              const curBucketIndex = typeof mData.currentBucketIndex === 'number' ? mData.currentBucketIndex : 1;
              const batchBucketRefs = [];
              for (let b = 1; b <= curBucketIndex; b++) {
                batchBucketRefs.push(doc(db, 'batches', bId, 'tests', targetIds[0] || activeTest.id, 'attempts', `bucket_${b}`));
              }
              const bSnaps = await Promise.all(batchBucketRefs.map((r) => getDoc(r).catch(() => null)));
              bSnaps.forEach((bs) => {
                if (bs && bs.exists()) {
                  const bd = bs.data() || {};
                  if (Array.isArray(bd.attempts)) {
                    bd.attempts.forEach((rec: any) => {
                      if (!rec) return;
                      const uid = rec.uid || rec.userId;
                      const emailKey = (rec.email || rec.userEmail || '').toLowerCase();
                      const isAlreadySeen = (uid && seenUserIds.has(uid)) || (emailKey && seenUserIds.has(emailKey));
                      if (!isAlreadySeen) {
                        if (uid) seenUserIds.add(uid);
                        if (emailKey) seenUserIds.add(emailKey);
                        results.push(convertCompactRecordToAttempt(rec, activeTest));
                      }
                    });
                  }
                }
              });
            }
          } catch {}
        }

        let topBucketFound = cohortFound;
        if (!cohortFound) {
          for (const targetId of targetIds) {
            // A. Top bucket summary doc fallback (PACKS ALL ENTRIES INTO 1 READ)
            const bucketDocRef = doc(db, 'test_leaderboards', targetId, 'summary', 'top_bucket');
            const bucketSnap = await getDoc(bucketDocRef).catch(() => null);
            if (bucketSnap && bucketSnap.exists()) {
              topBucketFound = true;
              const data = bucketSnap.data();
              if (Array.isArray(data.entries)) {
                data.entries.forEach((e: LeaderboardEntry) => {
                  if (!e) return;
                  const emailKey = (e.userEmail || '').toLowerCase();
                  const isAlreadySeen = (e.userId && seenUserIds.has(e.userId)) || (emailKey && seenUserIds.has(emailKey));
                  if (!isAlreadySeen) {
                    if (e.userId) seenUserIds.add(e.userId);
                    if (emailKey) seenUserIds.add(emailKey);
                    results.push(convertLeaderboardEntryToAttempt(e, activeTest));
                  }
                });
              }
              break; // Top bucket found! Stop querying other IDs to save reads!
            }
          }
        }

        // B. ONLY fallback to subcollection if NO top_bucket exists at all, with small limit
        if (!topBucketFound) {
          const primaryTargetId = targetIds[0] || activeTest.id;
          try {
            const entriesCol = collection(db, 'test_leaderboards', primaryTargetId, 'entries');
            const entriesSnap = await getDocs(query(entriesCol, limit(25))).catch(() => null);
            if (entriesSnap && !entriesSnap.empty) {
              entriesSnap.docs.forEach((docSnap) => {
                const e = docSnap.data() as LeaderboardEntry;
                if (!e) return;
                const emailKey = (e.userEmail || '').toLowerCase();
                const isAlreadySeen = (e.userId && seenUserIds.has(e.userId)) || (emailKey && seenUserIds.has(emailKey));
                if (!isAlreadySeen) {
                  if (e.userId) seenUserIds.add(e.userId);
                  if (emailKey) seenUserIds.add(emailKey);
                  results.push(convertLeaderboardEntryToAttempt(e, activeTest));
                }
              });
            }
          } catch {}
        }
      } catch (err) {
        console.warn('Could not fetch cohort attempts from cloud:', err);
      }
    }

    // 4. Optional Guest Entries merge (for Master Console Per-Test Analytics, never Remedial Engine)
    if (includeGuests && !loadedCohortFromCloudflare) {
      try {
        const guestSnaps = await Promise.all(
          targetIds.map((tId) =>
            getDocs(query(collection(db, 'test_leaderboards', tId, 'guest_entries'), limit(500))).catch(() => null)
          )
        );
        guestSnaps.forEach((guestSnap) => {
          if (guestSnap && !guestSnap.empty) {
            guestSnap.forEach((gd) => {
              const g = gd.data() || {};
              if (!g.userId || !g.displayName) return;
              const uid = String(g.userId);
              if (seenUserIds.has(uid)) return;
              seenUserIds.add(uid);
              const att = convertLeaderboardEntryToAttempt(
                {
                  userId: uid,
                  userName: String(g.displayName),
                  userEmail: '',
                  score: typeof g.score === 'number' ? g.score : 0,
                  totalPoints: typeof g.maxScore === 'number' ? g.maxScore : 200,
                  percentage: typeof g.accuracy === 'number' ? g.accuracy : 0,
                  timeSpentSeconds: typeof g.timeTakenSeconds === 'number' ? g.timeTakenSeconds : 0,
                  attemptMode: 'online',
                  completedAt: g.submittedAt || new Date().toISOString(),
                  testTitle: g.testTitle || activeTest.title || '',
                  attemptNumber: 1,
                } as LeaderboardEntry,
                activeTest
              );
              (att as any).isGuest = true;
              results.push(att);
            });
          }
        });
      } catch (err) {
        console.warn('Could not fetch guest entries for cohort analytics:', err);
      }
    }

    // Backfill cold TestLeaderboardDO asynchronously when admin reads legacy Firestore cohort
    if (cfReachableButEmpty && results.length > 0 && isFeatureEnabled('CLOUDFLARE_LEADERBOARDS') && isCloudflareApiConfigured()) {
      const seedPayload = results.map((att) => ({
        userId: att.userId || '',
        userName: att.userName || 'Learner',
        userEmail: att.userEmail || '',
        score: att.score,
        totalPoints: att.totalPoints,
        percentage: att.percentage,
        timeSpentSeconds: att.timeSpentSeconds,
        attemptMode: att.attemptMode || 'online',
        completedAt: att.completedAt || new Date().toISOString(),
        testTitle: att.testTitle || activeTest.title || '',
        attemptNumber: 1,
        isGuest: Boolean((att as any).isGuest || String(att.userId || '').startsWith('guest')),
        wrongQuestionIndices: (att as any).wrongQuestionIndices,
        unattemptedQuestionIndices: (att as any).unattemptedQuestionIndices,
        flaggedQuestionIndices: (att as any).flaggedQuestionIndices,
        batchId: String((att as any).batchId || ''),
      })).filter((item) => item.userId);
      if (seedPayload.length > 0) {
        void cfSeedLeaderboardEntries(canonicalId, seedPayload, getActiveAppInstituteIdOrPrimary()).catch(() => {});
      }
    }

    cohortAttemptsMemoryCache.set(cacheKey, { timestamp: Date.now(), attempts: results });
    setSessionCachedCohortAttempts(cacheKey, results);
    return results;
  })();

  activeCohortFetchPromises.set(cacheKey, fetchPromise);
  try {
    const res = await fetchPromise;
    return res;
  } finally {
    activeCohortFetchPromises.delete(cacheKey);
  }
}

/**
 * =========================================================================
 * ENTERPRISE BATCH-LEVEL DATA ENGINE & BIN-PACKED CATALOG CHUNK ALLOCATOR
 * =========================================================================
 */

export interface BatchTestCard {
  id: string;
  testId?: string;
  batchId?: string;
  title: string;
  topic: string;
  difficulty: string;
  timeLimitMinutes: number;
  questionCount: number;
  passingScorePercentage: number;
  chunkId: string;
  catalogChunkId?: string;
  chunkEstimatedBytes?: number;
  order: number;
  createdAt: string;
  publishedAt?: string;
}

export const BATCH_CHUNK_CEILING_BYTES = 768000; // 750 KB safe ceiling (Firestore hard limit is 1,048,576 bytes)
export const BATCH_ATTEMPT_BUCKET_CEILING_BYTES = 716800; // 700 KB safe ceiling

/**
 * Publish a test to a batch's catalog using multi-test bin-packing into 750 KB chunks.
 * Guarantees zero data loss, packing 6-8 tests per document.
 */
export async function publishTestToBatchCatalog(
  batchId: string,
  rawTest: MathTest
): Promise<{ success: boolean; chunkId: string; chunkIndex: number }> {
  const cleanBatchId = batchId.trim() || 'batch_testing_01';
  const ensured = ensureUniqueTestAndQuestionIds(rawTest);
  const sourceTestId = getSourceTestId({ ...ensured, batchId: cleanBatchId });
  const scopedTestId = getBatchScopedTestId(cleanBatchId, sourceTestId);
  const test: MathTest = {
    ...ensured,
    id: scopedTestId,
    testId: scopedTestId,
    originalTestId: sourceTestId,
    batchId: cleanBatchId,
  } as any;
  try {
    const manifestRef = doc(db, 'batches', cleanBatchId, 'catalog', 'manifest');
    const manifestSnap = await getDoc(manifestRef).catch(() => null);

    let activeChunkIndex = 1;
    let activeChunkId = 'chunk_1';
    let currentCards: BatchTestCard[] = [];
    let currentRevision = 0;

    if (manifestSnap && manifestSnap.exists()) {
      const data = manifestSnap.data();
      if (typeof data.activeChunkIndex === 'number') activeChunkIndex = data.activeChunkIndex;
      if (typeof data.activeChunkId === 'string') activeChunkId = data.activeChunkId;
      if (Array.isArray(data.tests)) currentCards = data.tests;
      if (typeof data.catalogRevision === 'number') currentRevision = data.catalogRevision;
    }

    // Check existing card & chunk so edits update in-place without losing chapterId/order
    const existingCard = currentCards.find((c) => c.id === test.id || (c as any).testId === test.id);
    const preferredChunkId = (existingCard as any)?.chunkId || (existingCard as any)?.catalogChunkId || activeChunkId;
    const preferredChunkIndex =
      typeof preferredChunkId === 'string' && preferredChunkId.startsWith('chunk_')
        ? parseInt(preferredChunkId.replace('chunk_', ''), 10) || activeChunkIndex
        : activeChunkIndex;

    // Measure new test byte size
    const sanitizedTest = sanitizeForFirestore(test);
    const testByteSize = estimateByteSize(sanitizedTest);

    // Check existing chunk size
    const activeChunkRef = doc(db, 'batches', cleanBatchId, 'question_catalogs', preferredChunkId);
    const chunkSnap = await getDoc(activeChunkRef).catch(() => null);

    let targetChunkRef = activeChunkRef;
    let targetChunkId = preferredChunkId;
    let targetIndex = preferredChunkIndex;

    if (chunkSnap && chunkSnap.exists()) {
      const chunkData = chunkSnap.data();
      const existingBytes = estimateByteSize(chunkData);
      const alreadyInThisChunk = Boolean(chunkData?.tests && chunkData.tests[test.id]);

      // If test does not fit within 750 KB (and is not already in this chunk), spill to next chunk
      if (!alreadyInThisChunk && existingBytes + testByteSize >= BATCH_CHUNK_CEILING_BYTES) {
        targetIndex = activeChunkIndex + 1;
        targetChunkId = `chunk_${targetIndex}`;
        targetChunkRef = doc(db, 'batches', cleanBatchId, 'question_catalogs', targetChunkId);

        // Lock previous chunk
        await setDoc(activeChunkRef, { isLocked: true }, { merge: true }).catch(() => {});
      }
    }

    // 1. Write the test into the chunk document
    await setDoc(
      targetChunkRef,
      {
        chunkId: targetChunkId,
        chunkIndex: targetIndex,
        updatedAt: new Date().toISOString(),
        tests: {
          [test.id]: sanitizedTest,
        },
      },
      { merge: true }
    );

    // 2. Add / update card in manifest (preserving chapterId, folderId, order, createdAt)
    const exactDur = getTestDurationMinutes(test);
    const nowIso = new Date().toISOString();
    const newCard: BatchTestCard = {
      ...(existingCard || {}),
      testId: test.id,
      id: test.id,
      originalTestId: sourceTestId,
      batchId: cleanBatchId,
      title: test.title,
      topic: test.topic || 'Curriculum Assessment',
      difficulty: (test.difficulty as any) || 'medium',
      timeLimitMinutes: exactDur,
      questionCount: test.questions?.length || (test as any).questionCount || 0,
      passingScorePercentage: test.passingScorePercentage || 40,
      chunkId: targetChunkId,
      catalogChunkId: targetChunkId,
      chunkEstimatedBytes: testByteSize || 85 * 1024,
      order: existingCard?.order ?? currentCards.length + 1,
      createdAt: existingCard?.createdAt || nowIso,
      updatedAt: test.updatedAt || nowIso,
      publishedAt: existingCard?.publishedAt || nowIso,
    };

    // Filter out existing card with same ID if re-publishing
    const updatedCards = currentCards.filter((c) => c.id !== test.id && (c as any).testId !== test.id).concat(newCard);

    await setDoc(
      manifestRef,
      {
        batchId: cleanBatchId,
        catalogRevision: currentRevision + 1,
        activeChunkId: targetIndex > activeChunkIndex ? targetChunkId : activeChunkId,
        activeChunkIndex: Math.max(activeChunkIndex, targetIndex),
        totalTests: updatedCards.length,
        tests: updatedCards,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    // Sync individual batch test document & Cloudflare D1 BEFORE triggering push/beacon
    // so student devices never pull stale data when the real-time event arrives.
    const fullTestDoc = {
      ...newCard,
      questions: sanitizedTest.questions || [],
      questionCount: sanitizedTest.questions?.length || newCard.questionCount,
      updatedAt: test.updatedAt || nowIso,
    };
    await Promise.all([
      syncBatchTestToFirestore(cleanBatchId, fullTestDoc).catch(() => {}),
      isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()
        ? cfPublishCatalogTest({
            batchId: cleanBatchId,
            workspaceId: (test as any).workspaceId || 'primary',
            test: sanitizedTest,
            card: newCard,
          }).catch(() => {})
        : Promise.resolve(),
    ]);
    touchBatchCatalogBeacon(cleanBatchId).catch(() => {});

    // Update Encrypted Vault cache
    try {
      secureStorage.setItem(`batch_${cleanBatchId}_manifest`, JSON.stringify(updatedCards));
      secureStorage.setItem(`batch_${cleanBatchId}_test_${test.id}`, JSON.stringify(sanitizedTest));
    } catch {}

    if (!existingCard) {
      triggerAdminPushBroadcast({
        title: 'New Mock Test Published',
        body: test.title || 'A new test is available in your batch',
        batchId: cleanBatchId,
        data: {
          actionTab: 'batches',
          batchId: cleanBatchId,
          testId: test.id,
          tagId: `notif-test-${test.id}`,
        },
      }).catch(() => {});
    }

    return { success: true, chunkId: targetChunkId, chunkIndex: targetIndex };
  } catch (err) {
    console.error('Error publishing test to batch catalog:', err);
    throw err;
  }
}

export async function fetchBatchTestCatalogManifest(
  batchId: string,
  forceFresh = false
): Promise<BatchTestCard[]> {
  const cleanBatchId = batchId.trim() || 'batch_testing_01';
  const localKey = `batch_${cleanBatchId}_manifest`;

  // 1. Check Encrypted Vault if not forced
  if (!forceFresh) {
    try {
      const cached = secureStorage.getItem(localKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {}
  }

  // 1b. Check Cloudflare D1 + Edge Cache (0 Firestore reads)
  if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
    const cfManifest = await cfFetchBatchManifest(cleanBatchId).catch(() => null);
    if (cfManifest && Array.isArray(cfManifest.tests)) {
      try {
        secureStorage.setItem(localKey, JSON.stringify(cfManifest.tests));
      } catch {}
      return cfManifest.tests as BatchTestCard[];
    }
  }

  // 2. Fetch from Cloud Firestore (1 Read)
  try {
    const manifestRef = doc(db, 'batches', cleanBatchId, 'catalog', 'manifest');
    const snap = await getDoc(manifestRef);
    if (snap.exists()) {
      const data = snap.data();
      const cards: BatchTestCard[] = Array.isArray(data.tests) ? data.tests : [];
      try {
        secureStorage.setItem(localKey, JSON.stringify(cards));
      } catch {}
      return cards;
    }
  } catch (err) {
    console.warn('Could not fetch batch manifest from cloud:', err);
  }

  return [];
}

export async function fetchBatchTestFromCatalogChunk(
  batchId: string,
  testId: string,
  chunkId: string,
  expectedUpdatedAt?: string
): Promise<MathTest | null> {
  const cleanBatchId = batchId.trim() || 'batch_testing_01';
  const localTestKey = `batch_${cleanBatchId}_test_${testId}`;

  // 1. Check Encrypted Vault first (0 Reads) unless cloud manifest has a newer updatedAt
  try {
    const cached = secureStorage.getItem(localTestKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      const isStale =
        Boolean(expectedUpdatedAt) &&
        (!parsed.updatedAt || String(parsed.updatedAt) < String(expectedUpdatedAt));
      if (parsed && parsed.id === testId && !isStale) {
        return parsed as MathTest;
      }
    }
  } catch {}

  // 1b. Fetch full test from Cloudflare D1 + Edge Cache (0 Firestore reads)
  if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
    const cfTest = await cfFetchCatalogTest<MathTest>(testId).catch(() => null);
    if (cfTest && Array.isArray(cfTest.questions) && cfTest.questions.length > 0) {
      try {
        secureStorage.setItem(localTestKey, JSON.stringify(cfTest));
      } catch {}
      return cfTest;
    }
  }

  // 2. Fetch chunk from Firestore (1 Read)
  try {
    const chunkRef = doc(db, 'batches', cleanBatchId, 'question_catalogs', chunkId);
    const snap = await getDoc(chunkRef);
    if (snap.exists()) {
      const chunkData = snap.data();
      const testsMap = chunkData.tests || {};

      // Coincidental Prefetch: Cache ALL tests in this chunk into Encrypted Vault
      Object.keys(testsMap).forEach((tId) => {
        try {
          secureStorage.setItem(`batch_${cleanBatchId}_test_${tId}`, JSON.stringify(testsMap[tId]));
        } catch {}
      });

      if (testsMap[testId]) {
        return testsMap[testId] as MathTest;
      }
    }
  } catch (err) {
    console.warn(`Could not load test ${testId} from chunk ${chunkId}:`, err);
  }

  return null;
}

/**
 * Dynamic N -> N+1 Attempt Bucket Recorder:
 * Automatically scales attempt buckets when bucket reaches 700 KB.
 */
export async function recordBatchTestAttemptWithDynamicBucket(
  batchId: string,
  testId: string,
  attempt: TestAttempt
): Promise<void> {
  try {
    const cleanBatchId = batchId.trim() || 'batch_testing_01';
    const manifestRef = doc(db, 'batches', cleanBatchId, 'tests', testId, 'attempts', 'manifest');
    const manifestSnap = await getDoc(manifestRef).catch(() => null);

    let currentBucketIndex = 1;
    let totalAttempts = 0;

    if (manifestSnap && manifestSnap.exists()) {
      const mData = manifestSnap.data();
      if (typeof mData.currentBucketIndex === 'number') currentBucketIndex = mData.currentBucketIndex;
      if (typeof mData.totalAttempts === 'number') totalAttempts = mData.totalAttempts;
    }

    const currentBucketId = `bucket_${currentBucketIndex}`;
    const currentBucketRef = doc(db, 'batches', cleanBatchId, 'tests', testId, 'attempts', currentBucketId);
    const bucketSnap = await getDoc(currentBucketRef).catch(() => null);

    let targetBucketIndex = currentBucketIndex;
    let targetBucketRef = currentBucketRef;

    const compactRecord = {
      uid: attempt.userId,
      name: attempt.userName,
      email: attempt.userEmail || '',
      score: attempt.score,
      totalPoints: attempt.totalPoints,
      percentage: attempt.percentage,
      durationSeconds: attempt.timeSpentSeconds || 0,
      completedAt: attempt.completedAt || new Date().toISOString(),
    };

    if (bucketSnap && bucketSnap.exists()) {
      const bData = bucketSnap.data();
      const estSize = estimateByteSize(bData);
      if (estSize >= BATCH_ATTEMPT_BUCKET_CEILING_BYTES) {
        // Spill over to bucket_{N+1}
        targetBucketIndex = currentBucketIndex + 1;
        const nextBucketId = `bucket_${targetBucketIndex}`;
        targetBucketRef = doc(db, 'batches', cleanBatchId, 'tests', testId, 'attempts', nextBucketId);

        await setDoc(currentBucketRef, { isFull: true }, { merge: true }).catch(() => {});
      }
    }

    // 1. Commit compact record into target bucket
    await setDoc(
      targetBucketRef,
      {
        bucketIndex: targetBucketIndex,
        testId,
        batchId: cleanBatchId,
        updatedAt: new Date().toISOString(),
        attempts: arrayUnion(compactRecord),
      },
      { merge: true }
    );

    // 2. Update attempts manifest with atomic increment
    await setDoc(
      manifestRef,
      {
        currentBucketIndex: targetBucketIndex,
        totalAttempts: increment(1),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    // 3. Update 1-Read Top-100 Leaderboard Bucket
    const topBucketRef = doc(db, 'batches', cleanBatchId, 'tests', testId, 'leaderboard', 'top_bucket');
    const topSnap = await getDoc(topBucketRef).catch(() => null);
    let topEntries: any[] = [];

    if (topSnap && topSnap.exists()) {
      const tData = topSnap.data();
      if (Array.isArray(tData.entries)) topEntries = tData.entries;
    }

    const existingIdx = topEntries.findIndex((e: any) => e.uid === attempt.userId);
    if (existingIdx < 0 || attempt.score > (topEntries[existingIdx]?.score || 0)) {
      if (existingIdx >= 0) topEntries.splice(existingIdx, 1);
      topEntries.push(compactRecord);
      topEntries.sort((a: any, b: any) => b.score - a.score || a.durationSeconds - b.durationSeconds);
      const top100 = topEntries.slice(0, 100);

      await setDoc(
        topBucketRef,
        {
          testId,
          batchId: cleanBatchId,
          totalParticipants: totalAttempts + 1,
          updatedAt: new Date().toISOString(),
          entries: top100,
        },
        { merge: true }
      );
    }
  } catch (err) {
    console.warn('Silent notice: batch attempt bucket recording:', err);
  }
}
