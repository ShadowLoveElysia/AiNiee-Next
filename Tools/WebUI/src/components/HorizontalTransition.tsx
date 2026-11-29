import type { CSSProperties, ReactNode } from 'react';
import type { PageMotion } from '../appearance/usePageMotion';
import { useVersionMotion, type VersionMotion } from '../appearance/useVersionMotion';
import '../appearance/volumeMotion.css';

export interface HorizontalTransitionProps {
  motion: PageMotion | VersionMotion;
  views?: ReactNode[];
  children?: ReactNode[];
  className?: string;
}

export function HorizontalTransition({ motion, views, children, className = '' }: HorizontalTransitionProps) {
  const content = views || children || [];
  const local = useVersionMotion(motion.target, !('fromOffset' in motion));
  const active = 'fromOffset' in motion ? motion : local;
  if (!content.length) return null;
  const target = Math.min(Math.max(0, Math.round(active.target)), content.length - 1);
  const from = Math.min(Math.max(0, Math.round(active.from)), content.length - 1);
  const visible = active.moving ? [...new Set([from, target])] : [target];
  return <div className={`horizontal-transition ${active.moving ? 'is-moving' : ''} ${className}`}>
    <div className="horizontal-transition-track">
      {visible.map((index) => {
        const current = index === target;
        const offset = current ? active.toOffset : active.fromOffset;
        const distance = Math.min(1, Math.abs(offset));
        const style: CSSProperties = { transform: `translate3d(${offset * 100}%, 0, 0)`,
          filter: `blur(${active.moving ? current ? distance * 6 : 7 : 0}px)`, opacity: active.moving ? current ? 1 - distance * .3 : .68 : 1 };
        return <div key={index} className={`horizontal-transition-slot ${current ? 'is-current' : ''}`} style={style}
          data-volume-index={index} inert={!current} aria-hidden={!current}>{content[index]}</div>;
      })}
    </div>
  </div>;
}
