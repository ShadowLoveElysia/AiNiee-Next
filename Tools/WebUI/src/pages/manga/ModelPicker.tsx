import { useState } from 'react';
import { Download, ExternalLink, Monitor } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useJob } from '../../api/useJob';
import { useResource } from '../../api/useResource';
import type { MangaPreferences, MangaPreset } from '../../appearance/preferences';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { t } from '../../i18n';
import { base, m } from './api';

interface ModelFile { name: string; size: number; sha256: string; url: string }
interface Catalog {
  models: { name: string; display_name?: string; size: number; installed: boolean; files?: ModelFile[] }[];
  bundles: Record<string, string[]>;
  resources?: Record<string, { ram_gib: number; vram_gib: number }>;
  offline_dir?: string;
  active_preset?: string; active_device?: string; external?: boolean;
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
  const name = individual || value.preset;
  const items = data?.models.filter(model => (data.bundles[name] ?? [name]).includes(model.name)) ?? [];
  const missing = items.filter(model => !model.installed);
  const size = mb(missing.reduce((sum, item) => sum + item.size, 0));
  const progress = install.job?.progress;
  const resource = data?.resources?.[value.preset];
  async function download(source: 'mirror' | 'offline') {
    if (await install.start(path, { name, confirmed: true, source })) { retry(); refresh?.(); }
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
            onChange={e => change({ ...value, device: e.target.value === 'cpu' ? 'cpu' : 'auto' })}>
            <option value="auto">{t('gui.common.automatic')} · CUDA / CPU</option><option value="cpu">CPU</option>
          </select>
        </label>
      </div>
      {resource && <p className="mg-note">{m('suggested')} · {m('ram')} {resource.ram_gib} GiB · {value.device === 'cpu' || !resource.vram_gib
        ? 'CPU' : m('vram') + ' ' + resource.vram_gib + ' GiB'}</p>}
      <p className="mg-note">{m('restartHint')}</p>
      {data.active_preset && <p className="mg-note">{m('activePreset')} · {m('models.' + data.active_preset)}
        {' · '}{data.active_device === 'cpu' || data.active_preset === 'light' ? 'CPU' : t('gui.common.automatic')}</p>}
      {data.resources && <HardwareGuide api={api} active={active && open} data={data} />}
      <label>{m('downloadTarget')}
        <select value={individual} disabled={install.busy} onChange={e => choose(e.target.value)}>
          <option value="">{m('models.' + value.preset)}</option>
          {data.models.map(item => <option key={item.name} value={item.name}>{item.display_name ?? item.name}</option>)}
        </select>
      </label>
      <div className="mg-note">{!individual && 'RapidOCR · OpenCV'}{items.map((item, i) =>
        <span key={item.name}>{(!individual || i > 0) && ' · '}{item.display_name ?? item.name}{item.installed && ' ✓'}</span>)}</div>
      {install.busy ? <div className="mg-row">
        <span>{progress?.message}</span><progress value={progress?.completed ?? 0} max={progress?.total || 1} />
        <button type="button" className="mg-tool" onClick={install.stop}>{m('cancel')}</button>
      </div> : size > 0 && !data.external && <button type="button" className="secondary-button" onClick={() => void download('mirror')}>
        <Download size={15} />{m('models.download', { n: size })}</button>}
      {items.some(item => item.files?.length) && <details className="mg-offline">
        <summary>{m('manualDownload')}</summary>
        <p className="mg-note">{m('offlineHint')}</p>
        <code>{data.offline_dir}</code>
        {items.flatMap(item => item.files ?? []).map(file => <div key={file.sha256}>
          <a href={file.url} target="_blank" rel="noreferrer">{file.name} <ExternalLink size={12} /></a>
          <small>{file.size < 1e6 ? Math.ceil(file.size / 1024) + ' KiB' : mb(file.size) + ' MB'} · SHA-256</small>
          <code>{file.sha256}</code>
        </div>)}
        <button className="secondary-button" type="button" disabled={install.busy || !size || data.external} onClick={() => void download('offline')}>{m('offlineInstall')}</button>
      </details>}
      {install.error && <Feedback message={install.error} />}
    </div>}
  </details>;
}
