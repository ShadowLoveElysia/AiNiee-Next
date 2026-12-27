import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Redo2, ScanText, Undo2 } from 'lucide-react';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { imagePath, key, m, problem, type Box, type OCRChoice, type OCRConflict, type OCRDecision,
  type OCRReview, type Page, type Volume } from './api';
import type { Desk } from './useManga';

type Load = {
  stamp: string; data?: OCRReview; error?: string;
  originals?: { item_id: string; reading_order: number; source_text: string }[];
};

export function useOCRReview(desk: Desk, page: Page | undefined, active: boolean) {
  const { worker, volume } = desk;
  const [loaded, setLoaded] = useState<Load>();
  const [retry, reload] = useState(0);
  const [dialog, show] = useState<{ page: string; item?: string }>();
  const enabled = active && desk.caps?.stages.ocr_review?.status === 'ready' &&
    page && !page.language_stale && page.text_presence !== 'none_confirmed' && volume &&
    (page.script?.items.some(it => it.is_mark) || volume.language?.recognized.includes(page.id) || dialog?.page === page.id);
  const stamp = enabled && page && volume ? [volume.project.id, page.id, page.revision, volume.snapshot_cursor, retry].join('/') : '';
  useEffect(() => {
    if (!stamp || !volume || !page) return;
    const ctrl = new AbortController();
    Promise.all([
      worker.ocrReview(volume.project, page, ctrl.signal),
      page.script ? undefined : worker.original(volume.project, page, ctrl.signal),
    ]).then(([data, source]) => {
      if (ctrl.signal.aborted) return;
      if (data.page_id !== page.id || data.revision !== page.revision || data.project_revision !== volume.project.revision) {
        setLoaded({ stamp, error: m('conflict') });
      } else setLoaded({ stamp, data, originals: source?.items });
    }).catch(error => {
      if (!ctrl.signal.aborted) setLoaded({ stamp, error: problem(error) });
    });
    return () => ctrl.abort();
  }, [stamp, worker]);
  const current = loaded?.stamp === stamp ? loaded : undefined;
  const open = (id: string, item?: string) => { desk.clearError(); show({ page: id, item }); };
  const close = () => { desk.clearError(); show(undefined); };
  return {
    ...current, open, close, dialog, pending: !!stamp && !current,
    retry: () => { desk.reload(); reload(n => n + 1); },
  };
}

function Reading({ choice }: { choice: OCRChoice }) {
  // The worker returns half-open Unicode code point offsets, not UTF-16 indices.
  const chars = Array.from(choice.text);
  const parts = [];
  let at = 0;
  for (const [start, end] of choice.spans) {
    if (start < at || start > end || end > chars.length) return <>{choice.text}</>;
    parts.push(chars.slice(at, start).join(''));
    parts.push(<mark key={parts.length}>{chars.slice(start, end).join('') || '▏'}</mark>);
    at = end;
  }
  return <>{parts}{chars.slice(at).join('')}</>;
}

export function Crop({ page, entry }: { page: Page; entry: OCRConflict }) {
  const [context, setContext] = useState(false);
  const [highlight, setHighlight] = useState(true);
  const [failed, setFailed] = useState(false);
  const { width, height } = page.size;
  const [x, y, r, b] = entry.bounds;
  const pad = Math.max(10, Math.round(Math.min(r - x, b - y) * .32));
  const crop: Box = [Math.max(0, x - pad), Math.max(0, y - pad), Math.min(width, r + pad), Math.min(height, b + pad)];
  const [left, top, right, bottom] = context && entry.panel ? entry.panel : crop;
  return <div className="mg-ocr-art">
    <div className="mg-row">
      <span>{m('source')}</span>
      {entry.panel && <button type="button" className="mg-tool" aria-pressed={context}
        onClick={() => setContext(!context)}>{m('ocrReview.panel')}</button>}
      <button type="button" className="mg-tool" aria-pressed={highlight} onClick={() => setHighlight(!highlight)}>
        {highlight ? <Eye size={15} /> : <EyeOff size={15} />}{m('ocrReview.' + entry.scope)}</button>
    </div>
    {failed ? <button className="secondary-button" type="button" onClick={() => setFailed(false)}>{m('imageError')}</button> :
      <svg role="img" aria-label={m('ocrReview.crop')} viewBox={[left, top, right-left, bottom-top].join(' ')}>
        <svg x={left} y={top} width={right-left} height={bottom-top} overflow="hidden">
          <image x={-left} y={-top} width={width} height={height}
            href={imagePath(page.source.id)} onError={() => setFailed(true)} />
        </svg>
        {highlight && entry.highlights.map(([l,t,a,d],i) => <rect key={i} x={l} y={t} width={a-l} height={d-t}
          vectorEffect="non-scaling-stroke" />)}
      </svg>}
  </div>;
}

function sourceName(choice: OCRChoice) {
  const labels = { hayai: 'Hayai', charspot: 'CharSpot', fallback: m('ocrReview.fallback'),
    rapidocr: 'RapidOCR', draft: m('original') };
  return [labels[choice.source], choice.version, choice.precision?.toUpperCase(), choice.device,
    choice.recrop && m('ocrReview.recrop')].filter(Boolean).join(' · ');
}

export function ReadingOptions({ item, disabled, use }: {
  item: OCRConflict; disabled: boolean; use(choice: OCRChoice): void;
}) {
  return <>
    <div className="mg-row mg-ocr-reasons">
      <strong>{m('region', { n: item.reading_order })}</strong>
      {item.selected && <span className="mg-ocr-priority">{m('ocrReview.first')}</span>}
      {item.reasons.map(reason => <span key={reason}>{m('ocrReview.risk.' + reason)}</span>)}
    </div>
    {item.choices.map(choice => <div className="mg-ocr-choice" key={choice.id}>
      <div className="mg-row"><small>{sourceName(choice)}</small>
        <button type="button" className="mg-tool" disabled={disabled || !choice.selectable}
          onClick={() => use(choice)}>
          {m(!choice.selectable ? 'ocrReview.unusable' : choice.source === 'hayai' && !choice.recrop
            ? 'ocrReview.primary' : 'ocrReview.use')}</button></div>
      <p dir="auto"><Reading choice={choice} /></p>
    </div>)}
  </>;
}

type Props = {
  active: boolean; blocked: boolean; desk: Desk; page: Page; volume: Volume;
  review: ReturnType<typeof useOCRReview>; select(id: string): void;
};

export function OCRReviewDialog({ active, blocked, desk, page, volume, review, select }: Props) {
  const { data, dialog, close } = review;
  const [chosen, choose] = useState(dialog?.item);
  const [edit, write] = useState<{ binding: string; text: string }>();
  const [sent, setSent] = useState('');
  const [message, announce] = useState('');
  const last = useRef<{ signature: string; id: string } | undefined>(undefined);
  const item = data?.items.find(it => it.item_id === chosen) ?? data?.items[0];
  const stale = edit && data && item?.binding !== edit.binding;
  const disabled = blocked || desk.busy || !data || sent === volume.snapshot_cursor || !!stale;
  const project = volume.project;
  const discard = () => !edit || window.confirm(m('ocrReview.discard'));
  useEffect(() => {
    if (!edit) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [edit]);
  async function submit(action: OCRDecision | 'undo' | 'redo') {
    if (disabled || !data || (!item && typeof action !== 'string')) return;
    const signature = JSON.stringify([project.revision, page.id, page.revision, item?.binding, action]);
    if (last.current?.signature !== signature) last.current = { signature, id: key() };
    const editId = last.current.id;
    const done = await desk.perform(() => typeof action === 'string'
      ? desk.worker.reviewHistory(project, action, editId)
      : desk.worker.decideOCR(project, page, item!, action, editId));
    if (done) {
      setSent(volume.snapshot_cursor);
      write(undefined);
      announce(m('ocrReview.' + (typeof action === 'string' ? action + 'Done' : action.action === 'keep' ? 'kept' : 'confirmed')));
      choose(undefined);
      if (item) select(item.item_id);
    }
  }
  return <GlossaryDialog title={m('ocrReview.open')} icon={<ScanText size={18} />} active={active}
    wide busy={desk.busy} onClose={() => { if (discard()) close(); }}>
    <div className="mg-ocr-review">
      <div className="mg-row">
        <strong>{m('page', { n: volume.pages.indexOf(page) + 1 })}</strong>
        {data && <span>{m('ocrReview.remaining', { n: data.items.length })}</span>}
        <span className="mg-spacer" />
        {data?.can_undo && <button type="button" disabled={disabled || !!edit} className="mg-tool" onClick={() => void submit('undo')}>
          <Undo2 size={15} />{m('ocrReview.undo')}</button>}
        {data?.can_redo && <button type="button" disabled={disabled || !!edit} className="mg-tool" onClick={() => void submit('redo')}>
          <Redo2 size={15} />{m('ocrReview.redo')}</button>}
      </div>
      {desk.error && <Feedback message={desk.error} />}
      {review.error && <Feedback message={review.error} retry={review.retry} />}
      {review.pending && <QuietLoading label={m('ocrReview.open')} />}
      {message && <p role="status" className="mg-note">{message}</p>}
      {stale && <p role="alert" className="mg-warning">{m('conflict')}</p>}
      {data && !item && !edit && <p className="mg-note">{m('ocrReview.done')}</p>}
      {data && item && <div className="mg-index" aria-label={m('ocrReview.queue')}>
        {data.items.map(it => <button type="button" key={it.item_id} aria-pressed={it.item_id === item.item_id}
          className={it.selected ? 'mg-priority' : ''} disabled={desk.busy || !!edit}
          title={it.reasons.map(reason => m('ocrReview.risk.' + reason)).join(' · ')}
          onClick={() => { choose(it.item_id); select(it.item_id); announce(''); desk.clearError(); }}>
          {it.selected && <i aria-hidden="true" />}{it.reading_order}</button>)}
      </div>}
      {(item || edit) && <div className="mg-ocr-compare">
        {item && <Crop key={item.binding} entry={item} page={page} />}
        <div className="mg-ocr-readings">
          {item && <ReadingOptions item={item} disabled={disabled || !!edit}
            use={choice => void submit({ action: 'use', choice_id: choice.id })} />}
          {edit && <label>{m('ocrReview.correct')}
            <textarea rows={3} autoFocus value={edit.text} maxLength={16384} disabled={desk.busy}
              onChange={e => write({ ...edit, text: e.target.value })} /></label>}
          <p className="mg-note">{m('ocrReview.hint')}</p>
          <div className="mg-row">
            {edit ? <>
              <button type="button" className="primary-button" disabled={disabled || !edit.text.trim()}
                onClick={() => void submit({ action: 'edit', text: edit.text })}>{m('ocrReview.save')}</button>
              <button type="button" className="mg-tool" disabled={desk.busy} onClick={() => write(undefined)}>{m('cancel')}</button>
            </> : item && <>
              <button type="button" className="secondary-button" disabled={disabled}
                onClick={() => write({ binding: item.binding, text: item.choices[0]?.text ?? '' })}>{m('ocrReview.correct')}</button>
              <button type="button" className="mg-tool" disabled={disabled}
                onClick={() => void submit({ action: 'keep' })}>{m('ocrReview.keep')}</button>
            </>}
          </div>
        </div>
      </div>}
    </div>
  </GlossaryDialog>;
}
