import type { MathQuestion, MathTest } from '../types';
import {
  isRangeOrSetSpec,
  isFormulaOrRangeSpec,
  scanInlineVarDefinitions,
} from '../lib/dynamicMathEngine/variableRangeParser';

/**
 * Universal Test Format Converter
 * Bi-directional converter between the human-friendly sequential .txt format
 * and the internal MathTest / JSON schema.
 */

export const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * Canonical Sample Dynamic Math Questions used for templates and previews
 */
export const SAMPLE_DYNAMIC_TEST_QUESTIONS: MathQuestion[] = [
  {
    id: 'q1',
    text: 'What is the probability of getting a number greater than 7 in a single throw of an unbiased 6-sided die?',
    topic: 'Probability & Statistics',
    subtopic: 'Impossible Events & Sample Space',
    type: 'mcq',
    options: [
      '0',
      '1',
      '1/2',
      '1/6',
    ],
    correctAnswer: 'A',
    correctOptionIndex: 0,
    explanation: 'A standard die has outcomes S = {1, 2, 3, 4, 5, 6}. Obtaining a number strictly greater than 7 is an impossible event. Therefore, P(E) = 0.',
    hint: 'List all possible outcomes on a standard 6-sided die.',
    isStatic: true,
    isDynamic: false,
    points: 4,
  },
  {
    id: 'q2',
    text: 'A train travels at a uniform speed of {s: 40 to 80 step 10} km/h for {t: 2 to 5} hours. What is the total distance covered by the train?',
    topic: 'Motion & Kinematics',
    subtopic: 'Uniform Speed & Distance',
    type: 'mcq',
    options: [
      '{s * t} km',
      '{s * t + 20} km',
      '{s * t - 20} km',
      '{s * t + 40} km',
    ],
    correctAnswer: 'A',
    correctOptionIndex: 0,
    explanation: 'Distance = Speed × Time = {s} km/h × {t} hours = {s * t} km.',
    hint: 'Multiply speed by elapsed time to find the total distance.',
    fixedVars: {
      s: 60,
      t: 3,
    },
    formulaVars: {
      s: '40 to 80 step 10',
      t: '2 to 5',
    },
    isDynamic: true,
    points: 4,
  },
  {
    id: 'q3',
    text: 'What is the probability of getting a number greater than {k: 1 to 5} in a single throw of an unbiased 6-sided die?',
    topic: 'Probability & Statistics',
    subtopic: 'Theoretical Probability',
    type: 'mcq',
    options: [
      '{fraction(6 - k, 6)}',
      '{fraction(k, 6)}',
      '{fraction(6 - k + 1, 6)}',
      '1/6',
    ],
    correctAnswer: 'A',
    correctOptionIndex: 0,
    explanation: 'In a single throw of a die, total outcomes are S = {1, 2, 3, 4, 5, 6} (total 6). Outcomes greater than {k} are {6 - k}. Therefore, P = {fraction(6 - k, 6)}.',
    hint: 'Count how many numbers on a die are strictly greater than the given value.',
    fixedVars: {
      k: 2,
    },
    formulaVars: {
      k: '1 to 5',
    },
    isDynamic: true,
    points: 4,
  },
  {
    id: 'q4',
    text: 'In a right-angled triangle, the two perpendicular legs have lengths {3 * k} cm and {4 * k} cm {#k = 1..4}. What is the length of the hypotenuse?',
    topic: 'Geometry & Trigonometry',
    subtopic: 'Pythagorean Triples',
    type: 'mcq',
    options: [
      '{5 * k} cm',
      '{5 * k + 2} cm',
      '{5 * k - 1} cm',
      '{7 * k} cm',
    ],
    correctAnswer: 'A',
    correctOptionIndex: 0,
    explanation: 'By the Pythagorean theorem: Hypotenuse = √(({3 * k})² + ({4 * k})²) = √({25 * k * k}) = {5 * k} cm.',
    hint: 'Use the fundamental (3, 4, 5) Pythagorean triple scaled by factor k.',
    fixedVars: {
      k: 2,
    },
    formulaVars: {
      k: '1..4',
    },
    isDynamic: true,
    points: 4,
  },
  {
    id: 'q5',
    text: 'If a prime number $p = {p in [2, 3, 5, 7]}$ and an even integer $c = {c: 2 to 6 even}$ are chosen, what is the value of $p^2 + c$?',
    topic: 'Number Theory & Algebra',
    subtopic: 'Prime Sets & Even Filters',
    type: 'mcq',
    options: [
      '{p * p + c}',
      '{p * p + c + 1}',
      '{p * p + c - 1}',
      '{p * p + 2 * c}',
    ],
    correctAnswer: 'A',
    correctOptionIndex: 0,
    explanation: 'Substitute $p = {p}$ and $c = {c}$ into $p^2 + c$: $({p})^2 + {c} = {p * p} + {c} = {p * p + c}$.',
    hint: 'Square p first, then add the even value c.',
    fixedVars: {
      p: 5,
      c: 4,
    },
    formulaVars: {
      p: 'in [2, 3, 5, 7]',
      c: '2 to 6 even',
    },
    isDynamic: true,
    points: 4,
  },
];

/**
 * Standard High-Yield Dynamic Test Template for Test Creator & Exporter
 */
export const SAMPLE_DYNAMIC_TEST_TEMPLATE: Partial<MathTest> = {
  title: 'Mathematics Practice & Remedial Assessment',
  topic: 'General Mathematics',
  time: 20,
  timeLimitMinutes: 20,
  difficulty: 'Medium',
  description: 'Ultra-compact high-yield assessment combining zero-mutation static questions with formula-driven dynamic questions.',
  questions: SAMPLE_DYNAMIC_TEST_QUESTIONS,
};

/**
 * Checks whether the input text is raw JSON format
 */
export function isJsonFormat(text: string): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

/**
 * Formats a single MathQuestion into clean, bracket-free sequential text.
 */
export function formatQuestionToText(q: MathQuestion, index?: number): string {
  const lines: string[] = [];
  const qNum = index !== undefined ? index + 1 : 1;

  lines.push(`Q${qNum}`);

  const qTopic = (q.topic || '').trim();
  lines.push(`Topic: ${qTopic.toLowerCase() === 'general mathematics' ? '' : qTopic}`);

  const qSubtopic = (q.subtopic || '').trim();
  lines.push(`Subtopic: ${qSubtopic}`);

  lines.push(`Question: ${q.text || ''}`);

  if (q.imageUrl) {
    lines.push(`Image: ${q.imageUrl}`);
  }

  // Options
  if (Array.isArray(q.options) && q.options.length > 0) {
    q.options.forEach((opt, idx) => {
      const letter = OPTION_LETTERS[idx] || String(idx + 1);
      lines.push(`${letter}: ${opt}`);
    });
  } else {
    lines.push('A: ');
    lines.push('B: ');
    lines.push('C: ');
    lines.push('D: ');
  }

  // Correct answer
  let correctLetter = 'A';
  if (typeof q.correctOptionIndex === 'number' && q.correctOptionIndex >= 0 && q.correctOptionIndex < OPTION_LETTERS.length) {
    correctLetter = OPTION_LETTERS[q.correctOptionIndex];
  } else if (typeof q.correctAnswer === 'number' && q.correctAnswer >= 0 && q.correctAnswer < OPTION_LETTERS.length) {
    correctLetter = OPTION_LETTERS[q.correctAnswer];
  } else if (typeof q.correctAnswer === 'string') {
    const trimmed = q.correctAnswer.trim().toUpperCase();
    if (OPTION_LETTERS.includes(trimmed)) {
      correctLetter = trimmed;
    } else {
      const parsedNum = parseInt(trimmed, 10);
      if (!isNaN(parsedNum) && parsedNum >= 0 && parsedNum < OPTION_LETTERS.length) {
        correctLetter = OPTION_LETTERS[parsedNum];
      } else if (Array.isArray(q.options)) {
        const foundIdx = q.options.findIndex(o => String(o).trim().toLowerCase() === q.correctAnswer.toString().trim().toLowerCase());
        if (foundIdx >= 0 && foundIdx < OPTION_LETTERS.length) {
          correctLetter = OPTION_LETTERS[foundIdx];
        } else {
          correctLetter = q.correctAnswer || 'A';
        }
      } else {
        correctLetter = q.correctAnswer || 'A';
      }
    }
  }
  lines.push(`Correct: ${correctLetter}`);

  // Explanation
  const explanation = q.explanation || q.solution;
  if (explanation && explanation.trim()) {
    lines.push(`Explanation: ${explanation.trim()}`);
  } else {
    lines.push('Explanation: ');
  }

  if (q.explanationImageUrl) {
    lines.push(`ExplanationImage: ${q.explanationImageUrl}`);
  }

  // Hint (only if present)
  if (q.hint && q.hint.trim()) {
    lines.push(`Hint: ${q.hint.trim()}`);
  }

  // Emit Vars: strictly for concrete current variable values (no ranges for inline-defined vars),
  // plus legacy formulaVars that are not already defined inline in question text/options.
  const { inlineRangeKeys } = scanInlineVarDefinitions([
    q.text,
    ...(Array.isArray(q.options) ? q.options : []),
    q.explanation,
    q.solution,
    q.hint,
  ]);

  const varsToEmit: Record<string, number | string> = {};
  for (const [k, v] of Object.entries(q.fixedVars || {})) {
    if (isRangeOrSetSpec(v) || isFormulaOrRangeSpec(v)) {
      if (!inlineRangeKeys.has(k)) {
        varsToEmit[k] = v;
      }
      continue;
    }
    varsToEmit[k] = v;
  }
  for (const [k, v] of Object.entries(q.formulaVars || {})) {
    if (!inlineRangeKeys.has(k) && varsToEmit[k] === undefined) {
      varsToEmit[k] = v;
    }
  }

  if (Object.keys(varsToEmit).length > 0) {
    lines.push('Vars:');
    for (const [k, v] of Object.entries(varsToEmit)) {
      lines.push(`  ${k}: ${v}`);
    }
  }

  // Domain & Mathematical Constraints
  if (q.constraints && q.constraints.length > 0) {
    lines.push('Constraints:');
    for (const c of q.constraints) {
      lines.push(`  ${c}`);
    }
  }

  // Question Paper Layout overrides (options grid, page/col break, keepTogether/flow, imageWidth)
  if (q.paperLayout && typeof q.paperLayout === 'object' && Object.keys(q.paperLayout).length > 0) {
    lines.push(`PaperLayout: ${JSON.stringify(q.paperLayout)}`);
  }

  return lines.join('\n');
}

/**
 * Formats an entire MathTest into a sequential .txt document.
 */
export function formatTestToText(test: Partial<MathTest>): string {
  const headerLines: string[] = [];

  const rawTitle = (test.title || '').trim();
  headerLines.push(`Title: ${rawTitle.toLowerCase() === 'untitled assessment' ? '' : rawTitle}`);

  const rawTopic = (test.topic || '').trim();
  headerLines.push(`Topic: ${rawTopic.toLowerCase() === 'general mathematics' ? '' : rawTopic}`);
  
  const timeLimit = test.timeLimitMinutes ?? test.time ?? 15;
  headerLines.push(`Time: ${timeLimit}`);

  if (test.description && test.description.trim()) {
    headerLines.push(`Description: ${test.description.trim()}`);
  }

  const questions = test.questions || [];
  if (questions.length === 0) {
    return headerLines.join('\n');
  }

  const formattedQuestions = questions.map((q, idx) => formatQuestionToText(q, idx));

  return `${headerLines.join('\n')}\n\n${formattedQuestions.join('\n\n')}\n`;
}

/**
 * Scans text for inline variable definitions like {speed = 60}, {s: 40 to 80 step 10}, or [speed: 60].
 * - Inline range/set/formula definitions (e.g. {s: 40 to 80 step 10}) are preserved intact in text and recorded in formulaVars.
 * - Pure scalar definitions (e.g. {speed = 60}) are extracted into fixedVars and simplified to {speed}.
 */
export function extractInlineVariables(
  text: string,
  targetVars: Record<string, number | string>,
  formulaTarget?: Record<string, string>
): string {
  if (!text) return '';

  const handleMatch = (match: string, silentPrefix: string, key: string, valStr: string): string => {
    const trimmedVal = valStr.trim();
    const isCleanScalar = /^-?\d+(?:\.\d+)?$/.test(trimmedVal);
    if (
      silentPrefix === '#' ||
      isRangeOrSetSpec(trimmedVal) ||
      isFormulaOrRangeSpec(trimmedVal) ||
      !isCleanScalar
    ) {
      if (formulaTarget && (isRangeOrSetSpec(trimmedVal) || isFormulaOrRangeSpec(trimmedVal))) {
        formulaTarget[key] = trimmedVal;
      }
      return match;
    }
    const num = parseFloat(trimmedVal);
    targetVars[key] = !isNaN(num) && String(num) === trimmedVal ? num : trimmedVal;
    return `{${key}}`;
  };

  // 1. Matches {name = val}, {name: val}, {#name = val}, {name in [...]}
  let result = text.replace(/\{(#?)([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*[:=]\s*|\s+(?=in\s*\[))([^}]+)\}/g, (match, silent, key, valStr) =>
    handleMatch(match, silent, key, valStr)
  );

  // 2. Matches [name = val], [name: val], [#name = val]
  result = result.replace(/\[(#?)([a-zA-Z_][a-zA-Z0-9_]*)\s*[:=]\s*([^\]]+)\]/g, (match, silent, key, valStr) =>
    handleMatch(match, silent, key, valStr)
  );

  return result;
}

/**
 * Helper to parse variable definitions like "s: 60" (fixedVars) or "s = 40..80 step 10" (formulaVars)
 */
function parseVarDefinitions(
  rawLine: string,
  target: Record<string, number | string>,
  formulaTarget?: Record<string, string>
) {
  if (!rawLine) return;
  const tokens = rawLine.includes(';') ? rawLine.split(';') : [rawLine];
  for (const token of tokens) {
    const trimmedToken = token.trim();
    if (!trimmedToken) continue;
    const m = trimmedToken.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*[:=]\s*(.+)$/);
    if (m) {
      const key = m[1].trim();
      const valStr = m[2].trim();
      if (isRangeOrSetSpec(valStr) || isFormulaOrRangeSpec(valStr)) {
        if (formulaTarget) {
          formulaTarget[key] = valStr;
        } else {
          target[key] = valStr;
        }
      } else {
        const num = parseFloat(valStr);
        target[key] = !isNaN(num) && String(num) === valStr ? num : valStr;
      }
    }
  }
}

/**
 * Parses a single question block from sequential plain text.
 */
export function parseQuestionFromText(rawBlock: string, fallbackTopic?: string, defaultId?: string): MathQuestion {
  const lines = rawBlock.split(/\r?\n/);
  
  let qTopic = fallbackTopic || 'General Mathematics';
  let qSubtopic = '';
  let qText = '';
  let qImageUrl = '';
  let qExplanationImageUrl = '';
  const optionsMap: Record<string, string> = {};
  const fixedVars: Record<string, number | string> = {};
  const formulaVars: Record<string, string> = {};
  const constraints: string[] = [];
  let isExplicitStatic = false;
  let isExplicitDynamic = false;
  let correctRaw = 'A';
  let explanation = '';
  let hint = '';
  let qPaperLayout: any = undefined;

  let currentField: 'text' | 'explanation' | 'hint' | 'opt' | 'vars' | 'constraints' | 'none' = 'none';
  let currentOptKey = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip empty lines between fields, unless continuing a multi-line field
    if (!trimmed) {
      if (currentField === 'text' && qText) qText += '\n';
      else if (currentField === 'explanation' && explanation) explanation += '\n';
      else if (currentField === 'hint' && hint) hint += '\n';
      continue;
    }

    // When inside vars block, parse variable definitions directly until a known section keyword is encountered
    if (currentField === 'vars') {
      const isNewSection = /^(?:(?:Q|Question)\s*\d+|Topic:|Subtopic:|Type:|Constraints?:|Question:|Text:|Prompt:|Image:|ExplanationImage:|Correct(?:\s*Answer)?:\s*[A-H]|Explanation:|Solution:|Exp:|Hint:|PaperLayout:)/i.test(trimmed);
      if (!isNewSection) {
        parseVarDefinitions(line, fixedVars, formulaVars);
        continue;
      } else {
        currentField = 'none';
      }
    }

    // When inside constraints block, parse constraint statements
    if (currentField === 'constraints') {
      const isNewSection = /^(?:(?:Q|Question)\s*\d+|Topic:|Subtopic:|Type:|Vars:|Variables:|Question:|Text:|Prompt:|Image:|ExplanationImage:|Correct(?:\s*Answer)?:\s*[A-H]|Explanation:|Solution:|Exp:|Hint:|PaperLayout:)/i.test(trimmed);
      if (!isNewSection) {
        constraints.push(trimmed);
        continue;
      } else {
        currentField = 'none';
      }
    }

    // Question number header e.g. "Q1", "Question 1:", "::Q1"
    if (/^(::\s*)?(Q|Question)\s*\d+[:.]?/i.test(trimmed)) {
      currentField = 'none';
      continue;
    }

    // Topic
    const topicMatch = trimmed.match(/^Topic:\s*(.*)$/i);
    if (topicMatch) {
      qTopic = topicMatch[1].trim() || qTopic;
      currentField = 'none';
      continue;
    }

    // Subtopic
    const subtopicMatch = trimmed.match(/^Subtopic:\s*(.*)$/i);
    if (subtopicMatch) {
      qSubtopic = subtopicMatch[1].trim();
      currentField = 'none';
      continue;
    }

    // Question Text prefix
    const qMatch = trimmed.match(/^(?:Question|Text|Prompt):\s*(.*)$/i);
    if (qMatch) {
      qText = qMatch[1];
      currentField = 'text';
      continue;
    }

    // Image diagram URL
    const imgMatch = trimmed.match(/^(?:Image|ImageUrl|Diagram):\s*(.*)$/i);
    if (imgMatch) {
      qImageUrl = imgMatch[1].trim();
      currentField = 'none';
      continue;
    }

    // Explanation Image diagram URL
    const explImgMatch = trimmed.match(/^(?:ExplanationImage|SolutionImage):\s*(.*)$/i);
    if (explImgMatch) {
      qExplanationImageUrl = explImgMatch[1].trim();
      currentField = 'none';
      continue;
    }

    // Options prefix e.g. "A:", "A)", "(A)", "Option A:"
    const optMatch = trimmed.match(/^(?:Option\s*)?([A-H])(?:\:|\)|\.)\s*(.*)$/i);
    if (optMatch) {
      const optLetter = optMatch[1].toUpperCase();
      optionsMap[optLetter] = optMatch[2] || '';
      currentField = 'opt';
      currentOptKey = optLetter;
      continue;
    }

    // Correct Answer prefix e.g. "Correct: A", "Answer: A", "Ans: B"
    const correctMatch = trimmed.match(/^(?:Correct(?:\s*Answer)?|Answer|Ans):\s*(.*)$/i);
    if (correctMatch) {
      correctRaw = correctMatch[1].trim();
      currentField = 'none';
      continue;
    }

    // Explanation / Solution prefix (supports Explanation:, Solution:, Sol:, Exp:)
    const explMatch = trimmed.match(/^(?:Explanation|Solution|Sol|Exp):\s*(.*)$/i);
    if (explMatch) {
      explanation = explMatch[1];
      currentField = 'explanation';
      continue;
    }

    // Hint prefix
    const hintMatch = trimmed.match(/^Hint:\s*(.*)$/i);
    if (hintMatch) {
      hint = hintMatch[1];
      currentField = 'hint';
      continue;
    }

    // Question Paper Layout directive
    const paperLayoutMatch = trimmed.match(/^PaperLayout:\s*(.*)$/i);
    if (paperLayoutMatch) {
      try {
        const parsedLayout = JSON.parse(paperLayoutMatch[1].trim());
        if (parsedLayout && typeof parsedLayout === 'object') {
          qPaperLayout = parsedLayout;
        }
      } catch {}
      currentField = 'none';
      continue;
    }

    // Question Type prefix e.g. "Type: Static", "Type: Dynamic", "@static", "@dynamic"
    const typeMatch = trimmed.match(/^(?:Type:\s*|@)(static|dynamic)/i);
    if (typeMatch) {
      if (typeMatch[1].toLowerCase() === 'static') {
        isExplicitStatic = true;
        isExplicitDynamic = false;
      } else {
        isExplicitDynamic = true;
        isExplicitStatic = false;
      }
      currentField = 'none';
      continue;
    }

    // Constraints block prefix e.g. "Constraints:"
    const constraintsMatch = trimmed.match(/^Constraints?:\s*(.*)$/i);
    if (constraintsMatch) {
      currentField = 'constraints';
      const inlineRest = constraintsMatch[1].trim();
      if (inlineRest) {
        constraints.push(inlineRest);
      }
      continue;
    }

    // Fixed Variables prefix e.g. "Vars:", "Variables:", "FixedVars:"
    const varsMatch = trimmed.match(/^(?:Vars|Variables|FixedVars):\s*(.*)$/i);
    if (varsMatch) {
      currentField = 'vars';
      const inlineRest = varsMatch[1].trim();
      if (inlineRest) {
        parseVarDefinitions(inlineRest, fixedVars, formulaVars);
      }
      continue;
    }

    // If no keyword matches, append to currently active multi-line field!
    if (currentField === 'text') {
      qText = qText ? `${qText}\n${line}` : line;
    } else if (currentField === 'explanation') {
      explanation = explanation ? `${explanation}\n${line}` : line;
    } else if (currentField === 'hint') {
      hint = hint ? `${hint}\n${line}` : line;
    } else if (currentField === 'opt' && currentOptKey) {
      optionsMap[currentOptKey] = optionsMap[currentOptKey] ? `${optionsMap[currentOptKey]}\n${line}` : line;
    } else if (!qText && trimmed) {
      // If we haven't seen a "Question:" prefix yet and line is non-empty, assume it's question text
      qText = trimmed;
      currentField = 'text';
    }
  }

  // Construct options array
  const sortedOptionKeys = Object.keys(optionsMap).sort();
  const options: string[] = sortedOptionKeys.length > 0
    ? sortedOptionKeys.map(k => optionsMap[k].trim())
    : ['', '', '', ''];

  // Resolve correct answer index
  let correctIdx = 0;
  const upperCorrect = correctRaw.toUpperCase().replace(/[^A-H0-9]/g, '');
  const letterIdx = OPTION_LETTERS.indexOf(upperCorrect);
  if (letterIdx >= 0 && letterIdx < options.length) {
    correctIdx = letterIdx;
  } else {
    const num = parseInt(upperCorrect, 10);
    if (!isNaN(num) && num >= 0 && num < options.length) {
      correctIdx = num;
    } else {
      const matchOptIdx = options.findIndex(o => o.toLowerCase() === correctRaw.toLowerCase());
      if (matchOptIdx >= 0) correctIdx = matchOptIdx;
    }
  }

  // Extract scalar inline assignments while keeping inline ranges/sets (e.g. {s: 40 to 80 step 10}) intact in text
  qText = extractInlineVariables(qText, fixedVars, formulaVars);
  const cleanedOptions = options.map(opt => extractInlineVariables(opt, fixedVars, formulaVars));
  explanation = extractInlineVariables(explanation, fixedVars, formulaVars);
  if (hint) hint = extractInlineVariables(hint, fixedVars, formulaVars);

  const question: MathQuestion = {
    id: defaultId || `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text: qText.trim(),
    topic: qTopic,
    subtopic: qSubtopic || undefined,
    type: 'mcq',
    options: cleanedOptions,
    correctAnswer: String(correctIdx),
    correctOptionIndex: correctIdx,
    explanation: explanation.trim() || undefined,
    solution: explanation.trim() || undefined,
    hint: hint.trim() || undefined,
    points: 1,
  };

  if (qImageUrl) question.imageUrl = qImageUrl;
  if (qExplanationImageUrl) question.explanationImageUrl = qExplanationImageUrl;
  if (qPaperLayout) {
    question.paperLayout = qPaperLayout;
    if (typeof qPaperLayout.imageWidth === 'number' && qPaperLayout.imageWidth > 0) {
      question.imageWidth = qPaperLayout.imageWidth;
    }
    if (Array.isArray(qPaperLayout.imageWidths)) {
      question.imageWidths = qPaperLayout.imageWidths;
    }
  }

  // Fixed variables & pattern-based Static vs Dynamic inference (no Type: line required)
  const hasFixedVars = Object.keys(fixedVars).length > 0;
  const hasFormulaVars = Object.keys(formulaVars).length > 0;
  const hasInlineVarPattern = [qText, ...cleanedOptions].some((field) => {
    const withoutLatex = (field || '').replace(/\\[a-zA-Z]+\s*(?:\{[^{}]*\})+/g, ' ');
    return (
      /\{#?[a-zA-Z_][a-zA-Z0-9_]*(?:\s*(?:[:=]|in\s*\[)\s*[^}]+)?\}/.test(withoutLatex) ||
      /\{[^{}]*[a-zA-Z_][a-zA-Z0-9_]*[^{}]*[\+\-\*\/\%\^\(\)][^{}]*\}/.test(withoutLatex)
    );
  });

  if (isExplicitStatic) {
    question.isStatic = true;
    question.isDynamic = false;
  } else if (isExplicitDynamic) {
    question.isDynamic = true;
    question.isStatic = false;
  } else if (hasFixedVars || hasFormulaVars || hasInlineVarPattern) {
    question.isDynamic = true;
    question.isStatic = false;
  } else {
    // Conceptual / invariant questions without variable patterns default to Static automatically
    question.isStatic = true;
    question.isDynamic = false;
  }

  if (hasFixedVars) {
    question.fixedVars = fixedVars;
  }
  if (hasFormulaVars) {
    question.formulaVars = formulaVars;
  }
  if (constraints.length > 0) {
    question.constraints = constraints;
  }

  return question;
}

/**
 * Universal Parser: Parses plain text (.txt) OR raw JSON into a MathTest object.
 */
export function parseTestFromText(rawInput: string, fallbackTopic: string = 'General Mathematics'): Partial<MathTest> {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Input is empty.');
  }

  // 1. If it's JSON, parse using JSON parser
  if (isJsonFormat(trimmed)) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return {
          title: 'Imported Assessment',
          topic: fallbackTopic,
          questions: parsed,
        };
      }
      return parsed;
    } catch (err: any) {
      throw new Error(`JSON Syntax Error: ${err?.message || 'Invalid JSON format'}`);
    }
  }

  // 2. Parse Plain Text (.txt) format
  let title = '';
  let topic = '';
  let timeLimitMinutes = 15;
  let description = '';

  // Separate header metadata from question body
  // Split on first occurrence of major divider "====" or "----"
  const dividerMatch = trimmed.match(/\n[=\-_]{3,}\n/);
  let headerPart = '';
  let bodyPart = '';

  if (dividerMatch && dividerMatch.index !== undefined) {
    headerPart = trimmed.slice(0, dividerMatch.index);
    bodyPart = trimmed.slice(dividerMatch.index + dividerMatch[0].length);
  } else {
    // If no explicit divider, check if first few lines contain Title:/Topic:/Time:
    const lines = trimmed.split(/\r?\n/);
    const headerLines: string[] = [];
    let bodyStartIndex = 0;

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (/^(?:Title|Topic|Time|Description):/i.test(l)) {
        headerLines.push(l);
        bodyStartIndex = i + 1;
      } else if (l === '') {
        continue;
      } else {
        break;
      }
    }

    if (headerLines.length > 0) {
      headerPart = headerLines.join('\n');
      bodyPart = lines.slice(bodyStartIndex).join('\n');
    } else {
      bodyPart = trimmed;
    }
  }

  // Parse Header fields
  const hLines = headerPart.split(/\r?\n/);
  for (const hl of hLines) {
    const tMatch = hl.match(/^Title:\s*(.*)$/i);
    if (tMatch && tMatch[1].trim()) title = tMatch[1].trim();

    const topMatch = hl.match(/^Topic:\s*(.*)$/i);
    if (topMatch && topMatch[1].trim()) topic = topMatch[1].trim();

    const timeMatch = hl.match(/^Time:\s*(.*)$/i);
    if (timeMatch && timeMatch[1].trim()) {
      const parsedTime = parseInt(timeMatch[1].trim(), 10);
      if (!isNaN(parsedTime) && parsedTime > 0) timeLimitMinutes = parsedTime;
    }

    const descMatch = hl.match(/^Description:\s*(.*)$/i);
    if (descMatch && descMatch[1].trim()) description = descMatch[1].trim();
  }

  // Split Question blocks in bodyPart
  // Blocks can be separated by dividers "---", "===", or headers "Q1", "Q2", etc.
  const rawBlocks: string[] = [];
  const normalizedBody = bodyPart.trim();

  if (normalizedBody) {
    // Split on divider lines (3 or more dashes/equals/underscores)
    const blocksByDivider = normalizedBody.split(/\n\s*[-=_]{3,}\s*\n/);
    
    for (const b of blocksByDivider) {
      const bTrimmed = b.trim();
      if (!bTrimmed) continue;

      // Check if this block contains multiple questions starting with Q1, Q2, etc.
      // Regex matches lines starting with "Q1", "Q 1", "Question 1", "::Q1"
      const subQuestionStarts = [...bTrimmed.matchAll(/(?:^|\n)(?:(?:Q|Question)\s*\d+[:.]?)/gi)];
      if (subQuestionStarts.length > 1) {
        // Split by question indicators
        const splitIndices: number[] = subQuestionStarts.map(m => m.index!);
        for (let j = 0; j < splitIndices.length; j++) {
          const start = splitIndices[j];
          const end = j + 1 < splitIndices.length ? splitIndices[j + 1] : bTrimmed.length;
          const piece = bTrimmed.slice(start, end).trim();
          if (piece) rawBlocks.push(piece);
        }
      } else {
        rawBlocks.push(bTrimmed);
      }
    }
  }

  const effectiveTopic = topic || fallbackTopic || 'General Mathematics';
  const questions: MathQuestion[] = rawBlocks.map((block, idx) => {
    return parseQuestionFromText(block, effectiveTopic, `q-${idx + 1}`);
  });

  const result: Partial<MathTest> = {
    questions,
    timeLimitMinutes,
    time: timeLimitMinutes,
  };
  if (title) result.title = title;
  if (topic) result.topic = topic;
  if (description) result.description = description;

  return result;
}

/**
 * Safely resolves the exact total time/duration in minutes of a test across all schema variants
 * (timeLimitMinutes, time, durationMinutes, duration).
 */
export function getTestDurationMinutes(test: any): number {
  if (!test) return 15;
  if (typeof test.timeLimitMinutes === 'number' && test.timeLimitMinutes > 0) return test.timeLimitMinutes;
  if (typeof test.time === 'number' && test.time > 0) return test.time;
  if (typeof test.durationMinutes === 'number' && test.durationMinutes > 0) return test.durationMinutes;
  if (typeof test.duration === 'number' && test.duration > 0) return test.duration;
  return 15;
}

/**
 * Cleanly formats test duration into human-readable string (e.g. "45m", "60m").
 */
export function formatTestDurationDisplay(test: any): string {
  const mins = getTestDurationMinutes(test);
  return `${mins}m`;
}
