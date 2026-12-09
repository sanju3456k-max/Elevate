import { getAuth } from 'firebase/auth';
import { getLiveApiBaseUrl } from '../lms/liveApiConfig';
import { secureStorage } from './secureStorage';

export function isCloudflareApiConfigured(): boolean {
  return Boolean(getLiveApiBaseUrl());
}

function readLocalTtlCache<T>(key: string, ttlMs: number): T | null {
  try {
    const raw = secureStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: T };
    if (typeof parsed?.ts === 'number' && Date.now() - parsed.ts < ttlMs && parsed.data !== undefined) {
      return parsed.data;
    }
  } catch {}
  return null;
}

function writeLocalTtlCache<T>(key: string, data: T): void {
  try {
    secureStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch {}
}

async function getFirebaseIdToken(): Promise<string | null> {
  try {
    const auth = getAuth();
    const user = auth?.currentUser;
    if (!user) return null;
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export async function cfRequest<T = any>(
  path: string,
  init: RequestInit = {},
  options: { requireAuth?: boolean; includeAuthIfAvailable?: boolean; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const baseUrl = getLiveApiBaseUrl();
  if (!baseUrl) {
    return { ok: false, status: 0, data: null };
  }

  const headers = new Headers(init.headers || {});
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (options.requireAuth || options.includeAuthIfAvailable !== false) {
    const token = await getFirebaseIdToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    } else if (options.requireAuth) {
      return { ok: false, status: 401, data: null };
    }
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && (options.timeoutMs ?? 8000) > 0
      ? setTimeout(() => controller.abort(), options.timeoutMs ?? 8000)
      : null;

  try {
    const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const res = await fetch(url, {
      ...init,
      headers,
      signal: controller ? controller.signal : init.signal,
    });
    const data = (await res.json().catch(() => null)) as T | null;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export async function cfFetchLeaderboardSummary(
  canonicalId: string,
  limit = 100
): Promise<{
  canonicalId: string;
  testTitle: string;
  entries: any[];
  totalParticipants: number;
  updatedAt: string;
} | null> {
  const res = await cfRequest<{
    canonicalId: string;
    testTitle: string;
    entries: any[];
    totalParticipants: number;
    updatedAt: string;
  }>(
    `/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=${limit}`,
    { method: 'GET' },
    { includeAuthIfAvailable: false }
  );
  return res.ok && res.data ? res.data : null;
}

export async function cfSubmitLeaderboardEntry(
  canonicalId: string,
  entry: Record<string, unknown>
): Promise<{ ok: boolean; accepted?: boolean; totalParticipants?: number } | null> {
  const res = await cfRequest<{ ok: boolean; accepted?: boolean; totalParticipants?: number }>(
    `/api/leaderboards/${encodeURIComponent(canonicalId)}/submit`,
    {
      method: 'POST',
      body: JSON.stringify(entry),
    },
    { includeAuthIfAvailable: true }
  );
  return res.ok ? res.data || { ok: true } : null;
}

export async function cfRegradeLeaderboard(
  canonicalId: string,
  questions: Array<{
    id?: string;
    correctAnswer?: number;
    correctAnswers?: number[];
    marks?: number;
    positiveMarks?: number;
    negativeMarks?: number;
    graceMode?: 'none' | 'all' | 'attempted';
    graceMarks?: number;
    isDropped?: boolean;
  }>,
  revisionNumber = 1,
  workspaceId?: string
): Promise<{ ok: boolean; regradedCount?: number; revisionNumber?: number } | null> {
  const res = await cfRequest<{ ok: boolean; regradedCount?: number; revisionNumber?: number }>(
    `/api/leaderboards/${encodeURIComponent(canonicalId)}/regrade`,
    {
      method: 'POST',
      body: JSON.stringify({ questions, revisionNumber, workspaceId }),
    },
    { includeAuthIfAvailable: true }
  );
  return res.ok ? res.data || { ok: true } : null;
}

export async function cfClearLeaderboard(
  canonicalId: string,
  workspaceId?: string
): Promise<{ ok: boolean; deletedCount?: number } | null> {
  if (!canonicalId) return null;
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
  const res = await cfRequest<{ ok: boolean; deletedCount?: number }>(
    `/api/admin/leaderboard/${encodeURIComponent(canonicalId)}${qs}`,
    { method: 'DELETE' },
    { requireAuth: true }
  );
  return res.ok ? res.data || { ok: true } : null;
}

export async function cfFetchAdminCohort(
  canonicalId: string,
  options: { includeGuests?: boolean; batchId?: string; workspaceId?: string } = {}
): Promise<{
  canonicalId: string;
  testTitle: string;
  entries: any[];
  totalParticipants: number;
  updatedAt: string;
} | null> {
  const qs = new URLSearchParams();
  if (options.includeGuests === false) qs.set('includeGuests', 'false');
  if (options.batchId) qs.set('batchId', options.batchId);
  if (options.workspaceId) qs.set('workspaceId', options.workspaceId);
  const query = qs.toString();
  const res = await cfRequest<{
    canonicalId: string;
    testTitle: string;
    entries: any[];
    totalParticipants: number;
    updatedAt: string;
  }>(
    `/api/admin/cohort/${encodeURIComponent(canonicalId)}${query ? `?${query}` : ''}`,
    { method: 'GET' },
    { requireAuth: true }
  );
  return res.ok && res.data ? res.data : null;
}

export async function cfSeedLeaderboardEntries(
  canonicalId: string,
  entries: Record<string, unknown>[],
  workspaceId?: string
): Promise<boolean> {
  if (!entries.length) return true;
  const res = await cfRequest(
    `/api/admin/leaderboard/${encodeURIComponent(canonicalId)}/seed`,
    {
      method: 'POST',
      body: JSON.stringify({ entries, workspaceId }),
    },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfPurgeGuestLeaderboardEntries(
  canonicalId: string,
  workspaceId?: string
): Promise<{ deletedCount: number } | null> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
  const res = await cfRequest<{ deletedCount: number }>(
    `/api/admin/leaderboard/${encodeURIComponent(canonicalId)}/guests${qs}`,
    { method: 'DELETE' },
    { requireAuth: true }
  );
  return res.ok && res.data ? res.data : null;
}

// ============================================================================
// Phase 2: Remedial Directives (Cloudflare D1)
// ============================================================================

export async function cfListMasterDirectives(options?: {
  workspaceId?: string;
  batchIds?: string[];
}): Promise<{
  directives: any[];
  deletedIds: string[];
  purgedBeforeByScope: Record<string, string>;
} | null> {
  const qs = new URLSearchParams();
  if (options?.workspaceId) qs.set('workspaceId', options.workspaceId);
  if (options?.batchIds && options.batchIds.length > 0) qs.set('batchIds', options.batchIds.join(','));
  const q = qs.toString();
  const res = await cfRequest<{
    directives: any[];
    deletedIds: string[];
    purgedBeforeByScope: Record<string, string>;
  }>(`/api/remedial/master${q ? `?${q}` : ''}`, { method: 'GET' }, { requireAuth: true });
  return res.ok && res.data ? res.data : null;
}

const REMEDIAL_CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const ENROLLMENTS_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
const MANIFEST_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PUBLISHED_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const TEST_PAYLOAD_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const STOREFRONT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CURRICULUM_CACHE_TTL_MS = 10 * 60 * 1000;
const CATALOG_STAMP_KEY = 'elevate_cf_catalog_stamp_v1';
const remedialInFlight = new Map<string, Promise<any>>();

export function invalidateLocalCurriculumCache(batchId?: string): void {
  try {
    if (batchId) {
      secureStorage.removeItem(`elevate_cf_curr_404_${batchId}_0`);
      secureStorage.removeItem(`elevate_cf_curr_404_${batchId}_1`);
      secureStorage.removeItem(`elevate_cf_curr_v1_${batchId}_0`);
      secureStorage.removeItem(`elevate_cf_curr_v1_${batchId}_1`);
      secureStorage.removeItem(`math_mock_batch_curr_time_${batchId}`);
      secureStorage.removeItem(`math_mock_batch_curr_access_${batchId}`);
      return;
    }
    const prefixes = ['elevate_cf_curr_v1_', 'elevate_cf_curr_404_', 'math_mock_batch_curr_time_', 'math_mock_batch_curr_access_'];
    for (const p of prefixes) {
      for (const k of secureStorage.keys(p)) {
        secureStorage.removeItem(k);
      }
    }
  } catch {}
}

function reconcileCatalogVersionStamp(nextStamp?: string): void {
  const clean = String(nextStamp || '').trim();
  if (!clean) return;
  try {
    const prev = secureStorage.getItem(CATALOG_STAMP_KEY);
    if (prev && prev !== clean) {
      const prefixes = [
        'elevate_cf_manifest_v1_',
        'elevate_cf_curr_v1_',
        'elevate_cf_curr_404_',
        'elevate_cf_published_catalog_v1',
        'elevate_cf_storefront_v1_',
        'math_mock_batch_curr_time_',
      ];
      for (const p of prefixes) {
        for (const k of secureStorage.keys(p)) {
          try { secureStorage.removeItem(k); } catch {}
        }
      }
    }
    secureStorage.setItem(CATALOG_STAMP_KEY, clean);
  } catch {}
}

export async function cfListStudentDirectives(
  batchIds: string[],
  guestId?: string,
  forceRefresh = false
): Promise<{
  directives: any[];
  deletedIds: string[];
  purgedBeforeByScope: Record<string, string>;
} | null> {
  const qs = new URLSearchParams();
  if (batchIds.length > 0) qs.set('batchIds', batchIds.join(','));
  if (guestId) qs.set('guestId', guestId);
  const q = qs.toString();
  const cacheKey = `elevate_cf_remedial_student_${q || 'default'}`;

  if (!forceRefresh) {
    const cached = readLocalTtlCache<{
      directives: any[];
      deletedIds: string[];
      purgedBeforeByScope: Record<string, string>;
    }>(cacheKey, REMEDIAL_CACHE_TTL_MS);
    if (cached) return cached;
    if (remedialInFlight.has(cacheKey)) return remedialInFlight.get(cacheKey)!;
  }

  const reqPromise = cfRequest<{
    directives: any[];
    deletedIds: string[];
    purgedBeforeByScope: Record<string, string>;
  }>(`/api/remedial/student${q ? `?${q}` : ''}`, { method: 'GET' }, { includeAuthIfAvailable: true })
    .then((res) => {
      if (res.ok && res.data) {
        writeLocalTtlCache(cacheKey, res.data);
        return res.data;
      }
      return null;
    })
    .finally(() => {
      remedialInFlight.delete(cacheKey);
    });

  remedialInFlight.set(cacheKey, reqPromise);
  return reqPromise;
}

export async function cfUpsertRemedialDirective(directive: Record<string, unknown>): Promise<boolean> {
  const res = await cfRequest(
    '/api/remedial',
    { method: 'POST', body: JSON.stringify(directive) },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfPatchRemedialDirective(
  id: string,
  updates: {
    workspaceId?: string;
    isUnassigned?: boolean;
    deletedFromMaster?: boolean;
    unassignedAt?: string;
    directive?: Record<string, unknown>;
  }
): Promise<boolean> {
  const res = await cfRequest(
    `/api/remedial/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(updates) },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfDeleteRemedialDirective(
  id: string,
  scope: 'both' | 'master_only',
  workspaceId?: string
): Promise<boolean> {
  const qs = new URLSearchParams({ scope });
  if (workspaceId) qs.set('workspaceId', workspaceId);
  const res = await cfRequest(
    `/api/remedial/${encodeURIComponent(id)}?${qs.toString()}`,
    { method: 'DELETE' },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfPurgeRemedialDirectives(options: {
  batchId?: string;
  workspaceId?: string;
  scope: 'both' | 'master_only';
}): Promise<boolean> {
  const res = await cfRequest(
    '/api/remedial/purge',
    { method: 'POST', body: JSON.stringify(options) },
    { requireAuth: true }
  );
  return res.ok;
}

// ============================================================================
// Phase 2: Batch Enrollments & Rosters (Cloudflare D1)
// ============================================================================

export async function cfGetMyEnrollments(
  phone?: string,
  forceRefresh = false
): Promise<{
  batchIds: string[];
  enrollments: any[];
} | null> {
  let uidPart = 'anon';
  try {
    uidPart = getAuth()?.currentUser?.uid || 'anon';
  } catch {}
  const cacheKey = `elevate_cf_enrollments_${uidPart}_${(phone || '').trim()}`;
  if (!forceRefresh) {
    const cached = readLocalTtlCache<{ batchIds: string[]; enrollments: any[] }>(cacheKey, ENROLLMENTS_CACHE_TTL_MS);
    if (cached) return cached;
  }
  const qs = phone ? `?phone=${encodeURIComponent(phone)}` : '';
  const res = await cfRequest<{ batchIds: string[]; enrollments: any[] }>(
    `/api/enrollments/me${qs}`,
    { method: 'GET' },
    { requireAuth: true }
  );
  if (res.ok && res.data) {
    writeLocalTtlCache(cacheKey, res.data);
    return res.data;
  }
  return null;
}

export async function cfListAdminEnrollments(options?: {
  batchId?: string;
  workspaceId?: string;
}): Promise<any[] | null> {
  const qs = new URLSearchParams();
  if (options?.batchId) qs.set('batchId', options.batchId);
  if (options?.workspaceId) qs.set('workspaceId', options.workspaceId);
  const q = qs.toString();
  const res = await cfRequest<{ enrollments: any[] }>(
    `/api/admin/enrollments${q ? `?${q}` : ''}`,
    { method: 'GET' },
    { requireAuth: true }
  );
  return res.ok && res.data ? res.data.enrollments || [] : null;
}

export async function cfUpsertEnrollment(record: Record<string, unknown>): Promise<boolean> {
  const res = await cfRequest(
    '/api/admin/enrollments',
    { method: 'POST', body: JSON.stringify(record) },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfRevokeEnrollment(
  batchId: string,
  contact: string,
  workspaceId?: string
): Promise<boolean> {
  const res = await cfRequest(
    '/api/admin/enrollments',
    {
      method: 'DELETE',
      body: JSON.stringify({ batchId, contact, workspaceId }),
    },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfSeedEnrollments(enrollments: any[], workspaceId?: string): Promise<boolean> {
  if (!enrollments.length) return true;
  const res = await cfRequest(
    '/api/admin/enrollments/seed',
    {
      method: 'POST',
      body: JSON.stringify({ enrollments, workspaceId }),
    },
    { requireAuth: true }
  );
  return res.ok;
}

const MANIFEST_404_TTL_MS = 15 * 60 * 1000;

export async function cfFetchBatchManifest(batchId: string, forceRefresh = false): Promise<{
  batchId: string;
  workspaceId: string;
  catalogRevision: number;
  tests: any[];
  updatedAt: string;
} | null> {
  if (!batchId) return null;
  const negKey = `elevate_cf_manifest_404_${batchId}`;
  const posKey = `elevate_cf_manifest_v1_${batchId}`;
  if (!forceRefresh) {
    if (readLocalTtlCache<boolean>(negKey, MANIFEST_404_TTL_MS)) return null;
    const cached = readLocalTtlCache<{
      batchId: string;
      workspaceId: string;
      catalogRevision: number;
      tests: any[];
      updatedAt: string;
    }>(posKey, MANIFEST_CACHE_TTL_MS);
    if (cached) return cached;
  }
  const manifestUrl = forceRefresh
    ? `/api/catalog/batches/${encodeURIComponent(batchId)}/manifest?fresh=1&_t=${Date.now()}`
    : `/api/catalog/batches/${encodeURIComponent(batchId)}/manifest`;
  const res = await cfRequest<{
    batchId: string;
    workspaceId: string;
    catalogRevision: number;
    tests: any[];
    updatedAt: string;
  }>(
    manifestUrl,
    { method: 'GET', cache: forceRefresh ? 'no-store' : 'default' },
    { includeAuthIfAvailable: false }
  );
  if (res.status === 404) {
    writeLocalTtlCache(negKey, true);
  } else if (res.ok && res.data) {
    writeLocalTtlCache(posKey, res.data);
  }
  return res.ok && res.data ? res.data : null;
}

export async function cfPutBatchManifest(
  batchId: string,
  tests: any[],
  workspaceId?: string,
  catalogRevision?: number
): Promise<boolean> {
  if (!batchId) return false;
  const res = await cfRequest(
    `/api/catalog/batches/${encodeURIComponent(batchId)}/manifest`,
    {
      method: 'PUT',
      body: JSON.stringify({ tests, workspaceId, catalogRevision }),
    },
    { requireAuth: true }
  );
  if (res.ok) {
    try { secureStorage.removeItem(`elevate_cf_manifest_v1_${batchId}`); } catch {}
  }
  return res.ok;
}

export async function cfFetchPublishedCatalog(forceRefresh = false): Promise<{
  tests: Record<string, any>;
  publishedIds: string[];
  updatedAt: string;
} | null> {
  const cacheKey = 'elevate_cf_published_catalog_v1';
  if (!forceRefresh) {
    const cached = readLocalTtlCache<{ tests: Record<string, any>; publishedIds: string[]; updatedAt: string }>(
      cacheKey,
      PUBLISHED_CACHE_TTL_MS
    );
    if (cached) return cached;
  }
  const pubUrl = forceRefresh
    ? `/api/catalog/published?fresh=1&_t=${Date.now()}`
    : '/api/catalog/published';
  const res = await cfRequest<{
    tests: Record<string, any>;
    publishedIds: string[];
    updatedAt: string;
  }>(pubUrl, { method: 'GET', cache: forceRefresh ? 'no-store' : 'default' }, { includeAuthIfAvailable: false, timeoutMs: 8000 });
  if (res.ok && res.data && typeof res.data.tests === 'object') {
    writeLocalTtlCache(cacheKey, res.data);
    return res.data;
  }
  return null;
}

export async function cfPublishMasterCatalogEntry(
  test: Record<string, unknown>,
  workspaceId?: string
): Promise<boolean> {
  if (!test?.id) return false;
  const res = await cfRequest(
    '/api/admin/catalog/published',
    {
      method: 'POST',
      body: JSON.stringify({ test, workspaceId }),
    },
    { requireAuth: true, timeoutMs: 12000 }
  );
  return res.ok;
}

export async function cfSeedPublishedCatalog(
  tests: Record<string, unknown>[],
  workspaceId?: string
): Promise<boolean> {
  if (!tests.length) return true;
  const res = await cfRequest(
    '/api/admin/catalog/published/seed',
    {
      method: 'POST',
      body: JSON.stringify({ tests, workspaceId }),
    },
    { requireAuth: true, timeoutMs: 12000 }
  );
  return res.ok;
}

export async function cfDeletePublishedCatalogEntry(
  testId: string,
  workspaceId?: string
): Promise<boolean> {
  if (!testId) return false;
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
  const res = await cfRequest(
    `/api/admin/catalog/published/${encodeURIComponent(testId)}${qs}`,
    { method: 'DELETE' },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfFetchCatalogTest<T = any>(testId: string, forceRefresh = false): Promise<T | null> {
  if (!testId) return null;
  const cacheKey = `elevate_cf_test_v1_${testId}`;
  if (!forceRefresh) {
    const cached = readLocalTtlCache<T>(cacheKey, TEST_PAYLOAD_CACHE_TTL_MS);
    if (cached) return cached;
  }
  const testUrl = forceRefresh
    ? `/api/catalog/tests/${encodeURIComponent(testId)}?fresh=1&_t=${Date.now()}`
    : `/api/catalog/tests/${encodeURIComponent(testId)}`;
  const res = await cfRequest<T>(
    testUrl,
    { method: 'GET', cache: forceRefresh ? 'no-store' : 'default' },
    { includeAuthIfAvailable: false, timeoutMs: 8000 }
  );
  if (res.ok && res.data) {
    writeLocalTtlCache(cacheKey, res.data);
    return res.data;
  }
  return null;
}

export async function cfPublishCatalogTest(params: {
  batchId?: string;
  workspaceId?: string;
  test: any;
  card?: any;
}): Promise<boolean> {
  if (!params?.test?.id) return false;
  const res = await cfRequest(
    '/api/admin/catalog/tests',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    { requireAuth: true, timeoutMs: 12000 }
  );
  return res.ok;
}

export async function cfDeleteCatalogTest(
  testId: string,
  batchId?: string,
  workspaceId?: string
): Promise<boolean> {
  if (!testId) return false;
  try {
    secureStorage.removeItem(`elevate_cf_test_v1_${testId}`);
    if (batchId) {
      secureStorage.removeItem(`elevate_cf_manifest_v1_${batchId}`);
      secureStorage.removeItem(`elevate_cf_curr_v1_${batchId}_0`);
      secureStorage.removeItem(`elevate_cf_curr_v1_${batchId}_1`);
    }
  } catch {}
  const qs = new URLSearchParams();
  if (batchId) qs.set('batchId', batchId);
  if (workspaceId) qs.set('workspaceId', workspaceId);
  const q = qs.toString();
  const res = await cfRequest(
    `/api/admin/catalog/tests/${encodeURIComponent(testId)}${q ? `?${q}` : ''}`,
    { method: 'DELETE' },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfFetchStorefrontOverride<T = any>(
  instituteId: string,
  forceRefresh = false
): Promise<T | null> {
  if (!instituteId) return null;
  const cacheKey = `elevate_cf_storefront_v1_${instituteId}`;
  if (!forceRefresh) {
    const cached = readLocalTtlCache<T>(cacheKey, STOREFRONT_CACHE_TTL_MS);
    if (cached) return cached;
  }
  const res = await cfRequest<T>(
    `/api/storefront/${encodeURIComponent(instituteId)}`,
    { method: 'GET' },
    { includeAuthIfAvailable: false }
  );
  if (res.ok && res.data) {
    writeLocalTtlCache(cacheKey, res.data);
    return res.data;
  }
  return null;
}

export async function cfSaveStorefrontOverride(
  instituteId: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  if (!instituteId) return false;
  const res = await cfRequest(
    `/api/admin/storefront/${encodeURIComponent(instituteId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    { requireAuth: true }
  );
  return res.ok;
}

export async function cfFetchAnnouncements(): Promise<{
  list: any[];
  deletedIds: string[];
  updatedAt: string;
} | null> {
  const res = await cfRequest<{
    list: any[];
    deletedIds: string[];
    updatedAt: string;
  }>('/api/announcements', { method: 'GET' }, { includeAuthIfAvailable: false });
  return res.ok && res.data ? res.data : null;
}

export async function cfSaveAnnouncements(params: {
  list: any[];
  deletedIds?: string[];
  workspaceId?: string;
}): Promise<boolean> {
  const res = await cfRequest(
    '/api/admin/announcements',
    {
      method: 'PUT',
      body: JSON.stringify(params),
    },
    { requireAuth: true }
  );
  if (res.ok) {
    try { secureStorage.removeItem(BOOTSTRAP_CACHE_KEY); } catch {}
  }
  return res.ok;
}

export interface AnnouncementBucketMeta {
  id: string;
  count: number;
  minTs: number;
  maxTs: number;
  version: number;
  sealed: boolean;
  approxBytes: number;
}

export interface AnnouncementManifestRecord {
  scopeKey?: string;
  activeBucketId: string;
  buckets: AnnouncementBucketMeta[];
  deletedIds: string[];
  updatedAt: string;
}

export interface AnnouncementBucketRecord {
  id: string;
  scopeKey?: string;
  items: any[];
  count: number;
  version: number;
  sealed: boolean;
  minTs: number;
  maxTs: number;
  updatedAt: string;
}

export async function cfFetchAnnouncementManifest(
  forceRefresh = false
): Promise<AnnouncementManifestRecord | null> {
  const url = forceRefresh
    ? `/api/announcements/manifest?fresh=1&_t=${Date.now()}`
    : '/api/announcements/manifest';
  const res = await cfRequest<AnnouncementManifestRecord>(
    url,
    { method: 'GET', cache: forceRefresh ? 'no-store' : 'default' },
    { includeAuthIfAvailable: false }
  );
  return res.ok && res.data ? res.data : null;
}

export async function cfFetchAnnouncementBucket(
  bucketId: string,
  version?: number,
  forceRefresh = false
): Promise<AnnouncementBucketRecord | null> {
  if (!bucketId) return null;
  const params = new URLSearchParams();
  if (typeof version === 'number' && version > 0) params.set('v', String(version));
  if (forceRefresh) {
    params.set('fresh', '1');
    params.set('_t', String(Date.now()));
  }
  const qs = params.toString();
  const url = `/api/announcements/bucket/${encodeURIComponent(bucketId)}${qs ? `?${qs}` : ''}`;
  const res = await cfRequest<AnnouncementBucketRecord>(
    url,
    { method: 'GET', cache: forceRefresh ? 'no-store' : 'default' },
    { includeAuthIfAvailable: false }
  );
  return res.ok && res.data ? res.data : null;
}

export async function cfSaveAnnouncementBucket(params: {
  id: string;
  items: any[];
  version: number;
  sealed: boolean;
  minTs: number;
  maxTs: number;
  workspaceId?: string;
  manifest?: {
    activeBucketId: string;
    buckets: AnnouncementBucketMeta[];
    deletedIds?: string[];
  };
}): Promise<boolean> {
  const res = await cfRequest(
    `/api/admin/announcements/bucket/${encodeURIComponent(params.id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(params),
    },
    { requireAuth: true }
  );
  if (res.ok) {
    try { secureStorage.removeItem(BOOTSTRAP_CACHE_KEY); } catch {}
  }
  return res.ok;
}

export async function cfSaveAnnouncementManifest(params: {
  activeBucketId: string;
  buckets: AnnouncementBucketMeta[];
  deletedIds?: string[];
  workspaceId?: string;
}): Promise<boolean> {
  const res = await cfRequest(
    '/api/admin/announcements/manifest',
    {
      method: 'PUT',
      body: JSON.stringify(params),
    },
    { requireAuth: true }
  );
  if (res.ok) {
    try { secureStorage.removeItem(BOOTSTRAP_CACHE_KEY); } catch {}
  }
  return res.ok;
}

const BOOTSTRAP_CACHE_KEY = 'elevate_cf_bootstrap_public_v1';
const BOOTSTRAP_TTL_MS = 5 * 60 * 1000;
let bootstrapInFlight: Promise<PublicBootstrapPayload | null> | null = null;

export interface PublicBootstrapPayload {
  announcements: { list: any[]; deletedIds: string[]; updatedAt: string };
  announcementsManifest?: AnnouncementManifestRecord | null;
  latestAnnouncementBucket?: AnnouncementBucketRecord | null;
  config: {
    guestPolicy?: { globalGuestAccessMode?: string; updatedAt?: string };
    securityConfig?: Record<string, unknown>;
    studentFeatureAccess?: Record<string, unknown>;
    catalogMetaUpdatedAt?: string;
    updatedAt?: string;
  } | null;
  updatedAt: string;
}

export async function cfFetchPublicBootstrap(forceRefresh = false): Promise<PublicBootstrapPayload | null> {
  if (!forceRefresh) {
    const cached = readLocalTtlCache<PublicBootstrapPayload>(BOOTSTRAP_CACHE_KEY, BOOTSTRAP_TTL_MS);
    if (cached) return cached;
    if (bootstrapInFlight) return bootstrapInFlight;
  }

  const bootUrl = forceRefresh
    ? `/api/bootstrap/public?fresh=1&_t=${Date.now()}`
    : '/api/bootstrap/public';

  bootstrapInFlight = cfRequest<PublicBootstrapPayload>(
    bootUrl,
    { method: 'GET', cache: forceRefresh ? 'no-store' : 'default' },
    { includeAuthIfAvailable: false }
  )
    .then((res) => {
      if (res.ok && res.data) {
        reconcileCatalogVersionStamp(res.data.config?.catalogMetaUpdatedAt || res.data.updatedAt);
        writeLocalTtlCache(BOOTSTRAP_CACHE_KEY, res.data);
        return res.data;
      }
      return null;
    })
    .finally(() => {
      bootstrapInFlight = null;
    });

  return bootstrapInFlight;
}

export async function cfSavePublicBootstrap(params: {
  workspaceId?: string;
  guestPolicy?: { globalGuestAccessMode?: string; updatedAt?: string };
  securityConfig?: Record<string, unknown>;
  studentFeatureAccess?: Record<string, unknown>;
  catalogMetaUpdatedAt?: string;
}): Promise<boolean> {
  const res = await cfRequest(
    '/api/admin/bootstrap/public',
    {
      method: 'PUT',
      body: JSON.stringify(params),
    },
    { requireAuth: true }
  );
  if (res.ok) {
    try { secureStorage.removeItem(BOOTSTRAP_CACHE_KEY); } catch {}
  }
  return res.ok;
}

const CURRICULUM_404_TTL_MS = 15 * 60 * 1000;

export async function cfFetchBatchCurriculum(
  batchId: string,
  guestOnly = false,
  forceRefresh = false
): Promise<{
  batchId: string;
  chapters: any[];
  lectures: any[];
  curriculumRevision: number;
  updatedAt: string;
} | null> {
  if (!batchId) return null;
  const negKey = `elevate_cf_curr_404_${batchId}_${guestOnly ? '1' : '0'}`;
  const posKey = `elevate_cf_curr_v1_${batchId}_${guestOnly ? '1' : '0'}`;
  if (!forceRefresh) {
    if (readLocalTtlCache<boolean>(negKey, CURRICULUM_404_TTL_MS)) return null;
    const cached = readLocalTtlCache<{
      batchId: string;
      chapters: any[];
      lectures: any[];
      curriculumRevision: number;
      updatedAt: string;
    }>(posKey, CURRICULUM_CACHE_TTL_MS);
    if (cached) return cached;
  }
  const currUrl = forceRefresh
    ? `/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=${guestOnly ? '1' : '0'}&fresh=1&_t=${Date.now()}`
    : `/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=${guestOnly ? '1' : '0'}`;

  const res = await cfRequest<{
    batchId: string;
    chapters: any[];
    lectures: any[];
    curriculumRevision: number;
    updatedAt: string;
  }>(
    currUrl,
    { method: 'GET', cache: forceRefresh ? 'no-store' : 'default' },
    { includeAuthIfAvailable: false }
  );
  if (res.status === 404) {
    writeLocalTtlCache(negKey, true);
  } else if (res.ok && res.data) {
    writeLocalTtlCache(posKey, res.data);
  }
  return res.ok && res.data ? res.data : null;
}

export async function cfSaveBatchCurriculum(
  batchId: string,
  params: {
    workspaceId?: string;
    chapters: any[];
    lectures: any[];
    curriculumRevision?: number;
  }
): Promise<boolean> {
  if (!batchId) return false;
  const res = await cfRequest(
    `/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum`.replace('/api/catalog/', '/api/admin/catalog/'),
    {
      method: 'PUT',
      body: JSON.stringify(params),
    },
    { requireAuth: true }
  );
  if (res.ok) {
    try {
      secureStorage.removeItem(`elevate_cf_curr_404_${batchId}_0`);
      secureStorage.removeItem(`elevate_cf_curr_404_${batchId}_1`);
      secureStorage.removeItem(`elevate_cf_curr_v1_${batchId}_0`);
      secureStorage.removeItem(`elevate_cf_curr_v1_${batchId}_1`);
    } catch {}
  }
  return res.ok;
}

export interface CfYouTubePlaylistItem {
  videoId: string;
  position: number;
  title: string;
  channelTitle: string;
  channelId: string;
  durationSeconds: number;
  liveBroadcastContent: 'live' | 'upcoming' | 'none';
  publishedAt: string;
  scheduledStartTime?: string;
  thumbnailUrl: string;
}

export async function cfFetchYouTubePlaylist(
  playlistId: string,
  options?: {
    refresh?: boolean;
    pageToken?: string;
    workspaceId?: string;
    apiKey?: string;
  }
): Promise<{
  ok: boolean;
  status: number;
  needsApiKey?: boolean;
  error?: string;
  playlistId?: string;
  nextPageToken?: string | null;
  items: CfYouTubePlaylistItem[];
}> {
  if (!playlistId) return { ok: false, status: 400, error: 'Missing playlist ID', items: [] };
  const qs = new URLSearchParams();
  qs.set('playlistId', playlistId);
  if (options?.refresh) qs.set('refresh', '1');
  if (options?.pageToken) qs.set('pageToken', options.pageToken);
  if (options?.workspaceId) qs.set('workspaceId', options.workspaceId);

  const headers: Record<string, string> = {};
  if (options?.apiKey?.trim()) {
    headers['X-YouTube-Api-Key'] = options.apiKey.trim();
  }

  const res = await cfRequest<{
    success?: boolean;
    playlistId?: string;
    nextPageToken?: string | null;
    items?: CfYouTubePlaylistItem[];
    needsApiKey?: boolean;
    error?: string;
  }>(
    `/api/youtube/playlist?${qs.toString()}`,
    { method: 'GET', headers },
    { requireAuth: true, timeoutMs: 12000 }
  );

  return {
    ok: res.ok && !!res.data?.items,
    status: res.status,
    needsApiKey: (res.data as any)?.needsApiKey,
    error: res.error || (res.data as any)?.error,
    playlistId: res.data?.playlistId,
    nextPageToken: res.data?.nextPageToken || null,
    items: Array.isArray(res.data?.items) ? res.data!.items : [],
  };
}

export async function cfLookupYouTubeChannel(
  query: string,
  options?: { workspaceId?: string; apiKey?: string }
): Promise<{
  ok: boolean;
  channelId?: string;
  title?: string;
  customUrl?: string;
  uploadsPlaylistId?: string;
  error?: string;
  needsApiKey?: boolean;
}> {
  if (!query.trim()) return { ok: false, error: 'Missing channel handle or ID' };
  const qs = new URLSearchParams();
  qs.set('query', query.trim());
  if (options?.workspaceId) qs.set('workspaceId', options.workspaceId);
  const headers: Record<string, string> = {};
  if (options?.apiKey?.trim()) {
    headers['X-YouTube-Api-Key'] = options.apiKey.trim();
  }
  const res = await cfRequest<{
    success?: boolean;
    channelId?: string;
    title?: string;
    customUrl?: string;
    uploadsPlaylistId?: string;
    error?: string;
    needsApiKey?: boolean;
  }>(
    `/api/youtube/channel-lookup?${qs.toString()}`,
    { method: 'GET', headers },
    { requireAuth: true, timeoutMs: 10000 }
  );
  return {
    ok: res.ok && !!res.data?.channelId,
    channelId: res.data?.channelId,
    title: res.data?.title,
    customUrl: res.data?.customUrl,
    uploadsPlaylistId: res.data?.uploadsPlaylistId,
    error: res.error || res.data?.error,
    needsApiKey: res.data?.needsApiKey,
  };
}

export async function cfGetAppsScriptBridgeStatus(workspaceId?: string): Promise<{
  ok: boolean;
  configured?: boolean;
  hasSecret?: boolean;
  hasWebhookUrl?: boolean;
  recentLogs?: Array<{
    id: string;
    direction: string;
    action: string;
    actorEmail: string | null;
    status: string;
    createdAt: string;
  }>;
  error?: string;
}> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
  const res = await cfRequest<{
    ok?: boolean;
    configured?: boolean;
    hasSecret?: boolean;
    hasWebhookUrl?: boolean;
    recentLogs?: Array<{
      id: string;
      direction: string;
      action: string;
      actorEmail: string | null;
      status: string;
      createdAt: string;
    }>;
    error?: string;
  }>(`/api/admin/apps-script/status${qs}`, { method: 'GET' }, { requireAuth: true, timeoutMs: 8000 });

  return {
    ok: res.ok && Boolean(res.data?.ok),
    configured: res.data?.configured,
    hasSecret: res.data?.hasSecret,
    hasWebhookUrl: res.data?.hasWebhookUrl,
    recentLogs: res.data?.recentLogs || [],
    error: res.data?.error,
  };
}

let lastBatchDirectorySignature = '';

export async function cfSaveBatchDirectory(
  batches: Array<{ id: string; title: string; workspaceId?: string }>,
  workspaceId = 'primary',
  force = false
): Promise<boolean> {
  const normalized = batches
    .filter((b) => b?.id && b?.title && b.title.trim() !== 'Batch')
    .map((b) => ({
      id: String(b.id).trim(),
      title: String(b.title).trim(),
      workspaceId: String(b.workspaceId || workspaceId || 'primary').trim() || 'primary',
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (normalized.length === 0) return false;

  const sig = normalized.map((b) => `${b.workspaceId}:${b.id}=${b.title}`).join('|');
  const storageKey = `elevate_cf_batch_dir_sig_v1_${workspaceId}`;
  if (!force) {
    if (lastBatchDirectorySignature === sig) return true;
    try {
      if (secureStorage.getItem(storageKey) === sig) {
        lastBatchDirectorySignature = sig;
        return true;
      }
    } catch {}
  }

  const res = await cfRequest(
    '/api/admin/catalog/batches/directory',
    {
      method: 'PUT',
      body: JSON.stringify({ workspaceId, batches: normalized }),
    },
    { requireAuth: true }
  );
  if (res.ok) {
    lastBatchDirectorySignature = sig;
    try { secureStorage.setItem(storageKey, sig); } catch {}
  }
  return res.ok;
}

export async function cfPushToAppsScriptBridge(payload: {
  action: string;
  workspaceId?: string;
  testId?: string;
  data: unknown;
}): Promise<{
  ok: boolean;
  needsSetup?: boolean;
  receipt?: Record<string, unknown> | null;
  error?: string;
}> {
  const res = await cfRequest<{
    ok?: boolean;
    needsSetup?: boolean;
    receipt?: Record<string, unknown>;
    error?: string;
  }>(
    '/api/admin/apps-script/push',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { requireAuth: true, timeoutMs: 20000 }
  );

  return {
    ok: res.ok && Boolean(res.data?.ok),
    needsSetup: Boolean(res.data?.needsSetup),
    receipt: res.data?.receipt || null,
    error: res.data?.error || (!res.ok ? `Worker request failed (HTTP ${res.status || 'network'})` : undefined),
  };
}

export interface ElevateAiBatchDigestClient {
  batchId: string;
  title: string;
  enrolledTotal: number;
  enrolledActive: number;
  testsCount: number;
  chaptersCount?: number;
  videosCount?: number;
  totalDurationMinutes?: number;
  pdfNotesCount?: number;
  tests: Array<{ id: string; canonicalId: string; title: string; questionsCount: number }>;
}

export interface ElevateAiDigestResponse {
  ok: boolean;
  hasWorkerGeminiKey?: boolean;
  digest?: {
    workspaceId: string;
    generatedAt: string;
    batches: ElevateAiBatchDigestClient[];
    totalEnrolledStudents: number;
    totalPublishedCatalogTests: number;
    remedialSummary: {
      activeDirectives: number;
      unassignedDirectives: number;
    };
    liveSessionsActive: number;
    liveSessions: Array<{ id: string; title: string; batchIds: string[]; startedAt: string }>;
    appsScriptConfigured: boolean;
    recentBridgeAudits: Array<{ action: string; status: string; createdAt: string }>;
  };
  telemetry?: {
    d1Reads: number;
    kvReads: number;
    doCalls: number;
    digestCacheHit: boolean;
  };
  error?: string;
}

export interface ElevateAiQueryResponse {
  ok: boolean;
  error?: string;
  answer?: {
    reply: string;
    tables: Array<{ title: string; columns: string[]; rows: Array<Array<string | number>> }>;
    charts: Array<{
      title: string;
      type: 'bar' | 'line';
      xKey: string;
      seriesKeys: string[];
      data: Array<Record<string, string | number>>;
    }>;
    proposedActions: Array<{
      type:
        | 'enroll_student'
        | 'revoke_enrollment'
        | 'dispatch_remedial'
        | 'toggle_test_publish'
        | 'reset_device_lock'
        | 'push_to_sheets';
      title: string;
      description: string;
      params: Record<string, unknown>;
    }>;
  };
  digest?: ElevateAiDigestResponse['digest'];
  fetchedCohorts?: Record<string, { testTitle: string; entries: Array<Record<string, unknown>> }>;
  telemetry?: {
    d1Reads: number;
    kvReads: number;
    doCalls: number;
    llmCalls: number;
    promptTokens: number;
    outputTokens: number;
    digestCacheHit: boolean;
    toolsExecuted: string[];
    modelUsed: string;
    latencyMs: number;
  };
}

export async function cfFetchElevateAiDigest(
  workspaceId = 'primary',
  fresh = false
): Promise<ElevateAiDigestResponse> {
  const cacheKey = `elevate_ai_digest_cache_v1_${workspaceId}`;
  if (!fresh) {
    const cached = readLocalTtlCache<ElevateAiDigestResponse>(cacheKey, 120_000);
    if (cached?.ok && cached.digest) {
      return {
        ...cached,
        telemetry: { d1Reads: 0, kvReads: 0, doCalls: 0, digestCacheHit: true },
      };
    }
  }

  const res = await cfRequest<ElevateAiDigestResponse>(
    `/api/admin/elevate-ai/digest?workspaceId=${encodeURIComponent(workspaceId)}&fresh=${fresh ? '1' : '0'}`,
    { method: 'GET' },
    { requireAuth: true, timeoutMs: 15000 }
  );
  if (res.ok && res.data?.ok && res.data.digest) {
    writeLocalTtlCache(cacheKey, res.data);
  }
  return (
    res.data || {
      ok: false,
      error: `Failed to fetch Elevate AI digest (HTTP ${res.status || 'network'})`,
    }
  );
}

export async function cfRunElevateAiQuery(payload: {
  workspaceId: string;
  prompt: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  clientContext?: Record<string, unknown>;
  preloadedCohorts?: Record<string, unknown>;
  modelTier?: 'lite' | 'deep';
  clientGeminiKey?: string;
  freshDigest?: boolean;
}): Promise<ElevateAiQueryResponse> {
  const res = await cfRequest<ElevateAiQueryResponse>(
    '/api/admin/elevate-ai/query',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { requireAuth: true, timeoutMs: 35000 }
  );
  if (res.ok && res.data?.ok && res.data.digest) {
    writeLocalTtlCache(`elevate_ai_digest_cache_v1_${payload.workspaceId || 'primary'}`, {
      ok: true,
      digest: res.data.digest,
    });
  }
  return (
    res.data || {
      ok: false,
      error: `Elevate AI request failed (HTTP ${res.status || 'network'})`,
    }
  );
}



