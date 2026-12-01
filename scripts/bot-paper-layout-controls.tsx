import { Window } from 'happy-dom';

const happyWin = new Window({ url: 'http://localhost:3000/', width: 1280, height: 1000 });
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
import type { MathQuestion, MathTest, QuestionPaperLayout } from '../src/types';

let checks = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ BOT ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  checks++;
  console.log(`✅ ${msg}`);
}

const flush = (ms = 40) => new Promise((r) => setTimeout(r, ms));

async function runPaperControlsBot() {
  const { OmrQuestionPaper, buildLinearStreamItems, paginateLinearStream } = await import(
    '../src/components/OmrQuestionPaper'
  );
  const { TestEditor } = await import('../src/components/TestEditor');
  const { parseTestFromText } = await import('../src/utils/testFormatConverter');

  console.log('--- 1. Unit & Pagination Verification for Manual Paper Controls ---');
  // 1a. Verify 5 tall questions pack across 2 pages under No Break, and collapse onto 1 page under Allow Split on Q3
  const longStmt = Array.from({ length: 6 }, (_, idx) => `Sentence segment number ${idx + 1} defining algebraic curve properties.`).join(' ');
  const longOpt = 'Satisfies differential boundary continuity and orthogonal projection';
  const tallQuestions: MathQuestion[] = Array.from({ length: 5 }, (_, i) => ({
    id: `tall_q${i + 1}`,
    text: i === 2 ? `${longStmt} Final condition for Q3.` : `${longStmt} Condition for Q${i + 1}.`,
    options: [
      `Option A: ${longOpt} 1`,
      `Option B: ${longOpt} 2`,
      `Option C: ${longOpt} 3`,
      `Option D: ${longOpt} 4`,
    ],
    correctAnswer: 0,
    topic: 'Calculus',
    type: 'mcq',
    paperLayout: i === 2 ? { optionLayout: 'stacked' } : undefined,
  }));

  const defaultStream = buildLinearStreamItems(tallQuestions);
  const q3ItemsDefault = defaultStream.filter((it) => it.questionNumber === 3);
  assert(q3ItemsDefault.every((it) => it.keepTogether === true), 'Default question keeps keepTogether=true (No Break)');
  assert(q3ItemsDefault[0].paperLayout?.keepTogether === undefined, 'Default paperLayout omits keepTogether until explicitly toggled');

  const pagesNoBreak = paginateLinearStream(defaultStream, undefined, 'balanced');
  assert(pagesNoBreak.length === 2, `With Q3 No Break, 5 tall questions span 2 pages (got ${pagesNoBreak.length})`);
  const p1ColIdsNoBreak = new Set([
    ...pagesNoBreak[0].leftColumn.filter((it) => it.questionNumber === 3).map(() => 'L'),
    ...pagesNoBreak[0].rightColumn.filter((it) => it.questionNumber === 3).map(() => 'R'),
  ]);
  assert(p1ColIdsNoBreak.size === 1, 'With No Break, Q3 stays intact inside a single column');

  // Toggle Allow Split on Q3
  const splitQuestions = tallQuestions.map((q, idx) =>
    idx === 2 ? { ...q, paperLayout: { ...q.paperLayout, keepTogether: false } } : q
  );
  const splitStream = buildLinearStreamItems(splitQuestions);
  const pagesAllowSplit = paginateLinearStream(splitStream, undefined, 'balanced');
  const q3LeftSplit = pagesAllowSplit[0].leftColumn.filter((it) => it.questionNumber === 3);
  const q3RightSplit = pagesAllowSplit[0].rightColumn.filter((it) => it.questionNumber === 3);
  assert(
    pagesAllowSplit.length === 1 && q3LeftSplit.length > 0 && q3RightSplit.length > 0,
    `With Q3 Allow Split, Q3 splits across Left (${q3LeftSplit.length} items) & Right (${q3RightSplit.length} items) and fits on 1 page`
  );

  // 1b. Lone short question with Allow Split stays intact in Left Col
  const loneQuestion: MathQuestion[] = [
    {
      id: 'lone_q1',
      text: 'Evaluate f(x) = x + 1 at x = 2.',
      options: ['x = 1', 'x = 2', 'x = 3', 'x = 4'],
      correctAnswer: 2,
      paperLayout: { keepTogether: false, optionLayout: 'stacked' },
    },
  ];
  const lonePages = paginateLinearStream(buildLinearStreamItems(loneQuestion), undefined, 'balanced');
  assert(
    lonePages.length === 1 && lonePages[0].leftColumn.length === 5 && lonePages[0].rightColumn.length === 0,
    'Lone short question with Allow Split stays intact in Left Column instead of splitting unnecessarily'
  );

  // 1c. Push Col & Push Page checks
  const sixShortQs: MathQuestion[] = Array.from({ length: 6 }, (_, i) => ({
    id: `short_q${i + 1}`,
    text: `Question ${i + 1}: Compute ${i + 2} * 3 = ?`,
    options: ['a = 1', 'a = 2', 'a = 3', 'a = 4'],
    correctAnswer: 0,
    type: 'mcq',
  }));
  const naturalPages = paginateLinearStream(buildLinearStreamItems(sixShortQs));
  assert(
    naturalPages.length === 1 &&
      naturalPages[0].leftColumn[0].questionNumber === 1 &&
      naturalPages[0].rightColumn[0].questionNumber === 4,
    'Auto Flow balances Q1..Q3 in Left Col and Q4..Q6 in Right Col'
  );

  const pushColQs = sixShortQs.map((q, idx) =>
    idx === 1 ? { ...q, paperLayout: { breakBefore: 'column' as const } } : q
  );
  const pushColPages = paginateLinearStream(buildLinearStreamItems(pushColQs));
  assert(
    pushColPages.length === 1 &&
      pushColPages[0].leftColumn.every((it) => it.questionNumber === 1) &&
      pushColPages[0].rightColumn[0].questionNumber === 2,
    'Push Col on Q2 moves Q2 to the top of Right Column cleanly'
  );

  const pushPageQs = sixShortQs.map((q, idx) =>
    idx === 1 ? { ...q, paperLayout: { breakBefore: 'page' as const } } : q
  );
  const pushPagePages = paginateLinearStream(buildLinearStreamItems(pushPageQs));
  assert(
    pushPagePages.length === 2 &&
      pushPagePages[0].leftColumn.every((it) => it.questionNumber === 1) &&
      pushPagePages[0].rightColumn.length === 0 &&
      pushPagePages[1].leftColumn[0].questionNumber === 2,
    'Push Page on Q2 forces Page 2 to start cleanly at Q2 Left Column'
  );

  // 1d. Safe 2x2_grid on 3-option question (regression guard)
  const threeOptQs: MathQuestion[] = [
    {
      id: 'three_opt_q1',
      text: 'Choose among three options:',
      options: ['One', 'Two', 'Three'],
      correctAnswer: 0,
      paperLayout: { optionLayout: '2x2_grid' },
    },
  ];
  const threeOptStream = buildLinearStreamItems(threeOptQs);
  assert(
    threeOptStream.filter((s) => s.type === 'options_row').length === 2 &&
      threeOptStream[1].optionsRow?.length === 2 &&
      threeOptStream[2].optionsRow?.length === 1,
    'Forced 2x2 Grid safely handles 3-option questions without undefined holes'
  );

  console.log('\n--- 2. Interactive DOM Click Audit inside <OmrQuestionPaper /> ---');
  let interactiveTest: MathTest = {
    id: 'interactive_paper_test',
    title: 'Manual Paper Controls Interactive Audit',
    topic: 'Algebra',
    timeLimitMinutes: 30,
    totalMarks: 6,
    questions: sixShortQs,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const paperHost = document.createElement('div');
  document.body.appendChild(paperHost);
  const paperRoot = createRoot(paperHost);

  const rerenderPaper = (nextTest: MathTest) => {
    interactiveTest = nextTest;
    paperRoot.render(
      React.createElement(OmrQuestionPaper, {
        test: interactiveTest,
        isEditableLayout: true,
        hideHeaderContainer: true,
        onUpdateQuestionLayout: (qIndex: number, newLayout: QuestionPaperLayout) => {
          const nextQs = interactiveTest.questions.map((q, idx) =>
            idx === qIndex ? { ...q, paperLayout: newLayout } : q
          );
          rerenderPaper({ ...interactiveTest, questions: nextQs });
        },
        onResetAllLayouts: () => {
          const nextQs = interactiveTest.questions.map((q) => {
            const { paperLayout, ...rest } = q;
            return rest;
          });
          rerenderPaper({ ...interactiveTest, questions: nextQs });
        },
      })
    );
  };

  rerenderPaper(interactiveTest);
  await flush(80);

  const findQButton = (qNum: number, matcher: (txt: string) => boolean): HTMLButtonElement | undefined => {
    const stmt = paperHost.querySelector(`[data-stream-id="short_q${qNum}_stmt"]`);
    if (!stmt) return undefined;
    const buttons = Array.from(stmt.querySelectorAll('button')) as HTMLButtonElement[];
    return buttons.find((b) => matcher((b.textContent || '').trim()));
  };

  // Verify initial button states for Q1 & Q2
  assert(Boolean(findQButton(1, (t) => t === 'Auto Grid')), 'Q1 shows "Auto Grid" button initially');
  assert(Boolean(findQButton(2, (t) => t === 'Flow')), 'Q2 shows "Flow" break-before button initially');
  assert(Boolean(findQButton(2, (t) => t === 'No Break')), 'Q2 shows "No Break" keep-together button initially');

  // Cycle Grid Toggle on Q1: Auto Grid -> 4 Across -> 2x2 Grid -> Stacked -> Auto Grid
  findQButton(1, (t) => t === 'Auto Grid')!.click();
  await flush(40);
  assert(Boolean(findQButton(1, (t) => t === '4 Across')), 'Click Auto Grid switches Q1 button to "4 Across"');
  assert(
    Boolean(paperHost.querySelector('[data-stream-id="short_q1_opts_row_4"] .grid-cols-4')),
    'DOM renders .grid-cols-4 options row for Q1'
  );
  assert(
    interactiveTest.questions[0].paperLayout?.keepTogether === undefined,
    'Clicking Grid button does NOT leak keepTogether=false into Q1 paperLayout'
  );

  findQButton(1, (t) => t === '4 Across')!.click();
  await flush(40);
  assert(Boolean(findQButton(1, (t) => t === '2x2 Grid')), 'Click 4 Across switches Q1 button to "2x2 Grid"');
  assert(
    paperHost.querySelectorAll('[data-stream-id^="short_q1_opts_row_2_"] .grid-cols-2').length === 2,
    'DOM renders two .grid-cols-2 option rows for Q1'
  );

  findQButton(1, (t) => t === '2x2 Grid')!.click();
  await flush(40);
  assert(Boolean(findQButton(1, (t) => t === 'Stacked')), 'Click 2x2 Grid switches Q1 button to "Stacked"');
  assert(
    paperHost.querySelectorAll('[data-stream-id^="short_q1_opt_"]').length === 4,
    'DOM renders 4 stacked single-option blocks for Q1'
  );

  findQButton(1, (t) => t === 'Stacked')!.click();
  await flush(40);
  assert(Boolean(findQButton(1, (t) => t === 'Auto Grid')), 'Click Stacked cycles Q1 back to "Auto Grid"');

  // Cycle Break Before on Q2: Flow -> Push Col -> Push Page -> Flow
  findQButton(2, (t) => t === 'Flow')!.click();
  await flush(40);
  assert(Boolean(findQButton(2, (t) => t === 'Push Col')), 'Click Flow switches Q2 button to "Push Col"');
  const firstRightStreamIdAfterPushCol = paperHost
    .querySelectorAll('.a4-page-item')[0]
    ?.querySelectorAll('.grid.grid-cols-2.gap-x-5 > div.flex.flex-col')[1]
    ?.querySelector('[data-stream-id]')
    ?.getAttribute('data-stream-id');
  assert(
    firstRightStreamIdAfterPushCol === 'short_q2_stmt',
    `Push Col actually places Q2 at top of Right Column in DOM (got ${firstRightStreamIdAfterPushCol})`
  );

  findQButton(2, (t) => t === 'Push Col')!.click();
  await flush(40);
  assert(Boolean(findQButton(2, (t) => t === 'Push Page')), 'Click Push Col switches Q2 button to "Push Page"');
  const pagesDom = paperHost.querySelectorAll('.a4-page-item');
  assert(
    pagesDom.length === 2 &&
      Boolean(pagesDom[1].querySelector('[data-stream-id="short_q2_stmt"]')),
    'Push Page actually breaks Q2 onto Page 2 in DOM'
  );

  findQButton(2, (t) => t === 'Push Page')!.click();
  await flush(40);
  assert(Boolean(findQButton(2, (t) => t === 'Flow')), 'Click Push Page cycles Q2 back to "Flow"');
  assert(paperHost.querySelectorAll('.a4-page-item').length === 1, 'Returning Q2 to Flow collapses back to 1 page');

  // Cycle Keep Together on Q2: No Break -> Allow Split -> No Break
  findQButton(2, (t) => t === 'No Break')!.click();
  await flush(40);
  assert(Boolean(findQButton(2, (t) => t === 'Allow Split')), 'Click No Break switches Q2 button to "Allow Split"');
  assert(interactiveTest.questions[1].paperLayout?.keepTogether === false, 'Q2 paperLayout records keepTogether=false');

  findQButton(2, (t) => t === 'Allow Split')!.click();
  await flush(40);
  assert(Boolean(findQButton(2, (t) => t === 'No Break')), 'Click Allow Split switches Q2 back to "No Break"');
  assert(interactiveTest.questions[1].paperLayout?.keepTogether === undefined, 'Reverting to No Break cleans default keepTogether');

  paperRoot.unmount();
  paperHost.remove();

  console.log('\n--- 3. Full <TestEditor /> Paper <-> Code Round-Trip Bot Check ---');
  const editorHost = document.createElement('div');
  document.body.appendChild(editorHost);
  const editorRoot = createRoot(editorHost);

  const editorTest: MathTest = {
    id: 'editor_paper_controls_test',
    title: 'Editor Paper Controls Audit',
    topic: 'Algebra',
    timeLimitMinutes: 30,
    totalMarks: 4,
    questions: sixShortQs.slice(0, 4).map((q, idx) => ({
      ...q,
      imageUrl: idx === 0 ? 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"></svg>' : undefined,
    })),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  editorRoot.render(
    React.createElement(TestEditor, {
      initialTest: editorTest,
      allTests: [editorTest],
      currentUser: null,
      onSaveTest: () => {},
      onCancel: () => {},
    })
  );
  await flush(120);

  // Switch preview to Paper tab
  const paperTabBtn = Array.from(editorHost.querySelectorAll('button')).find((b) =>
    (b.getAttribute('title') || '').includes('Question Paper Layout Studio')
  ) as HTMLButtonElement | undefined;
  assert(Boolean(paperTabBtn), 'TestEditor Paper tab button present');
  paperTabBtn!.click();
  await flush(100);

  const q1StmtInEditor = editorHost.querySelector('[data-stream-id="short_q1_stmt"]');
  assert(Boolean(q1StmtInEditor), 'TestEditor Paper Studio rendered Q1 inside A4 preview');
  const q1GridBtn = Array.from(q1StmtInEditor!.querySelectorAll('button')).find(
    (b) => (b.textContent || '').trim() === 'Auto Grid'
  ) as HTMLButtonElement | undefined;
  assert(Boolean(q1GridBtn), 'TestEditor Q1 Paper toolbar has Auto Grid button');
  q1GridBtn!.click();
  await flush(80);

  const q1NoBreakBtn = Array.from(
    editorHost.querySelector('[data-stream-id="short_q1_stmt"]')!.querySelectorAll('button')
  ).find((b) => (b.textContent || '').trim() === 'No Break') as HTMLButtonElement | undefined;
  assert(Boolean(q1NoBreakBtn), 'TestEditor Q1 Paper toolbar has No Break button');
  q1NoBreakBtn!.click();
  await flush(80);

  // Switch to Code tab to inspect serialized PaperLayout directive
  const codeTabBtn = Array.from(editorHost.querySelectorAll('button')).find((b) =>
    (b.getAttribute('title') || '').includes('Edit clean question text code')
  ) as HTMLButtonElement | undefined;
  assert(Boolean(codeTabBtn), 'TestEditor Code tab button present');
  codeTabBtn!.click();
  await flush(80);

  const codeDraftTextarea = Array.from(editorHost.querySelectorAll('textarea')).find((ta) =>
    (ta.value || '').includes('PaperLayout:')
  );
  assert(Boolean(codeDraftTextarea), 'PaperLayout directive persisted cleanly into TestEditor question code draft');
  const codeVal = codeDraftTextarea?.value || '';
  assert(
    codeVal.includes('"optionLayout":"4_across"') &&
      codeVal.includes('"keepTogether":false') &&
      !codeVal.includes('"imageUrl":"data:image'),
    'Serialized PaperLayout contains exact optionLayout & keepTogether without leaking imageUrl data URI'
  );

  // Also test parseTestFromText round-trip preserves paperLayout cleanly
  const roundTripped = parseTestFromText(
    `Title: Round Trip\nTopic: Algebra\nTime: 20\n\n${codeVal}`
  );
  assert(
    roundTripped.questions[0]?.paperLayout?.optionLayout === '4_across' &&
      roundTripped.questions[0]?.paperLayout?.keepTogether === false,
    'parseTestFromText round-trips PaperLayout directives back into MathQuestion'
  );

  editorRoot.unmount();
  editorHost.remove();

  console.log(`\n🎉 ALL PAPER LAYOUT MANUAL CONTROLS VERIFIED (${checks}/${checks} CHECKS PASSED)!`);
}

runPaperControlsBot().catch((err) => {
  console.error('❌ Paper Layout Controls Bot failed:', err);
  process.exit(1);
});
