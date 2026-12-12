import { useState } from 'react';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { Feedback } from '../../components/Feedback';
import { m, type Page, type Volume } from './api';
import type { Desk } from './useManga';

interface DialogProps { desk: Desk; close(): void; active: boolean }
export type Submission = { volume: Volume; page?: Page; action: 'run' | 'redraw' | 'replan' };

export function DirectModeInfo({ redraw = false }: { redraw?: boolean }) {
  return <dl className="mg-direct-info">
    <dt>{m('direct.benefits')}</dt>
    <dd>{m(redraw ? 'direct.redraw' : 'direct.speed')}</dd>
    {!redraw && <><dt>{m('direct.quality')}</dt><dd>{m('direct.draft')}</dd></>}
    <dt>{m('direct.image')}</dt><dd>{m('direct.imageRisk')}</dd>
    <dt>{m('direct.cost')}</dt><dd>{m('direct.charges')}</dd>
    <dt>{m('direct.privacy')}</dt>
    <dd>{m('cloudInfo')} {!redraw && m('direct.textProvider')} {m('direct.training')}</dd>
    <dt className="mg-confidential">{m('direct.confidential')}</dt>
    <dd><strong>{m('direct.sensitive')}</strong></dd>
  </dl>;
}

export function CreateDialog({ desk, close, active }: DialogProps) {
  const [name, setName] = useState('');
  const [source, setSource] = useState('Japanese');
  const [target, setTarget] = useState('Chinese');
  return <GlossaryDialog title={m('new')} onClose={close} busy={desk.busy} active={active}>
    <form className="mg-form" onSubmit={event => {
      event.preventDefault();
      void desk.perform(async () => {
        const project = await desk.worker.create(name.trim(), source.trim(), target.trim());
        desk.refreshCatalog(); desk.select(project.id); close();
      });
    }}>
      <label>{m('name')}<input required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>
      <div className="mg-pair">
        <label>{m('from')}<input required maxLength={200} value={source} onChange={e => setSource(e.target.value)} /></label>
        <label>{m('to')}<input required maxLength={200} value={target} onChange={e => setTarget(e.target.value)} /></label>
      </div>
      {desk.error && <Feedback message={desk.error} />}
      <button className="primary-button" disabled={desk.busy || !name.trim() || !source.trim() || !target.trim()}>{m('create')}</button>
    </form>
  </GlossaryDialog>;
}

export function RunDialog({ desk, close, active, request }: DialogProps & { request: Submission }) {
  const { volume, page, action } = request;
  const scope = page ? [page] : volume.pages.filter(p => p.text_presence !== 'none_confirmed' && !p.active_page_final);
  const [budget, setBudget] = useState(Math.min(100000, scope.length * 4));
  const [index, setIndex] = useState(1);
  const [consent, setConsent] = useState(false);
  const stale = desk.volume?.snapshot_cursor !== volume.snapshot_cursor;
  return <GlossaryDialog title={m(page && action === 'run' ? 'one' : action)} onClose={close} busy={desk.busy} active={active} wide>
    <form className="mg-form mg-run" onSubmit={event => {
      event.preventDefault();
      if (!consent || stale || !scope.length) return;
      void desk.perform(async () => { await desk.worker.run(volume, action, budget, index, page?.id); close(); });
    }}>
      <div className="mg-row"><strong>{volume.project.name} · {page ? m('page', { n: volume.pages.indexOf(page) + 1 }) : m('scope', { n: scope.length })}</strong>
        <span className="mg-direct-tag">{m('direct.title')}</span></div>
      <DirectModeInfo redraw={action === 'redraw'} />
      {action === 'replan' && <p className="mg-warning">{m('replanHint')}</p>}
      <div className="mg-pair">
        <label>{m('volume')}<input required type="number" min="1" max="1000000" value={index} onChange={e => setIndex(Number(e.target.value))} /></label>
        <label>{m('maxCalls')}<input required type="number" min="1" max="100000" value={budget} onChange={e => setBudget(Number(e.target.value))} /></label>
      </div>
      <p className="mg-note">{m('budgetHint')}</p>
      <label className="mg-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />{m('consent')}</label>
      {stale && <p className="mg-warning">{m('error.EDIT_CONFLICT')}</p>}
      {desk.error && <Feedback message={desk.error} />}
      <button className="primary-button" disabled={!consent || !scope.length || stale || desk.busy}>{m('submit')}</button>
    </form>
  </GlossaryDialog>;
}
