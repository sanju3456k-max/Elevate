import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { estimateFirestoreDocSize } from './firestoreDocSizeValidator';
import { getGenericItemFromIndexedDB, setGenericItemInIndexedDB } from './indexedDbStorage';
import { isFeatureEnabled } from '../config/featureSwitches';
import {
  cfFetchAnnouncementBucket,
  cfFetchAnnouncementManifest,
  cfSaveAnnouncementBucket,
  cfSaveAnnouncementManifest,
  isCloudflareApiConfigured,
  type AnnouncementBucketMeta,
  type AnnouncementBucketRecord,
  type AnnouncementManifestRecord,
} from './cloudflareApiClient';
import type { Announcement } from '../lms/types';

export const BUCKET_MAX_ITEMS = 20;
export const BUCKET_MAX_BYTES = 400_000; // 400 KB safety ceiling (< 1 MiB Firestore limit)

const IDB_MANIFEST_KEY = 'elevate_ann_manifest_v1';
const idbBucketKey = (bucketId: string) => `elevate_ann_bucket_v1_${bucketId}`;

function getItemTimestamp(ann: Partial<Announcement>): number {
  if (typeof ann.createdAt === 'number' && Number.isFinite(ann.createdAt)) return ann.createdAt;
  if (ann.date) {
    const parsed = new Date(ann.date).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function sanitizeUndefined<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeUndefined) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v !== undefined) out[k] = sanitizeUndefined(v);
  }
  return out as T;
}

export function estimateBucketDocBytes(bucketId: string, items: Announcement[]): number {
  return estimateFirestoreDocSize({
    id: bucketId,
    items,
    count: items.length,
    version: 1,
    sealed: false,
    minTs: 0,
    maxTs: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
}

export function formatBucketId(indexOneBased: number): string {
  return `bucket_${String(Math.max(1, indexOneBased)).padStart(4, '0')}`;
}

export function parseBucketNumber(bucketId: string): number {
  const m = String(bucketId || '').match(/(\d+)$/);
  return m ? parseInt(m[1], 10) : 0;
}

/**
 * Splits a flat announcement list into ordered buckets (oldest bucket_0001 -> newest active bucket),
 * each strictly <= BUCKET_MAX_ITEMS and <= BUCKET_MAX_BYTES.
 */
export function splitAnnouncementsIntoBuckets(
  rawItems: Announcement[],
  deletedIds: string[] = []
): {
  manifest: AnnouncementManifestRecord;
  buckets: AnnouncementBucketRecord[];
} {
  const deletedSet = new Set(deletedIds.map(String));
  const cleanMap = new Map<string, Announcement>();
  for (const item of rawItems) {
    if (!item?.id) continue;
    const id = String(item.id);
    if (deletedSet.has(id)) continue;
    cleanMap.set(id, sanitizeUndefined(item));
  }

  // Sort oldest -> newest so historical buckets stay append-only and immutable once sealed
  const chronological = Array.from(cleanMap.values()).sort(
    (a, b) => getItemTimestamp(a) - getItemTimestamp(b)
  );

  const nowIso = new Date().toISOString();
  const buckets: AnnouncementBucketRecord[] = [];
  const metas: AnnouncementBucketMeta[] = [];

  if (chronological.length === 0) {
    const emptyId = formatBucketId(1);
    const emptyBucket: AnnouncementBucketRecord = {
      id: emptyId,
      items: [],
      count: 0,
      version: 1,
      sealed: false,
      minTs: 0,
      maxTs: 0,
      updatedAt: nowIso,
    };
    buckets.push(emptyBucket);
    metas.push({
      id: emptyId,
      count: 0,
      minTs: 0,
      maxTs: 0,
      version: 1,
      sealed: false,
      approxBytes: estimateBucketDocBytes(emptyId, []),
    });
  } else {
    let currentItems: Announcement[] = [];
    let bucketIdx = 1;

    const flushBucket = (sealed: boolean) => {
      const id = formatBucketId(bucketIdx++);
      // Store newest-first inside each bucket for fast UI prepending
      const newestFirst = [...currentItems].sort((a, b) => getItemTimestamp(b) - getItemTimestamp(a));
      const timestamps = newestFirst.map(getItemTimestamp).filter((t) => t > 0);
      const minTs = timestamps.length > 0 ? Math.min(...timestamps) : 0;
      const maxTs = timestamps.length > 0 ? Math.max(...timestamps) : 0;
      const approxBytes = estimateBucketDocBytes(id, newestFirst);

      buckets.push({
        id,
        items: newestFirst,
        count: newestFirst.length,
        version: 1,
        sealed,
        minTs,
        maxTs,
        updatedAt: nowIso,
      });
      metas.push({
        id,
        count: newestFirst.length,
        minTs,
        maxTs,
        version: 1,
        sealed,
        approxBytes,
      });
      currentItems = [];
    };

    for (const item of chronological) {
      const candidate = [...currentItems, item];
      const wouldExceedCount = candidate.length > BUCKET_MAX_ITEMS;
      const wouldExceedBytes =
        currentItems.length > 0 && estimateBucketDocBytes(formatBucketId(bucketIdx), candidate) > BUCKET_MAX_BYTES;

      if (wouldExceedCount || wouldExceedBytes) {
        flushBucket(true);
      }
      currentItems.push(item);
    }

    if (currentItems.length > 0) {
      flushBucket(false);
    }
  }

  const activeBucketId = buckets[buckets.length - 1].id;
  return {
    manifest: {
      scopeKey: 'global',
      activeBucketId,
      buckets: metas,
      deletedIds: Array.from(deletedSet),
      updatedAt: nowIso,
    },
    buckets,
  };
}

export async function getCachedAnnouncementManifest(): Promise<AnnouncementManifestRecord | null> {
  return getGenericItemFromIndexedDB<AnnouncementManifestRecord>(IDB_MANIFEST_KEY);
}

export async function saveCachedAnnouncementManifest(manifest: AnnouncementManifestRecord): Promise<void> {
  await setGenericItemInIndexedDB(IDB_MANIFEST_KEY, manifest);
}

export async function getCachedAnnouncementBucket(bucketId: string): Promise<AnnouncementBucketRecord | null> {
  if (!bucketId) return null;
  return getGenericItemFromIndexedDB<AnnouncementBucketRecord>(idbBucketKey(bucketId));
}

export async function saveCachedAnnouncementBucket(bucket: AnnouncementBucketRecord): Promise<void> {
  if (!bucket?.id) return;
  await setGenericItemInIndexedDB(idbBucketKey(bucket.id), bucket);
}

async function fetchBucketFromRemote(
  bucketId: string,
  expectedVersion?: number
): Promise<AnnouncementBucketRecord | null> {
  const useCf = isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured();
  if (useCf) {
    const cfBucket = await cfFetchAnnouncementBucket(bucketId, expectedVersion).catch(() => null);
    if (cfBucket && Array.isArray(cfBucket.items)) {
      return cfBucket;
    }
  }

  try {
    const snap = await getDoc(doc(db, 'announcement_buckets', bucketId));
    if (snap.exists()) {
      const data = snap.data() as AnnouncementBucketRecord;
      return {
        id: data.id || bucketId,
        items: Array.isArray(data.items) ? data.items : [],
        count: Number(data.count || (Array.isArray(data.items) ? data.items.length : 0)),
        version: Number(data.version || 1),
        sealed: Boolean(data.sealed),
        minTs: Number(data.minTs || 0),
        maxTs: Number(data.maxTs || 0),
        updatedAt: data.updatedAt || new Date().toISOString(),
      };
    }
  } catch (err) {
    console.warn(`[AnnouncementBuckets] Firestore fetch failed for ${bucketId}:`, err);
  }
  return null;
}

export async function fetchManifestFromRemote(forceRefresh = false): Promise<AnnouncementManifestRecord | null> {
  const useCf = isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured();
  if (useCf) {
    const cfManifest = await cfFetchAnnouncementManifest(forceRefresh).catch(() => null);
    if (cfManifest && Array.isArray(cfManifest.buckets)) {
      return cfManifest;
    }
  }

  try {
    const snap = await getDoc(doc(db, 'master_catalog', 'lms_announcements_manifest'));
    if (snap.exists()) {
      const data = snap.data() as AnnouncementManifestRecord;
      return {
        scopeKey: 'global',
        activeBucketId: data.activeBucketId || '',
        buckets: Array.isArray(data.buckets) ? data.buckets : [],
        deletedIds: Array.isArray(data.deletedIds) ? data.deletedIds : [],
        updatedAt: data.updatedAt || new Date().toISOString(),
      };
    }
  } catch (err) {
    console.warn('[AnnouncementBuckets] Firestore manifest fetch failed:', err);
  }
  return null;
}

/**
 * Cache-first bucket loader: returns IndexedDB copy immediately with 0 network reads
 * unless the manifest reports a newer version for that bucket.
 */
export async function fetchAnnouncementBucketWithCache(
  bucketId: string,
  expectedVersion?: number
): Promise<AnnouncementBucketRecord | null> {
  if (!bucketId) return null;
  const cached = await getCachedAnnouncementBucket(bucketId);
  if (cached && (!expectedVersion || cached.version >= expectedVersion)) {
    return cached;
  }

  const remote = await fetchBucketFromRemote(bucketId, expectedVersion);
  if (remote) {
    await saveCachedAnnouncementBucket(remote);
    return remote;
  }
  return cached;
}

/**
 * Collects all announcements currently available in IndexedDB for the given manifest,
 * starting from the newest bucket backwards.
 */
export async function hydrateFromCachedBuckets(manifest: AnnouncementManifestRecord): Promise<{
  items: Announcement[];
  loadedBucketIds: string[];
}> {
  const deletedSet = new Set((manifest.deletedIds || []).map(String));
  const items: Announcement[] = [];
  const loadedBucketIds: string[] = [];

  // Walk newest -> oldest
  const orderedMetas = [...(manifest.buckets || [])].reverse();
  for (const meta of orderedMetas) {
    const cached = await getCachedAnnouncementBucket(meta.id);
    if (cached && cached.version >= meta.version) {
      loadedBucketIds.push(meta.id);
      for (const item of cached.items as Announcement[]) {
        if (item?.id && !deletedSet.has(String(item.id))) {
          items.push(item);
        }
      }
    }
  }

  return { items, loadedBucketIds };
}

/**
 * Syncs manifest + ensures the latest active bucket is cached in IndexedDB.
 * Older sealed buckets are NOT fetched upfront; they are loaded lazily on scroll.
 */
export async function syncLatestBucketFromManifest(
  manifest: AnnouncementManifestRecord,
  preloadedLatestBucket?: AnnouncementBucketRecord | null
): Promise<{
  manifest: AnnouncementManifestRecord;
  items: Announcement[];
  loadedBucketIds: string[];
}> {
  await saveCachedAnnouncementManifest(manifest);

  if (preloadedLatestBucket?.id) {
    const existing = await getCachedAnnouncementBucket(preloadedLatestBucket.id);
    if (!existing || existing.version < preloadedLatestBucket.version) {
      await saveCachedAnnouncementBucket(preloadedLatestBucket);
    }
  } else if (manifest.activeBucketId) {
    const meta = manifest.buckets.find((b) => b.id === manifest.activeBucketId);
    await fetchAnnouncementBucketWithCache(manifest.activeBucketId, meta?.version);
  }

  const hydrated = await hydrateFromCachedBuckets(manifest);
  return { manifest, ...hydrated };
}

/**
 * Loads the next older uncached bucket (for lazy scrolling) from IndexedDB or remote.
 */
export async function loadNextOlderBucket(
  manifest: AnnouncementManifestRecord,
  alreadyLoadedIds: Set<string>
): Promise<{
  bucketId: string | null;
  items: Announcement[];
  hasMore: boolean;
}> {
  const orderedMetas = [...(manifest.buckets || [])].reverse();
  const nextMeta = orderedMetas.find((m) => !alreadyLoadedIds.has(m.id));
  if (!nextMeta) {
    return { bucketId: null, items: [], hasMore: false };
  }

  const bucket = await fetchAnnouncementBucketWithCache(nextMeta.id, nextMeta.version);
  const deletedSet = new Set((manifest.deletedIds || []).map(String));
  const cleanItems = ((bucket?.items || []) as Announcement[]).filter(
    (item) => item?.id && !deletedSet.has(String(item.id))
  );

  const remaining = orderedMetas.some((m) => m.id !== nextMeta.id && !alreadyLoadedIds.has(m.id));
  return {
    bucketId: nextMeta.id,
    items: cleanItems,
    hasMore: remaining,
  };
}

async function persistBucketAndManifestRemote(
  bucket: AnnouncementBucketRecord,
  manifest: AnnouncementManifestRecord
): Promise<void> {
  await saveCachedAnnouncementBucket(bucket);
  await saveCachedAnnouncementManifest(manifest);

  const useCf = isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured();
  const cfPromise = useCf
    ? cfSaveAnnouncementBucket({
        id: bucket.id,
        items: bucket.items,
        version: bucket.version,
        sealed: bucket.sealed,
        minTs: bucket.minTs,
        maxTs: bucket.maxTs,
        manifest: {
          activeBucketId: manifest.activeBucketId,
          buckets: manifest.buckets,
          deletedIds: manifest.deletedIds,
        },
      }).catch(() => false)
    : Promise.resolve(false);

  const fsBucketPromise = setDoc(
    doc(db, 'announcement_buckets', bucket.id),
    sanitizeUndefined(bucket)
  ).catch((err) => {
    console.warn(`[AnnouncementBuckets] Firestore bucket write failed (${bucket.id}):`, err);
  });

  const fsManifestPromise = setDoc(
    doc(db, 'master_catalog', 'lms_announcements_manifest'),
    sanitizeUndefined(manifest)
  ).catch((err) => {
    console.warn('[AnnouncementBuckets] Firestore manifest write failed:', err);
  });

  await Promise.all([cfPromise, fsBucketPromise, fsManifestPromise]);
}

/**
 * Adds a single new announcement into the active bucket (auto-sealing and rolling over
 * to a new bucket if >= 20 items or >= 400 KB).
 */
export async function addAnnouncementToBuckets(
  newAnn: Announcement,
  fallbackAllItems: Announcement[] = [],
  fallbackDeletedIds: string[] = []
): Promise<AnnouncementManifestRecord> {
  let manifest = (await getCachedAnnouncementManifest()) || (await fetchManifestFromRemote(true));

  if (!manifest || manifest.buckets.length === 0) {
    const split = splitAnnouncementsIntoBuckets([newAnn, ...fallbackAllItems], fallbackDeletedIds);
    await migrateBucketsToRemote(split.manifest, split.buckets);
    return split.manifest;
  }

  const nowIso = new Date().toISOString();
  const activeId = manifest.activeBucketId || manifest.buckets[manifest.buckets.length - 1].id;
  const activeMeta = manifest.buckets.find((b) => b.id === activeId);
  let activeBucket = await fetchAnnouncementBucketWithCache(activeId, activeMeta?.version);

  if (!activeBucket) {
    activeBucket = {
      id: activeId,
      items: [],
      count: 0,
      version: 1,
      sealed: false,
      minTs: 0,
      maxTs: 0,
      updatedAt: nowIso,
    };
  }

  const candidateItems = [sanitizeUndefined(newAnn), ...(activeBucket.items as Announcement[])];
  const exceedsCount = candidateItems.length > BUCKET_MAX_ITEMS;
  const exceedsBytes =
    activeBucket.items.length > 0 && estimateBucketDocBytes(activeId, candidateItems) > BUCKET_MAX_BYTES;

  if (exceedsCount || exceedsBytes) {
    // Seal the previous active bucket first
    const sealedPrev: AnnouncementBucketRecord = {
      ...activeBucket,
      sealed: true,
      version: activeBucket.version + 1,
      updatedAt: nowIso,
    };
    const nextNum = Math.max(...manifest.buckets.map((b) => parseBucketNumber(b.id)), 0) + 1;
    const nextId = formatBucketId(nextNum);
    const ts = getItemTimestamp(newAnn);
    const newActive: AnnouncementBucketRecord = {
      id: nextId,
      items: [sanitizeUndefined(newAnn)],
      count: 1,
      version: 1,
      sealed: false,
      minTs: ts,
      maxTs: ts,
      updatedAt: nowIso,
    };

    const nextBuckets = manifest.buckets.map((b) =>
      b.id === sealedPrev.id ? { ...b, sealed: true, version: sealedPrev.version } : b
    );
    nextBuckets.push({
      id: nextId,
      count: 1,
      minTs: ts,
      maxTs: ts,
      version: 1,
      sealed: false,
      approxBytes: estimateBucketDocBytes(nextId, [newAnn]),
    });

    const nextManifest: AnnouncementManifestRecord = {
      scopeKey: 'global',
      activeBucketId: nextId,
      buckets: nextBuckets,
      deletedIds: manifest.deletedIds || [],
      updatedAt: nowIso,
    };

    await persistBucketAndManifestRemote(sealedPrev, nextManifest);
    await persistBucketAndManifestRemote(newActive, nextManifest);
    return nextManifest;
  }

  const timestamps = candidateItems.map(getItemTimestamp).filter((t) => t > 0);
  const updatedBucket: AnnouncementBucketRecord = {
    ...activeBucket,
    items: candidateItems,
    count: candidateItems.length,
    version: activeBucket.version + 1,
    minTs: timestamps.length > 0 ? Math.min(...timestamps) : 0,
    maxTs: timestamps.length > 0 ? Math.max(...timestamps) : 0,
    updatedAt: nowIso,
  };

  const nextManifest: AnnouncementManifestRecord = {
    ...manifest,
    buckets: manifest.buckets.map((b) =>
      b.id === updatedBucket.id
        ? {
            ...b,
            count: updatedBucket.count,
            version: updatedBucket.version,
            minTs: updatedBucket.minTs,
            maxTs: updatedBucket.maxTs,
            approxBytes: estimateBucketDocBytes(updatedBucket.id, candidateItems),
          }
        : b
    ),
    updatedAt: nowIso,
  };

  await persistBucketAndManifestRemote(updatedBucket, nextManifest);
  return nextManifest;
}

/**
 * Updates an existing announcement inside whichever bucket contains it.
 */
export async function updateAnnouncementInBuckets(
  id: string,
  updatedFields: Partial<Announcement>
): Promise<void> {
  const manifest = (await getCachedAnnouncementManifest()) || (await fetchManifestFromRemote(true));
  if (!manifest) return;

  const nowIso = new Date().toISOString();
  const orderedMetas = [...manifest.buckets].reverse();

  for (const meta of orderedMetas) {
    const bucket = await fetchAnnouncementBucketWithCache(meta.id, meta.version);
    if (!bucket) continue;
    const idx = (bucket.items as Announcement[]).findIndex((a) => a?.id === id);
    if (idx === -1) continue;

    const nextItems = (bucket.items as Announcement[]).map((a) =>
      a?.id === id ? sanitizeUndefined({ ...a, ...updatedFields }) : a
    );
    const updatedBucket: AnnouncementBucketRecord = {
      ...bucket,
      items: nextItems,
      version: bucket.version + 1,
      updatedAt: nowIso,
    };
    const nextManifest: AnnouncementManifestRecord = {
      ...manifest,
      buckets: manifest.buckets.map((b) =>
        b.id === meta.id
          ? {
              ...b,
              version: updatedBucket.version,
              approxBytes: estimateBucketDocBytes(meta.id, nextItems),
            }
          : b
      ),
      updatedAt: nowIso,
    };
    await persistBucketAndManifestRemote(updatedBucket, nextManifest);
    return;
  }
}

/**
 * Deletes an announcement by ID from its bucket and records a tombstone in the manifest.
 */
export async function deleteAnnouncementInBuckets(id: string): Promise<void> {
  const cleanId = String(id || '').trim();
  if (!cleanId) return;

  const manifest = (await getCachedAnnouncementManifest()) || (await fetchManifestFromRemote(true));
  if (!manifest) return;

  const nowIso = new Date().toISOString();
  const nextDeleted = Array.from(new Set([...(manifest.deletedIds || []), cleanId]));
  const orderedMetas = [...manifest.buckets].reverse();

  for (const meta of orderedMetas) {
    const bucket = await fetchAnnouncementBucketWithCache(meta.id, meta.version);
    if (!bucket) continue;
    const exists = (bucket.items as Announcement[]).some((a) => a?.id === cleanId);
    if (!exists) continue;

    const nextItems = (bucket.items as Announcement[]).filter((a) => a?.id !== cleanId);
    const updatedBucket: AnnouncementBucketRecord = {
      ...bucket,
      items: nextItems,
      count: nextItems.length,
      version: bucket.version + 1,
      updatedAt: nowIso,
    };
    const nextManifest: AnnouncementManifestRecord = {
      ...manifest,
      deletedIds: nextDeleted,
      buckets: manifest.buckets.map((b) =>
        b.id === meta.id
          ? {
              ...b,
              count: nextItems.length,
              version: updatedBucket.version,
              approxBytes: estimateBucketDocBytes(meta.id, nextItems),
            }
          : b
      ),
      updatedAt: nowIso,
    };
    await persistBucketAndManifestRemote(updatedBucket, nextManifest);
    return;
  }

  // Item wasn't found in any bucket; still persist tombstone in manifest
  const nextManifest: AnnouncementManifestRecord = {
    ...manifest,
    deletedIds: nextDeleted,
    updatedAt: nowIso,
  };
  await saveCachedAnnouncementManifest(nextManifest);
  const useCf = isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured();
  if (useCf) {
    await cfSaveAnnouncementManifest({
      activeBucketId: nextManifest.activeBucketId,
      buckets: nextManifest.buckets,
      deletedIds: nextManifest.deletedIds,
    }).catch(() => false);
  }
  await setDoc(
    doc(db, 'master_catalog', 'lms_announcements_manifest'),
    sanitizeUndefined(nextManifest)
  ).catch(() => {});
}

export async function migrateBucketsToRemote(
  manifest: AnnouncementManifestRecord,
  buckets: AnnouncementBucketRecord[]
): Promise<void> {
  await saveCachedAnnouncementManifest(manifest);
  for (const bucket of buckets) {
    await persistBucketAndManifestRemote(bucket, manifest);
  }
}
