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

async function main() {
  const { checkPaidStudentWarmBootEnrollment } = await import('../src/lms/LmsContext');
  const {
    mergePublishedMasterTests,
    dispatchAdaptiveRemedialTests,
    materializeRemedialTest,
  } = await import('../src/lib/masterAccount');
  const { mergeAndRankLeaderboardEntries } = await import('../src/lib/firebase');
  const {
    resolveTestPaperVersion,
    regradeAttemptFromRevisedTest,
    doesAttemptBelongToTestPaper,
  } = await import('../src/utils/testIdentity');
  const { secureStorage } = await import('../src/lib/secureStorage');

  const batchId = 'batch_3stu_jee';
  const students = [
    { uid: 'uid_stu_1', name: 'Aarav Sharma', email: 'aarav1@test.com', photoUrl: 'https://img.test/a1.jpg' },
    { uid: 'uid_stu_2', name: 'Aarav Sharma', email: 'aarav2@test.com', photoUrl: 'https://img.test/a2.jpg' },
    { uid: 'uid_stu_3', name: 'Priya Patel', email: 'priya@test.com', photoUrl: 'https://img.test/p3.jpg' },
  ];

  // 1. All 3 enrolled students have immediate batch access & see published batch test in Test Library
  const enrollments = students.map((s, i) => ({
    id: `enr_${i + 1}`,
    batchId,
    userId: s.uid,
    studentName: s.name,
    studentEmail: s.email,
    enrolledAt: '2026-12-08T10:00:00Z',
    status: 'active' as const,
  }));

  const questions = [
    { id: 'q1', text: 'Q1: i^2 = ?', options: ['1', '-1', 'i', '-i'], correctAnswer: 1, topic: 'Complex Numbers' },
    { id: 'q2', text: 'Q2: |3+4i| = ?', options: ['3', '4', '5', '7'], correctAnswer: 2, topic: 'Complex Numbers' },
    { id: 'q3', text: 'Q3: arg(1) = ?', options: ['0', 'pi', 'pi/2', '2pi'], correctAnswer: 0, topic: 'Complex Numbers' },
  ] as any[];

  const ver = resolveTestPaperVersion(questions, null, false, 'auto');
  const testPaper: any = {
    id: 'test_complex_3stu',
    testId: 'test_complex_3stu',
    batchId,
    title: 'Complex Numbers Live Test',
    topic: 'Complex Numbers',
    questions,
    paperSignature: ver.paperSignature,
    paperRevision: ver.paperRevision,
    revisionNumber: 1,
    isPublished: true,
    passingScorePercentage: 40,
  };

  secureStorage.setItem('elevatelabs_enrollments_v2', JSON.stringify(enrollments));
  secureStorage.setItem('elevatelabs_batch_tests_v2', JSON.stringify([testPaper]));

  for (const s of students) {
    assert.equal(
      checkPaidStudentWarmBootEnrollment(batchId, null, { id: s.uid, email: s.email, role: 'student', enrolledBatchIds: [batchId] }, enrollments, new Set()),
      true,
      `Warm boot enrollment must pass for ${s.uid}`
    );
    const lib = mergePublishedMasterTests([], false, false, { uid: s.uid, email: s.email, enrolledBatchIds: [batchId] });
    assert.equal(lib.some((t: any) => t.id === 'test_complex_3stu'), true, `Test Library must include batch test for ${s.uid}`);
  }

  // 2. All 3 students attempt the test; leaderboard keeps both same-name Aarav Sharmas + Priya (3/3) + photoUrls
  const attempts = [
    {
      id: 'att_1', testId: testPaper.id, testTitle: testPaper.title, testTopic: testPaper.topic,
      userId: students[0].uid, userName: students[0].name, userEmail: students[0].email,
      score: 12, totalPoints: 12, percentage: 100, passed: true, timeSpentSeconds: 90,
      answers: {
        q1: { questionId: 'q1', selectedOption: '1', isCorrect: true, flagged: false, timeSpentSeconds: 30 },
        q2: { questionId: 'q2', selectedOption: '2', isCorrect: true, flagged: false, timeSpentSeconds: 30 },
        q3: { questionId: 'q3', selectedOption: '0', isCorrect: true, flagged: false, timeSpentSeconds: 30 },
      },
      userAnswers: { q1: 1, q2: 2, q3: 0 },
      completedAt: '2026-12-08T10:05:00Z', createdAt: '2026-12-08T10:05:00Z',
      paperSignature: ver.paperSignature, paperRevision: ver.paperRevision, revisionNumber: 1,
    },
    {
      id: 'att_2', testId: testPaper.id, testTitle: testPaper.title, testTopic: testPaper.topic,
      userId: students[1].uid, userName: students[1].name, userEmail: students[1].email,
      score: 7, totalPoints: 12, percentage: 58, passed: true, timeSpentSeconds: 110,
      answers: {
        q1: { questionId: 'q1', selectedOption: '1', isCorrect: true, flagged: false, timeSpentSeconds: 35 },
        q2: { questionId: 'q2', selectedOption: '2', isCorrect: true, flagged: false, timeSpentSeconds: 35 },
        q3: { questionId: 'q3', selectedOption: '1', isCorrect: false, flagged: false, timeSpentSeconds: 40 },
      },
      userAnswers: { q1: 1, q2: 2, q3: 1 },
      completedAt: '2026-12-08T10:06:00Z', createdAt: '2026-12-08T10:06:00Z',
      paperSignature: ver.paperSignature, paperRevision: ver.paperRevision, revisionNumber: 1,
    },
    {
      id: 'att_3', testId: testPaper.id, testTitle: testPaper.title, testTopic: testPaper.topic,
      userId: students[2].uid, userName: students[2].name, userEmail: students[2].email,
      score: 2, totalPoints: 12, percentage: 17, passed: false, timeSpentSeconds: 130,
      answers: {
        q1: { questionId: 'q1', selectedOption: '1', isCorrect: true, flagged: false, timeSpentSeconds: 40 },
        q2: { questionId: 'q2', selectedOption: '0', isCorrect: false, flagged: false, timeSpentSeconds: 45 },
        q3: { questionId: 'q3', selectedOption: '2', isCorrect: false, flagged: false, timeSpentSeconds: 45 },
      },
      userAnswers: { q1: 1, q2: 0, q3: 2 },
      completedAt: '2026-12-08T10:07:00Z', createdAt: '2026-12-08T10:07:00Z',
      paperSignature: ver.paperSignature, paperRevision: ver.paperRevision, revisionNumber: 1,
    },
  ] as any[];

  const ranked = mergeAndRankLeaderboardEntries([
    attempts.map((a, idx) => ({
      userId: a.userId,
      userName: a.userName,
      userEmail: a.userEmail,
      userPhotoUrl: students[idx].photoUrl,
      score: a.score,
      totalPoints: a.totalPoints,
      percentage: a.percentage,
      timeSpentSeconds: a.timeSpentSeconds,
      attemptMode: 'online' as const,
      completedAt: a.completedAt,
    })),
  ]);
  assert.equal(ranked.length, 3, 'All 3 students (including 2 same-name) must appear on leaderboard');
  assert.equal(ranked[0].userPhotoUrl, 'https://img.test/a1.jpg');
  assert.equal(ranked[1].userPhotoUrl, 'https://img.test/a2.jpg');
  assert.equal(ranked[2].userPhotoUrl, 'https://img.test/p3.jpg');

  // 3. Remedial delivery for students 2 and 3 (who had wrong questions)
  const remRes = await dispatchAdaptiveRemedialTests({
    sourceTests: [testPaper],
    filterType: ['wrong'],
    customTitle: 'Complex Numbers Remedial',
    allAttempts: attempts,
    isDynamic: true,
    batchId,
  });
  assert.equal(remRes.success, true);
  const directive = remRes.assignments[0];
  const mat2 = materializeRemedialTest(directive, [testPaper], [attempts[1]], { id: students[1].uid, email: students[1].email } as any);
  const mat3 = materializeRemedialTest(directive, [testPaper], [attempts[2]], { id: students[2].uid, email: students[2].email } as any);
  assert.equal(mat2.questions.length, 1, 'Student 2 had 1 wrong question (q3)');
  assert.equal(mat3.questions.length, 2, 'Student 3 had 2 wrong questions (q2, q3)');

  // 4. Revise This Test: grant graceMode='all' on q3 with previousSnapshot
  const revisedQuestions = [
    questions[0],
    questions[1],
    {
      ...questions[2],
      text: 'Corrected Q3',
      graceMode: 'all',
      previousSnapshot: { text: questions[2].text, options: questions[2].options, correctAnswer: questions[2].correctAnswer },
    },
  ] as any[];
  const revVer = resolveTestPaperVersion(revisedQuestions, testPaper, false, 'revise');
  const revisedTest = { ...testPaper, questions: revisedQuestions, paperSignature: revVer.paperSignature, paperRevision: revVer.paperRevision, revisionNumber: 2 };

  for (const a of attempts) {
    assert.equal(doesAttemptBelongToTestPaper(a, revisedTest), true);
  }
  const reg2 = regradeAttemptFromRevisedTest(attempts[1], revisedTest);
  assert.equal(reg2.score, 12, 'Student 2 q3 wrong (-1) becomes +4 grace => 12/12');
  assert.equal(reg2.answers.q3.graceAwarded, true);

  console.log('ALL 3-STUDENT END-TO-END VERIFICATION CHECKS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
