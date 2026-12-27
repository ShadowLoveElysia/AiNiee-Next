import { useEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { Feedback } from '../../components/Feedback';
import { m, problem, protectedItems, type Candidate, type Delivery, type Page, type Volume } from './api';
import type { Desk } from './useManga';
import type { Format, Sheet } from './studioFiles';

interface Props {
  active: boolean; volume: Volume; delivery?: Delivery; page: Page; candidate?: Candidate; disabled: boolean; worker: Desk['worker'];
}

function collect(volume: Volume, page: Page, selected: Candidate | undefined, start: number, end: number, delivery?: Delivery) {
  const untouched = new Set(delivery?.pages.filter(row => ['blank', 'preserved'].includes(row.state)).map(row => row.page_id));
  const stale = new Set(volume.stale_pages);
  return volume.pages.slice(start - 1, end).map((p, i): Sheet => {
    const number = start + i;
    const candidate = p.id === page.id && start === end ? selected :
      p.candidates.find(c => c.id === p.active_page_final) ?? p.candidates.at(-1);
    const blank = (!p.script && p.text_presence === 'none_confirmed') || (untouched.has(p.id) && !candidate?.ink?.length);
    if (stale.has(p.id) || p.language_stale || (!blank && (!p.script || !candidate?.clean_plate ||
      candidate.status === 'stale' || candidate.script_hash !== p.script_hash ||
      candidate.script_revision !== p.script_revision || !candidate.ink?.length))) {
      throw new Error(m('studio.missing', { n: number }));
    }
    const protectedText = protectedItems(p, volume.margin_ids?.[p.id]);
    if (!blank && protectedText.some(item => candidate?.ink?.some(ink => ink.item_id === item.item_id))) {
      throw new Error(m('studio.protected', { n: number }));
    }
    return { page: p, candidate: blank ? undefined : candidate, number, protectedBoxes: protectedText.map(item => item.approx_bbox) };
  });
}

export function StudioExport({ active, volume, page, candidate, disabled, worker, delivery }: Props) {
  const [open, show] = useState(false);
  const [format, select] = useState<Format>('package');
  const [first, from] = useState(1);
  const [last, to] = useState(1);
  const [progress, update] = useState(0);
  const [error, fail] = useState('');
  const cancel = useRef<AbortController | null>(null);
  useEffect(() => () => cancel.current?.abort(), [active]);
  const total = volume.pages.length;
  const current = volume.pages.indexOf(page) + 1;
  const valid = Number.isInteger(first) && Number.isInteger(last) && first > 0 && first <= last && last <= total;

  async function start() {
    if (cancel.current || !valid || disabled) return;
    const control = cancel.current = new AbortController();
    fail(''); update(1);
    try {
      const sheets = collect(volume, page, candidate, first, last, delivery);
      const { downloadStudio } = await import('./studioFiles');
      await downloadStudio(sheets, format, worker, control.signal, update, async () =>
        (await worker.snapshot(volume.project.id)).project.revision === volume.project.revision);
      show(false);
    } catch (e) {
      if (!control.signal.aborted) fail(problem(e));
    } finally { cancel.current = null; update(0); }
  }

  return <>
    <button className="secondary-button" disabled={disabled} onClick={() => {
      fail(''); from(current); to(current); show(true);
    }}><Layers size={15} />{m('studio.title')}</button>
    {open && <GlossaryDialog active={active} title={m('studio.title')} busy={!!progress} onClose={() => show(false)}>
      <div className="mg-studio">
        <label>{m('studio.format')}
          <select disabled={!!progress} value={format} onChange={e => select(e.target.value as Format)}>
            {(['package', 'psd', 'jsx', 'png'] as const).map(f => <option key={f} value={f}>{m('studio.' + f)}</option>)}
          </select>
        </label>
        <div className="mg-row">
          <label>{m('studio.from')}<input type="number" min={1} max={total} value={first || ''}
            disabled={!!progress} onChange={e => from(Number(e.target.value))} /></label>
          <label>{m('studio.to')}<input type="number" min={first} max={total} value={last || ''}
            disabled={!!progress} onChange={e => to(Number(e.target.value))} /></label>
          <button className="mg-tool" disabled={!!progress} onClick={() => { from(1); to(total); }}>{m('studio.all')}</button>
        </div>
        <p className="mg-note">{m('studio.hint')}</p>
        {format !== 'png' && <p className="mg-note">{m('studio.type')}</p>}
        {error && <Feedback message={error} />}
        <div className="mg-row">
          {progress ? <><progress max={last - first + 1} value={progress} />
            <span>{progress} / {last - first + 1}</span>
            <button className="mg-tool" onClick={() => cancel.current?.abort()}>{m('cancel')}</button></>
            : <button className="primary-button" disabled={!valid || disabled} onClick={() => void start()}>{m('studio.save')}</button>}
        </div>
      </div>
    </GlossaryDialog>}
  </>;
}
