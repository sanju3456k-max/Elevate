import type { MathQuestion } from '../../types';
import { validateDistinctOptions } from './domainValidators';
import {
  extractInlineVarDefMatches,
  isFormulaOrRangeSpec,
  isRangeOrSetSpec,
  scanInlineVarDefinitions,
} from './variableRangeParser';

/**
 * Single Source of Truth for all functions and constants supported by formulaEvaluator.ts.
 * Any Test Creator AI prompt, validator, or template interpolator MUST reference this list.
 */
export const SUPPORTED_FORMULA_FUNCTIONS = [
  'fraction',
  'frac',
  'gcd',
  'lcm',
  'sqrt',
  'cbrt',
  'pow',
  'mod',
  'abs',
  'sign',
  'hypot',
  'round',
  'floor',
  'ceil',
  'min',
  'max',
  'factorial',
  'fact',
  'ncr',
  'c',
  'npr',
  'p',
  'ln',
  'log',
  'log10',
  'exp',
  'sin',
  'sind',
  'cos',
  'cosd',
  'tan',
  'tand',
  'sinr',
  'cosr',
  'tanr',
] as const;

export const SUPPORTED_FORMULA_CONSTANTS = ['pi', 'e', 'true', 'false'] as const;

export const KNOWN_FORMULA_IDENTIFIERS = new Set<string>([
  ...SUPPORTED_FORMULA_FUNCTIONS,
  ...SUPPORTED_FORMULA_CONSTANTS,
]);

export interface EngineDiagnostic {
  severity: 'error' | 'warning';
  code:
    | 'UNRECOGNIZED_RANGE'
    | 'UNSUPPORTED_FUNCTION'
    | 'UNDEFINED_VARIABLE'
    | 'OPTION_COLLISION'
    | 'NAN_EVALUATION';
  message: string;
  field: string;
  token?: string;
}

const NUMERIC_LITERAL_REGEX = /^-?\d+(?:\.\d+)?$/;
const LATEX_CMD_BRACE_REGEX = /\\(?:frac|sqrt|text|textbf|mathrm|sin|cos|tan|sec|csc|cot|log|ln|lim|sum|prod|int|binom|left|right|begin|end)$/;

/**
 * Validates a MathQuestion (and optionally its interpolated preview) against
 * the exact Math Engine grammar and evaluator capabilities.
 */
export function validateQuestionEngineCompatibility(
  q: MathQuestion,
  previewRendered?: MathQuestion
): EngineDiagnostic[] {
  const diagnostics: EngineDiagnostic[] = [];
  if (!q) return diagnostics;

  const inlineScan = scanInlineVarDefinitions([
    q.text,
    ...(Array.isArray(q.options) ? q.options : []),
    q.explanation,
    q.solution,
    q.hint,
  ]);

  const definedKeysLower = new Set<string>();
  const registerKey = (k: string) => definedKeysLower.add(k.toLowerCase());
  Object.keys(q.fixedVars || {}).forEach(registerKey);
  Object.keys(q.formulaVars || {}).forEach(registerKey);
  Object.keys(inlineScan.formulaVars).forEach(registerKey);
  Object.keys(inlineScan.scalarVars).forEach(registerKey);

  // Validate formulaVars entries directly
  for (const [k, v] of Object.entries(q.formulaVars || {})) {
    if (
      typeof v === 'string' &&
      !NUMERIC_LITERAL_REGEX.test(v.trim()) &&
      !isRangeOrSetSpec(v) &&
      !isFormulaOrRangeSpec(v)
    ) {
      diagnostics.push({
        severity: 'warning',
        code: 'UNRECOGNIZED_RANGE',
        field: 'Vars',
        token: `${k}: ${v}`,
        message: `Unrecognized range/formula "${k}: ${v}" in Vars. Use "min to max", "min..max step s", "*N", or "in [...]".`,
      });
    }
  }

  const checkField = (fieldName: string, content?: string) => {
    if (!content || typeof content !== 'string') return;

    // 1. Validate inline variable/range definitions: {name: spec}, {name = spec}, {name in [...]}
    for (const defMatch of extractInlineVarDefMatches(content)) {
      const valStr = defMatch.valStr;
      if (
        !NUMERIC_LITERAL_REGEX.test(valStr) &&
        !isRangeOrSetSpec(valStr) &&
        !isFormulaOrRangeSpec(valStr)
      ) {
        diagnostics.push({
          severity: 'warning',
          code: 'UNRECOGNIZED_RANGE',
          field: fieldName,
          token: defMatch.fullMatch,
          message: `Unrecognized range/value syntax "${defMatch.fullMatch}" in ${fieldName}. Use "min to max", "min..max step s", "*N", or "in [...]".`,
        });
      }
    }

    // 2. Skip static questions with zero defined variables from undefined-identifier warnings (protects LaTeX)
    const hasAnyDefinedVars = definedKeysLower.size > 0;
    const braceRegex = /\{([^{}]+)\}/g;
    let braceMatch: RegExpExecArray | null;
    while ((braceMatch = braceRegex.exec(content)) !== null) {
      const idx = braceMatch.index;
      const before = content.slice(Math.max(0, idx - 24), idx);
      if (LATEX_CMD_BRACE_REGEX.test(before)) continue;

      const inner = braceMatch[1].trim();
      if (!inner) continue;
      // Skip inline var definitions already checked above
      if (/^#?[a-zA-Z_][a-zA-Z0-9_]*(?:\s*[:=]|\s+in\s*\[)/.test(inner)) continue;
      // Skip pure number sets like {1, 2, 3, 4, 5, 6} or numeric exponents {2}
      if (/^[0-9,\s.\-+]+$/.test(inner)) continue;

      // Check function calls like foo(x)
      const fnRegex = /([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
      let fnMatch: RegExpExecArray | null;
      while ((fnMatch = fnRegex.exec(inner)) !== null) {
        const fnName = fnMatch[1];
        if (!KNOWN_FORMULA_IDENTIFIERS.has(fnName.toLowerCase())) {
          diagnostics.push({
            severity: 'error',
            code: 'UNSUPPORTED_FUNCTION',
            field: fieldName,
            token: braceMatch[0],
            message: `Unsupported function "${fnName}()" inside ${braceMatch[0]} (${fieldName}).`,
          });
        }
      }

      // Check unknown identifiers if inside dynamic question or arithmetic expression
      if (hasAnyDefinedVars && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(inner)) {
        if (!definedKeysLower.has(inner.toLowerCase()) && !KNOWN_FORMULA_IDENTIFIERS.has(inner.toLowerCase())) {
          diagnostics.push({
            severity: 'warning',
            code: 'UNDEFINED_VARIABLE',
            field: fieldName,
            token: braceMatch[0],
            message: `Placeholder ${braceMatch[0]} in ${fieldName} has no range or Vars value defined.`,
          });
        }
      } else if (hasAnyDefinedVars && /[\+\-\*\/\%\^\(\)]/.test(inner)) {
        const withoutStrings = inner.replace(/(['"]).*?\1/g, ' ');
        const withoutCalls = withoutStrings.replace(/([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g, '(');
        const idents = withoutCalls.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
        for (const id of idents) {
          if (!KNOWN_FORMULA_IDENTIFIERS.has(id.toLowerCase()) && !definedKeysLower.has(id.toLowerCase())) {
            diagnostics.push({
              severity: 'warning',
              code: 'UNDEFINED_VARIABLE',
              field: fieldName,
              token: braceMatch[0],
              message: `Variable "${id}" in formula ${braceMatch[0]} (${fieldName}) is undefined.`,
            });
          }
        }
      }
    }
  };

  checkField('Question', q.text);
  (q.options || []).forEach((opt, i) => checkField(`Option ${String.fromCharCode(65 + i)}`, opt));
  checkField('Explanation', q.explanation || q.solution);
  checkField('Hint', q.hint);

  // 3. Check rendered preview outputs for NaN or option collisions
  if (previewRendered) {
    const renderedFields: Array<[string, string | undefined]> = [
      ['Question', previewRendered.text],
      ...((previewRendered.options || []).map((o, i): [string, string] => [
        `Option ${String.fromCharCode(65 + i)}`,
        o,
      ])),
      ['Explanation', previewRendered.explanation || previewRendered.solution],
    ];
    for (const [label, val] of renderedFields) {
      if (val && /\bNaN\b/.test(val)) {
        diagnostics.push({
          severity: 'error',
          code: 'NAN_EVALUATION',
          field: label,
          message: `Preview evaluated to "NaN" in ${label}. Check variable names and range bounds.`,
        });
      }
    }
    if (
      Array.isArray(previewRendered.options) &&
      previewRendered.options.length > 1 &&
      !validateDistinctOptions(previewRendered.options)
    ) {
      diagnostics.push({
        severity: 'warning',
        code: 'OPTION_COLLISION',
        field: 'Options',
        message: 'Two or more MCQ options evaluate to the exact same text in Live Preview.',
      });
    }
  }

  return diagnostics;
}

export type AiPromptVariant = 'both' | 'static' | 'dynamic';

const STATIC_EXAMPLE_BLOCK = `Q1
Topic: Probability & Statistics
Subtopic: Impossible Events
Question: What is the probability of getting a number greater than 7 in a single throw of an unbiased 6-sided die?
A: 0
B: 1
C: 1/2
D: 1/6
Correct: A
Explanation: A standard die has outcomes S = {1, 2, 3, 4, 5, 6}. Getting a number strictly greater than 7 is an impossible event, so P(E) = 0.
Hint: List all possible outcomes on a standard 6-sided die.`;

const DYNAMIC_EXAMPLE_BLOCK = `Q2
Topic: Motion & Kinematics
Subtopic: Uniform Speed & Distance
Question: A train travels at a uniform speed of {s: 40 to 80 step 10} km/h for {t: 2 to 5} hours. What is the total distance covered by the train?
A: {s * t} km
B: {s * t + 20} km
C: {s * t - 20} km
D: {s * t + 40} km
Correct: A
Explanation: Distance = Speed × Time = {s} km/h × {t} hours = {s * t} km.
Hint: Multiply speed by elapsed time to find the total distance.
Vars:
  s: 60
  t: 3

Q3
Topic: Geometry & Trigonometry
Subtopic: Pythagorean Triples
Question: In a right-angled triangle, the two perpendicular legs have lengths {3 * k} cm and {4 * k} cm {#k = 1..4}. What is the length of the hypotenuse?
A: {5 * k} cm
B: {5 * k + 2} cm
C: {5 * k - 1} cm
D: {7 * k} cm
Correct: A
Explanation: By the Pythagorean theorem: Hypotenuse = √(({3 * k})² + ({4 * k})²) = √({25 * k * k}) = {5 * k} cm.
Hint: Use the fundamental (3, 4, 5) Pythagorean triple scaled by factor k.
Vars:
  k: 2`;

/**
 * Canonical AI Authoring Rules strictly synchronized with the Math Engine capabilities.
 * Embedded in Test Creator Studio Prompt Builder, backend AI edit prompt, and Gemini Chat.
 */
export function buildCanonicalAiAuthoringPrompt(
  mode: 'txt' | 'json' = 'txt',
  variant: AiPromptVariant = 'both',
  targetTopicHint?: string
): string {
  const cleanTopic = (targetTopicHint || '').trim();
  const topicDirective =
    cleanTopic && cleanTopic.toLowerCase() !== 'general mathematics'
      ? `Target Topic / Subject: ${cleanTopic}`
      : 'Target Topic / Subject: [ENTER YOUR TOPIC OR SYLLABUS HERE]';

  const staticOnlyRules = `SIMPLE STATIC VERSION RULES (Ignore all dynamic variables completely):
- Purely conceptual, theorem/definition, proof, graphical interpretation, or invariant-answer questions (e.g., "probability of getting > 7 on a die is 0") MUST be kept strictly static.
- Ignore "{var}" placeholders, ignore ranges, and DO NOT include a "Vars:" section — keep the question minimal and clean.
- Standard LaTeX braces such as "$\\frac{3}{4}$" or "$\\text{Area}$" are automatically safe in Static questions and will NOT trigger dynamic mutation.
- DO NOT write "Type: Static" — Elevate automatically classifies questions without variables as Static (0% mutation guarantee).
- Always provide 4 strictly distinct MCQ options (A–D), "Correct: <Letter>", clear LaTeX math ($...$), "Explanation:", and optional "Hint:".`;

  const dynamicRules = `DYNAMIC REMEDIAL VERSION RULES (Inline ranges + formulas + scalar Vars):
1. INLINE RANGES IN "Question:" (Place ranges ONLY inside Question text — NEVER put ranges inside "Vars:"):
   - Basic ranges: "{s: 40 to 80 step 10}", "{t: 2 to 5}" (step auto-defaults to 1), "{k = 1..4}", "{t: 2-5}", "{x: 40 + 80 step 10}"
   - Geometric steps: "{n: 2 to 64 *2}", "{x: 64 to 4 /2}"
   - Descending negative steps: "{k: 10 to 2 step -2}"
   - Filters: "{x: 2 to 20 even}", "{x: 1 to 19 odd}", "{p: prime 2 to 20}", "{x: 10 to 100 multiple 5}"
   - Dependent bounds: "{a: 6 to 10}" and "{b: 1 to (a - 1)}"
   - Discrete value sets: "{p: in [2, 3, 5, 7]}", "{p in [2, 3, 5, 7]}", "{p: [2, 3, 5, 7]}", "{p: 2 | 3 | 5 | 7}"
   - Silent declarations (leading "#"): "{#k = 1..4}" defines "k" dynamically without printing its number in the question sentence (e.g. "legs {3 * k} cm and {4 * k} cm {#k = 1..4}.").

2. INLINE FORMULAS IN OPTIONS & EXPLANATION:
   - Compute correct answer and distractors dynamically inside A/B/C/D and Explanation using "{expression}" so all 4 options stay valid and never collide.
   - ALWAYS keep function calls and math expressions INSIDE "{...}" (e.g. "{fraction(6 - k, 6)}", "{nCr(n, 2)}") — NEVER write bare function syntax outside braces like "fraction({n: 2..5}, 6)".
   - Supported functions ONLY (do NOT invent unsupported functions like integrate() or solve()):
     fraction(num, den), gcd(a, b), lcm(a, b), sqrt(x), cbrt(x), pow(a, b), mod(a, b), abs(x), sign(x), hypot(a, b), round(x, d), floor(x), ceil(x), min(a, b), max(a, b), factorial(n), nCr(n, r), nPr(n, r), ln(x), log10(x), exp(x), sin(deg), cos(deg), tan(deg), sinr(rad), cosr(rad), tanr(rad). Constants: pi, e.
   - Keep explanations synchronized with variables: e.g. "Distance = {s} × {t} = {s * t} km."

3. CONCRETE BASE VALUES ("Vars:" / JSON "fixedVars"):
   - Include "Vars:" (or omit it for ultra-compact mode) ONLY with unique concrete scalar values for the base preview question (e.g. "s: 60", "t: 3") — NEVER write range strings inside "Vars:".
   - DO NOT write "Type: Dynamic" — Elevate automatically detects Dynamic questions from the inline pattern.`;

  if (mode === 'json') {
    return `ELEVATE MATH ENGINE JSON AUTHORING CONTRACT:
${staticOnlyRules}

${dynamicRules}

JSON SCHEMA RULES:
- Static question: set "isStatic": true, "isDynamic": false, omit "fixedVars" and "formulaVars".
- Dynamic question: put inline ranges in "text", formulas in "options" and "explanation", optional concrete scalar defaults in "fixedVars": { "s": 60, "t": 3 }, range strings in "formulaVars": { "s": "40 to 80 step 10", "t": "2 to 5" }, optional logical rules in "constraints": ["a > b"], and set "isDynamic": true.`;
  }

  if (variant === 'static') {
    return `You are an Expert Exam Authoring AI Agent for Elevate Test Creator Studio.
${topicDirective}

GOAL:
Generate a clean, exam-ready multiple-choice assessment in Elevate's sequential .txt format that pastes directly into TestCodeEditor<TXT>.

${staticOnlyRules}

EXACT STATIC FORMAT TEMPLATE (Simple Version — Ignore Variables Completely):
Title: <Assessment Title>
Topic: ${cleanTopic || '<Topic Name>'}
Time: 20
Description: <Short 1-sentence description>

${STATIC_EXAMPLE_BLOCK}

SELF-CHECK BEFORE OUTPUT:
- Zero "{var}" placeholders, zero ranges, zero "Vars:" sections, zero "Type: Static" lines.
- Valid math ($...$ LaTeX where helpful), 4 strictly unique options A–D, accurate "Correct: <Letter>", and complete step-by-step "Explanation:".

Now generate [NUMBER_OF_QUESTIONS, e.g. 10] high-yield STATIC questions for "${cleanTopic || '[YOUR TOPIC]'}" following this exact format.`;
  }

  if (variant === 'dynamic') {
    return `You are an Expert Remedial Math Authoring AI Agent for Elevate Test Creator Studio.
${topicDirective}

GOAL:
Generate an adaptive, formula-driven mathematics test in Elevate's sequential .txt format that executes natively in Elevate's client-side Mathematical Remedial Engine and pastes directly into TestCodeEditor<TXT>.

${dynamicRules}

EXACT DYNAMIC FORMAT TEMPLATE:
Title: <Assessment Title>
Topic: ${cleanTopic || '<Topic Name>'}
Time: 20
Description: <Short 1-sentence description>

${DYNAMIC_EXAMPLE_BLOCK}

SELF-CHECK BEFORE OUTPUT:
- Ranges appear ONLY inside "Question:" (never inside "Vars:").
- "Vars:" holds ONLY single scalar base values (e.g. "s: 60") matching valid points inside the range.
- No "Type: Dynamic" line.
- Every function call uses ONLY supported functions listed above, and all 4 options A–D are mathematically distinct for every value in the range.

Now generate [NUMBER_OF_QUESTIONS, e.g. 10] DYNAMIC questions for "${cleanTopic || '[YOUR TOPIC]'}" following this exact format.`;
  }

  // Default: 'both' (Complete Master Agent Workspace Prompt covering Static + Dynamic cleanly)
  return `You are an Expert Assessment Architect AI Agent for Elevate Test Creator Studio.
${topicDirective}

YOUR WORKSPACE WORKFLOW:
1. Analyze each question needed for the topic and classify it BEFORE writing:
   - If the question is conceptual, definitional, theorem-based, or invariant (changing numbers breaks the concept) -> use the **Simple Static Version** (ignore all variables, ranges, and "Vars:").
   - If the question is numerical, formula-based, or parameterizable -> use the **Dynamic Version** (inline ranges in "Question:", computed "{expressions}" in options/explanation, and concrete scalar values in "Vars:").
2. Output the entire assessment cleanly in Elevate's sequential .txt format so it pastes directly into TestCodeEditor<TXT>.
3. NEVER write "Type: Static" or "Type: Dynamic" — Elevate's parser detects Static vs Dynamic automatically from the question pattern.

--------------------------------------------------
A. SIMPLE STATIC VERSION (Conceptual / Invariant Questions — Ignore Variables)
--------------------------------------------------
- Simplify completely: NO "{var}" placeholders, NO ranges, NO "Vars:".
- Code template:

${STATIC_EXAMPLE_BLOCK}

--------------------------------------------------
B. DYNAMIC VERSION (Algorithmic Practice & Remedial Questions)
--------------------------------------------------
${dynamicRules}

- Code template:

Title: <Assessment Title>
Topic: ${cleanTopic || '<Topic Name>'}
Time: 20
Description: <Short 1-sentence description>

${STATIC_EXAMPLE_BLOCK}

${DYNAMIC_EXAMPLE_BLOCK}

--------------------------------------------------
FINAL AGENT QUALITY CHECKLIST BEFORE RESPONDING:
1. Static questions contain ZERO "{...}" variables and ZERO "Vars:".
2. Dynamic questions keep ranges inside "Question:" ONLY — "Vars:" holds ONLY concrete single numbers (or is omitted).
3. All 4 MCQ options (A, B, C, D) are strictly distinct and never collide or produce NaN/division by zero.
4. No unsupported functions (only use the exact supported list above).
5. Output ONLY clean sequential .txt code ready to paste directly into Elevate TestCodeEditor<TXT>.

Now generate [NUMBER_OF_QUESTIONS, e.g. 10] mixed Static & Dynamic questions for "${cleanTopic || '[YOUR TOPIC]'}" following this architecture.`;
}
