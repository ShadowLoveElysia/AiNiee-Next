import type { RuleEntry, RuleValues } from '../api/glossaryContracts';

export const RULE_CATEGORIES = [
  { id: 'terms', data: 'prompt_dictionary_data', switch: 'prompt_dictionary_switch', source: 'src', target: 'dst' },
  { id: 'exclusions', data: 'exclusion_list_data', switch: 'exclusion_list_switch', source: 'markers', target: 'info' },
  { id: 'characters', data: 'characterization_data', switch: 'characterization_switch', source: 'original_name', target: 'translated_name' },
  { id: 'world', data: 'world_building_content', switch: 'world_building_switch', source: '', target: '' },
  { id: 'style', data: 'writing_style_content', switch: 'writing_style_switch', source: '', target: '' },
  { id: 'examples', data: 'translation_example_data', switch: 'translation_example_switch', source: 'src', target: 'dst' },
] as const;
export type RuleCategory = typeof RULE_CATEGORIES[number];
export type CategoryId = RuleCategory['id'];
export interface EntryField { key: string; label: string; multiline?: boolean; list?: boolean; required?: boolean }

export function entryFields(category: RuleCategory): EntryField[] {
  if (category.id === 'exclusions') return [
    { key: 'markers', label: 'markers', multiline: true },
    { key: 'info', label: 'info', multiline: true },
  ];
  if (category.id === 'characters') return [
    { key: 'original_name', label: 'originalName', required: true },
    { key: 'translated_name', label: 'translatedName' },
    { key: 'aliases', label: 'aliases', multiline: true, list: true },
    { key: 'gender', label: 'gender' }, { key: 'age', label: 'age' },
    { key: 'personality', label: 'personality', multiline: true },
    { key: 'speech_style', label: 'speechStyle', multiline: true },
    { key: 'pronouns', label: 'pronouns' }, { key: 'speech_quirks', label: 'speechQuirks' },
    { key: 'additional_info', label: 'info', multiline: true },
  ];
  return [
    { key: 'src', label: 'source', required: true, multiline: category.id === 'examples' },
    { key: 'dst', label: 'target', multiline: category.id === 'examples', required: category.id === 'examples' },
    ...(category.id === 'terms' ? [{ key: 'type', label: 'type' }, { key: 'category', label: 'category' }, { key: 'info', label: 'info', multiline: true }] : []),
  ];
}

export function ruleEntries(rules: RuleValues, category: RuleCategory): RuleEntry[] {
  const value = rules[category.data];
  return Array.isArray(value) ? value : [];
}

export function displayValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join(', ');
  if (value == null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function ruleCount(rules: RuleValues, category: RuleCategory): number {
  return category.source ? ruleEntries(rules, category).length : String(rules[category.data] || '').trim() ? 1 : 0;
}

export function closedRuleLabel(rules: RuleValues, category: RuleCategory): string | undefined {
  if (rules[category.switch] !== true) return `gui.glossary.category.${category.id}`;
  return rules.prompt_dictionary_switch === true ? undefined : 'gui.glossary.master';
}

export function downloadRules(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
