import type { BridgeD1Database } from "./appsScriptBridge";
import { getGoogleOAuthToken, type ServiceAccountJson } from "./pushService";

const TEST_CHUNK_CHARS = 700_000;

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface StoredManifestRecord {
  batchId: string;
  workspaceId: string;
  catalogRevision: number;
  tests: Record<string, unknown>[];
  updatedAt: string;
}

export async function getBatchManifestFromD1(
  db: D1Database,
  batchId: string
): Promise<StoredManifestRecord | null> {
  const row = await db
    .prepare(
      `SELECT batch_id, workspace_id, catalog_revision, tests_json, updated_at
       FROM batch_manifests
       WHERE batch_id = ?
       LIMIT 1`
    )
    .bind(batchId)
    .first<{
      batch_id: string;
      workspace_id: string;
      catalog_revision: number;
      tests_json: string;
      updated_at: string;
    }>();

  if (!row) return null;
  const tests = safeJsonParse<Record<string, unknown>[]>(row.tests_json, []);
  return {
    batchId: row.batch_id,
    workspaceId: row.workspace_id,
    catalogRevision: Number(row.catalog_revision || 1),
    tests: Array.isArray(tests) ? tests : [],
    updatedAt: row.updated_at,
  };
}

export async function upsertBatchManifestToD1(
  db: D1Database,
  params: {
    batchId: string;
    workspaceId?: string;
    tests: Record<string, unknown>[];
    catalogRevision?: number;
  }
): Promise<StoredManifestRecord> {
  const nowIso = new Date().toISOString();
  const cleanBatchId = params.batchId.trim().slice(0, 128);
  const cleanWorkspaceId = (params.workspaceId || "primary").trim().slice(0, 128) || "primary";
  const tests = Array.isArray(params.tests) ? params.tests : [];

  const existing = await getBatchManifestFromD1(db, cleanBatchId);
  const nextRevision =
    typeof params.catalogRevision === "number" && params.catalogRevision > 0
      ? params.catalogRevision
      : (existing?.catalogRevision || 0) + 1;

  await db
    .prepare(
      `INSERT INTO batch_manifests (batch_id, workspace_id, catalog_revision, tests_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(batch_id) DO UPDATE SET
         workspace_id = excluded.workspace_id,
         catalog_revision = excluded.catalog_revision,
         tests_json = excluded.tests_json,
         updated_at = excluded.updated_at`
    )
    .bind(cleanBatchId, cleanWorkspaceId, nextRevision, JSON.stringify(tests), nowIso)
    .run();

  return {
    batchId: cleanBatchId,
    workspaceId: cleanWorkspaceId,
    catalogRevision: nextRevision,
    tests,
    updatedAt: nowIso,
  };
}

export async function getCatalogTestFromD1(
  db: D1Database,
  testId: string
): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT chunk_count, payload_json
       FROM batch_tests
       WHERE test_id = ?
       LIMIT 1`
    )
    .bind(testId)
    .first<{ chunk_count: number; payload_json: string }>();

  if (!row) return null;

  if (row.chunk_count > 0) {
    const chunkRows = await db
      .prepare(
        `SELECT chunk_data
         FROM batch_test_chunks
         WHERE test_id = ?
         ORDER BY chunk_index ASC`
      )
      .bind(testId)
      .all<{ chunk_data: string }>();
    const combined = (chunkRows.results || []).map((c) => c.chunk_data).join("");
    return safeJsonParse<Record<string, unknown> | null>(combined, null);
  }

  return safeJsonParse<Record<string, unknown> | null>(row.payload_json, null);
}

export async function upsertCatalogTestToD1(
  db: D1Database,
  params: {
    batchId?: string;
    workspaceId?: string;
    test: Record<string, unknown>;
    card?: Record<string, unknown>;
  }
): Promise<{ testId: string; chunkCount: number; updatedAt: string }> {
  const nowIso = new Date().toISOString();
  const cleanTestId = String(params.test.id || "").trim().slice(0, 180);
  const cleanBatchId = String(params.batchId || params.test.batchId || "").trim().slice(0, 128);
  const cleanWorkspaceId = String(params.workspaceId || "primary").trim().slice(0, 128) || "primary";

  const serialized = JSON.stringify({ ...params.test, id: cleanTestId, updatedAt: params.test.updatedAt || nowIso });
  const needsChunking = serialized.length > TEST_CHUNK_CHARS;
  const chunkCount = needsChunking ? Math.ceil(serialized.length / TEST_CHUNK_CHARS) : 0;

  await db.prepare("DELETE FROM batch_test_chunks WHERE test_id = ?").bind(cleanTestId).run();

  if (needsChunking) {
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const slice = serialized.slice(i * TEST_CHUNK_CHARS, (i + 1) * TEST_CHUNK_CHARS);
      stmts.push(
        db
          .prepare("INSERT INTO batch_test_chunks (test_id, chunk_index, chunk_data) VALUES (?, ?, ?)")
          .bind(cleanTestId, i, slice)
      );
    }
    if (stmts.length > 0) {
      await db.batch(stmts);
    }
  }

  await db
    .prepare(
      `INSERT INTO batch_tests (test_id, batch_id, workspace_id, chunk_count, updated_at, payload_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(test_id) DO UPDATE SET
         batch_id = CASE WHEN excluded.batch_id != '' THEN excluded.batch_id ELSE batch_tests.batch_id END,
         workspace_id = excluded.workspace_id,
         chunk_count = excluded.chunk_count,
         updated_at = excluded.updated_at,
         payload_json = excluded.payload_json`
    )
    .bind(cleanTestId, cleanBatchId, cleanWorkspaceId, chunkCount, nowIso, needsChunking ? "" : serialized)
    .run();

  if (cleanBatchId && params.card) {
    const existing = await getBatchManifestFromD1(db, cleanBatchId);
    const currentTests = existing?.tests || [];
    const filtered = currentTests.filter(
      (c) => String(c.id || "") !== cleanTestId && String(c.testId || "") !== cleanTestId
    );
    filtered.push({ ...params.card, id: cleanTestId, testId: cleanTestId, batchId: cleanBatchId });
    await upsertBatchManifestToD1(db, {
      batchId: cleanBatchId,
      workspaceId: cleanWorkspaceId,
      tests: filtered,
    });
  }

  return { testId: cleanTestId, chunkCount, updatedAt: nowIso };
}

export async function deleteCatalogTestFromD1(
  db: D1Database,
  testId: string,
  batchId?: string
): Promise<{ ok: boolean }> {
  const cleanTestId = testId.trim().slice(0, 180);
  const cleanBatchId = (batchId || "").trim().slice(0, 128);

  await db.batch([
    db.prepare("DELETE FROM batch_test_chunks WHERE test_id = ?").bind(cleanTestId),
    db.prepare("DELETE FROM batch_tests WHERE test_id = ?").bind(cleanTestId),
  ]);

  if (cleanBatchId) {
    const existing = await getBatchManifestFromD1(db, cleanBatchId);
    if (existing) {
      const filtered = existing.tests.filter(
        (c) => String(c.id || "") !== cleanTestId && String(c.testId || "") !== cleanTestId
      );
      await upsertBatchManifestToD1(db, {
        batchId: cleanBatchId,
        workspaceId: existing.workspaceId,
        tests: filtered,
      });
    }
  }

  return { ok: true };
}

export interface StoredStorefrontRecord {
  id: string;
  appName: string;
  apkVersion: string;
  storePage: Record<string, unknown>;
  updatedAt: string;
  updatedBy: string;
}

export async function getStorefrontOverrideFromD1(
  db: D1Database,
  instituteId: string
): Promise<StoredStorefrontRecord | null> {
  const row = await db
    .prepare(
      `SELECT institute_id, app_name, apk_version, store_page_json, updated_at, updated_by
       FROM storefront_overrides
       WHERE institute_id = ?
       LIMIT 1`
    )
    .bind(instituteId)
    .first<{
      institute_id: string;
      app_name: string;
      apk_version: string;
      store_page_json: string;
      updated_at: string;
      updated_by: string;
    }>();

  if (!row) return null;
  return {
    id: row.institute_id,
    appName: row.app_name,
    apkVersion: row.apk_version,
    storePage: safeJsonParse<Record<string, unknown>>(row.store_page_json, {}),
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

export async function upsertStorefrontOverrideToD1(
  db: D1Database,
  payload: {
    id: string;
    appName?: string;
    apkVersion?: string;
    storePage?: Record<string, unknown>;
    updatedBy?: string;
  }
): Promise<StoredStorefrontRecord> {
  const nowIso = new Date().toISOString();
  const cleanId = payload.id.trim().slice(0, 128);
  const appName = String(payload.appName || "").trim().slice(0, 120);
  const apkVersion = String(payload.apkVersion || "").trim().slice(0, 64);
  const storePage = payload.storePage && typeof payload.storePage === "object" ? payload.storePage : {};
  const updatedBy = String(payload.updatedBy || "").trim().slice(0, 254);

  await db
    .prepare(
      `INSERT INTO storefront_overrides (institute_id, app_name, apk_version, store_page_json, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(institute_id) DO UPDATE SET
         app_name = excluded.app_name,
         apk_version = excluded.apk_version,
         store_page_json = excluded.store_page_json,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    )
    .bind(cleanId, appName, apkVersion, JSON.stringify(storePage), nowIso, updatedBy)
    .run();

  return {
    id: cleanId,
    appName,
    apkVersion,
    storePage,
    updatedAt: nowIso,
    updatedBy,
  };
}

export interface StoredAnnouncementsRecord {
  list: Record<string, unknown>[];
  deletedIds: string[];
  updatedAt: string;
}

export async function getAnnouncementsFromD1(
  db: D1Database,
  scopeKey = "global"
): Promise<StoredAnnouncementsRecord | null> {
  const row = await db
    .prepare(
      `SELECT list_json, deleted_ids_json, updated_at
       FROM lms_announcements
       WHERE scope_key = ?
       LIMIT 1`
    )
    .bind(scopeKey)
    .first<{ list_json: string; deleted_ids_json: string; updated_at: string }>();

  if (!row) return null;
  const list = safeJsonParse<Record<string, unknown>[]>(row.list_json, []);
  const deletedIds = safeJsonParse<string[]>(row.deleted_ids_json, []);
  return {
    list: Array.isArray(list) ? list : [],
    deletedIds: Array.isArray(deletedIds) ? deletedIds : [],
    updatedAt: row.updated_at,
  };
}

export async function upsertAnnouncementsToD1(
  db: D1Database,
  params: {
    scopeKey?: string;
    list: Record<string, unknown>[];
    deletedIds?: string[];
  }
): Promise<StoredAnnouncementsRecord> {
  const nowIso = new Date().toISOString();
  const scopeKey = (params.scopeKey || "global").trim().slice(0, 128) || "global";
  const existing = await getAnnouncementsFromD1(db, scopeKey);

  const mergedDeleted = Array.from(
    new Set([...(existing?.deletedIds || []), ...(Array.isArray(params.deletedIds) ? params.deletedIds : [])])
  ).map((id) => String(id).trim()).filter(Boolean);

  const deletedSet = new Set(mergedDeleted);
  const cleanList = (Array.isArray(params.list) ? params.list : []).filter(
    (item) => item && typeof item === "object" && !deletedSet.has(String(item.id || "").trim())
  );

  await db
    .prepare(
      `INSERT INTO lms_announcements (scope_key, list_json, deleted_ids_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         list_json = excluded.list_json,
         deleted_ids_json = excluded.deleted_ids_json,
         updated_at = excluded.updated_at`
    )
    .bind(scopeKey, JSON.stringify(cleanList), JSON.stringify(mergedDeleted), nowIso)
    .run();

  return {
    list: cleanList,
    deletedIds: mergedDeleted,
    updatedAt: nowIso,
  };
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

export interface StoredAnnouncementManifest {
  scopeKey: string;
  activeBucketId: string;
  buckets: AnnouncementBucketMeta[];
  deletedIds: string[];
  updatedAt: string;
}

export interface StoredAnnouncementBucket {
  id: string;
  scopeKey: string;
  items: Record<string, unknown>[];
  count: number;
  version: number;
  sealed: boolean;
  minTs: number;
  maxTs: number;
  updatedAt: string;
}

let announcementBucketTablesEnsured = false;

async function ensureAnnouncementBucketTables(db: D1Database): Promise<void> {
  if (announcementBucketTablesEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS lms_announcements_manifest (
         scope_key TEXT PRIMARY KEY,
         active_bucket_id TEXT NOT NULL,
         buckets_json TEXT NOT NULL,
         deleted_ids_json TEXT NOT NULL,
         updated_at TEXT NOT NULL
       )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS lms_announcement_buckets (
         bucket_id TEXT PRIMARY KEY,
         scope_key TEXT NOT NULL,
         items_json TEXT NOT NULL,
         item_count INTEGER NOT NULL,
         version INTEGER NOT NULL,
         sealed INTEGER NOT NULL,
         min_ts INTEGER NOT NULL,
         max_ts INTEGER NOT NULL,
         updated_at TEXT NOT NULL
       )`
    )
    .run();
  announcementBucketTablesEnsured = true;
}

export async function getAnnouncementManifestFromD1(
  db: D1Database,
  scopeKey = "global"
): Promise<StoredAnnouncementManifest | null> {
  await ensureAnnouncementBucketTables(db);
  const row = await db
    .prepare(
      `SELECT scope_key, active_bucket_id, buckets_json, deleted_ids_json, updated_at
       FROM lms_announcements_manifest
       WHERE scope_key = ?
       LIMIT 1`
    )
    .bind(scopeKey)
    .first<{
      scope_key: string;
      active_bucket_id: string;
      buckets_json: string;
      deleted_ids_json: string;
      updated_at: string;
    }>();
  if (!row) return null;
  const buckets = safeJsonParse<AnnouncementBucketMeta[]>(row.buckets_json, []);
  const deletedIds = safeJsonParse<string[]>(row.deleted_ids_json, []);
  return {
    scopeKey: row.scope_key,
    activeBucketId: row.active_bucket_id,
    buckets: Array.isArray(buckets) ? buckets : [],
    deletedIds: Array.isArray(deletedIds) ? deletedIds : [],
    updatedAt: row.updated_at,
  };
}

export async function upsertAnnouncementManifestToD1(
  db: D1Database,
  params: {
    scopeKey?: string;
    activeBucketId: string;
    buckets: AnnouncementBucketMeta[];
    deletedIds?: string[];
  }
): Promise<StoredAnnouncementManifest> {
  await ensureAnnouncementBucketTables(db);
  const nowIso = new Date().toISOString();
  const scopeKey = (params.scopeKey || "global").trim().slice(0, 128) || "global";
  const existing = await getAnnouncementManifestFromD1(db, scopeKey);
  const mergedDeleted = Array.from(
    new Set([...(existing?.deletedIds || []), ...(Array.isArray(params.deletedIds) ? params.deletedIds : [])])
  )
    .map((id) => String(id).trim())
    .filter(Boolean);
  const cleanBuckets = Array.isArray(params.buckets) ? params.buckets : [];
  const activeBucketId = String(params.activeBucketId || cleanBuckets[0]?.id || "bucket_0001").trim();

  await db
    .prepare(
      `INSERT INTO lms_announcements_manifest (scope_key, active_bucket_id, buckets_json, deleted_ids_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         active_bucket_id = excluded.active_bucket_id,
         buckets_json = excluded.buckets_json,
         deleted_ids_json = excluded.deleted_ids_json,
         updated_at = excluded.updated_at`
    )
    .bind(scopeKey, activeBucketId, JSON.stringify(cleanBuckets), JSON.stringify(mergedDeleted), nowIso)
    .run();

  return {
    scopeKey,
    activeBucketId,
    buckets: cleanBuckets,
    deletedIds: mergedDeleted,
    updatedAt: nowIso,
  };
}

export async function getAnnouncementBucketFromD1(
  db: D1Database,
  bucketId: string,
  scopeKey = "global"
): Promise<StoredAnnouncementBucket | null> {
  await ensureAnnouncementBucketTables(db);
  const cleanBucketId = String(bucketId || "").trim().slice(0, 128);
  if (!cleanBucketId) return null;
  const row = await db
    .prepare(
      `SELECT bucket_id, scope_key, items_json, item_count, version, sealed, min_ts, max_ts, updated_at
       FROM lms_announcement_buckets
       WHERE bucket_id = ? AND scope_key = ?
       LIMIT 1`
    )
    .bind(cleanBucketId, scopeKey)
    .first<{
      bucket_id: string;
      scope_key: string;
      items_json: string;
      item_count: number;
      version: number;
      sealed: number;
      min_ts: number;
      max_ts: number;
      updated_at: string;
    }>();
  if (!row) return null;
  const items = safeJsonParse<Record<string, unknown>[]>(row.items_json, []);
  return {
    id: row.bucket_id,
    scopeKey: row.scope_key,
    items: Array.isArray(items) ? items : [],
    count: Number(row.item_count || 0),
    version: Number(row.version || 1),
    sealed: Boolean(row.sealed),
    minTs: Number(row.min_ts || 0),
    maxTs: Number(row.max_ts || 0),
    updatedAt: row.updated_at,
  };
}

export async function upsertAnnouncementBucketToD1(
  db: D1Database,
  params: {
    id: string;
    scopeKey?: string;
    items: Record<string, unknown>[];
    version?: number;
    sealed?: boolean;
    minTs?: number;
    maxTs?: number;
  }
): Promise<StoredAnnouncementBucket> {
  await ensureAnnouncementBucketTables(db);
  const nowIso = new Date().toISOString();
  const cleanBucketId = String(params.id || "").trim().slice(0, 128);
  const scopeKey = (params.scopeKey || "global").trim().slice(0, 128) || "global";
  const items = Array.isArray(params.items) ? params.items : [];
  const version = typeof params.version === "number" && params.version > 0 ? Math.floor(params.version) : 1;
  const sealed = Boolean(params.sealed);
  const minTs = Number(params.minTs || 0);
  const maxTs = Number(params.maxTs || 0);

  await db
    .prepare(
      `INSERT INTO lms_announcement_buckets (bucket_id, scope_key, items_json, item_count, version, sealed, min_ts, max_ts, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(bucket_id) DO UPDATE SET
         scope_key = excluded.scope_key,
         items_json = excluded.items_json,
         item_count = excluded.item_count,
         version = excluded.version,
         sealed = excluded.sealed,
         min_ts = excluded.min_ts,
         max_ts = excluded.max_ts,
         updated_at = excluded.updated_at`
    )
    .bind(
      cleanBucketId,
      scopeKey,
      JSON.stringify(items),
      items.length,
      version,
      sealed ? 1 : 0,
      minTs,
      maxTs,
      nowIso
    )
    .run();

  return {
    id: cleanBucketId,
    scopeKey,
    items,
    count: items.length,
    version,
    sealed,
    minTs,
    maxTs,
    updatedAt: nowIso,
  };
}

export interface StoredPublicConfigRecord {
  guestPolicy?: { globalGuestAccessMode?: string; updatedAt?: string };
  securityConfig?: Record<string, unknown>;
  studentFeatureAccess?: Record<string, unknown>;
  catalogMetaUpdatedAt?: string;
  updatedAt: string;
}

export async function getPublicConfigFromD1(
  db: D1Database,
  scopeKey = "global"
): Promise<StoredPublicConfigRecord | null> {
  try {
    const row = await db
      .prepare(
        `SELECT payload_json, updated_at
         FROM public_config
         WHERE scope_key = ?
         LIMIT 1`
      )
      .bind(scopeKey)
      .first<{ payload_json: string; updated_at: string }>();
    if (!row) return null;
    const payload = safeJsonParse<StoredPublicConfigRecord>(row.payload_json, { updatedAt: row.updated_at });
    return { ...payload, updatedAt: row.updated_at || payload.updatedAt };
  } catch {
    return null;
  }
}

export async function upsertPublicConfigToD1(
  db: D1Database,
  params: {
    scopeKey?: string;
    guestPolicy?: { globalGuestAccessMode?: string; updatedAt?: string };
    securityConfig?: Record<string, unknown>;
    studentFeatureAccess?: Record<string, unknown>;
    catalogMetaUpdatedAt?: string;
  }
): Promise<StoredPublicConfigRecord> {
  const nowIso = new Date().toISOString();
  const scopeKey = (params.scopeKey || "global").trim().slice(0, 128) || "global";
  const existing = (await getPublicConfigFromD1(db, scopeKey)) || { updatedAt: nowIso };
  const merged: StoredPublicConfigRecord = {
    ...existing,
    ...(params.guestPolicy ? { guestPolicy: params.guestPolicy } : {}),
    ...(params.securityConfig ? { securityConfig: params.securityConfig } : {}),
    ...(params.studentFeatureAccess ? { studentFeatureAccess: params.studentFeatureAccess } : {}),
    ...(params.catalogMetaUpdatedAt ? { catalogMetaUpdatedAt: params.catalogMetaUpdatedAt } : {}),
    updatedAt: nowIso,
  };

  await db
    .prepare(
      `INSERT INTO public_config (scope_key, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`
    )
    .bind(scopeKey, JSON.stringify(merged), nowIso)
    .run();

  return merged;
}

export interface StoredBatchCurriculumRecord {
  batchId: string;
  workspaceId: string;
  curriculumRevision: number;
  chapters: Record<string, unknown>[];
  lectures: Record<string, unknown>[];
  updatedAt: string;
}

export async function getBatchCurriculumFromD1(
  db: D1Database,
  batchId: string,
  guestOnly = false
): Promise<StoredBatchCurriculumRecord | null> {
  try {
    const row = await db
      .prepare(
        `SELECT batch_id, workspace_id, curriculum_revision, chapters_json, lectures_json, updated_at
         FROM batch_curriculum
         WHERE batch_id = ?
         LIMIT 1`
      )
      .bind(batchId)
      .first<{
        batch_id: string;
        workspace_id: string;
        curriculum_revision: number;
        chapters_json: string;
        lectures_json: string;
        updated_at: string;
      }>();

    if (!row) return null;
    const rawChapters = safeJsonParse<Record<string, unknown>[]>(row.chapters_json, []);
    const rawLectures = safeJsonParse<Record<string, unknown>[]>(row.lectures_json, []);

    const chapters = guestOnly
      ? (Array.isArray(rawChapters) ? rawChapters : []).map((ch) => {
          const notes = Array.isArray(ch?.pdfNotes) ? ch.pdfNotes : [];
          return {
            ...ch,
            pdfNotes: notes.map((n: any) =>
              n?.isFreePreview
                ? n
                : {
                    id: n?.id,
                    title: n?.title || "Study Notes",
                    order: n?.order,
                    isFreePreview: false,
                    isLockedPreview: true,
                    pdfUrl: "",
                    driveFileId: "",
                  }
            ),
          };
        })
      : Array.isArray(rawChapters)
      ? rawChapters
      : [];

    const resolveGuestSafeThumbnailUrl = (lec: any): string => {
      const rawThumb = String(lec?.thumbnailUrl || "").trim();
      const isYtCdn = rawThumb.includes("i.ytimg.com") || rawThumb.includes("img.youtube.com");
      const isWorkerProxy = rawThumb.includes("/api/live/") || rawThumb.includes("/api/catalog/");
      if (
        rawThumb &&
        rawThumb !== "/assets/default-course-banner.png" &&
        !isYtCdn &&
        !isWorkerProxy
      ) {
        return rawThumb;
      }
      const lecId = String(lec?.id || "").trim();
      if (lecId && (lec?.encryptedVideoId || isYtCdn || isWorkerProxy)) {
        return `/api/catalog/batches/${encodeURIComponent(row.batch_id)}/lectures/${encodeURIComponent(lecId)}/thumb`;
      }
      return "";
    };

    const lectures = guestOnly
      ? (Array.isArray(rawLectures) ? rawLectures : []).map((l: any) =>
          l?.isFreePreview
            ? l
            : {
                id: l?.id,
                batchId: l?.batchId,
                chapterId: l?.chapterId,
                title: l?.title || "Video Lecture",
                durationMinutes: l?.durationMinutes,
                durationSeconds: l?.durationSeconds,
                order: l?.order,
                isFreePreview: false,
                isLockedPreview: true,
                thumbnailUrl: resolveGuestSafeThumbnailUrl(l),
                encryptedVideoId: "",
                rawVideoId: "",
                videoUrl: "",
                pdfNotes: Array.isArray(l?.pdfNotes)
                  ? l.pdfNotes.map((n: any) => ({
                      id: n?.id,
                      title: n?.title || "Notes",
                      isFreePreview: false,
                      isLockedPreview: true,
                      pdfUrl: "",
                    }))
                  : [],
              }
        )
      : Array.isArray(rawLectures)
      ? rawLectures
      : [];

    return {
      batchId: row.batch_id,
      workspaceId: row.workspace_id,
      curriculumRevision: Number(row.curriculum_revision || 1),
      chapters,
      lectures,
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

export async function upsertBatchCurriculumToD1(
  db: D1Database,
  params: {
    batchId: string;
    workspaceId?: string;
    chapters: Record<string, unknown>[];
    lectures: Record<string, unknown>[];
    curriculumRevision?: number;
  }
): Promise<StoredBatchCurriculumRecord> {
  const nowIso = new Date().toISOString();
  const cleanBatchId = params.batchId.trim().slice(0, 128);
  const cleanWorkspaceId = (params.workspaceId || "primary").trim().slice(0, 128) || "primary";
  const existing = await getBatchCurriculumFromD1(db, cleanBatchId, false);
  const nextRevision =
    typeof params.curriculumRevision === "number" && params.curriculumRevision > 0
      ? params.curriculumRevision
      : (existing?.curriculumRevision || 0) + 1;

  const chapters = Array.isArray(params.chapters) ? params.chapters : [];
  const lectures = Array.isArray(params.lectures) ? params.lectures : [];

  await db
    .prepare(
      `INSERT INTO batch_curriculum (batch_id, workspace_id, curriculum_revision, chapters_json, lectures_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(batch_id) DO UPDATE SET
         workspace_id = excluded.workspace_id,
         curriculum_revision = excluded.curriculum_revision,
         chapters_json = excluded.chapters_json,
         lectures_json = excluded.lectures_json,
         updated_at = excluded.updated_at`
    )
    .bind(
      cleanBatchId,
      cleanWorkspaceId,
      nextRevision,
      JSON.stringify(chapters),
      JSON.stringify(lectures),
      nowIso
    )
    .run();

  return {
    batchId: cleanBatchId,
    workspaceId: cleanWorkspaceId,
    curriculumRevision: nextRevision,
    chapters,
    lectures,
    updatedAt: nowIso,
  };
}

export interface BatchDirectoryEntry {
  id: string;
  title: string;
  workspaceId?: string;
}

const BATCH_DIRECTORY_SCOPE = "batch_directory";

export async function getBatchDirectoryFromD1(
  db: BridgeD1Database
): Promise<Record<string, BatchDirectoryEntry>> {
  try {
    const res = await db
      .prepare("SELECT payload_json FROM public_config WHERE scope_key = ? LIMIT 1")
      .bind(BATCH_DIRECTORY_SCOPE)
      .all<{ payload_json?: string }>();
    const raw = res?.results?.[0]?.payload_json;
    if (!raw) return {};
    const parsed = safeJsonParse<Record<string, BatchDirectoryEntry>>(raw, {});
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function upsertBatchDirectoryToD1(
  db: D1Database,
  entries: BatchDirectoryEntry[]
): Promise<{ count: number; directory: Record<string, BatchDirectoryEntry> }> {
  const existing = await getBatchDirectoryFromD1(db as unknown as BridgeD1Database);
  const next: Record<string, BatchDirectoryEntry> = { ...existing };

  for (const item of entries.slice(0, 500)) {
    const id = String(item?.id || "").trim().slice(0, 128);
    const title = String(item?.title || "").trim().slice(0, 200);
    if (!id || !title || title === "Batch") continue;
    next[id] = {
      id,
      title,
      workspaceId: String(item?.workspaceId || "primary").trim().slice(0, 128) || "primary",
    };
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO public_config (scope_key, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`
    )
    .bind(BATCH_DIRECTORY_SCOPE, JSON.stringify(next), nowIso)
    .run();

  return { count: Object.keys(next).length, directory: next };
}

export interface BridgeBatchCatalogSummary {
  batchId: string;
  batchTitle?: string;
  workspaceId: string;
  tests: Array<{
    id: string;
    canonicalId: string;
    title: string;
    topic: string;
    questionsCount: number;
    paperRevision: number;
    timeLimitMinutes: number;
  }>;
  updatedAt: string;
}

const PRIMARY_WORKSPACE_ALIASES = new Set(["primary", "ws_primary", "elevate", ""]);

function matchesBridgeWorkspace(rowWorkspaceId: string, requestedWorkspaceId?: string): boolean {
  const req = String(requestedWorkspaceId || "primary").trim().toLowerCase();
  const row = String(rowWorkspaceId || "primary").trim().toLowerCase();
  if (req === "all" || req === "*") return true;
  if (PRIMARY_WORKSPACE_ALIASES.has(req)) {
    return PRIMARY_WORKSPACE_ALIASES.has(row);
  }
  return row === req;
}

/**
 * Lists lightweight batch + test metadata for the Google Sheets Editor Add-on sidebar,
 * stripping heavy question payloads while merging titles and tests across all D1/KV sources.
 */
export async function listBatchManifestSummariesFromD1(
  db: BridgeD1Database,
  workspaceId?: string,
  extraPublishedTests?: Record<string, Record<string, unknown>> | Array<Record<string, unknown>> | null
): Promise<BridgeBatchCatalogSummary[]> {
  const manifestRes = await db
    .prepare(
      `SELECT batch_id, workspace_id, tests_json, updated_at
       FROM batch_manifests
       ORDER BY updated_at DESC
       LIMIT 200`
    )
    .all<{
      batch_id: string;
      workspace_id: string;
      tests_json: string;
      updated_at: string;
    }>();

  const directoryMap = await getBatchDirectoryFromD1(db);
  const titleByBatchId = new Map<string, string>();
  const discoveredBatches = new Map<string, { workspaceId: string; updatedAt: string }>();

  Object.values(directoryMap).forEach((entry) => {
    if (entry?.id && entry.title) {
      titleByBatchId.set(entry.id, entry.title);
      discoveredBatches.set(entry.id, {
        workspaceId: entry.workspaceId || "primary",
        updatedAt: "",
      });
    }
  });

  try {
    const enrRes = await db
      .prepare(
        `SELECT DISTINCT batch_id, batch_title, workspace_id
         FROM batch_enrollments
         WHERE batch_title IS NOT NULL AND batch_title != ''
         LIMIT 200`
      )
      .all<{ batch_id: string; batch_title: string; workspace_id?: string }>();
    for (const r of enrRes.results || []) {
      if (!r.batch_id) continue;
      const incomingTitle = String(r.batch_title || "").trim();
      const existingTitle = titleByBatchId.get(r.batch_id);
      if (incomingTitle && incomingTitle !== "Batch") {
        if (!existingTitle || existingTitle === "Batch") {
          titleByBatchId.set(r.batch_id, incomingTitle);
        }
      } else if (incomingTitle && !existingTitle) {
        titleByBatchId.set(r.batch_id, incomingTitle);
      }
      if (!discoveredBatches.has(r.batch_id)) {
        discoveredBatches.set(r.batch_id, { workspaceId: r.workspace_id || "primary", updatedAt: "" });
      }
    }
  } catch {
    // Non-fatal if batch_enrollments table has no title rows
  }

  try {
    const currRes = await db
      .prepare("SELECT batch_id, workspace_id, updated_at FROM batch_curriculum LIMIT 200")
      .all<{ batch_id: string; workspace_id?: string; updated_at?: string }>();
    for (const c of currRes.results || []) {
      if (c.batch_id && !discoveredBatches.has(c.batch_id)) {
        discoveredBatches.set(c.batch_id, {
          workspaceId: c.workspace_id || "primary",
          updatedAt: c.updated_at || "",
        });
      }
    }
  } catch {}

  const batchTestsByBatchId = new Map<string, Record<string, unknown>[]>();
  try {
    const btRes = await db
      .prepare("SELECT test_id, batch_id, workspace_id, payload_json, updated_at FROM batch_tests LIMIT 300")
      .all<{ test_id: string; batch_id: string; workspace_id?: string; payload_json?: string; updated_at?: string }>();
    for (const row of btRes.results || []) {
      const bId = String(row.batch_id || "").trim();
      if (!bId) continue;
      if (!discoveredBatches.has(bId)) {
        discoveredBatches.set(bId, { workspaceId: row.workspace_id || "primary", updatedAt: row.updated_at || "" });
      }
      const parsed = row.payload_json ? safeJsonParse<Record<string, unknown> | null>(row.payload_json, null) : null;
      if (parsed && (parsed.id || row.test_id)) {
        const list = batchTestsByBatchId.get(bId) || [];
        list.push({ ...parsed, id: parsed.id || row.test_id });
        batchTestsByBatchId.set(bId, list);
      }
    }
  } catch {}

  if (extraPublishedTests) {
    const pubArray = Array.isArray(extraPublishedTests)
      ? extraPublishedTests
      : Object.values(extraPublishedTests || {});
    for (const pt of pubArray) {
      const bId = String(pt?.batchId || "").trim();
      if (!bId || !pt?.id) continue;
      const list = batchTestsByBatchId.get(bId) || [];
      list.push(pt);
      batchTestsByBatchId.set(bId, list);
      const existingTitle = titleByBatchId.get(bId);
      const ptBatchTitle = typeof pt?.batchTitle === "string" ? pt.batchTitle.trim() : "";
      if (ptBatchTitle && ptBatchTitle !== "Batch" && (!existingTitle || existingTitle === "Batch")) {
        titleByBatchId.set(bId, ptBatchTitle);
      }
      if (!discoveredBatches.has(bId)) {
        discoveredBatches.set(bId, { workspaceId: String(pt?.workspaceId || "primary"), updatedAt: "" });
      }
    }
  }

  const projectTestSummary = (t: Record<string, unknown>) => {
    const id = String(t?.id || t?.testId || "").trim();
    if (!id) return null;
    const paperRevision = Math.max(1, Number(t?.paperRevision || 1) || 1);
    const canonicalId = paperRevision > 1 ? `${id}__r${paperRevision}` : id;
    const questions = Array.isArray(t?.questions) ? t.questions : [];
    return {
      id,
      canonicalId,
      title: String(t?.title || "Untitled Test").trim(),
      topic: String(t?.topic || t?.category || "").trim(),
      questionsCount:
        questions.length > 0
          ? questions.length
          : Number(t?.questionsCount || t?.questionCount || t?.totalQuestions || 0) || 0,
      paperRevision,
      timeLimitMinutes: Number(t?.timeLimitMinutes || t?.durationMinutes || t?.time || 0) || 0,
    };
  };

  const manifestByBatch = new Map<string, { workspaceId: string; rawTests: Record<string, unknown>[]; updatedAt: string }>();
  for (const row of manifestRes.results || []) {
    const rawTests = safeJsonParse<Record<string, unknown>[]>(row.tests_json, []);
    manifestByBatch.set(row.batch_id, {
      workspaceId: row.workspace_id || "primary",
      rawTests: Array.isArray(rawTests) ? rawTests : [],
      updatedAt: row.updated_at || "",
    });
    if (!discoveredBatches.has(row.batch_id)) {
      discoveredBatches.set(row.batch_id, {
        workspaceId: row.workspace_id || "primary",
        updatedAt: row.updated_at || "",
      });
    }
  }

  const summaries: BridgeBatchCatalogSummary[] = [];
  for (const [bId, meta] of discoveredBatches.entries()) {
    const m = manifestByBatch.get(bId);
    const effectiveWorkspace = m?.workspaceId || meta.workspaceId || "primary";
    if (!matchesBridgeWorkspace(effectiveWorkspace, workspaceId)) continue;

    const mergedRaw = [...(m?.rawTests || []), ...(batchTestsByBatchId.get(bId) || [])];
    const seenCanon = new Set<string>();
    const tests: BridgeBatchCatalogSummary["tests"] = [];
    for (const raw of mergedRaw) {
      const projected = projectTestSummary(raw);
      if (projected && !seenCanon.has(projected.canonicalId)) {
        seenCanon.add(projected.canonicalId);
        tests.push(projected);
      }
    }

    summaries.push({
      batchId: bId,
      batchTitle: titleByBatchId.get(bId) || undefined,
      workspaceId: effectiveWorkspace,
      tests,
      updatedAt: m?.updatedAt || meta.updatedAt || "",
    });
  }

  return summaries;
}

function decodeFirestoreValue(val: any): unknown {
  if (!val || typeof val !== "object") return undefined;
  if ("stringValue" in val) return String(val.stringValue);
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("timestampValue" in val) return String(val.timestampValue);
  if ("nullValue" in val) return null;
  if ("arrayValue" in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return arr.map((item: any) => decodeFirestoreValue(item));
  }
  if ("mapValue" in val) {
    const fields = val.mapValue?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDoc(doc: any): Record<string, unknown> {
  const fullName = String(doc?.name || "");
  const id = fullName.split("/").pop() || "";
  const fields = doc?.fields || {};
  const out: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(fields)) {
    const decoded = decodeFirestoreValue(v);
    if (decoded !== undefined) out[k] = decoded;
  }
  return out;
}

async function fetchFirestoreSubcollection(options: {
  apiOrigin: string;
  projectId: string;
  batchId: string;
  subcollection: "chapters" | "lectures";
  authHeader: string;
}): Promise<Record<string, unknown>[]> {
  const results: Record<string, unknown>[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const baseUrl = `${options.apiOrigin}/v1/projects/${encodeURIComponent(
      options.projectId
    )}/databases/(default)/documents/batches/${encodeURIComponent(
      options.batchId
    )}/${options.subcollection}?pageSize=500${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""
    }`;
    const res = await fetch(baseUrl, {
      headers: { Authorization: options.authHeader },
    });
    if (!res.ok) break;
    const json = (await res.json()) as { documents?: any[]; nextPageToken?: string };
    const docs = Array.isArray(json.documents) ? json.documents : [];
    for (const d of docs) {
      results.push(decodeFirestoreDoc(d));
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return results;
}

async function resolveFirestoreRestContext(options: {
  emulatorOrigin?: string;
  serviceAccount?: ServiceAccountJson | null;
}): Promise<{ apiOrigin: string; authHeader: string | null }> {
  const cleanEmulator = String(options.emulatorOrigin || "").trim().replace(/\/+$/, "");
  const apiOrigin = cleanEmulator || "https://firestore.googleapis.com";
  let authHeader: string | null = null;
  if (cleanEmulator) {
    authHeader = "Bearer owner";
  } else if (options.serviceAccount) {
    try {
      const token = await getGoogleOAuthToken(
        options.serviceAccount,
        "https://www.googleapis.com/auth/datastore"
      );
      authHeader = `Bearer ${token}`;
    } catch {
      authHeader = null;
    }
  }
  return { apiOrigin, authHeader };
}

/**
 * Checks whether non-enrolled / guest users are permitted to access full batch
 * curriculum via Guest Pass, mirroring firestore.rules `isBatchGuestAccessible`
 * and LmsContext `isGuestAllowedForBatch`.
 */
export async function isBatchGuestPassAllowedInWorker(options: {
  db: D1Database;
  batchId: string;
  projectId: string;
  emulatorOrigin?: string;
  serviceAccount?: ServiceAccountJson | null;
}): Promise<boolean> {
  if (!options.batchId || !options.projectId) return false;

  try {
    const publicCfg = await getPublicConfigFromD1(options.db, "global");
    let globalMode = String(publicCfg?.guestPolicy?.globalGuestAccessMode || "").trim();

    const { apiOrigin, authHeader } = await resolveFirestoreRestContext(options);
    const headers: Record<string, string> = {};
    if (authHeader) headers.Authorization = authHeader;

    if (!globalMode) {
      const policyRes = await fetch(
        `${apiOrigin}/v1/projects/${encodeURIComponent(
          options.projectId
        )}/databases/(default)/documents/master_catalog/lms_guest_policy`,
        { headers }
      ).catch(() => null);
      if (policyRes?.ok) {
        const policyDoc = decodeFirestoreDoc(await policyRes.json());
        globalMode = String(policyDoc.globalGuestAccessMode || "").trim();
      }
    }

    if (globalMode === "none") return false;

    const batchRes = await fetch(
      `${apiOrigin}/v1/projects/${encodeURIComponent(
        options.projectId
      )}/databases/(default)/documents/batches/${encodeURIComponent(options.batchId)}`,
      { headers }
    ).catch(() => null);
    if (!batchRes?.ok) return false;

    const batchDoc = decodeFirestoreDoc(await batchRes.json());
    if (batchDoc.isPublished === false) return false;
    if (batchDoc.isPrivateRosterOnly === true) return false;
    if (batchDoc.allowGuestAccess === true) return true;
    if (batchDoc.allowGuestAccess === false) return false;
    if (globalMode === "all_batches") return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Hydrates batch_curriculum in D1 from Firestore when D1 does not yet have a cached row
 * (e.g. fresh local emulator stack or batches created before D1 sync), then returns the
 * sanitized guestOnly or full curriculum record.
 */
export async function hydrateBatchCurriculumFromFirestoreToD1(options: {
  db: D1Database;
  batchId: string;
  projectId: string;
  emulatorOrigin?: string;
  serviceAccount?: ServiceAccountJson | null;
  guestOnly: boolean;
}): Promise<StoredBatchCurriculumRecord | null> {
  const { apiOrigin, authHeader } = await resolveFirestoreRestContext(options);
  if (!authHeader || !options.projectId) return null;

  try {
    const [chapters, rawLectures] = await Promise.all([
      fetchFirestoreSubcollection({
        apiOrigin,
        projectId: options.projectId,
        batchId: options.batchId,
        subcollection: "chapters",
        authHeader,
      }),
      fetchFirestoreSubcollection({
        apiOrigin,
        projectId: options.projectId,
        batchId: options.batchId,
        subcollection: "lectures",
        authHeader,
      }),
    ]);

    if (chapters.length === 0 && rawLectures.length === 0) {
      return null;
    }

    const chapterIdSet = new Set(chapters.map((c) => String(c.id || "")));
    const lectures = rawLectures.filter((l) => {
      const chId = String(l.chapterId || "");
      return !chId || chId === "root" || chapterIdSet.has(chId);
    });

    await upsertBatchCurriculumToD1(options.db, {
      batchId: options.batchId,
      chapters,
      lectures,
    });
    return await getBatchCurriculumFromD1(options.db, options.batchId, options.guestOnly);
  } catch {
    return null;
  }
}
