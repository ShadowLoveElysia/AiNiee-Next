import { useState } from 'react';
import { CloudUpload, PenTool, WandSparkles } from 'lucide-react';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { Feedback } from '../../components/Feedback';
import { m, type Page, type Volume } from './api';
import type { Desk } from './useManga';
import type { Routing } from './MangaSetup';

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

export function ModePicker({ active, name, enter, cancel, disabled }: {
  active: boolean; name: string; disabled: boolean; enter(): void; cancel?: () => void;
}) {
  const [choice, setChoice] = useState<'direct' | 'manual'>();
  const back = () => setChoice(undefined);
  return <section className="mg-empty mg-modes panel">
    <h2>{m('chooseMode')}</h2>
    <p>{name || m('first')}</p>
    <div className="mg-mode-list">
      <button className="mg-mode" onClick={() => setChoice('direct')} aria-haspopup="dialog">
        <WandSparkles size={24} /><strong>{m('direct.title')}</strong><span>{m('autoHint')}</span>
      </button>
      <button className="mg-mode" onClick={() => setChoice('manual')} aria-haspopup="dialog">
        <PenTool size={24} /><strong>{m('manual')}</strong><span>{m('manualHint')}</span>
      </button>
    </div>
    {cancel && <button className="mg-tool" onClick={cancel}>{m('back')}</button>}
    {choice === 'manual' && <GlossaryDialog title={m('manual')} active={active} onClose={back}>
      <div className="mg-form"><p>{m('developing')}</p>
        <div className="mg-row"><button className="secondary-button" onClick={back}>{m('back')}</button>
          <button className="primary-button" onClick={() => setChoice('direct')}>{m('useDirect')}</button></div>
      </div>
    </GlossaryDialog>}
    {choice === 'direct' && <GlossaryDialog title={m('notice')} active={active} onClose={back} wide icon={<CloudUpload size={21} />}>
      <div className="mg-form mg-run">
        <strong>{m('noticeHint')}</strong>
        <DirectModeInfo />
        <div className="mg-row"><button className="secondary-button" onClick={back}>{m('back')}</button>
          <span className="mg-spacer" /><button className="primary-button" disabled={disabled} onClick={() => { back(); enter(); }}>{m('understand')}</button></div>
      </div>
    </GlossaryDialog>}
  </section>;
}

export function CreateDialog({ desk, close, active, created }: DialogProps & { created(id: string): void }) {
  const [name, setName] = useState('');
  const [source, setSource] = useState('Japanese');
  const [target, setTarget] = useState('Chinese');
  return <GlossaryDialog title={m('new')} onClose={close} busy={desk.busy} active={active}>
    <form className="mg-form" onSubmit={event => {
      event.preventDefault();
      void desk.perform(async () => {
        const project = await desk.worker.create(name.trim(), source.trim(), target.trim());
        desk.refreshCatalog(); desk.select(project.id); created(project.id); close();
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

export function RunDialog({ desk, close, active, request, routing }: DialogProps & { request: Submission; routing?: Routing }) {
  const { volume, page, action } = request;
  const scope = page ? [page] : volume.pages.filter(p => p.text_presence !== 'none_confirmed' && !p.active_page_final);
  const [budget, setBudget] = useState(Math.min(100000, scope.length * 4));
  const [index, setIndex] = useState(1);
  const [consent, setConsent] = useState(false);
  const stale = desk.volume?.snapshot_cursor !== volume.snapshot_cursor;
  const repeat = !page && scope.filter(p => p.candidates.length > 0).length;
  return <GlossaryDialog title={m(page && action === 'run' ? 'one' : action)} onClose={close} busy={desk.busy} active={active} wide>
    <form className="mg-form mg-run" onSubmit={event => {
      event.preventDefault();
      if (!consent || stale || !scope.length) return;
      void desk.perform(async () => { await desk.worker.run(volume, action, budget, index, page?.id); close(); });
    }}>
      <div className="mg-row"><strong>{volume.project.name} · {page ? m('page', { n: volume.pages.indexOf(page) + 1 }) : m('scope', { n: scope.length })}</strong>
        <span className="mg-direct-tag">{m('direct.title')}</span></div>
      <p>{volume.project.source_language} → {volume.project.target_language} · {m(action === 'redraw' ? 'direct.redraw' : 'autoHint')}</p>
      <p className="mg-warning">{m('submitNotice')}</p>
      {routing?.edit && <div>
        <dl className="mg-direct-info">
          {routing.vision && <><dt>{m('visionTitle')}</dt><dd>{routing.vision.model} · {routing.vision.url}</dd></>}
          <dt>{m('editTitle')}</dt><dd>{routing.edit.model} · {routing.edit.url}</dd>
        </dl>
        <p className="mg-note">{m('changeService')}</p>
      </div>}
      {!!repeat && <p className="mg-warning">{m('repeat', { n: repeat })}</p>}
      <details><summary>{m('direct.guide')}</summary><DirectModeInfo redraw={action === 'redraw'} /></details>
      {action === 'replan' && <p className="mg-warning">{m('replanHint')}</p>}
      <details><summary>{m('advanced')}</summary><div className="mg-pair">
        <label>{m('volume')}<input required type="number" min="1" max="1000000" value={index} onChange={e => setIndex(Number(e.target.value))} /></label>
        <label>{m('maxCalls')}<input required type="number" min="1" max="100000" value={budget} onChange={e => setBudget(Number(e.target.value))} /></label>
      </div>
      <p className="mg-note">{m('budgetHint')}</p></details>
      <label className="mg-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />{m('consent')}</label>
      {stale && <p className="mg-warning">{m('error.EDIT_CONFLICT')}</p>}
      {desk.error && <Feedback message={desk.error} />}
      <button className="primary-button" disabled={!consent || !scope.length || stale || desk.busy}>{m('submit')}</button>
    </form>
  </GlossaryDialog>;
}
