/**
 * Safe, zero-eval client-side mathematical formula and constraint evaluator.
 * Evaluates algebraic expressions, probability fractions, and logical constraints
 * with zero external dependencies and zero security exposure.
 */

export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function lcm(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return Math.abs(Math.round((a * b) / gcd(a, b)));
}

/**
 * Returns a reduced fraction string: fraction(2, 6) -> "1/3", fraction(0, 6) -> "0", fraction(4, 2) -> "2"
 */
export function formatFraction(numerator: number, denominator: number): string {
  if (denominator === 0) return 'Undefined';
  const num = Math.round(numerator);
  const den = Math.round(denominator);
  if (num === 0) return '0';
  if (den === 0) return 'Undefined';

  const sign = (num < 0) !== (den < 0) ? '-' : '';
  const absNum = Math.abs(num);
  const absDen = Math.abs(den);

  const g = gcd(absNum, absDen);
  const redNum = absNum / g;
  const redDen = absDen / g;

  if (redDen === 1) {
    return `${sign}${redNum}`;
  }
  return `${sign}${redNum}/${redDen}`;
}

type TokenType =
  | 'NUMBER'
  | 'STRING'
  | 'IDENT'
  | 'OPERATOR'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'QUESTION'
  | 'COLON';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }
    if (ch === '?') {
      tokens.push({ type: 'QUESTION', value: '?' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'COLON', value: ':' });
      i++;
      continue;
    }

    // Number
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < len && /[0-9]/.test(expr[i + 1]))) {
      let numStr = '';
      while (i < len && /[0-9.]/.test(expr[i])) {
        numStr += expr[i];
        i++;
      }
      tokens.push({ type: 'NUMBER', value: numStr });
      continue;
    }

    // String literal in quotes
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let strVal = '';
      i++;
      while (i < len && expr[i] !== quote) {
        strVal += expr[i];
        i++;
      }
      i++; // consume closing quote
      tokens.push({ type: 'STRING', value: strVal });
      continue;
    }

    // Multi-character operators
    const twoChars = expr.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(twoChars)) {
      tokens.push({ type: 'OPERATOR', value: twoChars });
      i += 2;
      continue;
    }

    // Single-character operators
    if (['+', '-', '*', '/', '%', '^', '<', '>', '!'].includes(ch)) {
      tokens.push({ type: 'OPERATOR', value: ch });
      i++;
      continue;
    }

    // Identifier / Function name / Variable name
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < len && /[a-zA-Z0-9_]/.test(expr[i])) {
        ident += expr[i];
        i++;
      }
      tokens.push({ type: 'IDENT', value: ident });
      continue;
    }

    // Unknown character, skip
    i++;
  }

  return tokens;
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  private scope: Record<string, number | string>;

  constructor(tokens: Token[], scope: Record<string, number | string>) {
    this.tokens = tokens;
    this.scope = scope;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token {
    return this.tokens[this.pos++];
  }

  parse(): any {
    if (this.tokens.length === 0) return 0;
    return this.parseTernary();
  }

  private parseTernary(): any {
    const cond = this.parseLogicalOr();
    if (this.peek()?.type === 'QUESTION') {
      this.next(); // consume '?'
      const trueVal = this.parseTernary();
      if (this.peek()?.type === 'COLON') {
        this.next(); // consume ':'
        const falseVal = this.parseTernary();
        return cond ? trueVal : falseVal;
      }
      return trueVal;
    }
    return cond;
  }

  private parseLogicalOr(): any {
    let left = this.parseLogicalAnd();
    while (this.peek()?.value === '||') {
      this.next();
      const right = this.parseLogicalAnd();
      left = left || right;
    }
    return left;
  }

  private parseLogicalAnd(): any {
    let left = this.parseComparison();
    while (this.peek()?.value === '&&') {
      this.next();
      const right = this.parseComparison();
      left = left && right;
    }
    return left;
  }

  private parseComparison(): any {
    let left = this.parseAdditive();
    const op = this.peek();
    if (op && ['==', '!=', '<', '<=', '>', '>='].includes(op.value)) {
      this.next();
      const right = this.parseAdditive();
      switch (op.value) {
        case '==':
          return left == right;
        case '!=':
          return left != right;
        case '<':
          return Number(left) < Number(right);
        case '<=':
          return Number(left) <= Number(right);
        case '>':
          return Number(left) > Number(right);
        case '>=':
          return Number(left) >= Number(right);
      }
    }
    return left;
  }

  private parseAdditive(): any {
    let left = this.parseMultiplicative();
    while (this.peek() && ['+', '-'].includes(this.peek()!.value)) {
      const op = this.next().value;
      const right = this.parseMultiplicative();
      if (op === '+') {
        if (typeof left === 'string' || typeof right === 'string') {
          left = String(left) + String(right);
        } else {
          left = Number(left) + Number(right);
        }
      } else {
        left = Number(left) - Number(right);
      }
    }
    return left;
  }

  private parseMultiplicative(): any {
    let left = this.parseExponent();
    while (this.peek() && ['*', '/', '%'].includes(this.peek()!.value)) {
      const op = this.next().value;
      const right = this.parseExponent();
      if (op === '*') left = Number(left) * Number(right);
      else if (op === '/') left = Number(right) !== 0 ? Number(left) / Number(right) : 0;
      else if (op === '%') left = Number(left) % Number(right);
    }
    return left;
  }

  private parseExponent(): any {
    let left = this.parseUnary();
    while (this.peek()?.value === '^') {
      this.next();
      const right = this.parseUnary();
      left = Math.pow(Number(left), Number(right));
    }
    return left;
  }

  private parseUnary(): any {
    if (this.peek()?.value === '-') {
      this.next();
      return -Number(this.parseUnary());
    }
    if (this.peek()?.value === '+') {
      this.next();
      return Number(this.parseUnary());
    }
    if (this.peek()?.value === '!') {
      this.next();
      return !this.parseUnary();
    }
    return this.parsePrimary();
  }

  private parsePrimary(): any {
    const token = this.peek();
    if (!token) return 0;

    if (token.type === 'NUMBER') {
      this.next();
      return parseFloat(token.value);
    }

    if (token.type === 'STRING') {
      this.next();
      return token.value;
    }

    if (token.type === 'LPAREN') {
      this.next(); // consume '('
      const val = this.parseTernary();
      if (this.peek()?.type === 'RPAREN') {
        this.next(); // consume ')'
      }
      return val;
    }

    if (token.type === 'IDENT') {
      const ident = this.next().value;

      // Check if function call
      if (this.peek()?.type === 'LPAREN') {
        this.next(); // consume '('
        const args: any[] = [];
        if (this.peek()?.type !== 'RPAREN') {
          args.push(this.parseTernary());
          while (this.peek()?.type === 'COMMA') {
            this.next(); // consume ','
            args.push(this.parseTernary());
          }
        }
        if (this.peek()?.type === 'RPAREN') {
          this.next(); // consume ')'
        }
        return this.callFunction(ident, args);
      }

      // Variable lookup (author scope takes priority over built-in constants)
      if (ident === 'true') return true;
      if (ident === 'false') return false;

      if (this.scope[ident] !== undefined) {
        return this.scope[ident];
      }
      // Try case-insensitive lookup
      const lower = ident.toLowerCase();
      for (const [k, v] of Object.entries(this.scope)) {
        if (k.toLowerCase() === lower) return v;
      }

      if (lower === 'pi') return 22 / 7;
      if (lower === 'e') return Math.E;

      return ident;
    }

    this.next();
    return 0;
  }

  private callFunction(name: string, args: any[]): any {
    const fn = name.toLowerCase();
    switch (fn) {
      case 'fraction':
      case 'frac':
        return formatFraction(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case 'gcd':
        return gcd(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case 'lcm':
        return lcm(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case 'sqrt':
        return Math.sqrt(Math.max(0, Number(args[0] ?? 0)));
      case 'cbrt':
        return Math.cbrt(Number(args[0] ?? 0));
      case 'pow':
        return Math.pow(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case 'mod': {
        const b = Number(args[1] ?? 1);
        return b !== 0 ? Number(args[0] ?? 0) % b : 0;
      }
      case 'abs':
        return Math.abs(Number(args[0] ?? 0));
      case 'sign':
        return Math.sign(Number(args[0] ?? 0));
      case 'hypot':
        return Math.hypot(...args.map(Number));
      case 'round': {
        const decimals = args[1] !== undefined ? Number(args[1]) : 0;
        const factor = Math.pow(10, decimals);
        return Math.round(Number(args[0] ?? 0) * factor) / factor;
      }
      case 'floor':
        return Math.floor(Number(args[0] ?? 0));
      case 'ceil':
        return Math.ceil(Number(args[0] ?? 0));
      case 'min':
        return Math.min(...args.map(Number));
      case 'max':
        return Math.max(...args.map(Number));
      case 'factorial':
      case 'fact':
        return computeFactorial(Number(args[0] ?? 0));
      case 'ncr':
      case 'c':
        return computeNCr(Number(args[0] ?? 0), Number(args[1] ?? 0));
      case 'npr':
      case 'p':
        return computeNPr(Number(args[0] ?? 0), Number(args[1] ?? 0));
      case 'ln':
      case 'log': {
        const x = Number(args[0] ?? 1);
        return x > 0 ? Math.log(x) : 0;
      }
      case 'log10': {
        const x = Number(args[0] ?? 1);
        return x > 0 ? Math.log10(x) : 0;
      }
      case 'exp':
        return Math.exp(Number(args[0] ?? 0));
      // Degree-mode trig by default (matching school/board/JEE angle inputs like 30, 45, 60)
      case 'sin':
      case 'sind':
        return cleanTrig(Math.sin((Number(args[0] ?? 0) * Math.PI) / 180));
      case 'cos':
      case 'cosd':
        return cleanTrig(Math.cos((Number(args[0] ?? 0) * Math.PI) / 180));
      case 'tan':
      case 'tand': {
        const rad = (Number(args[0] ?? 0) * Math.PI) / 180;
        if (Math.abs(Math.cos(rad)) < 1e-12) return 'Undefined';
        return cleanTrig(Math.tan(rad));
      }
      // Explicit radian-mode trig
      case 'sinr':
        return cleanTrig(Math.sin(Number(args[0] ?? 0)));
      case 'cosr':
        return cleanTrig(Math.cos(Number(args[0] ?? 0)));
      case 'tanr': {
        const rad = Number(args[0] ?? 0);
        if (Math.abs(Math.cos(rad)) < 1e-12) return 'Undefined';
        return cleanTrig(Math.tan(rad));
      }
      default:
        return args[0] ?? 0;
    }
  }
}

function computeFactorial(n: number): number {
  const intN = Math.floor(n);
  if (intN < 0 || intN > 20) return NaN;
  let res = 1;
  for (let i = 2; i <= intN; i++) res *= i;
  return res;
}

function computeNPr(n: number, r: number): number {
  const intN = Math.floor(n);
  const intR = Math.floor(r);
  if (intN < 0 || intR < 0 || intR > intN || intN > 170) return 0;
  let res = 1;
  for (let i = 0; i < intR; i++) res *= intN - i;
  return res;
}

function computeNCr(n: number, r: number): number {
  const intN = Math.floor(n);
  let intR = Math.floor(r);
  if (intN < 0 || intR < 0 || intR > intN || intN > 170) return 0;
  if (intR > intN - intR) intR = intN - intR;
  let res = 1;
  for (let i = 1; i <= intR; i++) {
    res = (res * (intN - intR + i)) / i;
  }
  return Math.round(res);
}

function cleanTrig(val: number): number {
  const rounded = parseFloat(val.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Safely evaluates a mathematical or logical formula string given a variable scope.
 */
export function evaluateFormula(
  expr: string,
  scope: Record<string, number | string> = {}
): number | string | boolean {
  if (!expr || !expr.trim()) return 0;
  const cleanExpr = expr.trim();

  // If already a clean single number
  if (/^-?\d+(\.\d+)?$/.test(cleanExpr)) {
    return parseFloat(cleanExpr);
  }

  try {
    const tokens = tokenize(cleanExpr);
    const parser = new Parser(tokens, scope);
    const result = parser.parse();
    if (typeof result === 'number' && !Number.isInteger(result)) {
      return parseFloat(result.toFixed(4));
    }
    return result;
  } catch (err) {
    console.warn(`Formula evaluation error on '${expr}':`, err);
    return 0;
  }
}
