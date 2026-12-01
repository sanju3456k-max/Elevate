import { getAuth } from 'firebase/auth';
import { getLiveApiBaseUrl } from '../lms/liveApiConfig';

export function isCloudflareApiConfigured(): boolean {
  return Boolean(getLiveApiBaseUrl());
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

export async function cfListStudentDirectives(
  batchIds: string[],
  guestId?: string
): Promise<{
  directives: any[];
  deletedIds: string[];
  purgedBeforeByScope: Record<string, string>;
} | null> {
  const qs = new URLSearchParams();
  if (batchIds.length > 0) qs.set('batchIds', batchIds.join(','));
  if (guestId) qs.set('guestId', guestId);
  const q = qs.toString();
  const res = await cfRequest<{
    directives: any[];
    deletedIds: string[];
    purgedBeforeByScope: Record<string, string>;
  }>(`/api/remedial/student${q ? `?${q}` : ''}`, { method: 'GET' }, { includeAuthIfAvailable: true });
  return res.ok && res.data ? res.data : null;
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

export async function cfGetMyEnrollments(phone?: string): Promise<{
  batchIds: string[];
  enrollments: any[];
} | null> {
  const qs = phone ? `?phone=${encodeURIComponent(phone)}` : '';
  const res = await cfRequest<{ batchIds: string[]; enrollments: any[] }>(
    `/api/enrollments/me${qs}`,
    { method: 'GET' },
    { requireAuth: true }
  );
  return res.ok && res.data ? res.data : null;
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

export async function cfFetchBatchManifest(batchId: string): Promise<{
  batchId: string;
  workspaceId: string;
  catalogRevision: number;
  tests: any[];
  updatedAt: string;
} | null> {
  if (!batchId) return null;
  const res = await cfRequest<{
    batchId: string;
    workspaceId: string;
    catalogRevision: number;
    tests: any[];
    updatedAt: string;
  }>(
    `/api/catalog/batches/${encodeURIComponent(batchId)}/manifest`,
    { method: 'GET' },
    { includeAuthIfAvailable: false }
  );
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
  return res.ok;
}

export async function cfFetchCatalogTest<T = any>(testId: string): Promise<T | null> {
  if (!testId) return null;
  const res = await cfRequest<T>(
    `/api/catalog/tests/${encodeURIComponent(testId)}`,
    { method: 'GET' },
    { includeAuthIfAvailable: false, timeoutMs: 8000 }
  );
  return res.ok && res.data ? res.data : null;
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

export async function cfFetchStorefrontOverride<T = any>(instituteId: string): Promise<T | null> {
  if (!instituteId) return null;
  const res = await cfRequest<T>(
    `/api/storefront/${encodeURIComponent(instituteId)}`,
    { method: 'GET' },
    { includeAuthIfAvailable: false }
  );
  return res.ok && res.data ? res.data : null;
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
  return res.ok;
}

