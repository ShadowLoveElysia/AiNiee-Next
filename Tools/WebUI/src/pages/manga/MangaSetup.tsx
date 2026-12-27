import { useEffect, useState } from 'react';
import { Download, Layers, Play, RefreshCw } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import type { MangaPreferences, MangaPreset } from '../../appearance/preferences';
import { ModelPicker, supportsCharSpot, type CharSpotStatus } from './ModelPicker';
import { useJob } from '../../api/useJob';
import { useResource } from '../../api/useResource';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { base, m, problem } from './api';

export type Routing = Partial<Record<'vision' | 'edit', { url: string; model: string }>>;

export interface Runtime extends CharSpotStatus {
  preset?: MangaPreset; device?: MangaPreferences['device'];
  channel: 'stable' | 'beta' | 'dev'; source: 'github' | 'cnb';
  compatible?: boolean; minimum_version?: string; build?: string;
  hayai_fp32?: boolean; hayai_fallback?: 'light' | 'extension' | 'missing' | 'invalid' | 'dependencies' | '';
  installed: boolean; running: boolean; stopping: boolean; installing: boolean; external: boolean;
  version: string; directory: string; routing?: Routing;
}

export const runtimePath = base + '/runtime';

export function useMangaRuntime(api: ApiClient, active: boolean, preferences: MangaPreferences) {
  const path = runtimePath;
  const { data, error, retry, setData, loading } = useResource<Runtime>(api, path, active);
  const install = useJob<{version: string}>(api, path, active, { stopOnDispose: false });
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const connected = !!(data?.external || data?.running);
  const busy = pending || install.busy || !!data?.installing || !!data?.stopping;

  useEffect(() => {
    if (!active || loading || !(data?.stopping || data?.installing)) return;
    const timer = window.setTimeout(retry, 1500);
    return () => window.clearTimeout(timer);
  }, [active, loading, retry, data]);

  async function perform(action: 'install' | 'verify' | 'start' | 'stop') {
    if (!data || data.external || busy) return;
    const body = { confirmed: true, channel: data.channel, source: data.source,
      ...(action === 'start' && data.preset && {
        preset: preferences.preset,
        device: preferences.preset === 'light' ? 'cpu'
          : preferences.device === 'cuda' && data.hayai_fp32 === undefined ? 'auto' : preferences.device,
        ...(data.hayai_fp32 && preferences.preset !== 'light' && preferences.hayaiPrecision === 'fp32'
          && { hayai_precision: 'fp32' }),
        ...(data.charspot && supportsCharSpot(preferences.preset) && preferences.charspotMode !== 'off'
          && { charspot_mode: preferences.charspotMode }),
      }) };
    setFailure('');
    setPending(true);
    try {
      if (action === 'install' || action === 'verify') {
        await install.start(path + '/' + action, body);
        retry();
      } else {
        setData(await api.request<Runtime>(path + '/' + action, { method: 'POST', body, timeout: 30000 }));
      }
    } catch (e) {
      setFailure(problem(e));
      retry();
    } finally {
      setPending(false);
    }
  }
  return { data, busy, connected, perform, retry, error: failure || error || (!connected && install.error) || '', install, loading };
}

export function MangaSetup({ runtime, readOnly, api, active, preferences, change }: {
  runtime: ReturnType<typeof useMangaRuntime>; readOnly: boolean; api: ApiClient;
  active: boolean; preferences: MangaPreferences; change(value: MangaPreferences): void;
}) {
  const { data, perform, busy, retry, install, loading } = runtime;
  if (!data) return runtime.error ? <Feedback message={runtime.error} retry={retry} /> : <QuietLoading label={m('runtime.check')} />;
  const disabled = readOnly || busy || loading;
  const progress = install.job?.progress;
  return <section className="mg-empty panel">
    <div className="mg-setup">
      <div className="mg-row">
        <span className="mg-album"><Layers size={26} strokeWidth={1.6} /></span>
        <div><h2>{m('runtime.title')}</h2>
          <span className="mg-note">{m(data.stopping ? 'runtime.stopping' : data.installed ? 'runtime.idle' : 'runtime.missing')}
            {data.version && ' · v' + data.version}{data.build && ' · ' + data.build}</span></div>
        <span className="mg-spacer" />
        <button className="icon-button" aria-label={m('runtime.check')} title={m('runtime.check')} disabled={busy || loading} onClick={retry}>
          <RefreshCw size={16} />
        </button>
      </div>
      <p>{m('runtime.hint')}</p>
      {data.installed && data.compatible === false && <p className="mg-warning">{m('manage.update', { version: data.minimum_version ?? '' })}</p>}
      {install.result && <p role="status" className="mg-note">{m('manage.checked', { version: install.result.version })}</p>}
      <dl>
        <dt>{m('runtime.source')}</dt><dd>{data.source === 'cnb' ? 'CNB' : 'GitHub'} · {m('runtime.' + data.channel)}</dd>
        <dt>{m('runtime.folder')}</dt><dd>{data.directory}</dd>
      </dl>
      <span className="mg-note">{m('runtime.settings')}</span>
      {!readOnly && <ModelPicker api={api} active={active} value={preferences} change={change} />}
      {preferences.hayaiPrecision === 'fp32' && preferences.preset !== 'light' && data.installed && !data.hayai_fp32 &&
        <p className="mg-warning">{m('precision.extension')}</p>}
      {preferences.charspotMode !== 'off' && supportsCharSpot(preferences.preset) && data.installed && !data.charspot &&
        <p className="mg-warning">{m('charspot.extension')}</p>}
      {runtime.error && <Feedback message={runtime.error} />}
      {(install.busy || data.installing) && <div className="mg-row" role="status">
        {m('runtime.installing')}
        {progress?.total && <progress max={progress.total} value={progress.completed} />}
        {install.busy && <button className="mg-tool" onClick={install.stop}>{m('cancel')}</button>}
      </div>}
      <div className="mg-row">
        {data.installed && data.minimum_version && <button className="mg-tool" disabled={disabled} onClick={() => void perform('verify')}>{m('manage.verify')}</button>}
        <button className={data.installed ? 'secondary-button' : 'primary-button'} disabled={disabled} onClick={() => void perform('install')}>
          <Download size={16} />{m(data.installed ? 'manage.reinstall' : 'runtime.get')}
        </button>
        <button className={data.installed ? 'primary-button' : 'secondary-button'} disabled={disabled || !data.installed || data.compatible === false} onClick={() => void perform('start')}>
          <Play size={15} />{m('runtime.start')}
        </button>
      </div>
    </div>
  </section>;
}
