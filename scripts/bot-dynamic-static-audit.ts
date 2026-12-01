// Self-contained localStorage/window/document shim for offline CLI simulation
const memStore: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in memStore ? memStore[k] : null),
  setItem: (k: string, v: string) => { memStore[k] = String(v); },
  removeItem: (k: string) => { delete memStore[k]; },
  clear: () => { Object.keys(memStore).forEach((k) => delete memStore[k]); },
  key: (i: number) => Object.keys(memStore)[i] ?? null,
  get length() { return Object.keys(memStore).length; },
};
(globalThis as any).window = {
  localStorage: (globalThis as any).localStorage,
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as any).document = {
  addEventListener: () => {},
  removeEventListener: () => {},
  visibilityState: 'visible',
};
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

let totalAssertions = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  totalAssertions++;
  console.log(`✅ ${msg}`);
}

function hasUnrenderedDynamicTag(text: string): boolean {
  if (!text) return false;
  if (/NaN|undefined/i.test(text)) return true;
  // Strip LaTeX commands before scanning for unresolved `{var}` or `{expr}`
  const withoutLatex = text.replace(/\\[a-zA-Z]+\s*(?:\{[^{}]*\})+/g, ' ');
  return /\{#?[a-zA-Z_][a-zA-Z0-9_]*(?:\s*[:=][^}]*)?\}|\{[^{}]*[\+\-\*\/\%\^\(\)][^{}]*\}/.test(withoutLatex);
}

async function runBot() {
  const { parseTestFromText, formatTestToText } = await import('../src/utils/testFormatConverter');
  const {
    isQuestionDynamicEligible,
    interpolateQuestionWithFixedVars,
    instantiateQuestion,
  } = await import('../src/lib/dynamicMathEngine/localMathEngine');
  const { validateQuestionEngineCompatibility } = await import('../src/lib/dynamicMathEngine/engineContract');
  const {
    dispatchAdaptiveRemedialTests,
    materializeRemedialTest,
  } = await import('../src/lib/masterAccount');

  console.log('==================================================================');
  console.log('🤖 ELEVATE DYNAMIC + STATIC + REMEDIAL FULL MATRIX BOT AUDIT');
  console.log('==================================================================\n');

  // 1. Author a comprehensive 15-question Mixed Static + Dynamic sample test covering ALL range syntaxes
  const rawMixedTestTxt = `
Title: Full Logic Mixed Dynamic & Static Audit Test
Topic: General Mathematics
Time: 30

Q1
Topic: Algebra
Question: If 3x + 7 = 22, what is the value of x?
A: 5
B: 4
C: 6
D: 7
Correct: A
Explanation: Subtracting 7 from both sides gives 3x = 15, so x = 5.
Hint: Isolate 3x first.

Q2
Topic: Calculus & Surds
Question: Simplify the static LaTeX expression \\frac{3}{4} + \\sqrt{16} - \\text{Area}.
A: \\frac{19}{4} - \\text{Area}
B: \\frac{15}{4}
C: \\frac{21}{4}
D: 4
Correct: A
Explanation: \\frac{3}{4} + 4 - \\text{Area} = \\frac{19}{4} - \\text{Area}.

Q3
Topic: Arithmetic
Question: A square has side length {a = 3..7} cm. What is its perimeter?
A: {4 * a} cm
B: {2 * a} cm
C: {a * a} cm
D: {4 * a + 2} cm
Correct: A
Explanation: Perimeter = 4 × {a} = {4 * a} cm.

Q4
Topic: Time, Speed & Distance
Question: A train travels at {s: 40 to 80 step 10} km/h for {t: 2 to 5} hours. Find total distance.
A: {s * t} km
B: {s * t + 10} km
C: {s * t - 10} km
D: {s + t} km
Correct: A
Explanation: Distance = {s} × {t} = {s * t} km.

Q5
Topic: Arithmetic
Question: A cyclist rides for {x: 20 + 60 step 10} minutes at 1 km/min. Distance covered?
A: {x} km
B: {x + 5} km
C: {x - 5} km
D: {x * 2} km
Correct: A
Explanation: At 1 km/min, distance = {x} km.

Q6
Topic: Arithmetic
Question: A tank holds {d: 40 - 16 step 8} liters and leaks 2 L/hour. Remaining after 1 hour?
A: {d - 2} L
B: {d + 2} L
C: {d} L
D: {d - 4} L
Correct: A
Explanation: {d} - 2 = {d - 2} L.

Q7
Topic: Number System
Question: Evaluate ({h: 2-5})² - 1.
A: {h * h - 1}
B: {h * h + 1}
C: {2 * h - 1}
D: {h - 1}
Correct: A
Explanation: ({h})² - 1 = {h * h - 1}.

Q8
Topic: Sequences
Question: Find double the geometric term {n: 2 to 32 *2}.
A: {2 * n}
B: {n + 2}
C: {n / 2}
D: {2 * n + 4}
Correct: A
Explanation: Twice {n} is {2 * n}.

Q9
Topic: Sequences
Question: Halve the descending geometric number {m: 64 to 8 /2}.
A: {m / 2}
B: {m / 4}
C: {m * 2}
D: {m - 4}
Correct: A
Explanation: Half of {m} is {m / 2}.

Q10
Topic: Arithmetic
Question: Add 5 to the descending step integer {v: 12 to 4 step -2}.
A: {v + 5}
B: {v + 3}
C: {v - 5}
D: {v * 2}
Correct: A
Explanation: {v} + 5 = {v + 5}.

Q11
Topic: Number System
Question: Find the product of even {e: 2 to 10 even} and prime {p: 3 to 13 prime}.
A: {e * p}
B: {e + p}
C: {e * p + 2}
D: {e * p - 2}
Correct: A
Explanation: Product = {e} × {p} = {e * p}.

Q12
Topic: Number System
Question: Compute {w in [3, 5, 7, 11]} × {z: 2|4|8|16}.
A: {w * z}
B: {w * z + 1}
C: {w + z}
D: {w * z - 1}
Correct: A
Explanation: {w} × {z} = {w * z}.

Q13
Topic: Algebra
Question: Given {#a: 6 to 12} a = {a} and b = {b: 1 to (a - 1)}, compute a - b.
A: {a - b}
B: {a + b}
C: {a - b + 2}
D: {a * b}
Correct: A
Explanation: Since a = {a} and b = {b}, a - b = {a - b}.

Q14
Topic: Geometry & Trigonometry
Question: Legs of a right triangle are {3 * k} cm and {4 * k} cm {#k = 1..4}. Hypotenuse?
A: {5 * k} cm
B: {5 * k + 2} cm
C: {5 * k - 1} cm
D: {7 * k} cm
Correct: A
Explanation: Hypotenuse = {5 * k} cm.
Vars:
  k: 2

Q15
Topic: Combinatorics & Fractions
Question: Simplify {#n = 2..5} {#r: 4 to 7} fraction {fraction(n, 6)} added to C({r}, 2) + gcd(6, 9) = {nCr(r, 2) + gcd(6, 9)}? Compute {nCr(r, 2)} + {gcd(6, 9)}.
A: {nCr(r, 2) + gcd(6, 9)}
B: {nCr(r, 2) + 1}
C: {nCr(r, 2)}
D: {nCr(r, 2) + 5}
Correct: A
Explanation: C({r}, 2) + gcd(6, 9) = {nCr(r, 2)} + 3 = {nCr(r, 2) + gcd(6, 9)}, fraction is {fraction(n, 6)}.
`;

  console.log('--- 1. Parsing, Roundtrip Serialization & Engine Compatibility ---');
  const parsedTest = parseTestFromText(rawMixedTestTxt);
  assert(parsedTest.questions.length === 15, `Parsed all 15 mixed questions (got ${parsedTest.questions.length})`);

  const serializedTxt = formatTestToText({ ...parsedTest, id: 'audit-mixed-1' } as MathTest);
  const roundtripped = parseTestFromText(serializedTxt);
  assert(roundtripped.questions.length === 15, 'Roundtrip formatTestToText -> parseTestFromText preserved 15 questions');

  const questions = roundtripped.questions;

  // Static protection check on Q1 & Q2
  assert(!isQuestionDynamicEligible(questions[0]), 'Q1 (plain static) is strictly static (not dynamic eligible)');
  assert(!isQuestionDynamicEligible(questions[1]), 'Q2 (static LaTeX with \\frac, \\sqrt, \\text) is strictly static');

  // Dynamic eligibility + engine contract check on Q3..Q15
  for (let i = 2; i < 15; i++) {
    const q = questions[i];
    const compat = validateQuestionEngineCompatibility(q, interpolateQuestionWithFixedVars(q));
    assert(isQuestionDynamicEligible(q), `Q${i + 1} detected as dynamic-eligible`);
    assert(
      compat.length === 0,
      `Q${i + 1} passed engine compatibility check (${compat.map((d) => d.message).join('; ') || '0 issues'})`
    );
  }

  console.log('\n--- 2. Baseline Render Check Across All 15 Questions ---');
  const baselineRendered = questions.map((q) => interpolateQuestionWithFixedVars(q));
  for (let i = 0; i < baselineRendered.length; i++) {
    const rq = baselineRendered[i];
    assert(!hasUnrenderedDynamicTag(rq.text), `Q${i + 1} baseline text cleanly rendered: "${rq.text.slice(0, 75)}"`);
    assert(rq.options.length === 4 && new Set(rq.options).size === 4, `Q${i + 1} baseline has 4 distinct options: ${rq.options.join(' | ')}`);
    assert(rq.options.every((o) => !hasUnrenderedDynamicTag(o)), `Q${i + 1} baseline options have 0 raw placeholders/NaN`);
    assert(!hasUnrenderedDynamicTag(rq.explanation || ''), `Q${i + 1} baseline explanation clean: "${(rq.explanation || '').slice(0, 70)}"`);
  }
  assert(
    baselineRendered[13].text.includes('6 cm and 8 cm') && baselineRendered[13].options[0] === '10 cm',
    'Q14 respects concrete Vars: k=2 in baseline render (6 cm, 8 cm -> 10 cm)'
  );
  assert(
    baselineRendered[1].text.includes('\\frac{3}{4}') && baselineRendered[1].text.includes('\\text{Area}'),
    'Q2 preserves static LaTeX verbatim without corrupting braces'
  );

  console.log('\n--- 3. Dynamic Multi-Variation Instantiation Check Across Q3..Q15 ---');
  for (let i = 2; i < questions.length; i++) {
    const q = questions[i];
    const seenTexts = new Set<string>();
    for (let s = 1; s <= 6; s++) {
      const inst = instantiateQuestion(q, { seed: s * 31337 + i, difficulty: 'Medium', preferFreshVariation: true });
      assert(!hasUnrenderedDynamicTag(inst.text), `Q${i + 1} dynamic seed ${s} text clean`);
      assert(inst.options.length === 4 && new Set(inst.options).size === 4, `Q${i + 1} dynamic seed ${s} has 4 distinct options`);
      assert(inst.options.every((o) => !hasUnrenderedDynamicTag(o)), `Q${i + 1} dynamic seed ${s} options clean`);
      assert(!hasUnrenderedDynamicTag(inst.explanation || ''), `Q${i + 1} dynamic seed ${s} explanation clean`);
      seenTexts.add(inst.text);
    }
    assert(seenTexts.size >= 2, `Q${i + 1} generates multiple distinct numeric variations (got ${seenTexts.size} variants)`);
  }

  console.log('\n--- 4. Custom Remedial Test Audit: Dynamic OFF vs Dynamic ON ---');
  const sourceTest: MathTest = {
    id: 'audit-source-mixed-01',
    title: 'Mixed Static + Dynamic Source Test',
    topic: 'General Mathematics',
    questions,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Student answered EVERY question wrongly so all 15 enter the Remedial pool
  const wrongAnswers: TestAttempt['answers'] = {};
  questions.forEach((q, idx) => {
    const qId = q.id || `q_${idx + 1}`;
    wrongAnswers[qId] = {
      questionId: qId,
      selectedOption: 'D',
      isCorrect: false,
      flagged: false,
      timeSpentSeconds: 10,
    };
  });

  const stuAttempt: TestAttempt = {
    id: 'att_bot_stu1',
    testId: sourceTest.id,
    testTitle: sourceTest.title,
    testTopic: sourceTest.topic,
    userId: 'bot_student_1',
    userEmail: 'bot1@elevate.test',
    userName: 'Bot Student 1',
    score: 0,
    totalPoints: questions.length,
    percentage: 0,
    passed: false,
    timeSpentSeconds: 150,
    answers: wrongAnswers,
    createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
  };

  const botProfile: UserProfile = {
    id: 'bot_student_1',
    email: 'bot1@elevate.test',
    displayName: 'Bot Student 1',
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
    totalTestsCreated: 0,
    totalTestsAttempted: 1,
    totalQuestionsSolved: 15,
    averageScore: 0,
  };

  // 4A. Dispatch Remedial with Dynamic Mode OFF (`isDynamic: false`)
  const dispatchStatic = await dispatchAdaptiveRemedialTests({
    sourceTests: [sourceTest],
    filterType: ['wrong'],
    customTitle: 'Remedial Practice (Static Mode OFF)',
    allAttempts: [stuAttempt],
    isDynamic: false,
  });
  assert(dispatchStatic.success && dispatchStatic.assignments.length === 1, 'Dispatched Remedial (Dynamic OFF)');
  const staticDirective = dispatchStatic.assignments[0];
  assert(staticDirective.isDynamic === false, 'Static Remedial assignment has isDynamic === false');

  const matStatic = materializeRemedialTest(staticDirective, [sourceTest], [stuAttempt], botProfile);
  assert(matStatic.isDynamic === false, 'Materialized Static Remedial test preserves isDynamic === false');
  assert(matStatic.questions.length === 15, `Materialized Static Remedial extracted all 15 wrong Qs (got ${matStatic.questions.length})`);

  for (let i = 0; i < 15; i++) {
    const sq = matStatic.questions[i];
    const base = baselineRendered[i];
    assert(sq.isDynamic === false, `Static Remedial Q${i + 1} forces isDynamic === false`);
    assert(
      sq.text === base.text && sq.options.join('||') === base.options.join('||'),
      `Static Remedial Q${i + 1} keeps EXACT same baseline version ("${sq.text.slice(0, 55)}")`
    );
  }

  // 4B. Dispatch Remedial with Dynamic Mode ON (`isDynamic: true`)
  const dispatchDyn = await dispatchAdaptiveRemedialTests({
    sourceTests: [sourceTest],
    filterType: ['wrong'],
    customTitle: 'Remedial Practice (Dynamic Mode ON)',
    allAttempts: [stuAttempt],
    isDynamic: true,
  });
  assert(dispatchDyn.success && dispatchDyn.assignments.length === 1, 'Dispatched Remedial (Dynamic ON)');
  const dynDirective = dispatchDyn.assignments[0];
  assert(dynDirective.isDynamic === true, 'Dynamic Remedial assignment has isDynamic === true');

  const matDyn = materializeRemedialTest(dynDirective, [sourceTest], [stuAttempt], botProfile);
  assert(matDyn.isDynamic === true, 'Materialized Dynamic Remedial test enables isDynamic === true');
  assert(matDyn.questions.length === 15, `Materialized Dynamic Remedial extracted all 15 wrong Qs (got ${matDyn.questions.length})`);

  // Static Q1 & Q2 must stay static and identical even when Remedial Dynamic Mode is ON
  assert(matDyn.questions[0].text === baselineRendered[0].text, 'Dynamic Remedial Q1 (static arithmetic) stays untouched');
  assert(matDyn.questions[1].text === baselineRendered[1].text, 'Dynamic Remedial Q2 (static LaTeX) stays untouched');

  // Dynamic Q3..Q15 must turn ON dynamic mode & produce varied concrete numbers (0 raw placeholders, 0 NaN)
  let variedCount = 0;
  for (let i = 2; i < 15; i++) {
    const dq = matDyn.questions[i];
    assert(dq.isDynamic === true, `Dynamic Remedial Q${i + 1} turns ON isDynamic === true`);
    assert(!hasUnrenderedDynamicTag(dq.text), `Dynamic Remedial Q${i + 1} text clean: "${dq.text.slice(0, 70)}"`);
    assert(dq.options.length === 4 && new Set(dq.options).size === 4, `Dynamic Remedial Q${i + 1} has 4 distinct options`);
    assert(dq.options.every((o) => !hasUnrenderedDynamicTag(o)), `Dynamic Remedial Q${i + 1} options clean`);
    assert(!hasUnrenderedDynamicTag(dq.explanation || ''), `Dynamic Remedial Q${i + 1} explanation clean`);
    if (dq.text !== baselineRendered[i].text) {
      variedCount++;
    }
  }
  assert(
    variedCount === 13,
    `All 13 dynamic-capable questions generated fresh variations different from baseline in Dynamic Remedial ON (${variedCount}/13)`
  );

  // 4C. Custom Test Builder Static OFF vs Dynamic ON parity check
  console.log('\n--- 5. Custom Test Generator Mode Check: Static OFF vs Dynamic ON ---');
  const customStaticQuestions = questions.map((q) => ({
    ...interpolateQuestionWithFixedVars(q),
    formulaVars: undefined,
    isDynamic: false,
    isStatic: true,
  }));
  const customDynamicQuestions = questions.map((q) =>
    isQuestionDynamicEligible(q)
      ? instantiateQuestion(q, { preferFreshVariation: true, seed: 88881 })
      : q
  );
  for (let i = 0; i < 15; i++) {
    assert(
      customStaticQuestions[i].isDynamic === false &&
        customStaticQuestions[i].text === baselineRendered[i].text,
      `Custom Test (Static OFF) Q${i + 1} keeps exact baseline concrete version`
    );
    if (i >= 2) {
      assert(
        customDynamicQuestions[i].isDynamic === true &&
          !hasUnrenderedDynamicTag(customDynamicQuestions[i].text) &&
          customDynamicQuestions[i].text !== baselineRendered[i].text,
        `Custom Test (Dynamic ON) Q${i + 1} generates fresh clean dynamic variant`
      );
    } else {
      assert(
        customDynamicQuestions[i].text === baselineRendered[i].text,
        `Custom Test (Dynamic ON) Q${i + 1} (static) remains untouched`
      );
    }
  }

  console.log(`\n🎉 BOT AUDIT COMPLETE: ${totalAssertions}/${totalAssertions} CHECKS PASSED!`);
}

runBot().catch((err) => {
  console.error('❌ BOT AUDIT FAILED:', err);
  process.exit(1);
});
