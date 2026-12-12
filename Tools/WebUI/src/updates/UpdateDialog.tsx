import { useState } from 'react';
import { Download, ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react';
import { GlossaryDialog } from '../components/GlossaryDialog';
import type { JobProgress } from '../api/useJob';
import type { PlatformAdapter } from '../platform/adapter';
import { t } from '../i18n';
import { externalUpdateLink, type UpdateDialogState } from './contracts';

export function UpdateDialog({ state, progress, error, cancelling, platform, onClose, onStart, onRecheck }: {
  state: UpdateDialogState; progress?: JobProgress; error: string; cancelling: boolean; platform: PlatformAdapter;
  onClose(): void; onStart(): void; onRecheck(): void;
}) {
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState(false);
  const running = state.phase === 'progress';
  const link = externalUpdateLink(state.target.url);
  const percent = progress?.total != null && progress.total > 0 && progress.percent != null && Number.isFinite(progress.percent) ? Math.max(0, Math.min(100, progress.percent)) : undefined;
  const stageKeys = new Set(['preparing', 'downloading', 'verifying', 'extracting', 'applying', 'handoff', 'completed']);
  const stage = state.uncertain ? t('gui.updates.statusUncertain') : progress && stageKeys.has(progress.stage) ? t(`gui.updates.stage.${progress.stage}`) : t('gui.updates.stage.preparing');
  const resultMessage = state.result?.action === 'restart_to_apply' ? t('gui.updates.readyToRestart')
    : state.result?.action === 'installer_launched' ? t('gui.updates.installerLaunched') : t('gui.updates.updatedRestartService');
  const closeAndApply = async () => {
    if (!platform.window || closing) return;
    setClosing(true); setCloseError(false);
    try { await platform.window.close(); }
    catch { setClosing(false); setCloseError(true); }
  };
  return <GlossaryDialog title={t(running ? 'gui.updates.updating' : state.phase === 'completed' ? 'gui.updates.stage.completed' : state.phase === 'failed' ? 'gui.updates.failed' : 'gui.updates.available')} icon={<Download size={20} aria-hidden="true" />}
    busy={running || closing} onClose={onClose}>
    <div className="update-dialog-content">
      <div className="update-version-heading"><strong>{state.target.title || state.target.version}</strong>
        <span className="update-channel-badge">{t(`gui.updates.channel.${state.channel}`)}</span></div>
      <p className="muted update-version-detail"><span>{t(`gui.updates.source.${state.source}`)}</span>{state.target.version}{state.target.commit && <code>{state.target.commit.slice(0, 12)}</code>}</p>
      {state.phase === 'confirm' && <>
        <h3>{t('gui.updates.releaseNotes')}</h3>
        <div className="update-release-notes">{state.target.notes || t('gui.updates.noReleaseNotes')}</div>
        {!state.target.installable && <p className="field-error" role="status">{state.target.unavailable_reason || t('gui.updates.notInstallable')}</p>}
        {link && <a className="text-button update-release-link" href={link} target="_blank" rel="noreferrer">{t('gui.updates.viewRelease')}<ExternalLink size={14} aria-hidden="true" /></a>}
      </>}
      {running && <div className="update-progress-area" role="status" aria-live="polite">
        <div className="update-progress-heading"><span><LoaderCircle size={17} className="spin" aria-hidden="true" />{stage}</span>
          {percent !== undefined && <strong>{Math.round(percent)}%</strong>}</div>
        <progress className="update-progress" max={100} value={percent} aria-label={stage} />
        {progress?.total != null && progress.total > 0 && ['downloading', 'verifying'].includes(progress.stage) && <p className="muted">{t('gui.updates.transferSize', { completed: (Math.max(0, progress.completed) / 1048576).toFixed(1), total: (progress.total / 1048576).toFixed(1) })}</p>}
      </div>}
      {running && error && <p className="field-error" role="alert">{error}</p>}
      {state.phase === 'failed' && <p className="field-error" role="alert">{error || t('gui.updates.failed')}</p>}
      {state.phase === 'completed' && <p className="update-complete-message" role="status">{resultMessage}</p>}
      {closeError && <p className="field-error" role="alert">{t('gui.updates.closeFailed')}</p>}
    </div>
    <footer className="update-dialog-actions">
      {state.phase === 'confirm' && <><button type="button" className="secondary-button" onClick={onClose}>{t('gui.updates.decline')}</button>
        <button type="button" className="primary-button" disabled={!state.target.installable} onClick={onStart}><Download size={16} aria-hidden="true" />{t('gui.updates.start')}</button></>}
      {running && <button type="button" className="secondary-button update-cancel-button" disabled={cancelling} onClick={onClose}>{cancelling && <LoaderCircle size={16} className="spin" aria-hidden="true" />}{t('gui.common.cancel')}</button>}
      {state.phase === 'failed' && <><button type="button" className="secondary-button" onClick={onClose}>{t('gui.common.close')}</button><button type="button" className="primary-button" onClick={onRecheck}><RefreshCw size={16} aria-hidden="true" />{t('gui.updates.checkAgain')}</button></>}
      {state.phase === 'completed' && <><button type="button" className="secondary-button" disabled={closing} onClick={onClose}>{t('gui.common.close')}</button>
        {state.result?.action === 'restart_to_apply' && platform.window && <button type="button" className="primary-button" disabled={closing} onClick={() => void closeAndApply()}>{closing && <LoaderCircle size={16} className="spin" aria-hidden="true" />}{t('gui.updates.closeAndApply')}</button>}</>}
    </footer>
  </GlossaryDialog>;
}
