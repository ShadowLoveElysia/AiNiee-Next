import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { getLanguageRevision, subscribeLanguage, t } from '../i18n';
import type { PlatformAdapter, PlatformWindow } from '../platform/adapter';
import './desktopFrame.css';

function NativeFrame({ controls, children }: { controls: PlatformWindow; children: ReactNode }) {
  useSyncExternalStore(subscribeLanguage, getLanguageRevision);
  const [maximized, setMaximized] = useState(false);
  const [controlError, setControlError] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void controls.isMaximized().then((value) => { if (active) setMaximized(value); })
        .catch(() => { if (active) setControlError(true); });
    };
    refresh();
    window.addEventListener('resize', refresh);
    return () => { active = false; window.removeEventListener('resize', refresh); };
  }, [controls]);

  const run = (action: () => Promise<void>) => {
    setControlError(false);
    void action().catch(() => setControlError(true));
  };
  const maximize = () => run(async () => {
    await controls.maximize();
    setMaximized(await controls.isMaximized());
  });
  return <div className={`desktop-canvas${maximized ? ' is-maximized' : ''}`}><div className="desktop-frame">
    <header className="desktop-titlebar">
      <div className="desktop-drag-region" onPointerDown={(event) => {
        if (event.button === 0 && event.detail < 2) run(() => controls.startDragging());
      }} onDoubleClick={maximize}>
        <img src="/logo.jpg" alt="" draggable={false} />
        <span>AiNiee-Next</span>
      </div>
      {controlError && <span className="desktop-control-error" role="status">{t('gui.desktop.controlFailed')}</span>}
      <div className="desktop-window-controls" role="group" aria-label={t('gui.desktop.windowControls')}>
        <button type="button" aria-label={t('gui.desktop.minimize')} title={t('gui.desktop.minimize')} onClick={() => run(() => controls.minimize())}><Minus size={16} aria-hidden="true" /></button>
        <button type="button" aria-label={t(maximized ? 'gui.desktop.restore' : 'gui.desktop.maximize')} title={t(maximized ? 'gui.desktop.restore' : 'gui.desktop.maximize')} onClick={maximize}>{maximized ? <Copy size={14} aria-hidden="true" /> : <Square size={14} aria-hidden="true" />}</button>
        <button type="button" className="desktop-close" aria-label={t('gui.common.close')} title={t('gui.common.close')} onClick={() => run(() => controls.close())}><X size={17} aria-hidden="true" /></button>
      </div>
    </header>
    <div className="desktop-content">{children}</div>
  </div></div>;
}

export function DesktopFrame({ platform, children }: { platform: PlatformAdapter; children: ReactNode }) {
  if (!platform.capabilities.windowControls || !platform.window) return <>{children}</>;
  return <NativeFrame controls={platform.window}>{children}</NativeFrame>;
}
