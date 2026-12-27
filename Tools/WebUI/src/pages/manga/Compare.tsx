import { useState } from 'react';
import { overlay, useBoxes } from './BoxEditor';
import { Minus, Plus, ScanText, SquareDashedMousePointer } from 'lucide-react';
import { imagePath, m, type Box, type Candidate, type Item, type LayoutRecord, type Page } from './api';

import type { LiveLayers } from './useLettering';

interface Props {
  reviewSource?(id: string): boolean;
  live?: LiveLayers;
  interactive: boolean;
  update(item: Item): void;
  retranslate(box: Box, item?: Item): void;
  layoutBox?: Box; layout?: Record<string, LayoutRecord>; page: Page; candidate?: Candidate; items: Item[]; selected: string; editable: boolean; proofing: boolean;
  onSelect(id: string): void; add(box: Box): void;
}

function Artwork({ id, label }: { id: string; label: string }) {
  const [error, setError] = useState(false);
  return error ? <button className="mg-retry" onClick={() => setError(false)}>{m('imageError')}</button>
    : <img draggable={false} alt={label} src={imagePath(id)} onError={() => setError(true)} />;
}

export function Compare({ reviewSource, interactive, update, retranslate, live, layoutBox, layout, page, candidate, items, selected, onSelect, editable, add, proofing }: Props) {
  const [view, setMode] = useState<'both' | 'source' | 'result' | 'plate'>('both');
  const mode = !candidate && !live ? 'source' : view === 'plate' && !live && !candidate?.clean_plate ? 'both' : view;
  const plate = mode === 'plate';
  const ink = new Map(live?.letters.map(layer => [layer.id, layer]));
  const [zoom, setZoom] = useState(100);
  const { width, height } = page.size;
  const sheets = mode === 'both' ? 2 : 1;
  const fitRatio = width / height * sheets * zoom / 100;
  const gutters = sheets === 2 ? '2 * var(--sheet-padding) + var(--sheet-gap)' : '2 * var(--sheet-padding)';
  const outline = ink.get(selected)?.outline;
  const { tool, drawing, switchTool, paperEvents, boxEditor } = useBoxes({
    page, items, selected, proofing, editable, interactive, onSelect, update, add, retranslate, layoutBox, reviewSource,
  });
  const surface = 'mg-paper' + (drawing ? ' drawing' : '');
  const hasRoom = editable && items.length < 1000;
  return <section className="mg-compare">
    <div className="mg-tools">
      {(candidate || live) && <div className="mg-tabs">
        {(['both', 'source', 'result'] as const).map(id => <button key={id} aria-pressed={mode === id}
          onClick={() => { setMode(id); switchTool('select'); }}>{m(id)}</button>)}
        {(live || candidate?.clean_plate) && <button aria-pressed={mode === 'plate'}
          onClick={() => { setMode('plate'); switchTool('select'); }}>{m('traditional.plate')}</button>}
      </div>}
      {(proofing || interactive) && <button className="mg-tool" disabled={!hasRoom} aria-pressed={tool === 'draw'} title={m('draw')}
        onClick={() => { switchTool('draw'); if (plate || (!interactive && mode === 'result')) setMode('source'); }}>
        <SquareDashedMousePointer size={16} />{m('draw')}</button>}
      {interactive && <button className="mg-tool" disabled={!editable} aria-pressed={tool === 'translate'}
        onClick={() => { switchTool('translate'); if (plate) setMode('source'); }}>
        <ScanText size={16} />{m('region.draw')}</button>}
      <div className="mg-zoom">
        <button aria-label={m('smaller')} disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}><Minus size={15} /></button>
        <button title={m('fit')} onClick={() => setZoom(100)}>{zoom}%</button>
        <button aria-label={m('larger')} disabled={zoom >= 400} onClick={() => setZoom(zoom + 25)}><Plus size={15} /></button>
      </div>
    </div>
    <div className="mg-scroll">
      <div className="mg-sheets" style={{ width: zoom + '%',
        maxWidth: `calc((100cqh - var(--sheet-chrome)) * ${fitRatio} + ${gutters})` }}>
        {mode !== 'result' && !plate && <div className="mg-sheet">
          <div className="mg-caption"><span>{m('source')}</span><span>{width} × {height}</span></div>
          <div className={surface} style={{ aspectRatio: width + '/' + height }} {...paperEvents}>
            <Artwork id={page.source.id} label={m('source')} />
            {boxEditor('source_text')}
          </div>
        </div>}
        {(candidate || live) && mode !== 'source' && <div className="mg-sheet">
          <div className="mg-caption"><span>{m(plate ? 'traditional.plate' : 'result')}
            {proofing && !plate && ink.has(selected) && <> · {m('traditional.' + ink.get(selected)!.direction)} · {ink.get(selected)!.size} px</>}</span><span>{m(live ? live.pending ? 'live.updating' : 'live.preview' : candidate?.status === 'stale' ? 'outdated' : candidate?.status === 'accepted' ? 'accepted' : 'review')}</span></div>
          <div className={surface} style={{ aspectRatio: width + '/' + height }} {...paperEvents}>
            {live ? <>
              <Artwork id={page.source.id} label={m('source')} />
              {live.patches.map((patch,i) => <img key={'paper'+i} alt="" className="mg-layer" draggable={false}
                style={overlay(patch.bounds,page)} src={'data:image/png;base64,'+patch.image} />)}
              {!plate && live.letters.map(letter => <img key={letter.id} alt="" className="mg-layer" draggable={false}
                style={overlay(letter.bounds,page)} src={'data:image/png;base64,'+letter.image} />)}
              {proofing && !!outline?.length && <svg className="mg-balloon-guide" aria-hidden="true" viewBox={'0 0 '+width+' '+height}>
                <polygon fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeDasharray="4 3"
                  points={outline.map(point => point.join(',')).join(' ')} />
              </svg>}
            </> : candidate && <Artwork key={plate ? candidate.clean_plate : candidate.asset_id}
              id={plate && candidate.clean_plate || candidate.asset_id} label={m(plate ? 'traditional.plate' : 'result')} />}
            {!plate && boxEditor('target_text', item => ink.get(item.item_id) ?? layout?.[item.item_id])}
          </div>
        </div>}
      </div>
    </div>
    {(drawing || (proofing && items.length > 0)) && <div className="mg-footnote">
      {m(layoutBox && !drawing ? 'layout.onlyHint' : interactive ? tool === 'translate' ? 'region.drawHint' : 'region.editHint' : drawing ? 'drawHint' : 'sourceHint')}
    </div>}
  </section>;
}
