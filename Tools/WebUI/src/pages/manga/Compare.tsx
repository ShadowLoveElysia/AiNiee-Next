import { useRef, useState, type PointerEvent } from 'react';
import { ImagePlus, Minus, Plus, Scan, SquareDashedMousePointer } from 'lucide-react';
import { imagePath, m, type Box, type Candidate, type Item, type Page } from './api';

interface Props {
  page: Page; candidate?: Candidate; items: Item[]; selected: string; editable: boolean;
  onSelect(id: string): void; add(box: Box): void; upload(): void; canUpload: boolean;
}

function overlay([x, y, right, bottom]: Box, page: Page) {
  const { width, height } = page.size;
  return { left: x / width * 100 + '%', top: y / height * 100 + '%',
    width: (right - x) / width * 100 + '%', height: (bottom - y) / height * 100 + '%' };
}

function point(event: PointerEvent<HTMLDivElement>, page: Page): [number, number] {
  const rect = event.currentTarget.getBoundingClientRect();
  const coord = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value * max)));
  return [coord((event.clientX - rect.x) / rect.width, page.size.width),
    coord((event.clientY - rect.y) / rect.height, page.size.height)];
}

function Artwork({ id, label }: { id: string; label: string }) {
  const [error, setError] = useState(false);
  return error ? <button className="mg-retry" onClick={() => setError(false)}>{m('imageError')}</button>
    : <img draggable={false} alt={label} src={imagePath(id)} onError={() => setError(true)} />;
}

export function Compare({ page, candidate, items, selected, onSelect, editable, add, upload, canUpload }: Props) {
  const [mode, setMode] = useState<'both' | 'source' | 'result'>('both');
  const [zoom, setZoom] = useState(100);
  const [drawing, setDrawing] = useState(false);
  const start = useRef<[number, number] | undefined>(undefined);
  const [preview, setPreview] = useState<Box>();
  const { width, height } = page.size;
  const draw = drawing && editable;
  const boxAt = (e: PointerEvent<HTMLDivElement>): Box | undefined => {
    if (!start.current) return;
    const [x, y] = start.current;
    const [right, bottom] = point(e, page);
    return [Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)];
  };
  function reset() { start.current = undefined; setPreview(undefined); }
  return <section className="mg-compare">
    <div className="mg-tools">
      <div className="mg-tabs">
        {(['both', 'source', 'result'] as const).map(id => <button key={id} aria-pressed={mode === id}
          onClick={() => { setMode(id); setDrawing(false); reset(); }}>{m(id)}</button>)}
      </div>
      <button className="mg-tool" disabled={!editable} aria-pressed={draw} title={m('draw')}
        onClick={() => { setDrawing(!draw); reset(); if (mode === 'result') setMode('source'); }}>
        <SquareDashedMousePointer size={16} />{m('draw')}</button>
      <div className="mg-zoom">
        <button aria-label={m('smaller')} disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}><Minus size={15} /></button>
        <button title={m('fit')} onClick={() => setZoom(100)}>{zoom}%</button>
        <button aria-label={m('larger')} disabled={zoom >= 400} onClick={() => setZoom(zoom + 25)}><Plus size={15} /></button>
      </div>
    </div>
    <div className="mg-scroll">
      <div className="mg-sheets" style={{ width: zoom + '%' }}>
        {mode !== 'result' && <div className="mg-sheet">
          <div className="mg-caption"><span>{m('source')}</span><span>{width} × {height}</span></div>
          <div className={'mg-paper' + (draw ? ' drawing' : '')} style={{ aspectRatio: width + '/' + height }}
            onPointerDown={e => {
              if (!draw || !e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = point(e, page);
            }}
            onPointerMove={e => { if (draw && e.isPrimary && start.current) setPreview(boxAt(e)); }}
            onPointerCancel={reset}
            onPointerUp={e => {
              if (!draw || !e.isPrimary) return;
              const box = boxAt(e); reset();
              if (box && box[2] - box[0] >= 2 && box[3] - box[1] >= 2) { add(box); setDrawing(false); }
            }}>
            <Artwork id={page.source.id} label={m('source')} />
            {items.map((item, index) => <button key={item.item_id} className="mg-box"
              aria-label={m('region', { n: index + 1 })} aria-pressed={selected === item.item_id}
              style={overlay(item.approx_bbox, page)} onClick={() => onSelect(item.item_id)}>
              <span>{index + 1}</span></button>)}
            {draw && preview && <div className="mg-box preview" style={overlay(preview, page)} />}
          </div>
        </div>}
        {mode !== 'source' && <div className="mg-sheet">
          <div className="mg-caption"><span>{m('result')}</span><span>{candidate && m(candidate.status === 'stale' ? 'outdated' : candidate.status === 'accepted' ? 'accepted' : 'review')}</span></div>
          {candidate ? <div className="mg-paper" style={{ aspectRatio: width + '/' + height }}>
            <Artwork key={candidate.asset_id} id={candidate.asset_id} label={m('result')} />
          </div> : <div className="mg-placeholder" style={{ aspectRatio: width + '/' + height }}>
            <Scan size={28} strokeWidth={1.5} /><strong>{m('noResult')}</strong>
            {canUpload && <button className="secondary-button mg-pick" onClick={upload}><ImagePlus size={17} strokeWidth={1.75} />{m('upload')}</button>}
          </div>}
        </div>}
      </div>
    </div>
    <div className="mg-footnote">{draw ? m('drawHint') : m('sourceHint')}</div>
  </section>;
}
