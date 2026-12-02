import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { PageMotion } from '../appearance/usePageMotion';
import { useVersionMotion, type VersionMotion } from '../appearance/useVersionMotion';
import { t } from '../i18n';
import '../appearance/volumeMotion.css';

export interface VolumeTrackStop {
  label: string;
  content?: ReactNode;
  completed?: boolean;
}

export interface VolumeTrackProps {
  volumes: number[];
  value: number;
  focusIndex?: number;
  onChange: (volume: number) => void;
  label?: string;
  disabled?: boolean;
  animations?: boolean;
  motion?: PageMotion | VersionMotion;
  maxWidth?: number;
  layout?: 'camera' | 'inline';
  getStop?: (value: number, index: number) => VolumeTrackStop;
  onActivate?: (value: number) => void;
}

const CELL = 36;
const GAP = 6;
const STEP = CELL + GAP;
const PADDING = 8;

export function VolumeTrack({ volumes, value, focusIndex = 0, onChange, label, disabled = false, animations = true, motion, maxWidth = Infinity, layout = 'camera', getStop, onActivate }: VolumeTrackProps) {
  const index = volumes.indexOf(value);
  const selected = index >= 0 ? index : Math.max(0, Math.min(focusIndex, volumes.length - 1));
  const shared = motion && 'fromOffset' in motion ? motion : undefined;
  const local = useVersionMotion(selected, !shared && animations);
  const active = shared || local;
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const drag = useRef<{ x: number; y: number; scaleX: number; scaleY: number; startX: number; startY: number; column: number; row: number; moved: boolean } | undefined>(undefined);
  const [pan, setPan] = useState<{ x: number; y: number }>();
  const suppressClick = useRef(false);
  const lastWheel = useRef(0);
  const inline = layout === 'inline';
  const columns = inline ? volumes.length : Math.min(8, volumes.length), rows = inline ? 1 : Math.ceil(volumes.length / 8);
  const width = inline ? viewportWidth : Math.max(CELL + PADDING * 2, Math.min(columns * STEP - GAP + PADDING * 2, maxWidth));
  const height = inline ? CELL + 8 : (rows > 1 ? 3 : 1) * STEP - GAP + PADDING * 2;
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!inline || !element) return;
    setViewportWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setViewportWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [inline, volumes.length]);
  const choose = (index: number) => {
    const next = Math.min(volumes.length - 1, Math.max(0, index));
    if (disabled || !volumes.length) return;
    if (volumes[next] !== value) onChange(volumes[next]);
    onActivate?.(volumes[next]);
  };
  const keydown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = event.key === 'ArrowLeft' ? index - 1 : event.key === 'ArrowRight' ? index + 1
      : event.key === 'ArrowUp' || event.key === 'PageUp' ? index - 8 : event.key === 'ArrowDown' || event.key === 'PageDown' ? index + 8
        : event.key === 'Home' ? 0 : event.key === 'End' ? volumes.length - 1 : undefined;
    if (target === undefined || disabled) return;
    event.preventDefault(); const next = Math.min(volumes.length - 1, Math.max(0, target));
    buttons.current[next]?.focus({ preventScroll: true }); choose(next);
  };
  const pointermove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || disabled) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 7) return;
    start.moved = true;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId);
    start.column = Math.min(columns - 1, Math.max(0, start.startX - dx / start.scaleX / STEP));
    start.row = inline ? 0 : Math.min(rows - 1, Math.max(0, start.startY - dy / start.scaleY / STEP));
    setPan({ x: start.column, y: start.row });
  };
  const pointerup = () => {
    const start = drag.current;
    if (start?.moved) {
      suppressClick.current = true;
      if (inline) active.rebase?.(active.x, active.y, start.column);
      else active.rebase?.(start.column, start.row);
      choose(inline ? Math.round(start.column) : Math.round(start.row) * 8 + Math.round(start.column));
    }
    drag.current = undefined; setPan(undefined);
  };
  if (!volumes.length) return null;
  const x = pan?.x ?? (inline ? active.position : active.x), y = inline ? 0 : pan?.y ?? active.y;
  const style = { width: inline ? '100%' : width, maxWidth: inline && Number.isFinite(maxWidth) ? maxWidth : undefined,
    height, '--volume-cell': `${CELL}px`, '--volume-gap': `${GAP}px` } as CSSProperties;
  return <div ref={viewport} className={`volume-track-camera${inline ? ' volume-track-inline' : ''}`} style={style} data-layout={layout} data-volume-count={volumes.length} data-volume-rows={rows}
    onPointerDown={(event) => {
      suppressClick.current = false;
      if (!disabled && event.button === 0) {
        const element = event.currentTarget, bounds = element.getBoundingClientRect();
        drag.current = { x: event.clientX, y: event.clientY,
          scaleX: bounds.width / element.offsetWidth || 1, scaleY: bounds.height / element.offsetHeight || 1,
          startX: inline ? active.position : active.x, startY: inline ? 0 : active.y,
          column: inline ? active.position : active.x, row: inline ? 0 : active.y, moved: false };
      }
    }} onPointerMove={pointermove} onPointerUp={pointerup} onPointerCancel={() => { drag.current = undefined; setPan(undefined); }}
    onClickCapture={(event) => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; } }}
    onWheel={(event) => {
      if (disabled || performance.now() - lastWheel.current < 90) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(delta) < 3) return;
      lastWheel.current = performance.now(); choose(selected + Math.sign(delta));
    }}>
    <span className="volume-track-marker" aria-hidden="true" />
    <div className="volume-track" role="radiogroup" aria-label={label || t('gui.glossary.volumeView')}
      style={{ width: columns * STEP - GAP, transform: `translate3d(${width / 2 - CELL / 2 - x * STEP}px, ${height / 2 - CELL / 2 - y * STEP}px, 0)` }}>
      {Array.from({ length: rows }, (_, row) => {
        const distance = Math.abs(row - y);
        const opacity = inline ? 1 : active.moving || pan ? Math.max(.22, 1 - distance * .7) : row === Math.floor(selected / 8) ? 1 : .45;
        return <div className="volume-track-row" key={row} data-volume-row={row} style={{ opacity }}>
          {(inline ? volumes : volumes.slice(row * 8, row * 8 + 8)).map((volume, column) => {
            const index = row * 8 + column;
            const stop = getStop?.(volume, index);
            const stopLabel = stop?.label || t('gui.glossary.volumeLabel', { volume });
            return <button key={volume} ref={(element) => { buttons.current[index] = element; }} type="button" role="radio"
              aria-label={stopLabel} title={stopLabel}
              aria-checked={volume === value} tabIndex={index === selected ? 0 : -1} disabled={disabled}
              className={`volume-track-stop ${volume === value ? 'is-current' : ''}${stop?.completed ? ' is-completed' : ''}`} onClick={() => choose(index)}
              onKeyDown={(event) => keydown(event, index)}>{stop?.content ?? volume}{stop?.completed && <span className="volume-track-stop-completion" aria-hidden="true">✓</span>}</button>;
          })}
        </div>;
      })}
    </div>
  </div>;
}
