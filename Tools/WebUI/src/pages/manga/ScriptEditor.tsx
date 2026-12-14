import { ArrowDown, ArrowUp, LockKeyhole, LockKeyholeOpen, RotateCcw, Save, Trash2 } from 'lucide-react';
import { m, type Box, type Item, type Page } from './api';

interface Props {
  page: Page; items: Item[]; selected: string; select(id: string): void;
  change(items: Item[]): void; disabled: boolean; dirty: boolean; conflict: boolean;
  save(): void; discard(): void; noText(): void;
  translate?: () => void;
}

export function ScriptEditor({ page, items, selected, select, change, disabled, dirty, conflict, save, discard, noText, translate }: Props) {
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
    update({ approx_bbox: box });
  }
  const invalidSource = items.some(({ source_text, approx_bbox: [x, y, r, b] }) =>
    !source_text.trim() || x >= r || y >= b || r > page.size.width || b > page.size.height);
  const invalid = invalidSource || items.some(item => !item.target_text.trim());
  const sourceOnly = translate && items.every(item => !item.target_text.trim() && !item.locked);
  return <section className="mg-script">
    <div className="mg-row"><h2>{m('lines', { n: items.length })}</h2>
      {dirty && <button className="mg-tool" disabled={disabled} onClick={discard}><RotateCcw size={14} />{m('discard')}</button>}
    </div>
    {conflict && <p className="mg-warning" role="alert">{m('conflict')}</p>}
    {current ? <>
      <div className="mg-index">
        {items.map((item, i) => <button key={item.item_id} aria-pressed={index === i}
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
          <button className="icon-button" disabled={current.locked || (items.length === 1 && !!page.script)}
            aria-label={m('delete')} onClick={() => {
              const next = items.filter(item => item !== current);
              change(next); select(next[Math.min(index, next.length - 1)]?.item_id ?? '');
            }}><Trash2 size={15} /></button>
        </div>
        <label>{m('original')}<textarea readOnly={current.locked} rows={3} maxLength={16384}
          value={current.source_text} onChange={e => update({ source_text: e.target.value })} /></label>
        <label>{m('translated')}<textarea readOnly={current.locked} rows={4} maxLength={16384}
          value={current.target_text} onChange={e => update({ target_text: e.target.value })} /></label>
        <details><summary>{m('bounds')}</summary>
          <div className="mg-bounds">{current.approx_bbox.map((n, i) =>
            <label key={i}>{['X1', 'Y1', 'X2', 'Y2'][i]}<input type="number" min="0" value={n}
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
          <button className="primary-button" disabled={!dirty || invalid || conflict} onClick={save}><Save size={16} />{m('save')}</button>
        </>}
      </fieldset>
    </> : <>
      <p className="mg-note">{m(page.text_presence === 'none_confirmed' ? 'confirmedHint' : 'emptyHint')}</p>
      <button className="secondary-button" disabled={disabled || dirty} onClick={noText}>
        {m(page.text_presence === 'none_confirmed' ? 'restore' : 'confirmEmpty')}</button>
    </>}
  </section>;
}
