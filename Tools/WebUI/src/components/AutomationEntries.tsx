import { useEffect, useId, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { SchemaField } from './SchemaField';
import { t } from '../i18n';

type Entry = Record<string, unknown>;
type Field = { key: string; type: 'bool' | 'int' | 'string' | 'path' | 'choice' | 'list'; label: string; choices?: string[] };
const enabledField: Field = { key: 'enabled', type: 'bool', label: 'gui.automation.enableRule' };
const taskTypeField: Field = { key: 'task_type', type: 'choice', label: 'gui.automation.taskType', choices: ['translate', 'polish', 'all_in_one'] };
const advancedFields: Field[] = [
  { key: 'output_path', type: 'path', label: 'gui.automation.outputDirectory' },
  { key: 'profile', type: 'string', label: 'gui.automation.profile' },
  { key: 'rules_profile', type: 'string', label: 'gui.automation.rulesProfile' },
];
const scheduleFields: Field[] = [
  enabledField,
  { key: 'name', type: 'string', label: 'gui.automation.name' },
  { key: 'trigger_type', type: 'choice', label: 'gui.automation.triggerType', choices: ['scheduled', 'queue_added', 'queue_pending'] },
  { key: 'schedule', type: 'string', label: 'gui.automation.schedule' },
  { key: 'input_path', type: 'path', label: 'gui.automation.inputPath' },
  taskTypeField,
];
const watchFields: Field[] = [
  enabledField,
  { key: 'watch_path', type: 'path', label: 'gui.automation.watchPath' },
  taskTypeField,
  { key: 'file_patterns', type: 'list', label: 'gui.automation.patterns' },
  { key: 'auto_start', type: 'bool', label: 'gui.automation.autoStart' },
];
const watchAdvancedFields: Field[] = [
  ...advancedFields,
  { key: 'trigger_mode', type: 'choice', label: 'gui.automation.triggerMode', choices: ['file', 'folder'] },
  { key: 'watch_target_type', type: 'choice', label: 'gui.automation.watchTargetType', choices: ['file', 'folder', 'both'] },
  { key: 'recursive', type: 'bool', label: 'gui.automation.recursive' },
  { key: 'debounce_seconds', type: 'int', label: 'gui.automation.debounce' },
  { key: 'move_to_done', type: 'bool', label: 'gui.automation.moveDone' },
  { key: 'done_path', type: 'path', label: 'gui.automation.donePath' },
  { key: 'settle_existing', type: 'bool', label: 'gui.automation.settleExisting' },
  { key: 'series_incremental', type: 'bool', label: 'gui.automation.seriesIncremental' },
];
const structure = { choices: [], minimum: null, maximum: null };

function Patterns({ value, disabled, onChange }: { value: unknown; disabled: boolean; onChange: (value: string[]) => void }) {
  const id = useId();
  const serialized = Array.isArray(value) ? value.join('\n') : '';
  const [text, setText] = useState(serialized);
  const emitted = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (emitted.current !== serialized) setText(serialized);
    emitted.current = undefined;
  }, [serialized]);
  return <div className="schema-field" data-setting-key="file_patterns">
    <div className="schema-field-label"><label htmlFor={id}>{t('gui.automation.patterns')}</label></div>
    <div className="schema-field-control"><textarea id={id} rows={3} value={text} disabled={disabled} spellCheck={false}
      placeholder={'*.txt\n*.epub\n*.srt'} onChange={(event) => {
        const input = event.target.value;
        const patterns = input.split(/\r?\n/).map((pattern) => pattern.trim()).filter(Boolean);
        setText(input); emitted.current = patterns.join('\n'); onChange(patterns);
      }} /></div>
  </div>;
}

export function AutomationEntries({ kind, entries, disabled, profiles = [], rulesProfiles = [], onChange, onValidityChange }: {
  kind: 'scheduler' | 'watch_mode'; entries: unknown; disabled: boolean;
  profiles?: string[]; rulesProfiles?: string[];
  onChange: (entries: Entry[]) => void; onValidityChange: (message: string) => void;
}) {
  const items = Array.isArray(entries) ? entries as Entry[] : [];
  const errors = useRef(new Map<string, string>());
  const report = (key: string, message: string) => {
    if (message) errors.current.set(key, message); else errors.current.delete(key);
    onValidityChange([...errors.current.values()][0] || '');
  };
  const fields = kind === 'scheduler' ? scheduleFields : watchFields;
  const advanced = kind === 'scheduler' ? advancedFields : watchAdvancedFields;
  const update = (index: number, item: Entry) => onChange(items.map((current, position) => position === index ? item : current));
  const renderField = (field: Field, item: Entry, index: number) => {
    if (field.key === 'file_patterns') return <Patterns key={field.key} value={item[field.key]} disabled={disabled}
      onChange={(value) => update(index, { ...item, [field.key]: value })} />;
    const choices = field.key === 'profile' ? profiles : field.key === 'rules_profile' ? ['', ...rulesProfiles] : field.choices || [];
    return <SchemaField key={field.key} field={{ ...structure, ...field, type: choices.length ? 'choice' : field.type,
      choices, minimum: field.type === 'int' ? 0 : null }}
      label={t(field.label)} value={item[field.key]} disabled={disabled} onValidityChange={(message) => report(`${item.id}:${field.key}`, message)}
      onChange={(value) => update(index, { ...item, [field.key]: value })} />;
  };
  const add = () => {
    const base = { id: crypto.randomUUID(), enabled: false, task_type: 'translate', output_path: '', profile: 'default', rules_profile: '' };
    const entry = kind === 'scheduler' ? { ...base, name: t('gui.automation.newTask'), trigger_type: 'scheduled', schedule: '09:00', input_path: '' }
      : { ...base, watch_path: '', file_patterns: ['*.txt', '*.epub', '*.srt'], recursive: false, auto_start: false,
        debounce_seconds: 5, move_to_done: false, done_path: '', settle_existing: false, series_incremental: false, trigger_mode: 'file', watch_target_type: 'file' };
    onChange([...items, entry]);
  };
  return <div className="automation-entries">
    {items.length === 0 && <p className="muted">{t('gui.automation.noRules')}</p>}
    {items.map((item, index) => <details className="automation-entry" key={String(item.id || index)}>
      <summary><span title={String(item.name || item.watch_path || '')}>{String(item.name || item.watch_path || t('gui.automation.ruleNumber', { number: index + 1 }))}</span>
        <span className={`automation-entry-state${item.enabled ? ' is-enabled' : ''}`}>{t(item.enabled ? 'gui.common.enabled' : 'gui.common.disabled')}</span></summary>
      {fields.filter((field) => !(kind === 'scheduler' && (
        (item.trigger_type === 'queue_pending' && field.key === 'schedule')
        || (item.trigger_type !== 'scheduled' && ['input_path', 'task_type'].includes(field.key)))))
        .map((field) => renderField(field, item, index))}
      <details className="automation-advanced"><summary>{t('gui.settings.advanced')}</summary>
        {advanced.map((field) => renderField(field, item, index))}
        <details className="automation-advanced"><summary>{t('gui.automation.advanced')}</summary>
          <SchemaField field={{ ...structure, key: 'workflow_steps', type: 'list' }} label={t('gui.automation.workflowSteps')} value={item.workflow_steps || []}
            disabled={disabled} onValidityChange={(message) => report(`${item.id}:workflow`, message)} onChange={(value) => update(index, { ...item, workflow_steps: value })} />
          <SchemaField field={{ ...structure, key: 'full_rule', type: 'dict' }} label={t('gui.automation.fullRule')} value={item}
            disabled={disabled} onValidityChange={(message) => report(`${item.id}:full`, message)} onChange={(value) => update(index, value as Entry)} />
        </details>
      </details>
      <button type="button" className="text-button danger-button" disabled={disabled} onClick={() => {
        onChange(items.filter((_, position) => position !== index));
        for (const key of errors.current.keys()) if (key.startsWith(`${item.id}:`)) errors.current.delete(key);
        onValidityChange([...errors.current.values()][0] || '');
      }}><Trash2 size={15} />{t('gui.automation.removeRule')}</button>
    </details>)}
    <button type="button" className="text-button" disabled={disabled} onClick={add}><Plus size={15} />{kind === 'scheduler' ? t('gui.automation.addTask') : t('gui.automation.addWatch')}</button>
  </div>;
}
