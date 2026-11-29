import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { t } from '../i18n';
import { GlossaryDialog } from './GlossaryDialog';

export function ProviderModelPicker({ value, available, custom, disabled, active, onChange, onAdd }: {
  value: string; available: string[]; custom: string[]; disabled: boolean; active: boolean;
  onChange: (model: string) => void; onAdd: (model: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [model, setModel] = useState('');
  const [invalid, setInvalid] = useState('');
  const element = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const choices = [...new Set(available)];
  const additions = [...new Set([...custom, ...(value && !choices.includes(value) ? [value] : [])])].filter((item) => !choices.includes(item));
  useEffect(() => { if (!active || disabled) setOpen(false); }, [active, disabled]);
  useEffect(() => {
    if (!adding && restoreFocus.current) { restoreFocus.current = false; trigger.current?.focus(); }
  }, [adding]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!element.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const choose = (selected: string) => { onChange(selected); setOpen(false); trigger.current?.focus(); };
  const closeAdding = () => { restoreFocus.current = true; setAdding(false); };
  const option = (item: string) => <button type="button" key={item} role="option" aria-selected={value === item} className="provider-model-option" title={item} onClick={() => choose(item)}>
    <span>{item}</span>{value === item && <Check size={14} />}</button>;
  return <div ref={element} className="provider-model-picker" onKeyDown={(event) => {
    if (adding) {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closeAdding(); }
      return;
    }
    if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    if (open && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const options = [...(element.current?.querySelectorAll<HTMLButtonElement>('.provider-model-menu button') || [])];
      const index = options.indexOf(document.activeElement as HTMLButtonElement);
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      event.preventDefault(); options[target]?.focus();
    }
  }}>
    <button type="button" ref={trigger} id="provider-model" className="provider-model-trigger" aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={() => setOpen((value) => !value)}>
      <span className={value ? '' : 'muted'}>{value || t('gui.providers.modelPlaceholder')}</span><ChevronDown size={16} /></button>
    {open && <div className="provider-model-menu">
      <button type="button" className="provider-model-add" onClick={() => { setOpen(false); setModel(''); setInvalid(''); setAdding(true); }}><Plus size={15} />{t('gui.providers.addModel')}</button>
      <div role="listbox" aria-label={t('gui.providers.model')}>
        <div className="provider-model-group" role="group" aria-label={t('gui.providers.availableModels')}><span className="provider-model-group-label">{t('gui.providers.availableModels')}</span>
          {choices.length ? choices.map(option) : <p className="provider-model-empty">{t('gui.providers.modelsEmpty')}</p>}</div>
        {additions.length > 0 && <div className="provider-model-group" role="group" aria-label={t('gui.providers.customModels')}><span className="provider-model-group-label">{t('gui.providers.customModels')}</span>{additions.map(option)}</div>}
      </div>
    </div>}
    {adding && createPortal(<GlossaryDialog title={t('gui.providers.addModel')} active={active} onClose={closeAdding}>
      <form onSubmit={(event) => {
        event.preventDefault(); event.stopPropagation(); const name = model.trim();
        if (!name) { setInvalid(t('gui.providers.modelIdRequired')); return; }
        if ([...choices, ...additions].includes(name)) { setInvalid(t('gui.providers.modelExists')); return; }
        if (disabled) return;
        onAdd(name); closeAdding();
      }}>
        <div className="field"><label htmlFor="provider-model-id">{t('gui.providers.modelId')}</label><input id="provider-model-id" autoFocus maxLength={256} required value={model}
          disabled={disabled} aria-invalid={!!invalid} onChange={(event) => { setModel(event.target.value); setInvalid(''); }} />{invalid && <span className="field-error">{invalid}</span>}</div>
        <footer className="form-footer"><button type="button" className="secondary-button" onClick={closeAdding}>{t('gui.providers.cancel')}</button>
          <button type="submit" className="primary-button" disabled={disabled || !model.trim()}>{t('gui.providers.create')}</button></footer>
      </form>
    </GlossaryDialog>, document.body)}
  </div>;
}
