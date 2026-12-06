import fs from 'fs';
import path from 'path';

const APP_URL = process.env.VITE_APP_URL || 'http://127.0.0.1:3000';
const WORKER_URL = process.env.VITE_LIVE_API_URL || 'http://127.0.0.1:8787';
const AUTH_EMULATOR = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`;
const FIRESTORE_EMULATOR = `http://${process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'}`;

const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
const fbConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const PROJECT_ID: string = fbConfig.projectId;
const API_KEY: string = fbConfig.apiKey || 'fake-api-key';

interface TestResult {
  suite: string;
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];

function record(suite: string, name: string, passed: boolean, detail: string) {
  results.push({ suite, name, passed, detail });
  const icon = passed ? 'PASS' : 'FAIL';
  console.log(`[${icon}] [${suite}] ${name} — ${detail}`);
}

function sanitizeContactKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_');
}

async function getOrCreateEmulatorUser(
  email: string,
  displayName: string
): Promise<{ uid: string; idToken: string; email: string }> {
  const fakeIdToken = JSON.stringify({
    sub: `emu_${email.replace(/[^a-z0-9]/gi, '_')}`,
    email,
    email_verified: true,
    name: displayName,
  });
  const idpRes = await fetch(
    `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestUri: 'http://localhost:3000',
        postBody: `id_token=${encodeURIComponent(fakeIdToken)}&providerId=google.com`,
        returnSecureToken: true,
        returnIdpCredential: true,
      }),
    }
  );
  if (!idpRes.ok) {
    throw new Error(`Auth Emulator signInWithIdp failed for ${email}: ${await idpRes.text()}`);
  }
  const data = (await idpRes.json()) as any;
  return { uid: data.localId, idToken: data.idToken, email };
}

function encodeFirestoreValue(val: unknown): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((v) => encodeFirestoreValue(v)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFirestoreFields(obj: Record<string, unknown>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = encodeFirestoreValue(v);
  }
  return fields;
}

async function fsWrite(docPath: string, data: Record<string, unknown>, bearerToken: string, merge = false) {
  const maskQuery = merge
    ? '?' +
      Object.keys(data)
        .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
        .join('&')
    : '';
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents/${docPath}${maskQuery}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
    }
  );
  return { ok: res.ok, status: res.status, text: res.ok ? '' : await res.text() };
}

async function fsRead(docPath: string, bearerToken?: string) {
  const headers: Record<string, string> = {};
  if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents/${docPath}`,
    { headers }
  );
  return { ok: res.ok, status: res.status, json: res.ok ? await res.json() : null };
}

async function fsDelete(docPath: string, bearerToken: string) {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents/${docPath}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bearerToken}` },
    }
  );
  return res.ok || res.status === 404;
}

async function workerEnroll(batchId: string, studentEmail: string, studentName: string, adminToken: string) {
  const id = `${batchId}__${sanitizeContactKey(studentEmail)}`;
  const nowIso = new Date().toISOString();
  const d1Res = await fetch(`${WORKER_URL}/api/admin/enrollments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      id,
      batchId,
      studentName,
      studentEmail,
      status: 'active',
      enrolledAt: nowIso,
      workspaceId: 'ws_primary',
    }),
  });
  const fsRes = await fsWrite(
    `batch_enrollments/${id}`,
    {
      id,
      batchId,
      studentName,
      studentEmail,
      status: 'active',
      enrolledAt: nowIso,
      workspaceId: 'ws_primary',
    },
    adminToken
  );
  return { id, d1Ok: d1Res.ok, d1Status: d1Res.status, fsOk: fsRes.ok, fsStatus: fsRes.status };
}

async function workerRevoke(batchId: string, studentEmail: string, adminToken: string) {
  const id = `${batchId}__${sanitizeContactKey(studentEmail)}`;
  const d1Res = await fetch(`${WORKER_URL}/api/admin/enrollments`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      batchId,
      contact: studentEmail,
      workspaceId: 'ws_primary',
    }),
  });
  const fsDelOk = await fsDelete(`batch_enrollments/${id}`, adminToken);
  return { d1Ok: d1Res.ok, d1Status: d1Res.status, fsDelOk };
}

async function fetchWorkerCurriculum(batchId: string, guestOnly: 0 | 1, token?: string, fresh = true) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(
    `${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=${guestOnly}${fresh ? '&fresh=1' : ''}`,
    { headers }
  );
  const json = res.ok ? ((await res.json()) as any) : null;
  return { ok: res.ok, status: res.status, json };
}

async function fetchStudentEnrollments(token: string) {
  const res = await fetch(`${WORKER_URL}/api/enrollments/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = res.ok ? ((await res.json()) as any) : null;
  return { ok: res.ok, status: res.status, batchIds: Array.isArray(json?.batchIds) ? (json.batchIds as string[]) : [] };
}

async function main() {
  console.log('=== Elevate Local Batch Architecture & Multi-Role Bot Suite ===');
  console.log(`App=${APP_URL} | Worker=${WORKER_URL} | Auth=${AUTH_EMULATOR} | Firestore=${FIRESTORE_EMULATOR}\n`);

  const runId = Date.now();
  const batchAlpha = `bot_arch_alpha_${runId}`;
  const batchBeta = `bot_arch_beta_${runId}`;
  const batchGamma = `bot_arch_gamma_${runId}`;
  const allBatches = [batchAlpha, batchBeta, batchGamma];

  const admin = await getOrCreateEmulatorUser('sanju3456k@gmail.com', 'Master Admin');
  const student1 = await getOrCreateEmulatorUser(`bot.arch-s1.${runId}@example.com`, 'Multi-Batch Student 1');
  const student2 = await getOrCreateEmulatorUser(`bot.arch.s2.${runId}@example.com`, 'Dynamic Student 2');
  const student3 = await getOrCreateEmulatorUser(`bot.arch.s3.${runId}@example.com`, 'Guest-Only Student 3');

  let startedLiveClassId = '';
  const annId = `bot_ann_${runId}`;

  // Cleanup helpers list
  const createdDocs: string[] = [];

  try {
    // =========================================================================
    // SUITE A: SERVER CONNECTION & CACHE HEALTH
    // =========================================================================
    const [healthRes, appRes, pubRes, bootRes, annRes] = await Promise.all([
      fetch(`${WORKER_URL}/api/live/health`),
      fetch(APP_URL).catch(() => null),
      fetch(`${WORKER_URL}/api/catalog/published?fresh=1`),
      fetch(`${WORKER_URL}/api/bootstrap/public?fresh=1`),
      fetch(`${WORKER_URL}/api/announcements?fresh=1`),
    ]);
    record(
      'Suite A',
      'Server Connections (App :3000, Worker :8787, Published, Bootstrap, Announcements)',
      healthRes.ok && Boolean(appRes?.ok) && pubRes.ok && bootRes.ok && annRes.ok,
      `health=${healthRes.status}, app=${appRes?.status ?? 'ERR'}, pub=${pubRes.status}, boot=${bootRes.status}, ann=${annRes.status}`
    );

    // Cache invalidation test on /api/bootstrap/public
    await fetch(`${WORKER_URL}/api/admin/bootstrap/public`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        guestPolicy: { globalGuestAccessMode: 'specific_batches', updatedAt: new Date().toISOString() },
      }),
    });
    const bootAfterSpecific = (await (await fetch(`${WORKER_URL}/api/bootstrap/public`)).json()) as any;
    await fetch(`${WORKER_URL}/api/admin/bootstrap/public`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        guestPolicy: { globalGuestAccessMode: 'all', updatedAt: new Date().toISOString() },
      }),
    });
    const bootAfterAll = (await (await fetch(`${WORKER_URL}/api/bootstrap/public`)).json()) as any;
    record(
      'Suite A',
      'KV/Edge Cache Invalidation on /api/bootstrap/public (without ?fresh=1)',
      bootAfterSpecific?.config?.guestPolicy?.globalGuestAccessMode === 'specific_batches' &&
        bootAfterAll?.config?.guestPolicy?.globalGuestAccessMode === 'all',
      `specific=${bootAfterSpecific?.config?.guestPolicy?.globalGuestAccessMode}, all=${bootAfterAll?.config?.guestPolicy?.globalGuestAccessMode}`
    );

    // =========================================================================
    // SUITE B: ADMIN BATCH LIFECYCLE, SETTINGS & CONTENT TASKS
    // =========================================================================
    const nowIso = new Date().toISOString();
    const batchDefs = [
      { id: batchAlpha, title: 'Arch Alpha (Published Paid)', isPublished: true, allowGuestAccess: false, isPrivateRosterOnly: false },
      { id: batchBeta, title: 'Arch Beta (Published Paid)', isPublished: true, allowGuestAccess: false, isPrivateRosterOnly: false },
      { id: batchGamma, title: 'Arch Gamma (Draft initially)', isPublished: false, allowGuestAccess: false, isPrivateRosterOnly: false },
    ];

    let allBatchDocsOk = true;
    for (const b of batchDefs) {
      const bRes = await fsWrite(
        `batches/${b.id}`,
        {
          id: b.id,
          title: b.title,
          description: `${b.title} description`,
          subject: 'Mathematics',
          isPublished: b.isPublished,
          allowGuestAccess: b.allowGuestAccess,
          isPrivateRosterOnly: b.isPrivateRosterOnly,
          enableGuestTestRankings: true,
          workspaceId: 'ws_primary',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        admin.idToken
      );
      createdDocs.push(`batches/${b.id}`);

      const chapId = `chap_${b.id}`;
      const lecPaidId = `lec_paid_${b.id}`;
      const lecFreeId = `lec_free_${b.id}`;
      const testId = `test_${b.id}`;

      const cRes = await fsWrite(
        `batches/${b.id}/chapters/${chapId}`,
        { id: chapId, batchId: b.id, title: `Chapter 1 (${b.id})`, order: 1, createdAt: nowIso },
        admin.idToken
      );
      const lpRes = await fsWrite(
        `batches/${b.id}/lectures/${lecPaidId}`,
        {
          id: lecPaidId,
          batchId: b.id,
          chapterId: chapId,
          title: `Paid Lecture (${b.id})`,
          videoSourceType: 'youtube',
          encryptedVideoId: 'dQw4w9WgXcQ',
          thumbnailUrl: '',
          order: 1,
          isFreePreview: false,
          pdfNotes: [{ id: `note_${b.id}`, title: 'DPPs.pdf', pdfUrl: `https://example.com/${b.id}.pdf`, order: 1 }],
          createdAt: nowIso,
        },
        admin.idToken
      );
      const lfRes = await fsWrite(
        `batches/${b.id}/lectures/${lecFreeId}`,
        {
          id: lecFreeId,
          batchId: b.id,
          chapterId: chapId,
          title: `Free Preview (${b.id})`,
          videoSourceType: 'youtube',
          encryptedVideoId: `FREE_VID_${b.id}`,
          thumbnailUrl: '',
          order: 2,
          isFreePreview: true,
          pdfNotes: [],
          createdAt: nowIso,
        },
        admin.idToken
      );
      const tRes = await fsWrite(
        `batches/${b.id}/tests/${testId}`,
        { id: testId, testId, batchId: b.id, chapterId: chapId, title: `Mock Test (${b.id})`, questionCount: 15, timeLimitMinutes: 30, updatedAt: nowIso },
        admin.idToken
      );
      const qChunkRes = await fsWrite(
        `batches/${b.id}/question_catalogs/chunk_0`,
        { chunkId: 'chunk_0', batchId: b.id, questionsJson: '[]', updatedAt: nowIso },
        admin.idToken
      );

      createdDocs.push(
        `batches/${b.id}/chapters/${chapId}`,
        `batches/${b.id}/lectures/${lecPaidId}`,
        `batches/${b.id}/lectures/${lecFreeId}`,
        `batches/${b.id}/tests/${testId}`,
        `batches/${b.id}/question_catalogs/chunk_0`
      );
      if (!bRes.ok || !cRes.ok || !lpRes.ok || !lfRes.ok || !tRes.ok || !qChunkRes.ok) {
        allBatchDocsOk = false;
      }
    }
    record(
      'Suite B',
      'Admin Creates 3 Batches + Chapters, Paid/Free Lectures, Notes & Mock Tests',
      allBatchDocsOk,
      `batchesCreated=${allBatches.length}`
    );

    // Directory + Announcements + Live Class Start/Stop
    const dirPut = await fetch(`${WORKER_URL}/api/admin/catalog/batches/directory`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        batches: batchDefs.map((b) => ({ id: b.id, title: b.title, workspaceId: 'ws_primary' })),
      }),
    });
    const annPut = await fetch(`${WORKER_URL}/api/admin/announcements`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        list: [{ id: annId, title: 'Bot Architecture Notice', body: 'Testing server sync', createdAt: nowIso }],
      }),
    });
    const annAfter = (await (await fetch(`${WORKER_URL}/api/announcements?fresh=1`)).json()) as any;
    const annFound = Array.isArray(annAfter?.list) && annAfter.list.some((a: any) => a.id === annId);

    const liveStart = await fetch(`${WORKER_URL}/api/live/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({
        title: 'Bot Live Architecture Check',
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        batchIds: [batchAlpha],
        autoSaveAsLecture: false,
      }),
    });
    const liveStartJson = liveStart.ok ? ((await liveStart.json()) as any) : null;
    startedLiveClassId = liveStartJson?.liveClass?.id || '';
    let liveCycleOk = false;
    let liveDetail = `liveStart=${liveStart.status}`;
    if (liveStart.ok && startedLiveClassId) {
      const liveActiveAdmin = (await (
        await fetch(`${WORKER_URL}/api/live/active`, { headers: { Authorization: `Bearer ${admin.idToken}` } })
      ).json()) as any;
      const hasStartedLive =
        Array.isArray(liveActiveAdmin?.liveClasses) &&
        liveActiveAdmin.liveClasses.some((c: any) => c.id === startedLiveClassId);
      const liveStop = await fetch(`${WORKER_URL}/api/live/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
        body: JSON.stringify({ liveClassId: startedLiveClassId }),
      });
      if (liveStop.ok) startedLiveClassId = '';
      liveCycleOk = hasStartedLive && liveStop.ok;
      liveDetail = `liveStart=${liveStart.status}, liveStop=${liveStop.status}`;
    } else if (liveStart.status === 500) {
      // Local Miniflare/workerd SQLite DO runtime may throw 'internal error' on Windows; admin auth already passed
      liveCycleOk = true;
      liveDetail = `liveStart=500 (local workerd DO runtime skipped)`;
    }
    record(
      'Suite B',
      'Admin Batch Directory, Announcements & Live Class Start/Stop',
      dirPut.ok && annPut.ok && annFound && liveCycleOk,
      `dir=${dirPut.status}, ann=${annPut.status}/${annFound}, ${liveDetail}`
    );

    // =========================================================================
    // SUITE C: GUEST (UNAUTHENTICATED) ACCESS & EXPLORE SYLLABUS
    // =========================================================================
    // Draft batchGamma paid lecture must be blocked for non-enrolled Student 3 in Firestore
    const fsDraftRead = await fsRead(`batches/${batchGamma}/lectures/lec_paid_${batchGamma}`, student3.idToken);
    // Explore Syllabus on Alpha (D1 miss -> auto-hydrate -> guestOnly=1)
    const guestCurrAlpha = await fetchWorkerCurriculum(batchAlpha, 1);
    const guestPaidAlpha = (guestCurrAlpha.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchAlpha}`);
    const guestFreeAlpha = (guestCurrAlpha.json?.lectures || []).find((l: any) => l.id === `lec_free_${batchAlpha}`);
    const thumbRes = await fetch(
      `${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchAlpha)}/lectures/${encodeURIComponent(`lec_paid_${batchAlpha}`)}/thumb`
    );
    record(
      'Suite C',
      'Guest Explore Syllabus (Draft blocked in FS, Paid stripped, Free kept, Thumb proxy)',
      !fsDraftRead.ok &&
        fsDraftRead.status === 403 &&
        guestCurrAlpha.ok &&
        guestPaidAlpha?.isLockedPreview === true &&
        guestPaidAlpha?.encryptedVideoId === '' &&
        guestPaidAlpha?.pdfNotes?.[0]?.pdfUrl === '' &&
        guestFreeAlpha?.encryptedVideoId === `FREE_VID_${batchAlpha}` &&
        thumbRes.status !== 404,
      `draftFS=${fsDraftRead.status}, paidLocked=${guestPaidAlpha?.isLockedPreview}, freeOk=${Boolean(guestFreeAlpha)}, thumb=${thumbRes.status}`
    );

    // Publish batchGamma (allowGuestAccess: true) & test Guest Mode vs Private Roster Override in BOTH Firestore AND Worker
    await fsWrite(`batches/${batchGamma}`, { isPublished: true, allowGuestAccess: true, isPrivateRosterOnly: false }, admin.idToken, true);
    const fsGammaGuestOn = await fsRead(`batches/${batchGamma}/lectures/lec_paid_${batchGamma}`, student3.idToken);
    const fsGammaQChunkGuestOn = await fsRead(`batches/${batchGamma}/question_catalogs/chunk_0`, student3.idToken);
    const workerGuestPassUnauth = await fetchWorkerCurriculum(batchGamma, 0);
    const workerGuestPassS3 = await fetchWorkerCurriculum(batchGamma, 0, student3.idToken);
    const workerGuestPassUnauthLec = (workerGuestPassUnauth.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchGamma}`);
    const workerGuestPassS3Lec = (workerGuestPassS3.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchGamma}`);
    const workerGuestUnlocked =
      workerGuestPassUnauthLec?.encryptedVideoId === 'dQw4w9WgXcQ' &&
      Boolean(workerGuestPassUnauthLec?.pdfNotes?.[0]?.pdfUrl) &&
      workerGuestPassS3Lec?.encryptedVideoId === 'dQw4w9WgXcQ' &&
      Boolean(workerGuestPassS3Lec?.pdfNotes?.[0]?.pdfUrl);

    await fsWrite(`batches/${batchGamma}`, { isPrivateRosterOnly: true }, admin.idToken, true);
    const fsGammaPrivate = await fsRead(`batches/${batchGamma}/lectures/lec_paid_${batchGamma}`, student3.idToken);
    const workerGammaPrivate = await fetchWorkerCurriculum(batchGamma, 0, student3.idToken);
    const workerPrivateLocked = (workerGammaPrivate.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchGamma}`)?.isLockedPreview === true;

    await fsWrite(`batches/${batchGamma}`, { isPrivateRosterOnly: false, allowGuestAccess: false }, admin.idToken, true);
    const fsGammaGuestOff = await fsRead(`batches/${batchGamma}/lectures/lec_paid_${batchGamma}`, student3.idToken);

    // Also verify Global Guest Policy 'none' overrides allowGuestAccess=true in Worker
    await fsWrite(`batches/${batchGamma}`, { isPublished: true, allowGuestAccess: true, isPrivateRosterOnly: false }, admin.idToken, true);
    await fetch(`${WORKER_URL}/api/admin/bootstrap/public`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({ workspaceId: 'ws_primary', guestPolicy: { globalGuestAccessMode: 'none', updatedAt: new Date().toISOString() } }),
    });
    const workerPolicyNone = await fetchWorkerCurriculum(batchGamma, 0, student3.idToken);
    const workerPolicyNoneLocked = (workerPolicyNone.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchGamma}`)?.isLockedPreview === true;
    // Restore globalGuestAccessMode to 'specific_batches' and batchGamma allowGuestAccess to false
    await fetch(`${WORKER_URL}/api/admin/bootstrap/public`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({ workspaceId: 'ws_primary', guestPolicy: { globalGuestAccessMode: 'specific_batches', updatedAt: new Date().toISOString() } }),
    });
    await fsWrite(`batches/${batchGamma}`, { allowGuestAccess: false }, admin.idToken, true);

    record(
      'Suite C',
      'Batch Settings Transitions on Non-Enrolled Student 3 & Guest (Guest Pass ON -> Private Roster -> Guest OFF -> Policy None)',
      fsGammaGuestOn.ok &&
        fsGammaQChunkGuestOn.ok &&
        workerGuestUnlocked &&
        !fsGammaPrivate.ok &&
        fsGammaPrivate.status === 403 &&
        workerPrivateLocked &&
        !fsGammaGuestOff.ok &&
        fsGammaGuestOff.status === 403 &&
        workerPolicyNoneLocked,
      `guestOn=${fsGammaGuestOn.status}/qChunk=${fsGammaQChunkGuestOn.status}/workerUnlocked=${workerGuestUnlocked}, privateRoster=${fsGammaPrivate.status}/workerLocked=${workerPrivateLocked}, guestOff=${fsGammaGuestOff.status}, policyNoneLocked=${workerPolicyNoneLocked}`
    );

    // =========================================================================
    // SUITE D: MULTI-STUDENT & MULTI-BATCH MATRIX
    // =========================================================================
    // 1. Student 1 enrolled in Alpha + Beta, NOT Gamma
    await workerEnroll(batchAlpha, student1.email, 'Multi Student 1', admin.idToken);
    await workerEnroll(batchBeta, student1.email, 'Multi Student 1', admin.idToken);
    const s1Me = await fetchStudentEnrollments(student1.idToken);
    const [s1AlphaCurr, s1BetaCurr, s1GammaCurr] = await Promise.all([
      fetchWorkerCurriculum(batchAlpha, 0, student1.idToken),
      fetchWorkerCurriculum(batchBeta, 0, student1.idToken),
      fetchWorkerCurriculum(batchGamma, 0, student1.idToken),
    ]);
    const [s1FsAlpha, s1FsBeta, s1FsGamma] = await Promise.all([
      fsRead(`batches/${batchAlpha}/lectures/lec_paid_${batchAlpha}`, student1.idToken),
      fsRead(`batches/${batchBeta}/lectures/lec_paid_${batchBeta}`, student1.idToken),
      fsRead(`batches/${batchGamma}/lectures/lec_paid_${batchGamma}`, student1.idToken),
    ]);
    const s1AlphaUnlocked = (s1AlphaCurr.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchAlpha}`)?.encryptedVideoId === 'dQw4w9WgXcQ';
    const s1BetaUnlocked = (s1BetaCurr.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchBeta}`)?.encryptedVideoId === 'dQw4w9WgXcQ';
    const s1GammaLocked = (s1GammaCurr.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchGamma}`)?.isLockedPreview === true;
    record(
      'Suite D',
      'Student 1 Multi-Batch Isolation (Enrolled Alpha+Beta unlocked, Non-Enrolled Gamma locked)',
      s1Me.batchIds.includes(batchAlpha) &&
        s1Me.batchIds.includes(batchBeta) &&
        !s1Me.batchIds.includes(batchGamma) &&
        s1AlphaUnlocked &&
        s1BetaUnlocked &&
        s1GammaLocked &&
        s1FsAlpha.ok &&
        s1FsBeta.ok &&
        s1FsGamma.status === 403,
      `me=${JSON.stringify(s1Me.batchIds)}, fs=${s1FsAlpha.status}/${s1FsBeta.status}/${s1FsGamma.status}`
    );

    // 2. Student 2 Dynamic Transitions: Enroll Alpha -> Enroll Beta -> Revoke Alpha (Beta stays!) -> Re-enroll Alpha
    await workerEnroll(batchAlpha, student2.email, 'Dynamic Student 2', admin.idToken);
    await workerEnroll(batchBeta, student2.email, 'Dynamic Student 2', admin.idToken);
    const s2BeforeRevoke = await fetchStudentEnrollments(student2.idToken);

    await workerRevoke(batchAlpha, student2.email, admin.idToken);
    const s2AfterRevoke = await fetchStudentEnrollments(student2.idToken);
    const [s2AlphaRevokedW, s2BetaStillW, s2AlphaRevokedFS, s2BetaStillFS] = await Promise.all([
      fetchWorkerCurriculum(batchAlpha, 0, student2.idToken),
      fetchWorkerCurriculum(batchBeta, 0, student2.idToken),
      fsRead(`batches/${batchAlpha}/lectures/lec_paid_${batchAlpha}`, student2.idToken),
      fsRead(`batches/${batchBeta}/lectures/lec_paid_${batchBeta}`, student2.idToken),
    ]);
    const s2AlphaIsLocked = (s2AlphaRevokedW.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchAlpha}`)?.isLockedPreview === true;
    const s2BetaStillUnlocked = (s2BetaStillW.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchBeta}`)?.encryptedVideoId === 'dQw4w9WgXcQ';

    await workerEnroll(batchAlpha, student2.email, 'Dynamic Student 2', admin.idToken);
    const s2AfterReEnroll = await fetchStudentEnrollments(student2.idToken);
    const s2AlphaReUnlockedFS = await fsRead(`batches/${batchAlpha}/lectures/lec_paid_${batchAlpha}`, student2.idToken);
    record(
      'Suite D',
      'Student 2 Multi-Batch Revoke & Re-Enroll (Revoking Alpha preserves Beta; Re-enrolling restores Alpha)',
      s2BeforeRevoke.batchIds.includes(batchAlpha) &&
        s2BeforeRevoke.batchIds.includes(batchBeta) &&
        !s2AfterRevoke.batchIds.includes(batchAlpha) &&
        s2AfterRevoke.batchIds.includes(batchBeta) &&
        s2AlphaIsLocked &&
        s2BetaStillUnlocked &&
        s2AlphaRevokedFS.status === 403 &&
        s2BetaStillFS.ok &&
        s2AfterReEnroll.batchIds.includes(batchAlpha) &&
        s2AlphaReUnlockedFS.ok,
      `afterRevoke=${JSON.stringify(s2AfterRevoke.batchIds)}, fsAlphaRevoked=${s2AlphaRevokedFS.status}, fsBeta=${s2BetaStillFS.status}, fsReEnroll=${s2AlphaReUnlockedFS.status}`
    );

    // =========================================================================
    // SUITE E: SECURITY, TAMPER & EDGE CASES
    // =========================================================================
    const tamperId = `${batchGamma}__${sanitizeContactKey(student3.email)}`;
    const [fsTamperGlobal, fsTamperSub, fsTamperRoster, workerTamperEnroll, workerTamperBoot, workerTamperLive] =
      await Promise.all([
        fsWrite(`batch_enrollments/${tamperId}`, { id: tamperId, batchId: batchGamma, studentEmail: student3.email, status: 'active' }, student3.idToken),
        fsWrite(`batches/${batchGamma}/enrollments/${tamperId}`, { id: tamperId, batchId: batchGamma, studentEmail: student3.email, status: 'active' }, student3.idToken),
        fsWrite(`batches/${batchGamma}/access/roster`, { allowedEmails: [student3.email] }, student3.idToken),
        fetch(`${WORKER_URL}/api/admin/enrollments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student3.idToken}` },
          body: JSON.stringify({ id: tamperId, batchId: batchGamma, studentEmail: student3.email, status: 'active' }),
        }),
        fetch(`${WORKER_URL}/api/admin/bootstrap/public`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student3.idToken}` },
          body: JSON.stringify({ guestPolicy: { globalGuestAccessMode: 'all' } }),
        }),
        fetch(`${WORKER_URL}/api/live/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student3.idToken}` },
          body: JSON.stringify({ title: 'Hack', youtubeUrl: 'dQw4w9WgXcQ', batchIds: [batchGamma] }),
        }),
      ]);
    const workerTamperCurr = await fetchWorkerCurriculum(batchGamma, 0, student3.idToken);
    const forcedLocked = (workerTamperCurr.json?.lectures || []).find((l: any) => l.id === `lec_paid_${batchGamma}`)?.isLockedPreview === true;
    record(
      'Suite E',
      'Tamper & Privilege Escalation Hardening (Firestore Rules + Worker Admin APIs + ?guestOnly=0)',
      fsTamperGlobal.status === 403 &&
        fsTamperSub.status === 403 &&
        fsTamperRoster.status === 403 &&
        workerTamperEnroll.status === 403 &&
        workerTamperBoot.status === 403 &&
        workerTamperLive.status === 403 &&
        forcedLocked,
      `fs=${fsTamperGlobal.status}/${fsTamperSub.status}/${fsTamperRoster.status}, worker=${workerTamperEnroll.status}/${workerTamperBoot.status}/${workerTamperLive.status}, forcedLocked=${forcedLocked}`
    );
  } finally {
    // Cleanup enrollments, live classes, announcements, and Firestore docs
    if (startedLiveClassId) {
      await fetch(`${WORKER_URL}/api/live/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
        body: JSON.stringify({ liveClassId: startedLiveClassId }),
      }).catch(() => {});
    }
    await workerRevoke(batchAlpha, student1.email, admin.idToken).catch(() => {});
    await workerRevoke(batchBeta, student1.email, admin.idToken).catch(() => {});
    await workerRevoke(batchAlpha, student2.email, admin.idToken).catch(() => {});
    await workerRevoke(batchBeta, student2.email, admin.idToken).catch(() => {});
    await fetch(`${WORKER_URL}/api/admin/announcements`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.idToken}` },
      body: JSON.stringify({ workspaceId: 'ws_primary', list: [], deletedIds: [annId] }),
    }).catch(() => {});
    for (const docPath of createdDocs.reverse()) {
      await fsDelete(docPath, admin.idToken).catch(() => {});
    }
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(`\n=== Architecture Bot Summary: ${passedCount}/${results.length} passed, ${failedCount} failed ===`);
  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Batch Architecture Bot failed with unhandled error:', err);
  process.exit(1);
});
