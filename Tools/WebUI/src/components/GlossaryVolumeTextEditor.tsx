import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';

export function GlossaryVolumeTextEditor({ volume, label, content, busy, error, active, onApply, onClose }: {
  volume: number; label: string; content: string; busy: boolean; error: string; active: boolean;
  onApply: (content: string) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState(content);
  const [discard, setDiscard] = useState(false);
  const changed = draft !== content;
  useEffect(() => {
    if (!changed) return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [changed]);
  const close = () => { if (changed) setDiscard(true); else onClose(); };
  return <GlossaryDialog title={t('gui.glossary.editVolume', { volume })} active={active} onClose={close} busy={busy} wide>
    <form onSubmit={(event) => { event.preventDefault(); if (!busy) onApply(draft); }}>
      <div className="field"><label htmlFor="glossary-volume-content">{label}</label>
        <textarea id="glossary-volume-content" rows={12} value={draft} disabled={busy} onChange={(event) => { setDraft(event.target.value); setDiscard(false); }} /></div>
      {error && <Feedback message={error} />}
      {discard && <div className="glossary-discard" role="alert"><span>{t('gui.glossary.discardEntry')}</span>
        <button type="button" className="text-button" onClick={() => setDiscard(false)}>{t('gui.glossary.keepEditing')}</button>
        <button type="button" className="text-button danger" onClick={onClose}>{t('gui.glossary.discard')}</button></div>}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={close}>{t('gui.glossary.cancel')}</button>
        <button type="submit" className="primary-button" disabled={busy}><Check size={16} />{t('gui.glossary.apply')}</button></footer>
    </form>
  </GlossaryDialog>;
}
