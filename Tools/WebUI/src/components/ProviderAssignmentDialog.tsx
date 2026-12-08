import { useEffect, useId, useState } from 'react';
import { KeyRound, Languages, LoaderCircle, PenLine } from 'lucide-react';
import type { Provider, ProviderTask } from '../api/providerContracts';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';

export function ProviderAssignmentDialog({ provider, providers, active, busy, disabled, error, onClose, onConfirm }: {
  provider: Provider; providers: Provider[]; active: boolean; busy: boolean; disabled: boolean; error: string;
  onClose: () => void; onConfirm: (tasks: ProviderTask[]) => void;
}) {
  const [tasks, setTasks] = useState<ProviderTask[]>([]);
  const hintId = useId();
  useEffect(() => setTasks([]), [provider.id]);
  return <GlossaryDialog title={t('gui.providers.assignmentTitle')} icon={<KeyRound size={20} aria-hidden="true" />}
    active={active} busy={busy} onClose={onClose}>
    <form className="provider-assignment-dialog-form" aria-busy={busy} onSubmit={(event) => {
      event.preventDefault();
      if (tasks.length && !busy && !disabled) onConfirm(tasks);
    }}>
      <p className="glossary-dialog-copy provider-assignment-dialog-prompt">{t('gui.providers.assignmentPrompt', { name: provider.name })}</p>
      <p id={hintId} className="provider-assignment-dialog-hint">{t('gui.providers.assignmentHint')}</p>
      <fieldset className="provider-assignment-dialog-options" disabled={busy || disabled} aria-describedby={hintId}>
        <legend className="provider-assignment-dialog-legend">{t('gui.providers.useFor')}</legend>
        {(['translate', 'polish'] as const).map((task) => {
          const current = providers.find((item) => item.selected_for.includes(task));
          const Icon = task === 'translate' ? Languages : PenLine;
          return <label key={task} className="provider-assignment-dialog-option">
            <input type="checkbox" checked={tasks.includes(task)} onChange={(event) => {
              const checked = event.target.checked;
              setTasks((previous) => checked ? [...previous, task] : previous.filter((item) => item !== task));
            }} />
            <Icon size={19} aria-hidden="true" />
            <span><strong>{t('gui.providers.' + task)}</strong><small>{t('gui.providers.assignmentCurrent', {
              name: current?.name || t('gui.providers.assignmentUnset'),
            })}</small></span>
          </label>;
        })}
      </fieldset>
      {error && <Feedback message={error} />}
      <footer className="form-footer provider-assignment-dialog-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{t('gui.providers.cancel')}</button>
        <button type="submit" className="primary-button" disabled={busy || disabled || !tasks.length}>
          {busy && <LoaderCircle size={16} className="spin" aria-hidden="true" />}{t('gui.providers.assignmentConfirm')}
        </button>
      </footer>
    </form>
  </GlossaryDialog>;
}
