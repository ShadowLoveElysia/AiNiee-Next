import { useEffect, useState } from 'react';
import { Check, History } from 'lucide-react';
import type { RuleEntry } from '../api/glossaryContracts';
import { t } from '../i18n';
import { GlossaryDialog } from './GlossaryDialog';
import { Feedback } from './Feedback';
import { displayValue, entryFields, type RuleCategory } from './glossaryFields';

export function GlossaryEntryEditor({ category, entry, onApply, onClose, active, title, busy = false, error, readOnlyFields = [], allowEmptyTarget = false, showSourceHistory = true }: {
  category: RuleCategory; entry?: RuleEntry; onApply: (entry: RuleEntry) => void; onClose: () => void; active: boolean;
  title?: string; busy?: boolean; error?: string; readOnlyFields?: string[];
  allowEmptyTarget?: boolean;
  showSourceHistory?: boolean;
}) {
  const [draft, setDraft] = useState<RuleEntry>(() => structuredClone(entry || {}));
  const [listDrafts, setListDrafts] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const fields = entryFields(category);
  const required = (field: typeof fields[number]) => field.required && !(allowEmptyTarget && category.id === 'examples' && field.key === 'dst');
  const missing = fields.filter((field) => required(field) && !displayValue(draft[field.key]).trim());
  const history = Array.isArray(entry?.history) ? entry.history : [];
  useEffect(() => {
    if (!touched) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [touched]);
  const change = (key: string, value: unknown) => { setDraft((current) => ({ ...current, [key]: value })); setTouched(true); setDiscard(false); };
  const close = () => { if (touched) setDiscard(true); else onClose(); };
  return <GlossaryDialog title={title || t(entry ? 'gui.glossary.editEntry' : 'gui.glossary.addEntry')} onClose={close} active={active} busy={busy}>
    <form onSubmit={(event) => {
      event.preventDefault(); setAttempted(true);
      if (busy || missing.length) return;
      const applied = { ...draft };
      for (const [key, value] of Object.entries(listDrafts)) applied[key] = value.split('\n').map((line) => line.trim()).filter(Boolean);
      onApply(applied);
    }}>
      <fieldset className="glossary-editor-fields" disabled={busy}>
        {fields.map((field) => {
          const value = draft[field.key];
          const isList = field.list || field.key === 'markers' && Array.isArray(value);
          const text = listDrafts[field.key] ?? (isList && Array.isArray(value) ? value.join('\n') : displayValue(value));
          const invalid = attempted && missing.includes(field);
          const id = `glossary-entry-${field.key}`;
          const update = (value: string) => {
            if (isList) { setListDrafts((current) => ({ ...current, [field.key]: value })); setTouched(true); setDiscard(false); }
            else change(field.key, value);
          };
          return <div className={`field${field.multiline ? ' full-width' : ''}`} key={field.key}>
            <label htmlFor={id}>{t(`gui.glossary.field.${field.label}`)}{required(field) && <span aria-hidden="true"> *</span>}</label>
            {field.multiline ? <textarea id={id} value={text} rows={field.list ? 3 : 4} aria-invalid={invalid} readOnly={readOnlyFields.includes(field.key)} onChange={(event) => update(event.target.value)} />
              : <input id={id} value={text} aria-invalid={invalid} readOnly={readOnlyFields.includes(field.key)} onChange={(event) => update(event.target.value)} />}
            {isList && <span className="field-hint">{t('gui.glossary.onePerLine')}</span>}
            {invalid && <span className="field-error">{t('gui.glossary.required')}</span>}
          </div>;
        })}
        {category.id === 'exclusions' && <details className="full-width"><summary>{t('gui.glossary.advanced')}</summary>
          <div className="field"><label htmlFor="glossary-entry-regex">{t('gui.glossary.regex')}</label><input id="glossary-entry-regex" value={displayValue(draft.regex)}
            onChange={(event) => change('regex', event.target.value)} /></div></details>}
      </fieldset>
      {showSourceHistory && (history.length > 0 || entry?.source != null || entry?.volume != null) && <details className="glossary-history">
        <summary><History size={15} />{t('gui.glossary.sourceHistory')}</summary>
        {history.length > 0 && <p className="muted">{t('gui.glossary.historyHint')}</p>}
        <dl><div><dt>{t('gui.glossary.field.origin')}</dt><dd>{displayValue(entry?.source) || '—'}</dd></div>
          <div><dt>{t('gui.glossary.field.volume')}</dt><dd>{displayValue(entry?.volume) || '—'}</dd></div></dl>
        {history.map((item: RuleEntry, index: number) => <div className="glossary-history-entry" key={index}>
          <strong>{t('gui.glossary.volumeLabel', { volume: displayValue(item.volume) || '—' })}</strong>
          <p>{displayValue(item.dst || item.translated_name || item.content)}</p>
          <p className="muted">{displayValue(item.info || item.additional_info || item.source)}</p>
        </div>)}
      </details>}
      {discard && <div className="glossary-discard" role="alert"><span>{t('gui.glossary.discardEntry')}</span>
        <button type="button" className="text-button" onClick={() => setDiscard(false)}>{t('gui.glossary.keepEditing')}</button>
        <button type="button" className="text-button danger" onClick={onClose}>{t('gui.glossary.discard')}</button></div>}
      {error && <Feedback message={error} />}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={close}>{t('gui.glossary.cancel')}</button>
        <button type="submit" className="primary-button" disabled={busy}><Check size={16} />{t('gui.glossary.apply')}</button></footer>
    </form>
  </GlossaryDialog>;
}
