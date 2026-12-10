import { useEffect, useRef, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { Check, Download, RefreshCw } from 'lucide-react';
import { useLiveTranslation } from '../api/useLiveTranslation';
import type { LiveRuntimeOptions } from '../api/liveContracts';
import { SchemaField } from './SchemaField';
import { PathField } from './PathField';
import { Feedback } from './Feedback';
import { t } from '../i18n';

export type LiveDraft = Record<string, unknown>;
export type LiveStore = ReturnType<typeof useLiveTranslation>;
export type PrepareAction = 'probe' | 'devices' | 'applications' | 'install' | 'configure' | 'download' | 'ffmpeg';
export interface LiveControlProps {
  store: LiveStore; draft: LiveDraft; setDraft: Dispatch<SetStateAction<LiveDraft>>;
  prepare: (action: PrepareAction, options?: LiveRuntimeOptions) => void;
  onValidityChange?: (key: string, message: string) => void;
}

export function LivePreference({ store, draft, setDraft, name, label, disabled = false, onValidityChange }: Omit<LiveControlProps, 'prepare'> & { name: string; label: string; disabled?: boolean }) {
  const validity = useRef(onValidityChange); validity.current = onValidityChange;
  useEffect(() => () => validity.current?.(name, ''), [name]);
  const schema = store.settings.data?.schema[name];
  const value = draft[name];
  const type = schema?.type === 'boolean' ? 'bool' : schema?.type === 'integer' ? 'int' : schema?.enum?.length ? 'choice' : 'string';
  return <SchemaField field={{ key: name, type, choices: schema?.enum || [], minimum: schema?.minimum ?? null, maximum: schema?.maximum ?? null }}
    value={value} label={label} disabled={disabled} onValidityChange={(message) => validity.current?.(name, message)} onChange={(next) => setDraft((current) => ({ ...current, [name]: next }))} />;
}

export function LiveConfiguration({ store, draft, setDraft, prepare, onValidityChange, speaker, setSpeaker, application, setApplication, applicationMode, setApplicationMode, children }: LiveControlProps & {
  speaker: string; setSpeaker: (value: string) => void; application: string; setApplication: (value: string) => void;
  applicationMode: boolean; setApplicationMode: (value: boolean) => void;
  children?: ReactNode;
}) {
  const locked = store.readOnly || !!store.session?.running || !!store.job?.running || !!store.pending;
  const models = store.models.data;
  const preference = (name: string, label: string) => <LivePreference key={name} {...{ store, draft, setDraft, name, label, onValidityChange }} disabled={locked} />;
  const knownDevices = store.devices;
  const knownApplications = store.applications;
  return <section className="panel live-configuration" aria-label={t('media_settings')}>
    <h2>{t('media_settings')}</h2>
    <div className="live-control-grid">
      {(['family', 'recognizer'] as const).map((key) => <div className="field" key={key}><label htmlFor={`live-${key}`}>{t(key === 'family' ? 'media_translator' : 'media_recognizer')}</label>
        <select id={`live-${key}`} value={String(draft[key] || '')} disabled={locked} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}>
          {!(key === 'family' ? models?.translation : models?.recognition)?.some((model) => model.key === draft[key]) && <option value={String(draft[key] || '')}>{String(draft[key] || '—')}</option>}
          {(key === 'family' ? models?.translation : models?.recognition)?.map((model) => <option key={model.key} value={model.key}>{model.name}</option>)}
        </select></div>)}
      {preference('source', t('media_source_language'))}{preference('target', t('media_target_language'))}
      {preference('device', t('media_device'))}{preference('recognition_device', t('media_recognition_device'))}
    </div>
    {store.desktop.data?.platform !== 'darwin' && <aside className="live-hardware-hint" aria-label={t('gui.live.hardware.title')}>
      <h3>{t('gui.live.hardware.title')}</h3><p>{t('gui.live.hardware.minimum')}</p>
      <details><summary>{t('gui.live.hardware.details')}</summary>
        <p>{t('gui.live.hardware.vulkan')}</p><p>{t('gui.live.hardware.memory')}</p>
      </details>
    </aside>}
    <div className="live-audio-heading"><h3>{t('gui.live.capturing')}</h3><button type="button" className="text-button" disabled={locked} onClick={() => prepare(applicationMode ? 'applications' : 'devices')}><RefreshCw size={14} />{t('media_refresh')}</button></div>
    <div className="segmented" role="group" aria-label={t('gui.live.capturing')}>
      <button type="button" disabled={locked} aria-pressed={!applicationMode} onClick={() => setApplicationMode(false)}>{t('gui.live.systemAudio')}</button>
      <button type="button" disabled={locked || !store.runtime.data?.application_audio_supported} aria-pressed={applicationMode} onClick={() => setApplicationMode(true)}>{t('gui.live.applicationAudio')}</button>
    </div>
    <div className="field live-audio-select"><label htmlFor="live-audio-source">{t(applicationMode ? 'media_application_choose' : 'media_audio')}</label>
      {applicationMode ? <select id="live-audio-source" value={application} disabled={locked} onChange={(event) => setApplication(event.target.value)}>
        <option value="">{t('media_application_choose')}</option>{knownApplications.map((item) => <option key={String(item.pid)} value={String(item.pid)}>{String(item.name || item.title || item.pid)}</option>)}
      </select> : <select id="live-audio-source" value={speaker} disabled={locked} onChange={(event) => setSpeaker(event.target.value)}>
        <option value="">{t('media_default_output')}</option>{knownDevices.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>}
    </div><p className="muted live-hint">{t('gui.live.hostAudio')}</p>
    {applicationMode && <p className="muted live-hint">{t('media_application_audio_hint')}</p>}
    <details className="live-advanced"><summary>{t('gui.settings.advanced')}</summary>
      {preference('asr_endpoint', t('media_asr_endpoint'))}
      <div className="live-control-grid">{preference('context_segments', t('media_context_segments'))}{preference('cache_ram_mib', t('media_cache_ram'))}</div>
      <div className="field"><label>{t('media_models')}</label><PathField api={store.api} label={t('media_models')} value={String(draft.model_root || '')} disabled={locked} onChange={(value) => setDraft((current) => ({ ...current, model_root: value }))} /></div>
      <div className="field"><label>{t('media_record_directory')}</label><PathField api={store.api} label={t('media_record_directory')} value={String(draft.record_directory || '')} disabled={locked} onChange={(value) => setDraft((current) => ({ ...current, record_directory: value }))} /></div>
      <div className="field"><label htmlFor="live-glossary-select">{t('media_glossary_title')}</label><select id="live-glossary-select" value={String(draft.glossary_profile || '')} disabled={locked} onChange={(event) => setDraft((current) => ({ ...current, glossary_profile: event.target.value }))}>
        <option value="">{t('media_glossary_off')}</option>{Object.keys((draft.glossary_profiles || {}) as Record<string, unknown>).map((name) => <option key={name}>{name}</option>)}</select></div>
    </details>
    {children}
  </section>;
}

export function LiveRuntime({ store, draft, setDraft, prepare, onValidityChange }: LiveControlProps) {
  const catalogs = useRef<Record<string, HTMLDivElement | null>>({});
  const revealSelected = (kind: string) => {
    const viewport = catalogs.current[kind];
    const selected = viewport?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!viewport?.clientHeight || !selected) return;
    const bounds = viewport.getBoundingClientRect();
    const row = selected.getBoundingClientRect();
    if (row.top < bounds.top) viewport.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) viewport.scrollTop += row.bottom - bounds.bottom;
  };
  useEffect(() => { revealSelected('recognition'); }, [draft.recognizer, store.models.data?.recognition]);
  useEffect(() => { revealSelected('translation'); }, [draft.family, store.models.data?.translation]);
  const locked = store.readOnly || !!store.session?.running || !!store.job?.running || !!store.pending;
  return <section className="panel live-runtime" aria-label={t('gui.live.environment')}>
    <h2>{t('gui.live.environment')}</h2><p className="live-hint muted">{t('gui.live.dependenciesHint')}</p>
    {store.runtime.error && <Feedback message={store.runtime.error} retry={store.runtime.retry} />}
    <dl className="live-runtime-paths"><div><dt>{t('gui.live.runtimePython')}</dt><dd>{store.runtime.data?.python || '—'}</dd></div><div><dt>{t('gui.live.runtimeRoot')}</dt><dd>{store.runtime.data?.runtime_root || '—'}</dd></div><div><dt>FFmpeg</dt><dd>{store.runtime.data?.ffmpeg || '—'}</dd></div></dl>
    <div className="field"><label htmlFor="live-runtime-root">{t('gui.live.runtimeRoot')}</label><PathField id="live-runtime-root" api={store.api} label={t('gui.live.runtimeRoot')} value={String(draft.runtime_root || '')} disabled={locked}
      onChange={(value) => setDraft((current) => ({ ...current, runtime_root: value }))} /><p className="field-hint">{t('gui.live.runtimeRootHint')}</p></div>
    <div className="field"><label htmlFor="live-runtime-python">{t('gui.live.runtimePython')}</label><PathField id="live-runtime-python" api={store.api} label={t('gui.live.runtimePython')} mode="file" value={String(draft.runtime_python || '')} disabled={locked}
      onChange={(value) => setDraft((current) => ({ ...current, runtime_python: value }))} /><p className="field-hint">{t('gui.live.runtimePythonHint')}</p></div>
    <LivePreference {...{ store, draft, setDraft, onValidityChange }} name="package_source" label={t('media_package_source')} disabled={locked} />
    <div className="live-actions">{(['probe', 'install', 'configure', 'download', 'ffmpeg'] as const).map((action) => <button type="button" className="secondary-button" key={action} disabled={locked}
      onClick={() => prepare(action)}>{t({ probe: 'media_check_environment', install: 'media_install_runtime', configure: 'media_configure_inference', download: 'media_download_models', ffmpeg: 'gui.live.ffmpeg' }[action])}</button>)}</div>
    {store.job && <div className="live-job" role="status"><div className="live-audio-heading"><strong>{t('gui.live.jobProgress')}</strong><span>{t(`gui.tasks.status.${store.job.status}`, undefined, store.job.status)}</span></div>
      {store.job.running && <button type="button" className="secondary-button live-stop-button" disabled={store.readOnly || !!store.pending} onClick={() => void store.stopJob()}>{t('gui.live.jobCancel')}</button>}
      {store.job.metadata.action === 'install' && store.job.status === 'completed' && <p className="muted live-hint">{t('gui.live.installCompletedHint')}</p>}
      {store.job.error && <Feedback message={String(store.job.error.message || store.job.error.code || t('gui.errors.operationFailed'))} />}
      <ol className="live-event-list">{store.job.events.map((event, index) => <li key={event.seq || index}>{String(event.message || event.stage || event.type || '')}
        {typeof event.percent === 'number' && <progress max={100} value={Math.max(0, Math.min(100, event.percent))} aria-label={t('gui.live.jobProgress')} />}
        {typeof event.downloaded_bytes === 'number' && <span> {(event.downloaded_bytes / 1024 ** 2).toFixed(1)} MiB{typeof event.total_bytes === 'number' ? ` / ${(event.total_bytes / 1024 ** 2).toFixed(1)} MiB` : ''}</span>}
      </li>)}</ol>
    </div>}
    {store.jobError && <Feedback message={store.jobError} />}
    {(['recognition', 'translation'] as const).map((kind) => <div className="live-model-catalog" key={kind}><h3>{t(kind === 'recognition' ? 'media_recognizer' : 'media_translator')}</h3>
      <div className="live-model-window" ref={(element) => { catalogs.current[kind] = element; }} role="region" tabIndex={0} aria-label={t(kind === 'recognition' ? 'media_recognizer' : 'media_translator')}>
      {store.models.data?.[kind].map((model) => <article key={model.key} className="live-model" aria-current={draft[kind === 'recognition' ? 'recognizer' : 'family'] === model.key ? 'true' : undefined}><div><strong title={model.name}>{model.name}</strong><p className="muted">{model.download_gb} GB · {model.backend} · {t(model.present ? 'media_model_installed' : 'media_model_not_downloaded')}</p></div>
        <div className="live-actions">{draft[kind === 'recognition' ? 'recognizer' : 'family'] === model.key
          ? <span className="live-model-selected" role="img" aria-label={`${t('gui.live.modelSelected')} ${model.name}`} title={t('gui.live.modelSelected')}><Check size={18} /></span>
          : <button type="button" className="text-button" disabled={locked} onClick={() => setDraft((current) => ({ ...current, [kind === 'recognition' ? 'recognizer' : 'family']: model.key }))}>{t('media_use_selected_model')}</button>}
          {model.present ? <span className="live-model-ready" role="img" aria-label={`${t('media_model_installed')} ${model.name}`} title={t('media_model_installed')}><Check size={18} /></span>
            : <button type="button" className="icon-button" aria-label={`${t('media_download_models')} ${model.name}`} title={t('media_download_models')} disabled={locked}
              onClick={() => prepare('download', { [kind === 'recognition' ? 'recognizer' : 'family']: model.key, download_scope: kind === 'recognition' ? 'asr' : 'llm' })}><Download size={16} /></button>}</div>
      </article>)}
      </div>
    </div>)}
  </section>;
}
