import { useState } from 'react';
import { Download, FlaskConical, Pencil, Search } from 'lucide-react';
import type { useGlossaryExtraction } from '../api/useGlossaryExtraction';
import type { RuleEntry } from '../api/glossaryContracts';
import { t } from '../i18n';
import { GlossaryEntryDetails } from './GlossaryEntryDetails';
import { GlossaryEntryEditor } from './GlossaryEntryEditor';
import { ExtractionMergeSelect } from './ExtractionSelectors';
import { Feedback } from './Feedback';
import { displayValue, entryFields, RULE_CATEGORIES, ruleCount, ruleEntries, type CategoryId } from './glossaryFields';

export function GlossaryExtractionResults({ store, active }: { store: ReturnType<typeof useGlossaryExtraction>; active: boolean }) {
  const [selected, setSelected] = useState<CategoryId>('terms');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ index?: number; entry?: RuleEntry }>();
  const category = RULE_CATEGORIES.find((item) => item.id === selected)!;
  const rules = store.result!;
  const entries = ruleEntries(rules, category);
  const shown = entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => !query || entryFields(category)
    .some((field) => displayValue(entry[field.key]).toLowerCase().includes(query.toLowerCase())));
  const hasSelected = RULE_CATEGORIES.some((item) => ruleCount(store.selectedRules, item));
  return <section className="panel extraction-results"><header><div><h2>{t('gui.extraction.results')}</h2>
    <p className="muted">{t(store.partial ? 'gui.extraction.partial' : 'gui.extraction.reviewHint')}</p>
    <p className="extraction-prompt-used">{t('gui.extraction.usedPrompt', { file: store.resultPrompt })}</p></div>
    <div className="extraction-result-actions"><button type="button" className="secondary-button" disabled={store.busy} onClick={() => void store.exportDraft()}><Download size={16} />{t('gui.extraction.exportDraft')}</button>
      <ExtractionMergeSelect store={store} active={active} canMerge={hasSelected && !store.missingExamples && !store.resultOutdated} /></div>
  </header>
    <nav className="extraction-category-options" aria-label={t('gui.glossary.categories')}>{RULE_CATEGORIES.map((item) => <div className={`extraction-result-tab ${selected === item.id ? 'selected' : ''}`} key={item.id}>
      <input type="checkbox" aria-label={t('gui.extraction.includeCategory', { category: t(`gui.glossary.category.${item.id}`) })} checked={store.included[item.id] !== false} disabled={store.busy}
        onChange={(event) => store.setIncluded((current) => ({ ...current, [item.id]: event.target.checked }))} />
      <button type="button" aria-pressed={selected === item.id} onClick={() => { setSelected(item.id); setQuery(''); }}><span>{t(`gui.glossary.category.${item.id}`)}</span><span>{ruleCount(rules, item)}</span></button>
    </div>)}</nav>
    {!!store.missingExamples && <p className="extraction-review-notice" role="status">{t('gui.extraction.incompleteExamples', { count: store.missingExamples })}</p>}
    {store.resultOutdated && <p className="extraction-review-notice" role="status">{t('gui.extraction.planChanged')}</p>}
    {store.targets.error && <Feedback message={store.targets.error} retry={() => void store.targets.reload(true)} />}
    <header className="extraction-category-heading"><div><h3>{t(`gui.glossary.category.${category.id}`)}</h3><p className="muted">{t(`gui.glossary.description.${category.id}`)}</p></div>
      </header>
    {category.source ? <>
      <div className="extraction-result-toolbar"><label className="extraction-result-search"><Search size={16} /><input aria-label={t('gui.extraction.searchResults')} placeholder={t('gui.extraction.searchResults')} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {category.id === 'terms' && <div className="extraction-candidate-actions"><div className="field"><label htmlFor="candidate-mode">{t('gui.extraction.candidateMode')}</label><select id="candidate-mode" value={store.settings.candidateMode} disabled={store.busy} onChange={(event) => store.updateSettings({ candidateMode: event.target.value as 'candidates' | 'batch' })}><option value="candidates">{t('gui.extraction.candidates')}</option><option value="batch">{t('gui.extraction.batchCandidates')}</option></select></div>
          <div className="field"><label htmlFor="candidate-rounds">{t('gui.extraction.rounds')}</label><input id="candidate-rounds" type="number" min={1} max={10} value={store.rounds} disabled={store.busy || store.settings.candidateMode === 'batch'} onChange={(event) => store.setRounds(event.target.value === '' ? '' : event.target.valueAsNumber)} /></div>
          <button type="button" className="secondary-button" disabled={store.busy || !store.available.length || store.available.length > 5000 || store.rounds === '' || !Number.isInteger(store.rounds) || store.rounds < 1 || store.rounds > 10} onClick={() => void store.translate()}><FlaskConical size={16} />{t('gui.extraction.candidates')}</button></div>}
      </div>
      <div className="extraction-term-list">{shown.map(({ entry, index }) => {
        const source = displayValue(entry[category.source]) || displayValue(entry.regex);
        const checked = !store.excluded[category.id]?.includes(index);
        const options = category.id === 'terms' ? store.candidates.find((item) => item.src === source)?.options || [] : [];
        return <article className="extraction-rule-card" key={index} data-category={category.id}>
          <header><label className="glossary-checkbox"><input type="checkbox" checked={checked} disabled={store.busy} onChange={(event) => store.toggleEntry(category, index, event.target.checked)} />{t('gui.extraction.keepEntry')}</label>
            {category.id === 'terms' && typeof entry.count === 'number' && <span className="muted">{t('gui.extraction.frequency', { count: entry.count })}</span>}
            <button type="button" className="icon-button" disabled={store.busy} aria-label={t('gui.glossary.editNamed', { name: source })} onClick={() => setEditing({ index, entry })}><Pencil size={15} /></button></header>
          <GlossaryEntryDetails category={category} entry={entry} showSource={store.resultIncremental && store.settings.incremental} onEdit={!store.busy ? () => setEditing({ index, entry }) : undefined} />
          {category.id === 'terms' && <div className="extraction-translation-controls"><input aria-label={t('gui.extraction.translationFor', { term: source })} value={displayValue(entry.dst)} disabled={store.busy} placeholder={t('gui.extraction.translation')} onChange={(event) => store.updateTerm(index, { dst: event.target.value })} />
            {options.length > 0 && <select aria-label={t('gui.extraction.candidatesFor', { term: source })} value="" disabled={store.busy} onChange={(event) => { const option = options[Number(event.target.value)]; if (option) store.updateTerm(index, { dst: option.dst, info: option.info || entry.info || '' }); }}><option value="">{t('gui.extraction.chooseCandidate')}</option>{options.map((option, position) => <option key={position} value={position}>{option.dst}</option>)}</select>}</div>}
          {category.id === 'examples' && !displayValue(entry.dst) && <p className="extraction-review-notice">{t('gui.extraction.exampleNeedsTranslation')}</p>}
        </article>;
      })}{!shown.length && <p className="glossary-volume-empty">{t('gui.glossary.noMatches')}</p>}</div>
    </> : <div className="glossary-text-editor extraction-text-draft"><label htmlFor={`extraction-${category.id}`}>{t(`gui.glossary.category.${category.id}`)}</label>
      <textarea id={`extraction-${category.id}`} rows={12} disabled={store.busy} value={String(rules[category.data] || '')} onChange={(event) => store.updateText(category, event.target.value)} />
      <p className="field-hint">{t('gui.extraction.draftHint')}</p></div>}
    {editing && <GlossaryEntryEditor category={category} entry={editing.entry} active={active} busy={store.busy} allowEmptyTarget showSourceHistory={store.resultIncremental && store.settings.incremental}
      readOnlyFields={['src', 'original_name']}
      onClose={() => setEditing(undefined)} onApply={(entry) => { store.updateEntry(category, editing.index, entry); setEditing(undefined); }} />}
  </section>;
}
