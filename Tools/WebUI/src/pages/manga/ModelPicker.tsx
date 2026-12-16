import { useState } from 'react';
import { Download } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useJob } from '../../api/useJob';
import { useResource } from '../../api/useResource';
import { Feedback } from '../../components/Feedback';
import { base, m } from './api';

interface Catalog {
  models: { name: string; size: number; installed: boolean }[];
  bundles: Record<string, string[]>;
}

const path = base + '/runtime/models';

export function ModelPicker({ api, active, refresh }: { api: ApiClient; active: boolean; refresh(): void }) {
  const [name, choose] = useState('recommended');
  const [open, expand] = useState(false);
  const [mirror, setMirror] = useState(false);
  const { data, error, retry } = useResource<Catalog>(api, path, active && open);
  const install = useJob<{ models: string[] }>(api, path, active, { stopOnDispose: false });
  const items = data?.models.filter(model => (data.bundles[name] ?? [name]).includes(model.name)) ?? [];
  const size = Math.ceil(items.reduce((sum, item) => item.installed ? sum : sum + item.size, 0) / 1e6);
  const progress = install.job?.progress;
  return <details className="mg-models" onToggle={event => expand(event.currentTarget.open)}>
    <summary>{m('models')}</summary>
    {error && <Feedback message={error} retry={retry} />}
    {data && <>
      <select aria-label={m('models')} value={name} disabled={install.busy} onChange={event => choose(event.target.value)}>
        {Object.keys(data.bundles).map(id => <option key={id} value={id}>{m('models.' + id)}</option>)}
        {data.models.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select>
      <div className="mg-note">RapidOCR · OpenCV {items.map(item =>
        <span key={item.name}> · {item.name}{item.installed && ' ✓'}</span>)}</div>
      {size > 0 && <label className="mg-row"><input type="checkbox" checked={mirror} disabled={install.busy}
        onChange={event => setMirror(event.target.checked)} />HF Mirror / Tencent PyPI</label>}
      {install.busy ? <div className="mg-row">
        <span>{progress?.message}</span><progress value={progress?.completed ?? 0} max={progress?.total || 1} />
        <button type="button" className="mg-tool" onClick={install.stop}>{m('cancel')}</button>
      </div> : size > 0 && <button type="button" className="secondary-button" onClick={async () => {
        if (await install.start(path, { name, confirmed: true, source: mirror ? 'mirror' : 'upstream' })) { retry(); refresh(); }
      }}><Download size={15} />{m('models.download', { n: size })}</button>}
      {install.error && <Feedback message={install.error} />}
    </>}
  </details>;
}
