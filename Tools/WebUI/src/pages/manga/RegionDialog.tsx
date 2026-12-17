import { useEffect, useState } from 'react';
import type { ApiClient } from '../../api/client';
import { useResource } from '../../api/useResource';
import { Feedback, Loading } from '../../components/Feedback';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { imagePath, key, m, problem, type Box, type Item, type LocalOCR, type Page, type Volume } from './api';
import { setBox } from './BoxEditor';
import { translationPath, type Options } from './TranslationSetup';
import type { Desk } from './useManga';

export interface Selection {
  page: Page; volume: Volume; box: Box; items: Item[]; current?: Item;
}

export interface RegionDraft {
  page: Page; item: Item; items: Item[]; jobId: string;
}

function covered([l,t,r,b]: Box, box: Box) {
  const width = Math.max(0, Math.min(r, box[2]) - Math.max(l, box[0]));
  const height = Math.max(0, Math.min(b, box[3]) - Math.max(t, box[1]));
  return width * height >= (r-l) * (b-t) / 2;
}

export function RegionDialog({ api, active, desk, managed, selection, close, apply }: {
  api: ApiClient; active: boolean; desk: Desk; managed: boolean; selection: Selection;
  close(): void; apply(draft: RegionDraft): void;
}) {
  const { box, page, volume, items, current } = selection;
  const [x,y,r,b] = box;
  const { data, loading, error, retry } = useResource<Options>(api, translationPath, active && managed);
  const hayai = desk.caps?.stages.hayai?.status === 'ready';
  const [ocr, choose] = useState<LocalOCR>(hayai ? 'hayai' : 'rapidocr');
  const [text, write] = useState(current?.source_text ?? '');
  const [reading, setReading] = useState(!current);
  const [attempt, setAttempt] = useState(current ? 0 : 1);
  const [failure, setFailure] = useState('');
  const [approved, approve] = useState(false);
  const hits = current ? [current] : items.filter(it => !it.locked && (!it.is_mark || it.mark_translated) && covered(it.approx_bbox, box));
  const [replace, setReplace] = useState(hits.length > 0);
  const replaceIds = new Set(replace ? hits.map(it => it.item_id) : []);
  const invalid = !text.trim() || reading || desk.busy || page.revision !== desk.volume?.pages.find(p => p.id === page.id)?.revision ||
    volume.snapshot_cursor !== desk.volume?.snapshot_cursor || (!replace && items.length >= 1000);
  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    approve(false);
    setFailure('');
    setReading(true);
    desk.worker.regionOCR(volume, page, box, ocr, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (value.text.trim()) write(value.text);
      else setFailure(m('region.empty'));
    }).catch(e => { if (!controller.signal.aborted) setFailure(problem(e)); })
      .finally(() => { if (!controller.signal.aborted) setReading(false); });
    return () => controller.abort();
  }, [attempt, desk.worker, volume, page, box, ocr]);

  function prepare() {
    const first = replace ? hits[0] : undefined;
    const item = setBox(first ?? { item_id: key(), source_text: '', target_text: '', speaker: '', tone: '',
      block_type: 'dialogue', locked: false, approx_bbox: box, reading_order: items.length + 1 }, box);
    item.source_text = text.trim();
    item.keep_original = false;
    const next = items.filter(i => !replaceIds.has(i.item_id));
    next.splice(first ? items.indexOf(first) : next.length, 0, item);
    return { page, items: next, item };
  }
  return <GlossaryDialog active={active} busy={desk.busy} title={m('region.draw')} onClose={close}>
    <form className="mg-form mg-run" onSubmit={e => {
      e.preventDefault();
      if (invalid || !approved || (managed && (!data?.text_model || error || loading))) return;
      const draft = prepare();
      void desk.perform(async () => {
        const job = await desk.worker.translateRegion(volume, page, draft.item, ocr, data?.revision);
        apply({ ...draft, jobId: job.id });
        close();
      });
    }}>
      <svg className="mg-region-crop" viewBox={box[0]+' '+box[1]+' '+(r-x)+' '+(b-y)}
        width={r-x} height={b-y} role="img" aria-label={m('source')}>
        <image href={imagePath(page.source.id)} width={page.size.width} height={page.size.height} />
      </svg>
      <div className="mg-row">
        <select value={ocr} disabled={reading || desk.busy} aria-label={m('traditional.ocr')}
          onChange={e => { choose(e.target.value as LocalOCR); setAttempt(n => n + 1); }}>
          <option value="rapidocr">{m('traditional.rapidocr')}</option>
          <option value="hayai" disabled={!hayai}>{m('traditional.hayai')}</option>
        </select>
        <button className="mg-tool" type="button" disabled={reading || desk.busy}
          onClick={() => setAttempt(n => n + 1)}>{m('region.ocr')}</button>
        {reading && <Loading>{m('stage.recognize')}</Loading>}
      </div>
      {failure && <p className="mg-warning">{failure}</p>}
      <label>{m('original')}<textarea rows={3} maxLength={16384} value={text} disabled={reading || desk.busy}
        onChange={e => { write(e.target.value); approve(false); }} /></label>
      {hits.length > 0 && !current && <label className="mg-consent">
        <input type="checkbox" checked={replace} disabled={desk.busy}
          onChange={e => { setReplace(e.target.checked); approve(false); }} />
        {m('region.replace',{ n: hits.length })} · {hits.map(it => '#' + (items.indexOf(it)+1)).join(', ')}
      </label>}
      {data && <p>{m('textService')} · {data.profile} · {data.text_name} · {data.text_model}</p>}
      {managed && error && <Feedback message={error} retry={retry} />}
      <p className="mg-note">{m('region.scope')}</p>
      <label className="mg-consent"><input type="checkbox" checked={approved} disabled={reading || desk.busy}
        onChange={e => approve(e.target.checked)} />{m('consent')}</label>
      {desk.error && <Feedback message={desk.error} />}
      <div className="mg-row">
        <button type="button" className="secondary-button" disabled={invalid}
          onClick={() => { apply({ ...prepare(), jobId: '' }); close(); }}>{m('region.only')}</button>
        <button type="submit" className="primary-button" disabled={invalid || !approved || (managed && (!data?.text_model || !!error || loading))}>{m('region.submit')}</button>
      </div>
    </form>
  </GlossaryDialog>;
}
