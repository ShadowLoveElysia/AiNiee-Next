import { useEffect, useRef, useState } from 'react';
import { BookOpenText, Pause, ArrowLeftRight, BookPlus, Check, ChevronLeft, ChevronRight, CircleHelp, Download, ImagePlus, Images, Pencil, Play, RefreshCw, SlidersHorizontal, Square, X } from 'lucide-react';
import { defaultManga, type MangaPreferences } from '../../appearance/preferences';
import { t } from '../../i18n';
import type { ApiClient } from '../../api/client';
import { useTasks } from '../../api/useTasks';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { imagePath, key, letteringFor, m, mangaMessage, pageState, projectPath, protectedItems, type Item, type JobDetail, type MangaMode, type Page, type Project, type Volume } from './api';
import { useManga, type Desk } from './useManga';
import { MangaSetup, useMangaRuntime } from './MangaSetup';
import { Compare } from './Compare';
import { ScriptEditor } from './ScriptEditor';
import { OCRReviewDialog, useOCRReview } from './OCRReview';
import { direction, DirectModeInfo, ModePicker, ProjectDialog, DirectPanel, type Submission } from './DeskDialogs';
import { ImportArea, useMangaImport } from './MangaImport';
import { TranslationSetup } from './TranslationSetup';
import { StudioExport } from './StudioExport';
import { LanguagePanel } from './LanguagePanel';
import { VolumeReview, needsAttention } from './VolumeReview';
import { TraditionalPanel } from './TraditionalPanel';
import { mergeRegion, RegionDialog, type RegionDraft, type Selection } from './RegionDialog';
import { setBox } from './BoxEditor';
import { JobDetails, JobDialog, type JobAction } from './JobActions';
import { useLettering } from './useLettering';
import { usePinnedRuns, type Launch } from './usePinnedRuns';
import './desk.css';

function Connection({ desk, refresh }: { desk: Desk; refresh(): void }) {
  return <div className="mg-empty panel">
    <Images size={38} strokeWidth={1.4} /><h2>{m('connect')}</h2>
    <p>{desk.offline}</p>
    <button className="primary-button" onClick={() => { refresh(); desk.reload(); }}><RefreshCw size={16} />{m('retry')}</button>
  </div>;
}

function JobBar({ desk, job, volume, disabled, act }: { desk: Desk; job?: JobDetail; volume: Volume; disabled: boolean; act(action: JobAction): void }) {
  if (!job) return null;
  const running = job.status === 'running';
  const index = volume.pages.findIndex(p => p.id === job.page_id);
  const interrupted = job.pause_requested || job.terminate_requested || job.cancel_requested;
  const unknown = job.status === 'outcome_unknown';
  const recoverable = desk.caps?.job_recovery && job.options && !job.options.local_model &&
    (unknown || ['paused','cancelled','failed'].includes(job.status));
  return <div className="mg-job" role="status">
    <strong>{job.options?.region_id && m('region.draw') + ' · '}{m('job.' + job.status)}</strong>
    {(running || recoverable) && <span>{index >= 0 && m('page', { n: index + 1 })} · {m('stage.' + job.stage)}</span>}
    <progress value={job.finished} max={job.total} />
    <span>{job.finished} / {job.total}</span>
    <span>{m('live.calls', { n: job.calls, total: job.max_calls })}</span>
    {desk.caps?.job_recovery && <JobDetails job={job} />}
    {recoverable && (unknown ? <>
      {!job.terminate_requested && <button className="secondary-button" disabled={disabled} onClick={() => act({ kind: 'retry', volume, job })}>{m('live.retryAction')}</button>}
      <button className="mg-tool" disabled={disabled} onClick={() => act({ kind: 'skip', volume, job })}>{m(job.terminate_requested ? 'region.resolve' : 'live.skipAction')}</button>
    </> : <button className="secondary-button" disabled={disabled} onClick={() => act({ kind: 'resume', volume, job })}>{m('live.resumeAction')}</button>)}
    {job.error && !['CANCELLED','TERMINATED','PAUSED'].includes(job.error) &&
      <span className="mg-alert" title={job.error}>{unknown && recoverable ? m('live.unknown') : mangaMessage(job.error)}</span>}
    {desk.caps?.job_control && running && <button className="secondary-button" disabled={disabled || interrupted}
      onClick={() => void desk.perform(() => desk.worker.control(volume.project, job, 'pause'))}>
      <Pause size={14} />{m(job.pause_requested ? 'region.pausing' : 'region.pause')}</button>}
    {desk.caps?.job_control && (running || job.status === 'paused') &&
      <button className="mg-tool" disabled={disabled || job.terminate_requested} onClick={() => {
        if (window.confirm(m('region.terminateHint'))) void desk.perform(() => desk.worker.control(volume.project, job, 'terminate'));
      }}><Square size={13} />{m(job.terminate_requested ? 'region.ending' : 'region.terminate')}</button>}
    {running && !desk.caps?.job_control && <button className="mg-tool" disabled={disabled || job.cancel_requested}
      onClick={() => void desk.perform(() => desk.worker.cancel(volume.project, job))}>
      <Square size={12} />{m(job.cancel_requested ? 'cancelling' : 'cancel')}</button>}
  </div>;
}

type Draft = { page: Page; items: Item[]; submitted?: string };
type Filter = 'all' | 'issues' | 'pending' | 'done';

export function MangaDesk({ api, active, preferences = defaultManga, savePreferences, storageError, savedQuoteStyle }: {
  api: ApiClient; active: boolean; preferences?: MangaPreferences; savePreferences(value: MangaPreferences): void; storageError: boolean;
  savedQuoteStyle?: boolean;
}) {
  const runtime = useMangaRuntime(api, active, preferences);
  const desk = useManga(api, active && runtime.connected);
  useEffect(() => {
    if (active && desk.offline && runtime.data?.running && !runtime.loading) runtime.retry();
  }, [active, desk.offline, runtime.data?.running]);
  const { volume, detail, worker, busy, caps } = desk;
  const { mode } = useTasks(api, active);
  const [projectDialog, setProjectDialog] = useState<'new' | Project>();
  const [newVolume, setNewVolume] = useState(false);
  const [modes, setModes] = useState<Map<string, MangaMode>>(() => new Map());
  const [newMode, setNewMode] = useState<MangaMode>('direct');
  const [rail, setRail] = useState(false);
  const [focus, setFocus] = useState(false);
  const [showStats, setStats] = useState(false);
  const [proofing, setProofing] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [request, setRequest] = useState<Submission>();
  const [languageOpen, setLanguageOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [indices, setIndices] = useState<Record<string, number>>({});
  const panel = useRef<HTMLElement>(null);
  const [pageId, setPageId] = useState('');
  const [candidateId, setCandidateId] = useState('');
  const [selected, setSelected] = useState('');
  const [layoutId, setLayoutId] = useState('');
  const [savedLayout, setSavedLayout] = useState<Awaited<ReturnType<typeof worker.compose>>>();
  const [filter, setFilter] = useState<Filter>('all');
  const [region, setRegion] = useState<Selection>();
  const [pendingRegion, setPendingRegion] = useState<RegionDraft>();
  const [pendingOCR, setPendingOCR] = useState<{ page: string; job: string }>();
  const [regionConflict, setRegionConflict] = useState(false);
  const [action, setAction] = useState<JobAction>();
  const [draft, setDraft] = useState<Draft>();
  const pages = volume?.pages ?? [];
  const project = volume?.project;
  const page = pages.find(p => p.id === pageId) ?? pages[0];
  const index = pages.indexOf(page);
  const running = detail?.status === 'running';
  const readOnly = mode !== 'full' || !!project?.read_only || !!desk.offline || !!desk.loadError;
  const blocked = readOnly || busy || running || runtime.busy || !runtime.connected;
  const dirty = !!draft;
  const conflict = dirty && (page?.id !== draft.page.id || page.revision !== draft.page.revision);
  const marks = volume?.margin_ids?.[page?.id] ?? [];
  const savedItems = page?.script?.items.map(it => marks.includes(it.item_id) ? { ...it, is_mark: true } : it) ?? [];
  const items = draft?.items ?? savedItems;
  const current = items.find(item => item.item_id === selected) ?? items[0];
  const candidates = page?.candidates ?? [];
  const delivery = modes.get(desk.id) === 'traditional' && caps?.unattended ? desk.delivery : undefined;
  const outcomes = new Map(delivery?.pages.map(row => [row.page_id, row]));
  const outcome = outcomes.get(page?.id);
  const candidate = candidates.find(c => c.id === candidateId) ?? candidates.find(c => c.id === page?.active_page_final) ?? candidates.find(c => c.id === outcome?.candidate_id) ?? candidates.at(-1);
  const stale = new Set(volume?.stale_pages);
  const outdated = page?.language_stale || stale.has(page?.id);
  const report = candidate && !outdated ? detail?.reports.slice().reverse().find(r => r.candidate_id === candidate.id) : undefined;
  function pendingIssues(id: string) {
    const result = detail?.results[id];
    const resolved = volume?.language?.ocr_resolved?.[id];
    const complete = resolved && result?.uncertain?.length && result.uncertain.every(item => resolved.includes(item));
    return (result?.issues ?? []).filter(code => code !== 'uncertain_ocr' || !complete);
  }
  const issues = [...new Set([...(report?.issues ?? []), ...pendingIssues(page?.id), ...(outcome?.issues ?? [])])];
  const states = pages.map(p => pageState(p, stale.has(p.id)));
  const ready = (i: number) => ['accepted', 'noText'].includes(states[i]);
  const approved = states.filter((_, i) => ready(i)).length;
  const problem = (p: Page, i: number) => !ready(i) && (outcomes.has(p.id) ? needsAttention(outcomes.get(p.id)!)
    : ['review', 'outdated'].includes(states[i]) || !!pendingIssues(p.id).length ||
      (detail?.results[p.id]?.state === 'needs_review' && !detail.results[p.id].issues?.length) ||
      (detail?.page_id === p.id && !!detail?.error));
  const alerts = delivery ? pages.filter(problem) : pages.filter((p, i) => !ready(i) && (stale.has(p.id) || p.language_stale || pendingIssues(p.id).length));
  const visible = pages.map((p, i) => ({ p, i })).filter(({ p, i }) => filter === 'all' ||
    (filter === 'done' ? ready(i) || (!!delivery && !problem(p,i)) : filter === 'issues' ? problem(p, i) : !delivery && !ready(i) && !problem(p, i)));
  const cloud = caps?.stages.render.status === 'ready';
  const supportsTraditional = caps?.stages.traditional?.status === 'ready';
  const traditional = modes.get(desk.id) === 'traditional' && supportsTraditional;
  const choosing = newVolume || !modes.has(desk.id) || (!supportsTraditional && modes.get(desk.id) === 'traditional');
  const disableImport = blocked || !!region || !!action || dirty || choosing || !active || !!request || !!projectDialog || showGuide;
  const importer = useMangaImport(api, desk, disableImport, () => setFilter('all'));
  const importing = importer.progress;
  useEffect(() => {
    if (!draft?.submitted || draft.submitted !== detail?.id || page?.id !== draft.page.id || !page.script) return;
    const saved = page.script.items;
    if (saved.length === draft.items.length && saved.every((item, i) =>
      item.source_text === draft.items[i].source_text && item.approx_bbox.every((n, j) => n === draft.items[i].approx_bbox[j]))) {
      setDraft(undefined);
    }
  }, [draft, page, detail?.id]);
  useEffect(() => {
    if (runtime.connected) return;
    setModes(new Map()); setNewVolume(false); setProjectDialog(undefined); setRequest(undefined);
  }, [runtime.connected]);
  const selectedPage = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!dirty && !importing && !pendingRegion) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, importing, pendingRegion]);
  useEffect(() => {
    const node = selectedPage.current;
    const list = node?.parentElement;
    if (!active || !node || !list) return;
    if (node.offsetTop < list.scrollTop || node.offsetTop + node.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = node.offsetTop;
    if (node.offsetLeft < list.scrollLeft || node.offsetLeft + node.offsetWidth > list.scrollLeft + list.clientWidth)
      list.scrollLeft = node.offsetLeft;
  }, [page?.id, filter, active, rail, focus]);

  function choose(id = '') {
    setPendingOCR(undefined);
    setRequest(undefined);
    setPendingRegion(undefined); setRegionConflict(false);
    setPageId(id); setCandidateId(''); setSelected(''); setProofing(false); desk.clearError();
  }
  function close() { setRegion(undefined); setAction(undefined); setRequest(undefined); setProjectDialog(undefined); desk.clearError(); }
  function change(next: Item[]) {
    if (!page) return;
    const restored = !conflict && savedItems.length === next.length &&
      next.every((it, i) => it === savedItems[i] || JSON.stringify(it) === JSON.stringify(savedItems[i]));
    setDraft(next.length && !restored ? { page: draft?.page ?? page, items: next } : undefined);
  }
  function applyRegion(result: RegionDraft, job?: JobDetail) {
    setRegionConflict(false);
    if (result.jobId && !job) { setPendingRegion(result); return; }
    const next = !conflict && !outdated && page && mergeRegion(result, page, items, job);
    if (!next) { setRegionConflict(true); return; }
    change(next);
    setSelected(result.item.item_id);
    setProofing(true);
  }
  useEffect(() => {
    if (!pendingRegion || detail?.id !== pendingRegion.jobId ||
        ['running', 'outcome_unknown', 'paused', 'failed'].includes(detail.status)) return;
    setPendingRegion(undefined);
    if (detail.status === 'completed') applyRegion(pendingRegion, detail);
  }, [pendingRegion, detail, page]);
  function remember(id: string, engine: MangaMode) {
    setModes(current => new Map(current).set(id, engine));
    setNewVolume(false); choose(); setFilter('all');
  }
  const launched = useRef('');
  useEffect(() => {
    if (!delivery || delivery.job_id !== launched.current || dirty || choosing) return;
    launched.current = '';
    const next = delivery.pages.find(row => row.state === 'original') ?? delivery.pages.find(needsAttention);
    if (next && detail?.workflow === 'smart') {
      choose(next.page_id); setFilter('issues'); setRail(true);
    }
  }, [delivery, dirty, choosing, detail?.workflow]);
  function submitted(submission: Submission, id: string, pin?: Launch) {
    setCandidateId('');
    if (!submission.page && traditional && caps?.unattended) {
      launched.current = id; setPanelOpen(false); setFilter('all');
    }
    if (submission.reviewed) setDraft(prev => prev && { ...prev, submitted: id });
    if (pin) { pins.remember(submission, pin); setPanelOpen(false); }
  }
  function begin(submission: Submission, configure = false) {
    setLanguageOpen(false);
    desk.clearError(); setFocus(false);
    if (blocked || importing || conflict || detail?.status === 'outcome_unknown') return;
    const open = () => { setRequest(submission); runtime.retry(); };
    if (!configure && pins.start(submission, open, id => { submitted(submission, id); close(); })) return;
    setRequest(submission);
  }
  useEffect(() => {
    if (request && panel.current) {
      panel.current.scrollTop = 0;
      panel.current.focus({ preventScroll: true });
      panel.current.scrollIntoView({ block: 'nearest' });
    }
  }, [request]);
  const canSubmit = !blocked && !dirty;
  const layered = traditional && !!caps?.layered_preview;
  const autoRepair = caps?.unattended ? preferences.autoRepair !== false : undefined;
  const lettering = letteringFor(caps, preferences.lettering);
  const interactive = !!(layered && caps?.region_editing && !focus && !choosing && !request);
  const protectedText = page && protectedItems(page, marks);
  const hiddenOldMark = protectedText?.some(it => (!candidate?.ink?.length && !it.is_mark && marks.includes(it.item_id)) ||
    candidate?.ink?.some(ink => ink.item_id === it.item_id));
  const supportsOCRReview = caps?.stages.ocr_review?.status === 'ready';
  const recognized = supportsOCRReview && !!volume?.language?.recognized.includes(page?.id);
  const showEditor = !request && proofing && (traditional || !!page?.script || dirty || recognized);
  const review = useOCRReview(desk, page, active && !choosing && showEditor && !running && !dirty);
  const reviewing = review.dialog?.page === page?.id && !!review.dialog;
  useEffect(() => {
    if (!pendingOCR || detail?.id !== pendingOCR.job || running) return;
    setPendingOCR(undefined);
    if (pendingOCR.page === page?.id && !dirty && !choosing &&
      ['completed', 'needs_review'].includes(detail.status) && detail.results[page.id]?.uncertain?.length) {
      review.open(page.id);
    }
  }, [pendingOCR, detail, running, page?.id, dirty, choosing]);
  const live = useLettering(!!(active && layered && !reviewing && !choosing && !outdated && !conflict && (!candidateId || candidate || dirty) &&
    (dirty || (proofing && !!page?.script) || !candidate || candidate.status === 'stale' || hiddenOldMark)), worker, project, page, items, autoRepair, lettering, savedQuoteStyle);
  const activeCandidate = live || hiddenOldMark ? undefined : candidate;
  const unresolved = review.data?.items.some(it => it.item_id === current?.item_id);
  const decision = current && review.data?.decisions[current.item_id];
  const precise = !!(interactive && caps?.precise_layout && caps.can_edit_layout && current && !current.is_mark);
  const actual = live?.letters.find(it => it.id === current?.item_id);
  const layoutOnly = precise && showEditor && !current.locked && layoutId === current.item_id;
  const layoutBox = layoutOnly ? current.layout?.bounds ?? actual?.safe ?? current.approx_bbox : undefined;
  const candidateLayout = savedLayout && activeCandidate?.id === savedLayout.candidate_id ? savedLayout.layout : report?.layout;
  useEffect(() => { setLayoutId(''); }, [page?.id, current?.item_id, showEditor, precise, current?.locked]);
  const compose = async () => {
    if (!project || !page || blocked || conflict || outdated || live?.error || live?.pending) return;
    await desk.perform(async () => {
      const saved = await worker.compose(project, draft?.page ?? page, items, autoRepair, lettering);
      setSavedLayout(saved);
      setCandidateId(saved.candidate_id);
      setDraft(undefined); setProofing(false);
    });
  };
  const languages = project && !choosing && <button className="mg-tool mg-languages" aria-haspopup="dialog"
    title={m(running ? 'languageRunning' : dirty ? 'languageUnsaved' : 'editLanguages')} disabled={!canSubmit}
    onClick={() => { desk.clearError(); setProjectDialog(project); }}>
    <span>{direction(project)}</span><Pencil size={13} aria-hidden="true" />
  </button>;
  const passed = pages.flatMap((p, i) => {
    const result = detail?.results[p.id];
    const latest = p.candidates.at(-1);
    return states[i] === 'review' && result?.qa_passed && result.candidate_id === latest?.id && latest?.status === 'needs_review'
      ? [{ p, id: latest.id }] : [];
  });
  const canExport = !!pages.length && approved === pages.length;
  const canRun = (layered && caps?.unattended && pages.some((_, i) => !ready(i))) ||
    pages.some((p, i) => !ready(i) && states[i] !== 'review' && (!layered || !p.script || p.language_stale));
  const readyCount = delivery ? pages.length - delivery.warnings - delivery.originals : approved + passed.length;
  const isBlank = page?.text_presence === 'none_confirmed';
  const managed = !!runtime.data?.running && !runtime.data.external;
  const options = {
    preferences, savePreferences, volumeIndex: indices[desk.id] ?? volume?.language?.volume_index ?? 1,
    setVolumeIndex: (value: number) => setIndices(current => ({ ...current, [desk.id]: value })),
  };
  const pins = usePinnedRuns(api, desk, runtime.data, options, traditional, managed && !choosing && !readOnly);
  const currentRun: Submission | undefined = request ?? (traditional && panelOpen && volume && page && !isBlank && !dirty && !showEditor
    ? { volume, page, action: page.script ? 'replan' : 'run' } : undefined);
  const languageSide = languageOpen && !choosing && !focus && !showEditor && !request && managed && !!caps?.language_stages && !readOnly;
  const side = !languageSide && !choosing && !focus && !readOnly && !running && !conflict && currentRun?.volume.project.id === project?.id
    && (!currentRun?.page || currentRun.page.id === page?.id) && (!dirty || currentRun?.reviewed) ? currentRun : undefined;
  const target = side?.page ? side.action === 'run' ? 'one' : side.action : 'run';
  const hidePanel = () => { if (!request) setPanelOpen(false); close(); };
  useEffect(() => {
    if (!active || choosing || !page || projectDialog || showGuide || action || region || reviewing) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (focus) setFocus(false);
        else if (languageSide) setLanguageOpen(false);
        else if (request) close();
        else if (!dirty && showEditor) setProofing(false);
        else setRail(false);
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [active, choosing, page, request, projectDialog, showGuide, dirty, focus, showEditor, action, region, languageSide, reviewing]);
  const newProject = <button className="secondary-button" disabled={busy || dirty || mode !== 'full' || !!desk.offline}
    onClick={() => { desk.clearError(); setNewVolume(true); }}><BookPlus size={16} />{m('new')}</button>;
  return <div className={'mg-desk' + (focus && !choosing && page && !running && runtime.connected ? ' mg-focus' : '') + (importer.dragging ? ' is-dragging' : '')} {...importer.drop}>
    {importer.dragging && <div className="mg-drop-hint"><Images size={32} />{m('drop')}</div>}
    <header className="mg-head">
      <div className="mg-row mg-heading">
        <h1>{m('title')}</h1>
        {!traditional && <button className="mg-tool" aria-haspopup="dialog" onClick={() => setShowGuide(true)}>
          <CircleHelp size={15} />{m('direct.guide')}
        </button>}
        {!choosing && supportsTraditional && <button className="mg-tool" disabled={busy || dirty || running}
          onClick={() => { setModes(previous => { const next = new Map(previous); next.delete(desk.id); return next; }); choose(); }}>
          <ArrowLeftRight size={14} />{m('traditional.switch')}
        </button>}
        {!choosing && volume && page && !readOnly && !isBlank && <button className="mg-tool" aria-pressed={!!side}
          disabled={busy || running || dirty} onClick={() => {
            if (side) { setPanelOpen(false); close(); }
            else { setProofing(false); setPanelOpen(true); begin({ volume, page, action: page.script ? 'replan' : 'run' }, true); }
          }}><SlidersHorizontal size={14} />{m('panel')}</button>}
        {!choosing && managed && caps?.language_stages && volume && page &&
          <button className="mg-tool" aria-pressed={languageSide} disabled={busy || dirty || !!importing}
            onClick={() => { close(); setFocus(false); setProofing(false); setPanelOpen(false); setLanguageOpen(!languageSide); }}>
            <BookOpenText size={15}/>{m('lang.title')}</button>}
        {pins.pinned && <button className="mg-tool mg-unpin" disabled={busy}
          onClick={() => { pins.clear(); setPanelOpen(true); }}>{m('unpin')}</button>}
      </div>
      {runtime.data?.running && <button className="mg-tool" disabled={mode !== 'full' || busy || running || dirty || runtime.busy}
        onClick={() => void runtime.perform('stop')}><Square size={13} />{m('runtime.stop')}</button>}
      {runtime.connected && caps && <>
        {!!desk.projects.length && <select aria-label={m('project')} value={desk.id} disabled={busy || dirty || newVolume}
          onChange={e => { choose(); setFilter('all'); desk.select(e.target.value); }}>
          {desk.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <button className="icon-button" aria-label={m('refresh')} disabled={busy} onClick={desk.reload}><RefreshCw size={17} /></button>
        {languages}
        {page && !choosing && <button className="mg-tool" aria-pressed={showStats} onClick={() => setStats(!showStats)}>
          {m('progress', { n: readyCount, total: pages.length })}</button>}
        <div className="mg-row mg-volume-actions">
          {!newVolume && desk.id && newProject}
          {!choosing && volume && !!pages.length && <>
            <button className="secondary-button mg-pick" disabled={disableImport} onClick={importer.pick}>
              <ImagePlus size={17} strokeWidth={1.75} />{m('import')}</button>
            {caps.saved_layers && page && <StudioExport key={volume.project.id} active={active} worker={worker}
              volume={volume} page={page} candidate={candidate} delivery={delivery} disabled={!canSubmit} />}
            {canExport && canSubmit
              ? <a className="primary-button" href={'/api' + projectPath(volume.project.id) + '/export.cbz'} download="volume.cbz">
                <Download size={15} />{m('export')}</a>
              : <>
                {!!passed.length && !running && (!delivery || showStats) && <button className="secondary-button" disabled={!canSubmit}
                  onClick={() => void desk.perform(async () => {
                    for (const item of passed) await worker.accept(volume.project, item.p, item.id);
                  })}><Check size={16} />{m('acceptPassed', { n: passed.length })}</button>}
                {(canRun || running) && <button className="primary-button" disabled={!canSubmit}
                  onClick={() => begin({ action: 'run', volume })}>
                  <Play size={15} />{m(running ? 'job.running' : 'run')}</button>}
              </>}
          </>}
        </div>
      </>}
    </header>
    {managed && runtime.data?.hayai_fallback && <p role="status" className="mg-warning">
      {m('precision.' + runtime.data.hayai_fallback)}</p>}
    {managed && runtime.data?.charspot_fallback && <p role="status" className="mg-warning">
      {m('charspot.' + runtime.data.charspot_fallback)}</p>}
    {importer.picker}
    {region && <RegionDialog volumeIndex={options.volumeIndex} api={api} active={active} desk={desk} selection={region} close={close}
      managed={managed} preferRapid={preferences.ocr === 'rapidocr'} apply={applyRegion} />}
    {action && <JobDialog volumeIndex={options.volumeIndex} api={api} active={active} desk={desk} action={action}
      managed={!!runtime.data?.running && !runtime.data.external} close={close} />}
    {showGuide && <GlossaryDialog active={active} title={m('direct.guide')} onClose={() => setShowGuide(false)} wide>
      <DirectModeInfo />
      <p className="mg-note mg-direct-tip">{m('direct.tip')}</p>
    </GlossaryDialog>}
    {projectDialog && <ProjectDialog active={active} desk={desk} close={close} created={id => remember(id, newMode)}
      project={projectDialog === 'new' ? undefined : projectDialog}
      disabled={projectDialog === 'new' ? busy || mode !== 'full' || !!desk.offline : !canSubmit} />}
    {desk.error && !region && !action && !projectDialog && !side && !languageSide && <Feedback message={desk.error} />}
    {regionConflict && <p className="mg-warning" role="alert">{m('region.conflict')}</p>}
    {desk.loadError && <Feedback message={desk.loadError} retry={desk.reload} />}
    {traditional && !choosing && desk.deliveryError && <Feedback message={desk.deliveryError} retry={desk.reload} />}
    {runtime.connected && desk.offline && caps && <Feedback message={desk.offline} retry={desk.reload} />}
    {page && importing && <p role="status" className="mg-note">{importing}</p>}
    {runtime.connected && runtime.error && <Feedback message={runtime.error} retry={runtime.retry} />}
    {!runtime.connected ? <MangaSetup runtime={runtime} readOnly={mode !== 'full'} api={api} active={active}
      preferences={preferences} change={savePreferences} />
      : !caps ? desk.offline ? <Connection desk={desk} refresh={runtime.retry} /> : <QuietLoading label={m('connect')} />
      : choosing ? <ModePicker key={newVolume ? 'new' : desk.id} active={active}
        disabled={(!desk.id || newVolume) && (mode !== 'full' || busy || !!desk.offline)}
        name={newVolume ? '' : desk.projects.find(p => p.id === desk.id)?.name ?? ''}
        traditional={supportsTraditional}
        enter={engine => {
          if (newVolume || !desk.id) { setNewMode(engine); setProjectDialog('new'); }
          else remember(desk.id, engine);
        }}
        cancel={newVolume && desk.id ? () => setNewVolume(false) : undefined} />
      : !volume || !project ? !desk.loadError && <QuietLoading label={m('project')} />
      : !page ? <ImportArea name={project.name} disabled={disableImport} pick={importer.pick} progress={importing} />
      : <>
        {reviewing && <OCRReviewDialog active={active} desk={desk} page={page} volume={volume} review={review}
          blocked={blocked || dirty || !!page.language_stale || !!importing} select={setSelected} />}
        {delivery && <VolumeReview key={delivery.job_id} active={active} disabled={!canSubmit} volume={volume} delivery={delivery}
          open={(id,item) => { choose(id); setSelected(item ?? ''); setProofing(true); setPanelOpen(false); setFocus(false); }} />}
        {(showStats || regionConflict || !!desk.paused || running || !!detail?.error || detail?.status === 'paused' || detail?.status === 'cancelled') && <div className="mg-progress panel">
          <div className="mg-row">
            <span className="mg-direct-tag">{m(traditional ? 'traditional.title' : 'direct.title')}</span>
            <progress value={readyCount} max={pages.length} />
            <strong>{m('progress', { n: readyCount, total: pages.length })}</strong>
            {!running && !canExport && <span>{m(canRun ? traditional ? 'traditional.hint' : cloud ? 'autoHint' : 'configureHint' : passed.length ? 'acceptHint' : 'reviewHint')}</span>}
          </div>
          {(!desk.paused || showStats || detail?.error || detail?.status === 'paused' || regionConflict) &&
            <JobBar desk={desk} job={detail} volume={volume}
              disabled={readOnly || busy || (dirty && !running && detail?.id !== pendingRegion?.jobId)} act={setAction} />}
          <JobBar desk={desk} job={desk.paused} volume={volume}
            disabled={readOnly || busy || dirty || running || detail?.status === 'outcome_unknown'} act={setAction} />
        </div>}
        <div className={'mg-main panel' + (rail && !focus ? '' : ' no-rail') + ((showEditor || side || languageSide) && !focus ? ' is-proofing' : '')}>
          {rail && !focus && <aside className="mg-pages">
            <select aria-label={m('filter')} value={filter} onChange={e => setFilter(e.target.value as Filter)}>
              {['all', 'issues', 'pending', 'done'].map(id => <option key={id} value={id}>{m('filter.' + id)}</option>)}
            </select>
            <div className="mg-list">
              {visible.map(({ p, i }) => <button key={p.id} aria-current={p.id === page.id ? 'page' : undefined}
                ref={p.id === page.id ? selectedPage : undefined} disabled={busy || dirty} onClick={() => choose(p.id)}>
                <img loading="lazy" alt="" src={imagePath(p.source.id, 'thumbnail')} />
                <span><strong>{m('page', { n: i + 1 })}</strong><small className={ready(i) ? 'ok' : problem(p, i) ? 'issue' : ''}>
                  {m(p.language_stale ? 'needsTranslation' : outcomes.has(p.id) && !ready(i) ? 'automation.' + outcomes.get(p.id)!.state : states[i])}</small></span>
              </button>)}
              {!visible.length && <p className="mg-note">{m('emptyFilter')}</p>}
            </div>
          </aside>}
          <div className="mg-stage">
            <Compare interactive={interactive} update={next => change(items.map(it => it.item_id === next.item_id ? next : it))}
              reviewSource={id => {
                if (dirty || !review.data?.items.some(item => item.item_id === id)) return false;
                review.open(page.id, id);
                return true;
              }}
              retranslate={box => { desk.clearError(); setRegion({ box, items, volume, page }); }}
              key={page.id} page={page} live={live} candidate={activeCandidate} items={focus ? [] : items}
              layoutBox={layoutBox} layout={live || activeCandidate?.status === 'stale' ? undefined : candidateLayout}
              proofing={showEditor && !focus} selected={current?.item_id ?? ''} onSelect={id => { setRequest(undefined); setSelected(id); setProofing(true); }}
              editable={(interactive || showEditor) && !blocked && !conflict && !isBlank && !focus && !outdated} add={box => {
                const id = key();
                const next: Item = { item_id: id, reading_order: items.length + 1, approx_bbox: box, source_text: '', target_text: '',
                  speaker: '', tone: '', block_type: 'dialogue', locked: false };
                change([...items, interactive ? setBox(next, box) : next]); setSelected(id); setProofing(true);
              }} />
            <div className="mg-row mg-bottom">
              <button className="icon-button" aria-label={m('prev')} disabled={busy || dirty || !index} onClick={() => choose(pages[index-1].id)}><ChevronLeft size={17} /></button>
              <button className="mg-tool" aria-label={m('filter')} aria-pressed={rail} onClick={() => setRail(!rail)}>{index + 1} / {pages.length}</button>
              <button className="icon-button" aria-label={m('next')} disabled={busy || dirty || index + 1 >= pages.length}
                onClick={() => choose(pages[index+1].id)}><ChevronRight size={17} /></button>
              <span className="mg-spacer" />
              {!!alerts.length && <button className="mg-tool mg-alert-link" disabled={busy || dirty} onClick={() => {
                const next = alerts.find(p => pages.indexOf(p) > index) ?? alerts[0];
                choose(next.id); setFilter('issues'); setRail(true);
              }}>{m('filter.issues')} {alerts.length}</button>}
              <button className="mg-tool mg-focus-toggle" aria-pressed={focus} onClick={() => setFocus(!focus)}>{m('focus')}</button>
              {activeCandidate && <select aria-label={m('candidate')} value={activeCandidate.id} onChange={e => setCandidateId(e.target.value)}>
                {candidates.map((c, i) => <option key={c.id} value={c.id}>{m('candidate')} {i + 1} · {m(c.status === 'stale' ? 'outdated' : c.status === 'accepted' ? 'accepted' : 'review')}</option>)}
              </select>}
              {(page.script || ((traditional || recognized) && !isBlank)) && <button className="mg-tool" disabled={dirty || busy} aria-pressed={showEditor}
                onClick={() => { setRequest(undefined); setProofing(!showEditor); }}>{m('checkText')}</button>}
              {!isBlank && !side?.page && <button className="secondary-button" disabled={!canSubmit || detail?.status === 'outcome_unknown' || (outdated && !page.script)}
                onClick={() => begin({ volume, page, action: page.script ? 'replan' : 'run' })}>
                {m(page.script ? 'replan' : 'one')}</button>}
              {layered && page.script && live && !showEditor && <button className="primary-button" disabled={!canSubmit || outdated || !!live.error || live.pending}
                onClick={() => void compose()}><Check size={16} />{m('live.save')}</button>}
              {!layered && page.script && <button className="secondary-button" disabled={!canSubmit || outdated}
                onClick={() => begin({ volume, page, action: 'redraw' })}>{m(traditional ? 'traditional.typeset' : 'redraw')}</button>}
              {!page.script && (isBlank || outcome?.state === 'blank' || detail?.results[page.id]?.issues?.includes('confirm_no_text')) &&
                <button className="secondary-button" disabled={!canSubmit}
                  onClick={() => void desk.perform(() => worker.noText(project, page))}>{m(isBlank ? 'restore' : 'confirmEmpty')}</button>}
              {activeCandidate?.status === 'needs_review' && <button className="primary-button" disabled={!canSubmit || outdated}
                onClick={() => void desk.perform(() => worker.accept(project, page, activeCandidate.id))}>
                <Check size={16} />{m('accept')}</button>}
            </div>
            {live?.error && <Feedback message={live.error} />}
            {live && detail?.options?.region_id && !!issues?.length && <div className="mg-verdict">
              <p className="mg-warning" role="alert">{issues.map(code => mangaMessage(code)).join(' / ')}</p>
            </div>}
            {live && !detail?.options?.region_id && issues.filter(code =>
              ['outcome_unknown_skipped', 'uncertain_ocr', 'ocr_supplement_failed', 'ocr_review_limit', 'ocr_charspot_failed'].includes(code))
              .map(code => <p className="mg-warning" key={code}>{mangaMessage(code)}</p>)}
            {(!live && (outdated || report || issues?.length)) ? <div className="mg-verdict">
              {outdated && <p className="mg-warning">{m(page.language_stale ? 'languageStale' : 'outdatedHint')}</p>}
              {report?.size_adjusted && <p className="mg-note">{m('direct.adjusted')}</p>}
              {report?.passed && !issues.length ? <p className="mg-note">{m('passed')}</p>
                : !outdated && (report || !!issues?.length) && <p className="mg-warning" title={issues?.join(' / ')}>
                  {report && m('inspect')}{report && !!issues?.length && ' · '}
                  {issues?.map(code => mangaMessage(code)).join(' / ')}
                </p>}
            </div> : null}
          </div>
          {languageSide && <aside className="mg-review mg-sidebar" ref={panel} tabIndex={-1} aria-label={m('lang.title')}>
            <div className="mg-row mg-sidebar-heading">
              <BookOpenText size={16}/><h2>{m('lang.title')}</h2>
              <button className="icon-button" aria-label={m('back')} onClick={()=>setLanguageOpen(false)}><X size={15}/></button>
            </div>
            <LanguagePanel direct={!traditional} key={volume.project.id+String(traditional)} active={active} api={api} volume={volume} page={page} desk={desk}
              options={options} selected={current} disabled={!canSubmit || !!importing}
              locate={(p,id,inspect)=>{
                setLanguageOpen(false);choose(p.id);setFilter('all');setSelected(id||'');setProofing(!!id);
                if (inspect && supportsOCRReview && !p.language_stale) review.open(p.id, id);
              }}
              preview={(p,lines)=>{setLanguageOpen(false);choose(p.id);setProofing(true);setDraft({page:p,items:lines});setSelected(lines[0]?.item_id||'');}}/>
          </aside>}
          {side && <aside className="mg-review mg-sidebar" ref={panel} tabIndex={-1} aria-label={m('panel')}>
            <div className="mg-row mg-sidebar-heading">
              <SlidersHorizontal size={16} /><h2>{m(!traditional && !cloud ? 'configure' : side.reviewed ? 'traditional.translateDraft' : target)}</h2>
              <span className="mg-spacer" />
              <button className="icon-button" disabled={busy} aria-label={m('back')} onClick={hidePanel}><X size={15} /></button>
            </div>
            {storageError && <Feedback message={t('gui.settings.storageFailed')} />}
            <fieldset className="mg-sidebar-fields" disabled={blocked || !!importing || detail?.status === 'outcome_unknown'
              || (!!side.page && outdated && !side.page.script)}
              key={[side.volume.snapshot_cursor, side.volume.project.id, side.page?.id, side.action, !!side.reviewed, active, managed, preferences.ocr].join(':')}>
              {traditional ? <TraditionalPanel request={side} active={active} desk={desk} api={api} options={options}
                preview={(original, lines) => { setProofing(true); setDraft({ page: original, items: lines }); setSelected(''); }}
                reviewSource={(original, job) => {
                  setPanelOpen(false); setProofing(true); setSelected('');
                  if (job) setPendingOCR({ page: original.id, job });
                  else review.open(original.id);
                }}
                submitted={(id, pin) => submitted(side, id, pin)}
                managed={managed} close={close} />
                : cloud ? <DirectPanel request={side} active={active} desk={desk} options={options} close={close}
                    submitted={(id, pin) => submitted(side, id, pin)} routing={managed ? runtime.data?.routing : undefined} />
                : <TranslationSetup api={api} active={active} desk={desk} close={close} refresh={runtime.retry} managed={managed} />}
            </fieldset>
          </aside>}
          {showEditor && <aside className="mg-review">
            <ScriptEditor region={interactive && current && !current.is_mark ? () => {
                desk.clearError(); setRegion({ page, volume, items, box: current.approx_bbox, current });
              } : undefined} live={layered} previewBusy={!!live?.error || live?.pending || outdated}
              layoutBox={layoutBox} actualSize={actual?.size}
              adjustLayout={precise ? enable => setLayoutId(enable ? current.item_id : '') : undefined}
              review={review.data} reviewError={review.error} retryReview={review.retry} recognized={recognized}
              reading={pendingOCR?.page === page.id || review.pending} originals={review.originals}
              openReview={() => review.open(page.id, selected || undefined)}
              translateMark={layered && current?.is_mark && page.script && !outdated && !unresolved &&
                !review.pending && !review.error && decision !== 'keep' && !current.keep_original
                ? () => setAction({ kind: 'mark', volume, page, item: current }) : undefined}
              layout={traditional && !!caps.can_edit_layout} key={page.id} page={page} items={items} selected={current?.item_id ?? ''} select={setSelected}
              translate={traditional && !page.script ? () => begin({ volume, page, action: 'run', reviewed: items }) : undefined}
              disabled={blocked} change={change} dirty={dirty} conflict={conflict} discard={() => {
                setLayoutId(''); setDraft(undefined); setPendingRegion(undefined); setRegionConflict(false); desk.clearError();
              }}
              noText={() => void desk.perform(() => worker.noText(project, page))}
              save={layered ? () => void compose() : () => void desk.perform(async () => {
                if (!draft || conflict) return;
                await worker.save(project, draft.page, items); setDraft(undefined); setCandidateId('');
              })} />
          </aside>}
        </div>
      </>}
  </div>;
}
