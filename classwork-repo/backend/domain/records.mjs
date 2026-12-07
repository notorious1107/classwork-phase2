import { fail } from './validation.mjs';
import { categories } from './papers.mjs';
import { practiceOptions } from './questions.mjs';

const invalid = message => fail('invalid', message);
function dateFilter(value, label) {
  if (!value) return '';
  const stamp = Date.parse(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) === '0000' || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== value) invalid(`${label}请填写有效日期（YYYY-MM-DD）`);
  return value;
}
export function dateRangeFilters(query) {
  const from = dateFilter(query.from, '开始日期');
  const to = dateFilter(query.to, '结束日期');
  if (from && to && from > to) invalid('开始日期不能晚于结束日期');
  return { from, to };
}
export function historyFilters(query) {
  const { from, to } = dateRangeFilters(query);
  const topic = query.topic || '';
  if (topic && !categories.includes(topic) && !practiceOptions.topics.some(t => t.id === topic)) invalid('请选择有效的知识点或练习内容');
  return { from, to, topic };
}
export const matchesTopic = (a, topic) => !topic || a.category === topic || a.selectedCategories?.includes(topic) || a.knowledgePoints.includes(topic);
export const submissionStatus = s => s?.submittedAt ? 'submitted' : s?.savedAt ? 'draft' : 'unstarted';
