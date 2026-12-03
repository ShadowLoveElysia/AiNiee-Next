import { useEffect, useRef, useState } from 'react';
import { Clock3, FolderSearch, Play, RefreshCw, RotateCcw, Settings2, Square } from 'lucide-react';
import type { ApiClient } from '../api/client';
import type { AutomationFile, AutomationFileSnapshot, AutomationLog, AutomationRun } from '../api/automationContracts';
import { useAutomation } from '../api/useAutomation';
import { useResource } from '../api/useResource';
import { Feedback, QuietLoading } from '../components/Feedback';
import { GlossaryDialog } from '../components/GlossaryDialog';
import { AutomationSettings } from '../components/AutomationSettings';
import { getIntlLocale, t } from '../i18n';
import './automation.css';

type Kind = 'scheduler' | 'watch';
type Confirmation = { type: 'start' | 'stop'; kind: Kind } | { type: 'trigger'; id: string } | { type: 'runStop'; id: string };

function time(value?: string | number | null): string {
  if (!value) return '—';
  const date = new Date(typeof value === 'number' ? value * 1000 : value.replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(getIntlLocale());
}

function Status({ status }: { status?: string }) {
  const value = status === 'success' ? 'completed' : status || 'unknown';
  const tone = ['failed', 'error', 'partial', 'partial_failure'].includes(value) ? 'error'
    : ['running', 'processing', 'completed', 'done'].includes(value) ? 'green' : '';
  const label = value === 'unknown' ? t('gui.automationRun.unknown') : value === 'skipped' ? t('gui.automationRun.skipped')
    : t(`watch_status_${value}`, undefined, t(`gui.tasks.status.${value}`, undefined, t(`task_status_${value}`, undefined, value)));
  return <span className={`status-badge ${tone}`} title={label}><span />{label}</span>;
}

function Logs({ logs }: { logs: AutomationLog[] }) {
  if (!logs.length) return <p className="muted">{t('gui.automationRun.noLogs')}</p>;
  return <ol className="automation-log-list">{logs.map((log, index) => <li key={index} className={log.level === 'error' || log.type === 'error' ? 'log-error' : ''}>
    <time>{time(log.time || log.timestamp || log.updated_at)}</time><span>{log.message}</span>
  </li>)}</ol>;
}

function Run({ run, owned, disabled, stop }: { run: AutomationRun; owned: boolean; disabled: boolean; stop: () => void }) {
  const id = run.task_id || run.run_id;
  const total = run.stats?.totalProgress || 0;
  const percent = total > 0 ? (run.stats?.completedProgress || 0) * 100 / total : run.percent;
  return <details className="automation-run">
    <summary><span>{run.task_name || run.file_name || run.input_path || id || t('gui.automationRun.unknown')}</span><Status status={run.status} /></summary>
    <div className="automation-run-body">
      <dl className="automation-metadata">
        {id && <div><dt>{t('gui.automationRun.taskId')}</dt><dd>{id}</dd></div>}
        {run.input_path && <div><dt>{t('gui.automation.inputPath')}</dt><dd>{run.input_path}</dd></div>}
        {run.output_path && <div><dt>{t('gui.tasks.output')}</dt><dd>{run.output_path}</dd></div>}
        {run.stats?.currentFile && <div><dt>{t('gui.tasks.input_file')}</dt><dd>{run.stats.currentFile}</dd></div>}
        {run.workflow && <div><dt>{t('gui.automationRun.workflow')}</dt><dd>{run.workflow}</dd></div>}
        {!!run.step_total && <div><dt>{t('gui.automationRun.workflow')}</dt><dd>{run.step_index || 0} / {run.step_total} {run.step_name}</dd></div>}
        <div><dt>{t('gui.automationRun.lastActivity')}</dt><dd>{time(run.updated_at || run.finished_at || run.started_at || run.created_at)}</dd></div>
      </dl>
      {typeof percent === 'number' && Number.isFinite(percent) && <progress max={100} value={Math.max(0, Math.min(percent, 100))} aria-label={t('gui.tasks.progress')} />}
      {run.message && <p>{run.message}</p>}
      {run.owned === false && <p className="muted">{t('gui.automationRun.externalRun')}</p>}
      {owned && run.running && <button type="button" className="text-button danger-button" disabled={disabled} onClick={stop}><Square size={14} />{t('gui.automationRun.stopRun')}</button>}
      {!!run.logs?.length && <Logs logs={run.logs} />}
    </div>
  </details>;
}

export function Automation({ api, active }: { api: ApiClient; active: boolean }) {
  const store = useAutomation(api, active);
  const files = useResource<{ snapshots: AutomationFileSnapshot[] }>(api, '/automation/watch/files?limit_per_rule=100&include_unmatched=false', active);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [eventTriggers, setEventTriggers] = useState(true);
  const [stopTasks, setStopTasks] = useState(false);
  const [notice, setNotice] = useState('');
  const [source, setSource] = useState('all');
  const [level, setLevel] = useState('all');
  const [configurationEditing, setConfigurationEditing] = useState(true);
  const settingsHeading = useRef<HTMLHeadingElement>(null);
  const { data, errors, disabled } = store;
  const status = data.status;
  const settingsDisabled = !active || !status || data.mode?.mode !== 'full' || !!errors.mode || !!errors.status
    || !!store.pending || status.scheduler.running || status.watch.running;
  const matchedFiles = files.data?.snapshots.flatMap((snapshot) => snapshot.files.map((file) => ({ ...file, watchPath: snapshot.watch_path }))) || [];
  useEffect(() => { if (!active) setConfirmation(undefined); }, [active]);
  const ask = (value: Confirmation) => {
    store.clearActionError(); setStopTasks(false); setEventTriggers(true); setNotice(''); setConfirmation(value);
  };
  const reload = () => { store.reload(); files.retry(); };
  const requeue = async (file: AutomationFile) => {
    if (files.loading || files.error || errors.rules || configurationEditing) return;
    setNotice('');
    if (await store.perform('/automation/watch/requeue', { rule_id: file.rule_id, file_path: file.path, auto_start: false })) {
      setNotice(t('gui.automationRun.queued')); files.retry();
    }
  };
  const selectedSchedule = confirmation?.type === 'trigger' ? data.schedules?.find((item) => item.id === confirmation.id) : undefined;
  const selectedRun = confirmation?.type === 'runStop' ? data.runs?.runs.find((item) => item.task_id === confirmation.id && item.owned !== false) : undefined;
  const manager = confirmation && 'kind' in confirmation ? status?.[confirmation.kind] : undefined;
  const managerError = confirmation && 'kind' in confirmation ? errors[confirmation.kind === 'scheduler' ? 'schedules' : 'rules'] : undefined;
  const validConfirmation = confirmation?.type === 'trigger' ? !!selectedSchedule && !errors.schedules
    : confirmation?.type === 'runStop' ? !!selectedRun?.running && !!status?.owned_task_ids.includes(confirmation.id) && !errors.runs
    : confirmation?.type === 'start' ? !!manager && !manager.running && manager.enabled_count > 0 && !managerError
    : confirmation?.type === 'stop' ? !!manager?.running : false;
  const execute = async () => {
    if (!confirmation || !validConfirmation || (configurationEditing && ['start', 'trigger'].includes(confirmation.type))) return;
    let path: string;
    let body: unknown;
    if (confirmation.type === 'trigger') path = `/automation/scheduler/tasks/${encodeURIComponent(confirmation.id)}/trigger`;
    else if (confirmation.type === 'runStop') path = `/automation/runs/${encodeURIComponent(confirmation.id)}/stop`;
    else {
      path = `/automation/${confirmation.kind}/${confirmation.type}`;
      body = confirmation.type === 'start' ? { confirmed: true, event_triggers: eventTriggers } : { stop_tasks: stopTasks };
    }
    if (await store.perform(path, body)) {
      setConfirmation(undefined); setNotice(t('gui.automationRun.actionDone')); files.retry();
    }
  };
  const dialogTitle = confirmation?.type === 'trigger' ? t('gui.automationRun.confirmTrigger')
    : confirmation?.type === 'runStop' ? t('gui.automationRun.stopRun')
    : confirmation ? t(confirmation.type === 'start' ? 'gui.automationRun.confirmStart' : 'gui.automationRun.confirmStop', { kind: t(`gui.automationRun.${confirmation.kind}`) }) : '';
  const logs = (['scheduler', 'watch'] as const).flatMap((kind) => (data.logs?.[kind] || []).map((log) => ({ ...log, source: kind })))
    .filter((log) => (source === 'all' || log.source === source) && (level === 'all' || log.level === level))
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''));

  return <div className="page automation-page">
    <header className="page-heading automation-heading"><h1>{t('gui.automationRun.title')}</h1><div className="automation-actions">
      <button type="button" className="secondary-button" onClick={() => {
        settingsHeading.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); settingsHeading.current?.focus({ preventScroll: true });
      }}><Settings2 size={16} />{t('gui.automationRun.settings')}</button>
      <button type="button" className="text-button" disabled={!!store.pending || store.refreshing} onClick={reload}><RefreshCw size={16} />{t('gui.automationRun.refresh')}</button>
    </div></header>
    {(errors.mode || errors.status) && <Feedback stale message={errors.mode || errors.status!} retry={store.reload} />}
    {store.actionError && !confirmation && <Feedback message={store.actionError} />}
    {data.mode?.mode === 'monitor' && <p className="muted">{t('gui.automationRun.readOnly')}</p>}
    {notice && <p role="status" className="automation-notice">{notice} <a href="#/tasks">{t('gui.automationRun.tasks')}</a></p>}
    {!status && !errors.status && <QuietLoading label={t('gui.common.loading')} />}
    <div className="automation-layout"><div className="automation-main">
    <div className="automation-managers">
      {(['scheduler', 'watch'] as const).map((kind) => {
        const manager = status?.[kind];
        const error = kind === 'scheduler' ? errors.schedules : errors.rules;
        const count = kind === 'scheduler' ? status?.scheduler.task_count : status?.watch.rule_count;
        const Icon = kind === 'scheduler' ? Clock3 : FolderSearch;
        return <section key={kind} className="panel automation-manager" aria-label={t(`gui.automationRun.${kind}`)}>
          <header className="automation-section-heading"><h2><Icon size={19} />{t(`gui.automationRun.${kind}`)}</h2>
            {manager && <span className={`status-badge ${manager.running ? 'green' : ''}`}><span />{t(manager.running ? 'gui.automationRun.running' : 'gui.automationRun.stopped')}</span>}
          </header>
          <div className="automation-manager-controls"><p className="muted">{manager ? t('gui.automationRun.enabledCount', { enabled: manager.enabled_count, total: count || 0 }) : '—'}</p>
            <button type="button" className={manager?.running ? 'secondary-button' : 'primary-button'} disabled={disabled || !manager || (!manager.running && (!!error || !manager.enabled_count || configurationEditing))}
              onClick={() => ask({ type: manager?.running ? 'stop' : 'start', kind })}>{manager?.running ? <Square size={15} /> : <Play size={15} />}{t(manager?.running ? 'gui.automationRun.stop' : 'gui.automationRun.start')}</button>
          </div>
          {error && <Feedback stale message={error} retry={store.reload} />}
          <details className="automation-rule-list"><summary>{t('gui.automationRun.ruleDetails')}</summary>
            {kind === 'scheduler' ? <>
              {data.schedules?.length === 0 && <p className="muted">{t('gui.automationRun.noSchedules')}</p>}
              {data.schedules?.map((item) => <article key={item.id} className="automation-rule">
                <div className="automation-rule-heading"><strong>{item.name || item.id}</strong><span className="muted">{t(item.enabled ? 'gui.common.enabled' : 'gui.common.disabled')}</span></div>
                <p className="muted">{t(`scheduler_trigger_${item.trigger_type}`, undefined, item.trigger_type)}{item.schedule && ` · ${item.schedule}`}</p>
                {item.input_path && <p className="automation-path">{item.input_path}</p>}
                <dl className="automation-metadata">
                  <div><dt>{t('gui.automationRun.nextRun')}</dt><dd>{time(item.next_run)}</dd></div>
                  <div><dt>{t('gui.automationRun.lastRun')}</dt><dd>{time(item.last_run)}</dd></div>
                  <div><dt>{t('gui.automationRun.runCount')}</dt><dd>{item.run_count || 0}</dd></div>
                </dl>
                {item.pending_event && <p className="muted">{t('gui.automationRun.eventPending', { count: item.pending_event_count || 0 })}</p>}
                <div className="automation-rule-heading"><Status status={item.last_status || 'idle'} /><button type="button" className="text-button"
                  onClick={() => ask({ type: 'trigger', id: item.id })} disabled={disabled || !!errors.schedules || configurationEditing}><Play size={14} />{t('gui.automationRun.trigger')}</button></div>
              </article>)}
            </> : <>
              {data.rules?.length === 0 && <p className="muted">{t('gui.automationRun.noRules')}</p>}
              {data.rules?.map((item) => <article key={item.id} className="automation-rule">
                <div className="automation-rule-heading"><strong className="automation-path">{item.watch_path}</strong><span className="muted">{t(item.enabled ? 'gui.common.enabled' : 'gui.common.disabled')}</span></div>
                <p className="muted">{item.file_patterns.join(', ')}</p>
                <dl className="automation-metadata"><div><dt>{t('gui.automationRun.lastActivity')}</dt><dd>{time(item.last_activity)}</dd></div></dl>
                <p className="muted">{t('gui.automationRun.filesProcessed', { count: item.files_processed || 0 })}</p>
              </article>)}
            </>}
          </details>
        </section>;
      })}
    </div>
    <section className="panel automation-files" aria-label={t('gui.automationRun.watchFiles')}>
      <header className="automation-section-heading"><h2>{t('gui.automationRun.watchFiles')}</h2><button type="button" className="text-button" disabled={files.loading || !!store.pending}
        onClick={files.retry}><RefreshCw size={15} />{t('gui.automationRun.scan')}</button></header>
      {files.error && <Feedback stale={!!files.data} message={files.error} retry={files.retry} />}
      {files.loading && <QuietLoading label={t('gui.automationRun.scan')} />}
      {files.data?.snapshots.some((snapshot) => snapshot.truncated) && <p className="muted">{t('gui.automationRun.truncated')}</p>}
      {matchedFiles.length > 0 ? <div className="automation-table-overflow"><div className="automation-table-scroll" tabIndex={0} aria-label={t('gui.automationRun.watchFiles')}><table>
          <thead><tr><th>{t('gui.automationRun.path')}</th><th>{t('gui.automationRun.status')}</th><th>{t('gui.automationRun.workflow')}</th><th><span className="sr-only">{t('gui.automationRun.requeue')}</span></th></tr></thead>
          <tbody>{matchedFiles.map((file) => <tr key={`${file.rule_id}:${file.path}`}><td title={file.path}><span className="automation-file-name">{file.file}</span><small className="automation-file-rule" title={file.watchPath}>{file.watchPath}</small></td><td><Status status={file.status} /></td><td title={file.workflow}>{file.workflow || '—'}</td>
            <td>{file.matched && file.path_type === 'file' && ['failed', 'error', 'partial', 'stopped', 'interrupted'].includes(file.status) && <button type="button" className="icon-button"
              aria-label={t('gui.automationRun.requeue')} title={t('gui.automationRun.requeue')}
              disabled={disabled || files.loading || !!files.error || !!errors.rules || configurationEditing} onClick={() => void requeue(file)}><RotateCcw size={15} /></button>}</td></tr>)}</tbody>
        </table></div></div> : files.data && <p className="automation-empty-files muted">{t(files.data.snapshots.length ? 'gui.automationRun.noFiles' : 'gui.automationRun.noRules')}</p>}
    </section>
    <section className="panel automation-runs" aria-label={t('gui.automationRun.runs')}>
      <header className="automation-section-heading"><h2>{t('gui.automationRun.runs')}</h2><span className="muted">{t('gui.automationRun.activeRuns', { count: data.runs?.runs.filter((run) => run.owned !== false && run.running && status?.owned_task_ids.includes(run.task_id || '')).length || 0 })}</span></header>
      {errors.runs && <Feedback stale={!!data.runs} message={errors.runs} retry={store.reload} />}
      {data.runs?.runs.length === 0 && <p className="muted">{t('gui.automationRun.noRuns')}</p>}
      {data.runs?.runs.map((run, index) => <Run key={`${run.owned === false ? 'archive' : 'owned'}:${run.task_id || run.run_id || index}`} run={run}
        owned={run.owned !== false && !!status?.owned_task_ids.includes(run.task_id || '')} disabled={disabled || !!errors.runs} stop={() => ask({ type: 'runStop', id: run.task_id! })} />)}
    </section>
    <section className="panel automation-logs" aria-label={t('gui.automationRun.logs')}>
      <header className="automation-section-heading"><h2>{t('gui.automationRun.logs')}</h2><div className="automation-actions">
        <select aria-label={t('gui.automationRun.source')} value={source} onChange={(event) => setSource(event.target.value)}>
          <option value="all">{t('gui.automationRun.allSources')}</option><option value="scheduler">{t('gui.automationRun.scheduler')}</option><option value="watch">{t('gui.automationRun.watch')}</option>
        </select><select aria-label={t('gui.taskRun.log_filter')} value={level} onChange={(event) => setLevel(event.target.value)}>
          {['all', 'info', 'warning', 'error', 'debug'].map((value) => <option key={value} value={value}>{t(`gui.taskRun.log_${value}`)}</option>)}
        </select></div></header>
      {errors.logs && <Feedback stale={!!data.logs} message={errors.logs} retry={store.reload} />}
      <Logs logs={logs} />
    </section>
    </div>
    <aside className="panel automation-settings-panel" aria-labelledby="automation-settings-title">
      <header className="automation-section-heading"><h2 id="automation-settings-title" ref={settingsHeading} tabIndex={-1}><Settings2 size={18} />{t('gui.automationRun.settings')}</h2></header>
      {(status?.scheduler.running || status?.watch.running) && <p className="automation-settings-hint muted">{t('gui.automationRun.stopToEdit')}</p>}
      {configurationEditing && !settingsDisabled && <p className="automation-settings-hint muted">{t('gui.automationRun.configPending')}</p>}
      <div className="automation-settings-body"><AutomationSettings api={api} active={active} disabled={settingsDisabled}
        onEditingChange={setConfigurationEditing} onConfigurationChanged={(section) => {
          store.reload(); if (section === 'watch_mode') files.retry();
        }} /></div>
    </aside></div>
    {confirmation && <GlossaryDialog active={active} title={dialogTitle} busy={!!store.pending} onClose={() => setConfirmation(undefined)}>
      <div className="automation-confirm-copy">
        <p>{t(confirmation.type === 'start' ? 'gui.automationRun.startHint' : confirmation.type === 'trigger' ? 'gui.automationRun.triggerHint' : confirmation.type === 'runStop' ? 'gui.automationRun.stopRunHint' : 'gui.automationRun.stopHint')}</p>
        {selectedSchedule && <><strong>{selectedSchedule.name}</strong><p className="automation-path">{selectedSchedule.input_path}</p><p>{selectedSchedule.profile}</p></>}
        {confirmation.type === 'runStop' && <p>{confirmation.id}</p>}
        {confirmation.type === 'start' && confirmation.kind === 'scheduler' && <label><input type="checkbox" checked={eventTriggers} disabled={!!store.pending} onChange={(event) => setEventTriggers(event.target.checked)} />{t('gui.automationRun.eventTriggers')}</label>}
        {confirmation.type === 'stop' && <label><input type="checkbox" checked={stopTasks} disabled={!!store.pending} onChange={(event) => setStopTasks(event.target.checked)} />{t('gui.automationRun.stopTasks')}</label>}
        {(store.stale || !validConfirmation) && !store.pending && <p className="muted">{t('gui.automationRun.stale')}</p>}
        {store.actionError && <Feedback message={store.actionError} />}
      </div><footer className="form-footer"><button type="button" className="secondary-button" disabled={!!store.pending} onClick={() => setConfirmation(undefined)}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={disabled || !validConfirmation || (configurationEditing && ['start', 'trigger'].includes(confirmation.type))} onClick={() => void execute()}>{t('gui.automationRun.confirm')}</button></footer>
    </GlossaryDialog>}
  </div>;
}
