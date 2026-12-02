import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiClient, errorMessage } from '../api/client';
import { cacheProjectDirectory, type CacheNavigationGuard, type CacheVariant, type CacheVariants } from '../api/cacheEditor';
import { sameInput, type ExecutionRecord } from '../api/taskRecords';
import type { RecentProjects } from '../api/contracts';
import { useResource } from '../api/useResource';
import { Feedback, Loading } from '../components/Feedback';
import { fileName } from '../components/FileImport';
import { PathField } from '../components/PathField';
import type { TaskReference } from '../components/TaskRecordActions';
import { t } from '../i18n';
import { CacheEditor } from './CacheEditor';

interface Props {
  api: ApiClient;
  taskId: string;
  location: string;
  active: boolean;
  registerNavigationGuard: (guard?: CacheNavigationGuard) => void;
}

export function ProofreadDesk({ api, taskId, location, active, registerNavigationGuard }: Props) {
  const parameters = new URLSearchParams(location.split('?')[1]);
  const projectPath = parameters.get('project_path') || '';
  const inputPath = parameters.get('input_path') || '';
  const projectReference = projectPath ? { inputPath, outputPath: projectPath,
    profile: parameters.get('profile'), rulesProfile: parameters.get('rules_profile') } : undefined;
  return taskId || projectReference
    ? <CacheEditor key={JSON.stringify([taskId, projectPath, inputPath])} api={api} taskId={taskId} projectReference={projectReference}
      active={active} registerNavigationGuard={registerNavigationGuard} />
    : <ProofreadProjectSelector api={api} active={active} />;
}

const recordReference = (record: ExecutionRecord): TaskReference => ({ taskId: record.task_id, inputPath: record.input_path,
  outputPath: record.output_path, profile: record.profile, rulesProfile: record.rules_profile });

interface CacheCandidate {
  project_path: string; input_path: string; cache_variant: CacheVariant;
  project_id: string; project_name: string; variants: CacheVariant[]; requires_confirmation: boolean;
}
interface CacheResolution {
  status: 'resolved' | 'missing' | 'ambiguous'; project_path: string | null; input_path: string | null;
  cache_variant: CacheVariant | null; project_id: string | null; candidates: CacheCandidate[];
}

function ProofreadProjectSelector({ api, active }: Pick<Props, 'api' | 'active'>) {
  const records = useResource<ExecutionRecord[]>(api, '/task-records', active);
  const recent = useResource<RecentProjects>(api, '/system/recent-projects', active);
  const [selected, setSelected] = useState('custom');
  const [customPath, setCustomPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [candidates, setCandidates] = useState<CacheCandidate[]>([]);
  const [candidate, setCandidate] = useState('');
  const [candidateSource, setCandidateSource] = useState<TaskReference>();
  const request = useRef<AbortController | null>(null);
  const history = useMemo(() => (records.data || []).filter((record) => !record.is_batch && !record.batch_snapshot
    && typeof record.input_path === 'string' && record.input_path.trim())
    .sort((left, right) => (right.finished_at || right.started_at || '').localeCompare(left.finished_at || left.started_at || '')), [records.data]);
  const files = useMemo(() => {
    const choices: TaskReference[] = [];
    for (const project of recent.data?.projects || []) {
      const record = history.find((item) => sameInput(item.input_path, project.path));
      if (!choices.some((item) => sameInput(item.inputPath, project.path))) choices.push(record ? recordReference(record)
        : { inputPath: project.path, profile: project.profile, rulesProfile: project.rules_profile });
    }
    for (const record of history) if (!choices.some((item) => sameInput(item.inputPath, record.input_path))) choices.push(recordReference(record));
    return choices;
  }, [history, recent.data]);
  const source = selected === 'custom' ? { inputPath: customPath.trim() } : files.find((item) => `recent:${item.inputPath}` === selected);
  const canOpen = active && !busy && !!source?.inputPath;
  useEffect(() => {
    if (!active) { request.current?.abort(); request.current = null; setBusy(false); }
    return () => { request.current?.abort(); request.current = null; };
  }, [active]);
  const reset = () => { setError(''); setCandidates([]); setCandidate(''); setCandidateSource(undefined); };
  const navigate = (resolved: TaskReference, variant: CacheVariant, projectId?: string) => {
    const parameters = new URLSearchParams({ project_path: resolved.outputPath!, cache_variant: variant,
      ...(resolved.taskId ? { task_id: resolved.taskId } : {}), ...(resolved.inputPath ? { input_path: resolved.inputPath } : {}),
      ...(resolved.profile ? { profile: resolved.profile } : {}), ...(resolved.rulesProfile ? { rules_profile: resolved.rulesProfile } : {}),
      ...(projectId ? { project_id: projectId } : {}),
    });
    window.location.hash = `/proofread?${parameters}`;
  };
  const openCandidate = (value: CacheCandidate, original: TaskReference) => navigate({ ...original, outputPath: value.project_path,
    inputPath: value.input_path, taskId: sameInput(value.input_path, original.inputPath) ? original.taskId : undefined }, value.cache_variant, value.project_id);
  const open = async () => {
    if (!canOpen || !source || request.current) return;
    if (candidates.length) {
      const chosen = candidates[Number(candidate)];
      if (candidate && chosen && candidateSource) openCandidate(chosen, candidateSource);
      return;
    }
    const controller = new AbortController(); request.current = controller; setBusy(true); setError('');
    try {
      const known = history.find((item) => sameInput(item.input_path, source.inputPath));
      const original = known ? recordReference(known) : source;
      const preferred = /(?:^|[\\/])AinieeCacheData_proofread\.json$/.test(original.inputPath) ? 'proofread' : 'main';
      const result = await api.request<CacheResolution>('/review/cache/resolve', { method: 'POST', signal: controller.signal,
        body: { input_path: original.inputPath, output_path: original.outputPath || undefined,
          profile: original.profile || undefined, rules_profile: original.rulesProfile || undefined, cache_variant: preferred } });
      if (controller.signal.aborted) return;
      if (result.status === 'resolved' && result.candidates.length === 1) openCandidate(result.candidates[0], original);
      else if (result.status === 'ambiguous' && result.candidates.length) {
        setCandidates(result.candidates); setCandidate(''); setCandidateSource(original);
      } else if (selected === 'custom') {
        const selectedCache = await api.request<CacheVariants>(`/review/cache/variants?${new URLSearchParams({ project_path: source.inputPath })}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const variant = selectedCache.variants.find((item) => item.variant === preferred) || selectedCache.variants[0];
        if (!variant) throw new Error(t('gui.cacheEditor.cacheNotFound'));
        navigate({ inputPath: '', outputPath: cacheProjectDirectory(variant.path) }, variant.variant);
      } else throw new Error(t('gui.cacheEditor.cacheNotFound'));
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { if (request.current === controller) { request.current = null; setBusy(false); } }
  };
  return <div className="page">
    <header className="page-heading"><h1>{t('gui.cacheEditor.title')}</h1></header>
    <section className="panel prepare-panel proofread-project-selector">
      <p className="proofread-selector-status muted">{t(!records.loading && !recent.loading && !files.length ? 'gui.cacheEditor.noRecentFiles' : 'gui.cacheEditor.selectionHint')}</p>
      {(records.loading || recent.loading) && <Loading />}
      {records.error && <Feedback message={records.error} retry={records.retry} />}
      {recent.error && <Feedback message={recent.error} retry={recent.retry} />}
      <form onSubmit={(event) => { event.preventDefault(); void open(); }}>
        <div className="field"><label htmlFor="proofread-task">{t('gui.cacheEditor.recentFiles')}</label>
          <select id="proofread-task" value={selected} disabled={!active || busy} onChange={(event) => { setSelected(event.target.value); reset(); }}>
            <option value="custom">{t('gui.cacheEditor.customPath')}</option>
            {files.map((item) => <option key={item.inputPath} value={`recent:${item.inputPath}`} title={item.inputPath}>{fileName(item.inputPath)} · {item.inputPath}</option>)}
          </select>
        </div>
        {selected === 'custom' && <div className="field"><label htmlFor="proofread-path">{t('gui.cacheEditor.chooseFile')}</label>
          <PathField api={api} id="proofread-path" mode="any" value={customPath} label={t('gui.cacheEditor.chooseFile')} disabled={!active || busy}
            onChange={(path) => { setCustomPath(path); reset(); }} /></div>}
        {candidates.length > 0 && <div className="field"><p className="field-hint">{t(candidates.some((item) => item.requires_confirmation) ? 'gui.cacheEditor.cacheSourceUnverified' : 'gui.cacheEditor.cacheAmbiguous')}</p>
          <label htmlFor="proofread-cache-candidate">{t('gui.cacheEditor.cacheCandidate')}</label><select id="proofread-cache-candidate" value={candidate} disabled={!active || busy} onChange={(event) => setCandidate(event.target.value)}>
            <option value="">{t('gui.common.select')}</option>{candidates.map((item, index) => <option value={index} key={`${item.project_path}:${item.project_id}:${item.input_path}`}>{item.project_name} · {item.project_path} · {t(`gui.cacheEditor.${item.cache_variant}`)}</option>)}
          </select></div>}
        {error && <Feedback message={error} />}
        <footer className="form-footer"><button type="submit" className="primary-button" disabled={!canOpen || candidates.length > 0 && !candidate}>{t(busy ? 'gui.cacheEditor.resolving' : 'gui.cacheEditor.open')}</button></footer>
      </form>
    </section>
  </div>;
}
