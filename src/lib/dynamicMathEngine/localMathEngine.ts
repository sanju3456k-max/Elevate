import type { MathQuestion, DifficultyLevel } from '../../types';
import type {
  DynamicGenerationOptions,
  DynamicInstanceResult,
  MathArchetype,
} from './types';
import {
  getCognitiveConstraints,
  isValidCognitiveNumber,
  deduceVariableRange,
  PYTHAGOREAN_BASE_TRIPLES,
  CLEAN_CIRCLE_RADII,
  EXAM_PERCENTAGES,
  EXAM_SI_RATES,
  EXAM_SI_TIMES,
} from './difficultyInvariants';
import { inferMathRelation } from './relationInference';
import { evaluateFormula } from './formulaEvaluator';
import {
  isMetaOption,
  validateDistinctOptions,
  validateConstraints,
  validateDomainInvariants,
} from './domainValidators';
import {
  parseRangeSpec,
  generateRangeCandidates,
  isRangeOrSetSpec,
  isFormulaOrRangeSpec,
  getDeterministicDefaultFromSpec,
  scanInlineVarDefinitions,
} from './variableRangeParser';
import { KNOWN_FORMULA_IDENTIFIERS } from './engineContract';

function hasScopeKey(scope: Record<string, number | string>, ident: string): boolean {
  if (scope[ident] !== undefined) return !isRangeOrSetSpec(scope[ident]);
  const lower = ident.toLowerCase();
  for (const [k, v] of Object.entries(scope)) {
    if (k.toLowerCase() === lower) {
      return !isRangeOrSetSpec(v);
    }
  }
  return false;
}

function canEvaluateTemplateExpr(expr: string, scope: Record<string, number | string>): boolean {
  const trimmed = expr.trim();
  if (!trimmed || trimmed.startsWith('\\')) return false;
  // Strip string literals before extracting identifiers
  const withoutStrings = trimmed.replace(/(['"]).*?\1/g, ' ');
  const idents = withoutStrings.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
  if (idents.length === 0 && !/[0-9]/.test(withoutStrings)) return false;
  for (const id of idents) {
    if (KNOWN_FORMULA_IDENTIFIERS.has(id.toLowerCase())) continue;
    if (!hasScopeKey(scope, id)) return false;
  }
  return true;
}

/**
 * Cleanly format numbers removing IEEE-754 precision artifacts (e.g. 150.00000000000003 -> 150)
 */
export function formatMathNumber(val: number): string {
  if (!Number.isFinite(val)) return '';
  if (Number.isInteger(val)) return val.toString();
  const rounded = parseFloat(val.toFixed(4));
  return Number.isFinite(rounded) ? rounded.toString() : '';
}

/**
 * Replace all {variable}, {variable = range/val}, and {expr} occurrences in template strings
 */
export function interpolateVariables(
  template: string,
  scope: Record<string, number | string> = {}
): string {
  if (!template) return '';

  // 0. Strip silent inline declarations {#var = ...}, {#var in [...]}, [#var: ...] cleanly without printing
  let result = template.replace(
    /[ \t]*\{#([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*[:=]\s*|\s+(?=in\s*\[))([^}]+)\}/g,
    ''
  );
  result = result.replace(
    /[ \t]*\[#([a-zA-Z_][a-zA-Z0-9_]*)\s*[:=]\s*([^\]]+)\]/g,
    ''
  );

  // 1. Handle visible inline definitions: {name = val}, {name: range}, {name in [...]}, [name: val]
  const resolveInlineDef = (match: string, key: string, defaultVal: string) => {
    if (scope[key] !== undefined && !isRangeOrSetSpec(scope[key])) {
      const val = scope[key];
      return typeof val === 'number' ? formatMathNumber(val) : String(val);
    }
    const trimmedDefault = defaultVal.trim();
    const deterministicVal = getDeterministicDefaultFromSpec(trimmedDefault, scope);
    if (deterministicVal !== null) {
      return typeof deterministicVal === 'number'
        ? formatMathNumber(deterministicVal)
        : String(deterministicVal);
    }
    return isRangeOrSetSpec(trimmedDefault) ? match : trimmedDefault;
  };
  result = result.replace(
    /\{([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*[:=]\s*|\s+(?=in\s*\[))([^}]+)\}/g,
    (match, key, defaultVal) => resolveInlineDef(match, key, defaultVal)
  );
  result = result.replace(
    /\[([a-zA-Z_][a-zA-Z0-9_]*)\s*[:=]\s*([^\]]+)\]/g,
    (match, key, defaultVal) => resolveInlineDef(match, key, defaultVal)
  );

  // 2. Handle plain placeholders: {name} or [name] (variable must start with [a-zA-Z_])
  result = result.replace(/(?:\{|\[)([a-zA-Z_][a-zA-Z0-9_]*)(?:\}|\])/g, (match, key) => {
    if (scope[key] !== undefined && !isRangeOrSetSpec(scope[key])) {
      const val = scope[key];
      return typeof val === 'number' ? formatMathNumber(val) : String(val);
    }
    return match;
  });

  // 3. Handle inline expressions: {s * t}, {s * t + 20}, {fraction(6 - k, 6)}
  result = result.replace(/\{([^{}]+)\}/g, (match, expr) => {
    const trimmed = expr.trim();
    if (scope[trimmed] !== undefined && !isRangeOrSetSpec(scope[trimmed])) {
      const val = scope[trimmed];
      return typeof val === 'number' ? formatMathNumber(val) : String(val);
    }
    if (/[\+\-\*\/\%\^\(\)]/.test(trimmed) && canEvaluateTemplateExpr(trimmed, scope)) {
      try {
        const evalVal = evaluateFormula(trimmed, scope);
        if (typeof evalVal === 'number') {
          return Number.isFinite(evalVal) ? formatMathNumber(evalVal) : match;
        }
        const strVal = String(evalVal);
        return strVal === 'NaN' ? match : strVal;
      } catch {
        return match;
      }
    }
    return match;
  });

  return result;
}

/**
 * Resolves a concrete scope for previewing a MathQuestion:
 * - Concrete fixedVars values (e.g. { s: 60 }) always take precedence.
 * - Inline ranges ({s: 40 to 80 step 10}) or formulaVars without concrete fixedVars
 *   resolve deterministically to clean step-aligned values.
 * - Dependent formulas (e.g. fav = 6 - k) are evaluated cleanly in multi-pass order.
 */
function resolveConcretePreviewScope(q: MathQuestion): Record<string, number | string> {
  const inline = scanInlineVarDefinitions([
    q.text,
    ...(Array.isArray(q.options) ? q.options : []),
    q.explanation,
    q.solution,
    q.hint,
  ]);

  const resolved: Record<string, number | string> = {};
  const pendingFormulas: Array<[string, string]> = [];
  const rawEntries: Array<[string, unknown]> = [
    ...Object.entries(inline.formulaVars),
    ...Object.entries(q.formulaVars || {}),
    ...Object.entries(inline.scalarVars),
    ...(q.fixedVars && typeof q.fixedVars === 'object' ? Object.entries(q.fixedVars) : []),
  ];

  const mergedRaw: Record<string, unknown> = {};
  for (const [k, v] of rawEntries) {
    // Concrete fixed scalars must NOT be overwritten by range/formula specs
    const existing = mergedRaw[k];
    const incomingIsSpec = isFormulaOrRangeSpec(v);
    const existingIsConcrete = existing !== undefined && !isFormulaOrRangeSpec(existing);
    if (existingIsConcrete && incomingIsSpec) continue;
    mergedRaw[k] = v;
  }

  const pendingSpecs: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(mergedRaw)) {
    if (typeof v === 'number') {
      if (Number.isFinite(v)) resolved[k] = v;
      continue;
    }
    if (typeof v !== 'string') continue;

    const trimmed = v.trim();
    const specDefault = getDeterministicDefaultFromSpec(trimmed, resolved);
    if (specDefault !== null) {
      resolved[k] = specDefault;
    } else if (isRangeOrSetSpec(trimmed)) {
      pendingSpecs.push([k, trimmed]);
    } else if (isFormulaOrRangeSpec(trimmed)) {
      pendingFormulas.push([k, trimmed]);
    } else {
      const asNum = parseFloat(trimmed);
      resolved[k] = !isNaN(asNum) && String(asNum) === trimmed ? asNum : trimmed;
    }
  }

  // Evaluate dependent ranges & formula variables in up to 4 topological passes
  let remainingFormulas = pendingFormulas;
  let remainingSpecs = pendingSpecs;
  for (let pass = 0; pass < 4 && (remainingFormulas.length > 0 || remainingSpecs.length > 0); pass++) {
    let progressed = false;

    if (remainingSpecs.length > 0) {
      const nextSpecs: Array<[string, string]> = [];
      for (const [k, specStr] of remainingSpecs) {
        const resolvedSpec = getDeterministicDefaultFromSpec(specStr, resolved);
        if (resolvedSpec !== null) {
          resolved[k] = resolvedSpec;
          progressed = true;
        } else {
          nextSpecs.push([k, specStr]);
        }
      }
      remainingSpecs = nextSpecs;
    }

    if (remainingFormulas.length > 0) {
      const nextRemaining: Array<[string, string]> = [];
      for (const [k, expr] of remainingFormulas) {
        if (canEvaluateTemplateExpr(expr, resolved)) {
          const evalVal = evaluateFormula(expr, resolved);
          if (typeof evalVal === 'number' && Number.isFinite(evalVal)) {
            resolved[k] = Number.isInteger(evalVal) ? evalVal : parseFloat(evalVal.toFixed(4));
            progressed = true;
            continue;
          }
          if (typeof evalVal === 'string' && evalVal !== 'NaN') {
            resolved[k] = evalVal;
            progressed = true;
            continue;
          }
        }
        nextRemaining.push([k, expr]);
      }
      remainingFormulas = nextRemaining;
    }

    if (!progressed) break;
  }

  return resolved;
}

/**
 * Interpolate a MathQuestion's text, options, explanation, solution, hint, and string correctAnswer
 * using its own `fixedVars` (or deterministic values from inline `{var: min to max}` ranges).
 */
export function interpolateQuestionWithFixedVars(q: MathQuestion): MathQuestion {
  if (!q) return q;
  const scope = resolveConcretePreviewScope(q);
  if (Object.keys(scope).length === 0) {
    return q;
  }
  return {
    ...q,
    text: interpolateVariables(q.text, scope),
    options: Array.isArray(q.options) ? q.options.map((opt) => interpolateVariables(opt, scope)) : [],
    explanation: q.explanation ? interpolateVariables(q.explanation, scope) : undefined,
    solution: q.solution ? interpolateVariables(q.solution, scope) : undefined,
    hint: q.hint ? interpolateVariables(q.hint, scope) : undefined,
    correctAnswer:
      typeof q.correctAnswer === 'string'
        ? interpolateVariables(q.correctAnswer, scope)
        : q.correctAnswer,
  };
}

/**
 * Pseudo-random number generator with optional seed support for reproducibility
 */
function createRandom(seed?: number) {
  let s = seed !== undefined ? Math.abs((seed ^ 0x6c62272e) % 2147483647) : Math.floor(Math.random() * 2147483647);
  if (s === 0) s = 123456789;
  // Warm up LCG
  for (let i = 0; i < 4; i++) {
    s = (s * 16807) % 2147483647;
  }
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function pickRandom<T>(arr: T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)];
}

function randIntInRange(min: number, max: number, step: number, rng: () => number): number {
  const stepsCount = Math.max(0, Math.floor((max - min + 1e-9) / step));
  const pickedStep = Math.floor(rng() * (stepsCount + 1));
  const val = min + pickedStep * step;
  return parseFloat(val.toFixed(4));
}

function hasInlineTemplateSyntax(text?: string): boolean {
  if (!text) return false;
  // Ignore LaTeX commands like \text{Area}, \frac{a}{b}, \sqrt{x}
  const withoutLatex = text.replace(/\\[a-zA-Z]+\s*(?:\{[^{}]*\})+/g, ' ');
  if (/\{#?[a-zA-Z_][a-zA-Z0-9_]*(?:\s*(?:[:=]|in\s*\[)\s*[^}]+)?\}/.test(withoutLatex)) return true;
  if (/\{[^{}]*[a-zA-Z_][a-zA-Z0-9_]*[^{}]*[\+\-\*\/\%\^\(\)][^{}]*\}/.test(withoutLatex)) {
    return true;
  }
  return false;
}

/**
 * Checks if a question has fixedVars, formulaVars, or inline dynamic variable/range placeholders
 */
export function isQuestionDynamicEligible(q: MathQuestion): boolean {
  if (!q) return false;
  // If explicitly declared static, never mutate!
  if (q.isStatic === true || (q as any).type === 'static' || (q as any).isStaticQuestion === true) {
    return false;
  }
  if (q.formulaVars && Object.keys(q.formulaVars).length > 0) return true;
  if (q.fixedVars && Object.keys(q.fixedVars).length > 0) return true;
  if (hasInlineTemplateSyntax(q.text)) return true;
  if (Array.isArray(q.options) && q.options.some((opt) => hasInlineTemplateSyntax(opt))) return true;
  return false;
}

/**
 * Parses variable specifications such as:
 * - "40..80 step 10" or "40..80"
 * - "40 to 80 step 10" or "40 to 80"
 * - "40 + 80 step 10"
 * - "in [2, 3, 4, 5]"
 * - "s * t" or "fraction(6 - k, 6)"
 */
function sampleVariableValue(
  rawDef: string,
  difficulty: DifficultyLevel,
  scope: Record<string, number | string>,
  rng: () => number
): number | string {
  const spec = parseRangeSpec(rawDef, difficulty, scope);
  if (spec) {
    const candidates = generateRangeCandidates(spec);
    if (candidates.length > 0) {
      return pickRandom(candidates, rng);
    }
  }

  // Formula expression: e.g. "s * t" or "fraction(fav, 6)"
  const evalResult = evaluateFormula(rawDef.trim(), scope);
  if (typeof evalResult === 'number') {
    return Number.isInteger(evalResult) ? evalResult : parseFloat(evalResult.toFixed(4));
  }
  return typeof evalResult === 'boolean' ? String(evalResult) : evalResult;
}

/**
 * Generates a dynamic instance of a MathQuestion preserving cognitive difficulty.
 */
export function instantiateQuestion(
  q: MathQuestion,
  options?: DynamicGenerationOptions | number
): MathQuestion {
  // If question is not dynamic eligible, return unmodified
  if (!isQuestionDynamicEligible(q)) {
    return q;
  }

  const optObj: DynamicGenerationOptions = typeof options === 'number' ? { seed: options } : (options || {});
  const difficulty: DifficultyLevel = optObj.difficulty || q.difficulty || 'Easy';
  const baseSeed = optObj.seed !== undefined ? optObj.seed : Math.floor(Math.random() * 2147483647);

  // 1. Explicit Formula Variables Mode (inline ranges/sets in text/options + formulaVars + dynamic fixedVars)
  const inlineScan = scanInlineVarDefinitions([
    q.text,
    ...(Array.isArray(q.options) ? q.options : []),
    q.explanation,
    q.solution,
    q.hint,
  ]);
  const effectiveFormulaVars: Record<string, string> = {
    ...inlineScan.formulaVars,
    ...(q.formulaVars || {}),
  };
  for (const [k, v] of Object.entries(q.fixedVars || {})) {
    if (typeof v === 'string' && isFormulaOrRangeSpec(v)) {
      effectiveFormulaVars[k] = v;
    }
  }

  if (Object.keys(effectiveFormulaVars).length > 0) {
    // Separate range/set specs (sampled cleanly across topological passes for dependent bounds like `1 to (a - 1)`)
    // from pure formula expressions (`fav = 6 - k`), and never pre-seed stale baseline fixedVars for formula keys.
    const rangeEntries: Array<[string, string]> = [];
    const formulaEntries: Array<[string, string]> = [];
    for (const [k, def] of Object.entries(effectiveFormulaVars)) {
      if (isRangeOrSetSpec(def)) {
        rangeEntries.push([k, def]);
      } else {
        formulaEntries.push([k, def]);
      }
    }

    const baselineText = optObj.preferFreshVariation
      ? interpolateQuestionWithFixedVars(q).text
      : '';
    let firstValidCandidate: MathQuestion | null = null;
    const maxAttempts = optObj.preferFreshVariation ? 14 : 10;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const rng = createRandom(baseSeed + attempt * 7919);
      const newScope: Record<string, number | string> = {};
      for (const [fk, fv] of Object.entries(q.fixedVars || {})) {
        if (effectiveFormulaVars[fk] === undefined) {
          newScope[fk] = fv;
        }
      }

      // Multi-pass topological sampling so independent vars (e.g. `a`) resolve before dependent bounds (`b: 1 to (a - 1)`)
      let pendingRanges = [...rangeEntries];
      for (let pass = 0; pass < 4 && pendingRanges.length > 0; pass++) {
        const nextRanges: Array<[string, string]> = [];
        let progressed = false;
        for (const [varName, varDef] of pendingRanges) {
          const spec = parseRangeSpec(varDef, difficulty, newScope);
          if (spec && !(spec.kind === 'range' && spec.unresolvedBounds)) {
            const candidates = generateRangeCandidates(spec);
            if (candidates.length > 0) {
              newScope[varName] = pickRandom(candidates, rng);
              progressed = true;
              continue;
            }
          }
          nextRanges.push([varName, varDef]);
        }
        pendingRanges = nextRanges;
        if (!progressed) break;
      }
      for (const [varName, varDef] of pendingRanges) {
        newScope[varName] = sampleVariableValue(varDef, difficulty, newScope, rng);
      }

      // Multi-pass formula evaluation after ranges are sampled
      let pendingFormulas = [...formulaEntries];
      for (let pass = 0; pass < 4 && pendingFormulas.length > 0; pass++) {
        const nextFormulas: Array<[string, string]> = [];
        let progressed = false;
        for (const [varName, varDef] of pendingFormulas) {
          if (canEvaluateTemplateExpr(varDef, newScope)) {
            newScope[varName] = sampleVariableValue(varDef, difficulty, newScope, rng);
            progressed = true;
          } else {
            nextFormulas.push([varName, varDef]);
          }
        }
        pendingFormulas = nextFormulas;
        if (!progressed) break;
      }
      for (const [varName, varDef] of pendingFormulas) {
        newScope[varName] = sampleVariableValue(varDef, difficulty, newScope, rng);
      }

      // Check Constraints & Domain
      if (!validateConstraints(q.constraints || [], newScope)) continue;
      if (!validateDomainInvariants(newScope, q.text + ' ' + (q.topic || ''), effectiveFormulaVars)) continue;

      const renderedOptions = (q.options || []).map((opt) =>
        isMetaOption(opt) ? opt : interpolateVariables(opt, newScope)
      );

      // Collision guard: ensure all options are distinct
      if (!validateDistinctOptions(renderedOptions)) continue;

      const renderedText = interpolateVariables(q.text, newScope);
      const renderedExplanation = interpolateVariables(q.explanation || q.solution || '', newScope);
      const renderedHint = q.hint ? interpolateVariables(q.hint, newScope) : undefined;

      const built: MathQuestion = {
        ...q,
        text: renderedText,
        options: renderedOptions,
        explanation: renderedExplanation,
        solution: renderedExplanation,
        hint: renderedHint,
        fixedVars: { ...newScope },
        isDynamic: true,
      };

      if (!firstValidCandidate) firstValidCandidate = built;
      if (!baselineText || renderedText !== baselineText) {
        return built;
      }
    }

    if (firstValidCandidate) {
      return firstValidCandidate;
    }
  }

  // 2. Archetype / FixedVars Mode with Retry & Collision Guard
  const rawFixedVars = q.fixedVars || {};
  if (Object.keys(rawFixedVars).length === 0) {
    return q;
  }

  const relation = inferMathRelation(rawFixedVars, q.text);

  for (let attempt = 0; attempt < 10; attempt++) {
    const rng = createRandom(baseSeed + attempt * 7919);
    const newScope: Record<string, number | string> = {};

    const baseNumVars: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawFixedVars)) {
      const num = typeof v === 'number' ? v : parseFloat(String(v));
      if (!isNaN(num)) baseNumVars[k] = num;
    }

    switch (relation.archetype) {
      case 'circle_area':
      case 'circle_perimeter': {
        const radiusKey = relation.inputKeys[0] || 'r';
        const cleanRadii = CLEAN_CIRCLE_RADII[difficulty] || CLEAN_CIRCLE_RADII.Easy;
        const r = pickRandom(cleanRadii, rng);
        newScope[radiusKey] = r;

        if (relation.archetype === 'circle_area') {
          newScope[relation.outputKey] = Math.round((22 / 7) * r * r);
        } else {
          newScope[relation.outputKey] = Math.round(2 * (22 / 7) * r);
        }
        break;
      }

      case 'simple_interest': {
        const pKey = relation.inputKeys[0] || 'p';
        const rKey = relation.inputKeys[1] || 'r';
        const tKey = relation.inputKeys[2] || 't';

        const baseP = baseNumVars[pKey] || 1000;
        const pMultiplier = pickRandom([0.5, 0.8, 1, 1.2, 1.5, 2], rng);
        const newP = Math.round((baseP * pMultiplier) / 100) * 100;
        const newR = pickRandom(EXAM_SI_RATES, rng);
        const newT = pickRandom(EXAM_SI_TIMES, rng);

        newScope[pKey] = newP;
        newScope[rKey] = newR;
        newScope[tKey] = newT;
        newScope[relation.outputKey] = Math.round((newP * newR * newT) / 100);
        break;
      }

      case 'pythagorean_hypotenuse':
      case 'pythagorean_leg': {
        const triple = pickRandom(PYTHAGOREAN_BASE_TRIPLES, rng);
        const k = difficulty === 'Easy' ? pickRandom([1, 2, 3, 4], rng) : pickRandom([1, 2, 3, 5, 6], rng);
        const a = triple[0] * k;
        const b = triple[1] * k;
        const c = triple[2] * k;

        const [k1, k2] = relation.inputKeys;
        if (relation.archetype === 'pythagorean_hypotenuse') {
          newScope[k1] = a;
          newScope[k2] = b;
          newScope[relation.outputKey] = c;
        } else {
          newScope[k1] = a;
          newScope[k2] = c;
          newScope[relation.outputKey] = b;
        }
        break;
      }

      case 'quadratic_factoring': {
        const [r1Key, r2Key] = relation.inputKeys;
        const r1 = randIntInRange(2, 6, 1, rng);
        const r2 = randIntInRange(r1 + 1, 9, 1, rng);
        newScope[r1Key] = r1;
        newScope[r2Key] = r2;
        newScope['b'] = r1 + r2;
        newScope['c'] = r1 * r2;
        newScope[relation.outputKey] = `${r1}, ${r2}`;
        break;
      }

      case 'quotient': {
        const [dividendKey, divisorKey] = relation.inputKeys;
        const baseDivisor = baseNumVars[divisorKey] || 5;
        const baseQuotient = baseNumVars[relation.outputKey] || 10;

        const divRange = deduceVariableRange(baseDivisor, difficulty);
        const newDivisor = randIntInRange(divRange.min, divRange.max, divRange.step, rng);
        const quotRange = deduceVariableRange(baseQuotient, difficulty);
        const newQuotient = randIntInRange(quotRange.min, quotRange.max, quotRange.step, rng);

        const newDividend = parseFloat((newDivisor * newQuotient).toFixed(2));
        newScope[divisorKey] = newDivisor;
        newScope[dividendKey] = newDividend;
        newScope[relation.outputKey] = newQuotient;
        break;
      }

      case 'product': {
        const [k1, k2] = relation.inputKeys;
        const v1Range = deduceVariableRange(baseNumVars[k1] || 10, difficulty);
        const v2Range = deduceVariableRange(baseNumVars[k2] || 2, difficulty);

        const v1 = randIntInRange(v1Range.min, v1Range.max, v1Range.step, rng);
        const v2 = randIntInRange(v2Range.min, v2Range.max, v2Range.step, rng);

        newScope[k1] = v1;
        newScope[k2] = v2;
        newScope[relation.outputKey] = parseFloat((v1 * v2).toFixed(2));
        break;
      }

      case 'percentage_part': {
        const [wholeKey, pctKey] = relation.inputKeys;
        const pct = pickRandom(EXAM_PERCENTAGES[difficulty], rng);
        const baseWhole = baseNumVars[wholeKey] || 200;
        const whole = Math.round(baseWhole * pickRandom([0.5, 0.8, 1, 1.2, 1.5, 2], rng));

        newScope[pctKey] = pct;
        newScope[wholeKey] = whole;
        newScope[relation.outputKey] = parseFloat(((whole * pct) / 100).toFixed(2));
        break;
      }

      case 'sum': {
        const [k1, k2] = relation.inputKeys;
        const v1 = randIntInRange(baseNumVars[k1] * 0.7, baseNumVars[k1] * 1.4, 1, rng);
        const v2 = randIntInRange(baseNumVars[k2] * 0.7, baseNumVars[k2] * 1.4, 1, rng);
        newScope[k1] = v1;
        newScope[k2] = v2;
        newScope[relation.outputKey] = v1 + v2;
        break;
      }

      case 'difference': {
        const [k1, k2] = relation.inputKeys;
        const v2 = randIntInRange(baseNumVars[k2] * 0.7, baseNumVars[k2] * 1.4, 1, rng);
        const diff = randIntInRange(baseNumVars[relation.outputKey] * 0.7, baseNumVars[relation.outputKey] * 1.4, 1, rng);
        const v1 = v2 + diff;
        newScope[k1] = v1;
        newScope[k2] = v2;
        newScope[relation.outputKey] = diff;
        break;
      }

      case 'proportional_scale':
      default: {
        const cleanFactors = difficulty === 'Easy' ? [0.8, 1.2, 1.4, 1.5, 2] : [0.6, 0.75, 1.25, 1.5, 1.75, 2];
        const factor = pickRandom(cleanFactors, rng);

        for (const k of relation.inputKeys) {
          const base = baseNumVars[k] ?? 1;
          const scaled = Number.isInteger(base) ? Math.round(base * factor) : parseFloat((base * factor).toFixed(2));
          newScope[k] = scaled;
        }
        const baseAns = baseNumVars[relation.outputKey] ?? 0;
        newScope[relation.outputKey] = Number.isInteger(baseAns)
          ? Math.round(baseAns * factor)
          : parseFloat((baseAns * factor).toFixed(2));
        break;
      }
    }

    // Calculate Distractor Values
    const ansVal = typeof newScope[relation.outputKey] === 'number'
      ? (newScope[relation.outputKey] as number)
      : parseFloat(String(newScope[relation.outputKey]));

    const usedDistractorVals = new Set<number>([ansVal]);

    for (const dRule of relation.distractorRules) {
      let dVal: number;
      if (dRule.relationType === 'offset') {
        dVal = ansVal + dRule.param;
      } else if (dRule.relationType === 'ratio') {
        dVal = parseFloat((ansVal * dRule.param).toFixed(1));
      } else {
        dVal = ansVal + 10;
      }

      const origDistractorVal = rawFixedVars[dRule.targetKey];
      const origWasPositive = typeof origDistractorVal === 'number' ? origDistractorVal > 0 : (parseFloat(String(origDistractorVal)) > 0);
      const isDisallowedNonPositive = origWasPositive && dVal <= 0;
      if (isDisallowedNonPositive || usedDistractorVals.has(dVal)) {
        dVal = ansVal + (usedDistractorVals.size * (Math.abs(ansVal) > 50 ? 10 : 2));
      }

      usedDistractorVals.add(dVal);
      newScope[dRule.targetKey] = dVal;
    }

    // Any remaining fixedVars that weren't dynamic keep their original values
    for (const [k, v] of Object.entries(rawFixedVars)) {
      if (newScope[k] === undefined) {
        newScope[k] = v;
      }
    }

    // Check Domain Invariants
    if (!validateDomainInvariants(newScope, q.text + ' ' + (q.topic || ''))) continue;
    if (!validateConstraints(q.constraints || [], newScope)) continue;

    // Perform Interpolation with Meta-Option Guard
    const renderedOptions = (q.options || []).map((opt) =>
      isMetaOption(opt) ? opt : interpolateVariables(opt, newScope)
    );

    // Collision check
    if (!validateDistinctOptions(renderedOptions)) continue;

    const renderedText = interpolateVariables(q.text, newScope);
    const renderedExplanation = interpolateVariables(q.explanation || q.solution || '', newScope);
    const renderedHint = q.hint ? interpolateVariables(q.hint, newScope) : undefined;

    return {
      ...q,
      text: renderedText,
      options: renderedOptions,
      explanation: renderedExplanation,
      solution: renderedExplanation,
      hint: renderedHint,
      fixedVars: { ...newScope },
      isDynamic: true,
    };
  }

  // Fallback to original question if all retry attempts fail
  return q;
}

/**
 * Generates N preview variations for Test Creator
 */
export function previewVariations(q: MathQuestion, count = 3): MathQuestion[] {
  const variations: MathQuestion[] = [];
  for (let i = 0; i < count; i++) {
    variations.push(instantiateQuestion(q, { seed: 1000 + i * 4999 }));
  }
  return variations;
}
