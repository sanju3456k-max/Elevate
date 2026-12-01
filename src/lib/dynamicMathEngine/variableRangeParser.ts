import type { DifficultyLevel } from '../../types';
import { evaluateFormula } from './formulaEvaluator';

export type RangeStepMode = 'add' | 'mul' | 'div';
export type RangeFilter = 'even' | 'odd' | 'prime';

export type ParsedRangeSpec =
  | {
      kind: 'range';
      min: number;
      max: number;
      step: number;
      stepMode: RangeStepMode;
      descending?: boolean;
      filter?: RangeFilter;
      multipleOf?: number;
      minExpr?: string;
      maxExpr?: string;
      unresolvedBounds?: boolean;
    }
  | { kind: 'set'; items: (number | string)[] };

export const INLINE_VAR_DEF_REGEX = /\{(#?)([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*[:=]\s*|\s+(?=in\s*\[))([^}]+)\}|\[(#?)([a-zA-Z_][a-zA-Z0-9_]*)\s*[:=]\s*([^\]]+)\]/g;

export interface InlineVarDefMatch {
  fullMatch: string;
  silent: string;
  key: string;
  valStr: string;
}

export function extractInlineVarDefMatches(content: string): InlineVarDefMatch[] {
  const results: InlineVarDefMatch[] = [];
  if (!content || typeof content !== 'string') return results;
  INLINE_VAR_DEF_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_VAR_DEF_REGEX.exec(content)) !== null) {
    const isBrace = m[2] !== undefined;
    results.push({
      fullMatch: m[0],
      silent: isBrace ? (m[1] || '') : (m[4] || ''),
      key: (isBrace ? m[2] : m[5]).trim(),
      valStr: (isBrace ? m[3] : m[6]).trim(),
    });
  }
  return results;
}

const NUMERIC_LITERAL_REGEX = /^-?\d+(?:\.\d+)?$/;
const MAX_RANGE_CANDIDATES = 500;

function isPrimeInt(n: number): boolean {
  if (!Number.isInteger(n) || n < 2) return false;
  if (n === 2) return true;
  if (n % 2 === 0) return false;
  for (let d = 3; d * d <= n; d += 2) {
    if (n % d === 0) return false;
  }
  return true;
}

function cleanNum(val: number): number {
  if (Number.isInteger(val)) return val;
  const rounded = parseFloat(val.toFixed(4));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function resolveBoundValue(
  boundExpr: string,
  scope?: Record<string, number | string>
): { value?: number; isLiteral: boolean } {
  const trimmed = boundExpr.trim().replace(/^\((.*)\)$/, '$1').trim();
  if (NUMERIC_LITERAL_REGEX.test(trimmed)) {
    return { value: parseFloat(trimmed), isLiteral: true };
  }
  if (!scope) {
    return { isLiteral: false };
  }
  // Ensure every identifier referenced in boundExpr exists in scope
  const idents = trimmed.replace(/(['"]).*?\1/g, ' ').match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
  const builtins = new Set(['pi', 'e', 'sqrt', 'cbrt', 'pow', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'gcd', 'lcm']);
  for (const id of idents) {
    if (builtins.has(id.toLowerCase())) continue;
    const found =
      scope[id] !== undefined ||
      Object.keys(scope).some((k) => k.toLowerCase() === id.toLowerCase());
    if (!found) return { isLiteral: false };
  }
  const val = evaluateFormula(trimmed, scope);
  if (typeof val === 'number' && Number.isFinite(val)) {
    return { value: val, isLiteral: false };
  }
  return { isLiteral: false };
}

/**
 * Removes an optional "[Easy|Medium|Average|Tough|Hard]" difficulty tier prefix.
 */
export function stripDifficultyTier(rawDef: string, difficulty?: DifficultyLevel): string {
  const trimmed = rawDef.trim();
  const tierMatch = trimmed.match(/^\[(easy|medium|average|tough|hard)\]\s*(.*)$/i);
  if (!tierMatch) return trimmed;

  if (!difficulty) return tierMatch[2].trim();

  const tier = tierMatch[1].toLowerCase();
  const rest = tierMatch[2].trim();
  const currentTier = difficulty.toLowerCase();
  const isMatch =
    tier === currentTier ||
    (tier === 'average' && currentTier === 'medium') ||
    (tier === 'hard' && currentTier === 'tough');

  return isMatch ? rest : trimmed;
}

function parseSetItems(rawList: string): (number | string)[] {
  return rawList
    .split(/[,|]/)
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter((s) => s.length > 0)
    .map((item) => {
      const asNum = parseFloat(item);
      return !isNaN(asNum) && String(asNum) === item ? asNum : item;
    });
}

/**
 * Parses inline/variable range or discrete set specifications:
 * - Numeric dot/word ranges: "40..80", "40..80 step 10", "40 to 80", "40 to 80 step 10",
 *   "from 40 to 80 by 10", "between 40 and 80"
 * - Arithmetic / descending / hyphen ranges: "40 + 80 step 10", "40 - 80 step 10", "10 to 2 step -2", "2-5" (when min < max)
 * - Geometric step ranges: "2 to 64 *2", "2..64 step *2", "2 to 64 x2", "64 to 2 /2", "100..25 step /2"
 * - Filters: "2 to 20 even", "1 to 19 odd", "prime 2 to 20", "10 to 100 multiple 5"
 * - Dependent dynamic bounds: "1 to (a - 1)", "x..20", "cp + 10 to cp + 100 step 10"
 * - Discrete lists: "in [2, 3, 5, 7]", "[2, 3, 5, 7]", "2 | 3 | 5 | 7", "2, 3, 5, 7"
 */
export function parseRangeSpec(
  rawDef: string,
  difficulty?: DifficultyLevel,
  scope?: Record<string, number | string>
): ParsedRangeSpec | null {
  if (!rawDef || typeof rawDef !== 'string') return null;
  let def = stripDifficultyTier(rawDef, difficulty);
  if (!def) return null;

  // 1. Set syntaxes: "in [...]", "[...]", "a | b | c", or simple comma-separated lists "2, 3, 5, 7"
  const inSetMatch = def.match(/^in\s*\[(.*)\]$/i);
  if (inSetMatch) {
    const items = parseSetItems(inSetMatch[1]);
    return items.length > 0 ? { kind: 'set', items } : null;
  }

  const bracketListMatch = def.match(/^\[(.*)\]$/);
  if (bracketListMatch && (bracketListMatch[1].includes(',') || bracketListMatch[1].includes('|'))) {
    const items = parseSetItems(bracketListMatch[1]);
    return items.length > 0 ? { kind: 'set', items } : null;
  }

  if (def.includes('|') && !def.includes('||')) {
    const items = def
      .split('|')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter((s) => s.length > 0)
      .map((item) => {
        const asNum = parseFloat(item);
        return !isNaN(asNum) && String(asNum) === item ? asNum : item;
      });
    if (items.length >= 2) return { kind: 'set', items };
  }

  if (def.includes(',') && !def.includes('(') && !def.includes('..') && !/\bto\b/i.test(def)) {
    const items = parseSetItems(def);
    if (items.length >= 2) return { kind: 'set', items };
  }

  // Function-style range shorthand: range(min, max[, step]), rand(min, max), random(min, max)
  const fnRangeMatch = def.match(/^(?:range|rand|random)\s*\(\s*(.+)\s*\)$/i);
  if (fnRangeMatch) {
    const parts = fnRangeMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      def = parts.length >= 3 ? `${parts[0]}..${parts[1]} step ${parts[2]}` : `${parts[0]}..${parts[1]}`;
    }
  }

  // 2. Strip optional leading filter/prefix ("prime 2 to 20", "from 40 to 80", "between 40 and 80")
  let filter: RangeFilter | undefined;
  let multipleOf: number | undefined;
  let hadBetween = false;

  const leadPrimeMatch = def.match(/^prime\s+(.+)$/i);
  if (leadPrimeMatch) {
    filter = 'prime';
    def = leadPrimeMatch[1].trim();
  }

  if (/^from\s+/i.test(def)) {
    def = def.replace(/^from\s+/i, '').trim();
  } else if (/^between\s+/i.test(def)) {
    hadBetween = true;
    def = def.replace(/^between\s+/i, '').trim();
  }

  // Extract trailing filters ("even", "odd", "prime", "multiple 5", "divisible by 5")
  const trailingFilterMatch = def.match(/\s+(even|odd|prime)$/i);
  if (trailingFilterMatch) {
    filter = trailingFilterMatch[1].toLowerCase() as RangeFilter;
    def = def.slice(0, trailingFilterMatch.index).trim();
  }

  const multipleMatch = def.match(/\s+(?:multiple(?:\s+of)?|divisible\s+by)\s+(\d+(?:\.\d+)?)$/i);
  if (multipleMatch) {
    const parsedMult = parseFloat(multipleMatch[1]);
    if (parsedMult > 0) multipleOf = parsedMult;
    def = def.slice(0, multipleMatch.index).trim();
  }

  // 3. Extract step clause (standard step/by/with step, geometric *2 / x2 / /2)
  let stepMode: RangeStepMode = 'add';
  let stepVal: number | undefined;
  let hasExplicitStep = false;

  // Pattern A: explicit "step *2", "step /2", "step x2", "step -2", "by 10", "with step 5"
  const explicitStepMatch = def.match(
    /\s+(?:with\s+step|step|by)\s*(\*|\/|x)?\s*(-?\d+(?:\.\d+)?)$/i
  );
  if (explicitStepMatch) {
    hasExplicitStep = true;
    const modePrefix = (explicitStepMatch[1] || '').toLowerCase();
    const rawStep = parseFloat(explicitStepMatch[2]);
    if (modePrefix === '*' || modePrefix === 'x') {
      stepMode = 'mul';
      stepVal = Math.abs(rawStep);
    } else if (modePrefix === '/') {
      stepMode = 'div';
      stepVal = Math.abs(rawStep);
    } else {
      stepMode = 'add';
      stepVal = rawStep;
    }
    def = def.slice(0, explicitStepMatch.index).trim();
  } else {
    // Pattern B: compact geometric suffix "2 to 64 *2", "2 to 64 x2", "64 to 2 /2"
    const compactGeoMatch = def.match(/\s+(?:(\*|\/)\s*(\d+(?:\.\d+)?)|x(\d+(?:\.\d+)?))$/i);
    if (compactGeoMatch) {
      hasExplicitStep = true;
      if (compactGeoMatch[1] === '/') {
        stepMode = 'div';
        stepVal = parseFloat(compactGeoMatch[2]);
      } else {
        stepMode = 'mul';
        stepVal = parseFloat(compactGeoMatch[2] || compactGeoMatch[3]);
      }
      def = def.slice(0, compactGeoMatch.index).trim();
    }
  }

  // 4. Split range endpoints cleanly across supported range operators
  let leftExpr = '';
  let rightExpr = '';
  let matchedSep = false;

  const dotIdx = def.indexOf('..');
  if (dotIdx > 0) {
    leftExpr = def.slice(0, dotIdx).trim();
    rightExpr = def.slice(dotIdx + 2).trim();
    matchedSep = true;
  } else {
    const wordSepMatch = hadBetween
      ? def.match(/^(.+?)\s+(?:\band\b|\bto\b)\s+(.+)$/i)
      : def.match(/^(.+?)\s+\bto\b\s+(.+)$/i);
    if (wordSepMatch) {
      leftExpr = wordSepMatch[1].trim();
      rightExpr = wordSepMatch[2].trim();
      matchedSep = true;
    } else if (hasExplicitStep) {
      // Allow + or - separator when explicit step is provided (e.g. "40 + 80 step 10")
      const arithRangeMatch = def.match(/^(-?\d+(?:\.\d+)?)\s*(?:\+|-)\s*(-?\d+(?:\.\d+)?)$/);
      if (arithRangeMatch) {
        leftExpr = arithRangeMatch[1].trim();
        rightExpr = arithRangeMatch[2].trim();
        matchedSep = true;
      }
    } else {
      // Hyphen shorthand "{t: 2-5}" ONLY when both bounds are plain numbers and min < max
      const hyphenMatch = def.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/);
      if (hyphenMatch) {
        const a = parseFloat(hyphenMatch[1]);
        const b = parseFloat(hyphenMatch[2]);
        if (Number.isFinite(a) && Number.isFinite(b) && a < b) {
          leftExpr = hyphenMatch[1].trim();
          rightExpr = hyphenMatch[2].trim();
          matchedSep = true;
        }
      }
    }
  }

  if (!matchedSep || !leftExpr || !rightExpr) return null;

  // Require at least one endpoint to look numeric or formula-bound (avoid accidental English phrases like "a to b")
  const hasDigitOrParens = (s: string) => /\d|\(|\+|-|\*|\//.test(s);
  const leftRes = resolveBoundValue(leftExpr, scope);
  const rightRes = resolveBoundValue(rightExpr, scope);

  if (leftRes.value === undefined || rightRes.value === undefined) {
    // Wait — if bounds reference dependent variables and scope isn't loaded yet, return a deferred spec
    if ((hasDigitOrParens(leftExpr) || hasDigitOrParens(rightExpr)) && (!leftRes.isLiteral || !rightRes.isLiteral)) {
      return {
        kind: 'range',
        min: 0,
        max: 0,
        step: stepVal ?? 1,
        stepMode,
        filter,
        multipleOf,
        minExpr: leftExpr,
        maxExpr: rightExpr,
        unresolvedBounds: true,
      };
    }
    return null;
  }

  const rawA = leftRes.value;
  const rawB = rightRes.value;
  const descending = rawA > rawB || (stepVal !== undefined && stepVal < 0);
  const min = Math.min(rawA, rawB);
  const max = Math.max(rawA, rawB);

  let step: number;
  if (stepMode === 'mul' || stepMode === 'div') {
    step = stepVal && stepVal > 1 ? stepVal : 2;
  } else {
    const absExplicit = stepVal !== undefined ? Math.abs(stepVal) : undefined;
    const defaultStep =
      filter === 'even' || filter === 'odd'
        ? 2
        : Number.isInteger(min) && Number.isInteger(max)
          ? 1
          : 0.1;
    step = absExplicit && Number.isFinite(absExplicit) && absExplicit > 0 ? absExplicit : defaultStep;
  }

  return {
    kind: 'range',
    min,
    max,
    step,
    stepMode,
    descending,
    filter,
    multipleOf,
    ...(leftRes.isLiteral ? {} : { minExpr: leftExpr }),
    ...(rightRes.isLiteral ? {} : { maxExpr: rightExpr }),
  };
}

/**
 * Generates the discrete valid candidate values from a ParsedRangeSpec.
 * Used identically by both random sampling and deterministic Live Preview.
 */
export function generateRangeCandidates(spec: ParsedRangeSpec): (number | string)[] {
  if (spec.kind === 'set') return spec.items;
  if (spec.unresolvedBounds) return [];

  const candidates: number[] = [];

  if (spec.stepMode === 'mul') {
    const factor = spec.step > 1 ? spec.step : 2;
    const start = spec.min > 0 ? spec.min : 1;
    let cur = start;
    let guard = 0;
    while (cur <= spec.max + 1e-9 && guard < MAX_RANGE_CANDIDATES) {
      candidates.push(cleanNum(cur));
      cur *= factor;
      guard++;
    }
  } else if (spec.stepMode === 'div') {
    const divisor = spec.step > 1 ? spec.step : 2;
    let cur = spec.max;
    const floorBound = Math.max(spec.min, 1e-6);
    let guard = 0;
    while (cur >= floorBound - 1e-9 && guard < MAX_RANGE_CANDIDATES) {
      candidates.push(cleanNum(cur));
      cur /= divisor;
      guard++;
    }
    if (!spec.descending) {
      candidates.reverse();
    }
  } else {
    // Arithmetic progression: support optional alignment for parity filters
    let start = spec.min;
    if (spec.filter === 'even' && Number.isInteger(start) && Math.abs(start % 2) === 1) {
      start += 1;
    } else if (spec.filter === 'odd' && Number.isInteger(start) && start % 2 === 0) {
      start += 1;
    }

    const totalSteps = Math.min(
      MAX_RANGE_CANDIDATES - 1,
      Math.max(0, Math.floor((spec.max - start + 1e-9) / spec.step))
    );
    for (let i = 0; i <= totalSteps; i++) {
      candidates.push(cleanNum(start + i * spec.step));
    }
    if (spec.descending) {
      candidates.reverse();
    }
  }

  let filtered = candidates;
  if (spec.filter === 'even') {
    filtered = filtered.filter((n) => Number.isInteger(n) && n % 2 === 0);
  } else if (spec.filter === 'odd') {
    filtered = filtered.filter((n) => Number.isInteger(n) && Math.abs(n % 2) === 1);
  } else if (spec.filter === 'prime') {
    filtered = filtered.filter(isPrimeInt);
  }

  if (spec.multipleOf && spec.multipleOf > 0) {
    const mult = spec.multipleOf;
    filtered = filtered.filter((n) => Math.abs(n % mult) < 1e-6);
  }

  return filtered.length > 0 ? filtered : candidates;
}

/**
 * Returns true if the value string represents a dynamic range or discrete set.
 */
export function isRangeOrSetSpec(val: unknown): boolean {
  return typeof val === 'string' && parseRangeSpec(val) !== null;
}

/**
 * Returns true if the value string is a dynamic range, set, or formula expression
 * (as opposed to a concrete single number like 60 or 2.5).
 */
export function isFormulaOrRangeSpec(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (NUMERIC_LITERAL_REGEX.test(trimmed)) return false;
  if (parseRangeSpec(trimmed) !== null) return true;
  return /[\+\-\*\/\%\^\(\)\?\:]|\b(?:fraction|frac|gcd|lcm|sqrt|cbrt|pow|mod|abs|sign|hypot|round|floor|ceil|min|max|factorial|fact|ncr|npr|ln|log|log10|exp|sind?|cosd?|tand?|sinr|cosr|tanr)\s*\(/i.test(
    trimmed
  );
}

/**
 * Computes a deterministic, step-aligned concrete value from a range or set spec
 * for Live Preview / Paper Preview when no explicit fixed scalar is specified.
 */
export function getDeterministicDefaultFromSpec(
  rawDef: string,
  scope?: Record<string, number | string>
): number | string | null {
  const parsed = parseRangeSpec(rawDef, undefined, scope);
  if (!parsed || (parsed.kind === 'range' && parsed.unresolvedBounds)) return null;

  const candidates = generateRangeCandidates(parsed);
  if (candidates.length === 0) return null;

  const midIdx = Math.floor((candidates.length - 1) / 2);
  return candidates[midIdx] ?? candidates[0];
}

/**
 * Scans template fields for inline definitions like `{s: 40 to 80 step 10}`, `{#k = 1..4}`, or `{u = 20}`.
 */
export function scanInlineVarDefinitions(fields: (string | undefined)[]): {
  formulaVars: Record<string, string>;
  scalarVars: Record<string, number | string>;
  inlineRangeKeys: Set<string>;
} {
  const formulaVars: Record<string, string> = {};
  const scalarVars: Record<string, number | string> = {};
  const inlineRangeKeys = new Set<string>();

  for (const field of fields) {
    if (typeof field !== 'string' || !field) continue;
    for (const { key, valStr } of extractInlineVarDefMatches(field)) {
      if (!valStr) continue;

      if (isRangeOrSetSpec(valStr) || isFormulaOrRangeSpec(valStr)) {
        formulaVars[key] = valStr;
        inlineRangeKeys.add(key);
      } else {
        const num = parseFloat(valStr);
        scalarVars[key] = !isNaN(num) && String(num) === valStr ? num : valStr;
      }
    }
  }

  return { formulaVars, scalarVars, inlineRangeKeys };
}
