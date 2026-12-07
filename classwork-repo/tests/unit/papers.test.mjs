import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatExpression, solution, generateQuestions } from '../../backend/store.mjs';
import { addSubPracticeKind, binaryVariants, similarAddSubQuestion, generatePaper, paperOptions, practiceCategories } from '../../backend/domain/papers.mjs';
import { mixedVariants, practiceOptions } from '../../backend/domain/questions.mjs';
import { historyAssignments } from '../fixtures/history.mjs';
import { explainQuestion } from '../../backend/domain/expressions.mjs';
import { correctionQuestions } from '../fixtures/corrections.mjs';


test('[analytics-30] 补练保持加减进退位、乘除运算和混合运算的括号结构，卷内无原题或重复算式', () => {
  for (const [a,op,b] of [[18,'−',5],[11,'-',9],[6,'＋',8],[2,'+',4],[4,'×',3],[18,'÷',3]]) {
    const source = {a,op,b}, questions = binaryVariants(source,'advanced',5);
    const expressions = questions.map(q=>formatExpression(q));
    assert.equal(new Set(expressions).size,5); assert.ok(!expressions.includes(formatExpression(source)));
    assert.ok(questions.every(q => formatExpression(q).split(' ')[1] === formatExpression(source).split(' ')[1]
      && addSubPracticeKind(q) === addSubPracticeKind(source) && Number.isInteger(solution(q)) && solution(q)>=0 && solution(q)<=20));
  }
  for (const source of [{a:24,op:'÷',b:{a:12,op:'/',b:3}}, {a:{a:{a:4,op:'+',b:6},op:'*',b:3},op:'-',b:8}]) {
    const questions = mixedVariants(source,5,formatExpression), expressions = questions.map(q=>formatExpression(q));
    assert.equal(new Set(expressions).size,5); assert.ok(!expressions.includes(formatExpression(source)));
    function verify(node) {
      const n = solution(node); assert.ok(Number.isInteger(n) && n>=0 && n<=100);
      if (typeof node !== 'number') { verify(node.a); verify(node.b); }
    }
    for (const q of questions) { verify(q); assert.equal(formatExpression(q).replace(/\d+/g,'n'), formatExpression(source).replace(/\d+/g,'n')); }
  }
});

test('[api-11] 题目符合范围、配比与去重规则', () => {
  for (let round = 0; round < 100; round++) {
    const questions = generateQuestions();
    assert.equal(questions.length, 10);
    assert.equal(questions.filter(q => q.op === '+').length, 5);
    assert.equal(new Set(questions.map(q => JSON.stringify(q))).size, 10);
    for (const q of questions) {
      for (const n of [q.a, q.b, solution(q)]) assert.ok(Number.isInteger(n) && n >= 0 && n <= 20);
    }
  }
});

test('[api-23] 三种题型的所有题量均为不重复整数题，混合题包含四则与括号', () => {
  const evaluate = (q, max, ops) => {
    if (typeof q === 'number') { assert.ok(Number.isInteger(q) && q >= 0 && q <= max); return q; }
    ops.add(q.op);
    const a = evaluate(q.a, max, ops), b = evaluate(q.b, max, ops);
    if (q.op === '/') assert.notEqual(b, 0);
    const value = ({ '+': () => a + b, '-': () => a - b, '*': () => a * b, '/': () => a / b })[q.op]();
    assert.ok(Number.isInteger(value) && value >= 0 && value <= max);
    return value;
  };
  for (const category of ['add-sub-20', 'mul-div-20', 'mixed-100']) {
    for (const count of [10, 20, 50]) for (let round = 0; round < 20; round++) {
      const questions = generateQuestions(category, count), ops = new Set();
      assert.equal(questions.length, count);
      assert.equal(new Set(questions.map(q => JSON.stringify(q))).size, count);
      for (const q of questions) evaluate(q, category === 'mixed-100' ? 100 : 20, ops);
      assert.deepEqual([...ops].sort(), (category === 'add-sub-20' ? ['+', '-'] : category === 'mul-div-20' ? ['*', '/'] : ['+', '-', '*', '/']).sort());
      if (category !== 'mixed-100') assert.equal(questions.filter(q => q.op === (category === 'add-sub-20' ? '+' : '*')).length, count / 2);
      else assert.ok(questions.every(q => typeof q.a === 'object' || typeof q.b === 'object'));
    }
  }
});

test('[corrections-66] 20 以内每道一步加减法都能换数，首题和连续再练均保留运算及进退位', () => {
  for (const op of ['+', '-']) for (let a = 0; a <= 20; a++) for (let b = 0; b <= 20; b++) {
    const original = { a, b, op }, result = solution(original);
    if (result < 0 || result > 20) continue;
    const history = [];
    for (let i = 0; i < 3; i++) {
      const q = similarAddSubQuestion(original, history);
      assert.equal(q.op, op);
      assert.ok([q.a, q.b, solution(q)].every(n => Number.isInteger(n) && n >= 0 && n <= 20));
      assert.equal(op === '+' ? q.a % 10 + q.b % 10 >= 10 : q.a % 10 < q.b % 10,
        op === '+' ? a % 10 + b % 10 >= 10 : a % 10 < b % 10);
      for (const previous of [original, ...history.slice(0, 1)]) {
        assert.notEqual(q.a, previous.a); assert.notEqual(q.b, previous.b); assert.notEqual(solution(q), solution(previous));
      }
      history.unshift(q);
    }
  }
});

test('[corrections-131] 订正逐步讲解遵循可见括号、乘除优先和从左往右，保留原题', () => {
  const original = structuredClone(correctionQuestions);
  const nested = explainQuestion(correctionQuestions[0]);
  assert.equal(nested.correctAnswer, 13);
  assert.deepEqual(nested.steps.map(s => s.after), ['24 ÷ 4 ＋ 7', '6 ＋ 7', '13']);
  assert.deepEqual(nested.steps.map(s => s.calculation), ['36 − 12 ＝ 24', '24 ÷ 4 ＝ 6', '6 ＋ 7 ＝ 13']);
  assert.ok(nested.steps[0].reason.includes('小括号'));
  assert.deepEqual(explainQuestion(correctionQuestions[1]).steps.map(s => s.after), ['24 ÷ 4', '6']);
  // The left subtree is addition, but the independent multiplication on the right must go first.
  assert.deepEqual(explainQuestion(correctionQuestions[2]).steps.map(s => s.after), ['3 ＋ 5 ＋ 12', '8 ＋ 12', '20']);
  assert.equal(explainQuestion(correctionQuestions[3]).correctAnswer, 0);
  for (const a of historyAssignments) a.questions.forEach((q, i) => assert.equal(explainQuestion(q).correctAnswer, a.key[i]));
  assert.deepEqual(correctionQuestions, original);
});

test('[phase3-164] 知识点生成：基础2步、提高3步，整除范围与每一步实际运算', () => {
  const inspect = q => {
    if (typeof q === 'number') { assert.ok(Number.isInteger(q) && q > 0 && q <= 100); return { answer: q, steps: 0 }; }
    const a = inspect(q.a), b = inspect(q.b);
    if (q.op === '*') { assert.ok(a.answer > 1); assert.ok(b.answer > 1); }
    if (q.op === '/') { assert.ok(b.answer > 1); assert.ok(a.answer > b.answer); assert.equal(a.answer % b.answer, 0); }
    const answer = q.op === '+' ? a.answer + b.answer : q.op === '-' ? a.answer - b.answer : q.op === '*' ? a.answer * b.answer : a.answer / b.answer;
    assert.ok(Number.isInteger(answer) && answer > 0 && answer <= 100);
    return { answer, steps: a.steps + b.steps + 1 };
  };
  for (const topic of practiceOptions.topics) for (const difficulty of ['basic', 'advanced']) for (const count of [10, 20, 50]) {
    for (let round = 0; round < 5; round++) {
      const questions = generateQuestions('mixed-100', count, { grade: topic.minGrade, knowledgePoints: [topic.id], difficulty });
      assert.equal(questions.length, count); assert.equal(new Set(questions.map(q => JSON.stringify(q))).size, count);
      for (const q of questions) {
        const checked = inspect(q); assert.equal(checked.steps, difficulty === 'basic' ? 2 : 3); assert.equal(checked.answer, solution(q));
        const expression = formatExpression(q);
        if (topic.id === 'parentheses') assert.match(expression, /\(/);
        else assert.doesNotMatch(expression, /\(/);
        if (topic.id === 'precedence') { assert.match(expression, /[×÷]/); assert.match(expression, /[＋−]/); }
        if (topic.id === 'add-sub-chain') assert.doesNotMatch(expression, /[×÷]/);
        if (topic.id === 'mul-div-chain') assert.doesNotMatch(expression, /[＋−]/);
      }
    }
  }
});

test('[previews-28] 专项基础提高有明确区别，综合题两三类均分且保留范围整除与题序标签', () => {
  for (const difficulty of ['basic', 'advanced']) for (const questionCount of [10, 20, 50]) {
    for (let round = 0; round < 5; round++) for (const category of practiceCategories) {
      const paper = generatePaper(paperOptions({ category, difficulty, questionCount }));
      assert.equal(paper.questions.length, questionCount); assert.equal(new Set(paper.questions.map(formatExpression)).size, questionCount);
      for (const q of paper.questions) {
        const check = node => { if (typeof node === 'number') { assert.ok(node >= 0 && node <= (category === 'mixed-100' ? 100 : 20)); return; } check(node.a); check(node.b); const v = solution(node); assert.ok(Number.isInteger(v) && v >= 0 && v <= (category === 'mixed-100' ? 100 : 20)); };
        check(q);
        if (category === 'add-sub-20') {
          const regroup = q.op === '+' ? q.a % 10 + q.b % 10 >= 10 : q.a % 10 < q.b % 10;
          assert.equal(regroup, difficulty === 'advanced');
        }
        if (category === 'mul-div-20') {
          const factors = q.op === '*' ? [q.a, q.b] : [q.b, q.a / q.b];
          if (difficulty === 'basic') assert.ok(factors.some(n => [0, 1, 2, 5, 10].includes(n)));
          else assert.ok(factors.every(n => n >= 2));
        }
      }
    }
    for (const selectedCategories of [practiceCategories, practiceCategories.slice(0, 2), practiceCategories.slice(1), [practiceCategories[0], practiceCategories[2]]]) {
      const paper = generatePaper(paperOptions({ category: 'composite', selectedCategories, difficulty, questionCount, knowledgePoints: ['precedence'] }));
      assert.equal(paper.questions.length, questionCount); assert.equal(paper.questionCategories.length, questionCount);
      assert.ok(Math.max(...paper.components.map(c => c.count)) - Math.min(...paper.components.map(c => c.count)) <= 1);
      paper.components.forEach(c => assert.equal(paper.questionCategories.filter(k => k === c.category).length, c.count));
    }
  }
  const twenty = generatePaper(paperOptions({ category: 'composite', selectedCategories: [...practiceCategories].reverse(), questionCount: 20 }));
  assert.deepEqual(twenty.components, [{ category: 'add-sub-20', count: 7 }, { category: 'mul-div-20', count: 7 }, { category: 'mixed-100', count: 6 }]);
  for (const selectedCategories of [[], ['add-sub-20'], ['mixed-100', 'mixed-100'], ['add-sub-20', 'unknown']]) assert.throws(() => paperOptions({ category: 'composite', selectedCategories }));
  assert.throws(() => paperOptions({ category: 'add-sub-20', difficulty: 'unknown' }));
});
