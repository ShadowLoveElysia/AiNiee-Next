import { AlertCircle, LoaderCircle, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useOptionalDiagnostics } from '../diagnostics/DiagnosticsProvider';
import { t } from '../i18n';

export function Loading({ children = t('gui.common.loading') }: { children?: string }) {
  return <div className="loading" role="status"><LoaderCircle size={17} className="spin" />{children}</div>;
}

export function QuietLoading({ label }: { label: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 350);
    return () => clearTimeout(timer);
  }, []);
  return <div className="quiet-loading" aria-busy="true" aria-label={label}>{visible && <span />}</div>;
}

export function Feedback({ message, retry, stale = false }: { message: string; retry?: () => void; stale?: boolean }) {
  const diagnostics = useOptionalDiagnostics();
  const incidentId = diagnostics?.findIncident(message);
  return <div className="feedback" role="alert">
    <AlertCircle size={18} aria-hidden="true" />
    <span>{stale && t('gui.controls.staleContent')}{message}</span>
    {incidentId && <button type="button" className="text-button" onClick={() => diagnostics?.openIncident(incidentId)}>{t('gui.diagnostics.open')}</button>}
    {retry && <button type="button" className="text-button" onClick={retry}><RotateCw size={14} />{t('gui.common.retry')}</button>}
  </div>;
}
