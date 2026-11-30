import type { Rules } from './glossaryContracts';
import { RULE_CATEGORIES, ruleCount, ruleEntries } from '../components/glossaryFields';

export function selectExtractionRules(rules: Rules, included: Record<string, boolean>, excluded: Record<string, number[]>): Rules {
  const selected: Rules = {};
  for (const category of RULE_CATEGORIES) {
    if (included[category.id] === false || !ruleCount(rules, category)) continue;
    selected[category.data] = category.source
      ? ruleEntries(rules, category).filter((_, index) => !excluded[category.id]?.includes(index))
      : rules[category.data];
  }
  return selected;
}

export function incompleteExamples(rules: Rules): number {
  return ruleEntries(rules, RULE_CATEGORIES[5]).filter((entry) => !String(entry.dst || '').trim()).length;
}
