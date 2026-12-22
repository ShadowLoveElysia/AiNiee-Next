import { useState } from 'react';
import { Download, ListChecks } from 'lucide-react';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { imagePath, m, mangaMessage, projectPath, type Delivery, type Page, type Volume, type VolumeResult } from './api';

export function needsAttention(row: VolumeResult) {
  return row.state === 'original' || row.state === 'warning';
}

function Detail({ page, row, open }: { page: Page; row: VolumeResult; open(id?: string): void }) {
  const [selected, select] = useState('');
  const items = page.script?.items.filter(item => row.item_issues[item.item_id]?.length) ?? [];
  const item = items.find(it => it.item_id === selected) ?? items[0];
  const candidate = page.candidates.find(c => c.id === (row.candidate_id || row.inspection_id) && c.status !== 'stale');
  const { width, height } = page.size;
  const [x,y,r,b] = item?.approx_bbox ?? [0,0,width,height];
  const pad = Math.max(16, Math.round(Math.max(r-x,b-y) * .4));
  const left = Math.max(0, x-pad), top = Math.max(0, y-pad);
  const viewBox = [left, top, Math.min(width,r+pad)-left, Math.min(height,b+pad)-top].join(' ');
  const pictures = [[m('source'), page.source.id], [m('traditional.plate'), candidate?.clean_plate], [m('result'), candidate?.asset_id]];
  return <div className="mg-inspect">
    <strong>{m('page',{ n: row.number })} · {row.filename}</strong>
    {row.issues.some(code => !item || !row.item_issues[item.item_id].includes(code)) &&
      <p>{row.issues.filter(code => !item || !row.item_issues[item.item_id].includes(code)).map(code => mangaMessage(code)).join(' / ')}</p>}
    {items.length > 0 && <div className="mg-index">{items.map(it =>
      <button type="button" key={it.item_id} aria-pressed={it === item}
        onClick={() => select(it.item_id)}>{m('lines', { n: it.reading_order })}</button>)}</div>}
    {item && <p>{row.item_issues[item.item_id].map(code => mangaMessage(code)).join(' / ')}</p>}
    <div className="mg-crops">{pictures.map(([label,id]) => id && <figure key={label}>
      <figcaption>{label}</figcaption>
      <svg viewBox={viewBox} role="img" aria-label={label}><image width={width} height={height} href={imagePath(id)} /></svg>
    </figure>)}</div>
    <button type="button" className="primary-button" onClick={() => open(item?.item_id)}>{m('checkText')}</button>
  </div>;
}

export function VolumeReview({ volume, delivery, active, disabled, open }: {
  volume: Volume; delivery: Delivery; active: boolean; disabled: boolean; open(page: string, item?: string): void;
}) {
  const [review, show] = useState(false);
  const [pageId, select] = useState('');
  const job = volume.tasks.find(j => j.id === delivery.job_id);
  const path = '/api' + projectPath(delivery.project_id) + '/jobs/' + encodeURIComponent(delivery.job_id);
  const flagged = delivery.pages.filter(needsAttention);
  const current = flagged.find(row => row.page_id === pageId) ?? flagged.find(row => row.state === 'original') ?? flagged[0];
  const page = current && volume.pages.find(p => p.id === current.page_id);
  return <section className="panel mg-delivery mg-row" aria-label={m('automation.report')}>
    <strong>{m('automation.reading')}</strong>
    <span>{m('automation.stats', { n: delivery.pages.length - flagged.length, warn: delivery.warnings,
      missing: delivery.originals, repaired: delivery.repaired_items })}</span>
    {job?.delivery_error && <span className="mg-warning">{m('error.DELIVERY_FAILED')}</span>}
    <span className="mg-spacer" />
    {!!flagged.length && <button className={job?.workflow === 'smart' ? 'secondary-button' : 'mg-tool'}
      disabled={disabled} onClick={() => show(true)}><ListChecks size={16} />{m('filter.issues')} {flagged.length}</button>}
    <a className="mg-tool" href={path + '/report'} download="report.json">{m('automation.report')}</a>
    <a className="primary-button" href={path + '/reading.cbz'} download="reading.cbz"><Download size={15} />{m('automation.download')}</a>
    {review && current && page && <GlossaryDialog title={m('automation.report')} wide active={active} onClose={() => show(false)}>
      <div className="mg-review-list">
        <div className="mg-index">{flagged.map(row => <button type="button" key={row.page_id}
          aria-pressed={row.page_id === current.page_id} onClick={() => select(row.page_id)}>
          {m('page',{ n: row.number })} · {m('automation.' + row.state)}</button>)}</div>
        <Detail key={current.page_id} page={page} row={current} open={item => {
          show(false); open(page.id, item);
        }} />
      </div>
    </GlossaryDialog>}
  </section>;
}
