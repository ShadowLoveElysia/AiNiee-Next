import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { PageMotion } from './usePageMotion';

export interface VersionMotion extends PageMotion {
  from: number;
  progress: number;
  x: number;
  y: number;
  direction: 1 | -1;
  fromOffset: number;
  toOffset: number;
  rebase?: (x: number, y: number, position?: number) => void;
}

const settled = (target: number): VersionMotion => ({ position: target, target, from: target, progress: 1,
  x: target % 8, y: Math.floor(target / 8), moving: false, direction: 1, fromOffset: 0, toOffset: 0 });

export function useVersionMotion(targetIndex: number, enabled = true): VersionMotion {
  const target = Number.isFinite(targetIndex) ? Math.max(0, Math.round(targetIndex)) : 0;
  const current = useRef<VersionMotion>(settled(target));
  const [motion, setMotion] = useState<VersionMotion>(current.current);
  const [originRevision, setOriginRevision] = useState(0);
  const rebase = useCallback((x: number, y: number, position?: number) => {
    current.current = { ...current.current, x, y, position: position ?? current.current.position, moving: true };
    setOriginRevision((revision) => revision + 1);
  }, []);
  useLayoutEffect(() => {
    const previous = current.current;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    const commit = (next: VersionMotion) => { current.current = next; setMotion(next); };
    const finish = () => { cancelAnimationFrame(frame); commit(settled(target)); };
    const reduced = () => !enabled || media.matches || document.documentElement.dataset.uiAnimations === 'off';
    if (reduced() || (!previous.moving && previous.target === target)) { finish(); return; }
    // Keep the most visible page as the source while the grid continues from its current coordinates.
    const sourceIsTarget = Math.abs(previous.toOffset) <= Math.abs(previous.fromOffset);
    const from = previous.moving ? sourceIsTarget ? previous.target : previous.from : previous.target;
    const fromStart = previous.moving ? sourceIsTarget ? previous.toOffset : previous.fromOffset : 0;
    const direction: 1 | -1 = target >= from ? 1 : -1;
    const targetStart = target === previous.target ? previous.toOffset : target === previous.from ? previous.fromOffset : direction;
    const destinationX = target % 8, destinationY = Math.floor(target / 8);
    const duration = 320;
    const started = performance.now();
    const initial: VersionMotion = { ...previous, target, from, direction, progress: 0, moving: true,
      fromOffset: from === target ? targetStart : fromStart, toOffset: targetStart };
    commit(initial);
    const animate = (now: number) => {
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - (1 - progress) ** 3;
      if (progress === 1) { finish(); return; }
      commit({ ...initial, progress: eased, position: previous.position + (target - previous.position) * eased,
        x: previous.x + (destinationX - previous.x) * eased, y: previous.y + (destinationY - previous.y) * eased,
        fromOffset: fromStart + (-direction - fromStart) * eased, toOffset: targetStart * (1 - eased) });
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    const reduce = () => { if (reduced()) finish(); };
    const preferences = new MutationObserver(reduce);
    preferences.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-animations'] });
    media.addEventListener('change', reduce);
    return () => { cancelAnimationFrame(frame); preferences.disconnect(); media.removeEventListener('change', reduce); };
  }, [target, enabled, originRevision]);
  return { ...motion, rebase };
}
