import { evaluateFormula, formatFraction, gcd, lcm } from '../src/lib/dynamicMathEngine/formulaEvaluator';
import { isMetaOption, validateDistinctOptions, validateConstraints, validateDomainInvariants } from '../src/lib/dynamicMathEngine/domainValidators';
import { isQuestionDynamicEligible, instantiateQuestion } from '../src/lib/dynamicMathEngine/localMathEngine';
import { parseQuestionFromText, formatQuestionToText } from '../src/utils/testFormatConverter';
import type { MathQuestion } from '../src/types';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  } else {
    console.log(`✅ ${msg}`);
  }
}

console.log('--- 1. Testing Formula Evaluator ---');
assert(gcd(12, 18) === 6, 'gcd(12, 18) is 6');
assert(lcm(4, 6) === 12, 'lcm(4, 6) is 12');
assert(formatFraction(2, 6) === '1/3', 'fraction(2, 6) reduces to "1/3"');
assert(formatFraction(0, 6) === '0', 'fraction(0, 6) is "0"');
assert(formatFraction(6, 6) === '1', 'fraction(6, 6) is "1"');
assert(evaluateFormula('40 * 2.5') === 100, '40 * 2.5 is 100');
assert(evaluateFormula('fraction(5 - 1, 6)') === '2/3', 'fraction(5-1, 6) is "2/3"');
assert(evaluateFormula('t > 2 ? t - 1 : t + 3', { t: 4 }) === 3, 'ternary evaluation');

console.log('\n--- 2. Testing Static Invariant Protection (Die Probability Question) ---');
const dieStaticText = `
Question 1:
What is the probability of getting a number greater than 7 in a single throw of a die?
A) 0
B) 1
C) 2
D) 3
Answer: A
Explanation: A die has outcomes 1 to 6. Getting a number greater than 7 is an impossible event, so P(E) = 0.
Type: Static
`;
const staticQ = parseQuestionFromText(dieStaticText);
assert(staticQ.isStatic === true, 'Parsed question is marked isStatic === true');
assert(!isQuestionDynamicEligible(staticQ), 'Static question is NOT dynamic eligible');

const instantiatedStatic = instantiateQuestion(staticQ, { seed: 12345 });
assert(instantiatedStatic.text === staticQ.text, 'Static question text is 100% UNTOUCHED');
assert(instantiatedStatic.options[0] === '0', 'Option A remains 0');
assert(instantiatedStatic.options[1] === '1', 'Option B remains 1');
assert(instantiatedStatic.options[2] === '2', 'Option C remains 2');
assert(instantiatedStatic.options[3] === '3', 'Option D remains 3');

console.log('\n--- 3. Testing Dynamic Formula Question with Explicit Ranges & Fractions ---');
const dieDynamicText = `
Question 2:
What is the probability of getting a number greater than {k} in a single throw of an unbiased 6-sided die?
A) {ans_frac}
B) {dist1_frac}
C) {dist2_frac}
D) {dist3_frac}
Answer: A
Explanation: Sample space S = {1, 2, 3, 4, 5, 6}. Favorable count is {fav}. Thus P = {ans_frac}.
Type: Dynamic
Vars:
  k = 1..5 step 1;
  fav = 6 - k;
  ans_frac = fraction(fav, 6);
  dist1_frac = fraction(k, 6);
  dist2_frac = fraction(fav + 1, 6);
  dist3_frac = fraction(1, 6);
Constraints:
  fav >= 1 && fav <= 5
`;
const dynamicQ = parseQuestionFromText(dieDynamicText);
assert(dynamicQ.isDynamic === true, 'Parsed question is marked isDynamic === true');
assert(dynamicQ.formulaVars !== undefined, 'formulaVars is populated');
assert(dynamicQ.constraints !== undefined && dynamicQ.constraints.length > 0, 'constraints are populated');

// Instantiate 5 variations
for (let i = 0; i < 5; i++) {
  const instance = instantiateQuestion(dynamicQ, { seed: 5000 + i * 31 });
  assert(validateDistinctOptions(instance.options), `Instance ${i + 1} has strictly distinct options: ${instance.options.join(', ')}`);
  assert(!instance.text.includes('{k}'), `Instance ${i + 1} interpolated placeholder {k}: ${instance.text}`);
  assert(!instance.options[0].includes('{ans_frac}'), `Instance ${i + 1} option A is valid fraction: ${instance.options[0]}`);
  assert(instance.explanation?.includes(instance.options[0]), `Instance ${i + 1} explanation stays in sync with answer!`);
}

console.log('\n--- 4. Testing Collision Guard & Meta-Option Preservation ---');
assert(validateDistinctOptions(['2', '4', '6', '8']) === true, 'Distinct options pass');
assert(validateDistinctOptions(['2', '4', '4', '8']) === false, 'Duplicate options are rejected');

assert(isMetaOption('None of the above') === true, '"None of the above" detected as meta-option');
assert(isMetaOption('Both A and B') === true, '"Both A and B" detected as meta-option');
assert(isMetaOption('140 km/h') === false, 'Standard math option is NOT a meta-option');

console.log('\n--- 5. Testing Format Converter Serialization & Roundtrip ---');
const formatted = formatQuestionToText(dynamicQ, 0);
assert(formatted.includes('Type: Dynamic'), 'Formatted text includes Type: Dynamic');
assert(formatted.includes('Vars:'), 'Formatted text includes Vars:');
assert(formatted.includes('Constraints:'), 'Formatted text includes Constraints:');

const reParsed = parseQuestionFromText(formatted);
assert(reParsed.isDynamic === true, 'Re-parsed question preserves isDynamic');
assert(Object.keys(reParsed.formulaVars || {}).length > 0, 'Re-parsed question preserves formulaVars');

console.log('\n--- 6. Testing Ultra-Compact Inline Format (Minimalist Zero-Vars Code) ---');
const ultraCompactText = `
Question 3:
A train travels at {s = 40..80 step 10} km/h for {t = 2..5} hours. Find the distance.
A) {s * t} km
B) {s * t + 20} km
C) {s * t - 20} km
D) {s * t + 40} km
Correct: A
Explanation: Distance = {s} × {t} = {s * t} km.
`;
const compactQ = parseQuestionFromText(ultraCompactText);
assert(compactQ.isDynamic === true, 'Ultra-compact question is automatically marked isDynamic');
const compactInst = instantiateQuestion(compactQ, { seed: 999 });
assert(validateDistinctOptions(compactInst.options), `Ultra-compact options are distinct: ${compactInst.options.join(', ')}`);
assert(!compactInst.text.includes('{s'), `Ultra-compact text interpolated speed: ${compactInst.text}`);
assert(!compactInst.options[0].includes('{'), `Option A evaluated math formula {s * t}: ${compactInst.options[0]}`);
assert(compactInst.explanation?.includes(compactInst.options[0]), 'Explanation matches the evaluated answer exactly!');

console.log('\n🎉 ALL MATHEMATICAL REMEDIAL ENGINE VERIFICATIONS PASSED!\n');
