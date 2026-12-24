import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useResource } from '../../api/useResource';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { base, m } from './api';
import type { Desk } from './useManga';

export type Endpoint = { url: string; model: string; source: string };
type Role = 'vision' | 'edit';

export interface Options {
  presets?: {id:string;name:string;model:string;format:string;configured?:boolean}[]; rules_profiles?: string[];
  rules_profile?:string; rag?:boolean; glossary?:boolean; consistency?: boolean; text_api?: string; review_api?: string;
  revision: string; vision_url: string; edit_url: string; edit_model: string; text_name: string; text_model: string;
  profile: string; model: string; vision: string; edit: string;
  choices: { id: string; name: string; model: string; url: string }[];
}

export const translationPath = base + '/runtime/translation';

export function configured(data: Options, role: Role): Endpoint {
  const source = data[role] || (role === 'vision' ? '@input' : '');
  return { source, url: role === 'vision' ? data.vision_url : data.edit_url,
    model: role === 'vision' ? data.model : data.edit_model };
}

export function EndpointFields({ role, data, value, change }: {
  role: Role; data: Options; value: Endpoint; change(endpoint: Endpoint): void;
}) {
  const vision = role === 'vision';
  const label = m(vision ? 'visionApi' : 'editApi');
  const { source, url, model } = value;
  function select(next: string) {
    if (next === '@profile') return change(configured(data, role));
    const choice = data.choices.find(c => c.id === next);
    change({ source: next, url: choice?.url ?? url, model: choice?.model || model });
  }
  return <section className="mg-key">
    <strong>{m(vision ? 'visionTitle' : 'editTitle')}</strong>
    <label>{label}<select value={source} onChange={event => select(event.target.value)}>
      {!vision && <option value="">{m('sameApi')}</option>}
      {data[role] === '@profile' && <option value="@profile">{m('savedKey')}</option>}
      {data.choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      <option value="@input">{m('enterKey')}</option>
    </select></label>
    <label>{m(vision ? 'visionUrl' : 'editUrl')}
      <input name={role + '_url'} type="url" required maxLength={1024} spellCheck={false} autoComplete="off"
        placeholder="https://example.com/v1" value={url}
        onChange={event => change({ source: '@input', url: event.target.value, model })} />
    </label>
    <label>{m(vision ? 'visionModel' : 'editModel')}
      <input name={role + '_model'} required maxLength={200} pattern="\S+" spellCheck={false}
        value={model} onChange={event => change({ ...value, model: event.target.value })} />
    </label>
    {source === '@input' && <input key={url} name={role + '_api_key'} type="password" aria-label={label}
      autoComplete="new-password" placeholder={m('enterKey')} required maxLength={8192} spellCheck={false} />}
  </section>;
}

export function TranslationSetup({ api, desk, active, managed, close, refresh }: {
  api: ApiClient; desk: Desk; active: boolean; managed: boolean; close(): void; refresh(): void;
}) {
  const { data, error, loading, retry } = useResource<Options>(api, translationPath, active && managed);
  return <>
    {!managed ? <p className="mg-note">{m('localHint')}</p>
      : error ? <Feedback message={error} retry={retry} />
      : loading || !data ? <QuietLoading label={m('configure')} />
      : <SetupForm key={data.revision} {...{ api, desk, data, close, refresh, retry }} />}
  </>;
}

function SetupForm({ api, desk, data, close, refresh, retry }: {
  api: ApiClient; desk: Desk; data: Options; close(): void; refresh(): void; retry(): void;
}) {
  const [vision, setVision] = useState(() => configured(data, 'vision'));
  const [edit, setEdit] = useState(() => configured(data, 'edit'));
  const [save, setSave] = useState(false);
  const drawing = edit.source ? edit : { ...edit, url: vision.url };
  const ready = !!data.text_model && [vision, drawing].every(item => item.model.trim() && item.url.trim());
  return <form className="mg-form" onSubmit={event => {
    event.preventDefault();
    if (!ready || desk.busy) return;
    const values = new FormData(event.currentTarget);
    void desk.perform(async () => {
      try {
        await api.request(translationPath, { method: 'POST', timeout: 30000, observeErrors: false, body: {
          confirmed: true, save, revision: data.revision,
          vision: vision.source, vision_url: vision.url, model: vision.model.trim(),
          edit: drawing.source, edit_url: drawing.url, edit_model: drawing.model.trim(),
          vision_api_key: values.get('vision_api_key'), edit_api_key: values.get('edit_api_key'),
        } });
        desk.reload();
      } finally { refresh(); }
    });
  }}>
    <div className="mg-row">
      <strong>{m('textService')}</strong>
      {data.text_model ? <span>{[data.text_name, data.text_model].join(' · ')}</span>
        : <span className="mg-warning">{m('missingText')}</span>}
      <span className="mg-spacer" />
      <a className="mg-tool" href="#/api-settings" onClick={close}>{m('apiSettings')}<ExternalLink size={14} /></a>
    </div>
    <fieldset className="mg-keys" disabled={desk.busy}>
      <div className="mg-pair">
        <EndpointFields role="vision" data={data} value={vision} change={setVision} />
        <EndpointFields role="edit" data={data} value={drawing} change={setEdit} />
      </div>
      <p className="mg-note">{m('setupHint')}</p>
      <label className="mg-consent"><input type="checkbox" checked={save} onChange={e => setSave(e.target.checked)} />
        {m('saveConfig', { profile: data.profile })}</label>
      <p className="mg-note">{m(save ? 'saveHint' : 'sessionHint')}</p>
    </fieldset>
    {desk.error && <Feedback message={desk.error} retry={() => { desk.clearError(); retry(); }} />}
    {data.text_model && <button className="primary-button" disabled={desk.busy || !ready}>{m('continue')}</button>}
  </form>;
}
