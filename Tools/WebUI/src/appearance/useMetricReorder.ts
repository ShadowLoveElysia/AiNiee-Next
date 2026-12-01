import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';

function moved<T>(order: readonly T[], value: T, target: number): T[] {
  const next = [...order];
  next.splice(next.indexOf(value), 1); next.splice(target, 0, value);
  return next;
}

function motionEnabled() {
  return document.documentElement.dataset.uiAnimations !== 'off' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useMetricReorder<T extends string>(order: T[], move: (metric: T, index: number) => void, container: RefObject<HTMLDivElement | null>) {
  const [held, setHeld] = useState<{ metric: T; target: number } | null>(null);
  const [menu, setMenu] = useState<T | null>(null);
  const [animated, setAnimated] = useState(motionEnabled);
  const pending = useRef<{ metric: T; x: number; y: number; node: HTMLElement } | null>(null);
  const drag = useRef<{ metric: T; target: number; x: number; y: number; ghost?: HTMLElement; keyboard?: boolean } | null>(null);
  const positions = useRef(new Map<T, DOMRect>());
  const animations = useRef<Animation[]>([]);
  const latest = useRef({ order, move }); latest.current = { order, move };
  const preview = held && animated ? moved(order, held.metric, held.target) : order;

  const finish = (commit = false) => {
    pending.current = null;
    const current = drag.current;
    if (commit && current) latest.current.move(current.metric, current.target);
    current?.ghost?.remove(); drag.current = null; setHeld(null);
  };
  useLayoutEffect(() => {
    const cancel = () => { finish(); positions.current.clear(); };
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const preference = () => { setAnimated(motionEnabled()); finish(); animations.current.forEach(item => item.cancel()); };
    const observer = new MutationObserver(preference);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-animations'] });
    media.addEventListener('change', preference); window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => { finish(); observer.disconnect(); media.removeEventListener('change', preference); window.removeEventListener('resize', cancel); document.removeEventListener('visibilitychange', cancel); animations.current.forEach(item => item.cancel()); };
  }, []);
  useLayoutEffect(() => {
    const next = new Map<T, DOMRect>();
    container.current?.querySelectorAll<HTMLElement>('[data-metric-payload]').forEach(node => {
      const metric = node.dataset.metricPayload as T;
      const rect = node.getBoundingClientRect(), old = positions.current.get(metric);
      if (animated && old && metric !== held?.metric && (old.x !== rect.x || old.y !== rect.y)) {
        animations.current.push(node.animate([{ translate: `${old.x - rect.x}px ${old.y - rect.y}px` }, { translate: '0px 0px' }],
          { duration: 230, easing: 'cubic-bezier(.18,.8,.2,1)' }));
      }
      next.set(metric, rect);
    });
    positions.current = next;
    animations.current = animations.current.filter(item => item.playState === 'running');
  }, [preview.join('|'), animated]);

  const down = (event: PointerEvent<HTMLDivElement>, index: number) => {
    if (event.button !== 0 || !event.isPrimary || (event.target as HTMLElement).closest('button')) return;
    finish(); setMenu(null);
    const node = event.currentTarget;
    node.setPointerCapture(event.pointerId);
    pending.current = { metric: order[index], x: event.clientX, y: event.clientY, node };
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const waiting = pending.current;
    if (waiting && (event.clientX !== waiting.x || event.clientY !== waiting.y)) {
      pending.current = null;
      const { node, metric, x, y } = waiting;
      const index = latest.current.order.indexOf(metric);
      if (!node.isConnected || index < 0) return;
      let ghost: HTMLElement | undefined;
      if (motionEnabled()) {
        const rect = node.getBoundingClientRect();
        ghost = node.cloneNode(true) as HTMLElement;
        ghost.className += ' batch-drag-ghost'; ghost.setAttribute('aria-hidden', 'true'); ghost.removeAttribute('tabindex');
        ghost.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
        Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
        document.body.appendChild(ghost);
      }
      drag.current = { metric, target: index, x, y, ghost };
      setHeld({ metric, target: index });
    }
    const current = drag.current;
    if (!current || current.keyboard) return;
    event.preventDefault();
    if (current.ghost) current.ghost.style.translate = `${event.clientX - current.x}px ${event.clientY - current.y}px`;
    const slots = [...(container.current?.querySelectorAll<HTMLElement>('[data-batch-slot]') || [])];
    let closest = current.target, distance = Infinity;
    slots.forEach((slot, index) => {
      const rect = slot.getBoundingClientRect();
      const candidate = Math.hypot(event.clientX - (rect.x + rect.width / 2), event.clientY - (rect.y + rect.height / 2));
      if (candidate < distance) { distance = candidate; closest = index; }
    });
    if (closest !== current.target) { current.target = closest; setHeld({ metric: current.metric, target: closest }); }
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    if (event.key === 'Escape') { event.preventDefault(); finish(); setMenu(null); return; }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); setMenu(order[index]); return; }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (drag.current?.keyboard) finish(true);
      else { finish(); drag.current = { metric: order[index], target: index, x: 0, y: 0, keyboard: true }; setHeld({ metric: order[index], target: index }); }
    } else if (drag.current?.keyboard && ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const current = drag.current;
      current.target = Math.max(0, Math.min(order.length - 1, current.target + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1)));
      setHeld({ metric: current.metric, target: current.target });
    }
  };
  return { preview, held, menu, setMenu, bindings: (index: number) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => down(event, index), onPointerMove: pointerMove,
    onPointerUp: () => finish(true), onPointerCancel: () => finish(), onLostPointerCapture: () => finish(),
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => keyboard(event, index),
    onContextMenu: (event: MouseEvent<HTMLDivElement>) => { event.preventDefault(); if (!drag.current) setMenu(order[index]); },
  }) };
}
