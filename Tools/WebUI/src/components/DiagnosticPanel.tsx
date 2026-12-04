import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Download, LoaderCircle, ShieldCheck, Stethoscope, XCircle } from 'lucide-react';
import { ApiClient } from '../api/client';
import { getIntlLocale, t } from '../i18n';
import { GlossaryDialog } from './GlossaryDialog';
import { GroupedSelect } from './GroupedSelect';
import { DiagnosticModelFields } from './DiagnosticModelFields';
import { diagnosticBusy, type DiagnosticIncident, type DiagnosticMode, type DiagnosticPreferences } from '../diagnostics/contracts';
import { diagnosticReport } from '../diagnostics/report';

function TextList({ title, items, ordered = false }: { title: string; items?: string[] | null; ordered?: boolean }) {
  if (!items?.length) return null;
  return <section className="diagnostic-section"><h3>{title}</h3>{ordered
    ? <ol>{items.map((item, index) => <li key={index}>{item}</li>)}</ol>
    : <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>}</section>;
}

export function DiagnosticPanel({ api, readOnly = false, incident, incidents, preferences, onSelect, onClose, onNote, onRun, onCancel, onResume, onArchive }: {
  api: ApiClient; readOnly?: boolean; incident?: DiagnosticIncident; incidents: DiagnosticIncident[]; preferences?: DiagnosticPreferences;
  onSelect: (id: string) => void; onClose: () => void; onNote: (id: string, note: string) => void;
  onRun: (id: string, mode: DiagnosticMode, selection: { platform: string; model: string }) => void;
  onCancel: (id: string) => void; onResume: (id: string) => void; onArchive: (id: string) => void;
}) {
  const [selection, setSelection] = useState({ platform: preferences?.platform || '', model: preferences?.model || '' });
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    setSelection({ platform: preferences?.platform || '', model: preferences?.model || '' }); setCopyStatus('');
  }, [incident?.id, preferences?.platform, preferences?.model]);
  const busy = !!incident && diagnosticBusy(incident);
  const locked = busy || incident?.stale === true || readOnly;
  const result = incident?.result;
  const report = incident ? diagnosticReport(incident) : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(report); setCopyStatus(t('gui.diagnostics.copied')); }
    catch { setCopyStatus(t('gui.diagnostics.copyFailed')); }
  };
  const download = () => {
    if (!incident) return;
    const url = URL.createObjectURL(new Blob([report], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'ainiee-diagnostic-' + incident.id + '.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const checked = result?.checks || [];
  return <GlossaryDialog title={incident?.result?.error_type || t('gui.diagnostics.title')} onClose={onClose} wide icon={<Stethoscope size={21} aria-hidden="true" />}>
    <div className="diagnostic-panel" ref={(element) => { element?.closest('dialog')?.setAttribute('data-diagnostic-dialog', 'true'); }}>
      <p className="diagnostic-intro">{t('gui.diagnostics.subtitle')}</p>
      {incidents.length > 0 && <GroupedSelect id="diagnostic-recent" label={t('gui.diagnostics.recent')} value={incident?.id || ''}
        onSelect={onSelect} groups={[{ label: t('gui.diagnostics.recent'), options: [...incidents].reverse().map((item) => ({
          value: item.id, label: item.input.code + ' · ' + new Date(item.firstSeen).toLocaleString(getIntlLocale()),
        })) }]} />}
      {!incident ? <p className="diagnostic-empty">{t('gui.diagnostics.empty')}</p> : <>
        <div className="diagnostic-summary">
          <div className="diagnostic-summary-heading"><strong>{t('gui.diagnostics.observed')}</strong>
            <span className="diagnostic-badge">{t('gui.diagnostics.occurrences', { count: incident.occurrences })}</span></div>
          <p>{incident.input.message}</p>
          {!!incident.input.affectedIds?.length && <p>{t('gui.diagnostics.affected', { count: incident.input.affectedIds.length })}</p>}
          <div className="diagnostic-meta"><span>{new Date(incident.lastSeen).toLocaleString(getIntlLocale())}</span>
            {incident.input.stage && <span>{incident.input.stage}</span>}</div>
        </div>
        <div className="diagnostic-status" role="status" aria-live="polite">
          {busy && <LoaderCircle size={17} className="spin" aria-hidden="true" />}
          {t('gui.diagnostics.status.' + incident.status)}
          {result && <span className="diagnostic-badge">{t(result.source === 'llm' ? 'gui.diagnostics.sourceLlm' : 'gui.diagnostics.sourceLocal')}</span>}
        </div>
        {incident.stale && <p className="diagnostic-error" role="status">{t('gui.diagnostics.stale')}</p>}
        {readOnly && <p className="field-hint">{t('gui.diagnostics.readOnly')}</p>}
        {incident.error && <p className="diagnostic-error" role="alert">{incident.error}</p>}
        {incident.status === 'disconnected' && <button className="secondary-button" type="button" disabled={incident.stale === true} onClick={() => onResume(incident.id)}>{t('gui.diagnostics.continuePolling')}</button>}
        {result && <>
          {result.root_cause && <section className="diagnostic-section"><h3>{t('gui.diagnostics.cause')}</h3><p>{result.root_cause}</p></section>}
          <TextList title={t('gui.diagnostics.suggestions')} ordered items={result.steps?.length ? result.steps : result.solution ? [result.solution] : []} />
          <TextList title={t('gui.diagnostics.inferredEvidence')} items={result.evidence} />
          <TextList title={t('gui.diagnostics.missing')} items={result.missing_information} />
          {!!checked.length && <section className="diagnostic-section"><h3><ShieldCheck size={16} aria-hidden="true" />{t('gui.diagnostics.verification')}</h3>
            <ul className="diagnostic-checks">{checked.map((check) => <li key={check.id} className={'is-' + check.status}>
              {check.status === 'pass' ? <CheckCircle2 size={16} aria-hidden="true" /> : check.status === 'fail' ? <XCircle size={16} aria-hidden="true" /> : <Stethoscope size={16} aria-hidden="true" />}
              <div><strong>{t('gui.diagnostics.check.' + check.id)}</strong><span>{t('gui.diagnostics.checkStatus.' + check.status)} · {t('gui.diagnostics.checkSummary.' + check.status)}</span></div></li>)}</ul>
            <p className="field-hint">{t('gui.diagnostics.verificationHint')}</p>
          </section>}
          <TextList title={t('gui.diagnostics.verificationSteps')} items={result.verification?.length ? result.verification : result.self_check} />
          {result.llm_status === 'failed' || result.llm_status === 'unavailable'
            ? <p className="diagnostic-error">{t('gui.diagnostics.modelFallback')}</p> : null}
          {result.platform && <p className="diagnostic-meta">{result.platform}{result.model ? ' · ' + result.model : ''}</p>}
        </>}
        {incident.receiptMissing && <button className="secondary-button" type="button" disabled={locked} onClick={() => onRun(incident.id, 'deep', selection)}>{t('gui.diagnostics.retryRequest')}</button>}
        <div className="diagnostic-actions">
          <button className="secondary-button" type="button" disabled={locked} onClick={() => onRun(incident.id, 'local', selection)}>{t('gui.diagnostics.localAnalysis')}</button>
          <button className="secondary-button" type="button" disabled={locked} onClick={() => onRun(incident.id, 'check', selection)}><ShieldCheck size={16} aria-hidden="true" />{t('gui.diagnostics.check')}</button>
          {(busy || incident.status === 'disconnected') && !readOnly && <button className="text-button" type="button" disabled={incident.stale === true} onClick={() => onCancel(incident.id)}>{t('gui.diagnostics.cancel')}</button>}
        </div>
        {!!checked.length && !incident.stale && <div className="diagnostic-actions">
          <button className="secondary-button" type="button" onClick={() => { onClose(); window.location.hash = '#/tasks'; }}>{t('gui.diagnostics.openTasks')}</button>
          {incident.input.taskId && !incident.input.affectedIds?.length && <button className="secondary-button" type="button"
            onClick={() => { onClose(); window.location.hash = '#/proofread?task_id=' + encodeURIComponent(incident.input.taskId!); }}>{t('gui.diagnostics.openCache')}</button>}
        </div>}
        <p className="field-hint">{t('gui.diagnostics.serverScope')}</p>
        <details className="diagnostic-section diagnostic-deep" open={!result?.is_matched}>
          <summary>{t('gui.diagnostics.deepTitle')}</summary>
          <div className="field"><label htmlFor="diagnostic-note">{t('gui.diagnostics.note')}</label>
            <textarea id="diagnostic-note" rows={3} maxLength={2000} value={incident.userNote} disabled={locked}
              placeholder={t('gui.diagnostics.notePlaceholder')} onChange={(event) => onNote(incident.id, event.target.value)} /></div>
          <DiagnosticModelFields api={api} id="diagnostic-panel" active disabled={locked} {...selection} onChange={setSelection} />
          <p className="diagnostic-privacy">{t('gui.diagnostics.privacy')}</p>
          {incident.automaticAttempted && <p className="field-hint">{t('gui.diagnostics.automaticNotice')}</p>}
          <button className="primary-button" type="button" disabled={locked || incident.status === 'disconnected'}
            onClick={() => onRun(incident.id, 'deep', selection)}>{t('gui.diagnostics.analyse')}</button>
        </details>
        <details className="diagnostic-technical"><summary>{t('gui.diagnostics.technical')}</summary>
          <textarea readOnly rows={8} value={report} aria-label={t('gui.diagnostics.technical')} />
          <div className="diagnostic-actions"><button className="secondary-button" type="button" onClick={() => void copy()}><Copy size={15} aria-hidden="true" />{t('gui.diagnostics.copy')}</button>
            <button className="secondary-button" type="button" onClick={download}><Download size={15} aria-hidden="true" />{t('gui.diagnostics.download')}</button></div>
          {copyStatus && <p role="status">{copyStatus}</p>}
        </details>
        <footer className="diagnostic-footer"><p>{t('gui.diagnostics.closeHint')}</p>
          <button className="text-button" type="button" disabled={busy} onClick={() => onArchive(incident.id)}>{t('gui.diagnostics.archive')}</button></footer>
      </>}
    </div>
  </GlossaryDialog>;
}

