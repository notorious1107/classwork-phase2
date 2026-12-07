import { esc } from './ui.mjs';

export const categoryNames = {
  'add-sub-20': '20 以内加减', 'mul-div-20': '20 以内乘除', 'mixed-100': '100 以内混合运算', composite: '综合练习'
};
export const categoryLabel = category => categoryNames[category];
export const practiceCategories = ['add-sub-20', 'mul-div-20', 'mixed-100'];
export const difficultyHint = (category, difficulty) => category === 'add-sub-20' ? (difficulty === 'advanced' ? '进位加法、退位减法。' : '不进位加法、不退位减法。') : category === 'mul-div-20' ? (difficulty === 'advanced' ? '优先非平凡口诀与对应除法，排除乘 0/1、除 1 和同数相除。' : '练熟 0、1、2、5、10 等口诀与对应除法。') : (difficulty === 'advanced' ? '混合题实际运算 3 步；专项按提高难度出题。' : '混合题实际运算 2 步；专项按基础难度出题。');
export function paperSummary(a) {
  return `${categoryLabel(a.category)} · ${a.questionCount} 题${a.grade ? ` · ${a.grade} 年级` : ''}${a.difficulty ? ` · ${a.difficulty === 'advanced' ? '提高' : '基础'}` : ''}${a.category === 'composite' && a.components ? ` · ${a.components.map(c => `${categoryLabel(c.category)} ${c.count} 题`).join(' / ')}` : ''}${a.grade ? ` · ${esc(a.knowledgePointNames.join('、'))}` : ''}${a.timeLimitMinutes ? ` · 个人限时 ${a.timeLimitMinutes} 分钟` : ''}`;
}
