import type { MathQuestion, MathTest, TestAttempt, TestHistoryEntry, UserProfile } from '../types';

/**
 * Sanitize a test identifier for Firestore document keys and localStorage keys.
 */
export function sanitizeTestKeySegment(id: string): string {
  return (id || 'default').trim().replace(/[./[\]*~#$]/g, '_');
}

/**
 * Normalize text for structural comparison while preserving digits, decimals,
 * math operators, and `{...}` dynamic variable/range declarations.
 * Minor spelling/punctuation/whitespace typo fixes normalize cleanly without
 * invalidating existing scores when mathematical content is unchanged.
 */
export function normalizeStructuralToken(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let normalized = raw.toLowerCase().trim();
  // Remove leading/trailing whitespace inside or around prose punctuation without touching math operators or braces
  normalized = normalized.replace(/(?<!\d)[.,!?;:'"“”‘’()]+|[.,!?;:'"“”‘’()]+(?!\d)/g, ' ');
  normalized = normalized.replace(/\s+/g, ' ').trim();
  return normalized;
}

/**
 * Compute a deterministic 64-bit structural fingerprint (`ps1_<16-hex>`) from a
 * paper's template questions. Two papers with identical numbers, variables,
 * options, answer keys, and marks share the same signature.
 */
export function computePaperStructureSignature(questions: MathQuestion[] = []): string {
  if (!Array.isArray(questions) || questions.length === 0) return '';

  const canonicalPayload = questions.map((q, idx) => {
    const qAny = q as any;
    const stem = normalizeStructuralToken(q.text || qAny.questionText || '');
    const opts = Array.isArray(q.options) ? q.options.map((o) => normalizeStructuralToken(String(o || ''))) : [];
    const ans = normalizeStructuralToken(String(q.correctAnswer || ''));
    const qType = (q.type || (opts.length > 0 ? 'mcq' : 'subjective')).toLowerCase();
    const marks = typeof qAny.marks === 'number' ? qAny.marks : 1;
    const neg = typeof qAny.negativeMarks === 'number' ? qAny.negativeMarks : 0;
    return `${idx}:${qType}:${stem}|${opts.join('~')}|${ans}|${marks}:${neg}`;
  }).join('||');

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonicalPayload.length; i++) {
    const c = canonicalPayload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }

  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `ps1_${hex1}${hex2}`;
}

/**
 * Canonical strictly-isolated leaderboard / storage key for a test & paper revision.
 * Never derives keys from `testTitle`, eliminating identical-title collisions.
 */
export function getStrictLeaderboardId(testId: string, paperRevision?: number, batchId?: string | null): string {
  const safeId = sanitizeTestKeySegment(testId || 'default');
  const cleanBatch = batchId ? sanitizeTestKeySegment(String(batchId).trim()) : '';
  const base = cleanBatch ? `${cleanBatch}__${safeId}` : safeId;
  if (typeof paperRevision === 'number' && Number.isFinite(paperRevision) && paperRevision > 1) {
    return `${base}__r${Math.floor(paperRevision)}`;
  }
  return base;
}

/**
 * Canonical storage key inside `userProfile.testHistories`.
 */
export function getTestHistoryStorageKey(testId: string, paperRevision?: number, batchId?: string | null): string {
  return getStrictLeaderboardId(testId, paperRevision, batchId);
}

/**
 * Mint a deterministic batch-scoped test instance ID (`<batchId>__<sourceTestId>`)
 * so the same Master test published into multiple batches gets an independent
 * card, attempt history, D1 row, and leaderboard per batch.
 */
export function getBatchScopedTestId(batchId: string | null | undefined, sourceTestId: string): string {
  const cleanSource = String(sourceTestId || '').trim();
  const cleanBatch = String(batchId || '').trim();
  if (!cleanBatch || !cleanSource) return cleanSource;
  const prefix = `${cleanBatch}__`;
  if (cleanSource.startsWith(prefix)) return cleanSource;
  return `${prefix}${cleanSource}`;
}

/**
 * Resolve the canonical Master/library source test ID from a test or batch card.
 */
export function getSourceTestId(
  test: { id?: string; testId?: string; originalTestId?: string; batchId?: string } | null | undefined
): string {
  if (!test) return '';
  const orig = String(test.originalTestId || '').trim();
  if (orig) return orig;
  const rawId = String(test.testId || test.id || '').trim();
  const cleanBatch = String(test.batchId || '').trim();
  if (cleanBatch && rawId.startsWith(`${cleanBatch}__`)) {
    return rawId.slice(cleanBatch.length + 2);
  }
  return rawId;
}

/**
 * Extract math/numeric/template signature tokens (`{...}`, numbers, operators) so any
 * numerical or formula change is immediately detected even if phrasing stays similar.
 */
function extractMathSignatureTokens(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const braces = raw.match(/\{[^}]+\}/g) || [];
  const numsAndOps = raw.match(/\d+(?:\.\d+)?|[+\-*/^=<>%√≥≤×÷]/g) || [];
  return [...braces, ...numsAndOps].join('|');
}

function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b || a.length < 2 || b.length < 2) return 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      overlap++;
      bigramsA.set(bg, count - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

/**
 * Determine whether two question papers are structurally equivalent
 * (allows minor spelling/punctuation typo fixes while catching any change in
 * question count, numbers, formulas, options, answer key, or rewrites).
 */
export function areQuestionsStructurallyEquivalent(
  prevQuestions: MathQuestion[] = [],
  nextQuestions: MathQuestion[] = []
): boolean {
  if (!Array.isArray(prevQuestions) || !Array.isArray(nextQuestions)) return false;
  if (prevQuestions.length !== nextQuestions.length) return false;

  for (let i = 0; i < prevQuestions.length; i++) {
    const prev = prevQuestions[i];
    const next = nextQuestions[i];
    if (!prev || !next) return false;

    const prevAny = prev as any;
    const nextAny = next as any;
    const prevType = (prev.type || (Array.isArray(prev.options) && prev.options.length > 0 ? 'mcq' : 'subjective')).toLowerCase();
    const nextType = (next.type || (Array.isArray(next.options) && next.options.length > 0 ? 'mcq' : 'subjective')).toLowerCase();
    if (prevType !== nextType) return false;

    if ((typeof prevAny.marks === 'number' ? prevAny.marks : 1) !== (typeof nextAny.marks === 'number' ? nextAny.marks : 1)) return false;
    if ((typeof prevAny.negativeMarks === 'number' ? prevAny.negativeMarks : 0) !== (typeof nextAny.negativeMarks === 'number' ? nextAny.negativeMarks : 0)) return false;

    if (normalizeStructuralToken(String(prev.correctAnswer || '')) !== normalizeStructuralToken(String(next.correctAnswer || ''))) {
      return false;
    }

    const prevOpts = Array.isArray(prev.options) ? prev.options : [];
    const nextOpts = Array.isArray(next.options) ? next.options : [];
    if (prevOpts.length !== nextOpts.length) return false;
    for (let j = 0; j < prevOpts.length; j++) {
      const oA = normalizeStructuralToken(String(prevOpts[j] || ''));
      const oB = normalizeStructuralToken(String(nextOpts[j] || ''));
      if (extractMathSignatureTokens(oA) !== extractMathSignatureTokens(oB)) return false;
      if (diceSimilarity(oA, oB) < 0.85) return false;
    }

    const stemA = normalizeStructuralToken(prev.text || prevAny.questionText || '');
    const stemB = normalizeStructuralToken(next.text || nextAny.questionText || '');
    if (extractMathSignatureTokens(stemA) !== extractMathSignatureTokens(stemB)) return false;
    if (diceSimilarity(stemA, stemB) < 0.85) return false;
  }

  return true;
}

/**
 * Resolve paperSignature & paperRevision when creating or updating a test.
 * Automatically increments `paperRevision` if an existing test with known
 * structural questions/signature changes mathematically (or when `forceBumpRevision` is true).
 */
export function resolveTestPaperVersion(
  nextQuestions: MathQuestion[],
  existingTest?: Pick<MathTest, 'paperSignature' | 'paperRevision' | 'questions'> | null,
  forceBumpRevision = false,
  mode: 'auto' | 'revise' | 'new_session' = 'auto'
): { paperSignature: string; paperRevision: number; didBumpRevision: boolean } {
  const nextSignature = computePaperStructureSignature(nextQuestions);
  if (!existingTest) {
    return { paperSignature: nextSignature, paperRevision: 1, didBumpRevision: false };
  }

  const prevRevision =
    typeof existingTest.paperRevision === 'number' && existingTest.paperRevision > 0
      ? Math.floor(existingTest.paperRevision)
      : 1;
  const prevSignature = existingTest.paperSignature || '';

  // Under explicit 'revise' mode, NEVER bump paperRevision or change paperSignature
  // so existing student attempts & leaderboards stay bound to the same paper!
  if (mode === 'revise') {
    return {
      paperSignature: prevSignature || nextSignature,
      paperRevision: prevRevision,
      didBumpRevision: false,
    };
  }

  let signatureChanged = false;
  if (Array.isArray(existingTest.questions) && existingTest.questions.length > 0) {
    signatureChanged = !areQuestionsStructurallyEquivalent(existingTest.questions, nextQuestions);
  } else if (prevSignature && nextSignature && prevSignature !== nextSignature) {
    signatureChanged = true;
  }

  if (mode === 'new_session' || forceBumpRevision || signatureChanged) {
    return {
      paperSignature: nextSignature || prevSignature,
      paperRevision: prevRevision + 1,
      didBumpRevision: true,
    };
  }

  return {
    paperSignature: prevSignature || nextSignature,
    paperRevision: prevRevision,
    didBumpRevision: false,
  };
}

export interface QuestionRevisionDiff {
  index: number;
  questionId: string;
  prevQuestion?: MathQuestion;
  nextQuestion: MathQuestion;
  textOrOptionsChanged: boolean;
  answerKeyChanged: boolean;
  isNewOrReplaced: boolean;
}

/**
 * Compares previous published questions with edited questions for the Revise Test panel.
 */
export function diffTestQuestionsForRevision(
  prevQuestions: MathQuestion[] = [],
  nextQuestions: MathQuestion[] = []
): QuestionRevisionDiff[] {
  const diffs: QuestionRevisionDiff[] = [];
  nextQuestions.forEach((nextQ, idx) => {
    const prevQ =
      prevQuestions.find((pq) => pq.id && nextQ.id && pq.id === nextQ.id) ||
      prevQuestions[idx];
    if (!prevQ) {
      diffs.push({
        index: idx,
        questionId: nextQ.id || `q_${idx + 1}`,
        nextQuestion: nextQ,
        textOrOptionsChanged: true,
        answerKeyChanged: true,
        isNewOrReplaced: true,
      });
      return;
    }

    const prevText = String(prevQ.text || prevQ.question || '').trim();
    const nextText = String(nextQ.text || nextQ.question || '').trim();
    const prevOpts = (prevQ.options || []).map((o) => String(o || '').trim()).join('||');
    const nextOpts = (nextQ.options || []).map((o) => String(o || '').trim()).join('||');
    const textOrOptionsChanged = prevText !== nextText || prevOpts !== nextOpts;

    const prevKey = `${Number(prevQ.correctAnswer ?? -1)}:${(prevQ.correctAnswers || []).join(',')}`;
    const nextKey = `${Number(nextQ.correctAnswer ?? -1)}:${(nextQ.correctAnswers || []).join(',')}`;
    const answerKeyChanged = prevKey !== nextKey;

    if (textOrOptionsChanged || answerKeyChanged || nextQ.graceMode && nextQ.graceMode !== 'none' || nextQ.isDropped) {
      diffs.push({
        index: idx,
        questionId: nextQ.id || prevQ.id || `q_${idx + 1}`,
        prevQuestion: prevQ,
        nextQuestion: nextQ,
        textOrOptionsChanged,
        answerKeyChanged,
        isNewOrReplaced: false,
      });
    }
  });
  return diffs;
}

/**
 * Deterministically re-grades a prior TestAttempt against a revised MathTest.
 * Updates score, totalPoints, percentage, passed, wrong/unattempted indices, and per-question answers.
 */
export function regradeAttemptFromRevisedTest(
  attempt: TestAttempt,
  revisedTest: MathTest
): TestAttempt {
  if (!attempt || !revisedTest || !Array.isArray(revisedTest.questions)) return attempt;

  const nextAnswers: Record<string, any> = { ...(attempt.answers || {}) };
  const wrongIndices: number[] = [];
  const unattemptedIndices: number[] = [];
  const flaggedIndices: number[] = [];
  const appliedGraceByQuestion: Record<string, number> = {};

  let totalScore = 0;
  let totalPoints = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  revisedTest.questions.forEach((q, idx) => {
    const qId = q.id || `q_${idx + 1}`;
    const posMarks = typeof (q as any).marks === 'number' ? Number((q as any).marks) : (typeof (q as any).positiveMarks === 'number' ? Number((q as any).positiveMarks) : 4);
    const negMarks = typeof (q as any).negativeMarks === 'number' ? Number((q as any).negativeMarks) : 1;

    const rawUserAns =
      attempt.userAnswers?.[qId] ??
      attempt.userAnswers?.[String(idx)] ??
      attempt.answers?.[qId]?.selectedOption ??
      attempt.answers?.[String(idx)]?.selectedOption;

    const ansStr = rawUserAns !== undefined && rawUserAns !== null ? String(rawUserAns).trim() : '';
    const isAttempted = ansStr !== '';
    const prevAnsEntry = attempt.answers?.[qId] || attempt.answers?.[String(idx)];
    const isFlagged = Boolean(prevAnsEntry?.flagged || attempt.flaggedQuestionIndices?.includes(idx));
    if (isFlagged) flaggedIndices.push(idx);

    const graceMode = q.isDropped ? 'all' : (q.graceMode || 'none');
    const customGrace = typeof q.graceMarks === 'number' && Number.isFinite(q.graceMarks) ? q.graceMarks : posMarks;

    if (q.isDropped && graceMode === 'all') {
      // Dropped question converted to universal grace: award +customGrace without inflating denominator, or include in points
      totalPoints += posMarks;
      totalScore += customGrace;
      correctCount += 1;
      appliedGraceByQuestion[qId] = customGrace;
      nextAnswers[qId] = {
        ...(prevAnsEntry || {}),
        questionId: qId,
        selectedOption: ansStr,
        isCorrect: true,
        flagged: isFlagged,
        timeSpentSeconds: prevAnsEntry?.timeSpentSeconds || 0,
        graceAwarded: true,
        graceMarks: customGrace,
      };
      return;
    }

    totalPoints += posMarks;

    if (graceMode === 'all' || (graceMode === 'attempted' && isAttempted)) {
      totalScore += customGrace;
      correctCount += 1;
      appliedGraceByQuestion[qId] = customGrace;
      nextAnswers[qId] = {
        ...(prevAnsEntry || {}),
        questionId: qId,
        selectedOption: ansStr,
        isCorrect: true,
        flagged: isFlagged,
        timeSpentSeconds: prevAnsEntry?.timeSpentSeconds || 0,
        graceAwarded: true,
        graceMarks: customGrace,
      };
      return;
    }

    if (!isAttempted) {
      unansweredCount += 1;
      unattemptedIndices.push(idx);
      nextAnswers[qId] = {
        ...(prevAnsEntry || {}),
        questionId: qId,
        selectedOption: '',
        isCorrect: false,
        flagged: isFlagged,
        timeSpentSeconds: prevAnsEntry?.timeSpentSeconds || 0,
        graceAwarded: false,
        graceMarks: 0,
      };
      return;
    }

    const ansNum = Number(ansStr);
    const letterIdx = ['A', 'B', 'C', 'D'].indexOf(ansStr.toUpperCase());
    const chosenIdx = Number.isFinite(ansNum) && ansStr !== '' ? ansNum : letterIdx;

    const validAnswers = Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
      ? q.correctAnswers
      : [Number(q.correctAnswer ?? 0)];
    const isRight = validAnswers.includes(chosenIdx) || String(q.correctAnswer) === ansStr;

    if (isRight) {
      totalScore += posMarks;
      correctCount += 1;
    } else {
      totalScore -= negMarks;
      incorrectCount += 1;
      wrongIndices.push(idx);
    }

    nextAnswers[qId] = {
      ...(prevAnsEntry || {}),
      questionId: qId,
      selectedOption: ansStr,
      isCorrect: isRight,
      flagged: isFlagged,
      timeSpentSeconds: prevAnsEntry?.timeSpentSeconds || 0,
      graceAwarded: false,
      graceMarks: 0,
    };
  });

  const percentage = totalPoints > 0 ? Math.max(0, Math.round((totalScore / totalPoints) * 100)) : 0;
  const passingPct = typeof revisedTest.passingScorePercentage === 'number' ? revisedTest.passingScorePercentage : 40;

  return {
    ...attempt,
    score: totalScore,
    totalPoints,
    percentage,
    passed: percentage >= passingPct,
    correctCount,
    incorrectCount,
    unansweredCount,
    wrongQuestionIndices: wrongIndices,
    unattemptedQuestionIndices: unattemptedIndices,
    flaggedQuestionIndices: flaggedIndices,
    answers: nextAnswers,
    revisionNumber: revisedTest.revisionNumber || attempt.revisionNumber || 1,
    appliedGraceByQuestion,
  };
}

/**
 * Strict ownership matcher: an attempt belongs to a test paper ONLY if `testId`
 * matches verbatim AND its `paperRevision` / `paperSignature` matches.
 * Never matches across distinct tests by `testTitle`.
 */
export function doesAttemptBelongToTestPaper(
  attempt: (Pick<TestAttempt, 'testId' | 'paperRevision' | 'paperSignature'> & { batchId?: string | null }) | null | undefined,
  test: (Pick<MathTest, 'id' | 'paperRevision' | 'paperSignature'> & { batchId?: string | null }) | null | undefined
): boolean {
  if (!attempt || !test || !attempt.testId || !test.id) return false;
  if (String(attempt.testId).trim() !== String(test.id).trim()) return false;

  const testBatch = test.batchId ? String(test.batchId).trim() : '';
  const attBatch = attempt.batchId ? String(attempt.batchId).trim() : '';
  if (testBatch && attBatch && testBatch !== attBatch) return false;

  const testRev = typeof test.paperRevision === 'number' && test.paperRevision > 0 ? Math.floor(test.paperRevision) : 1;
  const attRev = typeof attempt.paperRevision === 'number' && attempt.paperRevision > 0 ? Math.floor(attempt.paperRevision) : 1;
  if (testRev !== attRev) return false;

  if (test.paperSignature && attempt.paperSignature && test.paperSignature !== attempt.paperSignature) {
    return false;
  }

  return true;
}

/**
 * Resolve sorted, deduplicated attempts + first/last summary strictly for a given test & paper revision.
 */
export function resolveAttemptsForTest(
  test: MathTest | null | undefined,
  attempts: TestAttempt[] = [],
  userProfile?: UserProfile | null
): {
  attempts: TestAttempt[];
  firstAttempt: TestAttempt | null;
  lastAttempt: TestAttempt | null;
  hasMultipleAttempts: boolean;
  recordedAttemptCount: number;
  cloudHistory: TestHistoryEntry | null;
} {
  if (!test || !test.id) {
    return {
      attempts: [],
      firstAttempt: null,
      lastAttempt: null,
      hasMultipleAttempts: false,
      recordedAttemptCount: 0,
      cloudHistory: null,
    };
  }

  const testBatchId = (test as any).batchId || null;
  const historyKey = getTestHistoryStorageKey(test.id, test.paperRevision, testBatchId);
  const rawSafeKey = sanitizeTestKeySegment(test.id);
  const isInitialRev = !test.paperRevision || test.paperRevision <= 1;

  let cloudHistory: TestHistoryEntry | null = null;
  const histories = userProfile?.testHistories;
  if (histories && typeof histories === 'object') {
    const directCandidate =
      histories[historyKey] ||
      (!testBatchId && isInitialRev ? histories[rawSafeKey] || histories[test.id] : undefined) ||
      (Object.values(histories) as (TestHistoryEntry | undefined)[]).find(
        (entry) =>
          entry &&
          entry.testId === test.id &&
          ((entry.paperRevision || 1) === (test.paperRevision || 1)) &&
          (!testBatchId || !(entry as any).batchId || (entry as any).batchId === testBatchId) &&
          (!test.paperSignature || !entry.paperSignature || entry.paperSignature === test.paperSignature)
      );
    if (directCandidate) {
      cloudHistory = directCandidate;
    }
  }

  const combinedMap = new Map<string, TestAttempt>();
  if (cloudHistory?.firstAttempt?.id && doesAttemptBelongToTestPaper({ ...cloudHistory.firstAttempt, testId: cloudHistory.firstAttempt.testId || test.id }, test)) {
    combinedMap.set(cloudHistory.firstAttempt.id, cloudHistory.firstAttempt);
  }
  if (cloudHistory?.lastAttempt?.id && doesAttemptBelongToTestPaper({ ...cloudHistory.lastAttempt, testId: cloudHistory.lastAttempt.testId || test.id }, test)) {
    combinedMap.set(cloudHistory.lastAttempt.id, cloudHistory.lastAttempt);
  }

  for (const att of attempts || []) {
    if (att && att.id && doesAttemptBelongToTestPaper(att, test) && !combinedMap.has(att.id)) {
      combinedMap.set(att.id, att);
    }
  }

  const sorted = Array.from(combinedMap.values()).sort(
    (a, b) =>
      new Date(a.completedAt || a.createdAt || 0).getTime() -
      new Date(b.completedAt || b.createdAt || 0).getTime()
  );

  // Retain only strictly earliest + latest if multiple exist (matching app storage pruning)
  const pruned = sorted.length > 2 ? [sorted[0], sorted[sorted.length - 1]] : sorted;
  const recordedAttemptCount = Math.max(cloudHistory?.attemptCount || 0, sorted.length);
  const firstAttempt = pruned.length > 0 ? pruned[0] : cloudHistory?.firstAttempt || null;
  const rawLast = pruned.length > 1 ? pruned[pruned.length - 1] : cloudHistory?.lastAttempt || null;
  const hasMultipleAttempts = Boolean(firstAttempt && rawLast && firstAttempt.id !== rawLast.id && recordedAttemptCount > 1);

  return {
    attempts: pruned,
    firstAttempt,
    lastAttempt: hasMultipleAttempts ? rawLast : null,
    hasMultipleAttempts,
    recordedAttemptCount,
    cloudHistory,
  };
}

/**
 * Guarantees a test has a non-empty unique ID, non-empty title, and that every
 * question inside `test.questions` has a unique ID scoped to `test.id` so two
 * tests in a batch never collide on generic IDs like `q1` or `q_1`.
 */
export function ensureUniqueTestAndQuestionIds(test: MathTest): MathTest {
  const resolvedId =
    (test.id || '').trim() ||
    `test_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const safeTestId = sanitizeTestKeySegment(resolvedId);
  const resolvedTitle =
    String(test.title || (test as any).testTitle || '').trim() || 'Untitled Assessment';

  const seenQIds = new Set<string>();
  const normalizedQuestions = (Array.isArray(test.questions) ? test.questions : []).map(
    (q, idx) => {
      const rawQId = String(q?.id || '').trim();
      const isGeneric =
        !rawQId ||
        /^q_?\d+$/i.test(rawQId) ||
        /^question_?\d+$/i.test(rawQId);
      const alreadyScoped = rawQId.startsWith(`${safeTestId}__`);
      let nextQId =
        !isGeneric && alreadyScoped && !seenQIds.has(rawQId)
          ? rawQId
          : `${safeTestId}__q${idx + 1}`;
      while (seenQIds.has(nextQId)) {
        nextQId = `${safeTestId}__q${idx + 1}_${Math.random().toString(36).substring(2, 5)}`;
      }
      seenQIds.add(nextQId);
      return {
        ...q,
        id: nextQId,
      };
    }
  );

  return {
    ...test,
    id: resolvedId,
    title: resolvedTitle,
    questions: normalizedQuestions,
  };
}
