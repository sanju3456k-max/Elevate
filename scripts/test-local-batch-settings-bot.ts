import fs from 'fs';
import path from 'path';

const WORKER_URL = process.env.VITE_LIVE_API_URL || 'http://127.0.0.1:8787';
const AUTH_EMULATOR = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`;
const FIRESTORE_EMULATOR = `http://${process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'}`;

const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
const fbConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const PROJECT_ID: string = fbConfig.projectId;
const API_KEY: string = fbConfig.apiKey || 'fake-api-key';

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];

function record(name: string, passed: boolean, detail: string) {
  results.push({ name, passed, detail });
  const icon = passed ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${name} — ${detail}`);
}

async function getOrCreateEmulatorUser(email: string, _password: string, displayName: string): Promise<{ uid: string; idToken: string; email: string }> {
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

async function fsRead(docPath: string, bearerToken: string) {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents/${docPath}`,
    {
      headers: { Authorization: `Bearer ${bearerToken}` },
    }
  );
  return { ok: res.ok, status: res.status, data: res.ok ? await res.json() : null };
}

async function fsDelete(docPath: string, bearerToken: string) {
  return fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents/${docPath}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bearerToken}` },
    }
  );
}

function sanitizeContactKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

async function main() {
  const ts = Date.now();
  const batchId = `bot_batch_${ts}`;
  const chapId = `bot_chap_${ts}`;
  const lecPaidId = `bot_lec_paid_${ts}`;
  const lecFreeId = `bot_lec_free_${ts}`;
  const testId = `bot_test_${ts}`;

  console.log(`\n=== Local Batch Settings & Enrollment Bot (${batchId}) ===`);

  // 0. Health check local stack
  const healthRes = await fetch(`${WORKER_URL}/api/live/health`).catch(() => null);
  if (!healthRes || !healthRes.ok) {
    console.error(`Local Worker unreachable at ${WORKER_URL}. Start 'npm run local:stack' first.`);
    process.exit(1);
  }

  // 1. Provision Emulator Accounts
  const adminUser = await getOrCreateEmulatorUser('sanju3456k@gmail.com', 'AdminPass123!', 'Sanju Master');
  const studentA = await getOrCreateEmulatorUser(`bot_student_a_${ts}@example.com`, 'StudentPass123!', 'Bot Student A');
  const studentB = await getOrCreateEmulatorUser(`bot_student_b_${ts}@example.com`, 'StudentPass123!', 'Bot Student B');
  record('Auth Emulator Provisioning', true, `Admin=${adminUser.email}, StudentA=${studentA.email}, StudentB=${studentB.email}`);

  try {
    // 2. Create Draft Batch + Content in Firestore
    const nowIso = new Date().toISOString();
    const createBatch = await fsWrite(
      `batches/${batchId}`,
      {
        id: batchId,
        title: `Bot Test Batch ${ts}`,
        tagline: 'Automated verification batch',
        description: 'Testing all batch settings and enrollments',
        category: 'Mathematics',
        price: 999,
        originalPrice: 1999,
        bannerUrl: '',
        thumbnailUrl: '',
        validityDays: 365,
        startDate: nowIso,
        rating: 5,
        enrolledStudentsCount: 0,
        isPublished: false,
        allowGuestAccess: false,
        enableGuestTestRankings: false,
        isPrivateRosterOnly: false,
        workspaceId: 'ws_primary',
        ownerEmail: adminUser.email,
      },
      adminUser.idToken
    );
    record('Admin Create Draft Batch (Firestore)', createBatch.ok, `status=${createBatch.status}`);

    const createChap = await fsWrite(
      `batches/${batchId}/chapters/${chapId}`,
      {
        id: chapId,
        batchId,
        subjectId: 'sub_math_01',
        title: 'Chapter 1: Calculus',
        description: 'Core calculus folder',
        order: 1,
        testIds: [testId],
        pdfNotes: [
          { id: `note_chap_${ts}`, title: 'Formula Sheet PDF', pdfUrl: 'https://secret.example/chap.pdf', order: 1, isFreePreview: false },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      adminUser.idToken
    );
    const createPaidLec = await fsWrite(
      `batches/${batchId}/lectures/${lecPaidId}`,
      {
        id: lecPaidId,
        batchId,
        subjectId: 'sub_math_01',
        chapterId: chapId,
        title: 'Paid Lecture 1',
        description: 'Locked paid lecture',
        durationMinutes: 45,
        videoSourceType: 'youtube',
        encryptedVideoId: 'SECRET_ENC_VIDEO_123',
        thumbnailUrl: '',
        order: 1,
        isFreePreview: false,
        pdfNotes: [
          { id: `note_lec_${ts}`, title: 'DPP 1 PDF', pdfUrl: 'https://secret.example/dpp1.pdf', order: 1, isFreePreview: false },
        ],
        createdAt: nowIso,
      },
      adminUser.idToken
    );
    const createFreeLec = await fsWrite(
      `batches/${batchId}/lectures/${lecFreeId}`,
      {
        id: lecFreeId,
        batchId,
        subjectId: 'sub_math_01',
        chapterId: chapId,
        title: 'Free Demo Lecture',
        description: 'Public demo',
        durationMinutes: 15,
        videoSourceType: 'youtube',
        encryptedVideoId: 'PUBLIC_DEMO_VIDEO_456',
        thumbnailUrl: '',
        order: 2,
        isFreePreview: true,
        pdfNotes: [],
        createdAt: nowIso,
      },
      adminUser.idToken
    );
    const createTest = await fsWrite(
      `batches/${batchId}/tests/${testId}`,
      {
        testId,
        id: testId,
        batchId,
        chapterId: chapId,
        title: 'Calculus Mock Test 1',
        topic: 'Calculus',
        questionCount: 10,
        timeLimitMinutes: 30,
        updatedAt: nowIso,
      },
      adminUser.idToken
    );
    record(
      'Admin Add Batch Content (Chapter, Paid/Free Lectures, Notes, Test)',
      createChap.ok && createPaidLec.ok && createFreeLec.ok && createTest.ok,
      `chap=${createChap.status}, paidLec=${createPaidLec.status}, freeLec=${createFreeLec.status}, test=${createTest.status}`
    );

    // 3. Verify Firestore-to-D1 Auto-Hydration BEFORE manual D1 PUT (Explore Syllabus fix!)
    const autoHydrateRes = await fetch(
      `${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=1&fresh=1`
    );
    const autoHydrateJson = autoHydrateRes.ok ? ((await autoHydrateRes.json()) as any) : null;
    const hydratedChapCount = Array.isArray(autoHydrateJson?.chapters) ? autoHydrateJson.chapters.length : 0;
    const hydratedLecCount = Array.isArray(autoHydrateJson?.lectures) ? autoHydrateJson.lectures.length : 0;
    const hydratedPaidLec = (autoHydrateJson?.lectures || []).find((l: any) => l.id === lecPaidId);
    const hydratedFreeLec = (autoHydrateJson?.lectures || []).find((l: any) => l.id === lecFreeId);
    const paidStripped =
      hydratedPaidLec &&
      hydratedPaidLec.isLockedPreview === true &&
      hydratedPaidLec.encryptedVideoId === '' &&
      hydratedPaidLec.pdfNotes?.[0]?.pdfUrl === '' &&
      String(hydratedPaidLec.thumbnailUrl || '').includes(`/api/catalog/batches/${encodeURIComponent(batchId)}/lectures/${encodeURIComponent(lecPaidId)}/thumb`);
    const freeKept = hydratedFreeLec && hydratedFreeLec.encryptedVideoId === 'PUBLIC_DEMO_VIDEO_456';
    record(
      'Explore Syllabus Auto-Hydration (D1 miss -> Firestore -> sanitized guestOnly=1)',
      autoHydrateRes.ok && hydratedChapCount === 1 && hydratedLecCount === 2 && Boolean(paidStripped) && Boolean(freeKept),
      `status=${autoHydrateRes.status}, chaps=${hydratedChapCount}, lecs=${hydratedLecCount}, paidStripped=${Boolean(paidStripped)}, freeKept=${Boolean(freeKept)}`
    );

    // 4. Publish batch & verify Firestore Rules block non-enrolled Student B from reading paid lecture
    await fsWrite(`batches/${batchId}`, { isPublished: true }, adminUser.idToken, true);
    const fsStudentBPaidRead = await fsRead(`batches/${batchId}/lectures/${lecPaidId}`, studentB.idToken);
    const fsStudentBFreeRead = await fsRead(`batches/${batchId}/lectures/${lecFreeId}`, studentB.idToken);
    record(
      'Published Batch Firestore Rules (Paid Lecture blocked, Free Preview allowed for non-enrolled Student B)',
      !fsStudentBPaidRead.ok && fsStudentBPaidRead.status === 403 && fsStudentBFreeRead.ok,
      `paidReadStatus=${fsStudentBPaidRead.status}, freeReadStatus=${fsStudentBFreeRead.status}`
    );

    // 5. Tamper / Self-Enroll Hardening Checks (Student B)
    const tamperEnrollId = `${batchId}__${sanitizeContactKey(studentB.email)}`;
    const fsTamperEnroll = await fsWrite(
      `batch_enrollments/${tamperEnrollId}`,
      {
        id: tamperEnrollId,
        batchId,
        studentEmail: studentB.email,
        status: 'active',
      },
      studentB.idToken
    );
    const workerTamperEnroll = await fetch(`${WORKER_URL}/api/admin/enrollments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentB.idToken}`,
      },
      body: JSON.stringify({
        id: tamperEnrollId,
        batchId,
        studentEmail: studentB.email,
        status: 'active',
        workspaceId: 'ws_primary',
      }),
    });
    const workerTamperUnlock = await fetch(
      `${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=0&fresh=1`,
      { headers: { Authorization: `Bearer ${studentB.idToken}` } }
    );
    const tamperUnlockJson = workerTamperUnlock.ok ? ((await workerTamperUnlock.json()) as any) : null;
    const tamperPaidLec = (tamperUnlockJson?.lectures || []).find((l: any) => l.id === lecPaidId);
    const workerForcedGuest = tamperPaidLec && tamperPaidLec.encryptedVideoId === '' && tamperPaidLec.isLockedPreview === true;
    record(
      'Self-Enrollment & Tamper Hardening (Student B blocked in Firestore Rules, Worker Admin API, & guestOnly=0 forced sanitized)',
      !fsTamperEnroll.ok && fsTamperEnroll.status === 403 && workerTamperEnroll.status === 403 && Boolean(workerForcedGuest),
      `fsSelfEnroll=${fsTamperEnroll.status}, workerAdminEnroll=${workerTamperEnroll.status}, workerForcedGuest=${Boolean(workerForcedGuest)}`
    );

    // 6. Free Guest Mode Toggle (`allowGuestAccess: true` vs `false`) & Global Guest Policy
    await fsWrite(`batches/${batchId}`, { allowGuestAccess: true, enableGuestTestRankings: true }, adminUser.idToken, true);
    const fsGuestOnRead = await fsRead(`batches/${batchId}/lectures/${lecPaidId}`, studentB.idToken);
    await fsWrite(`batches/${batchId}`, { allowGuestAccess: false }, adminUser.idToken, true);
    const fsGuestOffRead = await fsRead(`batches/${batchId}/lectures/${lecPaidId}`, studentB.idToken);

    const putPolicyRes = await fetch(`${WORKER_URL}/api/admin/bootstrap/public`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminUser.idToken}`,
      },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        guestPolicy: { globalGuestAccessMode: 'specific_batches', updatedAt: new Date().toISOString() },
      }),
    });
    const getPolicyRes = await fetch(`${WORKER_URL}/api/bootstrap/public?fresh=1`);
    const getPolicyJson = getPolicyRes.ok ? ((await getPolicyRes.json()) as any) : null;
    const policyMode = getPolicyJson?.config?.guestPolicy?.globalGuestAccessMode;
    record(
      'Free Guest Mode & Global Guest Policy (allowGuestAccess ON/OFF + /api/bootstrap/public)',
      fsGuestOnRead.ok && !fsGuestOffRead.ok && putPolicyRes.ok && policyMode === 'specific_batches',
      `guestOnRead=${fsGuestOnRead.status}, guestOffRead=${fsGuestOffRead.status}, policyMode=${policyMode}`
    );

    // 7. Admin Enrolls Student A (Dual-Write D1 + Firestore) & Verifies Access
    const enrollAId = `${batchId}__${sanitizeContactKey(studentA.email)}`;
    const d1EnrollRes = await fetch(`${WORKER_URL}/api/admin/enrollments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminUser.idToken}`,
      },
      body: JSON.stringify({
        id: enrollAId,
        batchId,
        studentName: 'Bot Student A',
        studentEmail: studentA.email,
        status: 'active',
        enrolledAt: nowIso,
        workspaceId: 'ws_primary',
      }),
    });
    const fsEnrollRes = await fsWrite(
      `batch_enrollments/${enrollAId}`,
      {
        id: enrollAId,
        batchId,
        studentName: 'Bot Student A',
        studentEmail: studentA.email,
        status: 'active',
        enrolledAt: nowIso,
        workspaceId: 'ws_primary',
      },
      adminUser.idToken
    );

    const studentAEnrollmentsRes = await fetch(`${WORKER_URL}/api/enrollments/me`, {
      headers: { Authorization: `Bearer ${studentA.idToken}` },
    });
    const studentAEnrollmentsJson = (await studentAEnrollmentsRes.json()) as any;
    const isListedInMe = Array.isArray(studentAEnrollmentsJson?.batchIds) && studentAEnrollmentsJson.batchIds.includes(batchId);

    const studentACurrRes = await fetch(
      `${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=0&fresh=1`,
      { headers: { Authorization: `Bearer ${studentA.idToken}` } }
    );
    const studentACurrJson = (await studentACurrRes.json()) as any;
    const studentAPaidLec = (studentACurrJson?.lectures || []).find((l: any) => l.id === lecPaidId);
    const workerUnlockedForA = studentAPaidLec && studentAPaidLec.encryptedVideoId === 'SECRET_ENC_VIDEO_123';
    const fsStudentAPaidRead = await fsRead(`batches/${batchId}/lectures/${lecPaidId}`, studentA.idToken);
    record(
      'Admin Enroll Student A (D1 + Firestore dual-write, /api/enrollments/me, unlocked Worker & Firestore access)',
      d1EnrollRes.ok && fsEnrollRes.ok && isListedInMe && Boolean(workerUnlockedForA) && fsStudentAPaidRead.ok,
      `d1=${d1EnrollRes.status}, fs=${fsEnrollRes.status}, inMe=${isListedInMe}, workerUnlocked=${Boolean(workerUnlockedForA)}, fsRead=${fsStudentAPaidRead.status}`
    );

    // 8. Roster Exclusive (`isPrivateRosterOnly: true`) Overrides `allowGuestAccess: true`
    await fsWrite(`batches/${batchId}`, { isPrivateRosterOnly: true, allowGuestAccess: true }, adminUser.idToken, true);
    const fsPrivateStudentB = await fsRead(`batches/${batchId}/lectures/${lecPaidId}`, studentB.idToken);
    const fsPrivateStudentA = await fsRead(`batches/${batchId}/lectures/${lecPaidId}`, studentA.idToken);
    record(
      'Roster Exclusive (isPrivateRosterOnly=true blocks Student B even when allowGuestAccess=true, allows enrolled Student A)',
      !fsPrivateStudentB.ok && fsPrivateStudentB.status === 403 && fsPrivateStudentA.ok,
      `studentBStatus=${fsPrivateStudentB.status}, studentAStatus=${fsPrivateStudentA.status}`
    );

    // 9. Revoke Student A Enrollment -> Immediate Loss of Access
    const d1RevokeRes = await fetch(`${WORKER_URL}/api/admin/enrollments`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminUser.idToken}`,
      },
      body: JSON.stringify({
        batchId,
        contact: studentA.email,
        workspaceId: 'ws_primary',
      }),
    });
    await fsDelete(`batch_enrollments/${enrollAId}`, adminUser.idToken);

    const revokedCurrRes = await fetch(
      `${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=0&fresh=1`,
      { headers: { Authorization: `Bearer ${studentA.idToken}` } }
    );
    const revokedCurrJson = (await revokedCurrRes.json()) as any;
    const revokedPaidLec = (revokedCurrJson?.lectures || []).find((l: any) => l.id === lecPaidId);
    const workerRevoked = revokedPaidLec && revokedPaidLec.encryptedVideoId === '' && revokedPaidLec.isLockedPreview === true;
    const fsRevokedRead = await fsRead(`batches/${batchId}/lectures/${lecPaidId}`, studentA.idToken);
    record(
      'Revoke Student A Enrollment (Immediate loss of access in Worker & Firestore)',
      d1RevokeRes.ok && Boolean(workerRevoked) && !fsRevokedRead.ok && fsRevokedRead.status === 403,
      `d1Revoke=${d1RevokeRes.status}, workerRevoked=${Boolean(workerRevoked)}, fsReadAfterRevoke=${fsRevokedRead.status}`
    );
  } finally {
    // Cleanup Firestore test docs
    await fsDelete(`batches/${batchId}/chapters/${chapId}`, adminUser.idToken).catch(() => {});
    await fsDelete(`batches/${batchId}/lectures/${lecPaidId}`, adminUser.idToken).catch(() => {});
    await fsDelete(`batches/${batchId}/lectures/${lecFreeId}`, adminUser.idToken).catch(() => {});
    await fsDelete(`batches/${batchId}/tests/${testId}`, adminUser.idToken).catch(() => {});
    await fsDelete(`batches/${batchId}`, adminUser.idToken).catch(() => {});
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(`\n=== Summary: ${passedCount}/${results.length} passed, ${failedCount} failed ===`);
  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Bot failed with unhandled error:', err);
  process.exit(1);
});
