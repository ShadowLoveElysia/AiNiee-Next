import { useCallback, useEffect, useRef } from 'react';
import './volumeMotion.css';

export interface ShatterCapture {
  readonly node: HTMLElement;
  readonly rect: { left: number; top: number; width: number; height: number };
}

const allowed = (enabled: boolean) => enabled && document.documentElement.dataset.uiAnimations !== 'off'
  && !matchMedia('(prefers-reduced-motion: reduce)').matches;

function visualClone(element: HTMLElement): HTMLElement {
  const clone = element.cloneNode(true) as HTMLElement;
  const sources = [element, ...element.querySelectorAll('*')];
  const copies = [clone, ...clone.querySelectorAll('*')];
  copies.forEach((copy, index) => {
    const style = getComputedStyle(sources[index]);
    if (copy instanceof HTMLElement || copy instanceof SVGElement) {
      for (const property of style) copy.style.setProperty(property, style.getPropertyValue(property));
      copy.style.setProperty('pointer-events', 'none');
      copy.style.setProperty('animation', 'none'); copy.style.setProperty('transition', 'none');
    }
    // Fragments retain only their appearance, never the original element's identity or controls.
    for (const attribute of [...copy.attributes]) {
      if (/^(id|name|for|autofocus|contenteditable|tabindex|form|href|target|role)$/i.test(attribute.name)
        || /^(aria-|on)/i.test(attribute.name)) copy.removeAttribute(attribute.name);
    }
    if (copy instanceof HTMLInputElement || copy instanceof HTMLTextAreaElement || copy instanceof HTMLSelectElement || copy instanceof HTMLButtonElement) copy.disabled = true;
  });
  for (const element of clone.querySelectorAll('script, iframe, object, embed, audio, video')) element.remove();
  clone.inert = true; clone.setAttribute('aria-hidden', 'true');
  return clone;
}

export function useShatterRemoval(enabled = true) {
  const preference = useRef(enabled);
  preference.current = enabled;
  const pending = useRef(new Set<() => void>());
  const captures = useRef(new WeakSet<ShatterCapture>());
  const cancel = useCallback(() => { for (const stop of [...pending.current]) stop(); }, []);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => { if (!allowed(preference.current)) cancel(); };
    media.addEventListener('change', update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-animations'] });
    return () => { observer.disconnect(); media.removeEventListener('change', update); cancel(); };
  }, [cancel]);
  useEffect(() => { if (!enabled) cancel(); }, [enabled, cancel]);

  const capture = useCallback((element: HTMLElement): ShatterCapture | null => {
    if (!allowed(preference.current) || typeof element.animate !== 'function') return null;
    const bounds = element.getBoundingClientRect();
    if (!bounds.width || !bounds.height || bounds.bottom <= 0 || bounds.top >= innerHeight || bounds.right <= 0 || bounds.left >= innerWidth) return null;
    const result = { node: visualClone(element), rect: { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height } };
    captures.current.add(result); return result;
  }, []);

  const play = useCallback((capture: ShatterCapture | null): Promise<void> => {
    if (!capture || !captures.current.has(capture)) return Promise.resolve();
    captures.current.delete(capture);
    if (!allowed(preference.current)) return Promise.resolve();
    const layer = document.createElement('div'); layer.className = 'shatter-removal-layer'; layer.inert = true; layer.setAttribute('aria-hidden', 'true');
    const animations: Animation[] = [];
    return new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true; window.clearTimeout(timeout); pending.current.delete(finish);
        animations.forEach((animation) => animation.cancel()); layer.remove(); resolve();
      };
      const timeout = window.setTimeout(finish, 750);
      pending.current.add(finish); document.body.appendChild(layer);
      try {
        const bounds = layer.getBoundingClientRect();
        const scaleX = bounds.width / layer.offsetWidth || 1, scaleY = bounds.height / layer.offsetHeight || 1;
        // Captures use viewport pixels; the overlay inherits the page's CSS zoom.
        const left = (capture.rect.left - bounds.left) / scaleX, top = (capture.rect.top - bounds.top) / scaleY;
        const width = capture.rect.width / scaleX, height = capture.rect.height / scaleY;
        const columns = 4, rows = 2;
        for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
          const piece = document.createElement('div'); piece.className = 'shatter-removal-piece';
          const startX = x * 100 / columns, endX = (x + 1) * 100 / columns;
          const startY = y * 100 / rows, endY = (y + 1) * 100 / rows;
          const split = 5 * (x % 2 === 0 ? 1 : -1);
          Object.assign(piece.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
            clipPath: `polygon(${startX}% ${startY}%, ${endX}% ${startY}%, ${endX}% ${endY}%, ${startX}% ${endY}%, ${startX + split}% ${(startY + endY) / 2}%)` });
          const visual = capture.node.cloneNode(true) as HTMLElement;
          Object.assign(visual.style, { position: 'absolute', left: '0', top: '0', margin: '0', width: `${width}px`, height: `${height}px`, transform: 'none', visibility: 'visible' });
          piece.appendChild(visual); layer.appendChild(piece);
          const horizontal = (x + .5 - columns / 2) * 35;
          const vertical = (y + .5 - rows / 2) * 70 - 20;
          const rotate = (x - 1.5) * (y ? -10 : 10);
          animations.push(piece.animate([
            { transform: 'translate3d(0,0,0) rotate(0deg) scale(1)', opacity: 1 },
            { transform: `translate3d(${horizontal}px,${vertical}px,0) rotate(${rotate}deg) scale(.72)`, opacity: 0 },
          ], { duration: 430 + (x % 2) * 45, easing: 'cubic-bezier(.16,.74,.3,1)', fill: 'forwards' }));
        }
        void Promise.allSettled(animations.map((animation) => animation.finished)).then(finish);
      } catch { finish(); }
    });
  }, []);

  return { capture, play, cancel };
}
