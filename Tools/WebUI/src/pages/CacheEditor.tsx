import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, FilePenLine, RefreshCw, Save, Search } from 'lucide-react';
import { ApiClient, ApiError, errorMessage } from '../api/client';
import { CACHE_PAGE_SIZE, cacheProjectDirectory, cacheQuery, isProofreadLocation, useCachePage, type CacheField, type CacheItem, type CacheNavigationGuard, type CacheSelection, type CacheVariant } from '../api/cacheEditor';
import type { TaskRow } from '../api/taskRows';
import type { ExecutionRecord } from '../api/taskRecords';
import { useResource } from '../api/useResource';
import { useTasks } from '../api/useTasks';
import { CacheProofread } from '../components/CacheProofread';
import { Feedback, Loading } from '../components/Feedback';
import { fileName } from '../components/FileImport';
import { GlossaryDialog } from '../components/GlossaryDialog';
import { PathField } from '../components/PathField';
import { ReexportDialog } from '../components/ReexportDialog';
import type { TaskReference } from '../components/TaskRecordActions';
import { useNotify } from '../components/Notifications';
import { t } from '../i18n';
import './cacheEditor.css';

interface EditDraft { original: CacheItem; projectPath: string; source_text: string; translated_text: string; polished_text: string; translation_status: number }
const fields = ['source_text', 'translated_text', 'polished_text'] as const;
const fieldLabels = { source_text: 'source', translated_text: 'translation', polished_text: 'polished' };
const statuses = [0, 1, 2, 3, 4, 7];
const initialSelection: CacheSelection = { query: '', scope: 'all', flagged: false, file: '', page: 0 };
const locationParameters = () => new URLSearchParams(window.location.hash.split('?')[1]);

export function CacheEditor({ api, taskId, task, projectReference, active = true, registerNavigationGuard }: {
  api: ApiClient; taskId: string; task?: TaskRow; projectReference?: TaskReference; active?: boolean; registerNavigationGuard: (guard?: CacheNavigationGuard) => void;
}) {
  const records = useResource<ExecutionRecord[]>(api, '/task-records', active && !!taskId);
  const record = records.data?.find((item) => item.task_id === taskId) || task?.execution;
  const reference = record ? { taskId, inputPath: record.input_path, outputPath: record.output_path, profile: record.profile,
    rulesProfile: record.rules_profile, record } : task?.inputPath ? { taskId, inputPath: task.inputPath, outputPath: task.outputPath, profile: task.profile } : projectReference;
  const [overridePath, setOverridePath] = useState<string | undefined>(() => locationParameters().get('project_path') || undefined);
  const projectPath = overridePath ?? reference?.outputPath ?? '';
  const [pathInput, setPathInput] = useState('');
  const [choosePath, setChoosePath] = useState(false);
  const [variant, setVariant] = useState<CacheVariant>(() => locationParameters().get('cache_variant') === 'proofread' ? 'proofread' : 'main');
  const [selection, setSelection] = useState<CacheSelection>(initialSelection);
  const [query, setQuery] = useState('');
  const [pageStatus, setPageStatus] = useState('');
  const cache = useCachePage(api, projectPath, variant, selection, active, taskId || undefined);
  const runtime = useTasks(api, active);
  const [draft, setDraft] = useState<EditDraft>();
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [actionError, setActionError] = useState('');
  const [locating, setLocating] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingHash, setPendingHash] = useState('');
  const [showExport, setShowExport] = useState(false);
  const [focusedItem, setFocusedItem] = useState<CacheItem>();
  const [proofreadProtected, setProofreadProtected] = useState(false);
  const [markerContainer, setMarkerContainer] = useState<HTMLDivElement | null>(null);
  const [suggestionContainer, setSuggestionContainer] = useState<HTMLDivElement | null>(null);
  const [feedbackContainer, setFeedbackContainer] = useState<HTMLDivElement | null>(null);
  const mutation = useRef(false);
  const editorHash = useRef(window.location.hash);
  const mounted = useRef(true);
  const locateRequest = useRef<AbortController | undefined>(undefined);
  const notify = useNotify();
  const rememberLocation = (path: string | undefined, selectedVariant: CacheVariant) => {
    const parameters = new URLSearchParams({ cache_variant: selectedVariant, ...(taskId ? { task_id: taskId } : {
      ...(reference?.inputPath ? { input_path: reference.inputPath } : {}),
      ...(reference?.profile ? { profile: reference.profile } : {}),
      ...(reference?.rulesProfile ? { rules_profile: reference.rulesProfile } : {}),
    }), ...(path ? { project_path: path } : {}) });
    const hash = `#/proofread?${parameters}`;
    window.history.replaceState(null, '', hash); editorHash.current = hash;
  };
  const dirty = !!draft && (fields.some((field) => draft[field] !== draft.original[field]) || draft.translation_status !== draft.original.translation_status);
  const runtimeError = runtime.statusError || runtime.queueError || runtime.modeError;
  const runtimeKnown = !!runtime.snapshot && !!runtime.queue && !!runtime.mode && !runtimeError;
  const running = !!runtime.snapshot?.status.running || !!runtime.queue?.some((item) => item.is_actually_processing);
  const protectedWrite = !active || !runtimeKnown || running || runtime.mode !== 'full' || proofreadProtected;
  const disabled = protectedWrite || cache.loading || !!cache.error || saving || locating;
  const displayed = focusedItem ? [focusedItem] : cache.page?.items || [];
  const visibleItems = pageStatus ? displayed.filter((item) => String(item.translation_status) === pageStatus) : displayed;
  const pages = Math.max(1, Math.ceil((cache.page?.total || 0) / CACHE_PAGE_SIZE));
  const canonicalPath = cacheProjectDirectory(cache.variants?.variants.find((item) => item.variant === variant)?.path || '') || projectPath;
  const staleDraft = !!draft && (draft.projectPath !== projectPath || draft.original.cache_variant !== variant
    || (!!cache.statistics && draft.original.revision !== cache.statistics.revision));
  const filePaths = [...new Set(Object.entries(cache.statistics?.hierarchy || {}).flatMap(([directory, names]) => names.map((name) => {
    const parent = directory.replaceAll('\\', '/').replace(/\/$/, '');
    const candidate = directory === '.' ? name : `${parent}/${name}`;
    return candidate;
  })))];
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; locateRequest.current?.abort(); }; }, []);
  useEffect(() => { if (!active) locateRequest.current?.abort(); }, [active]);
  useEffect(() => { if (cache.page && selection.page >= pages) setSelection((value) => ({ ...value, page: pages - 1 })); }, [cache.page, pages, selection.page]);
  useLayoutEffect(() => {
    if (!dirty && !saving) return;
    const originalHash = editorHash.current;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const navigate: CacheNavigationGuard = (target) => {
      if (!isProofreadLocation(target) || target === '#/proofread' || target === originalHash) return true;
      window.history.replaceState(null, '', originalHash);
      setPendingHash(target); setConfirmDiscard(true);
      return false;
    };
    window.addEventListener('beforeunload', unload);
    registerNavigationGuard(navigate);
    return () => { window.removeEventListener('beforeunload', unload); registerNavigationGuard(undefined); };
  }, [dirty, saving, registerNavigationGuard]);
  const select = (changes: Partial<CacheSelection>) => {
    locateRequest.current?.abort(); setLocating(false); setFocusedItem(undefined); setPageStatus(''); setActionError('');
    setSelection((value) => ({ ...value, page: 0, ...changes }));
  };
  const refresh = () => { locateRequest.current?.abort(); cache.refresh(); if (focusedItem) locate(focusedItem.file_path, focusedItem.text_index, { refresh: true }); };
  const draftFor = (item: CacheItem): EditDraft => ({ original: item, projectPath, source_text: item.source_text,
    translated_text: item.translated_text, polished_text: item.polished_text, translation_status: item.translation_status });
  const sameItem = (item: CacheItem) => draft?.original.file_path === item.file_path && draft.original.text_index === item.text_index;
  const changeText = (item: CacheItem, field: CacheField, value: string) => {
    if (disabled || (draft && !sameItem(item))) return;
    locateRequest.current?.abort();
    if (!draft) setEditError('');
    setDraft((previous) => ({ ...(previous || draftFor(item)), [field]: value }));
  };
  const closeEdit = () => { if (saving) return; if (dirty) setConfirmDiscard(true); else { setDraft(undefined); setEditError(''); } };
  const save = async () => {
    if (!draft || !dirty || disabled || mutation.current || staleDraft) return;
    mutation.current = true; setSaving(true); setEditError('');
    const edits = fields.filter((field) => draft[field] !== draft.original[field]).map((field) => ({
      file_path: draft.original.file_path, text_index: draft.original.text_index, field, text: draft[field],
      ...(draft.translation_status !== draft.original.translation_status ? { status: draft.translation_status } : {}),
    }));
    const bodyEdits = edits.length ? edits : [{ file_path: draft.original.file_path, text_index: draft.original.text_index, status: draft.translation_status }];
    try {
      await api.request('/review/cache/items', { method: 'PUT', diagnostic: { taskId, stage: 'cache-save', blocking: true }, body: { project_path: projectPath, cache_variant: variant,
        project_id: draft.original.project_id, expected_revision: draft.original.revision, edits: bodyEdits } });
      if (mounted.current) { setDraft(undefined); refresh(); notify(t('gui.cacheEditor.saved')); }
    } catch (failure) {
      if (mounted.current) setEditError(failure instanceof ApiError && failure.status === 409 ? t('gui.cacheEditor.conflict') : errorMessage(failure));
    } finally { mutation.current = false; if (mounted.current) setSaving(false); }
  };
  const reloadDraft = async () => {
    if (!draft || mutation.current) return;
    mutation.current = true; setSaving(true);
    try {
      const item = await api.request<CacheItem>(`/review/cache/item?${cacheQuery(projectPath, variant, { file_path: draft.original.file_path, text_index: draft.original.text_index })}`);
      if (mounted.current) { setEditError(''); setDraft(draftFor(item)); refresh(); }
    } catch (failure) { if (mounted.current) setEditError(errorMessage(failure)); }
    finally { mutation.current = false; if (mounted.current) setSaving(false); }
  };
  const locate = (filePath: string, textIndex: number, options?: { refresh: boolean }) => {
    if (!options?.refresh && (draft || saving)) return;
    locateRequest.current?.abort();
    const controller = new AbortController(); locateRequest.current = controller;
    if (!options?.refresh) setLocating(true);
    setActionError('');
    void api.request<CacheItem>(`/review/cache/item?${cacheQuery(projectPath, variant, { file_path: filePath, text_index: textIndex })}`, { signal: controller.signal })
      .then((item) => { if (!controller.signal.aborted) { if (item.revision !== cache.statistics?.revision) cache.refresh(); setFocusedItem(item); setPageStatus(''); if (!options?.refresh) document.getElementById('cache-editor-items')?.scrollIntoView({ block: 'start' }); } })
      .catch((failure) => { if (!controller.signal.aborted) setActionError(errorMessage(failure)); })
      .finally(() => { if (mounted.current && locateRequest.current === controller) setLocating(false); });
  };
  useEffect(() => {
    if (active && focusedItem) locate(focusedItem.file_path, focusedItem.text_index, { refresh: true });
  }, [active]);
  return <div className="page cache-editor-page">
    <header className="page-heading cache-editor-heading"><a className="icon-button" href="#/tasks" aria-label={t('gui.cacheEditor.backToTasks')} title={t('gui.cacheEditor.backToTasks')}><ArrowLeft size={20} /></a>
      <div><h1>{t('gui.cacheEditor.title')}</h1><p className="muted cache-editor-subtitle">{fileName(reference?.inputPath || projectPath || taskId)}</p></div>
      <button className="secondary-button" disabled={!reference || !cache.statistics || disabled || !!draft} onClick={() => setShowExport(true)}><RefreshCw size={16} />{t('gui.cacheEditor.export')}</button>
    </header>
    {records.loading && !reference && <Loading />}
    {records.error && <Feedback message={records.error} retry={records.retry} />}
    {!records.loading && !reference && <Feedback message={t('gui.cacheEditor.missingTask')} />}
    {reference && <>
      <section className="panel cache-project-panel is-compact">
        <div className="cache-project-toolbar"><label htmlFor="cache-variant">{t('gui.cacheEditor.variant')}</label><select id="cache-variant" value={variant} disabled={!!draft || saving || cache.loading} onChange={(event) => { const next = event.target.value as CacheVariant; setVariant(next); rememberLocation(overridePath, next); select(initialSelection); setQuery(''); }}>
          <option value="main" disabled={!!cache.variants && !cache.variants.variants.some((item) => item.variant === 'main')}>{t('gui.cacheEditor.main')}</option><option value="proofread" disabled={!cache.variants?.variants.some((item) => item.variant === 'proofread')}>{t('gui.cacheEditor.proofread')}</option></select>
          {cache.statistics && <span className="muted">{t('gui.cacheEditor.identity', { name: cache.statistics.project_name, count: cache.statistics.total_items })}</span>}
          <button className="icon-button" disabled={!projectPath || saving || !!draft} aria-label={t('gui.cacheEditor.refresh')} title={t('gui.cacheEditor.refresh')} onClick={refresh}><RefreshCw size={17} /></button></div>
        <details className="cache-project-details" open={!projectPath || choosePath}><summary>{t('gui.cacheEditor.details')}</summary><div className="cache-project-details-body">
          <div className="cache-project-location"><FilePenLine size={18} /><div><strong>{t('gui.cacheEditor.projectPath')}</strong><p className="path-value">{projectPath || t('gui.cacheEditor.missingPath')}</p></div>
            <button className="text-button" disabled={!!draft || saving} onClick={() => { setPathInput(projectPath); setChoosePath((value) => !value); }}>{t('gui.cacheEditor.changePath')}</button></div>
          {(choosePath || !projectPath) && <form className="cache-path-form" onSubmit={(event) => { event.preventDefault(); if (pathInput.trim()) { setOverridePath(pathInput.trim()); setVariant('main'); rememberLocation(pathInput.trim(), 'main'); select(initialSelection); setChoosePath(false); } }}>
            <PathField api={api} id="cache-project-path" label={t('gui.cacheEditor.projectPath')} value={pathInput} mode="directory" onChange={setPathInput} disabled={saving || !!draft} />
            <button className="secondary-button" disabled={!pathInput.trim() || saving || !!draft}>{t('gui.cacheEditor.open')}</button></form>}
          {cache.statistics && <p className="field-hint">{t('gui.cacheEditor.revision', { revision: cache.statistics.revision.slice(0, 12) })}{taskId && <> · {t('gui.cacheEditor.taskId')}: {taskId}</>}</p>}
        </div></details>
      </section>
      {!!projectPath && <>
        {(running || !runtimeKnown || runtime.mode !== 'full') && <div className="cache-write-notice" role="status">{t(running ? 'gui.cacheEditor.runtimeProtected' : !runtimeKnown ? 'gui.cacheEditor.runtimeUnknown' : 'gui.cacheEditor.readOnly')}{runtimeError && <Feedback message={runtimeError} retry={runtime.retry} />}</div>}
        <div className="cache-editor-workspace">
        <div className="cache-editor-main">
        <section className="panel cache-items-panel" id="cache-editor-items" aria-label={t('gui.cacheEditor.title')}>
          <form className="cache-search-form" onSubmit={(event) => { event.preventDefault(); select({ query: query.trim(), file: '' }); }}>
            <label className="cache-search-input"><Search size={17} /><input aria-label={t('gui.cacheEditor.search')} placeholder={t('gui.cacheEditor.search')} value={query} disabled={!!draft} onChange={(event) => setQuery(event.target.value)} /></label>
            <select aria-label={t('gui.cacheEditor.scope')} value={selection.scope} disabled={!!draft} onChange={(event) => select({ scope: event.target.value as CacheSelection['scope'] })}>
              <option value="all">{t('gui.cacheEditor.allFields')}</option>{fields.map((field) => <option key={field} value={field}>{t(`gui.cacheEditor.${fieldLabels[field]}`)}</option>)}</select>
            <button type="submit" className="secondary-button" disabled={!!draft}>{t('gui.cacheEditor.searchAction')}</button>
            {(selection.query || focusedItem) && <button className="text-button" type="button" disabled={!!draft} onClick={() => { setQuery(''); select({ query: '' }); }}>{t(focusedItem ? 'gui.cacheEditor.showAll' : 'gui.cacheEditor.clearSearch')}</button>}
          </form>
          <div className="cache-filters"><select aria-label={t('gui.cacheEditor.file')} value={selection.file} disabled={!!draft || !!selection.query || selection.flagged} onChange={(event) => select({ file: event.target.value })}><option value="">{t('gui.cacheEditor.allFiles')}</option>
            {filePaths.map((path) => <option value={path} key={path}>{path}</option>)}</select>
            <label className="glossary-checkbox"><input type="checkbox" checked={selection.flagged} disabled={!!draft} onChange={(event) => select({ flagged: event.target.checked, file: '' })} />{t('gui.cacheEditor.flagged')}</label>
            <select aria-label={t('gui.cacheEditor.pageStatus')} value={pageStatus} disabled={!!draft} onChange={(event) => setPageStatus(event.target.value)}><option value="">{t('gui.cacheEditor.allStatuses')}</option>{statuses.map((status) => <option key={status} value={status}>{t(`gui.cacheEditor.status.${status}`)}</option>)}</select></div>
          <div className="cache-problem-track" ref={setMarkerContainer} />
          <div className="cache-review-feedback" ref={setFeedbackContainer} />
          {cache.loading && <Loading />}{cache.error && <Feedback message={cache.error} retry={refresh} />}{actionError && <Feedback message={actionError} />}
          {!cache.error && (!!cache.page || !cache.loading) && <>
            <div className="cache-comparison">
            <div className="cache-comparison-scroll" role="region" aria-label={t('gui.cacheEditor.comparison')} aria-busy={cache.loading} tabIndex={0}>
              <div className="cache-column-headings"><span>{t('gui.cacheEditor.source')}</span><span>{t('gui.cacheEditor.translation')}</span><span>{t('gui.cacheEditor.polished')}</span></div>
              <div className="cache-rows">{visibleItems.map((item) => {
                const editing = sameItem(item);
                return <article className={`cache-row${editing ? ' is-editing' : ''}`} key={JSON.stringify([item.file_path, item.text_index])}>
                  <header><span className="cache-row-path" title={item.file_path}>{fileName(item.file_path)} · {t('gui.cacheEditor.line', { index: item.text_index })}</span>
                    {item.manually_edited && <span className="cache-manual-indicator" aria-label={t('gui.cacheEditor.proofread.manuallyEdited')} title={t('gui.cacheEditor.proofread.manuallyEdited')}>✓</span>}
                    {editing && draft ? <div className="cache-row-actions">{dirty && <span className="muted">{t('gui.cacheEditor.unsavedRow')}</span>}
                      <select aria-label={t('gui.cacheEditor.status')} value={draft.translation_status} disabled={disabled || staleDraft} onChange={(event) => setDraft({ ...draft, translation_status: Number(event.target.value) })}>{statuses.map((status) => <option key={status} value={status}>{t(`gui.cacheEditor.status.${status}`)}</option>)}</select>
                      <button className="text-button" disabled={saving} onClick={closeEdit}>{t('gui.cacheEditor.cancel')}</button>
                      <button className="primary-button" disabled={!dirty || disabled || staleDraft || !draft.source_text.trim()} onClick={() => void save()}><Save size={14} />{t('gui.cacheEditor.save')}</button>
                    </div> : <button className="cache-status" disabled={disabled || !!draft} aria-label={`${t('gui.cacheEditor.status')} · ${item.file_path} · ${item.text_index}`} onClick={() => { locateRequest.current?.abort(); setEditError(''); setDraft(draftFor(item)); }}>{t(`gui.cacheEditor.status.${item.translation_status}`, undefined, String(item.translation_status))}</button>}
                  </header>
                  <div className="cache-row-texts">{fields.map((field) => <div key={field}><CacheText label={`${t(`gui.cacheEditor.${fieldLabels[field]}`)} · ${item.file_path} · ${item.text_index}`}
                    value={editing && draft ? draft[field] : item[field]} readOnly={disabled || (!!draft && !editing) || (editing && staleDraft)} onChange={(value) => changeText(item, field, value)} /></div>)}</div>
                  {editing && <div className="cache-inline-feedback">{staleDraft && <Feedback message={t('gui.cacheEditor.stale')} />}{editError && <Feedback message={editError} />}
                    {(editError || staleDraft) && <button type="button" className="text-button" disabled={saving} onClick={() => { setPendingHash('reload'); setConfirmDiscard(true); }}>{t('gui.cacheEditor.reloadEdit')}</button>}</div>}
                </article>;
              })}{!visibleItems.length && <p className="cache-empty muted">{t('gui.cacheEditor.empty')}</p>}</div>
            </div>
            <div className="cache-suggestion-host" ref={setSuggestionContainer} />
            </div>
            {!focusedItem && <nav className="cache-pagination" aria-label={t('gui.cacheEditor.title')}><span className="muted">{t('gui.cacheEditor.page', { page: selection.page + 1, pages, total: cache.page?.total || 0 })}</span>
              <button className="icon-button" aria-label={t('gui.cacheEditor.previous')} disabled={selection.page === 0 || !!draft} onClick={() => select({ page: selection.page - 1 })}><ChevronLeft size={18} /></button>
              <button className="icon-button" aria-label={t('gui.cacheEditor.next')} disabled={selection.page + 1 >= pages || !!draft} onClick={() => select({ page: selection.page + 1 })}><ChevronRight size={18} /></button></nav>}
          </>}
        </section>
        </div>
        {cache.statistics && <CacheProofread api={api} projectPath={canonicalPath} projectId={cache.statistics.project_id} revision={cache.statistics.revision} variant={variant}
          disabled={disabled || !!draft} active={active} profile={reference.profile} onChanged={refresh} onLocate={locate} onWriteProtectionChange={setProofreadProtected}
          markerContainer={markerContainer} suggestionContainer={suggestionContainer} feedbackContainer={feedbackContainer} navigationDisabled={!!draft || saving || locating} />}
        </div>
      </>}
      {showExport && <ReexportDialog api={api} reference={{ ...reference, outputPath: projectPath }} record={record} initialVariant={variant} disabled={disabled} active={active} onClose={() => setShowExport(false)} />}
    </>}
    {confirmDiscard && <GlossaryDialog active={active} title={t('gui.cacheEditor.unsaved')} busy={saving} onClose={() => { setConfirmDiscard(false); setPendingHash(''); }}>
      <footer className="form-footer"><button className="secondary-button" disabled={saving} onClick={() => { setConfirmDiscard(false); setPendingHash(''); }}>{t('gui.cacheEditor.keepEditing')}</button>
        <button className="primary-button" disabled={saving} onClick={() => { setConfirmDiscard(false); const target = pendingHash; setPendingHash(''); if (target === 'reload') { void reloadDraft(); return; } registerNavigationGuard(undefined); setDraft(undefined); setEditError(''); if (target) setTimeout(() => { window.location.hash = target; }, 0); }}>{t('gui.cacheEditor.discard')}</button></footer>
    </GlossaryDialog>}
  </div>;
}

function CacheText({ label, value, readOnly, onChange }: { label: string; value: string; readOnly: boolean; onChange: (value: string) => void }) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = textarea.current;
    if (element) { element.style.height = 'auto'; element.style.height = `${Math.min(320, Math.max(88, element.scrollHeight))}px`; }
  }, [value]);
  return <textarea ref={textarea} className="cache-inline-text" aria-label={label} value={value} readOnly={readOnly} rows={3} onChange={(event) => onChange(event.target.value)} />;
}
