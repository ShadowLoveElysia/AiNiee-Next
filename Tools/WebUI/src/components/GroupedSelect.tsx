import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';

export interface SelectGroup { label: string; options: { value: string; label: string }[] }

export function GroupedSelect({ id, label, value, groups, placeholder, disabled = false, active = true, onSelect,
  onCreate, createLabel, trailing, renderOption, className = '', triggerContent, triggerRef: suppliedRef }: {
  id?: string; label: string; value: string; groups: SelectGroup[]; placeholder?: string; disabled?: boolean; active?: boolean;
  onSelect: (value: string) => void; onCreate?: () => void; createLabel?: string; trailing?: (value: string) => ReactNode;
  renderOption?: (value: string, label: string) => ReactNode;
  className?: string; triggerContent?: ReactNode; triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const element = useRef<HTMLDivElement>(null);
  const internalRef = useRef<HTMLButtonElement>(null);
  const trigger = suppliedRef || internalRef;
  const selected = groups.flatMap((group) => group.options).find((option) => option.value === value);
  useEffect(() => { if (!active || disabled) setOpen(false); }, [active, disabled]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!element.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <div ref={element} className={`provider-model-picker grouped-select ${className}`} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    if (!open || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const options = [...(element.current?.querySelectorAll<HTMLButtonElement>('.provider-model-menu button:not(:disabled)') || [])];
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
    event.preventDefault(); options[target]?.focus();
  }}>
    <button type="button" ref={trigger} id={id} className="provider-model-trigger" aria-label={label} aria-haspopup="listbox" aria-expanded={open} disabled={disabled}
      onClick={() => setOpen((current) => !current)}>{triggerContent || <><span>{selected?.label || placeholder || value}</span><ChevronDown size={16} /></>}</button>
    {open && <div className="provider-model-menu">
      {onCreate && <button type="button" className="provider-model-add" onClick={() => { trigger.current?.focus(); setOpen(false); onCreate(); }}><Plus size={15} />{createLabel}</button>}
      <div role="listbox" aria-label={label}>{groups.map((group) => <div className="provider-model-group" role="group" aria-label={group.label} key={group.label}>
        <span className="provider-model-group-label">{group.label}</span>{group.options.map((option) => <div key={option.value} role="option" aria-selected={value === option.value}
          className={`provider-model-option-row ${value === option.value ? 'is-selected' : ''}`}><button type="button" className="provider-model-option" title={option.label}
            onClick={() => { onSelect(option.value); setOpen(false); trigger.current?.focus(); }}><span>{renderOption ? renderOption(option.value, option.label) : option.label}</span>{value === option.value && <Check size={14} />}</button>{trailing?.(option.value)}</div>)}</div>)}</div>
    </div>}
  </div>;
}
