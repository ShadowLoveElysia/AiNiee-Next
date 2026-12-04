import { LoaderCircle, Stethoscope } from 'lucide-react';
import { t } from '../i18n';

export function DiagnosticNotice({ count, busy, onOpen }: { count: number; busy: boolean; onOpen: () => void }) {
  return <aside className="diagnostic-notice" aria-label={t('gui.diagnostics.title')}>
    <span role="status" aria-live="polite">{busy ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <Stethoscope size={17} aria-hidden="true" />}
      {t('gui.diagnostics.incidentCount', { count })}</span>
    <button className="text-button" type="button" onClick={onOpen}>{t('gui.diagnostics.open')}</button>
  </aside>;
}

