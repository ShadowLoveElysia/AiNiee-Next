import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { t } from '../i18n';

export function GlossaryDialog({ title, children, onClose, busy = false, wide = false, active = true }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean; active?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (active) element?.showModal();
    else element?.close();
    return () => element?.close();
  }, [active]);
  return <dialog ref={dialog} className={`glossary-dialog${wide ? ' is-wide' : ''}`} aria-label={title}
    onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (!busy) onClose(); }}>
    <header className="dialog-heading"><h2>{title}</h2><button type="button" className="icon-button" disabled={busy}
      aria-label={t('gui.glossary.close')} onClick={onClose}><X size={19} /></button></header>
    {children}
  </dialog>;
}
