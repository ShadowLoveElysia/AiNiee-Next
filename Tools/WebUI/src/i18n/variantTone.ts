export type VariantTone = 'gpt' | 'neko';

// Fallback styling only for future unmapped Chinese keys not yet present in src/i18n/variants/*.
export function styleVariantTemplate(template: string, tone: VariantTone): string {
  const literal = template.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, '');
  if (!/[\u3400-\u9fff]/u.test(literal)) return template;
  const compact = !/[\n。！？!?；;]/u.test(literal) && literal.trim().length <= 12;
  if (tone === 'gpt') return compact ? `${template}（仅供参考）` : `${template}${/[。！？!?]$/u.test(template) ? '' : '。'}（以上说明仅供参考，请以实际环境与结果为准。）`;
  return compact ? `${template}喵` : `${template}${/[。！？!?]$/u.test(template) ? '' : '，'}可别看漏了喵`;
}
