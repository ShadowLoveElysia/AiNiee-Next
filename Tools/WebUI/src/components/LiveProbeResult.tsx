import { CheckCircle2, CircleAlert, Download, Play, RefreshCw } from 'lucide-react';
import type { LiveJob, LiveModels, LiveRuntimeOptions, LiveRuntimeResult } from '../api/liveContracts';
import { GlossaryDialog } from './GlossaryDialog';
import type { PrepareAction } from './LiveControls';
import { t } from '../i18n';
import './liveProbeResult.css';

export interface LiveProbeOutcome {
  signature: string;
  options: LiveRuntimeOptions;
  job?: LiveJob;
  error?: string;
}

export function liveProbeModels(models: LiveModels | undefined, options: LiveRuntimeOptions) {
  const translation = models?.translation.find((model) => model.key === options.family);
  const recognition = models?.recognition.find((model) => model.key === options.recognizer);
  const known = !!translation && !!recognition && (!options.model_root || models?.model_root === options.model_root);
  const missing: string[] = [];
  if (known && translation && recognition) {
    if (!translation.present) missing.push(translation.name);
    if (!recognition.present && recognition.backend !== 'vllm') missing.push(recognition.name);
  }
  return { known, missing, ready: known && missing.length === 0 };
}

export function liveProbeIssues(report: LiveRuntimeResult | null | undefined) {
  const imports = Object.entries(report?.import_errors || {}).filter(([, message]) => typeof message === 'string' && message.trim());
  const importNames = new Set(imports.map(([name]) => name));
  const missing = (report?.missing || []).filter((name) => typeof name === 'string');
  const inference = missing.filter((name) => /^llama\.cpp(?:\s|$)/i.test(name));
  const packages = missing.filter((name) => !inference.includes(name) && !importNames.has(name.split(/[<>=]/)[0]));
  return { packages, imports, inference };
}

type ProbeState = 'cancelled' | 'failed' | 'dependencies' | 'imports' | 'inference' | 'compute' | 'catalog' | 'models' | 'ready';

function probeState(outcome: LiveProbeOutcome, models: ReturnType<typeof liveProbeModels>, issues: ReturnType<typeof liveProbeIssues>): ProbeState {
  if (outcome.job?.status === 'stopped') return 'cancelled';
  if (outcome.error || !outcome.job || outcome.job.status !== 'completed' || !outcome.job.result) return 'failed';
  if (issues.packages.length) return 'dependencies';
  if (issues.imports.length) return 'imports';
  if (issues.inference.length) return 'inference';
  if (outcome.job.result.compute_error) return 'compute';
  if (outcome.job.result.ready !== true) return 'failed';
  if (!models.known) return 'catalog';
  return models.ready ? 'ready' : 'models';
}

export function LiveProbeResult({ outcome, models, modelError, currentSignature, open, active, showSummary, blocked, busy, ready, onClose, onOpen, onPrepare, onStart }: {
  outcome?: LiveProbeOutcome; models?: LiveModels; modelError: string; currentSignature: string;
  open: boolean; active: boolean; showSummary: boolean; blocked: boolean; busy: boolean; ready: boolean;
  onClose: () => void; onOpen: () => void; onPrepare: (action: PrepareAction, options?: LiveRuntimeOptions) => void; onStart: () => void;
}) {
  if (!outcome) return null;
  const selectedModels = liveProbeModels(modelError ? undefined : models, outcome.options);
  const report = outcome.job?.result;
  const issues = liveProbeIssues(report);
  const state = probeState(outcome, selectedModels, issues);
  const current = outcome.signature === currentSignature;
  const title = t(`gui.live.probeResult.${state}`);
  const failure = outcome.error || String(outcome.job?.error?.message || outcome.job?.error?.code || '');
  const startAction = (action: PrepareAction) => { onClose(); onPrepare(action, action === 'probe' ? undefined : outcome.options); };
  const showInstall = issues.packages.length > 0 || issues.imports.length > 0 || state === 'failed';
  const showConfigure = issues.inference.length > 0 || !!report?.compute_error || state === 'failed';
  const versions = Object.entries(report?.versions || {}).filter(([, version]) => typeof version === 'string' && version);
  const Icon = state === 'ready' ? CheckCircle2 : CircleAlert;
  return <>
    {showSummary && <section className="panel live-probe-summary" role="status">
      <div><Icon size={19} /><strong>{current ? title : t('gui.live.probeResult.stale')}</strong></div>
      <button type="button" className="text-button" onClick={onOpen}>{t('gui.live.probeResult.view')}</button>
    </section>}
    {open && <GlossaryDialog active={active} title={t('gui.live.probeResult.title')} busy={busy} onClose={onClose}>
      <div className="live-probe-result">
        <div className={`live-probe-result-heading ${state === 'ready' ? 'is-ready' : ''}`}><Icon size={24} /><h3>{title}</h3></div>
        {!current && <p className="field-error">{t('gui.live.probeResult.stale')}</p>}
        <p>{t(`gui.live.probeResult.next.${state}`)}</p>
        {!!issues.packages.length && <div className="live-probe-issue"><p>{t('gui.live.missingDependencies', { packages: issues.packages.join(', ') })}</p></div>}
        {!!issues.inference.length && <div className="live-probe-issue"><strong>{t('gui.live.probeResult.inference')}</strong><ul>{issues.inference.map((name) => <li key={name}>{name}</li>)}</ul></div>}
        {!!issues.imports.length && <div className="live-probe-issue"><strong>{t('gui.live.probeResult.imports')}</strong><dl className="live-probe-details">
          {issues.imports.map(([name, message]) => <div key={name}><dt>{name}</dt><dd>{message}</dd></div>)}
        </dl></div>}
        {report?.compute_error && <div className="live-probe-issue"><strong>{t('gui.live.probeResult.compute')}</strong><p>{report.compute_error}</p></div>}
        {selectedModels.missing.length > 0 && <div className="live-probe-issue"><strong>{t('gui.live.probeResult.models')}</strong><ul>{selectedModels.missing.map((name) => <li key={name}>{name}</li>)}</ul></div>}
        {modelError && <p className="field-error">{modelError}</p>}
        {failure && <p className="field-error">{failure}</p>}
        <dl className="live-probe-details">
          <div><dt>{t('gui.live.isolated')}</dt><dd>{report?.python || '—'}</dd></div>
          <div><dt>{t('media_models')}</dt><dd>{outcome.options.model_root || '—'}</dd></div>
          <div><dt>{t('media_device')}</dt><dd>{String(report?.compute?.translation_device || outcome.options.device || 'auto')}{report?.gpu ? ` · ${report.gpu}` : ''}</dd></div>
          <div><dt>{t('media_recognition_device')}</dt><dd>{String(report?.compute?.asr_device || outcome.options.asr_device || 'auto')}</dd></div>
        </dl>
        {!!versions.length && <details><summary>{t('gui.live.probeResult.versions')}</summary><dl className="live-probe-details">
          {versions.map(([name, version]) => <div key={name}><dt>{name.endsWith('_installed') ? name.slice(0, -10) : name}</dt><dd>{version}{name.endsWith('_installed') ? ` · ${t('gui.live.probeResult.installedVersion')}` : ''}</dd></div>)}
        </dl></details>}
        {!!outcome.job?.events.length && <details><summary>{t('gui.live.probeResult.details')}</summary><ol className="live-event-list">
          {outcome.job.events.slice(-8).map((event) => <li key={event.seq}>{String(event.message || event.stage || event.type || '')}</li>)}
        </ol></details>}
      </div>
      <footer className="form-footer">
        <button type="button" className="text-button" disabled={busy} onClick={onClose}>{t('gui.common.close')}</button>
        {state !== 'cancelled' && showInstall && <button type="button" className={state === 'dependencies' ? 'primary-button' : 'secondary-button'} disabled={blocked || !current}
          onClick={() => startAction('install')}>{t('media_install_runtime')}</button>}
        {state !== 'cancelled' && showConfigure && <button type="button" className={state === 'inference' || state === 'compute' ? 'primary-button' : 'secondary-button'} disabled={blocked || !current}
          onClick={() => startAction('configure')}>{t('media_configure_inference')}</button>}
        {selectedModels.missing.length > 0 && <button type="button" className={state === 'models' ? 'primary-button' : 'secondary-button'} disabled={blocked || !current}
          onClick={() => startAction('download')}><Download size={15} />{t('media_download_models')}</button>}
        <button type="button" className={state === 'imports' ? 'primary-button' : 'secondary-button'} disabled={blocked} onClick={() => startAction('probe')}><RefreshCw size={15} />{t('media_check_environment')}</button>
        {state === 'ready' && <button type="button" className="primary-button" disabled={blocked || !ready || !current} onClick={() => { onClose(); onStart(); }}><Play size={15} />{t('media_start')}</button>}
      </footer>
    </GlossaryDialog>}
  </>;
}
