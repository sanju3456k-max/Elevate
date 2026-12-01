import assert from 'node:assert/strict';

// Setup minimal window + localStorage mock before importing masterAccount
const storageMap = new Map<string, string>();
const mockLocalStorage = {
  get length() {
    return storageMap.size;
  },
  key(index: number) {
    return Array.from(storageMap.keys())[index] ?? null;
  },
  getItem(k: string) {
    return storageMap.has(k) ? storageMap.get(k)! : null;
  },
  setItem(k: string, v: string) {
    storageMap.set(k, String(v));
  },
  removeItem(k: string) {
    storageMap.delete(k);
  },
  clear() {
    storageMap.clear();
  },
};
(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).window = {
  localStorage: mockLocalStorage,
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
(globalThis as any).StorageEvent = class StorageEvent {
  key: string | null;
  constructor(_type: string, init?: { key?: string | null }) {
    this.key = init?.key ?? null;
  }
};

const {
  ALL_BATCHES_CONTEXT_ID,
  reconcileMasterDispatchLedgerWithCloud,
  mergeTombstoneDeletedIds,
  filterTestsByActiveBatch,
  filterAttemptsByActiveBatch,
  filterDispatchLedgerByActiveBatch,
  dispatchAdaptiveRemedialTests,
  toggleRemedialAssignmentStatus,
  unassignAllRemedialTests,
  deleteRemedialAssignment,
  deleteAllRemedialAssignments,
  getMasterDispatchLedger,
  getSharedRemedialDirectivesLocal,
  getDeletedRemedialIds,
} = await import('../src/lib/masterAccount');

import type { AssignedRemedialTest, MathTest, TestAttempt } from '../src/types';

async function main() {
  console.log('--- 1. Multi-Device Unassign/Revoke/Delete Sync & Anti-Duplication ---');

  // Enable offline local mode so dispatch/toggle/delete exercise local storage deterministically
  localStorage.setItem('math_mock_offline_mode', 'true');

  const sampleTestA: MathTest = {
    id: 'test_batch_a_1',
    title: 'Quadratic Equations Set A',
    topic: 'Algebra',
    difficulty: 'Medium',
    timeLimitMinutes: 20,
    passingScorePercentage: 50,
    createdAt: '2026-12-01T09:00:00.000Z',
    isPublic: false,
    questions: [
      {
        id: 'q1',
        text: 'Solve $x^2 - 5x + 6 = 0$.',
        type: 'mcq',
        options: ['2, 3', '1, 6', '-2, -3', '0, 5'],
        correctAnswer: 'A',
        correctOptionIndex: 0,
        explanation: '(x - 2)(x - 3) = 0',
        points: 4,
      },
    ],
    batchId: 'batch_a',
  } as any;

  const sampleTestB: MathTest = {
    id: 'test_batch_b_1',
    title: 'Probability Set B',
    topic: 'Probability',
    difficulty: 'Medium',
    timeLimitMinutes: 20,
    passingScorePercentage: 50,
    createdAt: '2026-12-01T09:05:00.000Z',
    isPublic: false,
    questions: sampleTestA.questions,
    batchId: 'batch_b',
  } as any;

  const attemptStudentA: TestAttempt = {
    id: 'att_stu_a_1',
    testId: 'test_batch_a_1',
    testTitle: 'Quadratic Equations Set A',
    testTopic: 'Algebra',
    userId: 'stu_a',
    userName: 'Student A',
    userEmail: 'stua@example.com',
    score: 0,
    totalPoints: 4,
    percentage: 0,
    timeSpentSeconds: 30,
    passed: false,
    completedAt: '2026-12-01T09:10:00.000Z',
    createdAt: '2026-12-01T09:10:00.000Z',
    answers: { q1: { selectedOption: 'B', isCorrect: false } },
    batchId: 'batch_a',
  } as any;

  const attemptStudentB: TestAttempt = {
    id: 'att_stu_b_1',
    testId: 'test_batch_b_1',
    testTitle: 'Probability Set B',
    testTopic: 'Probability',
    userId: 'stu_b',
    userName: 'Student B',
    userEmail: 'stub@example.com',
    score: 0,
    totalPoints: 4,
    percentage: 0,
    timeSpentSeconds: 35,
    passed: false,
    completedAt: '2026-12-01T09:12:00.000Z',
    createdAt: '2026-12-01T09:12:00.000Z',
    answers: { q1: { selectedOption: 'C', isCorrect: false } },
    batchId: 'batch_b',
  } as any;

  const guestAttemptBatchB: TestAttempt = {
    id: 'att_guest_b_1',
    testId: 'test_batch_b_1',
    testTitle: 'Probability Set B',
    testTopic: 'Probability',
    userId: 'guest_device_1',
    userName: 'Guest B',
    isGuest: true,
    score: 0,
    totalPoints: 4,
    percentage: 0,
    timeSpentSeconds: 20,
    passed: false,
    completedAt: '2026-12-01T09:14:00.000Z',
    createdAt: '2026-12-01T09:14:00.000Z',
    answers: { q1: { selectedOption: 'B', isCorrect: false } },
    batchId: 'batch_b',
  } as any;

  // Dispatch 1 test in batch_a and 1 test in batch_b
  const resA = await dispatchAdaptiveRemedialTests({
    sourceTests: [sampleTestA],
    filterType: ['wrong'],
    customTitle: 'Remedial Alpha',
    allAttempts: [attemptStudentA],
    batchId: 'batch_a',
  });
  const resB = await dispatchAdaptiveRemedialTests({
    sourceTests: [sampleTestB],
    filterType: ['wrong'],
    customTitle: 'Remedial Beta',
    allAttempts: [attemptStudentB],
    batchId: 'batch_b',
  });

  const dirA = resA.assignments[0];
  const dirB = resB.assignments[0];
  assert.equal(getMasterDispatchLedger().length, 2, 'Two directives dispatched');
  assert.equal(getSharedRemedialDirectivesLocal().length, 2, 'Two shared directives active locally');
  console.log('✅ Dispatched directives in batch_a & batch_b cleanly');

  // Test batch-scoped Unassign All (only unassigns batch_a's dispatch)
  await unassignAllRemedialTests([dirA.id]);
  const afterUnassignA = getMasterDispatchLedger();
  assert.equal(afterUnassignA.find((d) => d.id === dirA.id)?.isUnassigned, true, 'dirA is unassigned');
  assert.equal(Boolean(afterUnassignA.find((d) => d.id === dirB.id)?.isUnassigned), false, 'dirB remains assigned');
  assert.equal(getSharedRemedialDirectivesLocal().map((d) => d.id).includes(dirA.id), false, 'dirA removed from active shared store');
  assert.equal(getSharedRemedialDirectivesLocal().map((d) => d.id).includes(dirB.id), true, 'dirB stays in active shared store');
  console.log('✅ Scoped Unassign All only revokes target batch directive');

  // Test batch-scoped Delete All (only deletes batch_a's dispatch, leaves batch_b untouched!)
  const delResA = await deleteAllRemedialAssignments('both', { batchIds: ['batch_a', 'batch_b'], filterBatchId: 'batch_a' });
  assert.equal(delResA.count, 1, 'Deleted 1 directive in batch_a');
  assert.equal(getMasterDispatchLedger().length, 1, 'batch_b directive preserved');
  assert.equal(getMasterDispatchLedger()[0].id, dirB.id, 'Remaining directive is dirB');
  console.log('✅ Scoped Delete All removes only batch_a dispatches and preserves batch_b');

  // Test Device B multi-device cloud reconciliation:
  // Suppose Device B still has BOTH old dirA (revoked/deleted on Device A) AND old unassigned-stale dirB in its local ledger!
  const staleDirALocal: AssignedRemedialTest = { ...dirA, isUnassigned: false, updatedAt: '2026-12-01T09:15:00.000Z' };
  const staleDirBLocal: AssignedRemedialTest = { ...dirB, isUnassigned: false, updatedAt: '2026-12-01T09:16:00.000Z' };
  const newerDirBCloud: AssignedRemedialTest = { ...dirB, isUnassigned: true, unassignedAt: '2026-12-01T09:20:00.000Z', updatedAt: '2026-12-01T09:20:00.000Z' };

  const tombstones = mergeTombstoneDeletedIds(undefined, [dirA.id], '2026-12-01T09:21:00.000Z');
  const rec1 = reconcileMasterDispatchLedgerWithCloud({
    localLedger: [staleDirALocal, staleDirBLocal],
    cloudDocs: [
      {
        scopeKey: 'batch',
        batchId: 'batch_a',
        docExists: true,
        entries: {},
        deletedIds: tombstones,
        purgedBeforeAt: '2026-12-01T09:21:00.000Z',
      },
      {
        scopeKey: 'batch',
        batchId: 'batch_b',
        docExists: true,
        entries: { [dirB.id]: newerDirBCloud },
      },
    ],
    localDeletedIds: new Set(),
    localDismissedIds: new Set(),
  });

  assert.equal(rec1.mergedLedger.length, 1, 'Deleted dirA NEVER resurrects on Device B & zero duplicates created');
  assert.equal(rec1.mergedLedger[0].id, dirB.id, 'Only dirB survives');
  assert.equal(rec1.mergedLedger[0].isUnassigned, true, 'Newer cloud isUnassigned=true wins over stale Device B local isUnassigned=false');
  assert.ok(rec1.newlyDeletedIds.includes(dirA.id), 'dirA reported in newlyDeletedIds so Device B records local blacklist');
  console.log('✅ Multi-device cloud tombstone & newer-timestamp reconciliation prevents resurrection and duplicates');

  // Test post-Delete-All new creation survives purgedBeforeAt
  const brandNewDir: AssignedRemedialTest = {
    ...dirA,
    id: 'remedial_new_after_purge',
    createdAt: '2026-12-01T09:25:00.000Z',
    updatedAt: '2026-12-01T09:25:00.000Z',
  };
  const rec2 = reconcileMasterDispatchLedgerWithCloud({
    localLedger: [staleDirALocal],
    cloudDocs: [
      {
        scopeKey: 'batch',
        batchId: 'batch_a',
        docExists: true,
        entries: { [brandNewDir.id]: brandNewDir },
        purgedBeforeAt: '2026-12-01T09:21:00.000Z',
      },
    ],
    localDeletedIds: new Set(),
    localDismissedIds: new Set(),
  });
  assert.deepEqual(rec2.mergedLedger.map((d) => d.id), ['remedial_new_after_purge'], 'Post-purge dispatch stays live while pre-purge stale item is wiped');
  console.log('✅ Post-Delete-All new dispatch stays live while pre-purge stale copy is wiped');

  // Test single delete + re-toggle locally
  await toggleRemedialAssignmentStatus(dirB.id);
  assert.equal(getMasterDispatchLedger()[0].isUnassigned, true, 'dirB toggled to unassigned');
  await deleteRemedialAssignment(dirB.id, undefined, undefined, 'both');
  assert.equal(getMasterDispatchLedger().length, 0, 'Single delete removes remaining directive');
  assert.ok(getDeletedRemedialIds().has(dirB.id), 'Deleted ID recorded in blacklist');
  console.log('✅ Single toggle and delete cleanly clear ledger and record deletion blacklist');

  console.log('\n--- 2. Active Batch Context Local Filtering + Global "All" Option ---');
  const batchTestsList = [
    { id: 'bt_1', testId: 'test_batch_a_1', batchId: 'batch_a', title: 'Quadratic Equations Set A' },
    { id: 'bt_2', testId: 'test_batch_b_1', batchId: 'batch_b', title: 'Probability Set B' },
  ];
  const unlinkedGlobalTest: MathTest = {
    ...sampleTestA,
    id: 'test_global_1',
    title: 'Global Calculus Mock',
    batchId: undefined,
  } as any;
  const allTests = [sampleTestA, sampleTestB, unlinkedGlobalTest];

  const batchATests = filterTestsByActiveBatch({ tests: allTests, batchTests: batchTestsList, selectedBatchId: 'batch_a' });
  assert.deepEqual(batchATests.map((t) => t.id), ['test_batch_a_1'], 'Batch A shows ONLY Batch A tests');

  const batchBTests = filterTestsByActiveBatch({ tests: allTests, batchTests: batchTestsList, selectedBatchId: 'batch_b' });
  assert.deepEqual(batchBTests.map((t) => t.id), ['test_batch_b_1'], 'Batch B shows ONLY Batch B tests');

  const globalAllTests = filterTestsByActiveBatch({ tests: allTests, batchTests: batchTestsList, selectedBatchId: ALL_BATCHES_CONTEXT_ID });
  assert.deepEqual(globalAllTests.map((t) => t.id), ['test_batch_a_1', 'test_batch_b_1', 'test_global_1'], 'Active Batch "All" returns global view of all tests');

  const batchCZeroStudents = filterAttemptsByActiveBatch({
    attempts: [attemptStudentA, attemptStudentB, guestAttemptBatchB],
    selectedBatchId: 'batch_c_empty',
    enrolledUserIds: new Set(),
    enrolledEmails: new Set(),
    batchTestIds: new Set(),
  });
  assert.equal(batchCZeroStudents.length, 0, 'Empty batch returns 0 attempts (no fall-through to global attempts or cross-batch guests)');

  const batchAAttempts = filterAttemptsByActiveBatch({
    attempts: [attemptStudentA, attemptStudentB, guestAttemptBatchB],
    selectedBatchId: 'batch_a',
    enrolledUserIds: new Set(['stu_a']),
    enrolledEmails: new Set(['stua@example.com']),
    batchTestIds: new Set(['test_batch_a_1']),
  });
  assert.deepEqual(batchAAttempts.map((a) => a.id), ['att_stu_a_1'], 'Batch A attempts isolate Student B & Guest B out');

  const allModeAttempts = filterAttemptsByActiveBatch({
    attempts: [attemptStudentA, attemptStudentB, guestAttemptBatchB],
    selectedBatchId: ALL_BATCHES_CONTEXT_ID,
    enrolledUserIds: new Set(['stu_a']),
    enrolledEmails: new Set(['stua@example.com']),
    batchTestIds: new Set(['test_batch_a_1']),
  });
  assert.equal(allModeAttempts.length, 3, 'All Batches mode preserves all attempts globally');

  const ledgerSample = [dirA, dirB];
  assert.deepEqual(
    filterDispatchLedgerByActiveBatch(ledgerSample, 'batch_a').map((d) => d.id),
    [dirA.id],
    'Dispatch ledger filters strictly to Batch A'
  );
  assert.deepEqual(
    filterDispatchLedgerByActiveBatch(ledgerSample, ALL_BATCHES_CONTEXT_ID).map((d) => d.id),
    [dirA.id, dirB.id],
    'Dispatch ledger shows all workspace dispatches when Active Batch = All'
  );

  console.log('\n🎉 ALL MULTI-DEVICE REMEDIAL SYNC & ACTIVE BATCH FILTER CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
