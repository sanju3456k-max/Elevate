import assert from 'node:assert/strict';

// Provide minimal browser globals for module evaluation in Node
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
  const { checkPaidStudentWarmBootEnrollment, hasArrayChanged } = await import('../src/lms/LmsContext');
  const { mergePublishedMasterTests } = await import('../src/lib/masterAccount');

  // 1. Paid student retains batch access during warm boot while auth.currentUser is null
  const paidUser = {
    id: 'uid_paid_1',
    email: 'paid@example.com',
    phone: '+919999999999',
    role: 'student',
    enrolledBatchIds: ['batch_jee_2026'],
  };
  assert.equal(
    checkPaidStudentWarmBootEnrollment('batch_jee_2026', null, paidUser, [], new Set()),
    true,
    'Paid student must keep immediate access on warm boot before auth.currentUser resolves'
  );
  assert.equal(
    checkPaidStudentWarmBootEnrollment('batch_other', null, paidUser, [], new Set()),
    false,
    'Paid student must not unlock unenrolled batches'
  );

  // 2. Guest user cannot bypass enrollment via tampered enrolledBatchIds
  const guestUser = {
    id: 'user_guest_local',
    role: 'guest',
    enrolledBatchIds: ['batch_jee_2026'],
  };
  assert.equal(
    checkPaidStudentWarmBootEnrollment('batch_jee_2026', null, guestUser, [], new Set()),
    false,
    'Guest user must never be treated as roster-enrolled'
  );

  // 3. Roster enrollment matching ignores enr_guest_ and matches real active enrollment
  const enrollments = [
    {
      id: 'enr_guest_1',
      batchId: 'batch_secret',
      userId: 'uid_paid_1',
      studentName: 'Paid Student',
      studentEmail: 'paid@example.com',
      enrolledAt: '2026-01-01T00:00:00Z',
      status: 'active' as const,
    },
    {
      id: 'enr_real_2',
      batchId: 'batch_paid_2',
      userId: 'uid_paid_1',
      studentName: 'Paid Student',
      studentEmail: 'paid@example.com',
      enrolledAt: '2026-01-01T00:00:00Z',
      status: 'active' as const,
    },
  ];
  assert.equal(
    checkPaidStudentWarmBootEnrollment('batch_secret', null, { ...paidUser, enrolledBatchIds: [] }, enrollments, new Set()),
    false,
    'enr_guest_ prefix must be ignored'
  );
  assert.equal(
    checkPaidStudentWarmBootEnrollment('batch_paid_2', null, { ...paidUser, enrolledBatchIds: [] }, enrollments, new Set()),
    true,
    'Real active enrollment must grant access on warm boot'
  );

  // 4. Equality guard avoids redundant re-renders when cloud payload is unchanged
  const listA = [
    { id: 'c1', title: 'Algebra', order: 1 },
    { id: 'c2', title: 'Calculus', order: 2 },
  ];
  const listB = [
    { id: 'c1', title: 'Algebra', order: 1 },
    { id: 'c2', title: 'Calculus', order: 2 },
  ];
  const listC = [
    { id: 'c1', title: 'Algebra Updated', order: 1 },
    { id: 'c2', title: 'Calculus', order: 2 },
  ];
  assert.equal(
    hasArrayChanged(listA, listB, (x) => `${x.id}:${x.title}:${x.order}`),
    false,
    'Identical cloud payload should return false (0 re-renders)'
  );
  assert.equal(
    hasArrayChanged(listA, listC, (x) => `${x.id}:${x.title}:${x.order}`),
    true,
    'Changed cloud payload should return true'
  );

  // 5. mergePublishedMasterTests includes enrolled batch test when user is passed
  const { secureStorage } = await import('../src/lib/secureStorage');
  secureStorage.setItem(
    'elevatelabs_batch_tests_v2',
    JSON.stringify([
      {
        id: 'bt_entry_1',
        testId: 'test_batch_1',
        title: 'Paid Batch Test 1',
        batchId: 'batch_jee_2026',
        isPublished: true,
        questions: [],
      },
    ])
  );
  secureStorage.setItem(
    'elevatelabs_enrollments_v2',
    JSON.stringify([
      {
        id: 'enr_real_1',
        batchId: 'batch_jee_2026',
        userId: 'uid_paid_1',
        studentEmail: 'paid@example.com',
        status: 'active',
      },
    ])
  );
  const withoutUser = mergePublishedMasterTests([], false, false);
  const withUser = mergePublishedMasterTests([], false, false, {
    uid: 'uid_paid_1',
    email: 'paid@example.com',
    enrolledBatchIds: ['batch_jee_2026'],
  });
  assert.equal(
    withoutUser.some((t: any) => t.id === 'test_batch_1'),
    false,
    'Without user, batch-only test is excluded'
  );
  assert.equal(
    withUser.some((t: any) => t.id === 'test_batch_1'),
    true,
    'With user passed, enrolled batch-only test must be included'
  );

  console.log('ALL PAID STUDENT ACCESS & ZERO-GLITCH BOOT CHECKS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
