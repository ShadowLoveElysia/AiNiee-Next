import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, BookOpen, Check, LoaderCircle, Settings } from 'lucide-react';
import { ApiClient, ApiError, errorMessage } from '../api/client';
import { previewBatch, submitBatch } from '../api/batch';
import type { BatchDecisions, BatchPhase, BatchPreflight, BatchRequest } from '../api/batchContracts';
import { captureCurrentTask, rememberStartedTask } from '../api/sessionTasks';
import type { TaskRequest } from '../api/contracts';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { ImportedFileCard } from './ImportedFileCard';
import './BatchPreflightDialog.css';

export interface BatchCheckDraft { volumes: Record<string, string>; decisions: BatchDecisions; budgets?: Partial<Record<BatchPhase, string>> }

export function BatchPreflightDialog({ api, active, request, destination, draft, onDraft, onClose, queueTarget, onSubmitted }: {
  api: ApiClient; active: boolean; request?: BatchRequest; destination: 'run' | 'queue';
  draft: BatchCheckDraft; onDraft: (value: BatchCheckDraft) => void; onClose: () => void;
  queueTarget?: { taskId: string; revision: string }; onSubmitted?: () => void;
}) {
  const id = useId();
  const [report, setReport] = useState<BatchPreflight>();
  const [reportSignature, setReportSignature] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [budgetEditing, setBudgetEditing] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const resuming = request?.resume === true;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const validVolume = (value: string) => !value.trim() || (/^[1-9]\d*$/.test(value.trim()) && Number.isSafeInteger(Number(value)));
  const volumeError = !resuming && !!request?.inputs.some((book) => !validVolume(draft.volumes[book.input_path] || ''));
  const budgetError = !resuming && Object.values(draft.budgets || {}).some(value => !value || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)));
  const body = !request || resuming ? request : {
    ...request,
    inputs: request.inputs.map((book) => ({ ...book, ...(draft.volumes[book.input_path] !== undefined ? {
      volume: draft.volumes[book.input_path].trim() ? Number(draft.volumes[book.input_path]) : null,
    } : {}) })),
    decisions: draft.decisions,
    ...(draft.budgets ? { concurrency_budget: Object.fromEntries(Object.entries(draft.budgets).map(([phase, value]) => [phase, Number(value)])) } : {}),
  };
  const signature = JSON.stringify(body);
  useEffect(() => {
    if (!active || !request || volumeError || budgetError) return;
    const controller = new AbortController();
    setLoading(true); setError('');
    const timer = setTimeout(() => {
      void previewBatch(api, JSON.parse(signature) as BatchRequest, controller.signal).then((value) => {
        if (!controller.signal.aborted) { setReport(value); setReportSignature(signature); }
      }).catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, active, signature, refresh, volumeError, budgetError]);
  useEffect(() => {
    if (!report || !active || resuming) return;
    const predicted = report.books.filter((book) => draft.volumes[book.input_path] === undefined && book.volume !== null);
    if (predicted.length) onDraft({ ...draft, volumes: { ...draft.volumes,
      ...Object.fromEntries(predicted.map((book) => [book.input_path, String(book.volume)])),
    } });
  }, [report, active, resuming, draft, onDraft]);

  const decide = (value: Partial<BatchDecisions>) => onDraft({ ...draft, decisions: { ...draft.decisions, ...value, confirmed: false } });
  const needsRisk = !!report?.required_decisions.includes('risk_policy');
  const canSubmit = !!report?.ready && reportSignature === signature && !report.cancelled && !loading && !busy && !volumeError && !budgetError && !error && !uncertain;
  const submit = async () => {
    if (!body || !report || !canSubmit || submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    let dispatched = false;
    try {
      const before = destination === 'run' ? await captureCurrentTask(api) : undefined;
      dispatched = true;
      const response = await submitBatch(api, { ...body, preflight_version: report.preflight_version,
        decisions: { ...body.decisions, confirmed: true } }, destination, undefined, queueTarget);
      if (!response.success) throw new ApiError('message' in response && response.message ? response.message : t('gui.submit.failed'), 409);
      if (destination === 'run') {
        if (!('task_id' in response) || !response.task_id) throw new ApiError(t('gui.submit.missingTaskId'));
        const first = body.inputs[0];
        rememberStartedTask(api, { ...body, input_path: first.input_path } as TaskRequest, response, before?.runtime);
      }
      onSubmitted?.(); onClose(); window.location.hash = '/tasks';
    } catch (failure) {
      if (!mounted.current) return;
      const ambiguous = dispatched && (!(failure instanceof ApiError) || failure.status === 0 || failure.status >= 500);
      setUncertain(ambiguous);
      setError(ambiguous ? t('gui.submit.uncertain') : errorMessage(failure));
      if (failure instanceof ApiError && failure.status === 409) setRefresh((value) => value + 1);
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const phases = Object.keys(report?.phase_budgets || {}) as BatchPhase[];
  const resumeReasons = report?.required_decisions.map((decision) => {
    if (decision === 'book_policy') return t('gui.batch.check.bookLimitQuestion', { count: report.book_count, limit: report.configured_book_limit });
    if (decision === 'risk_policy') return t('gui.batch.check.highConcurrency', { count: report.total_concurrency, threshold: report.warning_threshold });
    if (decision === 'incremental_policy') return t('gui.batch.check.terminology');
    if (decision === 'volumes') return t('gui.batch.check.invalidVolume');
    return decision;
  }).join(' · ') || '';
  return <GlossaryDialog title={t('gui.batch.check.title')} icon={<BookOpen size={20} />} wide active={active} busy={busy} onClose={onClose}>
    <div className="batch-preflight-body" aria-busy={loading || busy}>
      {loading && <div className="loading" role="status"><LoaderCircle size={16} className="spin" />{t('gui.batch.check.checking')}</div>}
      {report && <>
        {request?.resume && <p className="muted">{t('gui.batch.check.resumeHint')}</p>}
        <dl className="batch-preflight-summary">
          <div><dt>{t('gui.batch.check.books')}</dt><dd>{report.book_count}</dd></div>
          <div><dt>{t('gui.batch.check.parallelBooks')}</dt><dd>{report.book_limit}</dd></div>
          <div><dt>{t('gui.batch.check.totalConcurrency')}</dt><dd>{report.total_concurrency}</dd></div>
        </dl>
        {!request?.resume && <div className="batch-phase-summary">{phases.map((phase) => <p key={phase}>
          <strong>{t(phase === 'translate' ? 'gui.nav.translate' : 'gui.nav.polish')}</strong>
          <span>{t('gui.batch.check.phaseBudget', { budget: report.phase_budgets[phase] ?? 0, total: report.phase_totals[phase] ?? 0 })}</span>
        </p>)}</div>}
        {!request?.resume && report.book_count > report.configured_book_limit && <fieldset className="batch-preflight-choice" disabled={busy}>
          <legend>{t('gui.batch.check.bookLimitQuestion', { count: report.book_count, limit: report.configured_book_limit })}</legend>
          <div className="output-actions">
            <button type="button" className="secondary-button" aria-pressed={draft.decisions.book_policy === 'match'}
              onClick={() => decide({ book_policy: 'match', risk_policy: draft.decisions.risk_policy === 'auto' ? 'auto' : undefined, risk_confirmed: false })}>
              {t('gui.batch.check.matchBooks', { count: report.book_count })}</button>
            <button type="button" className="secondary-button" aria-pressed={draft.decisions.book_policy === 'keep'}
              onClick={() => decide({ book_policy: 'keep', risk_policy: draft.decisions.risk_policy === 'auto' ? 'auto' : undefined, risk_confirmed: false })}>
              {t('gui.batch.check.keepLimit')}</button>
          </div>
        </fieldset>}
        {!request?.resume && <section className={report.total_concurrency > report.warning_threshold ? 'batch-preflight-warning' : 'batch-preflight-allocation'} aria-label={t('gui.batch.check.concurrencySettings')}>
          <div className="batch-warning-heading">{report.total_concurrency > report.warning_threshold ? <AlertTriangle size={19} /> : <Settings size={19} />}<strong>{t(report.total_concurrency > report.warning_threshold ? 'gui.batch.check.highConcurrency' : report.allocation_mode === 'auto' ? 'gui.batch.check.autoApplied' : 'gui.batch.check.concurrencySettings', {
            count: report.total_concurrency, threshold: report.warning_threshold,
          })}</strong></div>
          {report.budget_exceeded && <p>{t('gui.batch.check.minimumOne')}</p>}
          <div className="output-actions">
            <button type="button" className="secondary-button" disabled={busy} aria-expanded={budgetEditing} onClick={() => setBudgetEditing(value => !value)}><Settings size={15} />{t('gui.batch.check.setBudget')}</button>
            {!request?.resume && <button type="button" className="secondary-button" disabled={busy} aria-pressed={report.allocation_mode === 'auto'}
              onClick={() => decide({ risk_policy: 'auto', risk_confirmed: false })}>{t('gui.batch.check.autoAllocate')}</button>}
            <button type="button" className="secondary-button" disabled={busy}
              aria-pressed={!needsRisk && (draft.decisions.risk_confirmed === true || draft.decisions.risk_policy === 'accept')} onClick={() => decide(report.allocation_mode === 'auto' ? { risk_policy: 'auto', risk_confirmed: true } : { risk_policy: 'accept', risk_confirmed: true })}>
              <Check size={15} />{t('gui.batch.check.acceptRisk')}</button>
          </div>
          {budgetEditing && <div className="batch-budget-editor">{phases.map(phase => <label key={phase} htmlFor={`${id}-budget-${phase}`}>
            <span>{t(phase === 'translate' ? 'gui.nav.translate' : 'gui.nav.polish')} · {t('gui.batch.check.totalConcurrency')}</span>
            <input id={`${id}-budget-${phase}`} inputMode="numeric" value={draft.budgets?.[phase] ?? report.phase_budgets[phase] ?? ''} disabled={busy}
              onChange={event => onDraft({ ...draft, budgets: { ...Object.fromEntries(phases.map(key => [key, String(report.phase_budgets[key] ?? 1)])), ...draft.budgets, [phase]: event.target.value },
                decisions: { ...draft.decisions, risk_policy: 'auto', risk_confirmed: false, confirmed: false } })} />
          </label>)}{budgetError && <Feedback message={t('gui.batch.check.invalidBudget')} />}</div>}
        </section>}
        <section className="batch-terminology" aria-labelledby={`${id}-terminology`}>
          <h3 id={`${id}-terminology`}>{t('gui.batch.check.terminology')}</h3>
          <p><strong>{report.terminology.name || t('gui.batch.check.noTable')}</strong><span className="batch-table-status">{t(report.terminology.enabled ? 'gui.common.enabled' : 'gui.common.disabled')}</span></p>
          {report.terminology.path && <code className="batch-table-path">{report.terminology.path}</code>}
          <p className="muted">{t('gui.batch.check.tableEntries', { count: report.terminology.entry_count, incremental: report.terminology.incremental_entry_count })}</p>
          {phases.length > 1 && Object.entries(report.terminology.phase_tables || {}).map(([phase, table]) => table && <div className="batch-phase-table" key={phase}>
            <strong>{t(phase === 'translate' ? 'gui.nav.translate' : 'gui.nav.polish')}: {table.name || t('gui.batch.check.noTable')}</strong>
            <span>{t(table.enabled ? 'gui.common.enabled' : 'gui.common.disabled')} · {t('gui.batch.check.tableEntries', { count: table.entry_count, incremental: table.incremental_entry_count })}</span>
            {table.path && <code className="batch-table-path">{table.path}</code>}
          </div>)}
          {!resuming && !report.terminology.incremental_available && <div className="batch-preflight-warning">
            <div className="batch-warning-heading"><AlertTriangle size={19} /><strong>{t('gui.batch.check.glossarySuggestion')}</strong></div>
            <p>{t('gui.batch.check.glossaryReason')}</p>
            <div className="output-actions"><a className="text-button" href="#/glossary" onClick={onClose}><Settings size={15} />{t('gui.batch.check.configureGlossary')}</a>
              <button type="button" className="secondary-button" disabled={busy} aria-pressed={draft.decisions.incremental_policy === 'continue' || draft.decisions.incremental_policy === 'skip'}
                onClick={() => decide({ incremental_policy: 'continue' })}>{t('gui.batch.check.continueWithout')}</button></div>
          </div>}
          {!resuming && report.terminology.incremental_available && <fieldset className="batch-preflight-choice" disabled={busy}>
            <legend>{t('gui.batch.check.incrementalChoice')}</legend>
            <label><input type="radio" name={`${id}-incremental`} checked={draft.decisions.incremental_policy !== 'skip' && draft.decisions.incremental_policy !== 'continue'} onChange={() => decide({ incremental_policy: 'use' })} />{t('gui.batch.check.useIncremental')}</label>
            <label><input type="radio" name={`${id}-incremental`} checked={draft.decisions.incremental_policy === 'skip'} onChange={() => decide({ incremental_policy: 'skip' })} />{t('gui.batch.check.skipIncremental')}</label>
          </fieldset>}
        </section>
        <section className="batch-preflight-files" aria-labelledby={`${id}-files`}>
          <h3 id={`${id}-files`}>{t('gui.batch.check.fileVolumes')}</h3>
          {report.books.map((book, index) => <div className="batch-preflight-book" key={book.child_id}>
            <ImportedFileCard file={{ name: book.name, path: book.input_path }} disabled={busy} onReplace={() => {}} onRemove={() => {}} hideActions>
              <div className="batch-book-volume"><label htmlFor={`${id}-volume-${index}`}>{t('gui.batch.check.volume')}</label>
                <input id={`${id}-volume-${index}`} type="text" inputMode="numeric" autoComplete="off" disabled={busy}
                  readOnly={resuming}
                  value={(resuming ? undefined : draft.volumes[book.input_path]) ?? (book.volume === null ? '' : String(book.volume))}
                  aria-invalid={!resuming && !validVolume(draft.volumes[book.input_path] || '')}
                  onChange={(event) => { if (!resuming) onDraft({ ...draft, volumes: { ...draft.volumes, [book.input_path]: event.target.value } }); }} />
              </div>
            </ImportedFileCard>
            {book.series && <p className="muted">{t('gui.batch.check.series', { series: book.series })}</p>}
            <p className="batch-book-concurrency">{Object.entries(book.phase_concurrency).map(([phase, count]) => `${t(phase === 'translate' ? 'gui.nav.translate' : 'gui.nav.polish')} ${count}`).join(' · ')}</p>
            {book.errors.map((message) => <Feedback key={message} message={message} />)}
          </div>)}
        </section>
        {volumeError && <Feedback message={t('gui.batch.check.invalidVolume')} />}
        {report.risks.filter((risk) => !['high_concurrency', 'incremental_glossary_recommended', 'minimum_concurrency_exceeds_budget'].includes(risk.code))
          .map((risk) => <Feedback key={`${risk.code}:${risk.message}`} message={risk.code === 'missing_prompt' ? t('gui.workspace.missingPrompts') : risk.message} />)}
        {report.required_decisions.length > 0 && (resuming && !loading ? <Feedback message={t('gui.batch.check.resumeBlocked', { reasons: resumeReasons })} retry={() => setRefresh(value => value + 1)} />
          : <p className="batch-check-pending" role="status">{t('gui.batch.check.decisionsPending')}</p>)}
      </>}
      {error && <Feedback message={error} retry={!uncertain ? () => setRefresh((value) => value + 1) : undefined} />}
      {uncertain && <div className="output-actions"><a className="text-button" href="#/tasks" onClick={onClose}>{t('gui.workspace.viewTasks')}</a>
        <button type="button" className="text-button" onClick={() => { setUncertain(false); setError(''); setRefresh((value) => value + 1); }}>{t('gui.workspace.allowResubmit')}</button></div>}
    </div>
    <footer className="dialog-footer batch-preflight-footer">
      <span className="muted">{t('gui.batch.check.finalHint')}</span>
      <button type="button" className="primary-button" disabled={!canSubmit} onClick={() => void submit()}>
        {busy ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}
        {t(destination === 'queue' ? 'gui.batch.check.confirmQueue' : request?.resume ? 'gui.batch.check.confirmResume' : 'gui.batch.check.confirmStart')}
      </button>
    </footer>
  </GlossaryDialog>;
}
