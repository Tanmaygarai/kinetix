export interface MathSolution {
  expression: string;
  value: number;
  formatted: string;
}

/**
 * Normalize common OCR artifacts in handwritten arithmetic expressions.
 */
export function normalizeMathText(raw: string): string {
  let s = raw
    .replace(/\r?\n/g, ' ')
    .replace(/[×xX·]/g, '*')
    .replace(/[÷:]/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/√/g, 'sqrt')
    .replace(/[{}[\]]/g, (c) => (c === '{' || c === '[' ? '(' : ')'))
    .replace(/\s+/g, '')
    .replace(/=+\??$/g, '')
    .replace(/\?+$/g, '');

  // Common single-letter OCR confusions adjacent to digits or operators
  s = s.replace(/(?<=\d)[oO]/g, '0').replace(/[oO](?=\d)/g, '0');
  s = s.replace(/(?<=\d)[lI|]/g, '1').replace(/[lI|](?=\d)/g, '1');
  s = s.replace(/(?<=\d)[sS](?=\d|[+\-*/)])/g, '5');
  s = s.replace(/[zZ](?=\d|[+\-*/)])/g, '2');
  return s;
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'op'; value: string }
  | { type: 'fn'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' };

function tokenize(expr: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dots = 0;
      while (i < expr.length && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) {
        if (expr[i] === '.') dots += 1;
        if (dots > 1) return null;
        numStr += expr[i];
        i += 1;
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) return null;
      tokens.push({ type: 'num', value });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^' || ch === '%') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      let fn = '';
      while (
        i < expr.length &&
        ((expr[i] >= 'a' && expr[i] <= 'z') || (expr[i] >= 'A' && expr[i] <= 'Z'))
      ) {
        fn += expr[i].toLowerCase();
        i += 1;
      }
      if (['sqrt', 'sin', 'cos', 'tan', 'abs'].includes(fn)) {
        tokens.push({ type: 'fn', value: fn });
        continue;
      }
      return null;
    }
    return null;
  }

  return tokens.length > 0 ? tokens : null;
}

/**
 * Pure safe recursive-descent arithmetic evaluator (zero eval / Function usage).
 * Supports +, -, *, /, ^, %, parentheses, unary +/-, and sqrt/sin/cos/tan/abs.
 */
function evaluateTokens(tokens: Token[]): number | null {
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[*/%]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (right === null) return null;
      if (op === '*') left *= right;
      else if (op === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left /= right;
      } else {
        left %= right;
      }
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    if (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value === '^') {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      const val = Math.pow(base, exp);
      return Number.isFinite(val) ? val : null;
    }
    return base;
  };

  const parseUnary = (): number | null => {
    const t = peek();
    if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
      consume();
      const v = parseUnary();
      if (v === null) return null;
      return t.value === '-' ? -v : v;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const t = peek();
    if (!t) return null;
    if (t.type === 'num') {
      consume();
      return t.value;
    }
    if (t.type === 'fn') {
      consume();
      if (peek()?.type !== 'lparen') return null;
      consume();
      const arg = parseExpr();
      if (arg === null || peek()?.type !== 'rparen') return null;
      consume();
      switch (t.value) {
        case 'sqrt':
          return arg >= 0 ? Math.sqrt(arg) : null;
        case 'sin':
          return Math.sin((arg * Math.PI) / 180);
        case 'cos':
          return Math.cos((arg * Math.PI) / 180);
        case 'tan':
          return Math.tan((arg * Math.PI) / 180);
        case 'abs':
          return Math.abs(arg);
        default:
          return null;
      }
    }
    if (t.type === 'lparen') {
      consume();
      const val = parseExpr();
      if (val === null || peek()?.type !== 'rparen') return null;
      consume();
      return val;
    }
    return null;
  };

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

export function solveAirMath(rawText: string): MathSolution | null {
  const normalized = normalizeMathText(rawText);
  if (!normalized || normalized.length < 3) return null;
  // Require at least one binary operator or math function so plain numbers aren't treated as equations
  if (!/[+\-*/^%]|sqrt|sin|cos|tan|abs/.test(normalized)) return null;
  if (!/\d/.test(normalized)) return null;

  const tokens = tokenize(normalized);
  if (!tokens) return null;

  // Avoid trivial single negative number like "-5"
  if (tokens.length <= 2 && tokens[0]?.type === 'op') return null;

  const value = evaluateTokens(tokens);
  if (value === null) return null;

  const rounded = Math.abs(value - Math.round(value)) < 1e-9 ? Math.round(value) : Number(value.toFixed(4));
  const prettyExpr = normalized.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/\+/g, ' + ').replace(/-/g, ' − ');
  return {
    expression: prettyExpr.replace(/\s+/g, ' ').trim(),
    value: rounded,
    formatted: String(rounded),
  };
}
