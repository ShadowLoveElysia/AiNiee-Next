import { useEffect, useRef, useState } from 'react';
import { BookPlus, Check, ChevronLeft, ChevronRight, CircleHelp, Download, ImagePlus, Images, Play, RefreshCw, Square } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useTasks } from '../../api/useTasks';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { imagePath, key, m, pageState, projectPath, type Item, type Page, type Volume } from './api';
import { useManga, type Desk } from './useManga';
import { MangaSetup, useMangaRuntime } from './MangaSetup';
import { Compare } from './Compare';
import { ScriptEditor } from './ScriptEditor';
import { CreateDialog, DirectModeInfo, RunDialog, type Submission } from './DeskDialogs';
import './desk.css';

function Connection({ desk, refresh }: { desk: Desk; refresh(): void }) {
  return <div className="mg-empty panel">
    <Images size={38} strokeWidth={1.4} /><h2>{m('connect')}</h2>
    <p>{desk.offline}</p>
    <button className="primary-button" onClick={() => { refresh(); desk.reload(); }}><RefreshCw size={16} />{m('retry')}</button>
  </div>;
}

function JobBar({ desk, volume, disabled }: { desk: Desk; volume: Volume; disabled: boolean }) {
  const job = desk.detail;
  if (!job) return null;
  const running = job.status === 'running';
  const index = volume.pages.findIndex(p => p.id === job.page_id);
  return <div className="mg-job" role="status">
    <strong>{m('job.' + job.status)}</strong>
    {running && <span>{index >= 0 && m('page', { n: index + 1 })} · {m('stage.' + job.stage)}</span>}
    <progress value={job.finished} max={job.total} />
    <span>{job.finished} / {job.total}</span>
    <span>{m('calls', { n: job.calls, total: job.max_calls })}</span>
    {job.error && <span className="mg-alert">{job.error}</span>}
    {running && <button className="mg-tool" disabled={disabled || job.cancel_requested}
      onClick={() => void desk.perform(() => desk.worker.cancel(volume.project, job))}>
      <Square size={12} />{m(job.cancel_requested ? 'cancelling' : 'cancel')}</button>}
  </div>;
}

type Draft = { page: Page; items: Item[] };
type Filter = 'all' | 'issues' | 'pending' | 'done';

export function MangaDesk({ api, active }: { api: ApiClient; active: boolean }) {
  const runtime = useMangaRuntime(api, active);
  const desk = useManga(api, active && runtime.connected);
  useEffect(() => {
    if (active && desk.offline && runtime.data?.running && !runtime.loading) runtime.retry();
  }, [active, desk.offline, runtime.data?.running]);
  const { volume, detail, worker, busy, caps } = desk;
  const { mode } = useTasks(api, active);
  const [creating, setCreating] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [request, setRequest] = useState<Submission>();
  const [pageId, setPageId] = useState('');
  const [candidateId, setCandidateId] = useState('');
  const [selected, setSelected] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [draft, setDraft] = useState<Draft>();
  const pages = volume?.pages ?? [];
  const project = volume?.project;
  const page = pages.find(p => p.id === pageId) ?? pages[0];
  const index = pages.indexOf(page);
  const running = detail?.status === 'running';
  const readOnly = mode !== 'full' || !!project?.read_only || !!desk.offline || !!desk.loadError;
  const blocked = readOnly || busy || running;
  const dirty = !!draft;
  const conflict = dirty && (page?.id !== draft.page.id || page.revision !== draft.page.revision);
  const items = draft?.items ?? page?.script?.items ?? [];
  const current = items.find(item => item.item_id === selected) ?? items[0];
  const candidates = page?.candidates ?? [];
  const candidate = candidates.find(c => c.id === candidateId) ?? candidates.at(-1);
  const stale = new Set(volume?.stale_pages);
  const outdated = stale.has(page?.id);
  const report = candidate && detail?.reports.slice().reverse().find(r => r.candidate_id === candidate.id);
  const states = pages.map(p => pageState(p, stale.has(p.id)));
  const ready = (i: number) => ['accepted', 'noText'].includes(states[i]);
  const approved = states.filter((_, i) => ready(i)).length;
  const problem = (p: Page, i: number) => !ready(i) && (['review', 'outdated'].includes(states[i])
    || detail?.results[p.id]?.state === 'needs_review' || (detail?.page_id === p.id && !!detail?.error));
  const visible = pages.map((p, i) => ({ p, i })).filter(({ p, i }) => filter === 'all' ||
    (filter === 'done' ? ready(i) : filter === 'issues' ? problem(p, i) : !ready(i) && !problem(p, i)));
  const cloud = caps?.stages.render.status === 'ready';
  const [importing, setImporting] = useState('');
  const uploadFiles = useRef<HTMLInputElement>(null);
  const uploadCandidate = useRef<HTMLInputElement>(null);
  const selectedPage = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!dirty && !importing) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, importing]);
  useEffect(() => {
    const node = selectedPage.current;
    const list = node?.parentElement;
    if (!active || !node || !list) return;
    if (node.offsetTop < list.scrollTop || node.offsetTop + node.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = node.offsetTop;
    if (node.offsetLeft < list.scrollLeft || node.offsetLeft + node.offsetWidth > list.scrollLeft + list.clientWidth)
      list.scrollLeft = node.offsetLeft;
  }, [page?.id, filter, active]);

  function choose(id = '') {
    setPageId(id); setCandidateId(''); setSelected(''); desk.clearError();
  }
  function close() { setRequest(undefined); setCreating(false); desk.clearError(); }
  function change(next: Item[]) {
    if (page) setDraft(next.length ? { page: draft?.page ?? page, items: next } : undefined);
  }
  function filesPicked(input: HTMLInputElement, result: boolean) {
    const files = Array.from(input.files ?? []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    input.value = '';
    if (!project || !caps || !files.length) return;
    void desk.perform(async () => {
      if (files.some(f => !f.size || f.size > caps.max_upload_bytes)) throw new Error(m('fileLimit'));
      if (result) {
        await worker.addCandidate(project, page, files[0]); setCandidateId(''); return;
      }
      if (files.length + pages.length > 2000) throw new Error(m('pageLimit'));
      const progress = (n: number) => setImporting(m('importing', { n, total: files.length }));
      progress(0);
      try { await worker.append(project, files, progress); setFilter('all'); }
      finally { setImporting(''); }
    });
  }
  const pick = () => uploadFiles.current?.click();
  const upload = () => uploadCandidate.current?.click();
  const canUpload = !blocked && !dirty && !!page?.script && !outdated;
  const canSubmit = !blocked && !dirty && cloud;
  const add = <button className="secondary-button mg-pick" disabled={blocked || dirty} onClick={pick}>
    <ImagePlus size={17} strokeWidth={1.75} />{m('import')}</button>;
  const start = () => { desk.clearError(); setCreating(true); };
  const newProject = <button className="secondary-button" disabled={busy || dirty || mode !== 'full' || !!desk.offline}
    onClick={start}><BookPlus size={16} />{m('new')}</button>;
  return <div className="mg-desk">
    <header className="mg-head">
      <div className="mg-row mg-heading">
        <h1>{m('title')}</h1>
        <button className="mg-tool" aria-haspopup="dialog" onClick={() => setShowGuide(true)}>
          <CircleHelp size={15} />{m('direct.guide')}
        </button>
      </div>
      {runtime.data?.running && <button className="mg-tool" disabled={mode !== 'full' || busy || running || dirty || runtime.busy}
        onClick={() => void runtime.perform('stop')}><Square size={13} />{m('runtime.stop')}</button>}
      {runtime.connected && caps && <>
        {!!desk.projects.length && <select aria-label={m('project')} value={desk.id} disabled={busy || dirty}
          onChange={e => { choose(); setFilter('all'); desk.select(e.target.value); }}>
          {desk.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <button className="icon-button" aria-label={m('refresh')} disabled={busy} onClick={desk.reload}><RefreshCw size={17} /></button>
        <span className="mg-spacer" />{desk.id && newProject}
        {project && !!pages.length && add}
        {volume && !!pages.length && <button className="primary-button"
          disabled={!canSubmit || !pages.some(p => p.text_presence !== 'none_confirmed' && !p.active_page_final)}
          title={cloud ? m('run') : m('localHint')} onClick={() => { desk.clearError(); setRequest({ action: 'run', volume }); }}>
          <Play size={15} />{m('run')}</button>}
      </>}
    </header>
    <input hidden ref={uploadFiles} type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e => filesPicked(e.target, false)} />
    <input hidden ref={uploadCandidate} type="file" accept="image/png,image/jpeg,image/webp" onChange={e => filesPicked(e.target, true)} />
    {showGuide && <GlossaryDialog active={active} title={m('direct.guide')} onClose={() => setShowGuide(false)} wide>
      <DirectModeInfo />
      <p className="mg-note mg-direct-tip">{m('direct.tip')}</p>
    </GlossaryDialog>}
    {creating && <CreateDialog active={active} desk={desk} close={close} />}
    {request && <RunDialog request={request} active={active} desk={desk} close={close} />}
    {desk.error && !creating && !request && <Feedback message={desk.error} />}
    {desk.loadError && <Feedback message={desk.loadError} retry={desk.reload} />}
    {runtime.connected && desk.offline && caps && <Feedback message={desk.offline} retry={desk.reload} />}
    {importing && <p role="status" className="mg-note">{importing}</p>}
    {runtime.connected && runtime.error && <Feedback message={runtime.error} retry={runtime.retry} />}
    {!runtime.connected ? <MangaSetup runtime={runtime} readOnly={mode !== 'full'} />
      : !caps ? desk.offline ? <Connection desk={desk} refresh={runtime.retry} /> : <QuietLoading label={m('connect')} />
      : !desk.id ? <div className="mg-empty panel"><BookPlus size={36} /><h2>{m('first')}</h2><p>{m('firstHint')}</p>{newProject}</div>
      : !volume || !project ? !desk.loadError && <QuietLoading label={m('project')} />
      : !page ? <div className="mg-empty panel"><span className="mg-album"><Images size={32} strokeWidth={1.55} /></span>
        <h2>{project.name}</h2><p>{m('importHint')}</p>{add}</div>
      : <>
        <div className="mg-progress panel">
          <div className="mg-row">
            <strong>{m('progress', { n: approved, total: pages.length })}</strong>
            <progress value={approved} max={pages.length} />
            <span>{project.source_language} → {project.target_language}</span>
            {!cloud && <span className="mg-local" title={m('localHint')}><CircleHelp size={14} />{m('local')}</span>}
            {approved === pages.length && !dirty && !busy && !running && !desk.offline && !desk.loadError
              ? <a className="mg-tool" href={'/api' + projectPath(project.id) + '/export.cbz'} download="volume.cbz">
                <Download size={15} />{m('export')}</a>
              : <button className="mg-tool" disabled title={m('exportHint')}><Download size={15} />{m('export')}</button>}
          </div>
          <JobBar desk={desk} volume={volume} disabled={readOnly || busy} />
        </div>
        <div className="mg-main panel">
          <aside className="mg-pages">
            <select aria-label={m('filter')} value={filter} onChange={e => setFilter(e.target.value as Filter)}>
              {['all', 'issues', 'pending', 'done'].map(id => <option key={id} value={id}>{m('filter.' + id)}</option>)}
            </select>
            <div className="mg-list">
              {visible.map(({ p, i }) => <button key={p.id} aria-current={p.id === page.id ? 'page' : undefined}
                ref={p.id === page.id ? selectedPage : undefined} disabled={busy || dirty} onClick={() => choose(p.id)}>
                <img loading="lazy" alt="" src={imagePath(p.source.id, 'thumbnail')} />
                <span><strong>{m('page', { n: i + 1 })}</strong><small className={ready(i) ? 'ok' : problem(p, i) ? 'issue' : ''}>
                  {m(states[i])}</small></span>
              </button>)}
              {!visible.length && <p className="mg-note">{m('emptyFilter')}</p>}
            </div>
          </aside>
          <div className="mg-stage">
            <Compare key={page.id} page={page} candidate={candidate} items={items} selected={current?.item_id ?? ''}
              onSelect={setSelected} editable={!blocked && !conflict && page.text_presence !== 'none_confirmed' && items.length < 1000}
              canUpload={canUpload} upload={upload} add={box => {
                const id = key();
                change([...items, { item_id: id, reading_order: items.length + 1, approx_bbox: box, source_text: '', target_text: '',
                  speaker: '', tone: '', block_type: 'dialogue', locked: false }]); setSelected(id);
              }} />
            <div className="mg-row mg-bottom">
              <button className="icon-button" aria-label={m('prev')} disabled={busy || dirty || !index} onClick={() => choose(pages[index-1].id)}><ChevronLeft size={17} /></button>
              <span>{index + 1} / {pages.length}</span>
              <button className="icon-button" aria-label={m('next')} disabled={busy || dirty || index + 1 >= pages.length}
                onClick={() => choose(pages[index+1].id)}><ChevronRight size={17} /></button>
              <span className="mg-spacer" />
              {candidate && <select aria-label={m('candidate')} value={candidate.id} onChange={e => setCandidateId(e.target.value)}>
                {candidates.map((c, i) => <option key={c.id} value={c.id}>{m('candidate')} {i + 1} · {m(c.status === 'stale' ? 'outdated' : c.status === 'accepted' ? 'accepted' : 'review')}</option>)}
              </select>}
              <button className="mg-tool mg-pick" disabled={!canUpload} onClick={upload}><ImagePlus size={17} strokeWidth={1.75} />{m('upload')}</button>
            </div>
          </div>
          <aside className="mg-review">
            <ScriptEditor key={page.id} page={page} items={items} selected={current?.item_id ?? ''} select={setSelected}
              disabled={blocked} change={change} dirty={dirty} conflict={conflict} discard={() => { setDraft(undefined); desk.clearError(); }}
              noText={() => void desk.perform(() => worker.noText(project, page))}
              save={() => void desk.perform(async () => {
                if (!draft || conflict) return;
                await worker.save(project, draft.page, items); setDraft(undefined); setCandidateId('');
              })} />
            <section className="mg-verdict">
              <h2>{m('decision')}</h2>
              {outdated && <p className="mg-warning">{m('outdatedHint')}</p>}
              {report?.size_adjusted && <p className="mg-note">{m('direct.adjusted')}</p>}
              {report && <p className={report.passed ? 'mg-note' : 'mg-warning'}>{report.passed ? m('passed') : m('inspect') + ' · ' + report.issues?.join(' / ')}</p>}
              {!candidate && !!detail?.results[page.id]?.issues?.length && <p className="mg-warning">
                {detail.results[page.id].issues?.map(issue => issue === 'candidate_size_mismatch' ? m('direct.sizeMismatch') : issue).join(' / ')}
              </p>}
              {candidate && <button className="primary-button" disabled={blocked || dirty || outdated || candidate.status !== 'needs_review'}
                onClick={() => void desk.perform(() => worker.accept(project, page, candidate.id))}>
                <Check size={16} />{m(candidate.status === 'accepted' ? 'accepted' : 'accept')}</button>}
              {cloud && page.text_presence !== 'none_confirmed' && <div className="mg-row">
                <button className="secondary-button" disabled={!canSubmit || (outdated && !page.script)}
                  onClick={() => { desk.clearError(); setRequest({ volume, page, action: page.script ? 'replan' : 'run' }); }}>
                  {m(page.script ? 'replan' : 'one')}</button>
                {page.script && <button className="secondary-button" disabled={!canSubmit || outdated}
                  onClick={() => { desk.clearError(); setRequest({ volume, page, action: 'redraw' }); }}>{m('redraw')}</button>}
              </div>}
              {!cloud && <details className="mg-note"><summary>{m('enable')}</summary>{m('localHint')}</details>}
            </section>
          </aside>
        </div>
      </>}
  </div>;
}
