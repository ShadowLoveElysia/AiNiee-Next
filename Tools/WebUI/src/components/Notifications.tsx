import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, X } from 'lucide-react';
import { t } from '../i18n';

type Notice = { id: number; message: string; error: boolean };
const NotificationContext = createContext<(message: string, error?: boolean) => void>(() => {});
export const useNotify = () => useContext(NotificationContext);

function Toast({ notice, dismiss }: { notice: Notice; dismiss: () => void }) {
  const [closing, setClosing] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setClosing(true), 4500); return () => clearTimeout(timer); }, []);
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(dismiss, 260);
    return () => clearTimeout(timer);
  }, [closing, dismiss]);
  return <div className={`toast ${closing ? 'is-leaving' : ''} ${notice.error ? 'is-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
    {notice.error ? <CircleAlert size={20} /> : <CheckCircle2 size={20} />}<span>{notice.message}</span>
    <button type="button" className="icon-button" aria-label={t('gui.common.close')} onClick={() => setClosing(true)}><X size={16} /></button>
  </div>;
}

export function Notifications({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice>();
  return <NotificationContext.Provider value={(message, error = false) => setNotice({ id: performance.now(), message, error })}>
    {children}<div className="toast-region">{notice && <Toast key={notice.id} notice={notice} dismiss={() => setNotice(undefined)} />}</div>
  </NotificationContext.Provider>;
}
