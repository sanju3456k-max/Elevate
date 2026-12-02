/**
 * Generates a D1-safe (<65 KB per SQL statement) backfill SQL file from current
 * Firestore catalogs, manifests, batch curricula, announcements, and public config.
 *
 * Usage:
 *   npx tsx scripts/backfill-d1-catalogs.ts
 *   cd cloudflare-live-worker && npx wrangler d1 execute ELEVATE_DB --remote --file=../dist/d1-backfill.sql
 */
import fs from 'fs';
import path from 'path';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, doc, getDoc } from 'firebase/firestore';

const SQL_CHUNK_SIZE = 55_000;

function sqlStr(val: unknown): string {
  const s = typeof val === 'string' ? val : JSON.stringify(val ?? null);
  return `'${s.replace(/'/g, "''")}'`;
}

function appendChunkedUpdates(
  stmts: string[],
  table: string,
  col: string,
  whereClause: string,
  payload: unknown
) {
  const json = typeof payload === 'string' ? payload : JSON.stringify(payload ?? null);
  for (let i = 0; i < json.length; i += SQL_CHUNK_SIZE) {
    const chunk = json.slice(i, i + SQL_CHUNK_SIZE);
    stmts.push(`UPDATE ${table} SET ${col} = ${col} || ${sqlStr(chunk)} WHERE ${whereClause};`);
  }
}

function toManifestCard(t: Record<string, unknown>, batchId: string): Record<string, unknown> {
  const tid = String(t.testId || t.id || '');
  const qs = Array.isArray(t.questions) ? t.questions : [];
  const dur = Number(t.timeLimitMinutes) || Number(t.durationMinutes) || Number(t.time) || 60;
  return {
    id: tid,
    testId: tid,
    batchId,
    chapterId: t.chapterId || t.folderId || null,
    title: t.title || 'Mock Test',
    topic: t.topic || 'General Mathematics',
    difficulty: t.difficulty || 'medium',
    timeLimitMinutes: dur,
    durationMinutes: dur,
    time: dur,
    questionCount: Number(t.questionCount) || qs.length || 30,
    passingScorePercentage: Number(t.passingScorePercentage) || 40,
    isPublished: t.isPublished !== false,
    updatedAt: t.updatedAt || t.publishedAt || '',
  };
}

async function main() {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Missing firebase-applet-config.json at ${cfgPath}`);
  }
  const fbConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
  const app = initializeApp(fbConfig, `d1_backfill_${Date.now()}`);
  const db = getFirestore(app);

  const nowIso = new Date().toISOString();
  const stmts: string[] = ['-- Automated D1 Backfill from Firestore (Statement-size safe <65KB)'];

  // 1. Public Config
  const [policySnap, secSnap, featSnap, metaSnap, annSnap] = await Promise.all([
    getDoc(doc(db, 'master_catalog', 'lms_guest_policy')).catch(() => null),
    getDoc(doc(db, 'master_catalog', 'lms_security_config')).catch(() => null),
    getDoc(doc(db, 'master_catalog', 'student_feature_access')).catch(() => null),
    getDoc(doc(db, 'master_catalog', 'batch_catalog_meta')).catch(() => null),
    getDoc(doc(db, 'master_catalog', 'lms_announcements')).catch(() => null),
  ]);

  const publicConfigPayload: Record<string, unknown> = { updatedAt: nowIso };
  if (policySnap?.exists()) publicConfigPayload.guestPolicy = policySnap.data();
  if (secSnap?.exists()) publicConfigPayload.securityConfig = secSnap.data();
  if (featSnap?.exists()) publicConfigPayload.studentFeatureAccess = featSnap.data();
  if (metaSnap?.exists()) publicConfigPayload.catalogMetaUpdatedAt = String(metaSnap.data()?.lastUpdatedAt || '');

  stmts.push(
    `INSERT INTO public_config (scope_key, payload_json, updated_at) VALUES ('global', '', ${sqlStr(nowIso)}) ` +
      `ON CONFLICT(scope_key) DO UPDATE SET payload_json = '', updated_at = excluded.updated_at;`
  );
  appendChunkedUpdates(stmts, 'public_config', 'payload_json', `scope_key = 'global'`, publicConfigPayload);

  // 2. Announcements
  if (annSnap?.exists()) {
    const d = annSnap.data() || {};
    const list = Array.isArray(d.list) ? d.list : [];
    const deletedIds = Array.isArray(d.deletedIds) ? d.deletedIds : [];
    stmts.push(
      `INSERT INTO lms_announcements (scope_key, list_json, deleted_ids_json, updated_at) VALUES ('global', '', ${sqlStr(deletedIds)}, ${sqlStr(nowIso)}) ` +
        `ON CONFLICT(scope_key) DO UPDATE SET list_json = '', deleted_ids_json = excluded.deleted_ids_json, updated_at = excluded.updated_at;`
    );
    appendChunkedUpdates(stmts, 'lms_announcements', 'list_json', `scope_key = 'global'`, list);
  }

  // 3. Batches -> Lightweight Manifests, Full Tests, & Curricula
  const batchesSnap = await getDocs(collection(db, 'batches'));
  let manifestsCount = 0;
  let testsCount = 0;
  let curriculaCount = 0;

  for (const bDoc of batchesSnap.docs) {
    const batchId = bDoc.id;
    const workspaceId = String(bDoc.data()?.workspaceId || 'primary');

    const [testsSnap, manifestSnap, chapsSnap, lecsSnap] = await Promise.all([
      getDocs(collection(db, 'batches', batchId, 'tests')).catch(() => null),
      getDoc(doc(db, 'batches', batchId, 'catalog', 'manifest')).catch(() => null),
      getDocs(collection(db, 'batches', batchId, 'chapters')).catch(() => null),
      getDocs(collection(db, 'batches', batchId, 'lectures')).catch(() => null),
    ]);

    const fullTests: Record<string, unknown>[] = [];
    if (testsSnap && !testsSnap.empty) {
      testsSnap.forEach((td) => fullTests.push({ id: td.id, testId: td.id, batchId, ...td.data() }));
    } else if (manifestSnap?.exists() && Array.isArray(manifestSnap.data()?.tests)) {
      manifestSnap.data()!.tests.forEach((t: any) => fullTests.push({ batchId, ...t }));
    }

    if (fullTests.length > 0) {
      manifestsCount++;
      const cards = fullTests.map((t) => toManifestCard(t, batchId));
      stmts.push(
        `INSERT INTO batch_manifests (batch_id, workspace_id, catalog_revision, tests_json, updated_at) VALUES (${sqlStr(batchId)}, ${sqlStr(workspaceId)}, 1, '', ${sqlStr(nowIso)}) ` +
          `ON CONFLICT(batch_id) DO UPDATE SET tests_json = '', updated_at = excluded.updated_at;`
      );
      appendChunkedUpdates(stmts, 'batch_manifests', 'tests_json', `batch_id = ${sqlStr(batchId)}`, cards);

      for (const ft of fullTests) {
        const tid = String(ft.testId || ft.id || '');
        if (!tid || !Array.isArray(ft.questions) || ft.questions.length === 0) continue;
        testsCount++;
        stmts.push(
          `INSERT INTO batch_tests (test_id, batch_id, workspace_id, chunk_count, updated_at, payload_json) VALUES (${sqlStr(tid)}, ${sqlStr(batchId)}, ${sqlStr(workspaceId)}, 0, ${sqlStr(nowIso)}, '') ` +
            `ON CONFLICT(test_id) DO UPDATE SET payload_json = '', chunk_count = 0, updated_at = excluded.updated_at;`
        );
        appendChunkedUpdates(stmts, 'batch_tests', 'payload_json', `test_id = ${sqlStr(tid)}`, ft);
      }
    }

    const chaps = chapsSnap ? chapsSnap.docs.map((c) => ({ id: c.id, batchId, ...c.data() })) : [];
    const lecs = lecsSnap ? lecsSnap.docs.map((l) => ({ id: l.id, batchId, ...l.data() })) : [];
    if (chaps.length > 0 || lecs.length > 0) {
      curriculaCount++;
      stmts.push(
        `INSERT INTO batch_curriculum (batch_id, workspace_id, curriculum_revision, chapters_json, lectures_json, updated_at) VALUES (${sqlStr(batchId)}, ${sqlStr(workspaceId)}, 1, '', '', ${sqlStr(nowIso)}) ` +
          `ON CONFLICT(batch_id) DO UPDATE SET chapters_json = '', lectures_json = '', updated_at = excluded.updated_at;`
      );
      appendChunkedUpdates(stmts, 'batch_curriculum', 'chapters_json', `batch_id = ${sqlStr(batchId)}`, chaps);
      appendChunkedUpdates(stmts, 'batch_curriculum', 'lectures_json', `batch_id = ${sqlStr(batchId)}`, lecs);
    }
  }

  const outDir = path.resolve(process.cwd(), 'dist');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'd1-backfill.sql');
  fs.writeFileSync(outFile, stmts.join('\n') + '\n', 'utf-8');
  console.log(
    `✅ Generated D1 backfill SQL at ${outFile} (batches=${batchesSnap.size}, manifests=${manifestsCount}, fullTests=${testsCount}, curricula=${curriculaCount}, stmts=${stmts.length})`
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ D1 backfill error:', err);
  process.exit(1);
});
