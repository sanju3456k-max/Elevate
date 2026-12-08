import assert from 'node:assert/strict';

const memStore = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (memStore.has(k) ? memStore.get(k)! : null),
  setItem: (k: string, v: string) => memStore.set(k, String(v)),
  removeItem: (k: string) => memStore.delete(k),
  clear: () => memStore.clear(),
  key: (i: number) => Array.from(memStore.keys())[i] ?? null,
  get length() {
    return memStore.size;
  },
};
(globalThis as any).window = (globalThis as any).window || {
  location: { hostname: 'localhost', protocol: 'http:' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
(globalThis as any).document = (globalThis as any).document || {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};

const WORKER_URL = 'http://127.0.0.1:8787';
const AUTH_EMU_URL = 'http://127.0.0.1:9099';
const FS_EMU_URL = 'http://127.0.0.1:8080';

async function signInEmulator(sub: string, email: string, name: string, picture?: string) {
  const res = await fetch(
    `${AUTH_EMU_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestUri: 'http://localhost:3000',
        postBody:
          `id_token=${encodeURIComponent(
            JSON.stringify({ sub, email, email_verified: true, name, ...(picture ? { picture } : {}) })
          )}&providerId=google.com`,
        returnSecureToken: true,
        returnIdpCredential: true,
      }),
    }
  );
  assert.equal(res.status, 200, `Auth emulator sign-in failed for ${email}`);
  const data = (await res.json()) as { idToken: string; localId: string };
  assert.ok(data.idToken, `Missing idToken for ${email}`);
  return data;
}

async function main() {
  const ts = Date.now();
  const batchId = `e2e_batch_${ts}`;
  const chapterId = `e2e_chap_${ts}`;
  const testId = `e2e_test_${ts}`;

  console.log('1. Checking local emulator stack health...');
  const [workerHealth, fsHealth] = await Promise.all([
    fetch(`${WORKER_URL}/api/live/active`),
    fetch(`${FS_EMU_URL}/`),
  ]);
  assert.equal(workerHealth.status, 200, 'Local Cloudflare Worker (:8787) must be running');
  assert.ok(fsHealth.status < 500, 'Firestore Emulator (:8080) must be running');

  console.log('2. Signing in Master + 2 same-name Students + 1 non-enrolled Student...');
  const master = await signInEmulator('emu_master_e2e', 'sanju3456k@gmail.com', 'Master Admin');
  const stu1 = await signInEmulator(
    `emu_s1_${ts}`,
    `aarav1_${ts}@test.local`,
    'Aarav Sharma',
    'https://img.test/aarav1.png'
  );
  const stu2 = await signInEmulator(
    `emu_s2_${ts}`,
    `aarav2_${ts}@test.local`,
    'Aarav Sharma',
    'https://img.test/aarav2.png'
  );

  console.log('3. Saving Batch Curriculum (Video + PDF Note) to Worker D1...');
  const saveCurrRes = await fetch(`${WORKER_URL}/api/admin/catalog/batches/${encodeURIComponent(batchId)}/curriculum`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${master.idToken}` },
    body: JSON.stringify({
      chapters: [
        {
          id: chapterId,
          batchId,
          title: 'E2E Chapter 1',
          order: 1,
          pdfNotes: [{ id: `pdf_${ts}`, title: 'E2E Formula Sheet', fileUrl: 'https://example.com/notes.pdf', url: 'https://example.com/notes.pdf' }],
          testIds: [testId],
          updatedAt: new Date().toISOString(),
        },
      ],
      lectures: [
        {
          id: `lec_${ts}`,
          batchId,
          chapterId,
          title: 'E2E Concept Video',
          videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
          order: 1,
          isFreePreview: false,
        },
      ],
    }),
  });
  assert.equal(saveCurrRes.status, 200, `Curriculum save failed: ${saveCurrRes.status}`);

  console.log('4. Publishing Real Test to Batch Catalog (D1) & checking student fetch...');
  const questions = [
    { id: 'q1', text: '1 + 1 = ?', options: ['1', '2', '3', '4'], correctAnswer: 1, positiveMarks: 4, negativeMarks: 1 },
    { id: 'q2', text: '2 + 2 = ?', options: ['3', '4', '5', '6'], correctAnswer: 1, positiveMarks: 4, negativeMarks: 1 },
    { id: 'q3', text: '3 + 3 = ?', options: ['5', '6', '7', '8'], correctAnswer: 1, positiveMarks: 4, negativeMarks: 1 },
  ];
  const pubTestRes = await fetch(`${WORKER_URL}/api/admin/catalog/tests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${master.idToken}` },
    body: JSON.stringify({
      batchId,
      workspaceId: 'primary',
      test: { id: testId, testId, title: 'E2E Real Physics Test', topic: 'Kinematics', timeLimitMinutes: 30, questions },
      card: { id: testId, testId, batchId, chapterId, title: 'E2E Real Physics Test', topic: 'Kinematics', timeLimitMinutes: 30, questionCount: 3 },
    }),
  });
  assert.equal(pubTestRes.status, 200, `Publish batch test failed: ${pubTestRes.status}`);

  const stuCurrRes = await fetch(`${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=0`, {
    headers: { Authorization: `Bearer ${stu1.idToken}` },
  });
  assert.equal(stuCurrRes.status, 200, 'Student curriculum fetch failed');
  const stuCurr = (await stuCurrRes.json()) as any;
  assert.equal(stuCurr.chapters?.[0]?.pdfNotes?.[0]?.title, 'E2E Formula Sheet', 'PDF note missing in D1 curriculum');
  assert.equal(stuCurr.lectures?.[0]?.title, 'E2E Concept Video', 'Video lecture missing in D1 curriculum');

  const stuTestsRes = await fetch(`${WORKER_URL}/api/catalog/batches/${encodeURIComponent(batchId)}/manifest`, {
    headers: { Authorization: `Bearer ${stu1.idToken}` },
  });
  assert.equal(stuTestsRes.status, 200, 'Student batch tests fetch failed');
  const stuTests = (await stuTestsRes.json()) as any;
  const fetchedCard = (stuTests.cards || stuTests.tests || stuTests.manifest || []).find((t: any) => (t.testId || t.id) === testId);
  assert.ok(fetchedCard, 'Published test missing from student D1 batch tests');
  assert.equal(fetchedCard.title, 'E2E Real Physics Test', 'Test title must not revert to Curriculum Chapter Assessment');
  assert.equal(fetchedCard.questionCount, 3, 'Question count must be 3, not 0');

  console.log('5. Submitting attempts from 2 same-name students & verifying Leaderboard...');
  const sub1 = await fetch(`${WORKER_URL}/api/leaderboards/${encodeURIComponent(testId)}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stu1.idToken}` },
    body: JSON.stringify({
      userName: 'Aarav Sharma',
      userPhotoUrl: 'https://img.test/aarav1.png',
      score: 7,
      totalPoints: 12,
      percentage: 58.3,
      timeSpentSeconds: 90,
      attemptMode: 'online',
      completedAt: new Date().toISOString(),
      testTitle: 'E2E Real Physics Test',
      batchId,
      questionsCount: 3,
      userAnswers: { q1: 1, q2: 0, q3: 1 }, // q1 right (+4), q2 wrong (-1), q3 right (+4) => 7
    }),
  });
  assert.equal(sub1.status, 200, `Student 1 leaderboard submit failed: ${sub1.status}`);

  const sub2 = await fetch(`${WORKER_URL}/api/leaderboards/${encodeURIComponent(testId)}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stu2.idToken}` },
    body: JSON.stringify({
      userName: 'Aarav Sharma',
      userPhotoUrl: 'https://img.test/aarav2.png',
      score: 12,
      totalPoints: 12,
      percentage: 100,
      timeSpentSeconds: 110,
      attemptMode: 'online',
      completedAt: new Date().toISOString(),
      testTitle: 'E2E Real Physics Test',
      batchId,
      questionsCount: 3,
      userAnswers: { q1: 1, q2: 1, q3: 1 }, // all right => 12
    }),
  });
  assert.equal(sub2.status, 200, `Student 2 leaderboard submit failed: ${sub2.status}`);

  const lbRes = await fetch(`${WORKER_URL}/api/leaderboards/${encodeURIComponent(testId)}?limit=100`);
  assert.equal(lbRes.status, 200, `Leaderboard GET failed: ${lbRes.status}`);
  const lb = (await lbRes.json()) as any;
  assert.equal(lb.totalParticipants, 2, 'Same-name students must NOT collapse on leaderboard');
  assert.equal(lb.entries[0].userPhotoUrl, 'https://img.test/aarav2.png', 'Rank 1 photo mismatch');
  assert.equal(lb.entries[1].userPhotoUrl, 'https://img.test/aarav1.png', 'Rank 2 photo mismatch');

  console.log('6. Revising test (+4 Grace on Q2, Drop Q3) & verifying Leaderboard Regrade + Flip...');
  const revisedQuestions = [
    questions[0],
    { ...questions[1], graceMode: 'all', graceMarks: 4, previousSnapshot: { text: '2 + 2 = ?', correctAnswer: 1 } },
    { ...questions[2], isDropped: true },
  ];
  const regradeRes = await fetch(`${WORKER_URL}/api/leaderboards/${encodeURIComponent(testId)}/regrade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${master.idToken}` },
    body: JSON.stringify({ revisionNumber: 2, questions: revisedQuestions }),
  });
  assert.equal(regradeRes.status, 200, `Regrade failed: ${regradeRes.status}`);
  const regradeJson = (await regradeRes.json()) as any;
  assert.equal(regradeJson.updatedCount, 2, 'Both student entries must be regraded');
  assert.equal(regradeJson.revisionNumber, 2);

  const lbAfterRes = await fetch(`${WORKER_URL}/api/leaderboards/${encodeURIComponent(testId)}?limit=100`);
  assert.equal(lbAfterRes.status, 200);
  const lbAfter = (await lbAfterRes.json()) as any;
  assert.equal(lbAfter.revisionNumber, 2, 'Leaderboard revisionNumber must bump to 2');
  // Now q3 is dropped (totalPoints = 8), q2 gives +4 grace to all => both students have 8/8!
  assert.equal(lbAfter.entries[0].score, 8, 'Regraded score should be 8/8');

  console.log('7. Checking batch-scoped enrollment & remedial isolation...');
  const { checkPaidStudentWarmBootEnrollment } = await import('../src/lms/LmsContext');
  const { resolveTestPaperVersion, regradeAttemptFromRevisedTest } = await import('../src/utils/testIdentity');
  assert.equal(
    checkPaidStudentWarmBootEnrollment(
      batchId,
      null,
      { id: stu1.localId, role: 'student', enrolledBatchIds: [batchId] },
      [],
      new Set<string>()
    ),
    true
  );
  assert.equal(
    checkPaidStudentWarmBootEnrollment(
      batchId,
      { uid: `non_enrolled_${ts}` },
      { id: `non_enrolled_${ts}`, role: 'student', enrolledBatchIds: [] },
      [],
      new Set<string>()
    ),
    false
  );

  const revMeta = resolveTestPaperVersion(
    revisedQuestions as any,
    { paperSignature: 'sig_old', paperRevision: 1, questions: questions as any },
    false,
    'revise'
  );
  assert.equal(revMeta.didBumpRevision, false, 'Revise mode must keep paperRevision without resetting session');
  assert.ok(revisedQuestions.some((q: any) => q.previousSnapshot), 'Revised questions must retain previousSnapshot for Flip UI');
  const regradedLocal = regradeAttemptFromRevisedTest(
    {
      id: `att_${ts}`,
      testId,
      testTitle: 'E2E Real Physics Test',
      testTopic: 'Kinematics',
      userId: stu1.localId,
      userName: 'Aarav Sharma',
      userEmail: `aarav1_${ts}@test.local`,
      score: 7,
      totalPoints: 12,
      percentage: 58.3,
      passed: true,
      timeSpentSeconds: 90,
      attemptMode: 'online',
      completedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      answers: { q1: 1, q2: 0, q3: 1 },
    },
    { id: testId, title: 'E2E Real Physics Test', topic: 'Kinematics', timeLimitMinutes: 30, questions: revisedQuestions as any }
  );
  assert.equal(regradedLocal.score, 8, 'Local regradeAttemptFromRevisedTest must match server regrade (8/8)');

  console.log('ALL LOCAL E2E MASTER + STUDENT VERIFICATION CHECKS PASSED');
}

main().catch((err) => {
  console.error('LOCAL E2E VERIFICATION FAILED:', err);
  process.exit(1);
});
