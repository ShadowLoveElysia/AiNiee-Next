import type { RuleEntry } from '../api/glossaryContracts';
import { t } from '../i18n';
import { displayValue, type RuleCategory } from './glossaryFields';

export function ClosedRuleNotice({ label }: { label: string }) {
  return <p className="glossary-closed-notice">{t('gui.glossary.categoryClosed', { category: t(label) })}</p>;
}

export function GlossaryEntryDetails({ category, entry, onEdit, closedLabel, showSource = true }: {
  category: RuleCategory; entry: RuleEntry; onEdit?: () => void; closedLabel?: string;
  showSource?: boolean;
}) {
  const source = displayValue(entry[category.source]) || displayValue(entry.regex) || '—';
  const target = category.id === 'exclusions' ? '' : displayValue(entry[category.target]);
  const details = category.id === 'characters' ? [
    ['gender', 'gender'], ['age', 'age'], ['personality', 'personality'], ['speech_style', 'speechStyle'],
    ['pronouns', 'pronouns'], ['speech_quirks', 'speechQuirks'], ['additional_info', 'info'],
  ] : category.id === 'exclusions' ? [['info', 'info'], ['regex', 'regex']]
    : [['info', 'info']];
  const values = details.map(([key, label]) => ({ key, label, value: displayValue(entry[key]) })).filter((field) => field.value);
  return <>{closedLabel && <ClosedRuleNotice label={closedLabel} />}<div className="glossary-entry-details" data-closed={!!closedLabel}>
    <div className="glossary-entry-names">
      {onEdit ? <button type="button" className="glossary-term-button" onClick={onEdit}>{source}</button> : <strong>{source}</strong>}
      {category.id !== 'exclusions' && <><span className="glossary-translation-arrow" aria-hidden="true">→</span><span className={target ? 'glossary-entry-translation' : 'muted'}>{target || t('gui.glossary.notTranslated')}</span></>}
      {!!entry.type && <span className="glossary-type">{displayValue(entry.type)}</span>}
      {!!entry.category && <span className="glossary-type">{displayValue(entry.category)}</span>}
    </div>
    {!!displayValue(entry.aliases) && <p className="glossary-entry-aliases"><span>{t('gui.glossary.field.aliases')}</span>{displayValue(entry.aliases)}</p>}
    {values.length > 0 && <dl className="glossary-entry-facts">{values.map(({ key, label, value }) => <div key={key} className={['gender', 'age'].includes(key) ? 'short-fact' : ''}>
      <dt>{t(`gui.glossary.${key === 'regex' ? 'regex' : `field.${label}`}`)}</dt><dd>{value}</dd>
    </div>)}</dl>}
    {showSource && !!displayValue(entry.source) && <p className="glossary-entry-source"><span>{t('gui.glossary.field.origin')}</span>{displayValue(entry.source)}</p>}
  </div></>;
}
