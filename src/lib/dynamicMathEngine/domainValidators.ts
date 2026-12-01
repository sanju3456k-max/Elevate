import { evaluateFormula } from './formulaEvaluator';

/**
 * Checks if an option is a sticky meta-option that should not be mutated or shuffled.
 * Examples: "None of the above", "None of these", "All of the above", "Both A and B".
 */
export function isMetaOption(optionText: string): boolean {
  if (!optionText) return false;
  const clean = optionText.trim().toLowerCase();
  return (
    clean.includes('none of the above') ||
    clean.includes('none of these') ||
    clean.includes('all of the above') ||
    clean.includes('all of these') ||
    /both\s+[a-d]\s+and\s+[a-d]/i.test(clean) ||
    /both\s+\([a-d]\)\s+and\s+\([a-d]\)/i.test(clean) ||
    clean === 'cannot be determined' ||
    clean === 'data insufficient'
  );
}

/**
 * Validates that all options in a question are strictly unique to prevent distractor collisions.
 * (e.g. A=4, B=4 is rejected).
 */
export function validateDistinctOptions(options: string[]): boolean {
  if (!options || options.length <= 1) return true;
  const normalized = options.map((opt) => opt.trim().toLowerCase());
  return new Set(normalized).size === normalized.length;
}

/**
 * Evaluates a list of string constraints against the generated scope.
 * If any constraint evaluates to false or 0, returns false.
 */
export function validateConstraints(
  constraints: string[],
  scope: Record<string, number | string>
): boolean {
  if (!constraints || constraints.length === 0) return true;

  for (const c of constraints) {
    if (!c || !c.trim()) continue;
    const result = evaluateFormula(c, scope);
    if (!result) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether an explicitly authored formula/range string allows values <= 0
 * (e.g., "-3 to 3" or "0..5").
 */
function explicitSpecAllowsNonPositive(rawSpec?: string): boolean {
  if (!rawSpec || typeof rawSpec !== 'string') return false;
  const nums = rawSpec.match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length === 0) return false;
  return nums.some((n) => parseFloat(n) <= 0);
}

/**
 * Validates physical and mathematical invariant bounds.
 * Prevents impossible realities like negative time, zero distances, or invalid probabilities,
 * while respecting explicitly authored ranges whose lower bound is <= 0.
 */
export function validateDomainInvariants(
  scope: Record<string, number | string>,
  topicOrText: string = '',
  formulaVars?: Record<string, string>
): boolean {
  const lowerContext = topicOrText.toLowerCase();
  const isProbability =
    lowerContext.includes('probability') ||
    lowerContext.includes('die') ||
    lowerContext.includes('coin') ||
    lowerContext.includes('cards');

  for (const [key, val] of Object.entries(scope)) {
    const lowerKey = key.toLowerCase();
    const num = typeof val === 'number' ? val : parseFloat(String(val));

    // 1. Physical non-negative quantities (unless explicit authored range includes <= 0)
    const isPhysicalQuantity =
      /^(t|time|s|speed|d|dist|distance|r|radius|len|length|width|breadth|height|h|age|workers?|days?|items?|principal|p)$/i.test(
        lowerKey
      );

    if (isPhysicalQuantity && !isNaN(num)) {
      const explicitDef = formulaVars?.[key];
      if (!explicitSpecAllowsNonPositive(explicitDef) && num <= 0) {
        return false; // Must be strictly positive
      }
    }

    // 2. Probability bounds: 0 <= P <= 1
    if (isProbability && /^(ans|p|prob|probability|result|output)$/i.test(lowerKey)) {
      if (typeof val === 'string' && val.includes('/')) {
        const parts = val.split('/');
        const n = parseFloat(parts[0]);
        const d = parseFloat(parts[1]);
        if (isNaN(n) || isNaN(d) || d <= 0 || n < 0 || n > d) {
          return false;
        }
      } else if (!isNaN(num)) {
        if (num < 0 || num > 1) {
          return false;
        }
      }
    }
  }

  // 3. Triangle Inequality check if keys a, b, c exist
  if (
    scope.a !== undefined &&
    scope.b !== undefined &&
    scope.c !== undefined &&
    lowerContext.includes('triangle')
  ) {
    const a = Number(scope.a);
    const b = Number(scope.b);
    const c = Number(scope.c);
    if (!isNaN(a) && !isNaN(b) && !isNaN(c)) {
      if (!(a + b > c && b + c > a && c + a > b)) {
        return false;
      }
    }
  }

  return true;
}
