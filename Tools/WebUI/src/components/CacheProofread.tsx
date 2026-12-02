import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LocateFixed, RefreshCw, ShieldCheck, Sparkles, Square, Undo2 } from 'lucide-react';
import { ApiClient, ApiError, errorMessage } from '../api/client';
import { useJob } from '../api/useJob';
import { refreshProofreadRun, rememberProofreadRun, setProofreadMutation, useProofreadRun, type ProofreadRunState } from '../api/proofreadRun';
import { useResource } from '../api/useResource';
import { sameInput } from '../api/taskRecords';
import { proofreadMarkerKey, proofreadMarkers, resolveProofreadMarker, type ProofreadMarker, type ProofreadSuggestion as Suggestion } from '../api/proofreadMarkers';
import { t } from '../i18n';
import { Feedback, Loading } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { useNotify } from './Notifications';
import { ProofreadMarkerTrack } from './ProofreadMarkerTrack';
import { SaveProofreadReport } from './SaveProofreadReport';

interface Props {
  api: ApiClient; projectPath: string; projectId: string; revision: string; variant: 'main' | 'proofread';
  disabled: boolean; active: boolean; profile?: string | null;
  onChanged: () => void; onLocate: (filePath: string, textIndex: number) => void;
  onWriteProtectionChange?: (blocked: boolean) => void;
  markerContainer?: HTMLElement | null;
  suggestionContainer?: HTMLElement | null;
  feedbackContainer?: HTMLElement | null;
  navigationDisabled?: boolean;
}
interface SuggestionReport {
  report_file: string; is_archive: boolean; run: { generation_status?: string };
  suggestions: Suggestion[];
}
interface ReportIndex { current: { file: string } | null; archives: { file: string; modified_time?: string }[] }
interface RuleItem {
  index: number; source_text: string; translated_text: string;
  ai_check: { file_path?: string; text_index?: number; target_field?: string };
  rule_check: { issues?: { rule_name: string; description: string }[] };
}
interface RuleReport { items: RuleItem[]; meta: { checked_items: number; items_with_issues: number } }
interface CheckResult { report_file: string; report: RuleReport }
interface PendingSelection {
  group: 'normal' | 'protected'; key: string; order: string[]; reportFile: string; filter: string;
  before?: SuggestionReport; suggestionId: string; status?: string;
}
type ReviewAction = 'accept' | 'reject' | 'ignore' | 'restore' | 'delete';
type Confirmation = { action: 'ai' } | { action: 'delete' | 'accept'; suggestion: Suggestion };
const statuses = ['pending', 'discarded', 'accepted', 'rejected', 'ignored', 'stale', 'conflict', 'completed'];
const pageSize = 10;
const emptySuggestions: Suggestion[] = [];
const text = (key: string, values?: Record<string, string | number>) => t(`gui.cacheEditor.proofread.${key}`, values);

export function CacheProofread(props: Props) {
  return <ProofreadWorkspace key={`${props.projectPath}:${props.variant}`} {...props} />;
}

function ProofreadWorkspace({ api, projectPath, projectId, revision, variant, disabled, active, profile, onChanged, onLocate, onWriteProtectionChange, markerContainer, suggestionContainer, feedbackContainer, navigationDisabled = false }: Props) {
  const notify = useNotify();
  const [reportFile, setReportFile] = useState('');
  const [ruleFile, setRuleFile] = useState('');
  const [filter, setFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [normalKey, setNormalKey] = useState<string | null>();
  const [protectedKey, setProtectedKey] = useState<string | null>();
  const [markerGroup, setMarkerGroup] = useState<'normal' | 'protected'>('normal');
  const [ruleReload, setRuleReload] = useState(0);
  const [tab, setTab] = useState<'suggestions' | 'rules'>('suggestions');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const { state: aiState, error: aiError, pending: aiPending } = useProofreadRun(api);
  const previousAiState = useRef<ProofreadRunState | undefined>(aiState);
  const mounted = useRef(true);
  const mutating = useRef(false);
  const pendingSelection = useRef<PendingSelection | undefined>(undefined);
  const latest = useRef({ active, reportFile, revision });
  latest.current = { active, reportFile, revision };
  const projectQuery = new URLSearchParams({ project_path: projectPath }).toString();
  const reportQuery = new URLSearchParams({ project_path: projectPath, ...(reportFile ? { report_file: reportFile } : {}) }).toString();
  const main = variant === 'main';
  const reports = useResource<ReportIndex>(api, `/proofread/reports?${projectQuery}`, active && main);
  const suggestions = useResource<SuggestionReport>(api, `/proofread/suggestions?${reportQuery}`, active && main);
  const ruleReports = useResource<{ reports: { name: string }[] }>(api, `/review/proofread/reports?${projectQuery}`, active);
  const rules = useJob<CheckResult>(api, `cache-rules:${projectPath}:${variant}`, true, { stopOnDispose: false });
  const ownAi = !!aiState?.output_path && sameInput(aiState.output_path, projectPath);
  const aiRunning = !!aiState?.running;
  const blocked = disabled || busy || rules.busy || aiRunning || aiPending || !active;
  const writeProtected = busy || rules.busy || aiPending || (aiRunning && ownAi) || !!aiError || !aiState;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { onWriteProtectionChange?.(writeProtected); }, [onWriteProtectionChange, writeProtected]);
  useEffect(() => () => { onWriteProtectionChange?.(false); }, [onWriteProtectionChange]);
  useEffect(() => { suggestions.retry(); }, [revision]); // Refresh line conflicts after an editor save.
  useEffect(() => { if (active) refreshProofreadRun(api); }, [api, active]);
  useEffect(() => {
    const previous = previousAiState.current;
    previousAiState.current = aiState;
    if (previous?.running && !aiState?.running && previous.output_path && sameInput(previous.output_path, projectPath)) {
      suggestions.retry(); reports.retry();
    }
  }, [aiState, projectPath]);

  const refresh = () => { suggestions.retry(); reports.retry(); ruleReports.retry(); setRuleReload((value) => value + 1); };
  const retry = () => { setError(''); onChanged(); refresh(); refreshProofreadRun(api); };
  const mutate = async (work: () => Promise<void>) => {
    if (mutating.current || !active) return;
    mutating.current = true; setBusy(true); setError('');
    try { await work(); }
    catch (failure) {
      if (mounted.current) {
        setError(failure instanceof ApiError && failure.status === 409 ? `${text('revisionConflict')} ${failure.message}` : errorMessage(failure));
        refresh();
      }
    } finally {
      mutating.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const review = async (action: ReviewAction, suggestion: Suggestion, override = false) => {
    if (!main || blocked) return;
    const selected = reportFile;
    await mutate(async () => {
      const result = await api.request<{ results: { success: boolean; message: string; status: string }[] }>('/review/proofread/suggestions/batch', {
        method: 'POST', body: { project_path: projectPath, project_id: projectId, expected_revision: revision,
          cache_variant: 'main', report_file: selected || undefined, suggestion_ids: [suggestion.suggestion_id],
          action, confirmed: true, allow_manual_edit_override: override },
      });
      if (!mounted.current) return;
      onChanged();
      if (latest.current.reportFile !== selected) return;
      refresh();
      const rejected = result.results.find((item) => !item.success);
      if (rejected) setError(rejected.message || text('revisionConflict'));
      else {
        const key = proofreadMarkerKey(suggestion.file_path, suggestion.text_index);
        if (action === 'restore') { pendingSelection.current = undefined; setMarkerGroup('normal'); setNormalKey(key); }
        else if (selectedMarker?.key === key && result.results[0]?.success) {
          const group = selectedMarker === protectedMarker ? 'protected' : 'normal';
          pendingSelection.current = { group, key, order: (group === 'normal' ? markers : protectedMarkers).map((marker) => marker.key),
            reportFile: selected, filter, before: suggestions.data, suggestionId: suggestion.suggestion_id,
            status: action === 'delete' ? undefined : result.results[0].status };
        }
        setConfirmation(undefined); notify(text('changed'));
      }
    });
  };
  const undo = async () => {
    if (blocked || !main) return;
    const selected = reportFile;
    await mutate(async () => {
      await api.request('/proofread/undo', { method: 'POST', body: { project_path: projectPath, report_file: selected || undefined } });
      if (!mounted.current) return;
      onChanged(); refresh(); notify(text('changed'));
    });
  };
  const startAi = async () => {
    if (blocked || !main) return;
    await mutate(async () => {
      setProofreadMutation(api, true);
      try {
        const receipt = await api.request<{ run_id: string }>('/proofread/start', { method: 'POST', body: {
          project_path: projectPath, report_mode: 'archive', suggestion_mode: 'proofread',
        } });
        rememberProofreadRun(api, { run_id: receipt.run_id, running: true, progress: 0, total: 0, error: null, completed: false, output_path: projectPath });
      } finally { setProofreadMutation(api, false); refreshProofreadRun(api); }
      if (!mounted.current) return;
      pendingSelection.current = undefined; setNormalKey(undefined); setProtectedKey(undefined);
      setConfirmation(undefined); setReportFile(''); setTab('suggestions'); setPage(0); refresh();
    });
  };
  const stopAi = async () => {
    if (!ownAi || !aiState?.running || !aiState.run_id || busy) return;
    const runId = aiState.run_id;
    await mutate(async () => {
      setProofreadMutation(api, true);
      try {
        await api.request(`/proofread/stop?${new URLSearchParams({ run_id: runId })}`, { method: 'POST' });
      } finally { setProofreadMutation(api, false); refreshProofreadRun(api); }
      if (!mounted.current) return;
      refresh();
    });
  };
  const checkRules = async () => {
    if (blocked) return;
    setError('');
    const result = await rules.start('/review/proofread/check', { project_path: projectPath, cache_variant: variant, mode: 'rules', profile: profile || undefined });
    if (result && mounted.current) { setRuleFile(result.report_file); setTab('rules'); ruleReports.retry(); }
  };
  const reportMatches = reportFile ? suggestions.data?.report_file === reportFile && suggestions.data.is_archive : !suggestions.data?.is_archive;
  const suggestionsLoading = !suggestions.error && (suggestions.loading || !reportMatches);
  const allSuggestions = !reportMatches || suggestions.error ? emptySuggestions : suggestions.data?.suggestions || emptySuggestions;
  const markers = useMemo(() => proofreadMarkers(allSuggestions, filter), [allSuggestions, filter]);
  const protectedMarkers = useMemo(() => proofreadMarkers(allSuggestions, 'all', true), [allSuggestions]);
  const normalMarker = normalKey === undefined ? markers[0] : markers.find((marker) => marker.key === normalKey);
  const protectedMarker = protectedKey === undefined ? protectedMarkers[0] : protectedMarkers.find((marker) => marker.key === protectedKey);
  const selectedMarker = markerGroup === 'protected' ? protectedMarker || (protectedKey === undefined ? normalMarker : undefined)
    : normalMarker || (normalKey === undefined ? protectedMarker : undefined);
  const selectedSuggestions = selectedMarker?.suggestions || emptySuggestions;
  const pages = Math.max(1, Math.ceil(selectedSuggestions.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const visible = selectedSuggestions.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const navigationBlocked = navigationDisabled || busy || !active;
  const message = error || rules.error || aiError || (main && (reports.error || suggestions.error)) || ruleReports.error
    || (!aiRunning && ownAi && aiState?.error);
  const feedback = message ? <Feedback message={message} retry={retry} /> : null;
  useEffect(() => {
    const pending = pendingSelection.current;
    if (!pending) return;
    if (pending.reportFile !== reportFile || pending.filter !== filter) { pendingSelection.current = undefined; return; }
    // A retry can render once with the previous report before loading begins.
    if (suggestionsLoading || suggestions.error || navigationBlocked || suggestions.data === pending.before) return;
    const reviewed = suggestions.data?.suggestions.find((item) => item.suggestion_id === pending.suggestionId);
    if (reviewed && reviewed.status !== pending.status) return;
    pendingSelection.current = undefined;
    const current = pending.group === 'normal' ? markers : protectedMarkers;
    const next = resolveProofreadMarker(current, pending.order, pending.key);
    if (next?.key === pending.key) return;
    setPage(0);
    setMarkerGroup(pending.group);
    if (pending.group === 'normal') setNormalKey(next?.key ?? null); else setProtectedKey(next?.key ?? null);
    if (next) onLocate(next.filePath, next.textIndex);
  }, [suggestionsLoading, suggestions.error, suggestions.data, navigationBlocked, reportFile, filter, markers, protectedMarkers, onLocate]);
  const selectMarker = (key: string, group: 'normal' | 'protected') => {
    if (navigationBlocked) return;
    pendingSelection.current = undefined;
    setTab('suggestions'); setMarkerGroup(group); setPage(0);
    if (group === 'normal') setNormalKey(key); else setProtectedKey(key);
  };
  const locateMarker = (marker: ProofreadMarker) => {
    if (!navigationBlocked && !suggestionsLoading) onLocate(marker.filePath, marker.textIndex);
  };
  const suggestionDetails = main && tab === 'suggestions' ? <section className="cache-suggestion-details" aria-label={text('current')}>
    <h3>{text('current')}</h3>
    {suggestions.error ? null : suggestionsLoading ? <Loading /> : !visible.length ? <p className="cache-empty muted">{text('noSuggestions')}</p> : visible.map((item) => <article key={item.suggestion_id} className="cache-suggestion">
      <div className="cache-suggestion-heading"><button type="button" className="text-button" disabled={navigationBlocked} onClick={() => onLocate(item.file_path, item.text_index)}><LocateFixed size={14} />{item.file_path} · {item.text_index}</button><span>{text(`statuses.${item.status}`)} · {text(item.target_field)}</span></div>
      <dl className="cache-suggestion-text"><div><dt>{text('suggested')}</dt><dd>{item.suggested_translation}</dd></div><div><dt>{text('reason')}</dt><dd>{item.reason}</dd></div></dl>
      <details className="cache-suggestion-snapshot"><summary>{text('translation')}</summary>
        <dl className="cache-suggestion-text"><div><dt>{text('source')}</dt><dd>{item.source_text}</dd></div><div><dt>{text('translation')}</dt><dd>{item.current_translation}</dd></div></dl>
      </details>
      <div className="cache-editor-actions">
        <button type="button" className="primary-button" disabled={blocked || item.status !== 'pending'} onClick={() => item.was_discarded ? setConfirmation({ action: 'accept', suggestion: item }) : void review('accept', item)}><Check size={14} />{text('accept')}</button>
        {(['reject', 'ignore'] as const).map((action) => <button key={action} type="button" className="secondary-button" title={action === 'ignore' ? text('ignoreFutureHint') : undefined} disabled={blocked || !['pending', 'conflict', 'ignored', 'rejected'].includes(item.status)} onClick={() => void review(action, item)}>{text(action)}</button>)}
        <button type="button" className="secondary-button" disabled={blocked || !['discarded', 'ignored', 'rejected', 'conflict'].includes(item.status)} onClick={() => void review('restore', item)}>{text('restore')}</button>
        <button type="button" className="text-button danger-text" disabled={blocked || item.status === 'accepted' || !!suggestions.data?.is_archive} onClick={() => setConfirmation({ action: 'delete', suggestion: item })}>{text('delete')}</button>
      </div>
    </article>)}
    {pages > 1 && <Pagination page={currentPage} pages={pages} setPage={setPage} />}
  </section> : null;

  return <>
    {main && markerContainer && createPortal(<ProofreadMarkerTrack markers={markers} selectedKey={normalKey === undefined ? normalMarker?.key : normalKey} disabled={navigationBlocked} loading={suggestionsLoading}
      onSelect={(key) => selectMarker(key, 'normal')} onLocate={locateMarker} />, markerContainer)}
    {suggestionContainer && suggestionDetails && createPortal(suggestionDetails, suggestionContainer)}
    {feedbackContainer && feedback && createPortal(feedback, feedbackContainer)}
    <section className="cache-proofread" aria-label={text('title')}>
    <div className="cache-proofread-heading"><h3>{text('title')}</h3><div className="cache-editor-actions">
      <button type="button" className="secondary-button" disabled={blocked} onClick={() => void checkRules()}><ShieldCheck size={15} />{text('rules')}</button>
      <button type="button" className="secondary-button" disabled={blocked || !main} onClick={() => setConfirmation({ action: 'ai' })}><Sparkles size={15} />{text('ai')}</button>
      <button type="button" className="icon-button" disabled={busy || !active} aria-label={text('refresh')} onClick={retry}><RefreshCw size={16} /></button>
    </div></div>
    {!main && <p className="field-hint">{text('mainOnly')}</p>}
    {feedbackContainer === undefined && feedback}
    {rules.busy && <div className="cache-proofread-progress"><Loading />
      <button type="button" className="secondary-button" onClick={rules.stop}><Square size={14} />{text('stop')}</button></div>}
    {aiRunning && <div className="cache-proofread-progress" role="status"><span>{ownAi ? text('running', { current: aiState?.progress || 0, total: aiState?.total || 0 }) : text('otherRunning')}</span>
      {ownAi && <button type="button" className="secondary-button" disabled={busy || !aiState?.run_id} onClick={() => void stopAi()}><Square size={14} />{text('stop')}</button>}</div>}
    {!aiRunning && ownAi && !aiState?.error && aiState?.run_id && <p role="status" className="field-hint">{text(aiState.completed ? 'completed' : 'stopped')}</p>}
    <nav className="segmented-tabs" aria-label={text('report')}>
      <button type="button" className={tab === 'suggestions' ? 'selected' : ''} aria-pressed={tab === 'suggestions'} disabled={!main} onClick={() => setTab('suggestions')}>{text('current')}</button>
      <button type="button" className={tab === 'rules' || !main ? 'selected' : ''} aria-pressed={tab === 'rules' || !main} onClick={() => setTab('rules')}>{text('ruleIssues')}</button>
    </nav>
    {main && tab === 'suggestions' ? <>
      <div className="cache-proofread-filters"><div className="field"><label htmlFor="cache-suggestion-report">{text('history')}</label>
        <select id="cache-suggestion-report" value={reportFile} disabled={busy || navigationDisabled} onChange={(event) => { setReportFile(event.target.value); setPage(0); setNormalKey(undefined); setProtectedKey(undefined); setMarkerGroup('normal'); }}><option value="">{text('current')}</option>
          {(reports.data?.archives || []).map((item) => <option key={item.file} value={item.file}>{item.modified_time || item.file}</option>)}</select></div>
        <div className="field"><label htmlFor="cache-suggestion-filter">{text('filter')}</label><select id="cache-suggestion-filter" value={filter} disabled={busy || navigationDisabled} onChange={(event) => { setFilter(event.target.value); setPage(0); setNormalKey(undefined); }}>
          <option value="all">{text('all')}</option>{statuses.map((status) => <option key={status} value={status}>{text(`statuses.${status}`)}</option>)}</select></div>
        <SaveProofreadReport api={api} projectPath={projectPath} reportFile={reportFile || undefined} active={active} disabled={!reportFile && !reports.data?.current} />
        <button type="button" className="secondary-button" disabled={blocked || suggestions.loading || !allSuggestions.length} onClick={() => void undo()}><Undo2 size={15} />{text('undo')}</button>
      </div>
      <ProofreadMarkerTrack markers={protectedMarkers} selectedKey={protectedKey === undefined ? protectedMarker?.key : protectedKey} protectedItems disabled={navigationBlocked} loading={suggestionsLoading}
        onSelect={(key) => selectMarker(key, 'protected')} onLocate={locateMarker} />
      {suggestionContainer === undefined && suggestionDetails}
    </> : <>
      <div className="field"><label htmlFor="cache-rule-report">{text('history')}</label><select id="cache-rule-report" value={ruleFile} disabled={navigationDisabled} onChange={(event) => setRuleFile(event.target.value)}><option value="">{text('report')}</option>{(ruleReports.data?.reports || []).map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></div>
      {ruleFile ? <RuleReportView key={`${ruleFile}:${ruleReload}`} api={api} projectPath={projectPath} reportFile={ruleFile} active={active} onLocate={onLocate} navigationDisabled={navigationBlocked} feedbackContainer={feedbackContainer} /> : <p className="empty-state">{text('noReports')}</p>}
    </>}
    {confirmation && <GlossaryDialog active={active} busy={busy} title={text(confirmation.action === 'ai' ? 'aiConfirm' : confirmation.action === 'delete' ? 'deleteConfirm' : 'manualConfirm')} onClose={() => setConfirmation(undefined)}>
      <p className="glossary-dialog-copy">{text(confirmation.action === 'ai' ? 'aiHint' : confirmation.action === 'delete' ? 'deleteHint' : 'manualHint')}</p>
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={() => setConfirmation(undefined)}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={blocked} onClick={() => void (confirmation.action === 'ai' ? startAi() : review(confirmation.action, confirmation.suggestion, confirmation.action === 'accept'))}>{text(confirmation.action === 'ai' ? 'aiConfirm' : confirmation.action)}</button></footer>
    </GlossaryDialog>}
  </section></>;
}

function RuleReportView({ api, projectPath, reportFile, active, onLocate, navigationDisabled, feedbackContainer }: Pick<Props, 'api' | 'projectPath' | 'active' | 'onLocate' | 'navigationDisabled' | 'feedbackContainer'> & { reportFile: string }) {
  const [page, setPage] = useState(0);
  const report = useResource<RuleReport>(api, `/review/proofread/report?${new URLSearchParams({ project_path: projectPath, report_file: reportFile })}`, active);
  if (report.error) {
    const feedback = <Feedback message={report.error} retry={report.retry} />;
    return feedbackContainer ? createPortal(feedback, feedbackContainer) : feedbackContainer === undefined ? feedback : null;
  }
  if (report.loading) return <Loading />;
  const items = report.data?.items || [];
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  if (!items.length) return <p className="empty-state">{text('noIssues')}</p>;
  return <>{items.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((item) => <article key={item.index} className="cache-suggestion">
    <div className="cache-suggestion-heading">{item.ai_check.file_path && item.ai_check.text_index !== undefined && <button type="button" className="text-button" disabled={navigationDisabled} onClick={() => onLocate(item.ai_check.file_path!, item.ai_check.text_index!)}><LocateFixed size={14} />{item.ai_check.file_path} · {item.ai_check.text_index}</button>}</div>
    <dl className="cache-suggestion-text"><div><dt>{text('source')}</dt><dd>{item.source_text}</dd></div><div><dt>{text('translation')}</dt><dd>{item.translated_text}</dd></div></dl>
    <ul>{(item.rule_check.issues || []).map((issue, index) => <li key={index}>{issue.rule_name}: {issue.description}</li>)}</ul>
  </article>)}{pages > 1 && <Pagination page={currentPage} pages={pages} setPage={setPage} />}</>;
}

function Pagination({ page, pages, setPage }: { page: number; pages: number; setPage: (page: number) => void }) {
  return <div className="cache-editor-pagination"><button type="button" className="secondary-button" disabled={page === 0} onClick={() => setPage(page - 1)}>{text('previous')}</button>
    <span>{text('page', { page: page + 1, pages })}</span><button type="button" className="secondary-button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{text('next')}</button></div>;
}
