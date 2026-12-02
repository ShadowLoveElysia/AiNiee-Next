import { useEffect, useRef, useState } from 'react';
import { ApiClient, ApiError, errorMessage } from '../api/client';
import type { TaskControlAction, TaskControlReceipt, TaskStatus } from '../api/contracts';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { fileName } from './FileImport';

const text = (key: string, values?: Record<string, string | number>) => t(`gui.taskRun.${key}`, values);
const pending = (receipt?: TaskControlReceipt | null) => receipt?.status === 'queued' || receipt?.status === 'delivered';
const reasons = new Set(['not_ready', 'pause_draining', 'limit_reached', 'file_changed', 'no_backup_api', 'switch_failed']);

export function TaskRunControls({ api, status, disabled, active }: { api: ApiClient; status: TaskStatus; disabled: boolean; active: boolean }) {
  const [local, setLocal] = useState<TaskControlReceipt>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [confirmFile, setConfirmFile] = useState('');
  const submitRequest = useRef<AbortController | undefined>(undefined);
  const { control, task_id: taskId } = status;
  const receipt = local && (!control?.last_command || local.command_id === control.last_command.command_id
    || pending(local)) ? local : control?.last_command;
  const commandId = pending(receipt) ? receipt?.command_id : undefined;
  const state = control?.state;
  const ready = !disabled && active && status.status === 'running' && !!control && !sending && !commandId;

  useEffect(() => () => submitRequest.current?.abort(), []);
  useEffect(() => {
    if (!active || !commandId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await api.request<TaskControlReceipt>(`/task/control/${encodeURIComponent(commandId)}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!pending(result)) { setLocal(result); setError(''); return; }
        setLocal(result);
        timer = setTimeout(() => void poll(), 750);
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 404) {
          setLocal(undefined);
          setError(text('unknown_result'));
          return;
        }
        setError(errorMessage(failure));
        timer = setTimeout(() => void poll(), 2000);
      }
    };
    timer = setTimeout(() => void poll(), 450);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, api, commandId]);

  const submit = async (action: TaskControlAction, expectedFile?: string) => {
    if (!ready || !taskId || submitRequest.current) return;
    if (expectedFile && expectedFile !== state?.file) { setError(text('file_changed')); setConfirmFile(''); return; }
    const controller = new AbortController();
    submitRequest.current = controller;
    setSending(true); setError(''); setConfirmFile('');
    try {
      const result = await api.request<TaskControlReceipt>('/task/control', { method: 'POST', signal: controller.signal, body: {
        task_id: taskId, action, expected_context_id: control!.context_id, ...(expectedFile ? { expected_file: expectedFile } : {}),
      } });
      if (!controller.signal.aborted) setLocal(result);
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally {
      if (submitRequest.current === controller) submitRequest.current = undefined;
      if (!controller.signal.aborted) setSending(false);
    }
  };

  const batchLimit = state?.token_mode ? state.tokens_limit : state?.lines_limit;
  const batchLabel = state?.token_mode ? text('tokens_per_segment') : text('lines_per_segment');
  const action = (key: TaskControlAction, enabled: boolean, label = text(key)) =>
    <button type="button" className="secondary-button" disabled={!ready || !enabled} aria-label={text(key)} onClick={() => void submit(key)}>{label}</button>;
  return <section className="task-run-controls" aria-label={text('controls')}>
    <h3>{text('controls')}</h3>
    {!control ? <p className="muted">{text('controls_unavailable')}</p> : <>
      <div className="task-run-controls-row">
        {state?.paused ? action('resume', !!state.can_resume) : action('pause', !!state?.can_pause)}
        <button type="button" className="secondary-button" disabled={!ready || !state?.can_skip || !state.file}
          onClick={() => setConfirmFile(state?.file || '')}>{text('skip_file')}</button>
        {action('switch_api', !!state?.can_switch_api)}
        {state?.provider && <span className="muted">{text('provider', { provider: state.provider })}</span>}
      </div>
      <div className="task-run-controls-row">
        <div className="task-run-stepper" role="group" aria-label={text('concurrency')}>
          <span>{text('concurrency')}</span>
          {action('decrease_threads', !!state?.can_adjust_threads && (state.threads ?? 0) > 1, '−')}
          <output>{state?.threads ?? '—'}</output>
          {action('increase_threads', !!state?.can_adjust_threads && (state.threads ?? 100) < (state.thread_ceiling ?? 100), '+')}
        </div>
        <div className="task-run-stepper" role="group" aria-label={batchLabel}>
          <span>{batchLabel}</span>
          {action('decrease_batch', !!state?.can_adjust_batch && (batchLimit ?? 0) > (state.token_mode ? 400 : 1), '−')}
          <output>{batchLimit ?? '—'}</output>
          {action('increase_batch', !!state?.can_adjust_batch && (batchLimit ?? Infinity) < (state.token_mode ? 16000 : 100), '+')}
        </div>
      </div>
      <p className="muted task-run-control-note">{text('batch_next_round')}</p>
    </>}
    <div className="task-run-receipt" aria-live="polite">
      {state?.pause_pending && <p>{text('pause_draining')}</p>}
      {sending && <p>{text('sending')}</p>}
      {receipt && <p>{text('receipt', { action: text(receipt.action), status: text(receipt.status) })}
        {receipt.reason && reasons.has(receipt.reason) && <span> · {text(receipt.reason)}</span>}</p>}
    </div>
    {error && <Feedback message={error} />}
    {confirmFile && <GlossaryDialog active={active} title={text('skip_file')} onClose={() => setConfirmFile('')}>
      <p>{text('skip_confirm', { file: fileName(confirmFile) })}</p>
      <footer className="form-footer">
        <button type="button" className="secondary-button" onClick={() => setConfirmFile('')}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={!ready || !state?.can_skip || state.file !== confirmFile}
          onClick={() => void submit('skip_file', confirmFile)}>{text('skip_file')}</button>
      </footer>
    </GlossaryDialog>}
  </section>;
}
