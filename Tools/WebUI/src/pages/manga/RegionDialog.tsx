import { useEffect, useState } from 'react';
import type { ApiClient } from '../../api/client';
import { useResource } from '../../api/useResource';
import { Feedback, Loading } from '../../components/Feedback';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { hayaiLabel, imagePath, key, m, problem, type Box, type Item, type JobDetail, type LocalOCR, type OCRConflict, type Page, type Volume } from './api';
import { setBox } from './BoxEditor';
import { Crop, ReadingOptions } from './OCRReview';
import { translationPath, type Options } from './TranslationSetup';
import type { Desk } from './useManga';

export interface Selection {
  page: Page; volume: Volume; box: Box; items: Item[]; current?: Item;
}

export interface RegionDraft {
  page: Page; item: Item; originals: Item[]; jobId: string;
}

// A response belongs to the reviewed selection, never to a newer edit of the same ID.
export function mergeRegion(draft: RegionDraft, page: Page, items: Item[], job?: JobDetail) {
  const { item, originals, jobId } = draft;
  if (page.id !== draft.page.id || page.revision !== draft.page.revision ||
      page.source.content_hash !== draft.page.source.content_hash) return;
  let replacement = item;
  if (jobId) {
    if (job?.id !== jobId || job.status !== 'completed' || !job.region_text?.trim() ||
        job.page_id !== page.id || job.options?.region_id !== item.item_id ||
        job.options.region_revision !== page.revision || job.results[page.id]?.item_id !== item.item_id) return;
    replacement = { ...item, target_text: job.region_text, keep_original: false };
  }
  const ids = new Set(originals.map(line => line.item_id));
  const existing = items.filter(line => ids.has(line.item_id));
  if (existing.length !== originals.length || existing.some((line, i) =>
    line.locked || line.is_mark || JSON.stringify(line) !== JSON.stringify(originals[i]))) return;
  if (!existing.length && (items.length >= 1000 || items.some(line => line.item_id === item.item_id))) return;
  if (items.some(line => (line.locked || line.is_mark) && overlap(line.approx_bbox, item.approx_bbox))) return;
  const next = items.filter(line => !ids.has(line.item_id));
  const index = existing.length ? items.indexOf(existing[0]) : next.length;
  next.splice(index, 0, replacement);
  return next;
}

function overlap([l,t,r,b]: Box, box: Box) {
  const width = Math.max(0, Math.min(r, box[2]) - Math.max(l, box[0]));
  const height = Math.max(0, Math.min(b, box[3]) - Math.max(t, box[1]));
  return width * height / ((r-l) * (b-t));
}

export function RegionDialog({ api, active, desk, managed, selection, close, apply, preferRapid, volumeIndex }: {
  volumeIndex?: number;
  preferRapid?: boolean;
  api: ApiClient; active: boolean; desk: Desk; managed: boolean; selection: Selection;
  close(): void; apply(draft: RegionDraft): void;
}) {
  const { box, page, volume, items, current } = selection;
  const [x,y,r,b] = box;
  const { data, loading, error, retry } = useResource<Options>(api, translationPath, active && managed);
  const hayai = desk.caps?.stages.hayai?.status === 'ready';
  const [ocr, choose] = useState<LocalOCR>(hayai && !preferRapid ? 'hayai' : 'rapidocr');
  const [text, write] = useState(current?.source_text ?? '');
  const [reading, setReading] = useState(!current);
  const [review, setReview] = useState<OCRConflict>();
  const [unresolved, requireChoice] = useState(false);
  const supportsReview = desk.caps?.stages.ocr_review?.status === 'ready';
  const [attempt, setAttempt] = useState(current ? 0 : 1);
  const [failure, setFailure] = useState('');
  const [consent, approve] = useState('');
  const revision = managed ? data?.revision : 'external';
  const available = desk.caps?.stages.host_text?.status === 'ready';
  const preset=data?.presets?.find(p=>p.id===volume.language?.language?.text_api);
  const canTranslate = available && !!revision && (!managed || (!!(preset?.model||data?.text_model) && !error && !loading));
  const protectedItems = items.filter(it => (it.locked || it.is_mark) && overlap(it.approx_bbox, box) > 0);
  const protectedArea = protectedItems.length > 0;
  const hits = current ? [current] : items.filter(it => !it.locked && !it.is_mark && overlap(it.approx_bbox, box) >= 0.5);
  const [replace, setReplace] = useState(!!current || hits.length === 1);
  const stale = page.revision !== desk.volume?.pages.find(p => p.id === page.id)?.revision ||
    volume.snapshot_cursor !== desk.volume?.snapshot_cursor;
  const invalid = protectedArea || stale || !text.trim() || unresolved || reading || desk.busy || (!replace && items.length >= 1000);
  function confirmText(value: string) {
    write(value);
    requireChoice(false);
    approve('');
  }
  useEffect(() => {
    if (!attempt || protectedArea || stale) return;
    const controller = new AbortController();
    approve('');
    setFailure('');
    setReading(true);
    setReview(undefined);
    requireChoice(true);
    desk.worker.regionOCR(volume, page, box, ocr, controller.signal, supportsReview).then(value => {
      if (controller.signal.aborted) return;
      if (value.review) {
        if (value.review.bounds.some((v,i) => v !== box[i])) { setFailure(m('conflict')); return; }
        setReview(value.review);
      }
      if (value.text.trim()) {
        write(value.text);
        requireChoice(!!value.review);
      }
      else setFailure(m('region.empty'));
    }).catch(e => { if (!controller.signal.aborted) setFailure(problem(e)); })
      .finally(() => { if (!controller.signal.aborted) setReading(false); });
    return () => controller.abort();
  }, [attempt, desk.worker, volume, page, box, ocr, protectedArea, stale, supportsReview]);

  function prepare() {
    const first = replace ? hits[0] : undefined;
    const item = setBox(first ?? { item_id: key(), source_text: '', target_text: '', speaker: '', tone: '',
      block_type: 'dialogue', locked: false, approx_bbox: box, reading_order: items.length + 1 }, box);
    item.source_text = text.trim();
    if (first && item.source_text !== first.source_text) {
      item.target_text = '';
      item.keep_original = true;
      item.layout = undefined;
    } else if (replace && hits.length > 1) {
      item.target_text = hits.filter(it => !it.keep_original && it.target_text.trim()).map(it => it.target_text).join('\n');
      item.keep_original = !item.target_text;
    }
    return { page, originals: replace ? hits : [], item };
  }
  if (protectedArea || stale) return <GlossaryDialog active={active} title={m('region.draw')} onClose={close}>
    <p className="mg-warning" role="alert">{stale ? m('conflict') : m('region.protected') + ' ' +
      protectedItems.map(it => '#' + (items.indexOf(it) + 1)).join(', ')}</p>
  </GlossaryDialog>;
  return <GlossaryDialog active={active} busy={desk.busy} title={m('region.draw')} onClose={close}>
    <form className="mg-form mg-run" onSubmit={e => {
      e.preventDefault();
      if (invalid || !canTranslate || consent !== revision) return;
      const draft = prepare();
      void desk.perform(async () => {
        const job = await desk.worker.translateRegion(volume, page, draft.item, ocr, data?.revision, volumeIndex);
        apply({ ...draft, jobId: job.id });
        close();
      });
    }}>
      {review ? <div className="mg-ocr-review">
        <Crop key={review.binding} page={page} entry={review} />
        <ReadingOptions item={review} disabled={desk.busy || reading} use={choice => confirmText(choice.text)} />
        {unresolved && <p className="mg-note">{m('ocrReview.select')}</p>}
      </div> : <svg className="mg-region-crop" viewBox={box[0]+' '+box[1]+' '+(r-x)+' '+(b-y)}
        width={r-x} height={b-y} role="img" aria-label={m('source')}>
        <image href={imagePath(page.source.id)} width={page.size.width} height={page.size.height} />
      </svg>}
      <div className="mg-row">
        <select value={ocr} disabled={reading || desk.busy} aria-label={m('traditional.ocr')}
          onChange={e => { choose(e.target.value as LocalOCR); setAttempt(n => n + 1); }}>
          <option value="rapidocr">{m('traditional.rapidocr')}</option>
          <option value="hayai" disabled={!hayai}>{hayaiLabel(desk.caps)}</option>
        </select>
        <button className="mg-tool" type="button" disabled={reading || desk.busy}
          onClick={() => setAttempt(n => n + 1)}>{m('region.ocr')}</button>
        {reading && <Loading>{m('stage.recognize')}</Loading>}
      </div>
      {failure && <p className="mg-warning">{failure}</p>}
      <label>{m('original')}<textarea rows={3} maxLength={16384} value={text} disabled={reading || desk.busy}
        onChange={e => confirmText(e.target.value)} /></label>
      {hits.length > 0 && !current && <label className="mg-consent">
        <input type="checkbox" checked={replace} disabled={desk.busy}
          onChange={e => { setReplace(e.target.checked); approve(''); }} />
        {m('region.replace',{ n: hits.length })} · {hits.map(it => '#' + (items.indexOf(it)+1)).join(', ')}
      </label>}
      {data && <p>{m('textService')} · {data.profile} · {preset?.name??data.text_name} · {preset?.model??data.text_model}</p>}
      {managed && error && <Feedback message={error} retry={retry} />}
      {!available && <p className="mg-warning">{m('error.HOST_REQUIRED')}</p>}
      <p className="mg-note">{m('region.scope')}</p>
      <label className="mg-consent"><input type="checkbox" checked={!!consent && consent === revision} disabled={reading || desk.busy || !canTranslate}
        onChange={e => approve(e.target.checked && revision || '')} />{m('consent')}</label>
      {desk.error && <Feedback message={desk.error} />}
      <div className="mg-row">
        <button type="button" className="secondary-button" disabled={invalid}
          onClick={() => { apply({ ...prepare(), jobId: '' }); close(); }}>{m('region.only')}</button>
        <button type="submit" className="primary-button" disabled={invalid || !canTranslate || consent !== revision}>{m('region.submit')}</button>
      </div>
    </form>
  </GlossaryDialog>;
}
