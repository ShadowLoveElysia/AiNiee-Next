import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, Play, RefreshCw, Save, Smartphone, Square } from 'lucide-react';
import type { ApiClient } from '../api/client';
import { useLiveTranslation } from '../api/useLiveTranslation';
import type { LiveRuntimeOptions, LiveSessionOptions } from '../api/liveContracts';
import { LiveConfiguration, LiveRuntime, type LiveDraft, type PrepareAction } from '../components/LiveControls';
import { LiveAppearance, LiveOverlayFeedback, appearanceKeys, liveAppearance } from '../components/LiveAppearance';
import { LiveHistoryPanel, LiveMutualPanel, LiveGlossaryPanel, LiveVideoPanel } from '../components/LiveTools';
import { LiveProbeResult, liveProbeIssues, liveProbeModels, type LiveProbeOutcome } from '../components/LiveProbeResult';
import { Feedback, QuietLoading } from '../components/Feedback';
import { GlossaryDialog } from '../components/GlossaryDialog';
import { LIVE_PROMPTER_HASH } from './LivePrompter';
import { t } from '../i18n';
import './liveTranslation.css';

const tabs = ['captions', 'history', 'mutual', 'glossary', 'appearance', 'environment', 'video'] as const;
type Tab = typeof tabs[number];
interface ProbeAttempt { id: number; signature: string; options: LiveRuntimeOptions; jobId?: string; failed?: boolean }
const tabLabels: Record<Tab, string> = { captions: 'media_subtitles', history: 'media_show_history', mutual: 'media_mutual_title', glossary: 'media_glossary_title', appearance: 'gui.live.appearance', environment: 'gui.live.environment', video: 'media_video_title' };

export function LiveTranslation({ api, active }: { api: ApiClient; active: boolean }) {
  const store = useLiveTranslation(api, active);
  const [draft, setDraft] = useState<LiveDraft>({});
  const [baseline, setBaseline] = useState<LiveDraft>({});
  const [invalid, setInvalid] = useState<Record<string, string>>({});
  const [revision, setRevision] = useState('');
  const [tab, setTab] = useState<Tab>('captions');
  const [speaker, setSpeaker] = useState('');
  const [applicationMode, setApplicationMode] = useState(false);
  const [application, setApplication] = useState('');
  const [confirmation, setConfirmation] = useState<{ action: PrepareAction | 'start'; options?: LiveRuntimeOptions }>();
  const [startDesktopSubtitles, setStartDesktopSubtitles] = useState(true);
  const [notice, setNotice] = useState('');
  const [environmentChange, setEnvironmentChange] = useState<{ changes: Record<string, unknown>; revision: string }>();
  const [probeAttempt, setProbeAttempt] = useState<ProbeAttempt>();
  const [probeOutcome, setProbeOutcome] = useState<LiveProbeOutcome>();
  const [probeResultOpen, setProbeResultOpen] = useState(false);
  const probeSequence = useRef(0);
  const pageActive = useRef(active); pageActive.current = active;
  const captionsView = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const settings = store.settings.data;
  const dirty = !!revision && JSON.stringify(baseline) !== JSON.stringify(draft);
  const changedKeys = Object.keys(draft).filter((key) => JSON.stringify(draft[key]) !== JSON.stringify(baseline[key]));
  const presentationOnly = changedKeys.every((key) => [...appearanceKeys, 'topmost', 'locked', 'chat_character_limit'].includes(key));
  const hasInvalid = Object.values(invalid).some(Boolean);
  const onValidityChange = useCallback((key: string, message: string) => setInvalid((current) => current[key] === message ? current : ({ ...current, [key]: message })), []);
  useEffect(() => {
    if (settings && (!revision || !dirty)) { setDraft(settings.values); setBaseline(settings.values); setRevision(settings.revision); }
  }, [settings]);
  useEffect(() => {
    if (!active) { setConfirmation(undefined); setEnvironmentChange(undefined); setProbeAttempt(undefined); setProbeResultOpen(false); }
  }, [active]);
  const runtimeOptions: LiveRuntimeOptions = {
    device: String(draft.device || 'auto'), family: String(draft.family || 'index'), recognizer: String(draft.recognizer || 'sensevoice'),
    asr_device: String(draft.recognition_device || 'auto'), asr_endpoint: String(draft.asr_endpoint || 'http://127.0.0.1:8001/v1'),
    model_root: String(draft.model_root || ''), package_source: draft.package_source === 'official' ? 'official' : 'nju',
  };
  const probeSignature = (options: LiveRuntimeOptions, scope: string | null) => JSON.stringify({ ...options, runtime_python: draft.runtime_python || '', runtime_root: draft.runtime_root || '', scope });
  const signature = probeSignature(runtimeOptions, store.probeKey(runtimeOptions));
  useEffect(() => {
    if (['install', 'configure', 'download'].includes(String(store.job?.metadata.action))) {
      setProbeOutcome(undefined); setProbeResultOpen(false); setProbeAttempt(undefined);
    }
  }, [store.job?.job_id]);
  const running = !!store.session?.running;
  const preparing = !!store.job?.running;
  const locked = store.readOnly || store.busy || preparing;
  const modelReady = !store.models.error && liveProbeModels(store.models.data, runtimeOptions).ready;
  const environmentVerified = !!store.probeFor(runtimeOptions);
  const ready = environmentVerified && modelReady && !store.probeModelsPending && !store.models.loading && !dirty && !hasInvalid && !!revision && draft.source !== draft.target;
  useEffect(() => {
    if (!active || !probeAttempt) return;
    const job = store.job;
    if (!probeAttempt.failed && (!probeAttempt.jobId || job?.job_id !== probeAttempt.jobId || job.running)) return;
    if (!probeAttempt.failed && job?.status === 'completed' && (store.models.loading || store.probeModelsPending)) return;
    setProbeOutcome({ signature: probeAttempt.signature, options: probeAttempt.options,
      ...(probeAttempt.failed ? { error: store.actionError || t('gui.errors.operationFailed') } : { job }) });
    setProbeResultOpen(probeAttempt.signature === signature);
    setProbeAttempt(undefined);
  }, [active, probeAttempt, store.job, store.models.loading, store.probeModelsPending, store.actionError, signature]);
  const checkEnvironment = async (selected: LiveRuntimeOptions) => {
    const attempt = { id: ++probeSequence.current, signature, options: selected };
    setProbeOutcome(undefined); setProbeResultOpen(false); setProbeAttempt(attempt);
    const result = await store.runRuntime('probe', selected);
    if (!pageActive.current) return;
    setProbeAttempt((current) => current?.id === attempt.id ? { ...current, ...(result
      ? { jobId: result.job_id, signature: probeSignature(selected, store.probeJobKey(result.job_id)) } : { failed: true }) } : current);
  };
  const prepare = (action: PrepareAction, options?: LiveRuntimeOptions) => {
    if (locked || running) return;
    if (dirty || hasInvalid) { setNotice(t('gui.live.unsaved')); return; }
    store.clearActionError(); setNotice('');
    const selected = { ...runtimeOptions, ...options };
    if (action === 'probe') void checkEnvironment(selected);
    else if (action === 'devices') void store.runRuntime(action, selected);
    else setConfirmation({ action, options: selected });
  };
  const persistSettings = async (changes: Record<string, unknown>, expectedRevision: string, confirmRuntimeChange = false) => {
    if (locked || hasInvalid || running && (!presentationOnly || confirmRuntimeChange)) return;
    const result = await store.saveSettings(changes, expectedRevision, confirmRuntimeChange);
    if (result) {
      setDraft(result.values); setBaseline(result.values); setRevision(result.revision); setNotice(t('gui.live.saved'));
      setEnvironmentChange(undefined);
    }
  };
  const save = async () => {
    if (!settings || locked || (running && !presentationOnly) || hasInvalid) return;
    const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(baseline[key])));
    if (['runtime_root', 'runtime_python'].some((key) => Object.hasOwn(changes, key))) { setEnvironmentChange({ changes, revision }); return; }
    await persistSettings(changes, revision);
  };
  const requestStart = () => { store.clearActionError(); setStartDesktopSubtitles(true); setConfirmation({ action: 'start' }); };
  const execute = async () => {
    if (!confirmation || locked) return;
    if (confirmation.action !== 'start') {
      if (['install', 'configure', 'download'].includes(confirmation.action)) {
        setProbeOutcome(undefined); setProbeResultOpen(false); setProbeAttempt(undefined);
      }
      if (await store.runRuntime(confirmation.action, confirmation.options)) setConfirmation(undefined);
      return;
    }
    if (!ready || running) return;
    const options: LiveSessionOptions = { ...runtimeOptions, source_lang: String(draft.source || 'auto'), target_lang: String(draft.target || 'zh'),
      context_segments: Number(draft.context_segments || 0), cache_ram_mib: Number(draft.cache_ram_mib || 0),
      glossary_profile: String(draft.glossary_profile || ''), recording: draft.recording === true, record_directory: String(draft.record_directory || '') };
    // Runtime download options are not session options.
    delete (options as LiveSessionOptions & LiveRuntimeOptions).package_source;
    if (applicationMode) {
      const selected = store.applications?.find((item) => String(item.pid) === application);
      if (!selected) return;
      options.application_pid = selected.pid; options.application_started = selected.started; options.application_name = selected.name;
    } else if (speaker) options.speaker = speaker;
    const desktopSubtitles = startDesktopSubtitles && store.desktop.data?.supported && store.desktop.data.local_request
      ? { visible: true, locked: false, topmost: draft.topmost === true, style: liveAppearance(draft) } : undefined;
    if (await store.start(options, 'live', desktopSubtitles)) { setConfirmation(undefined); setNotice(''); }
  };
  const events = store.session?.events || [];
  const finals = events.filter((event) => event.type === 'caption').slice(-32);
  const latest = events.filter((event) => ['caption', 'partial', 'transcript'].includes(event.type)).at(-1);
  const lastStatus = events.filter((event) => ['status', 'ready', 'error', 'stopped'].includes(event.type)).at(-1);
  const latestIssues = liveProbeIssues(store.latestProbe?.result);
  const metrics = finals.at(-1)?.metadata;
  const stats = metrics && typeof metrics === 'object' ? metrics as Record<string, unknown> : {};
  useEffect(() => {
    if (following.current && captionsView.current) captionsView.current.scrollTop = captionsView.current.scrollHeight;
  }, [latest?.seq, tab]);
  const showLatest = () => { following.current = true; if (captionsView.current) captionsView.current.scrollTop = captionsView.current.scrollHeight; };
  const captionStyle = { background: `${String(draft.background_color || '#101827')}${Math.round(Math.max(0, Math.min(100, Number(draft.opacity ?? 88))) * 2.55).toString(16).padStart(2, '0')}`, color: String(draft.translation_color || '#ffffff'),
    fontFamily: String(draft.font_family || 'sans-serif'), fontSize: `${Number(draft.font_size || 26)}px`,
    fontWeight: draft.font_bold ? 600 : 400, WebkitTextStroke: `${Number(draft.stroke_width || 0)}px ${String(draft.stroke_color || '#000000')}`, paintOrder: 'stroke fill' as const };
  return <div className="page live-page">
    <header className="page-heading live-page-heading"><div><h1><AudioLines size={25} />{t('gui.live.title')}</h1><p className="page-subtitle">{t('gui.live.dependenciesHint')}</p></div><div className="live-actions">
      <a className="text-button" href={LIVE_PROMPTER_HASH} target="_blank" rel="noopener"><Smartphone size={16} aria-hidden="true" />{t('gui.live.prompter.title')}</a>
      <button className="text-button" disabled={store.busy} onClick={store.refresh}><RefreshCw size={16} />{t('media_refresh')}</button>
      {dirty && settings && <button className="text-button" disabled={locked || running} onClick={() => { setDraft(settings.values); setBaseline(settings.values); setRevision(settings.revision); setInvalid({}); }}>{t('gui.tools.discardReload')}</button>}
      <button className="secondary-button" disabled={locked || (running && !presentationOnly) || !dirty || !revision || hasInvalid} onClick={() => void save()}><Save size={16} />{t('gui.live.save')}</button>
      {running ? <button className="primary-button live-stop-button" disabled={store.readOnly || store.busy || store.session?.status === 'stopping'} onClick={() => void store.stop()}><Square size={15} />{t('media_stop')}</button>
        : <button className="primary-button" disabled={locked || !ready || store.sessionLoading || !!store.sessionError || (applicationMode && !application)} onClick={requestStart}><Play size={15} />{t('media_start')}</button>}
    </div></header>
    {store.readOnly && <p className="muted live-hint">{t('gui.settings.readOnly')}</p>}
    {(store.actionError || store.sessionError) && <Feedback message={store.actionError || store.sessionError} retry={store.refreshSession} />}
    {store.settings.error && <Feedback message={store.settings.error} retry={store.settings.retry} />}
    {store.models.error && <Feedback message={store.models.error} retry={store.models.retry} />}
    {store.session?.error && <Feedback message={String(store.session.error.message || t('gui.errors.operationFailed'))} />}
    {notice && <p role="status" className="live-notice">{notice}</p>}
    <div className="live-layout"><aside><LiveConfiguration {...{ store, draft, setDraft, prepare, onValidityChange, speaker, setSpeaker, application, setApplication, applicationMode, setApplicationMode }}>
      <div className="live-readiness" role="status"><strong>{t(running ? 'media_listening' : preparing ? 'media_preparing_runtime' : environmentVerified && dirty ? 'gui.settings.unsaved' : ready ? 'media_setup_complete' : 'gui.live.probeNeeded')}</strong>
        {dirty && <p>{t('gui.live.unsaved')}</p>}
        {!modelReady && store.models.data && <p>{t('media_models_missing')}</p>}
        {!!latestIssues.packages.length && <p>{t('gui.live.missingDependencies', { packages: latestIssues.packages.join(', ') })}</p>}
        {!!latestIssues.inference.length && <p>{t('gui.live.probeResult.next.inference')}</p>}
        {!!latestIssues.imports.length && <p>{t('gui.live.probeResult.imports')}</p>}
        {store.latestProbe?.result?.compute_error && <p>{store.latestProbe.result.compute_error}</p>}
        {lastStatus && <p>{t(`media_${lastStatus.message || lastStatus.type}`, undefined, String(lastStatus.message || lastStatus.type))}</p>}
        <button className="text-button" disabled={locked || running || dirty} onClick={() => { setTab('environment'); prepare('probe'); }}>{t('media_check_environment')}</button>
      </div></LiveConfiguration></aside>
      <div className="live-workspace"><nav className="segmented-tabs live-tabs" aria-label={t('gui.live.title')}>
        {tabs.map((id) => <button type="button" key={id} aria-pressed={tab === id} className={tab === id ? 'selected' : ''} onClick={() => setTab(id)}>{t(tabLabels[id])}</button>)}
      </nav>
      <LiveProbeResult outcome={probeOutcome} models={store.models.data} modelError={store.models.error} currentSignature={signature}
        open={probeResultOpen} active={active} showSummary={tab === 'environment'} blocked={locked || running || dirty || hasInvalid} busy={store.busy} ready={ready}
        onClose={() => setProbeResultOpen(false)} onOpen={() => setProbeResultOpen(true)} onPrepare={prepare}
        onStart={requestStart} />
      {tab === 'captions' && <section className="panel live-captions-panel"><header className="live-audio-heading"><h2>{t('media_subtitles')}</h2><button className="text-button" onClick={showLatest}>{t('media_history_latest')}</button></header>
        {!store.settings.data && store.settings.loading && <QuietLoading label={t('gui.common.loading')} />}
        <div className="live-caption-preview" style={captionStyle} ref={captionsView} tabIndex={0} aria-label={t('gui.live.preview')} onScroll={(event) => {
          const element = event.currentTarget; following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
        }}>{finals.map((event) => <article key={event.seq}><p>{event.translated_text}</p>{draft.show_source === true && <small style={{ color: String(draft.source_color || '#c8d4e5') }}>{event.source_text}</small>}</article>)}
          {latest && latest.type !== 'caption' && <article><p>{latest.translated_text || t('media_translating')}</p>{draft.show_source === true && <small style={{ color: String(draft.source_color || '#c8d4e5') }}>{latest.source_text}</small>}</article>}
          {!latest && <p className="live-caption-placeholder">{t('media_placeholder')}</p>}
        </div><div className="live-metrics">{[['asr_ms', 'media_diag_asr'], ['translation_ms', 'media_diag_translation'], ['queue_wait_ms', 'media_diag_queue_wait'], ['latency_from_segment_end_ms', 'media_diag_total'], ['dropped_segments', 'media_diag_dropped']].map(([key, label]) => <div key={key}><span>{t(label)}</span><strong>{typeof stats[key] === 'number' ? String(stats[key]) : '—'}{key.endsWith('_ms') ? ' ms' : ''}</strong></div>)}</div>
        <label className="live-recording"><input type="checkbox" checked={running ? store.session?.recording || false : draft.recording === true} disabled={store.readOnly || store.busy || preparing}
          onChange={(event) => running ? void store.setRecording(event.target.checked, String(draft.record_directory || '')) : setDraft((current) => ({ ...current, recording: event.target.checked }))} />{t('media_recording')}</label>
        {store.session?.record_path && <p className="muted live-hint">{store.session.record_path}</p>}
      </section>}
      {tab === 'history' && <LiveHistoryPanel store={store} active={active} />}
      {tab === 'mutual' && <LiveMutualPanel store={store} active={active} />}
      {tab === 'glossary' && <LiveGlossaryPanel store={store} active={active} />}
      {tab === 'video' && <LiveVideoPanel store={store} active={active} />}
      {tab === 'appearance' && <LiveAppearance {...{ store, draft, setDraft, onValidityChange, active }} invalid={hasInvalid} />}
      {tab === 'environment' && <LiveRuntime {...{ store, draft, setDraft, prepare, onValidityChange }} />}
      </div></div>
    {confirmation && <GlossaryDialog active={active} title={t(confirmation.action === 'start' ? 'gui.live.confirmStart' : 'gui.live.prepareTitle')} busy={store.busy} onClose={() => setConfirmation(undefined)}>
      <p className="live-dialog-copy">{t(confirmation.action === 'start' ? 'gui.live.confirmHost' : 'gui.live.prepareHint')}</p>
      <p className="live-dialog-copy">{confirmation.action === 'start' ? applicationMode ? store.applications?.find((item) => String(item.pid) === application)?.name : speaker || t('media_default_output') : `${confirmation.action} · ${confirmation.options?.model_root || ''}`}</p>
      {confirmation.action === 'start' && store.desktop.data?.supported && store.desktop.data.local_request && <div className="live-start-desktop">
        <label><input type="checkbox" checked={startDesktopSubtitles} disabled={store.busy} onChange={(event) => setStartDesktopSubtitles(event.target.checked)} />{t('gui.live.startDesktopSubtitles')}</label>
        <p className="muted">{t('gui.live.startDesktopHint')}</p>
      </div>}
      {store.actionError && <Feedback message={store.actionError} />}
      <footer className="form-footer"><button className="secondary-button" disabled={store.busy} onClick={() => setConfirmation(undefined)}>{t('gui.common.cancel')}</button><button className="primary-button" disabled={locked} onClick={() => void execute()}>{t('gui.live.confirm')}</button></footer>
    </GlossaryDialog>}
    {environmentChange && <GlossaryDialog title={t('gui.live.runtimeChangeTitle')} active={active} busy={store.busy} onClose={() => setEnvironmentChange(undefined)}>
      <p className="glossary-dialog-copy">{t('gui.live.runtimeChangeConfirm')}</p>
      <dl className="live-probe-details">{(['runtime_root', 'runtime_python'] as const).filter((key) => Object.hasOwn(environmentChange.changes, key)).map((key) => <div key={key}>
        <dt>{t(key === 'runtime_root' ? 'gui.live.runtimeRoot' : 'gui.live.isolated')}</dt><dd>{String(environmentChange.changes[key] || t('gui.common.inherit'))}</dd>
      </div>)}</dl>
      {store.actionError && <Feedback message={store.actionError} />}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={store.busy} onClick={() => setEnvironmentChange(undefined)}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={locked || running || hasInvalid} onClick={() => void persistSettings(environmentChange.changes, environmentChange.revision, true)}>{t('gui.live.confirm')}</button></footer>
    </GlossaryDialog>}
    <LiveOverlayFeedback store={store} draft={draft} active={active} invalid={hasInvalid} />
  </div>;
}
