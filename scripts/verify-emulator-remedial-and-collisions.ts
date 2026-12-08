import assert from 'node:assert/strict';

// Minimal browser storage/window shims for Node CLI execution
const store = new Map<string, string>();
const mockStorage = {
  get length() {
    return store.size;
  },
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => {
    store.set(k, String(v));
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => {
    store.clear();
  },
};
(globalThis as any).localStorage = mockStorage;
(globalThis as any).sessionStorage = mockStorage;
(globalThis as any).window = {
  localStorage: mockStorage,
  sessionStorage: mockStorage,
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as any).document = {
  addEventListener: () => {},
  removeEventListener: () => {},
  visibilityState: 'visible',
};
(globalThis as any).CustomEvent = class CustomEvent {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};

// Enable deterministic offline local mode for unit-level emulator logic verification
mockStorage.setItem('elevate_offline_local_only_mode', 'true');
mockStorage.setItem('math_mock_offline_mode', 'true');

import type { MathQuestion, MathTest, TestAttempt, UserProfile } from '../src/types';

const {
  computePaperStructureSignature,
  ensureUniqueTestAndQuestionIds,
} = await import('../src/utils/testIdentity');
const {
  saveLocalLeaderboardEntry,
  getLocalLeaderboardEntries,
} = await import('../src/lib/firebase');
const {
  dispatchAdaptiveRemedialTests,
  materializeRemedialTest,
  isDirectiveEligibleForStudent,
  getPerTestCohortAnalytics,
  getSharedRemedialDirectivesLocal,
} = await import('../src/lib/masterAccount');

async function checkLocalEmulatorRunning(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:9099/');
    return res.status < 500;
  } catch {
    return false;
  }
}

async function main() {
  const emuUp = await checkLocalEmulatorRunning();
  console.log(`[Emulator Status] Auth Emulator (127.0.0.1:9099): ${emuUp ? 'ONLINE' : 'NOT RUNNING (running deterministic local checks)'}`);

  // 1. Build 10-question Static + Dynamic Complex Numbers Test + 1 Quadratic Test
  // Intentionally give both tests colliding generic question IDs ('q1', 'q2', ...)
  const complexQuestionsRaw: MathQuestion[] = Array.from({ length: 10 }, (_, idx) => {
    const isDyn = idx >= 5;
    return {
      id: `q${idx + 1}`,
      text: isDyn
        ? `Find the modulus squared of $z = {a} + {b}i$ (Dynamic Q${idx + 1}).`
        : `What is the value of $i^{${(idx + 1) * 2}}$? (Static Q${idx + 1})`,
      type: 'mcq',
      options: isDyn
        ? ['${a*a + b*b}', '${a + b}', '${a*a - b*b}', '${2*a*b}']
        : ['-1', '1', 'i', '-i'],
      correctAnswer: isDyn ? '${a*a + b*b}' : idx % 2 === 0 ? '-1' : '1',
      topic: 'Complex Numbers',
      difficulty: 'Medium',
      isDynamic: isDyn,
      variables: isDyn ? { a: { min: 2, max: 6 }, b: { min: 2, max: 6 } } : undefined,
    } as any;
  });

  const quadQuestionsRaw: MathQuestion[] = Array.from({ length: 4 }, (_, idx) => ({
    id: `q${idx + 1}`, // Intentional collision with complexQuestionsRaw!
    text: `Quadratic root sum question #${idx + 1}`,
    type: 'mcq',
    options: ['5', '6', '7', '8'],
    correctAnswer: 'A',
    topic: 'Quadratic Equations',
    difficulty: 'Easy',
  })) as any;

  const complexTest = ensureUniqueTestAndQuestionIds({
    id: 'test_complex_10',
    title: 'Complex Numbers (10-Q Static + Dynamic)',
    topic: 'Complex Numbers',
    difficulty: 'Medium',
    timeLimitMinutes: 20,
    passingScorePercentage: 40,
    batchId: 'batch_jee_2026',
    questions: complexQuestionsRaw,
    paperSignature: computePaperStructureSignature(complexQuestionsRaw),
    paperRevision: 1,
    isPublic: true,
  } as any);

  const quadTest = ensureUniqueTestAndQuestionIds({
    id: 'test_quad_4',
    title: 'Quadratic Equations Drill',
    topic: 'Quadratic Equations',
    difficulty: 'Easy',
    timeLimitMinutes: 15,
    passingScorePercentage: 40,
    batchId: 'batch_jee_2026',
    questions: quadQuestionsRaw,
    paperSignature: computePaperStructureSignature(quadQuestionsRaw),
    paperRevision: 1,
    isPublic: true,
  } as any);

  // Verify unique test IDs, non-empty titles, and zero overlapping question IDs
  assert.notEqual(complexTest.id, quadTest.id);
  assert.equal(complexTest.title, 'Complex Numbers (10-Q Static + Dynamic)');
  const complexQIds = new Set(complexTest.questions.map((q) => q.id));
  const quadQIds = new Set(quadTest.questions.map((q) => q.id));
  assert.equal(complexQIds.size, 10, 'Complex test must have 10 unique question IDs');
  assert.equal(quadQIds.size, 4, 'Quadratic test must have 4 unique question IDs');
  for (const qId of complexQIds) {
    assert.ok(!quadQIds.has(qId), `Question ID collision detected between tests: ${qId}`);
  }
  console.log('✅ Unique Test IDs, Titles & Zero Question ID Collisions verified.');

  // 2. Create 4 students (including 2 with the EXACT SAME NAME: "Aarav Sharma")
  const students = [
    { uid: 'stu_aarav_1', name: 'Aarav Sharma', email: 'aarav.one@example.com', score: 32 },
    { uid: 'stu_aarav_2', name: 'Aarav Sharma', email: 'aarav.two@example.com', score: 20 },
    { uid: 'stu_priya_3', name: 'Priya Verma', email: 'priya@example.com', score: 36 },
    { uid: 'stu_rohan_4', name: 'Rohan Mehta', email: 'rohan@example.com', score: 16 },
  ];

  const allAttempts: TestAttempt[] = students.map((stu, sIdx) => {
    const answers: Record<string, any> = {};
    complexTest.questions.forEach((q, qIdx) => {
      // Make first 4 questions wrong for each student so remedial has items
      const isCorrect = qIdx >= 4;
      answers[q.id] = {
        questionId: q.id,
        selectedOption: isCorrect ? q.correctAnswer : 'WRONG_OPT',
        isCorrect,
        flagged: qIdx === 0,
      };
    });

    const att: TestAttempt = {
      id: `att_complex_${stu.uid}`,
      testId: complexTest.id,
      testTitle: complexTest.title,
      testTopic: complexTest.topic,
      paperRevision: 1,
      paperSignature: complexTest.paperSignature,
      userId: stu.uid,
      userName: stu.name,
      userEmail: stu.email,
      score: stu.score,
      totalPoints: 40,
      percentage: Math.round((stu.score / 40) * 100),
      passed: stu.score >= 16,
      timeSpentSeconds: 400 + sIdx * 30,
      attemptMode: 'online',
      answers,
      completedAt: new Date(1700000000000 + sIdx * 1000).toISOString(),
      createdAt: new Date(1700000000000 + sIdx * 1000).toISOString(),
    };

    saveLocalLeaderboardEntry(
      complexTest.id,
      {
        userId: stu.uid,
        userName: stu.name,
        userEmail: stu.email,
        score: stu.score,
        totalPoints: 40,
        percentage: att.percentage,
        timeSpentSeconds: att.timeSpentSeconds,
        attemptMode: 'online',
        completedAt: att.completedAt!,
        testTitle: complexTest.title,
      },
      complexTest.title,
      1
    );

    return att;
  });

  // Verify both same-name students ("Aarav Sharma") are distinct in Leaderboard & Cohort Analytics
  const lbEntries = getLocalLeaderboardEntries(complexTest.id, complexTest.title, 1);
  assert.equal(lbEntries.length, 4, 'Leaderboard must keep all 4 students including same-name pair');
  const aaravs = lbEntries.filter((e) => e.userName === 'Aarav Sharma');
  assert.equal(aaravs.length, 2, 'Both Aarav Sharma students must appear on leaderboard');
  assert.notEqual(aaravs[0].userId, aaravs[1].userId);

  const analytics = getPerTestCohortAnalytics(complexTest, allAttempts);
  assert.equal(analytics.uniqueStudentsCount, 4, 'Cohort analytics must count 4 unique students');
  assert.equal(analytics.studentRows.length, 4, 'Cohort analytics must show 4 rows');
  console.log('✅ Same-Name Student Leaderboard & Cohort Analytics Isolation verified (4/4 distinct).');

  // 3. Dispatch 2-Test Remedial in BOTH Dynamic Mode OFF & Dynamic Mode ON
  const enrolledSet = new Set(['batch_jee_2026']);
  const resStatic = await dispatchAdaptiveRemedialTests({
    sourceTests: [complexTest, quadTest],
    filterType: ['wrong', 'marked'],
    customTitle: 'Complex & Quad Remedial (Static)',
    allAttempts,
    isDynamic: false,
    batchId: 'batch_jee_2026',
  });
  assert.equal(resStatic.success, true);

  const resDynamic = await dispatchAdaptiveRemedialTests({
    sourceTests: [complexTest, quadTest],
    filterType: ['wrong', 'marked'],
    customTitle: 'Complex & Quad Remedial (Dynamic)',
    allAttempts,
    isDynamic: true,
    batchId: 'batch_jee_2026',
  });
  assert.equal(resDynamic.success, true);

  const directives = getSharedRemedialDirectivesLocal();
  assert.equal(directives.length, 2, 'Both Static and Dynamic remedial directives must be stored');

  // Verify every student receives & materializes both directives
  for (const stu of students) {
    const profile: UserProfile = {
      id: stu.uid,
      name: stu.name,
      email: stu.email,
      enrolledBatchIds: ['batch_jee_2026'],
    } as any;

    for (const dir of directives) {
      const eligible = isDirectiveEligibleForStudent(dir, stu.uid, stu.email, enrolledSet);
      assert.equal(eligible, true, `Student ${stu.uid} must be eligible for ${dir.title}`);

      const materialized = materializeRemedialTest(
        dir,
        [complexTest, quadTest],
        allAttempts.filter((a) => a.userId === stu.uid),
        profile
      );
      assert.ok(
        materialized.questions.length > 0,
        `Materialized test "${dir.title}" for ${stu.uid} must have >0 questions`
      );
      assert.equal(
        Boolean(materialized.isDynamic),
        Boolean(dir.isDynamic),
        `Dynamic mode flag mismatch for ${dir.title}`
      );
    }
  }
  console.log('✅ 2-Test Remedial Delivery & Materialization (Dynamic OFF + Dynamic ON) verified for all 4 students.');
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
