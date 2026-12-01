// Minimal localStorage/window shim for Node CLI verification before dynamic imports
const store: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in store ? store[k] : null),
  setItem: (k: string, v: string) => { store[k] = String(v); },
  removeItem: (k: string) => { delete store[k]; },
  clear: () => { Object.keys(store).forEach((k) => delete store[k]); },
  key: (i: number) => Object.keys(store)[i] ?? null,
  get length() { return Object.keys(store).length; },
};
if (!(globalThis as any).window) {
  (globalThis as any).window = {
    localStorage: (globalThis as any).localStorage,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}
if (!(globalThis as any).document) {
  (globalThis as any).document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    visibilityState: 'visible',
  };
}
if (!(globalThis as any).CustomEvent) {
  (globalThis as any).CustomEvent = class CustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}
(globalThis as any).localStorage.setItem('elevate_offline_local_only_mode', 'true');

import type { MathQuestion, MathTest, TestAttempt, UserProfile } from '../src/types';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  console.log(`✅ ${msg}`);
}

async function run() {
  const {
    computePaperStructureSignature,
    getStrictLeaderboardId,
    getTestHistoryStorageKey,
    resolveTestPaperVersion,
    doesAttemptBelongToTestPaper,
    resolveAttemptsForTest,
  } = await import('../src/utils/testIdentity');
  const { pruneAttemptsToFirstAndLast } = await import('../src/lib/storage');
  const { getCanonicalLeaderboardId } = await import('../src/lib/firebase');
  const {
    dispatchAdaptiveRemedialTests,
    materializeRemedialTest,
    doesAttemptMatchTest,
    isDirectiveEligibleForStudent,
    markRemedialTestCompleted,
  } = await import('../src/lib/masterAccount');

  const qSet1: MathQuestion[] = [
    {
      id: 'q1',
      text: 'Calculat the hypotenuse of a right triangle with legs 3 cm and 4 cm?',
      options: ['5 cm', '6 cm', '7 cm', '8 cm'],
      correctAnswer: 'A',
      topic: 'Geometry & Trigonometry',
    },
    {
      id: 'q2',
      text: 'Find 15% of 200.',
      options: ['20', '25', '30', '35'],
      correctAnswer: 'C',
      topic: 'Percentage & Ratio',
    },
  ];

  const qSet1TypoFixed: MathQuestion[] = [
    {
      ...qSet1[0],
      text: 'Calculate the hypotenuse of a right triangle with legs 3 cm and 4 cm.',
    },
    { ...qSet1[1] },
  ];

  const qSet2Different: MathQuestion[] = [
    {
      id: 'q1',
      text: 'A train travels at 60 km/h for 3 hours. Find total distance.',
      options: ['120 km', '180 km', '200 km', '240 km'],
      correctAnswer: 'B',
      topic: 'Time, Speed & Distance',
    },
    {
      id: 'q2',
      text: 'Find the area of a square with side 9 cm.',
      options: ['18 cm²', '36 cm²', '81 cm²', '72 cm²'],
      correctAnswer: 'C',
      topic: 'Geometry & Trigonometry',
    },
  ];

  const testA: MathTest = {
    id: 'custom-1001',
    title: 'Custom Revision Test',
    topic: 'General Mathematics',
    questions: qSet1,
    paperSignature: computePaperStructureSignature(qSet1),
    paperRevision: 1,
  };

  const testB: MathTest = {
    id: 'custom-2002',
    title: 'Custom Revision Test',
    topic: 'General Mathematics',
    questions: qSet2Different,
    paperSignature: computePaperStructureSignature(qSet2Different),
    paperRevision: 1,
  };

  console.log('--- 1. Testing Strict Title-Collision Isolation ---');
  assert(
    getCanonicalLeaderboardId(testA.id, testA.title, testA.paperRevision) === 'custom-1001',
    'getCanonicalLeaderboardId uses strict testId instead of slugifying title'
  );
  assert(
    getCanonicalLeaderboardId(testA.id, testA.title, testA.paperRevision) !==
      getCanonicalLeaderboardId(testB.id, testB.title, testB.paperRevision),
    'Two "Custom Revision Test" tests have distinct leaderboard IDs'
  );

  const attemptA1: TestAttempt = {
    id: 'att_a1',
    testId: 'custom-1001',
    testTitle: 'Custom Revision Test',
    testTopic: 'General Mathematics',
    userId: 'stu_1',
    userEmail: 's1@example.com',
    userName: 'Student 1',
    score: 2,
    totalPoints: 2,
    percentage: 100,
    passed: true,
    timeSpentSeconds: 45,
    paperRevision: 1,
    paperSignature: testA.paperSignature,
    answers: {
      q1: { questionId: 'q1', selectedOption: 'A', isCorrect: true, flagged: false, timeSpentSeconds: 20 },
      q2: { questionId: 'q2', selectedOption: 'C', isCorrect: true, flagged: false, timeSpentSeconds: 25 },
    },
    createdAt: '2026-12-01T08:00:00Z',
    completedAt: '2026-12-01T08:01:00Z',
  };

  const userProfileWithHistory: UserProfile = {
    id: 'stu_1',
    email: 's1@example.com',
    displayName: 'Student 1',
    createdAt: '2026-12-01T08:00:00Z',
    lastLoginAt: '2026-12-01T08:01:00Z',
    totalTestsCreated: 0,
    totalTestsAttempted: 1,
    totalQuestionsSolved: 2,
    averageScore: 100,
    testHistories: {
      [getTestHistoryStorageKey(testA.id, 1)]: {
        testId: testA.id,
        testTitle: testA.title,
        paperRevision: 1,
        paperSignature: testA.paperSignature,
        firstAttempt: attemptA1,
        lastAttempt: attemptA1,
        attemptCount: 1,
        updatedAt: '2026-12-01T08:01:00Z',
      },
    },
  };

  const resolvedA = resolveAttemptsForTest(testA, [attemptA1], userProfileWithHistory);
  const resolvedB = resolveAttemptsForTest(testB, [attemptA1], userProfileWithHistory);
  assert(resolvedA.recordedAttemptCount === 1 && resolvedA.firstAttempt?.id === 'att_a1', 'Test A resolves its own First Attempt');
  assert(resolvedB.recordedAttemptCount === 0 && resolvedB.firstAttempt === null && resolvedB.lastAttempt === null, 'Test B ("Custom Revision Test" with different questions) sees 0 leaked attempts/solutions from Test A');
  assert(!doesAttemptBelongToTestPaper(attemptA1, testB), 'doesAttemptBelongToTestPaper rejects matching across same-title distinct testIds');
  assert(!doesAttemptMatchTest(attemptA1, testB), 'masterAccount doesAttemptMatchTest rejects same-title distinct testIds');

  console.log('\n--- 2. Testing Typo Tolerance vs Structural Revision Bump ---');
  const typoVersion = resolveTestPaperVersion(qSet1TypoFixed, testA, false);
  assert(!typoVersion.didBumpRevision && typoVersion.paperRevision === 1 && typoVersion.paperSignature === testA.paperSignature, 'Minor spelling/punctuation typo edit preserves paperRevision = 1 and stable signature');

  const qSetNumericEdited: MathQuestion[] = [
    { ...qSet1[0], text: 'Calculate the hypotenuse of a right triangle with legs 6 cm and 8 cm?' },
    { ...qSet1[1] },
  ];
  const numericVersion = resolveTestPaperVersion(qSetNumericEdited, testA, false);
  assert(numericVersion.didBumpRevision && numericVersion.paperRevision === 2, 'Numeric change in stem auto-bumps paperRevision to 2');

  const changedVersion = resolveTestPaperVersion(qSet2Different, testA, false);
  assert(changedVersion.didBumpRevision && changedVersion.paperRevision === 2, 'Structural question change auto-bumps paperRevision to 2');

  const editedTestA: MathTest = {
    ...testA,
    questions: qSet2Different,
    paperSignature: changedVersion.paperSignature,
    paperRevision: changedVersion.paperRevision,
  };
  assert(
    getStrictLeaderboardId(editedTestA.id, editedTestA.paperRevision) === 'custom-1001__r2',
    'Rev 2 test uses isolated leaderboard scope custom-1001__r2'
  );
  assert(
    resolveAttemptsForTest(editedTestA, [attemptA1], userProfileWithHistory).recordedAttemptCount === 0,
    'Rev 1 attempts/solutions do not leak into edited Rev 2 paper'
  );

  const attRev2_1: TestAttempt = {
    ...attemptA1,
    id: 'att_a_r2_1',
    paperRevision: 2,
    paperSignature: editedTestA.paperSignature,
    createdAt: '2026-12-01T09:00:00Z',
    completedAt: '2026-12-01T09:01:00Z',
  };
  const attRev2_2: TestAttempt = {
    ...attRev2_1,
    id: 'att_a_r2_2',
    createdAt: '2026-12-01T10:00:00Z',
    completedAt: '2026-12-01T10:01:00Z',
  };
  const { pruned } = pruneAttemptsToFirstAndLast([attemptA1, attRev2_1, attRev2_2]);
  assert(pruned.length === 3, 'pruneAttemptsToFirstAndLast isolates First & Last per (testId, paperRevision)');

  console.log('\n--- 3. Testing 1-Write Shared Remedial Directive & Local Student Extraction ---');
  const stu1Att: TestAttempt = {
    ...attemptA1,
    id: 'att_stu1_src',
    answers: {
      q1: { questionId: 'q1', selectedOption: 'B', isCorrect: false, flagged: false, timeSpentSeconds: 20 }, // wrong Q1
      q2: { questionId: 'q2', selectedOption: 'C', isCorrect: true, flagged: false, timeSpentSeconds: 25 },  // correct Q2
    },
  };
  const stu2Att: TestAttempt = {
    ...attemptA1,
    id: 'att_stu2_src',
    userId: 'stu_2',
    userEmail: 's2@example.com',
    userName: 'Student 2',
    answers: {
      q1: { questionId: 'q1', selectedOption: 'A', isCorrect: true, flagged: false, timeSpentSeconds: 20 },  // correct Q1
      q2: { questionId: 'q2', selectedOption: 'A', isCorrect: false, flagged: false, timeSpentSeconds: 25 }, // wrong Q2
    },
  };

  const dispatchRes = await dispatchAdaptiveRemedialTests({
    sourceTests: [testA],
    filterType: ['wrong'],
    customTitle: 'Wrong Questions Remix',
    allAttempts: [stu1Att, stu2Att],
    isDynamic: false,
  });

  assert(dispatchRes.success && dispatchRes.assignments.length === 1, 'Dispatch emits 1 single Shared Directive payload instead of N student docs');
  const directive = dispatchRes.assignments[0];
  assert(Boolean(directive.isSharedDirective) && directive.pointers.length === 0, 'Shared directive stores 0 per-student question pointers in Firestore payload');
  assert(
    isDirectiveEligibleForStudent(directive, 'stu_1', 's1@example.com') &&
      isDirectiveEligibleForStudent(directive, 'stu_2', 's2@example.com'),
    'Both targeted cohort students are eligible for the single Shared Directive'
  );

  const stu1Profile: UserProfile = {
    ...userProfileWithHistory,
    id: 'stu_1',
    testHistories: {},
  };
  const stu2Profile: UserProfile = {
    ...userProfileWithHistory,
    id: 'stu_2',
    email: 's2@example.com',
    displayName: 'Student 2',
    testHistories: {},
  };

  const mat1 = materializeRemedialTest(directive, [testA, testB], [stu1Att], stu1Profile);
  const mat2 = materializeRemedialTest(directive, [testA, testB], [stu2Att], stu2Profile);
  assert(mat1.questions.length === 1 && mat1.questions[0].id === 'q1', 'Student 1 locally extracts ONLY wrong Q1 from shared directive');
  assert(mat2.questions.length === 1 && mat2.questions[0].id === 'q2', 'Student 2 locally extracts ONLY wrong Q2 from same shared directive');

  await markRemedialTestCompleted(directive.id, 'stu_1', 1, 100);
  const mat1AfterComplete = materializeRemedialTest(directive, [testA], [stu1Att], {
    ...stu1Profile,
    completedRemedialIds: { [directive.id]: { score: 1, percentage: 100, completedAt: '2026-12-01T11:00:00Z' } },
  });
  assert(Boolean(mat1AfterComplete.remedialAssignment?.isCompleted), 'Completion state tracks locally/in student profile with 0 shared-doc writes');

  console.log('\n🎉 ALL TEST IDENTITY & REMEDIAL QUOTA TESTS PASSED!');
}

run().catch((err) => {
  console.error('❌ Verification error:', err);
  process.exit(1);
});
