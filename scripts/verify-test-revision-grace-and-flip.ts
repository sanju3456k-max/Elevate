import assert from 'node:assert/strict';
import {
  resolveTestPaperVersion,
  doesAttemptBelongToTestPaper,
  diffTestQuestionsForRevision,
  regradeAttemptFromRevisedTest,
} from '../src/utils/testIdentity';
import type { MathTest, TestAttempt } from '../src/types';

const baseQuestions = [
  {
    id: 'q1',
    text: '2 + 2 = ?',
    options: ['3', '4', '5', '6'],
    correctAnswer: 1, // B (4)
    topic: 'Arithmetic',
  },
  {
    id: 'q2',
    text: 'Wrong key question',
    options: ['10', '20', '30', '40'],
    correctAnswer: 0, // Wrong initial key A, true is C (2)
    topic: 'Algebra',
  },
  {
    id: 'q3',
    text: 'Defective statement question',
    options: ['x', 'y', 'z', 'w'],
    correctAnswer: 0,
    topic: 'Calculus',
  },
] as any[];

const initialVersion = resolveTestPaperVersion(baseQuestions, null, false, 'auto');
const publishedTest: MathTest = {
  id: 'test_rev_01',
  title: 'Revision Test',
  topic: 'Mathematics',
  questions: baseQuestions,
  paperSignature: initialVersion.paperSignature,
  paperRevision: initialVersion.paperRevision,
  revisionNumber: 1,
  passingScorePercentage: 40,
};

// Prior Student A: answered q1=B (right), q2=C (actually right!), q3=unattempted
const attemptA: TestAttempt = {
  id: 'att_A',
  testId: 'test_rev_01',
  testTitle: 'Revision Test',
  testTopic: 'Mathematics',
  userId: 'uid_A',
  userEmail: 'a@test.com',
  userName: 'Student A',
  score: 3, // +4 (q1) -1 (q2) + 0 (q3)
  totalPoints: 12,
  percentage: 25,
  passed: false,
  timeSpentSeconds: 120,
  answers: {
    q1: { questionId: 'q1', selectedOption: '1', isCorrect: true, flagged: false, timeSpentSeconds: 30 },
    q2: { questionId: 'q2', selectedOption: '2', isCorrect: false, flagged: false, timeSpentSeconds: 40 },
  },
  userAnswers: { q1: 1, q2: 2 },
  completedAt: '2026-12-08T10:00:00Z',
  createdAt: '2026-12-08T10:00:00Z',
  paperSignature: publishedTest.paperSignature,
  paperRevision: publishedTest.paperRevision,
  revisionNumber: 1,
};

// Prior Student B: answered q1=B (right), q2=A (old wrong key!), q3=D (attempted defective q3)
const attemptB: TestAttempt = {
  ...attemptA,
  id: 'att_B',
  userId: 'uid_B',
  userEmail: 'b@test.com',
  userName: 'Student B',
  score: 7, // +4 (q1) +4 (q2 old key) -1 (q3)
  answers: {
    q1: { questionId: 'q1', selectedOption: '1', isCorrect: true, flagged: false, timeSpentSeconds: 30 },
    q2: { questionId: 'q2', selectedOption: '0', isCorrect: true, flagged: false, timeSpentSeconds: 40 },
    q3: { questionId: 'q3', selectedOption: '3', isCorrect: false, flagged: false, timeSpentSeconds: 50 },
  },
  userAnswers: { q1: 1, q2: 0, q3: 3 },
};

// Revise: fix q2 key to 2 (C), grant graceMode='all' + previousSnapshot on q3
const editedQuestions = [
  baseQuestions[0],
  { ...baseQuestions[1], correctAnswer: 2 },
  {
    ...baseQuestions[2],
    text: 'Corrected statement question',
    graceMode: 'all',
    previousSnapshot: {
      text: 'Defective statement question',
      options: ['x', 'y', 'z', 'w'],
      correctAnswer: 0,
    },
  },
] as any[];

const diffs = diffTestQuestionsForRevision(baseQuestions, editedQuestions);
assert.equal(diffs.length, 2, 'Should detect exactly q2 (key) and q3 (text + grace)');
assert.equal(diffs[0].answerKeyChanged, true);
assert.equal(diffs[1].textOrOptionsChanged, true);

// Revise mode MUST preserve paperRevision and paperSignature
const reviseVersion = resolveTestPaperVersion(editedQuestions, publishedTest, false, 'revise');
assert.equal(reviseVersion.paperRevision, 1, 'Revise must keep paperRevision=1');
assert.equal(reviseVersion.paperSignature, publishedTest.paperSignature, 'Revise must keep paperSignature');
assert.equal(reviseVersion.didBumpRevision, false);

const revisedTest: MathTest = {
  ...publishedTest,
  questions: editedQuestions,
  paperRevision: reviseVersion.paperRevision,
  paperSignature: reviseVersion.paperSignature,
  revisionNumber: 2,
};

// Prior attempts must STILL match the revised test!
assert.equal(doesAttemptBelongToTestPaper(attemptA, revisedTest), true);
assert.equal(doesAttemptBelongToTestPaper(attemptB, revisedTest), true);

// Regrade both students:
// Student A: q1 (+4) + q2 (+4, fixed key!) + q3 (+4, graceMode='all' even though unattempted!) = 12/12 (100%)
const regradedA = regradeAttemptFromRevisedTest(attemptA, revisedTest);
assert.equal(regradedA.score, 12);
assert.equal(regradedA.percentage, 100);
assert.equal(regradedA.answers.q3.graceAwarded, true);
assert.equal(regradedA.revisionNumber, 2);

// Student B: q1 (+4) + q2 (-1, old key was wrong!) + q3 (+4, graceMode='all') = 7/12 (58%)
const regradedB = regradeAttemptFromRevisedTest(attemptB, revisedTest);
assert.equal(regradedB.score, 7);
assert.equal(regradedB.answers.q2.isCorrect, false);
assert.equal(regradedB.answers.q3.graceAwarded, true);

// Start New Session MUST bump paperRevision to 2 and isolate v1 attempts
const newSessionVersion = resolveTestPaperVersion(editedQuestions, publishedTest, true, 'new_session');
assert.equal(newSessionVersion.paperRevision, 2);
assert.equal(newSessionVersion.didBumpRevision, true);
const v2Test: MathTest = {
  ...publishedTest,
  questions: editedQuestions,
  paperRevision: newSessionVersion.paperRevision,
  paperSignature: newSessionVersion.paperSignature,
  revisionNumber: 1,
};
assert.equal(doesAttemptBelongToTestPaper(attemptA, v2Test), false, 'v1 attempt must stay isolated from v2 session');

console.log('ALL TEST REVISION, GRACE MARKS & FLIP CHECKS PASSED');
