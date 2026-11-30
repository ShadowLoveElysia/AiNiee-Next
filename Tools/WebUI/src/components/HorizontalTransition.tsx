import type { CSSProperties, ReactNode } from 'react';
import type { PageMotion } from '../appearance/usePageMotion';
import { useVersionMotion, type VersionMotion } from '../appearance/useVersionMotion';
import '../appearance/volumeMotion.css';

export interface HorizontalTransitionProps {
  motion: PageMotion | VersionMotion;
  views?: ReactNode[];
  children?: ReactNode[];
  className?: string;
  keepMounted?: boolean;
  viewCount?: number;
  renderView?: (index: number) => ReactNode;
}

export function HorizontalTransition({ motion, views, children, className = '', keepMounted = false, viewCount, renderView }: HorizontalTransitionProps) {
  const content = views || children || [];
  const count = viewCount ?? content.length;
  const local = useVersionMotion(motion.target, !('fromOffset' in motion));
  const active = 'fromOffset' in motion ? motion : local;
  if (!count) return null;
  const target = Math.min(Math.max(0, Math.round(active.target)), count - 1);
  const from = Math.min(Math.max(0, Math.round(active.from)), count - 1);
  const visible = keepMounted ? Array.from({ length: count }, (_, index) => index) : active.moving ? [...new Set([from, target])] : [target];
  return <div className={`horizontal-transition ${active.moving ? 'is-moving' : ''} ${className}`}>
    <div className="horizontal-transition-track">
      {visible.map((index) => {
        const current = index === target;
        const offset = current ? active.toOffset : active.fromOffset;
        const distance = Math.min(1, Math.abs(offset));
        const showing = index === target || active.moving && index === from;
        const style: CSSProperties = { display: showing ? undefined : 'none', transform: `translate3d(${offset * 100}%, 0, 0)`,
          filter: `blur(${active.moving ? current ? distance * 6 : 7 : 0}px)`, opacity: active.moving ? current ? 1 - distance * .3 : .68 : 1 };
        return <div key={index} className={`horizontal-transition-slot ${current ? 'is-current' : ''}`} style={style}
          data-volume-index={index} inert={!current} aria-hidden={!current}>{renderView ? renderView(index) : content[index]}</div>;
      })}
    </div>
  </div>;
}
