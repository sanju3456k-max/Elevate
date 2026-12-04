export interface StoredDirectivePayload {
  id: string;
  workspaceId?: string;
  batchId?: string;
  sourceBatchId?: string;
  studentId?: string;
  studentEmail?: string;
  isSharedDirective?: boolean;
  isUnassigned?: boolean;
  unassignedAt?: string;
  deletedFromMaster?: boolean;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface StoredEnrollmentRecord {
  id: string;
  batchId: string;
  batchTitle?: string;
  workspaceId?: string;
  userId?: string;
  studentName: string;
  studentEmail?: string;
  studentPhone?: string;
  enrolledAt: string;
  expiresAt?: string;
  status: string;
  updatedAt?: string;
}

function safeParseDirective(raw: string): StoredDirectivePayload | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && parsed.id ? (parsed as StoredDirectivePayload) : null;
  } catch {
    return null;
  }
}

export async function listMasterDirectives(
  db: D1Database,
  options: { workspaceId?: string; batchIds?: string[] }
): Promise<{
  directives: StoredDirectivePayload[];
  deletedIds: string[];
  purgedBeforeByScope: Record<string, string>;
}> {
  const rowsRes = await db
    .prepare(
      `SELECT id, workspace_id, batch_id, is_unassigned, deleted_from_master, is_deleted, deleted_at, updated_at, payload_json
       FROM remedial_directives
       ORDER BY updated_at DESC
       LIMIT 1000`
    )
    .all<{
      id: string;
      workspace_id: string;
      batch_id: string;
      is_unassigned: number;
      deleted_from_master: number;
      is_deleted: number;
      deleted_at: string | null;
      updated_at: string;
      payload_json: string;
    }>();

  const purgeRes = await db
    .prepare("SELECT scope_key, purged_before_at FROM remedial_purges")
    .all<{ scope_key: string; purged_before_at: string }>();

  const purgedBeforeByScope: Record<string, string> = {};
  for (const p of purgeRes.results || []) {
    purgedBeforeByScope[p.scope_key] = p.purged_before_at;
  }

  const batchFilter =
    options.batchIds && options.batchIds.length > 0
      ? new Set(options.batchIds.map((b) => b.trim()).filter(Boolean))
      : null;

  const directives: StoredDirectivePayload[] = [];
  const deletedIds: string[] = [];

  for (const row of rowsRes.results || []) {
    if (row.is_deleted === 1) {
      deletedIds.push(row.id);
      continue;
    }
    if (row.deleted_from_master === 1) {
      continue;
    }
    if (
      options.workspaceId &&
      row.workspace_id &&
      row.workspace_id !== "primary" &&
      row.workspace_id !== options.workspaceId
    ) {
      continue;
    }
    if (batchFilter && row.batch_id && !batchFilter.has(row.batch_id)) {
      continue;
    }
    const parsed = safeParseDirective(row.payload_json);
    if (parsed) {
      parsed.isUnassigned = row.is_unassigned === 1;
      parsed.updatedAt = row.updated_at;
      directives.push(parsed);
    }
  }

  return { directives, deletedIds, purgedBeforeByScope };
}

export interface RemedialPoolSnapshot {
  rows: Array<{
    id: string;
    batch_id: string;
    student_id: string;
    student_email: string;
    is_shared: number;
    is_unassigned: number;
    is_deleted: number;
    updated_at: string;
    payload_json: string;
  }>;
  purgedBeforeByScope: Record<string, string>;
}

export async function loadRemedialPoolSnapshotFromD1(db: D1Database): Promise<RemedialPoolSnapshot> {
  const [rowsRes, purgeRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, batch_id, student_id, student_email, is_shared, is_unassigned, is_deleted, updated_at, payload_json
         FROM remedial_directives
         ORDER BY updated_at DESC
         LIMIT 1000`
      )
      .all<RemedialPoolSnapshot["rows"][number]>(),
    db.prepare("SELECT scope_key, purged_before_at FROM remedial_purges").all<{
      scope_key: string;
      purged_before_at: string;
    }>(),
  ]);

  const purgedBeforeByScope: Record<string, string> = {};
  for (const p of purgeRes.results || []) {
    purgedBeforeByScope[p.scope_key] = p.purged_before_at;
  }

  return {
    rows: rowsRes.results || [],
    purgedBeforeByScope,
  };
}

export function filterRemedialPoolForStudent(
  snapshot: RemedialPoolSnapshot,
  options: { batchIds: string[]; studentId?: string; studentEmail?: string }
): {
  directives: StoredDirectivePayload[];
  deletedIds: string[];
  purgedBeforeByScope: Record<string, string>;
} {
  const cleanBatchSet = new Set(options.batchIds.map((b) => b.trim()).filter(Boolean));
  const normUid = (options.studentId || "").trim();
  const normEmail = (options.studentEmail || "").trim().toLowerCase();
  const emailSlug = normEmail.replace(/[@.]/g, "_");

  const directives: StoredDirectivePayload[] = [];
  const deletedIds: string[] = [];

  for (const row of snapshot.rows || []) {
    if (row.is_deleted === 1) {
      deletedIds.push(row.id);
      continue;
    }
    if (row.is_unassigned === 1) {
      continue;
    }

    const matchesBatch = !row.batch_id || cleanBatchSet.has(row.batch_id);
    const matchesPersonal =
      (normUid && (row.student_id === normUid || row.student_id === emailSlug)) ||
      (normEmail && (row.student_email === normEmail || row.student_id === normEmail || row.student_id === emailSlug));

    if (row.is_shared === 1 ? matchesBatch || matchesPersonal : matchesPersonal) {
      const parsed = safeParseDirective(row.payload_json);
      if (parsed) {
        parsed.isUnassigned = false;
        parsed.updatedAt = row.updated_at;
        directives.push(parsed);
      }
    }
  }

  return { directives, deletedIds, purgedBeforeByScope: snapshot.purgedBeforeByScope || {} };
}

export async function listStudentDirectives(
  db: D1Database,
  options: { batchIds: string[]; studentId?: string; studentEmail?: string }
): Promise<{
  directives: StoredDirectivePayload[];
  deletedIds: string[];
  purgedBeforeByScope: Record<string, string>;
}> {
  const snapshot = await loadRemedialPoolSnapshotFromD1(db);
  return filterRemedialPoolForStudent(snapshot, options);
}

export async function upsertDirective(
  db: D1Database,
  directive: StoredDirectivePayload
): Promise<StoredDirectivePayload> {
  const nowIso = new Date().toISOString();
  const cleanBatchId = String(directive.batchId || directive.sourceBatchId || "").trim().slice(0, 128);
  const cleanWorkspaceId = String(directive.workspaceId || "primary").trim().slice(0, 128) || "primary";
  const cleanStudentId = String(directive.studentId || "").trim().slice(0, 160);
  const cleanStudentEmail = String(directive.studentEmail || "").trim().toLowerCase().slice(0, 254);
  const isShared = directive.isSharedDirective === false ? 0 : 1;
  const isUnassigned = directive.isUnassigned ? 1 : 0;
  const deletedFromMaster = directive.deletedFromMaster ? 1 : 0;
  const createdAt = String(directive.createdAt || nowIso).slice(0, 64);

  const normalized: StoredDirectivePayload = {
    ...directive,
    workspaceId: cleanWorkspaceId,
    batchId: cleanBatchId || undefined,
    createdAt,
    updatedAt: nowIso,
    isUnassigned: Boolean(isUnassigned),
    deletedFromMaster: Boolean(deletedFromMaster),
  };

  await db
    .prepare(
      `INSERT INTO remedial_directives (
        id, workspace_id, batch_id, student_id, student_email,
        is_shared, is_unassigned, deleted_from_master, is_deleted, deleted_at,
        created_at, updated_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        batch_id = excluded.batch_id,
        student_id = excluded.student_id,
        student_email = excluded.student_email,
        is_shared = excluded.is_shared,
        is_unassigned = excluded.is_unassigned,
        deleted_from_master = excluded.deleted_from_master,
        is_deleted = 0,
        deleted_at = NULL,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json`
    )
    .bind(
      normalized.id,
      cleanWorkspaceId,
      cleanBatchId,
      cleanStudentId,
      cleanStudentEmail,
      isShared,
      isUnassigned,
      deletedFromMaster,
      createdAt,
      nowIso,
      JSON.stringify(normalized)
    )
    .run();

  return normalized;
}

export async function patchDirective(
  db: D1Database,
  id: string,
  updates: { isUnassigned?: boolean; deletedFromMaster?: boolean; unassignedAt?: string }
): Promise<{ found: boolean; directive?: StoredDirectivePayload }> {
  const row = await db
    .prepare("SELECT payload_json FROM remedial_directives WHERE id = ? AND is_deleted = 0 LIMIT 1")
    .bind(id)
    .first<{ payload_json: string }>();

  if (!row) return { found: false };
  const parsed = safeParseDirective(row.payload_json);
  if (!parsed) return { found: false };

  const nowIso = new Date().toISOString();
  if (typeof updates.isUnassigned === "boolean") {
    parsed.isUnassigned = updates.isUnassigned;
    if (updates.isUnassigned) {
      parsed.unassignedAt = updates.unassignedAt || nowIso;
    } else {
      delete parsed.unassignedAt;
    }
  }
  if (typeof updates.deletedFromMaster === "boolean") {
    parsed.deletedFromMaster = updates.deletedFromMaster;
  }
  parsed.updatedAt = nowIso;

  await db
    .prepare(
      `UPDATE remedial_directives
       SET is_unassigned = ?,
           deleted_from_master = ?,
           updated_at = ?,
           payload_json = ?
       WHERE id = ?`
    )
    .bind(
      parsed.isUnassigned ? 1 : 0,
      parsed.deletedFromMaster ? 1 : 0,
      nowIso,
      JSON.stringify(parsed),
      id
    )
    .run();

  return { found: true, directive: parsed };
}

export async function deleteDirective(
  db: D1Database,
  id: string,
  scope: "both" | "master_only"
): Promise<{ ok: boolean }> {
  const nowIso = new Date().toISOString();
  if (scope === "master_only") {
    await db
      .prepare(
        "UPDATE remedial_directives SET deleted_from_master = 1, updated_at = ? WHERE id = ?"
      )
      .bind(nowIso, id)
      .run();
    return { ok: true };
  }

  await db
    .prepare(
      `INSERT INTO remedial_directives (
        id, workspace_id, batch_id, student_id, student_email,
        is_shared, is_unassigned, deleted_from_master, is_deleted, deleted_at,
        created_at, updated_at, payload_json
      ) VALUES (?, 'primary', '', '', '', 1, 1, 1, 1, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        is_unassigned = 1,
        deleted_from_master = 1,
        is_deleted = 1,
        deleted_at = excluded.deleted_at,
        updated_at = excluded.updated_at`
    )
    .bind(id, nowIso, nowIso, nowIso, JSON.stringify({ id, isUnassigned: true }))
    .run();

  return { ok: true };
}

export async function purgeDirectives(
  db: D1Database,
  options: { batchId?: string; workspaceId?: string; scope: "both" | "master_only" }
): Promise<{ purgedCount: number; purgedBeforeAt: string }> {
  const nowIso = new Date().toISOString();
  const cleanBatchId = String(options.batchId || "").trim();

  if (options.scope === "master_only") {
    const res = cleanBatchId
      ? await db
          .prepare(
            "UPDATE remedial_directives SET deleted_from_master = 1, updated_at = ? WHERE batch_id = ? AND deleted_from_master = 0"
          )
          .bind(nowIso, cleanBatchId)
          .run()
      : await db
          .prepare(
            "UPDATE remedial_directives SET deleted_from_master = 1, updated_at = ? WHERE deleted_from_master = 0"
          )
          .bind(nowIso)
          .run();
    return { purgedCount: Number(res.meta?.changes || 0), purgedBeforeAt: nowIso };
  }

  const scopeKey = cleanBatchId ? `batch:${cleanBatchId}` : "global";
  await db
    .prepare(
      `INSERT INTO remedial_purges (scope_key, workspace_id, purged_before_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         purged_before_at = excluded.purged_before_at,
         updated_at = excluded.updated_at`
    )
    .bind(scopeKey, options.workspaceId || "primary", nowIso, nowIso)
    .run();

  const delRes = cleanBatchId
    ? await db
        .prepare(
          `UPDATE remedial_directives
           SET is_deleted = 1, is_unassigned = 1, deleted_from_master = 1, deleted_at = ?, updated_at = ?
           WHERE batch_id = ? AND is_deleted = 0`
        )
        .bind(nowIso, nowIso, cleanBatchId)
        .run()
    : await db
        .prepare(
          `UPDATE remedial_directives
           SET is_deleted = 1, is_unassigned = 1, deleted_from_master = 1, deleted_at = ?, updated_at = ?
           WHERE is_deleted = 0`
        )
        .bind(nowIso, nowIso)
        .run();

  return { purgedCount: Number(delRes.meta?.changes || 0), purgedBeforeAt: nowIso };
}

export async function upsertEnrollment(
  db: D1Database,
  record: StoredEnrollmentRecord
): Promise<StoredEnrollmentRecord> {
  const nowIso = new Date().toISOString();
  const cleanEmail = String(record.studentEmail || "").trim().toLowerCase().slice(0, 254);
  const cleanPhone = String(record.studentPhone || "").trim().slice(0, 64);

  const normalized: StoredEnrollmentRecord = {
    id: String(record.id).trim().slice(0, 200),
    batchId: String(record.batchId).trim().slice(0, 128),
    batchTitle: String(record.batchTitle || "Batch").trim().slice(0, 200),
    workspaceId: String(record.workspaceId || "primary").trim().slice(0, 128) || "primary",
    userId: String(record.userId || "").trim().slice(0, 160),
    studentName: String(record.studentName || "Student").trim().slice(0, 120) || "Student",
    studentEmail: cleanEmail || undefined,
    studentPhone: cleanPhone || undefined,
    enrolledAt: String(record.enrolledAt || nowIso.split("T")[0]).slice(0, 64),
    expiresAt: record.expiresAt ? String(record.expiresAt).slice(0, 64) : undefined,
    status: String(record.status || "active").trim().slice(0, 32) || "active",
    updatedAt: nowIso,
  };

  await db
    .prepare(
      `INSERT INTO batch_enrollments (
        id, batch_id, batch_title, workspace_id, user_id, student_name,
        student_email, student_phone, enrolled_at, expires_at, status, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        batch_title = excluded.batch_title,
        workspace_id = excluded.workspace_id,
        user_id = excluded.user_id,
        student_name = excluded.student_name,
        student_email = excluded.student_email,
        student_phone = excluded.student_phone,
        enrolled_at = excluded.enrolled_at,
        expires_at = excluded.expires_at,
        status = excluded.status,
        updated_at = excluded.updated_at`
    )
    .bind(
      normalized.id,
      normalized.batchId,
      normalized.batchTitle || "",
      normalized.workspaceId || "primary",
      normalized.userId || "",
      normalized.studentName,
      cleanEmail,
      cleanPhone,
      normalized.enrolledAt,
      normalized.expiresAt || null,
      normalized.status,
      nowIso
    )
    .run();

  return normalized;
}

export async function seedEnrollments(
  db: D1Database,
  records: StoredEnrollmentRecord[]
): Promise<{ upsertedCount: number }> {
  let count = 0;
  for (const r of records.slice(0, 500)) {
    if (r && r.id && r.batchId) {
      await upsertEnrollment(db, r);
      count++;
    }
  }
  return { upsertedCount: count };
}

export async function revokeEnrollment(
  db: D1Database,
  batchId: string,
  contact: string
): Promise<{ deletedCount: number }> {
  const cleanBatch = String(batchId || "").trim();
  const cleanContact = String(contact || "").trim().toLowerCase();
  if (!cleanBatch || !cleanContact) return { deletedCount: 0 };

  const res = await db
    .prepare(
      `DELETE FROM batch_enrollments
       WHERE batch_id = ?
         AND (LOWER(student_email) = ? OR LOWER(student_phone) = ? OR id = ? OR user_id = ?)`
    )
    .bind(
      cleanBatch,
      cleanContact,
      cleanContact,
      `${cleanBatch}__${cleanContact.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
      cleanContact
    )
    .run();

  return { deletedCount: Number(res.meta?.changes || 0) };
}

export async function getEnrollmentsForUser(
  db: D1Database,
  options: { email?: string; phone?: string }
): Promise<{ batchIds: string[]; enrollments: StoredEnrollmentRecord[] }> {
  const cleanEmail = (options.email || "").trim().toLowerCase();
  const cleanPhone = (options.phone || "").trim().toLowerCase();
  if (!cleanEmail && !cleanPhone) return { batchIds: [], enrollments: [] };

  // Use exact indexed columns (idx_enrollments_email / idx_enrollments_phone) instead of
  // LOWER(...) OR (...) which forces a full table scan on SQLite/D1 as rosters grow.
  const subQueries: string[] = [];
  const params: unknown[] = [];
  if (cleanEmail) {
    subQueries.push(
      `SELECT id, batch_id, batch_title, workspace_id, user_id, student_name,
              student_email, student_phone, enrolled_at, expires_at, status, updated_at
       FROM batch_enrollments
       WHERE student_email = ? AND status = 'active'
       LIMIT 100`
    );
    params.push(cleanEmail);
  }
  if (cleanPhone) {
    subQueries.push(
      `SELECT id, batch_id, batch_title, workspace_id, user_id, student_name,
              student_email, student_phone, enrolled_at, expires_at, status, updated_at
       FROM batch_enrollments
       WHERE student_phone = ? AND status = 'active'
       LIMIT 100`
    );
    params.push(cleanPhone);
  }

  const sql = subQueries.length > 1 ? subQueries.join(" UNION ") : subQueries[0];
  const rowsRes = await db
    .prepare(sql)
    .bind(...params)
    .all<{
      id: string;
      batch_id: string;
      batch_title: string;
      workspace_id: string;
      user_id: string;
      student_name: string;
      student_email: string;
      student_phone: string;
      enrolled_at: string;
      expires_at: string | null;
      status: string;
      updated_at: string;
    }>();

  const batchSet = new Set<string>();
  const enrollments: StoredEnrollmentRecord[] = (rowsRes.results || []).map((r) => {
    batchSet.add(r.batch_id);
    return {
      id: r.id,
      batchId: r.batch_id,
      batchTitle: r.batch_title || undefined,
      workspaceId: r.workspace_id || undefined,
      userId: r.user_id || r.id,
      studentName: r.student_name,
      studentEmail: r.student_email || undefined,
      studentPhone: r.student_phone || undefined,
      enrolledAt: r.enrolled_at,
      expiresAt: r.expires_at || undefined,
      status: r.status,
      updatedAt: r.updated_at,
    };
  });

  return { batchIds: Array.from(batchSet), enrollments };
}

export async function listEnrollmentsForAdmin(
  db: D1Database,
  options: { batchId?: string; workspaceId?: string }
): Promise<StoredEnrollmentRecord[]> {
  const cleanBatchId = (options.batchId || "").trim();
  const rowsRes = cleanBatchId
    ? await db
        .prepare(
          `SELECT id, batch_id, batch_title, workspace_id, user_id, student_name,
                  student_email, student_phone, enrolled_at, expires_at, status, updated_at
           FROM batch_enrollments
           WHERE batch_id = ? AND status = 'active'
           ORDER BY enrolled_at DESC
           LIMIT 2000`
        )
        .bind(cleanBatchId)
        .all<{
          id: string;
          batch_id: string;
          batch_title: string;
          workspace_id: string;
          user_id: string;
          student_name: string;
          student_email: string;
          student_phone: string;
          enrolled_at: string;
          expires_at: string | null;
          status: string;
          updated_at: string;
        }>()
    : await db
        .prepare(
          `SELECT id, batch_id, batch_title, workspace_id, user_id, student_name,
                  student_email, student_phone, enrolled_at, expires_at, status, updated_at
           FROM batch_enrollments
           WHERE status = 'active'
           ORDER BY enrolled_at DESC
           LIMIT 2000`
        )
        .all<{
          id: string;
          batch_id: string;
          batch_title: string;
          workspace_id: string;
          user_id: string;
          student_name: string;
          student_email: string;
          student_phone: string;
          enrolled_at: string;
          expires_at: string | null;
          status: string;
          updated_at: string;
        }>();

  return (rowsRes.results || []).map((r) => ({
    id: r.id,
    batchId: r.batch_id,
    batchTitle: r.batch_title || undefined,
    workspaceId: r.workspace_id || undefined,
    userId: r.user_id || r.id,
    studentName: r.student_name,
    studentEmail: r.student_email || undefined,
    studentPhone: r.student_phone || undefined,
    enrolledAt: r.enrolled_at,
    expiresAt: r.expires_at || undefined,
    status: r.status,
    updatedAt: r.updated_at,
  }));
}
