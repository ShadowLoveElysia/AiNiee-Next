import { ArrowDown, ArrowUp, LockKeyhole, LockKeyholeOpen, RotateCcw, Save, Trash2 } from 'lucide-react';
import { setBox } from './BoxEditor';
import { m, type Box, type Item, type Page } from './api';

interface Props {
  layout?: boolean; page: Page; items: Item[]; selected: string; select(id: string): void;
  change(items: Item[]): void; disabled: boolean; dirty: boolean; conflict: boolean;
  save(): void; discard(): void; noText(): void;
  translate?: () => void;
  region?: () => void;
  live?: boolean; previewBusy?: boolean; translateMark?: () => void;
}

export function ScriptEditor({ region, live, previewBusy, translateMark, layout, page, items, selected, select, change, disabled, dirty, conflict, save, discard, noText, translate }: Props) {
  const index = Math.max(0, items.findIndex(item => item.item_id === selected));
  const current = items[index];
  function update(fields: Partial<Item>) {
    change(items.map((item, pos) => pos === index ? { ...item, ...fields } : item));
  }
  function move(step: number) {
    const next = items.slice();
    next.splice(index, 1);
    next.splice(index + step, 0, current);
    change(next);
  }
  function resize(side: number, value: number) {
    const box = [...current.approx_bbox] as Box;
    box[side] = Math.max(0, Math.round(value));
    update(region ? setBox(current, box) : { approx_bbox: box });
  }
  const invalidSource = items.some(({ source_text, approx_bbox: [x, y, r, b] }) =>
    !source_text.trim() || x >= r || y >= b || r > page.size.width || b > page.size.height);
  const invalid = invalidSource || items.some(item => {
    const [x, y, r, b] = item.layout?.bounds ?? item.approx_bbox;
    return (!live && !item.target_text.trim()) || (item.layout?.font_size != null && (item.layout.font_size < 7 || item.layout.font_size > 180)) || (!!item.layout?.bounds && (r-x < 9 || b-y < 9 || x < 0 || y < 0 || r > page.size.width || b > page.size.height));
  });
  const sourceOnly = translate && items.every(item => !item.target_text.trim() && !item.locked);
  const mark = !!current?.is_mark && !current?.mark_translated;
  return <section className="mg-script">
    <div className="mg-row"><h2>{m('lines', { n: items.length })}</h2>
      {dirty && <button className="mg-tool" disabled={disabled} onClick={discard}><RotateCcw size={14} />{m('discard')}</button>}
    </div>
    {conflict && <p className="mg-warning" role="alert">{m('conflict')}</p>}
    {current ? <>
      <div className="mg-index">
        {items.map((item, i) => <button key={item.item_id} className={item.is_mark ? 'mg-margin' : ''} aria-pressed={index === i}
          onClick={() => select(item.item_id)} title={item.target_text || item.source_text}>
          {i + 1}{item.locked && <LockKeyhole size={11} />}</button>)}
      </div>
      <fieldset disabled={disabled}>
        <div className="mg-row mg-line-actions">
          <button className="mg-tool" aria-pressed={current.locked} disabled={!current.source_text.trim() || !current.target_text.trim()}
            onClick={() => update({ locked: !current.locked })}>
            {current.locked ? <LockKeyhole size={14} /> : <LockKeyholeOpen size={14} />}{m(current.locked ? 'locked' : 'lock')}</button>
          <button className="icon-button" aria-label={m('up')} disabled={!index} onClick={() => move(-1)}><ArrowUp size={16} /></button>
          <button className="icon-button" aria-label={m('down')} disabled={index === items.length - 1} onClick={() => move(1)}><ArrowDown size={16} /></button>
          <button className="icon-button" disabled={current.locked || (!live && items.length === 1 && !!page.script)}
            aria-label={m('delete')} onClick={() => {
              if (items.length === 1 && page.script) {
                update({ keep_original: true, target_text: '' }); return;
              }
              const next = items.filter(item => item !== current);
              change(next); select(next[Math.min(index, next.length - 1)]?.item_id ?? '');
            }}><Trash2 size={15} /></button>
        </div>
        {region && !mark && <button type="button" className="mg-tool" disabled={current.locked} onClick={region}>{m('region.retry')}</button>}
        <label>{m('original')}<textarea readOnly={current.locked} rows={3} maxLength={16384}
          value={current.source_text} onChange={e => update({ source_text: e.target.value })} /></label>
        {mark ? <div className="mg-note">
          <p>{m('live.mark')}</p>
          {translateMark && <button type="button" className="secondary-button" disabled={dirty || current.locked || conflict}
            onClick={translateMark}>{m('live.markAction')}</button>}
        </div> : <label>{m('translated')}<textarea readOnly={current.locked} rows={4} maxLength={16384}
          value={current.keep_original ? '' : current.target_text} onChange={e => update({ target_text: e.target.value, keep_original: false })} /></label>}
        {live && !mark && !sourceOnly && (!current.target_text.trim() || current.keep_original) &&
          <span className="mg-note">{m('live.original')}</span>}
        {layout && !sourceOnly && !mark && <details className="mg-layout">
          <summary>{m(region ? 'region.layout' : 'layout')}</summary>
          <fieldset disabled={current.locked}>
            <label>{m('traditional.direction')}<select value={current.layout?.direction ?? 'auto'} onChange={e =>
              update({ layout: { ...current.layout, direction: e.target.value as NonNullable<Item['layout']>['direction'] } })}>
              {['auto', 'horizontal', 'vertical'].map(dir => <option key={dir} value={dir}>{m('traditional.' + dir)}</option>)}
            </select></label>
            <div className="mg-bounds">
              <label>{m('layout.size')}<input type="number" min={7} max={180} placeholder="Auto"
                value={current.layout?.font_size ?? ''} onChange={e => update({ layout: { ...current.layout,
                  font_size: e.target.value ? Math.round(+e.target.value) : null } })} /></label>
              <label>{m('layout.spacing')}<input type="number" min={-3} max={40} value={current.layout?.spacing ?? 0}
                onChange={e => update({ layout: { ...current.layout, spacing: Math.max(-3, Math.min(40, Math.round(+e.target.value))) } })} /></label>
              {!region && (current.layout?.bounds ?? current.approx_bbox).map((n, i) => <label key={i}>{['X1', 'Y1', 'X2', 'Y2'][i]}
                <input type="number" min={0} max={i % 2 ? page.size.height : page.size.width} value={n} onChange={e => {
                  const bounds = [...(current.layout?.bounds ?? current.approx_bbox)] as Box;
                  bounds[i] = Math.max(0, Math.round(+e.target.value));
                  update({ layout: { ...current.layout, bounds } });
                }} /></label>)}
            </div>
            <button type="button" className="mg-tool" onClick={() => update({ layout: region && current.layout?.bounds ? { bounds: current.approx_bbox } : undefined })}>{m('layout.reset')}</button>
            <button type="button" className="mg-tool" disabled={!current.layout} onClick={() => change(items.map(it =>
              it.locked ? it : { ...it, layout: { ...current.layout, bounds: it.layout?.bounds } }))}>{m('layout.apply')}</button>
          </fieldset>
        </details>}
        <details><summary>{m('bounds')}</summary>
          <div className="mg-bounds">{current.approx_bbox.map((n, i) =>
            <label key={i}>{['X1', 'Y1', 'X2', 'Y2'][i]}<input type="number" min="0" value={n} disabled={current.locked}
              max={i % 2 ? page.size.height : page.size.width} onChange={e => resize(i, Number(e.target.value))} /></label>)}</div>
          <label>{m('speaker')}<input value={current.speaker} maxLength={200} onChange={e => update({ speaker: e.target.value })} /></label>
          <label>{m('kind')}<select value={current.block_type} onChange={e => update({ block_type: e.target.value as Item['block_type'] })}>
            {['dialogue', 'narration', 'sfx', 'other'].map(id => <option key={id} value={id}>{m(id)}</option>)}
          </select></label>
        </details>
        {sourceOnly ? <>
          <p className="mg-note">{m('traditional.draftHint')}</p>
          <button className="primary-button" disabled={invalidSource || conflict} onClick={translate}>{m('traditional.translateDraft')}</button>
        </> : <>
          {dirty && <p className="mg-note">{m(invalid ? 'invalid' : page.candidates.length ? 'invalidate' : 'unsaved')}</p>}
          <button className="primary-button" disabled={(!dirty && !live) || invalid || conflict || previewBusy} onClick={save}><Save size={16} />{m(live ? 'live.save' : 'save')}</button>
        </>}
      </fieldset>
    </> : <>
      <p className="mg-note">{m(page.text_presence === 'none_confirmed' ? 'confirmedHint' : 'emptyHint')}</p>
      <button className="secondary-button" disabled={disabled || dirty} onClick={noText}>
        {m(page.text_presence === 'none_confirmed' ? 'restore' : 'confirmEmpty')}</button>
    </>}
  </section>;
}
