import { evaluateFormula, formatFraction, gcd, lcm } from '../src/lib/dynamicMathEngine/formulaEvaluator';
import { isMetaOption, validateDistinctOptions, validateConstraints, validateDomainInvariants } from '../src/lib/dynamicMathEngine/domainValidators';
import { isQuestionDynamicEligible, instantiateQuestion, interpolateQuestionWithFixedVars } from '../src/lib/dynamicMathEngine/localMathEngine';
import { parseRangeSpec, generateRangeCandidates } from '../src/lib/dynamicMathEngine/variableRangeParser';
import { validateQuestionEngineCompatibility, buildCanonicalAiAuthoringPrompt } from '../src/lib/dynamicMathEngine/engineContract';
import { parseQuestionFromText, formatQuestionToText, SAMPLE_DYNAMIC_TEST_QUESTIONS } from '../src/utils/testFormatConverter';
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

console.log('\n--- 5. Testing Format Converter Serialization & Pattern-Based Roundtrip ---');
const formatted = formatQuestionToText(dynamicQ, 0);
assert(!formatted.includes('Type: Dynamic') && !formatted.includes('Type: Static'), 'Formatted text omits redundant Type: Dynamic / Type: Static boilerplate');
assert(formatted.includes('Vars:'), 'Formatted text includes Vars: for legacy standalone formulaVars');
assert(formatted.includes('Constraints:'), 'Formatted text includes Constraints:');

const reParsed = parseQuestionFromText(formatted);
assert(reParsed.isDynamic === true, 'Re-parsed question automatically infers isDynamic from pattern');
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

console.log('\n--- 7. Testing TestEditor Live Preview, `to` / `+ step` Syntax & Auto Static/Dynamic ---');
// 7a. Pattern auto-detects static without Type: Static and protects LaTeX
const staticLatexQ = parseQuestionFromText(`
Question 1:
If $S = \\{1, 2, 3\\}$, evaluate $\\frac{a+b}{2}$ when $a=2, b=4$.
A) 3
B) 2
C) 4
D) 1
Correct: A
Explanation: $\\frac{2+4}{2} = 3$.
`);
assert(staticLatexQ.isStatic === true && staticLatexQ.isDynamic === false, 'No-Type static LaTeX question auto-detected as Static');
const staticLatexPreview = interpolateQuestionWithFixedVars(staticLatexQ);
assert(staticLatexPreview.text.includes('\\frac{a+b}{2}'), 'Static LaTeX braces are never corrupted into NaN');
assert(!formatQuestionToText(staticLatexQ, 0).includes('Type:'), 'Static formatted text omits Type: Static');

// 7b. Natural "to" range & default step=1 with NO Vars: block
const toSyntaxQ = parseQuestionFromText(`
Question 2:
A train travels at {s: 40 to 80 step 10} km/h for {t: 2 to 5} hours. What is the distance?
A: {s * t} km
B: {s * t + 20} km
C: {s * t - 20} km
D: {s * t + 40} km
Correct: A
Explanation: Distance = {s} × {t} = {s * t} km.
`);
assert(toSyntaxQ.isDynamic === true, '`to` syntax question auto-detected as Dynamic without Type: Dynamic');
assert(toSyntaxQ.text.includes('{s: 40 to 80 step 10}') && toSyntaxQ.text.includes('{t: 2 to 5}'), 'Ranges preserved inline inside Question text');
const toFormatted = formatQuestionToText(toSyntaxQ, 1);
assert(!toFormatted.includes('Vars:'), 'No Vars: block emitted when no concrete fixedVars specified');
assert(!toFormatted.includes('Type:'), 'No Type: Dynamic line emitted');
const toPreview = interpolateQuestionWithFixedVars(toSyntaxQ);
assert(!toPreview.text.includes('to') || !toPreview.text.includes('step 10'), `Preview replaced range cleanly: ${toPreview.text}`);
assert(!toPreview.options.some((o) => o.includes('NaN')), `Preview options have zero NaN: ${toPreview.options.join(', ')}`);

// 7c. "+ step" range pattern ({s: 40 + 80 step 10})
const plusStepQ = parseQuestionFromText(`
Question 3:
A train travels at {s: 40 + 80 step 10} km/h for {t: 2 to 5} hours.
A: {s * t} km
B: {s * t + 20} km
C: {s * t - 20} km
D: {s * t + 40} km
Correct: A
`);
const plusPreview = interpolateQuestionWithFixedVars(plusStepQ);
assert(!plusPreview.text.includes('+') && !plusPreview.text.includes('step'), `Plus-step preview interpolated cleanly: ${plusPreview.text}`);
assert(!plusPreview.options[0].includes('NaN'), `Plus-step option evaluated cleanly: ${plusPreview.options[0]}`);
const plusInst = instantiateQuestion(plusStepQ, { seed: 42 });
assert(!plusInst.text.includes('step'), `Plus-step instantiated cleanly: ${plusInst.text}`);

// 7d. Inline range in Question + unique concrete values in Vars:
const withConcreteVarsQ = parseQuestionFromText(`
Q2
Question: A train travels at {s: 40 to 80 step 10} km/h for {t: 2 to 5} hours.
A: {s * t} km
B: {s * t + 20} km
C: {s * t - 20} km
D: {s * t + 40} km
Correct: A
Vars:
  s: 60
  t: 3
`);
const withVarsFormatted = formatQuestionToText(withConcreteVarsQ, 1);
assert(withVarsFormatted.includes('  s: 60') && withVarsFormatted.includes('  t: 3'), 'Vars: prints concrete current values');
assert(!withVarsFormatted.includes('  s: 40 to 80'), 'Vars: NEVER duplicates range strings');
const concretePreview = interpolateQuestionWithFixedVars(withConcreteVarsQ);
assert(concretePreview.text.includes('60 km/h') && concretePreview.text.includes('3 hours'), `Preview uses concrete Vars: ${concretePreview.text}`);
assert(concretePreview.options[0] === '180 km', `Preview evaluates 60 * 3 = 180 km (got ${concretePreview.options[0]})`);

// 7e. Default SAMPLE_DYNAMIC_TEST_QUESTIONS preview & dynamic check
for (const sampleQ of SAMPLE_DYNAMIC_TEST_QUESTIONS) {
  const samplePreview = interpolateQuestionWithFixedVars(sampleQ);
  assert(!samplePreview.text.includes('step') && !samplePreview.text.includes('..'), `Sample ${sampleQ.id} preview text clean: ${samplePreview.text}`);
  assert(!samplePreview.options.some((o) => o.includes('NaN') || o.includes('{')), `Sample ${sampleQ.id} options clean: ${samplePreview.options.join(', ')}`);
  const diags = validateQuestionEngineCompatibility(sampleQ, samplePreview);
  assert(diags.length === 0, `Sample ${sampleQ.id} passes engine compatibility check with 0 warnings`);
}

console.log('\n--- 8. Testing Extended Range Grammar, STEM Functions, Silent #var & Engine Contract ---');
// 8a. Q4 silent {#k = 1..4} renders cleanly without trailing 2
const q4Preview = interpolateQuestionWithFixedVars(SAMPLE_DYNAMIC_TEST_QUESTIONS[3]);
assert(q4Preview.text.endsWith('lengths 6 cm and 8 cm. What is the length of the hypotenuse?'), `Q4 silent {#k = 1..4} stripped cleanly: ${q4Preview.text}`);

// 8b. Geometric multiply/divide, filters, negative step, hyphen, list shorthands
const mulCands = generateRangeCandidates(parseRangeSpec('2 to 64 *2')!);
assert(JSON.stringify(mulCands) === JSON.stringify([2, 4, 8, 16, 32, 64]), `Geometric *2 candidates match: ${mulCands}`);

const divCands = generateRangeCandidates(parseRangeSpec('64 to 4 /2')!);
assert(JSON.stringify(divCands) === JSON.stringify([64, 32, 16, 8, 4]), `Geometric /2 descending candidates match: ${divCands}`);

const descCands = generateRangeCandidates(parseRangeSpec('10 to 2 step -2')!);
assert(JSON.stringify(descCands) === JSON.stringify([10, 8, 6, 4, 2]), `Descending step -2 candidates match: ${descCands}`);

const evenCands = generateRangeCandidates(parseRangeSpec('1 to 8 even')!);
assert(JSON.stringify(evenCands) === JSON.stringify([2, 4, 6, 8]), `Even filter candidates match: ${evenCands}`);

const primeCands = generateRangeCandidates(parseRangeSpec('prime 2 to 15')!);
assert(JSON.stringify(primeCands) === JSON.stringify([2, 3, 5, 7, 11, 13]), `Prime filter candidates match: ${primeCands}`);

const multCands = generateRangeCandidates(parseRangeSpec('1 to 25 multiple 5')!);
assert(JSON.stringify(multCands) === JSON.stringify([5, 10, 15, 20, 25]), `Multiple 5 candidates match: ${multCands}`);

const pipeSet = generateRangeCandidates(parseRangeSpec('2 | 4 | 8 | 16')!);
assert(JSON.stringify(pipeSet) === JSON.stringify([2, 4, 8, 16]), `Pipe list matches: ${pipeSet}`);

const bracketSet = generateRangeCandidates(parseRangeSpec('[3, 5, 7]')!);
assert(JSON.stringify(bracketSet) === JSON.stringify([3, 5, 7]), `Bracket list without 'in' matches: ${bracketSet}`);

const hyphenRange = generateRangeCandidates(parseRangeSpec('2-5')!);
assert(JSON.stringify(hyphenRange) === JSON.stringify([2, 3, 4, 5]), `Hyphen 2-5 (min < max) matches range: ${hyphenRange}`);
assert(evaluateFormula('40 - 10') === 30, '40 - 10 stays subtraction 30');

// 8c. Dependent dynamic bounds ({a: 6 to 10} and {b: 1 to (a - 1)})
const depQ = parseQuestionFromText(`
Q1
Question: Given {a: 6 to 10} and {b: 1 to (a - 1)}, find a - b.
A: {a - b}
B: {a + b}
C: {a * b}
D: {b - a}
Correct: A
`);
const depPreview = interpolateQuestionWithFixedVars(depQ);
assert(!depPreview.text.includes('to') && !depPreview.options[0].includes('NaN'), `Dependent range preview clean: ${depPreview.text} -> ${depPreview.options[0]}`);
const depInst = instantiateQuestion(depQ, { seed: 777 });
assert(validateDistinctOptions(depInst.options), `Dependent range instantiation distinct: ${depInst.options.join(', ')}`);

// 8d. Extended formulaEvaluator math functions
assert(evaluateFormula('pow(2, 5)') === 32, 'pow(2, 5) = 32');
assert(evaluateFormula('cbrt(27)') === 3, 'cbrt(27) = 3');
assert(evaluateFormula('hypot(3, 4)') === 5, 'hypot(3, 4) = 5');
assert(evaluateFormula('factorial(5)') === 120, 'factorial(5) = 120');
assert(evaluateFormula('nCr(5, 2)') === 10, 'nCr(5, 2) = 10');
assert(evaluateFormula('nPr(5, 2)') === 20, 'nPr(5, 2) = 20');
assert(evaluateFormula('sin(30)') === 0.5, 'sin(30 deg) = 0.5');
assert(evaluateFormula('cos(60)') === 0.5, 'cos(60 deg) = 0.5');
assert(evaluateFormula('tan(45)') === 1, 'tan(45 deg) = 1');
assert(evaluateFormula('log10(1000)') === 3, 'log10(1000) = 3');

// 8e. Explicit non-positive bounds allowed by validateDomainInvariants
assert(validateDomainInvariants({ p: -2 }, 'roots p', { p: '-3 to 3' }) === true, 'Explicit negative/zero bound in formulaVars is respected');

// 8f. Engine Compatibility Diagnostics & Canonical Prompt check
const brokenQ = parseQuestionFromText(`
Q1
Question: Find integral for {x: 40 til 80}.
A: {integrate(x)}
B: {y + 1}
C: {y + 1}
D: 10
Correct: A
`);
const brokenDiags = validateQuestionEngineCompatibility(brokenQ, interpolateQuestionWithFixedVars(brokenQ));
assert(brokenDiags.some((d) => d.code === 'UNRECOGNIZED_RANGE'), 'Detects unrecognized range syntax');
assert(brokenDiags.some((d) => d.code === 'UNSUPPORTED_FUNCTION'), 'Detects unsupported function integrate()');
const masterPrompt = buildCanonicalAiAuthoringPrompt('txt', 'both', 'Quadratic Equations');
assert(masterPrompt.includes('SIMPLE STATIC VERSION') && masterPrompt.includes('DYNAMIC VERSION'), 'Master prompt explicitly distinguishes Static vs Dynamic versions');
assert(masterPrompt.includes('Quadratic Equations'), 'Master prompt incorporates custom target topic');
assert(masterPrompt.includes('fraction(num, den)'), 'Master prompt includes supported functions');

const staticPrompt = buildCanonicalAiAuthoringPrompt('txt', 'static');
assert(staticPrompt.includes('Ignore Variables Completely') && !staticPrompt.includes('{s: 40 to 80'), 'Static-only prompt omits dynamic variables completely');

const dynamicPrompt = buildCanonicalAiAuthoringPrompt('txt', 'dynamic');
assert(dynamicPrompt.includes('{s: 40 to 80 step 10}') && dynamicPrompt.includes('{#k = 1..4}'), 'Dynamic-only prompt teaches inline ranges & silent declarations');

console.log('\n🎉 ALL MATHEMATICAL REMEDIAL ENGINE VERIFICATIONS PASSED!\n');
