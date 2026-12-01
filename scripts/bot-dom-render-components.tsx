import { Window } from 'happy-dom';

const happyWin = new Window({ url: 'http://localhost:3000/', width: 1280, height: 900 });
happyWin.document.open();
happyWin.document.write('<!DOCTYPE html><html><head></head><body></body></html>');
happyWin.document.close();
(globalThis as any).window = happyWin;
(globalThis as any).document = happyWin.document;
(globalThis as any).localStorage = happyWin.localStorage;
(globalThis as any).sessionStorage = happyWin.sessionStorage;
(globalThis as any).HTMLElement = happyWin.HTMLElement;
(globalThis as any).Element = happyWin.Element;
(globalThis as any).Node = happyWin.Node;
(globalThis as any).MutationObserver = happyWin.MutationObserver;
(globalThis as any).DOMParser = happyWin.DOMParser;
(globalThis as any).CustomEvent = happyWin.CustomEvent;
(globalThis as any).Event = happyWin.Event;
(globalThis as any).KeyboardEvent = happyWin.KeyboardEvent;
(globalThis as any).MouseEvent = happyWin.MouseEvent;
(globalThis as any).getComputedStyle = happyWin.getComputedStyle.bind(happyWin);
(globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as any;
(globalThis as any).cancelAnimationFrame = (id: any) => clearTimeout(id);
(globalThis as any).ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(globalThis as any).IntersectionObserver = class IntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
if (!(happyWin as any).matchMedia) {
  (happyWin as any).matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
}
(globalThis as any).matchMedia = (happyWin as any).matchMedia;
(globalThis as any).localStorage.setItem('elevate_offline_local_only_mode', 'true');

import React from 'react';
import { createRoot } from 'react-dom/client';
import type { MathTest, TestAttempt, UserProfile } from '../src/types';

let checks = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ DOM BOT ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  checks++;
  console.log(`✅ ${msg}`);
}

function hasUnrenderedTagOrNaN(txt: string): boolean {
  if (!txt) return false;
  if (/\bNaN\b|\bundefined\b/.test(txt)) return true;
  const cleaned = txt.replace(/\\[a-zA-Z]+\s*(?:\{[^{}]*\})+/g, ' ');
  return /\{#?[a-zA-Z_][a-zA-Z0-9_]*(?:\s*(?:[:=]|in\s*\[)[^}]*)?\}|\{[^{}]*[\+\-\*\/\%\^\(\)][^{}]*\}/.test(cleaned);
}

const flush = (ms = 60) => new Promise((r) => setTimeout(r, ms));

async function runDomBot() {
  const { parseTestFromText } = await import('../src/utils/testFormatConverter');
  const { interpolateQuestionWithFixedVars } = await import('../src/lib/dynamicMathEngine/localMathEngine');
  const { computePaperStructureSignature } = await import('../src/utils/testIdentity');
  const { dispatchAdaptiveRemedialTests, materializeRemedialTest } = await import('../src/lib/masterAccount');
  const { TestEditor } = await import('../src/components/TestEditor');
  const { TestRunner } = await import('../src/components/TestRunner');
  const { TestDetailModal } = await import('../src/components/TestDetailModal');

  const rawMixedTxt = `
Title: DOM Render Mixed Dynamic Static Audit
Topic: General Mathematics
Time: 30

Q1
Topic: Algebra
Question: Static Question: Solve 3x + 7 = 22.
A: 5
B: 4
C: 6
D: 7
Correct: A
Explanation: x = 5.

Q2
Topic: Calculus & Surds
Question: Static LaTeX: Evaluate \\frac{3}{4} + \\sqrt{16} - \\text{Area}.
A: \\frac{19}{4} - \\text{Area}
B: \\frac{15}{4}
C: \\frac{21}{4}
D: 4
Correct: A
Explanation: \\frac{19}{4} - \\text{Area}.

Q3
Topic: Arithmetic
Question: Square side is {a = 3..7} cm. Find perimeter.
A: {4 * a} cm
B: {2 * a} cm
C: {a * a} cm
D: {4 * a + 2} cm
Correct: A
Explanation: Perimeter = {4 * a} cm.

Q4
Topic: Time, Speed & Distance
Question: Speed {s: 40 to 80 step 10} km/h for {t: 2 to 5} hours. Distance?
A: {s * t} km
B: {s * t + 10} km
C: {s * t - 10} km
D: {s + t} km
Correct: A
Explanation: Distance = {s * t} km.

Q5
Topic: Arithmetic
Question: Time {x: 20 + 60 step 10} min at 1 km/min. Distance?
A: {x} km
B: {x + 5} km
C: {x - 5} km
D: {x * 2} km
Correct: A
Explanation: Distance = {x} km.

Q6
Topic: Arithmetic
Question: Tank starts at {d: 40 - 16 step 8} L and loses 2 L. Left?
A: {d - 2} L
B: {d + 2} L
C: {d} L
D: {d - 4} L
Correct: A
Explanation: Left = {d - 2} L.

Q7
Topic: Number System
Question: Evaluate ({h: 2-5})^2 - 1.
A: {h * h - 1}
B: {h * h + 1}
C: {2 * h - 1}
D: {h - 1}
Correct: A
Explanation: {h * h - 1}.

Q8
Topic: Sequences
Question: Geometric double {n: 2 to 32 *2} plus {w in [3, 5, 7, 11]}.
A: {2 * n + w}
B: {2 * n + w + 2}
C: {n + w}
D: {2 * n - w}
Correct: A
Explanation: Value = {2 * n + w}.

Q9
Topic: Algebra
Question: Descending geo {m: 64 to 8 /2}, desc step {v: 12 to 4 step -2}, compute m + v.
A: {m + v}
B: {m - v}
C: {m + v + 2}
D: {m + v - 2}
Correct: A
Explanation: Sum = {m + v}.

Q10
Topic: Number System
Question: Product of even {e: 2 to 10 even} and prime {p: 3 to 13 prime} and pipe {z: 2|4|8|16}.
A: {e * p + z}
B: {e * p}
C: {e + p + z}
D: {e * p - z}
Correct: A
Explanation: Result = {e * p + z}.

Q11
Topic: Algebra
Question: {#a: 6 to 12} a = {a} and b = {b: 1 to (a - 1)}. Find a - b.
A: {a - b}
B: {a + b}
C: {a - b + 2}
D: {a * b}
Correct: A
Explanation: a - b = {a - b}.

Q12
Topic: Geometry & Trigonometry
Question: Right triangle legs {3 * k} cm and {4 * k} cm {#k = 1..4}. Hypotenuse?
A: {5 * k} cm
B: {5 * k + 2} cm
C: {5 * k - 1} cm
D: {7 * k} cm
Correct: A
Explanation: Hypotenuse = {5 * k} cm.
Vars:
  k: 2
`;

  const parsed = parseTestFromText(rawMixedTxt);
  const sourceTest: MathTest = {
    ...parsed,
    id: 'dom-source-mixed-1',
    title: parsed.title || 'DOM Render Mixed Dynamic Static Audit',
    topic: parsed.topic || 'General Mathematics',
    questions: parsed.questions,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    paperSignature: computePaperStructureSignature(parsed.questions),
    paperRevision: 1,
  };
  const baselineQs = sourceTest.questions.map((q) => interpolateQuestionWithFixedVars(q));

  console.log('--- 1. Rendering <TestEditor /> Live Preview in Happy-DOM ---');
  const editorContainer = document.createElement('div');
  document.body.appendChild(editorContainer);
  const editorRoot = createRoot(editorContainer);

  let savedFromEditor: MathTest | null = null;
  editorRoot.render(
    React.createElement(TestEditor, {
      initialTest: sourceTest,
      allTests: [sourceTest],
      currentUser: null,
      onSaveTest: (t) => { savedFromEditor = t; },
      onCancel: () => {},
    })
  );
  await flush(120);

  // Inspect Live Preview text cleanly (ignore raw source <textarea> / <pre> code blocks)
  const clone = editorContainer.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('textarea, pre, code').forEach((el) => el.remove());
  const editorPreviewText = clone.textContent || '';
  assert(editorPreviewText.includes('DOM Render Mixed Dynamic Static Audit'), 'TestEditor mounted with test title');
  const nanMatch = editorPreviewText.match(/.{0,35}(?:\bNaN\b|\bundefined\b).{0,35}/);
  if (nanMatch) console.log('ℹ️ Found NaN/undefined in TestEditor:', nanMatch[0]);
  assert(!/\bNaN\b|\bundefined\b/.test(editorPreviewText), 'TestEditor rendered without NaN or undefined');

  // Step through Questions 1..12 inside TestEditor navigator buttons
  const nextButtons = () => Array.from(editorContainer.querySelectorAll('button'));
  for (let i = 0; i < sourceTest.questions.length; i++) {
    await flush(30);
    const previewClone = editorContainer.cloneNode(true) as HTMLElement;
    previewClone.querySelectorAll('textarea, pre, code').forEach((el) => el.remove());
    const previewContainerTxt = previewClone.textContent || '';
    const rawSub = baselineQs[i].text.slice(0, 28);
    const katexPrefix = rawSub.split('\\')[0].trim();
    const expectedSub = katexPrefix.length >= 10 ? katexPrefix : rawSub;
    const compactPreview = previewContainerTxt.replace(/\s+/g, '');
    const compactExpected = expectedSub.replace(/\s+/g, '');
    assert(compactPreview.includes(compactExpected), `TestEditor Q${i + 1} Live Preview renders "${expectedSub}" cleanly`);
    assert(!hasUnrenderedTagOrNaN(previewContainerTxt), `TestEditor Q${i + 1} Live Preview DOM contains zero unrendered tags/NaN/undefined`);

    if (i < sourceTest.questions.length - 1) {
      const targetNum = String(i + 2);
      const qPillBtn = nextButtons().find((b) => (b.textContent || '').trim() === targetNum);
      const nextBtn = qPillBtn || nextButtons().find((b) => /Next/i.test(b.textContent || '') || (b.getAttribute('title') || '').toLowerCase().includes('next'));
      if (nextBtn) (nextBtn as HTMLButtonElement).click();
    }
  }
  editorRoot.unmount();
  editorContainer.remove();

  console.log('\n--- 2. Rendering <TestRunner /> for Remedial Dynamic OFF vs Dynamic ON ---');
  const wrongAnswers: TestAttempt['answers'] = {};
  sourceTest.questions.forEach((q, idx) => {
    const qId = q.id || `q_${idx + 1}`;
    wrongAnswers[qId] = { questionId: qId, selectedOption: 'D', isCorrect: false, flagged: false, timeSpentSeconds: 10 };
  });
  const stuAttempt: TestAttempt = {
    id: 'att_dom_1',
    testId: sourceTest.id,
    testTitle: sourceTest.title,
    testTopic: sourceTest.topic,
    userId: 'dom_stu',
    userEmail: 'dom@elevate.test',
    userName: 'DOM Student',
    score: 0,
    totalPoints: sourceTest.questions.length,
    percentage: 0,
    passed: false,
    timeSpentSeconds: 120,
    paperRevision: 1,
    paperSignature: sourceTest.paperSignature,
    answers: wrongAnswers,
    createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
  };
  const domProfile: UserProfile = {
    id: 'dom_stu',
    email: 'dom@elevate.test',
    displayName: 'DOM Student',
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
    totalTestsCreated: 0,
    totalTestsAttempted: 1,
    totalQuestionsSolved: 12,
    averageScore: 0,
  };

  const staticDispatch = await dispatchAdaptiveRemedialTests({
    sourceTests: [sourceTest],
    filterType: ['wrong'],
    customTitle: 'DOM Static OFF Remedial',
    allAttempts: [stuAttempt],
    isDynamic: false,
  });
  const dynamicDispatch = await dispatchAdaptiveRemedialTests({
    sourceTests: [sourceTest],
    filterType: ['wrong'],
    customTitle: 'DOM Dynamic ON Remedial',
    allAttempts: [stuAttempt],
    isDynamic: true,
  });

  const staticRemedialTest = materializeRemedialTest(staticDispatch.assignments[0], [sourceTest], [stuAttempt], domProfile);
  const dynamicRemedialTest = materializeRemedialTest(dynamicDispatch.assignments[0], [sourceTest], [stuAttempt], domProfile);

  const runAndInspectTest = async (testToRun: MathTest, label: string): Promise<string[]> => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const root = createRoot(mount);
    root.render(
      React.createElement(TestRunner, {
        test: testToRun,
        mode: 'timed',
        currentUser: null,
        onFinishTest: () => {},
        onExitTest: () => {},
      })
    );
    await flush(80);

    // Click #start-exam-btn if intro gate is displayed
    const startBtn = mount.querySelector('#start-exam-btn') as HTMLButtonElement | null;
    if (startBtn) {
      startBtn.click();
      await flush(80);
    }

    const pages: string[] = [];
    for (let qIdx = 0; qIdx < testToRun.questions.length; qIdx++) {
      await flush(30);
      const bodyTxt = mount.textContent || '';
      assert(!hasUnrenderedTagOrNaN(bodyTxt), `${label} Q${qIdx + 1} DOM has ZERO unrendered placeholders or NaN`);
      pages.push(bodyTxt);

      if (qIdx < testToRun.questions.length - 1) {
        const nextBtn = mount.querySelector('#test-next-btn') as HTMLButtonElement | null;
        assert(Boolean(nextBtn), `${label} Q${qIdx + 1} Next button present`);
        nextBtn!.click();
      }
    }

    root.unmount();
    mount.remove();
    return pages;
  };

  const staticRunnerDom = await runAndInspectTest(staticRemedialTest, 'Remedial Static OFF');
  for (let i = 0; i < baselineQs.length; i++) {
    const expPrefix = (baselineQs[i].text.split('\\')[0].trim() || baselineQs[i].text).slice(0, 28).replace(/\s+/g, '');
    assert(
      staticRunnerDom[i].replace(/\s+/g, '').includes(expPrefix),
      `Remedial Static OFF Q${i + 1} rendered exact baseline text in TestRunner DOM`
    );
  }

  const dynamicRunnerDom = await runAndInspectTest(dynamicRemedialTest, 'Remedial Dynamic ON');
  assert(
    dynamicRunnerDom[0].replace(/\s+/g, '').includes(baselineQs[0].text.slice(0, 28).replace(/\s+/g, '')) &&
      dynamicRunnerDom[1].includes('Static LaTeX'),
    'Remedial Dynamic ON preserves Q1 & Q2 static questions untouched in TestRunner DOM'
  );
  for (let i = 2; i < dynamicRemedialTest.questions.length; i++) {
    const dynPrefix = (dynamicRemedialTest.questions[i].text.split('\\')[0].trim() || dynamicRemedialTest.questions[i].text).slice(0, 28).replace(/\s+/g, '');
    assert(
      dynamicRunnerDom[i].replace(/\s+/g, '').includes(dynPrefix) &&
        dynamicRemedialTest.questions[i].text !== baselineQs[i].text,
      `Remedial Dynamic ON Q${i + 1} renders fresh dynamic variant cleanly in TestRunner DOM`
    );
  }

  console.log('\n--- 3. Rendering <TestDetailModal /> Duplicate-Title Isolation in Happy-DOM ---');
  const dupTest1: MathTest = { ...sourceTest, id: 'dup-custom-1', title: 'Custom Revision Test' };
  const dupTest2: MathTest = {
    ...sourceTest,
    id: 'dup-custom-2',
    title: 'Custom Revision Test',
    questions: baselineQs.slice(0, 5),
    paperSignature: computePaperStructureSignature(baselineQs.slice(0, 5)),
    paperRevision: 1,
  };
  const dupAttempt1: TestAttempt = { ...stuAttempt, id: 'att_dup_1', testId: 'dup-custom-1', testTitle: 'Custom Revision Test', score: 9, percentage: 75 };

  const modalMount = document.createElement('div');
  document.body.appendChild(modalMount);
  const modalRoot = createRoot(modalMount);
  modalRoot.render(
    React.createElement(TestDetailModal, {
      test: dupTest2,
      attempts: [dupAttempt1],
      userProfile: domProfile,
      allTests: [dupTest1, dupTest2],
      onClose: () => {},
      onStartTest: () => {},
    })
  );
  await flush(80);
  const dupModalTxt = document.body.textContent || '';
  assert(
    dupModalTxt.includes('Custom Revision Test') && !dupModalTxt.includes('First Attempt') && !dupModalTxt.includes('75%'),
    'TestDetailModal for duplicate-titled Test #2 displays ZERO leaked attempts/scores from Test #1'
  );
  modalRoot.unmount();
  modalMount.remove();

  console.log(`\n🎉 LIVE REACT DOM BOT COMPLETE: ${checks}/${checks} DOM & RENDER CHECKS PASSED!`);
  process.exit(0);
}

runDomBot().catch((err) => {
  console.error('❌ DOM BOT ERROR:', err);
  process.exit(1);
});
