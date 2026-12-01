import { useLayoutEffect, type RefObject } from 'react';

export function useBatchBoardMotion(container: RefObject<HTMLElement | null>, identity: string, enabled: boolean): void {
  useLayoutEffect(() => {
    const target = container.current;
    if (!enabled || !target) return;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const reduced = () => media.matches || document.documentElement.dataset.uiAnimations === 'off';
    if (reduced() || typeof target.animate !== 'function') return;
    const bounds = target.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return;
    const animations: Animation[] = [];
    const overlay = document.createElement('div');
    overlay.className = 'batch-motion-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.inert = true;
    document.body.appendChild(overlay);
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + Math.min(bounds.height, 480) / 2;
    const page = target.closest('.tasks-page');
    const sources = [...(page?.querySelectorAll<HTMLElement>('.queue-row') || [])]
      .filter((node) => { const rect = node.getBoundingClientRect(); return rect.width && rect.top < innerHeight && rect.bottom > 0; }).slice(0, 10);
    sources.forEach((source, index) => {
      const rect = source.getBoundingClientRect();
      const clone = source.cloneNode(true) as HTMLElement;
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      Object.assign(clone.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`,
        height: `${rect.height}px`, margin: '0', background: 'var(--panel)', borderRadius: '12px', overflow: 'hidden' });
      overlay.appendChild(clone);
      const scatterX = (index % 2 ? 1 : -1) * (26 + index * 9);
      const scatterY = (index % 3 - 1) * 38;
      animations.push(clone.animate([
        { transform: 'translate(0, 0) scale(1)', filter: 'blur(0px)', opacity: .9, offset: 0 },
        { transform: `translate(${scatterX}px, ${scatterY}px) scale(.96)`, filter: 'blur(2px)', opacity: .8, offset: .22 },
        { transform: `translate(${centerX - rect.left - rect.width / 2}px, ${centerY - rect.top - rect.height / 2}px) scale(.16)`, filter: 'blur(9px)', opacity: .55, offset: .58 },
        { transform: `translate(${centerX - rect.left - rect.width / 2}px, ${centerY - rect.top - rect.height / 2}px) scale(.04)`, filter: 'blur(12px)', opacity: 0 },
      ], { duration: 620, easing: 'cubic-bezier(.18,.75,.25,1)', fill: 'forwards' }));
    });
    target.querySelectorAll<HTMLElement>('[data-batch-card]').forEach((card, index) => {
      const rect = card.getBoundingClientRect();
      animations.push(card.animate([
        { transform: `translate(${centerX - rect.left - rect.width / 2}px, ${centerY - rect.top - rect.height / 2}px) scale(.18)`, opacity: 0, filter: 'blur(10px)', offset: 0 },
        { transform: `translate(${centerX - rect.left - rect.width / 2}px, ${centerY - rect.top - rect.height / 2}px) scale(.18)`, opacity: 0, filter: 'blur(10px)', offset: .38 },
        { transform: 'translate(0, 0) scale(1)', opacity: 1, filter: 'blur(0px)' },
      ], { duration: 720 + index * 22, easing: 'cubic-bezier(.16,.8,.2,1)', fill: 'backwards' }));
    });
    const finish = () => { animations.forEach((animation) => animation.cancel()); overlay.remove(); };
    const preferenceChange = () => { if (reduced()) finish(); };
    const observer = new MutationObserver(preferenceChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-animations'] });
    media.addEventListener('change', preferenceChange);
    window.addEventListener('resize', finish, { once: true });
    const timer = window.setTimeout(finish, 950);
    return () => { clearTimeout(timer); finish(); observer.disconnect(); media.removeEventListener('change', preferenceChange); window.removeEventListener('resize', finish); };
  }, [container, identity, enabled]);
}
