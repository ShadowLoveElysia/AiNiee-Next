import { useLayoutEffect, useRef, useState } from 'react';
import { PAGE_ORDER, type Page } from './navigation';

export interface PageMotion { position: number; moving: boolean; target: number }

export function useIndexedMotion(targetIndex: number, enabled = true): PageMotion {
  const initial = Number.isFinite(targetIndex) ? Math.max(0, targetIndex) : 0;
  const current = useRef(initial);
  const [motion, setMotion] = useState<PageMotion>({ position: initial, moving: false, target: initial });
  useLayoutEffect(() => {
    const target = initial;
    const start = current.current;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    const finish = () => {
      cancelAnimationFrame(frame);
      current.current = target;
      setMotion({ position: target, moving: false, target });
    };
    const reduced = () => !enabled || media.matches || document.documentElement.dataset.uiAnimations === 'off';
    if (reduced() || Math.abs(target - start) < .001) { finish(); return; }
    const duration = Math.min(1120, Math.max(220, Math.abs(target - start) * 280));
    const started = performance.now();
    const animate = (now: number) => {
      const progress = Math.min(1, (now - started) / duration);
      // A shared continuous position keeps navigation and content aligned through reversals.
      const eased = 1 - (1 - progress) ** 3;
      current.current = start + (target - start) * eased;
      setMotion({ position: current.current, moving: progress < 1, target });
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    const reduce = () => { if (reduced()) finish(); };
    const preferences = new MutationObserver(reduce);
    preferences.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-animations'] });
    media.addEventListener('change', reduce);
    return () => { cancelAnimationFrame(frame); media.removeEventListener('change', reduce); preferences.disconnect(); };
  }, [initial, enabled]);
  return motion;
}

export function usePageMotion(page: Page, enabled = true): PageMotion {
  return useIndexedMotion(PAGE_ORDER.indexOf(page), enabled);
}
