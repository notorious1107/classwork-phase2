export function questionCategoriesFor(row, questions = JSON.parse(row.questions)) {
  return row.question_categories ? JSON.parse(row.question_categories) : questions.map(q => row.category === 'composite' ? inferCategory([q]) : row.category ?? inferCategory(questions));
}

const operators = {
  '+': { symbol: '＋', precedence: 1, apply: (a, b) => a + b },
  '-': { symbol: '−', precedence: 1, apply: (a, b) => a - b },
  '*': { symbol: '×', precedence: 2, apply: (a, b) => a * b },
  '/': { symbol: '÷', precedence: 2, apply: (a, b) => a / b }
};
const aliases = { '＋': '+', '−': '-', '×': '*', '÷': '/' };
function operator(op) {
  const key = aliases[op] ?? op;
  if (!Object.hasOwn(operators, key)) throw new Error('题目含有未知的运算符');
  return operators[key];
}
export function solution(q) {
  if (typeof q === 'number') return q;
  return operator(q.op).apply(solution(q.a), solution(q.b));
}
export function inferCategory(questions) {
  if (questions.some(q => typeof q.a !== 'number' || typeof q.b !== 'number')) return 'mixed-100';
  const productsOrQuotients = questions.filter(q => operator(q.op).precedence === 2).length;
  if (productsOrQuotients === 0) return 'add-sub-20';
  return productsOrQuotients === questions.length ? 'mul-div-20' : 'mixed-100';
}
export function formatExpression(q, parentPrecedence = 0, right = false) {
  if (typeof q === 'number') return String(q);
  const { symbol, precedence } = operator(q.op);
  const expression = `${formatExpression(q.a, precedence)} ${symbol} ${formatExpression(q.b, precedence, true)}`;
  // Equal-precedence operations normally group from the left.
  return precedence < parentPrecedence || (right && precedence === parentPrecedence)
    ? `(${expression})` : expression;
}

const opInfo = op => {
  if (['+', '＋'].includes(op)) return { precedence: 1, name: '加法' };
  if (['-', '−'].includes(op)) return { precedence: 1, name: '减法' };
  return { precedence: 2, name: ['*', '×'].includes(op) ? '乘法' : '除法' };
};
// Ready operations are ordered by visible parentheses, then precedence, then left to right.
function readyOperations(q, path = [], parentPrecedence = 0, right = false, depth = 0, ready = []) {
  if (typeof q === 'number') return ready;
  const { precedence } = opInfo(q.op);
  const bracketDepth = depth + Number(precedence < parentPrecedence || (right && precedence === parentPrecedence));
  if (typeof q.a === 'number' && typeof q.b === 'number') ready.push({ q, path, depth: bracketDepth, precedence });
  else {
    readyOperations(q.a, [...path, 'a'], precedence, false, bracketDepth, ready);
    readyOperations(q.b, [...path, 'b'], precedence, true, bracketDepth, ready);
  }
  return ready;
}
function replaceAt(q, path, value) {
  if (!path.length) return value;
  const [key, ...rest] = path;
  return { ...q, [key]: replaceAt(q[key], rest, value) };
}
export function explainQuestion(question) {
  let current = question;
  const steps = [];
  while (typeof current !== 'number') {
    const ready = readyOperations(current).sort((a, b) => b.depth - a.depth || b.precedence - a.precedence);
    const next = ready[0], result = solution(next.q), before = formatExpression(current);
    current = replaceAt(current, next.path, result);
    const reason = next.depth ? `先算小括号内的${opInfo(next.q.op).name}。` : typeof current === 'number' ? `算出${opInfo(next.q.op).name}的结果。` : next.precedence === 2 ? '先算乘除；同级运算从左往右算。' : '同级运算从左往右算。';
    steps.push({ before, calculation: `${formatExpression(next.q)} ＝ ${result}`, after: formatExpression(current), reason });
  }
  return { correctAnswer: current, steps };
}
