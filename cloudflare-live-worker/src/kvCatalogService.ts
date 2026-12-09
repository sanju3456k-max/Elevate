export const CATALOG_KV_KEYS = {
  publishedGlobal: "catalog:published:global",
  manifest: (batchId: string) => `catalog:manifest:${batchId}`,
  test: (testId: string) => `catalog:test:${testId}`,
  curriculum: (batchId: string, guestOnly: boolean) =>
    `catalog:curriculum:${batchId}:${guestOnly ? "guest" : "all"}`,
  storefront: (instituteId: string) => `storefront:${instituteId}`,
  announcements: "catalog:announcements:global",
  announcementsManifest: "catalog:announcements:manifest:global",
  announcementBucket: (bucketId: string) => `catalog:announcements:bucket:${bucketId}`,
  bootstrapPublic: "bootstrap:public",
  remedialPool: "remedial:student_pool:v1",
  liveHasActive: (instituteId: string) => `live:has_active:${instituteId || "elevate"}`,
} as const;

// 18 MiB default safe ceiling per KV key (~7 MiB headroom under Cloudflare KV's 25 MiB hard cap)
export const KV_SAFE_VALUE_BYTES = 18 * 1024 * 1024;
const CHUNK_ENVELOPE_OVERHEAD_BYTES = 256;
const BUCKET_HEADER_OVERHEAD_BYTES = 512;

const textEncoder = new TextEncoder();

export function utf8ByteLength(str: string): number {
  return textEncoder.encode(str).length;
}

export interface PublishedGlobalCatalog {
  tests: Record<string, Record<string, unknown>>;
  publishedIds: string[];
  updatedAt: string;
  totalParts?: number;
}

export interface KvStoredManifestRecord {
  batchId: string;
  workspaceId: string;
  catalogRevision: number;
  tests: Record<string, unknown>[];
  updatedAt: string;
  totalParts?: number;
}

interface ChunkEnvelope {
  __kvChunked: true;
  chunkCount: number;
  totalBytes: number;
  updatedAt: string;
}

function isChunkEnvelope(val: unknown): val is ChunkEnvelope {
  return Boolean(
    val &&
      typeof val === "object" &&
      (val as ChunkEnvelope).__kvChunked === true &&
      typeof (val as ChunkEnvelope).chunkCount === "number" &&
      (val as ChunkEnvelope).chunkCount > 0
  );
}

function chunkKey(baseKey: string, chunkIndexOneBased: number): string {
  return `${baseKey}:chunk_${chunkIndexOneBased}`;
}

function partKey(baseKey: string, partNumberOneBased: number): string {
  return partNumberOneBased <= 1 ? baseKey : `${baseKey}:part_${partNumberOneBased}`;
}

/**
 * Splits a string cleanly into chunks each strictly <= maxBytes in UTF-8 byte length.
 */
function sliceUtf8SafeChunks(input: string, maxBytes: number): string[] {
  const safeMax = Math.max(128, maxBytes);
  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    let takeChars = Math.min(safeMax, input.length - cursor);
    let candidate = input.slice(cursor, cursor + takeChars);
    let bytes = utf8ByteLength(candidate);

    while (bytes > safeMax && takeChars > 1) {
      const ratio = safeMax / bytes;
      takeChars = Math.max(1, Math.floor(takeChars * ratio * 0.95));
      candidate = input.slice(cursor, cursor + takeChars);
      bytes = utf8ByteLength(candidate);
    }

    chunks.push(candidate);
    cursor += candidate.length;
  }

  return chunks;
}

/**
 * Packs an ordered list of [entryKey, value] pairs into N size-bounded groups,
 * spilling into a new bucket whenever serialized entries exceed maxBucketBytes.
 */
function packEntriesIntoBuckets<T>(
  entries: Array<[string, T]>,
  maxBucketBytes: number
): Array<Array<[string, T]>> {
  const effectiveMax = Math.max(256, maxBucketBytes - BUCKET_HEADER_OVERHEAD_BYTES);
  const buckets: Array<Array<[string, T]>> = [[]];
  let currentBytes = 2; // "{}" or "[]"

  for (const [k, v] of entries) {
    const entrySize = utf8ByteLength(JSON.stringify(k)) + utf8ByteLength(JSON.stringify(v)) + 4;
    const activeBucket = buckets[buckets.length - 1];

    if (activeBucket.length > 0 && currentBytes + entrySize > effectiveMax) {
      buckets.push([[k, v]]);
      currentBytes = 2 + entrySize;
    } else {
      activeBucket.push([k, v]);
      currentBytes += entrySize;
    }
  }

  return buckets;
}

export interface KvWriteOptions {
  expirationTtlSeconds?: number;
  maxBytesPerKey?: number;
}

export async function kvPutJson(
  kv: KVNamespace | undefined,
  key: string,
  value: unknown,
  optionsOrTtl?: number | KvWriteOptions
): Promise<boolean> {
  if (!kv) return false;
  const opts: KvWriteOptions =
    typeof optionsOrTtl === "number" ? { expirationTtlSeconds: optionsOrTtl } : optionsOrTtl || {};
  const maxBytes = Math.max(512, opts.maxBytesPerKey ?? KV_SAFE_VALUE_BYTES);
  const putOpts =
    opts.expirationTtlSeconds && opts.expirationTtlSeconds >= 60
      ? { expirationTtl: opts.expirationTtlSeconds }
      : undefined;

  try {
    const existingRaw = await kv.get(key, { type: "json" }).catch(() => null);
    const oldChunkCount = isChunkEnvelope(existingRaw) ? existingRaw.chunkCount : 0;

    const serialized = JSON.stringify(value);
    const totalBytes = utf8ByteLength(serialized);

    if (totalBytes <= maxBytes) {
      await kv.put(key, serialized, putOpts);
      if (oldChunkCount > 0) {
        await Promise.all(
          Array.from({ length: oldChunkCount }, (_, idx) =>
            kv.delete(chunkKey(key, idx + 1)).catch(() => {})
          )
        );
      }
      return true;
    }

    const sliceLimit = Math.max(256, maxBytes - CHUNK_ENVELOPE_OVERHEAD_BYTES);
    const chunks = sliceUtf8SafeChunks(serialized, sliceLimit);
    const nowIso = new Date().toISOString();

    await Promise.all(
      chunks.map((chunkStr, idx) => kv.put(chunkKey(key, idx + 1), chunkStr, putOpts))
    );

    const envelope: ChunkEnvelope = {
      __kvChunked: true,
      chunkCount: chunks.length,
      totalBytes,
      updatedAt: nowIso,
    };
    await kv.put(key, JSON.stringify(envelope), putOpts);

    if (oldChunkCount > chunks.length) {
      const cleanup: Promise<void>[] = [];
      for (let i = chunks.length + 1; i <= oldChunkCount; i++) {
        cleanup.push(kv.delete(chunkKey(key, i)).catch(() => {}));
      }
      await Promise.all(cleanup);
    }

    return true;
  } catch {
    return false;
  }
}

export async function kvGetJson<T = unknown>(
  kv: KVNamespace | undefined,
  key: string,
  cacheTtlSeconds = 60
): Promise<T | null> {
  if (!kv) return null;
  try {
    const safeTtl = Math.max(60, Math.round(cacheTtlSeconds));
    const value = await kv.get<unknown>(key, { type: "json", cacheTtl: safeTtl });
    if (value === null || value === undefined) return null;

    if (isChunkEnvelope(value)) {
      const chunkPromises: Promise<string | null>[] = [];
      for (let i = 1; i <= value.chunkCount; i++) {
        chunkPromises.push(kv.get(chunkKey(key, i), { type: "text", cacheTtl: safeTtl }));
      }
      const parts = await Promise.all(chunkPromises);
      if (parts.some((p) => p === null)) {
        return null;
      }
      return JSON.parse(parts.join("")) as T;
    }

    return value as T;
  } catch {
    return null;
  }
}

export async function kvDeleteKey(
  kv: KVNamespace | undefined,
  key: string
): Promise<void> {
  if (!kv) return;
  try {
    const existingRaw = await kv.get<Record<string, unknown>>(key, { type: "json" }).catch(() => null);
    const deletions: Promise<void>[] = [kv.delete(key).catch(() => {})];

    if (isChunkEnvelope(existingRaw)) {
      for (let i = 1; i <= existingRaw.chunkCount; i++) {
        deletions.push(kv.delete(chunkKey(key, i)).catch(() => {}));
      }
    }

    const totalParts = Number(existingRaw?.totalParts || 1);
    if (totalParts > 1) {
      for (let p = 2; p <= totalParts; p++) {
        deletions.push(kv.delete(partKey(key, p)).catch(() => {}));
      }
    }

    await Promise.all(deletions);
  } catch {}
}

/**
 * 3-Tier Edge Read-Through Responder:
 * 1. L1 Workers Edge Cache (caches.default, PoP-local)
 * 2. L2 Workers KV Namespace (global replicated, automatic N-bucket/chunk reassembly)
 * 3. L3 D1 Origin Loader (backfills both L2 KV and L1 Cache via ctx.waitUntil)
 */
export async function serveKvBackedJson(options: {
  cacheKeyUrl: string;
  kv: KVNamespace | undefined;
  kvKey: string;
  edgeMaxAgeSeconds: number;
  kvCacheTtlSeconds?: number;
  corsHeaders: Record<string, string>;
  ctx?: ExecutionContext;
  bypassCache?: boolean;
  kvReader?: () => Promise<unknown | null>;
  kvWriter?: (value: unknown) => Promise<boolean>;
  originLoader: () => Promise<unknown | null>;
}): Promise<Response> {
  const {
    cacheKeyUrl,
    kv,
    kvKey,
    edgeMaxAgeSeconds,
    kvCacheTtlSeconds = 120,
    corsHeaders,
    ctx,
    bypassCache = false,
    kvReader,
    kvWriter,
    originLoader,
  } = options;

  const edgeCache = (caches as unknown as { default: Cache }).default;
  const cacheReq = new Request(cacheKeyUrl, { method: "GET" });

  // L1: Edge Cache hit
  if (!bypassCache) {
    const edgeHit = await edgeCache.match(cacheReq);
    if (edgeHit) {
      const hitHeaders = new Headers(edgeHit.headers);
      Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
      hitHeaders.set("X-Elevate-Cache", "EDGE");
      return new Response(edgeHit.body, { status: edgeHit.status, headers: hitHeaders });
    }
  }

  // L2: Workers KV read (supports chunked blobs and N-bucket collections seamlessly)
  let cacheSource = "KV";
  let data: unknown | null = bypassCache
    ? null
    : kvReader
    ? await kvReader()
    : await kvGetJson(kv, kvKey, kvCacheTtlSeconds);

  // L3: D1 Origin fallback + async KV backfill
  if (data === null) {
    cacheSource = "ORIGIN";
    data = await originLoader();
    if (data === null) {
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Elevate-Cache": "MISS",
          ...corsHeaders,
        },
      });
    }
    const backfill = kvWriter ? kvWriter(data) : kvPutJson(kv, kvKey, data);
    if (ctx) {
      ctx.waitUntil(backfill.catch(() => false));
    } else {
      await backfill.catch(() => false);
    }
  }

  const bodyStr = JSON.stringify(data);
  const edgeRes = new Response(bodyStr, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": bypassCache
        ? "no-store"
        : `public, max-age=${edgeMaxAgeSeconds}, stale-while-revalidate=600`,
      "X-Elevate-Cache": cacheSource,
      ...corsHeaders,
    },
  });

  const edgeWrite = edgeCache.put(cacheReq, edgeRes.clone()).catch(() => {});
  if (ctx) {
    ctx.waitUntil(edgeWrite);
  } else {
    await edgeWrite;
  }

  if (bypassCache) {
    return new Response(bodyStr, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "X-Elevate-Cache": cacheSource,
        ...corsHeaders,
      },
    });
  }

  return edgeRes;
}

/**
 * Writes an N-bucket pointer catalog across `<baseKey>` (part 1 + manifest) and `<baseKey>:part_2..N`.
 * Automatically cleans up orphaned trailing `:part_*` keys if bucket count shrinks.
 */
async function writeBucketedPointerMapToKv(
  kv: KVNamespace | undefined,
  baseKey: string,
  allTestsMap: Record<string, Record<string, unknown>>,
  updatedAt: string,
  maxBytesPerKey = KV_SAFE_VALUE_BYTES
): Promise<PublishedGlobalCatalog> {
  const entries = Object.entries(allTestsMap);
  const buckets = packEntriesIntoBuckets(entries, maxBytesPerKey);
  const totalParts = Math.max(1, buckets.length);
  const allIds = entries.map(([id]) => id);

  if (kv) {
    const prevHead = await kv.get<{ totalParts?: number }>(baseKey, { type: "json" }).catch(() => null);
    const oldTotalParts = Number(prevHead?.totalParts || 1);

    const writes: Promise<void>[] = buckets.map(async (bucketEntries, idx) => {
      const partNum = idx + 1;
      const partObj: Record<string, Record<string, unknown>> = {};
      for (const [k, v] of bucketEntries) {
        partObj[k] = v;
      }
      if (partNum === 1) {
        await kv.put(
          baseKey,
          JSON.stringify({
            tests: partObj,
            publishedIds: totalParts === 1 ? allIds : undefined,
            totalParts,
            updatedAt,
          })
        );
      } else {
        await kv.put(
          partKey(baseKey, partNum),
          JSON.stringify({
            part: partNum,
            tests: partObj,
            updatedAt,
          })
        );
      }
    });

    if (oldTotalParts > totalParts) {
      for (let p = totalParts + 1; p <= oldTotalParts; p++) {
        writes.push(kv.delete(partKey(baseKey, p)).catch(() => {}));
      }
    }

    await Promise.all(writes);
  }

  return {
    tests: allTestsMap,
    publishedIds: allIds,
    updatedAt,
    totalParts,
  };
}

export async function getPublishedCatalogFromKv(
  kv: KVNamespace | undefined
): Promise<PublishedGlobalCatalog | null> {
  if (!kv) return null;
  const head = await kvGetJson<{
    tests?: Record<string, Record<string, unknown>>;
    publishedIds?: string[];
    updatedAt?: string;
    totalParts?: number;
  }>(kv, CATALOG_KV_KEYS.publishedGlobal, 60);

  if (!head || typeof head.tests !== "object") return null;

  const mergedTests: Record<string, Record<string, unknown>> = { ...(head.tests || {}) };
  const totalParts = Math.max(1, Number(head.totalParts || 1));

  if (totalParts > 1) {
    const partPromises: Promise<{ tests?: Record<string, Record<string, unknown>> } | null>[] = [];
    for (let p = 2; p <= totalParts; p++) {
      partPromises.push(
        kvGetJson<{ tests?: Record<string, Record<string, unknown>> }>(
          kv,
          partKey(CATALOG_KV_KEYS.publishedGlobal, p),
          60
        )
      );
    }
    const extraParts = await Promise.all(partPromises);
    for (const partDoc of extraParts) {
      if (partDoc?.tests && typeof partDoc.tests === "object") {
        Object.assign(mergedTests, partDoc.tests);
      }
    }
  }

  return {
    tests: mergedTests,
    publishedIds: Object.keys(mergedTests),
    updatedAt: head.updatedAt || new Date().toISOString(),
    totalParts,
  };
}

export async function upsertPublishedCatalogEntryToKv(
  kv: KVNamespace | undefined,
  params: {
    test: Record<string, unknown>;
    maxBytesPerKey?: number;
  }
): Promise<PublishedGlobalCatalog> {
  const testId = String(params.test.id || "").trim();
  const nowIso = new Date().toISOString();
  const existing = (await getPublishedCatalogFromKv(kv)) || {
    tests: {},
    publishedIds: [],
    updatedAt: nowIso,
  };

  const questions = Array.isArray(params.test.questions) ? params.test.questions : [];
  const questionCount =
    questions.length ||
    Number(params.test.questionCount || params.test.timeLimitMinutes || 50);

  const pointer: Record<string, unknown> = {
    ...params.test,
    questions: [],
    questionCount,
    hasFullPaper: true,
    updatedAt: nowIso,
  };

  const nextTests = {
    ...existing.tests,
    [testId]: pointer,
  };

  const catalog = await writeBucketedPointerMapToKv(
    kv,
    CATALOG_KV_KEYS.publishedGlobal,
    nextTests,
    nowIso,
    params.maxBytesPerKey
  );

  if (questions.length > 0) {
    await kvPutJson(kv, CATALOG_KV_KEYS.test(testId), params.test, {
      maxBytesPerKey: params.maxBytesPerKey,
    });
  }

  return catalog;
}

export async function seedPublishedCatalogToKv(
  kv: KVNamespace | undefined,
  testsList: Record<string, unknown>[],
  maxBytesPerKey = KV_SAFE_VALUE_BYTES
): Promise<PublishedGlobalCatalog> {
  const nowIso = new Date().toISOString();
  const existing = (await getPublishedCatalogFromKv(kv)) || {
    tests: {},
    publishedIds: [],
    updatedAt: nowIso,
  };

  const nextTests = { ...existing.tests };
  const paperWrites: Promise<boolean>[] = [];

  for (const t of testsList.slice(0, 5000)) {
    const testId = String(t?.id || "").trim();
    if (!testId) continue;
    const questions = Array.isArray(t.questions) ? t.questions : [];
    const questionCount =
      questions.length || Number(t.questionCount || t.timeLimitMinutes || 50);
    if (!nextTests[testId]) {
      nextTests[testId] = {
        ...t,
        questions: [],
        questionCount,
        hasFullPaper: true,
      };
    }
    if (questions.length > 0) {
      paperWrites.push(
        kvPutJson(kv, CATALOG_KV_KEYS.test(testId), t, { maxBytesPerKey })
      );
    }
  }

  const [catalog] = await Promise.all([
    writeBucketedPointerMapToKv(
      kv,
      CATALOG_KV_KEYS.publishedGlobal,
      nextTests,
      nowIso,
      maxBytesPerKey
    ),
    ...paperWrites,
  ]);

  return catalog;
}

export async function deletePublishedCatalogEntryFromKv(
  kv: KVNamespace | undefined,
  testId: string,
  maxBytesPerKey = KV_SAFE_VALUE_BYTES
): Promise<PublishedGlobalCatalog> {
  const cleanId = testId.trim();
  const nowIso = new Date().toISOString();
  const existing = (await getPublishedCatalogFromKv(kv)) || {
    tests: {},
    publishedIds: [],
    updatedAt: nowIso,
  };

  const nextTests = { ...existing.tests };
  delete nextTests[cleanId];

  return writeBucketedPointerMapToKv(
    kv,
    CATALOG_KV_KEYS.publishedGlobal,
    nextTests,
    nowIso,
    maxBytesPerKey
  );
}

/**
 * N-bucket Batch Manifest reader/writer (`catalog:manifest:<batchId>` -> `:part_2..N`).
 */
export async function getBatchManifestFromKv(
  kv: KVNamespace | undefined,
  batchId: string
): Promise<KvStoredManifestRecord | null> {
  if (!kv) return null;
  const baseKey = CATALOG_KV_KEYS.manifest(batchId);
  const head = await kvGetJson<{
    batchId?: string;
    workspaceId?: string;
    catalogRevision?: number;
    tests?: Record<string, unknown>[];
    updatedAt?: string;
    totalParts?: number;
  }>(kv, baseKey, 60);

  if (!head || !Array.isArray(head.tests)) return null;

  let mergedTests: Record<string, unknown>[] = [...head.tests];
  const totalParts = Math.max(1, Number(head.totalParts || 1));

  if (totalParts > 1) {
    const partPromises: Promise<{ tests?: Record<string, unknown>[] } | null>[] = [];
    for (let p = 2; p <= totalParts; p++) {
      partPromises.push(kvGetJson<{ tests?: Record<string, unknown>[] }>(kv, partKey(baseKey, p), 60));
    }
    const extra = await Promise.all(partPromises);
    for (const partDoc of extra) {
      if (Array.isArray(partDoc?.tests)) {
        mergedTests = mergedTests.concat(partDoc.tests);
      }
    }
  }

  return {
    batchId: head.batchId || batchId,
    workspaceId: head.workspaceId || "primary",
    catalogRevision: Number(head.catalogRevision || 1),
    tests: mergedTests,
    updatedAt: head.updatedAt || new Date().toISOString(),
    totalParts,
  };
}

export async function putBatchManifestToKv(
  kv: KVNamespace | undefined,
  manifest: KvStoredManifestRecord,
  maxBytesPerKey = KV_SAFE_VALUE_BYTES
): Promise<boolean> {
  if (!kv) return false;
  try {
    const baseKey = CATALOG_KV_KEYS.manifest(manifest.batchId);
    const prevHead = await kv.get<{ totalParts?: number }>(baseKey, { type: "json" }).catch(() => null);
    const oldTotalParts = Number(prevHead?.totalParts || 1);

    const indexed: Array<[string, Record<string, unknown>]> = (manifest.tests || []).map((t, i) => [
      String(t?.id || t?.testId || i),
      t,
    ]);
    const buckets = packEntriesIntoBuckets(indexed, maxBytesPerKey);
    const totalParts = Math.max(1, buckets.length);

    const writes: Promise<void>[] = buckets.map(async (bucketEntries, idx) => {
      const partNum = idx + 1;
      const partList = bucketEntries.map(([, v]) => v);
      if (partNum === 1) {
        await kv.put(
          baseKey,
          JSON.stringify({
            batchId: manifest.batchId,
            workspaceId: manifest.workspaceId,
            catalogRevision: manifest.catalogRevision,
            tests: partList,
            totalParts,
            updatedAt: manifest.updatedAt,
          })
        );
      } else {
        await kv.put(
          partKey(baseKey, partNum),
          JSON.stringify({
            part: partNum,
            tests: partList,
            updatedAt: manifest.updatedAt,
          })
        );
      }
    });

    if (oldTotalParts > totalParts) {
      for (let p = totalParts + 1; p <= oldTotalParts; p++) {
        writes.push(kv.delete(partKey(baseKey, p)).catch(() => {}));
      }
    }

    await Promise.all(writes);
    return true;
  } catch {
    return false;
  }
}
