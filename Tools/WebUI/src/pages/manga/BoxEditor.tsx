import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { m, type Box, type Item, type Page } from './api';

export type Tool = 'select' | 'draw' | 'translate';
type Field = 'source_text' | 'target_text';
type Point = [number, number];
const edges = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const limit = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const minSide = 9;

export function overlay([x, y, right, bottom]: Box, page: Page) {
  const { width, height } = page.size;
  return { left: x / width * 100 + '%', top: y / height * 100 + '%',
    width: (right - x) / width * 100 + '%', height: (bottom - y) / height * 100 + '%' };
}

export function setBox(item: Item, box: Box): Item {
  return { ...item, approx_bbox: box, layout: { ...item.layout, bounds: box } };
}

function point(e: PointerEvent, page: Page, paper: HTMLElement): Point {
  const rect = paper.getBoundingClientRect();
  const { width, height } = page.size;
  return [limit(Math.round((e.clientX - rect.x) * width / rect.width), 0, width),
    limit(Math.round((e.clientY - rect.y) * height / rect.height), 0, height)];
}

interface Drag {
  id: number; surface: HTMLElement; start: Point; client: Point;
  item?: Item; edge: string; box?: Box;
}

function transform(drag: Drag, [x, y]: Point, page: Page): Box {
  const [a, b] = drag.start;
  if (!drag.item) return [Math.min(x, a), Math.min(y, b), Math.max(x, a), Math.max(y, b)];
  const [l, t, r, bottom] = drag.item.approx_bbox;
  const { width, height } = page.size;
  if (!drag.edge) {
    const dx = limit(x - a, -l, width - r), dy = limit(y - b, -t, height - bottom);
    return [l + dx, t + dy, r + dx, bottom + dy];
  }
  return [drag.edge.includes('w') ? limit(l + x - a, 0, r - minSide) : l,
    drag.edge.includes('n') ? limit(t + y - b, 0, bottom - minSide) : t,
    drag.edge.includes('e') ? limit(r + x - a, l + minSide, width) : r,
    drag.edge.includes('s') ? limit(bottom + y - b, t + minSide, height) : bottom];
}

interface Editor {
  page: Page; items: Item[]; selected: string; proofing: boolean; editable: boolean; interactive: boolean;
  onSelect(id: string): void; update(item: Item): void; add(box: Box): void; retranslate(box: Box, item?: Item): void;
}

export function useBoxes({ page, items, selected, proofing, editable, interactive, onSelect, update, add, retranslate }: Editor) {
  const [tool, setTool] = useState<Tool>('select');
  const drag = useRef<Drag | null>(null);
  const clickTimer = useRef<number | undefined>(undefined);
  const [ghost, setGhost] = useState<{ item?: Item; box: Box }>();
  const [editing, edit] = useState<{ id: string; field: Field; initial: string }>();
  const drawing = tool !== 'select' && editable;
  const suppressClick = useRef(false);

  function reset() {
    drag.current = null;
    setGhost(undefined);
  }
  function switchTool(next: Tool) {
    reset(); edit(undefined); setTool(next === tool ? 'select' : next);
  }
  useEffect(() => () => window.clearTimeout(clickTimer.current), []);
  useEffect(() => {
    if (!editable) { reset(); edit(undefined); setTool('select'); }
  }, [editable]);
  useEffect(() => {
    if (!drawing && !ghost) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); reset(); setTool('select'); }
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [drawing, ghost]);

  function down(e: PointerEvent<HTMLElement>, item?: Item) {
    if (!editable || !e.isPrimary || e.button !== 0 || item?.locked || drag.current) return;
    if (item ? drawing || !interactive : !drawing || items.length >= 1000) return;
    e.stopPropagation();
    const surface = e.currentTarget.closest<HTMLElement>('.mg-paper');
    if (!surface) return;
    window.clearTimeout(clickTimer.current);
    suppressClick.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, surface, start: point(e, page, surface), client: [e.clientX, e.clientY],
      item, edge: (e.target as HTMLElement).dataset.grip ?? '' };
  }
  function move(e: PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.box && Math.hypot(e.clientX - d.client[0], e.clientY - d.client[1]) < 3) return;
    d.box = transform(d, point(e, page, d.surface), page);
    setGhost({ item: d.item, box: d.box });
  }
  function up(e: PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    move(e);
    reset();
    if (!d.box || !editable) return;
    const box = d.box;
    if (box[2] - box[0] < minSide || box[3] - box[1] < minSide) return;
    if (d.item) {
      suppressClick.current = true;
      update(setBox(d.item, box));
      onSelect(d.item.item_id);
    } else {
      setTool('select');
      if (tool === 'translate') retranslate(box);
      else add(box);
    }
  }
  const paperEvents = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => down(e),
    onPointerMove: move, onPointerCancel: reset, onPointerUp: up,
    onLostPointerCapture: (e: PointerEvent) => { if (drag.current?.id === e.pointerId) reset(); },
  };

  function boxEditor(field: Field, fallback?: (item: Item) => Box): ReactNode {
    const source = field === 'source_text';
    return <>
      {items.map((item, index) => {
        const id = item.item_id, active = id === selected;
        const writable = interactive && editable && !item.locked && (source || !item.is_mark || item.mark_translated);
        const rect = ghost?.item?.item_id === id ? ghost.box : interactive ? item.approx_bbox : fallback?.(item) ?? item.approx_bbox;
        const label = m('region', { n: index + 1 }) + (source ? '' : ' · ' + m('result'));
        const open = () => {
          if (!writable) return;
          window.clearTimeout(clickTimer.current);
          onSelect(id);
          edit({ id, field, initial: item[field] });
        };
        const show = (proofing && (source || active)) || ghost?.item?.item_id === id;
        return <div key={id} className="mg-box-anchor" style={overlay(rect, page)}>
          <button type="button" aria-label={label} aria-pressed={active}
            className={'mg-box' + (show ? '' : ' mg-hotspot') + (item.is_mark ? ' mg-margin' : '') + (interactive && editable && !item.locked ? ' is-movable' : '')}
            onPointerDown={e => down(e, item)}
            onClick={e => {
              if (suppressClick.current && e.detail) { suppressClick.current = false; return; }
              window.clearTimeout(clickTimer.current);
              if (writable && !proofing && e.detail) clickTimer.current = window.setTimeout(() => onSelect(id), 300);
              else onSelect(id);
            }}
            onDoubleClick={open}
            onKeyDown={e => {
              if (!writable) return;
              if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); open(); return; }
              const delta: Record<string, Point> = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
              if (!delta[e.key]) return;
              e.preventDefault();
              const [dx,dy] = delta[e.key];
              const box = transform({id:0, item, edge:e.shiftKey ? 'se' : '', start:[0,0], client:[0,0], surface:e.currentTarget}, [dx,dy], page);
              update(setBox(item, box)); onSelect(id);
            }}>
            {source && <span>{index + 1}</span>}
            {interactive && editable && !item.locked && proofing && active && !drawing &&
              edges.map(edge => <i key={edge} className="mg-grip" data-grip={edge} />)}
          </button>
          {writable && active && editing?.id === id && editing.field === field &&
            <textarea className="mg-inline" autoFocus aria-label={label + ' · ' + m(source ? 'original' : 'translated')}
              maxLength={16384} value={!source && item.keep_original ? '' : item[field]}
              onChange={e => update({ ...item, [field]: e.target.value, ...(!source && { keep_original: false }) })}
              onPointerDown={e => e.stopPropagation()} onBlur={() => edit(undefined)}
              onKeyDown={e => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') { e.preventDefault(); update({ ...item, [field]: editing.initial }); edit(undefined); }
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); edit(undefined); }
              }} />}
        </div>;
      })}
      {ghost && !ghost.item && <div className="mg-box preview" style={overlay(ghost.box, page)} />}
    </>;
  }
  return { tool, drawing, switchTool, paperEvents, boxEditor, reset };
}
