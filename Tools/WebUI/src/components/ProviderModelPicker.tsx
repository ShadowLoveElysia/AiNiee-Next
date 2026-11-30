import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, PlugZap } from 'lucide-react';
import { t } from '../i18n';
import { GlossaryDialog } from './GlossaryDialog';
import { GroupedSelect } from './GroupedSelect';

export function ProviderModelPicker({ value, available, custom, disabled, active, onChange, onAdd, onTest, testingModel, testDisabled }: {
  value: string; available: string[]; custom: string[]; disabled: boolean; active: boolean;
  onChange: (model: string) => void; onAdd: (model: string) => void;
  onTest?: (model: string) => void; testingModel?: string; testDisabled?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [model, setModel] = useState('');
  const [invalid, setInvalid] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const choices = [...new Set(available)];
  const additions = [...new Set([...custom, ...(value && !choices.includes(value) ? [value] : [])])].filter((item) => !choices.includes(item));
  useEffect(() => { if (!adding && restoreFocus.current) { restoreFocus.current = false; trigger.current?.focus(); } }, [adding]);
  const closeAdding = () => { restoreFocus.current = true; setAdding(false); };
  return <>
    <GroupedSelect id="provider-model" label={t('gui.providers.model')} value={value} disabled={disabled} active={active} triggerRef={trigger}
      placeholder={t('gui.providers.modelPlaceholder')} onSelect={onChange} createLabel={t('gui.providers.addModel')}
      onCreate={() => { setModel(''); setInvalid(''); setAdding(true); }} groups={[
        { label: t('gui.providers.availableModels'), options: choices.map((value) => ({ value, label: value })) },
        ...(additions.length ? [{ label: t('gui.providers.customModels'), options: additions.map((value) => ({ value, label: value })) }] : []),
      ]} trailing={onTest ? (item) => <button type="button" className="icon-button provider-test" disabled={testDisabled || !!testingModel}
        title={t(testDisabled ? 'gui.providers.saveBeforeTest' : 'gui.providers.testModel', { model: item })} aria-label={t('gui.providers.testModel', { model: item })}
        onClick={() => onTest(item)}>{testingModel === item ? <LoaderCircle size={15} className="spin" /> : <PlugZap size={15} />}</button> : undefined} />
    {adding && createPortal(<GlossaryDialog title={t('gui.providers.addModel')} active={active} onClose={closeAdding}>
      <form onSubmit={(event) => {
        event.preventDefault(); event.stopPropagation(); const name = model.trim();
        if (!name) { setInvalid(t('gui.providers.modelIdRequired')); return; }
        if ([...choices, ...additions].includes(name)) { setInvalid(t('gui.providers.modelExists')); return; }
        if (disabled) return;
        onAdd(name); closeAdding();
      }} onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeAdding(); }
      }}>
        <div className="field"><label htmlFor="provider-model-id">{t('gui.providers.modelId')}</label><input id="provider-model-id" autoFocus maxLength={256} required value={model}
          disabled={disabled} aria-invalid={!!invalid} onChange={(event) => { setModel(event.target.value); setInvalid(''); }} />{invalid && <span className="field-error">{invalid}</span>}</div>
        <footer className="form-footer"><button type="button" className="secondary-button" onClick={closeAdding}>{t('gui.providers.cancel')}</button>
          <button type="submit" className="primary-button" disabled={disabled || !model.trim()}>{t('gui.providers.create')}</button></footer>
      </form>
    </GlossaryDialog>, document.body)}
  </>;
}
