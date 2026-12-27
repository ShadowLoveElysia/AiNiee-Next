import { useState } from 'react';
import { Download, ExternalLink, Monitor } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useJob } from '../../api/useJob';
import { useResource } from '../../api/useResource';
import type { MangaPreferences, MangaPreset } from '../../appearance/preferences';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { t } from '../../i18n';
import { base, m } from './api';

interface ModelFile { name: string; size: number; sha256: string; url: string }
type Operation = 'install' | 'verify' | 'repair' | 'remove';
export interface CharSpotStatus {
  charspot?: boolean; charspot_minimum?: string; charspot_mode?: MangaPreferences['charspotMode'];
  charspot_fallback?: 'preset' | 'extension' | 'missing' | 'invalid' | 'hayai' | '';
}
export const supportsCharSpot = (preset: MangaPreset) => preset === 'quality' || preset === 'highres';
interface Catalog extends CharSpotStatus {
  dependencies?: Record<string, boolean>; running?: boolean; full_gpu?: boolean; managed_dependencies?: boolean;
  models: { name: string; display_name?: string; size: number; installed: boolean; present?: boolean; files?: ModelFile[]; license?: string }[];
  bundles: Record<string, string[]>;
  resources?: Record<string, { ram_gib: number; vram_gib: number }>;
  offline_dir?: string;
  active_preset?: string; active_device?: string; external?: boolean;
  hayai_fp32?: boolean; hayai_fp32_minimum?: string; active_hayai?: 'int8' | 'fp32' | null;
}
interface Hardware {
  adapters: { name: string; vendor: string }[];
  total_memory: number; available_memory: number; recommended: string; dependencies: Record<string, boolean>;
}
const path = base + '/runtime/models';
const gib = (bytes: number) => (bytes / 2 ** 30).toFixed(1);
const mb = (bytes: number) => Math.ceil(bytes / 1e6);

function HardwareGuide({ api, active, data }: { api: ApiClient; active: boolean; data: Catalog }) {
  const [show, setShow] = useState(false);
  const probe = useResource<Hardware>(api, base + '/runtime/hardware', active && show);
  const info = probe.data;
  const missing = Object.keys(info?.dependencies ?? {}).filter(name => !info?.dependencies[name]);
  return <details className="mg-hardware" onToggle={e => setShow(e.currentTarget.open)}>
    <summary>{m('hardware')}</summary>
    {probe.error ? <Feedback message={probe.error} retry={probe.retry} /> : !info ? <QuietLoading label={m('hardware')} /> : <>
      <p><Monitor size={14} /> {info.adapters.map(a => a.name).join(' · ') || 'CPU'} · {m('ram')} {gib(info.available_memory)} / {gib(info.total_memory)} GiB</p>
      {missing.length > 0 && <p className="mg-warning">{m('runtime.missing')} · {missing.join(', ')}</p>}
    </>}
    <table><thead><tr><th>{m('preset')}</th><th>{m('ram')}</th><th>{m('vram')}</th></tr></thead>
      <tbody>{Object.entries(data.resources ?? {}).map(([id, spec]) => <tr key={id}>
        <td>{m('models.' + id).split(' · ')[0]}</td><td>{spec.ram_gib} GiB</td><td>{spec.vram_gib ? spec.vram_gib + ' GiB' : 'CPU'}</td>
      </tr>)}</tbody></table>
    <p>{m('memoryHint')}</p>
    <p><strong>GTX 10 / Pascal</strong>　{m('pascal')}</p>
    <p><strong>RTX 20 / 30 / 40 / 50</strong>　{m('nvidia')}</p>
    <p><strong>AMD / Intel / Apple</strong>　{m('otherDevice')}</p>
    <p>{m('verifyDevice')}</p>
  </details>;
}

export function ModelPicker({ api, active, refresh, value, change, expanded = false }: {
  api: ApiClient; active: boolean; refresh?(): void; value: MangaPreferences; change(next: MangaPreferences): void; expanded?: boolean;
}) {
  const [individual, choose] = useState('');
  const [open, expand] = useState(expanded);
  const { data, error, retry } = useResource<Catalog>(api, path, active && open);
  const install = useJob<{ models: string[] }>(api, path, active, { stopOnDispose: false });
  const [source, setSource] = useState<'mirror' | 'upstream' | 'offline'>('mirror');
  const [removing, setRemoving] = useState('');
  const [message, notify] = useState('');
  const name = individual || value.preset;
  const deps = name === 'dependencies';
  const gpu = name === 'gpu';
  const idleRequired = gpu || deps || name === 'cuda';
  const missingDeps = Object.keys(data?.dependencies ?? {}).filter(id => !data?.dependencies?.[id]);
  const supported = !!data?.dependencies;
  const items = data?.models.filter(model => (data.bundles[name] ?? [gpu ? 'cuda' : name]).includes(model.name)) ?? [];
  const missing = items.filter(model => !model.installed);
  const size = mb(missing.reduce((sum, item) => sum + item.size, 0));
  const progress = install.job?.progress;
  const resource = data?.resources?.[value.preset];
  const fp32 = data?.models.find(model => model.name === 'hayai-fp32');
  const charspot = data?.models.find(model => model.name === 'charspot');
  const offerCrossCheck = charspot && !data?.external && supportsCharSpot(value.preset);
  const present = deps ? data?.managed_dependencies : !!individual && items.some(item => item.present);
  const offline = source === 'offline';
  const label = deps || gpu ? m('manage.' + name) : individual ? items[0]?.display_name ?? name : m('models.' + name);
  async function perform(action: Operation, origin = source) {
    notify('');
    setRemoving('');
    const result = await install.start(path, { name, confirmed: true, source: origin, ...(supported ? { action } : {}) });
    if (result) notify(m('manage.done', { name: label, action: m('manage.' + action) }));
    retry(); refresh?.();
  }
  return <details className="mg-models" open={open} onToggle={event => expand(event.currentTarget.open)}>
    <summary>{m('models')} · {m('models.' + value.preset).split(' · ')[0]}</summary>
    {error && <Feedback message={error} retry={retry} />}
    {data && <div className="mg-model-options">
      <div className="mg-model-prefs">
        <label>{m('preset')}
          <select value={value.preset} disabled={install.busy} onChange={e => {
            const preset = e.target.value as MangaPreset;
            choose('');
            change({ ...value, preset, ocr: preset === 'light' && value.ocr === 'hayai' ? 'auto' : value.ocr });
          }}>
            {Object.keys(data.bundles).map(id => <option key={id} value={id}>{m('models.' + id)}</option>)}
          </select>
        </label>
        <label>{m('device')}
          <select value={value.preset === 'light' ? 'cpu' : value.device} disabled={install.busy || value.preset === 'light'}
            onChange={e => change({ ...value, device: e.target.value as MangaPreferences['device'] })}>
            <option value="auto">{t('gui.common.automatic')} · CUDA / CPU</option><option value="cpu">CPU</option>
            {data.hayai_fp32 !== undefined && <option value="cuda">CUDA</option>}
          </select>
        </label>
        {fp32 && !data.external && <label>{m('precision.title')}
          <select value={value.hayaiPrecision} disabled={install.busy || value.preset === 'light'}
            onChange={e => change({ ...value, hayaiPrecision: e.target.value === 'fp32' ? 'fp32' : 'int8' })}>
            <option value="int8">INT8</option>
            <option value="fp32" disabled={!data.hayai_fp32}>FP32 · {mb(fp32.size)} MB{!fp32.installed && ' · ' + m('runtime.missing')}</option>
          </select>
        </label>}
        {offerCrossCheck && <label>{m('charspot.title')}
          <select value={value.charspotMode} disabled={install.busy}
            onChange={e => change({ ...value, charspotMode: e.target.value as MangaPreferences['charspotMode'] })}>
            <option value="off">{m('charspot.off')}</option>
            <option value="auto" disabled={!data.charspot}>{m('charspot.auto')}</option>
            <option value="all" disabled={!data.charspot}>{m('charspot.all')}</option>
          </select>
        </label>}
      </div>
      {offerCrossCheck && <p className="mg-note">
        {m(data.charspot ? 'charspot.hint' : 'charspot.requires', { version: data.charspot_minimum ?? '' })}
        {' · '}{mb(charspot.size)} MB{charspot.installed && ' ✓'}
      </p>}
      {offerCrossCheck && value.charspotMode !== 'off' && !charspot.installed &&
        <p className="mg-warning">{m('charspot.missing')}
          <button className="mg-tool" type="button" disabled={install.busy} onClick={() => choose(charspot.name)}>{m('charspot.select')}</button>
        </p>}
      {fp32 && !data.external && value.preset !== 'light' && <>
        {!data.hayai_fp32 && <p className="mg-note">{m('precision.requires', { version: data.hayai_fp32_minimum ?? '' })}</p>}
        {value.hayaiPrecision === 'fp32' && !fp32.installed && <p className="mg-warning">{m('precision.missing')}
          <button className="mg-tool" type="button" disabled={install.busy} onClick={() => choose(fp32.name)}>{m('precision.select')}</button>
        </p>}
      </>}
      {resource && <p className="mg-note">{m('suggested')} · {m('ram')} {resource.ram_gib} GiB · {value.device === 'cpu' || !resource.vram_gib
        ? 'CPU' : m('vram') + ' ' + resource.vram_gib + ' GiB'}</p>}
      <p className="mg-note">{m('restartHint')}</p>
      {data.active_preset && <p className="mg-note">{m('activePreset')} · {m('models.' + data.active_preset)}
        {' · '}{data.active_device === 'cpu' || data.active_preset === 'light' ? 'CPU' : data.active_device === 'cuda' ? 'CUDA' : t('gui.common.automatic')}
        {data.active_hayai && ' · Hayai ' + data.active_hayai.toUpperCase()}
        {data.charspot_mode && data.charspot_mode !== 'off' && ' · CharSpot CPU · ' + m('charspot.' + data.charspot_mode)}</p>}
      {data.resources && <HardwareGuide api={api} active={active && open} data={data} />}
      <label>{m('downloadTarget')}
        <select value={individual} disabled={install.busy} onChange={e => choose(e.target.value)}>
          <option value="">{m('models.' + value.preset)}</option>
          {supported && <option value="dependencies">{m('manage.dependencies')}</option>}
          {supported && data.models.some(item => item.name === 'cuda') && <option value="gpu">{m('manage.gpu')}</option>}
          {data.models.map(item => <option key={item.name} value={item.name}>{item.display_name ?? item.name}</option>)}
        </select>
      </label>
      {deps && <p className="mg-note">{Object.entries(data.dependencies ?? {}).map(([k, v]) => k + (v ? ' ✓' : ' ×')).join(' · ')}</p>}
      {gpu && <p className="mg-note">{m('manage.gpuHint')}{data.full_gpu && ' ✓'}</p>}
      {items.some(item => item.license === 'check-upstream') && <p className="mg-note">{m('precision.license')}</p>}
      {individual === 'charspot' && <p className="mg-note">{m('charspot.license')}</p>}
      {supported && !data.external && <label>{m('runtime.source')}
        <select disabled={install.busy} value={source} onChange={e => setSource(e.target.value as typeof source)}>
          <option value="mirror">{m('manage.mirror')}</option>
          <option value="upstream">{m('manage.upstream')}</option>
          <option value="offline">{m('offlineInstall')}</option>
        </select>
      </label>}
      <div className="mg-note">{!individual && 'RapidOCR · OpenCV'}{items.map((item, i) =>
        <span key={item.name}>{(!individual || i > 0) && ' · '}{item.display_name ?? item.name}{item.installed && ' ✓'}</span>)}</div>
      {install.busy ? <div className="mg-row">
        <span>{progress?.message}</span><progress value={progress?.completed ?? 0} max={progress?.total || 1} />
        <button type="button" className="mg-tool" onClick={install.stop}>{m('cancel')}</button>
      </div> : !data.external && <div className="mg-row mg-maintenance">
        {(size > 0 || deps || gpu || (!individual && !!missingDeps.length)) &&
          <button type="button" className="secondary-button" disabled={idleRequired && data.running} onClick={() => void perform('install')}>
            <Download size={15} />{offline ? m('offlineInstall') : deps || gpu || !size ? m('manage.install') : m('models.download', { n: size })}</button>}
        {supported && <>
          <button type="button" className="mg-tool" onClick={() => void perform('verify')}>{m('manage.verify')}</button>
          <button type="button" className="mg-tool" disabled={data.running} onClick={() => void perform('repair')}>{m('manage.repair')}</button>
          {present && <button type="button" className="mg-tool" disabled={data.running} onClick={() => setRemoving(label)}>{m('manage.remove')}</button>}
        </>}
      </div>}
      {data.running && supported && <p className="mg-note">{m('manage.stop')}</p>}
      {message && <p role="status" className="mg-note">{message}</p>}
      {removing && <GlossaryDialog active={active} title={m('manage.remove')} onClose={() => setRemoving('')}>
        <div className="mg-studio"><p>{m('manage.confirm', { name: removing })}</p>
          <button type="button" className="secondary-button" disabled={install.busy || removing !== label || data.running}
            onClick={() => void perform('remove')}>{m('manage.remove')}</button></div>
      </GlossaryDialog>}
      {(deps || items.some(item => item.files?.length)) && <details className="mg-offline">
        <summary>{m('manualDownload')}</summary>
        <p className="mg-note">{m(deps || gpu ? 'manage.wheels' : 'offlineHint')}</p>
        <code>{data.offline_dir}</code>
        {items.flatMap(item => item.files ?? []).map(file => <div key={file.sha256}>
          <a href={file.url} target="_blank" rel="noreferrer">{file.name} <ExternalLink size={12} /></a>
          <small>{file.size < 1e6 ? Math.ceil(file.size / 1024) + ' KiB' : mb(file.size) + ' MB'} · SHA-256</small>
          <code>{file.sha256}</code>
        </div>)}
        <button className="secondary-button" type="button" disabled={install.busy || data.external || (idleRequired && data.running)} onClick={() => void perform('install', 'offline')}>{m('offlineInstall')}</button>
      </details>}
      {install.error && <Feedback message={install.error} />}
    </div>}
  </details>;
}
