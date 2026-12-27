import { useEffect, useState } from 'react';
import { m, type Capabilities, type LanguageReport, type RecheckGrant, type RecheckPlan } from './api';
import type { Options } from './TranslationSetup';

interface Input {
  active: boolean; enabled: boolean; cloud: boolean; total: number;
  caps?: Capabilities; services?: Options; original?: RecheckPlan; context: unknown[];
}

export function useOCRPreflight({ active, enabled, cloud, total, caps, services, original, context }: Input) {
  const support = caps?.ocr_recheck;
  const available = enabled && support?.preflight_only === true;
  const [draft, set] = useState<RecheckPlan>();
  const [confirmation, confirm] = useState('');
  const plan = original ?? (available && (cloud || draft?.provider !== 'cloud') ? draft : undefined);
  const remote = plan?.provider === 'cloud';
  const choices = services?.choices.filter(c => /^\S{1,200}$/.test(c.model ?? '')) ?? [];
  const target = remote && choices.find(c => c.id === plan.api);
  const matches = remote ? cloud && target && target.model === plan.model : plan?.model === support?.model;
  const valid = !!(available && active && plan && matches && Number.isInteger(plan.per_page) &&
    plan.per_page >= 0 && plan.per_page <= support.max_per_page && Number.isInteger(plan.max_calls) &&
    plan.max_calls >= 0 && plan.max_calls <= total && Number.isInteger(total) && total >= 1 && total <= 100000);
  const stamp = JSON.stringify([active, available, support, context, plan, total, cloud, target, services?.revision]);
  useEffect(() => { confirm(''); }, [stamp]);
  useEffect(() => {
    if (!available || !active || (!cloud && draft?.provider === 'cloud')) set(undefined);
  }, [available, active, cloud, draft?.provider]);
  const grant: RecheckGrant | undefined = plan && valid && confirmation === stamp
    ? { ocr_recheck: plan, allow_recheck: true } : undefined;
  const clear = () => { set(undefined); confirm(''); };
  const fields = (available || original) && <div className="mg-ocr-preflight">
    {!original && <label className="mg-consent"><input type="checkbox" checked={!!plan}
      onChange={e => e.target.checked ? set({
        provider: 'local', scope: 'crop', model: support!.model, per_page: 1, max_calls: 1,
      }) : clear()} />{m('preflight.title')}</label>}
    {plan && <>
      <p className="mg-note">{m('preflight.hint')}</p>
      {original ? <strong>{m('preflight.title')} · {m('preflight.' + plan.provider)} · {plan.model}</strong> :
        <div className="mg-language-grid">
          <label>{m('preflight.reader')}
            <select value={plan.provider} onChange={e => set(e.target.value === 'local'
              ? { ...plan, provider: 'local', model: support!.model, api: undefined }
              : { ...plan, provider: 'cloud', model: '', api: undefined })}>
              <option value="local">{m('preflight.local')} · {support?.model}</option>
              {cloud && <option value="cloud">{m('preflight.cloud')}</option>}
            </select>
          </label>
          {remote && <label>{m('lang.recheckApi')}<select value={plan.api ?? ''} onChange={e => {
            const entry = choices.find(c => c.id === e.target.value);
            set({ ...plan, api: entry?.id, model: entry?.model ?? '' });
          }}>
            <option value="">{m('lang.choose')}</option>
            {choices.map(c => <option key={c.id} value={c.id}>{c.name} · {c.model}</option>)}
          </select></label>}
          <label>{m('preflight.scope')}<select value={plan.scope}
            onChange={e => set({ ...plan, scope: e.target.value as RecheckPlan['scope'] })}>
            {(['crop','panel','page'] as const).map(scope => <option key={scope} value={scope}>{m('preflight.' + scope)}</option>)}
          </select></label>
          <label>{m('preflight.perPage', { n: support?.max_per_page ?? 0 })}
            <input type="number" min={0} max={support?.max_per_page} required value={Number.isNaN(plan.per_page) ? '' : plan.per_page}
              onChange={e => set({ ...plan, per_page: e.target.valueAsNumber })} /></label>
          <label>{m('preflight.maxCalls', { n: total })}
            <input type="number" min={0} max={total} required value={Number.isNaN(plan.max_calls) ? '' : plan.max_calls}
              onChange={e => set({ ...plan, max_calls: e.target.valueAsNumber })} /></label>
        </div>}
      {remote && target && <small>{target.name} · {target.model} · {target.url}</small>}
      {plan.scope === 'panel' && <p className="mg-note">{m('preflight.panelHint')}</p>}
      <p className="mg-note">{m(remote ? 'preflight.cloudHint' : 'preflight.localHint')}</p>
      {(!available || (plan.model && !matches)) && <p className="mg-warning">{m('error.RECHECK_CHANGED')}</p>}
      <label className="mg-consent"><input type="checkbox" name="consent" disabled={!valid} checked={!!grant}
        onChange={e => confirm(e.target.checked ? stamp : '')} />
        {m('preflight.consent', { scope: m('preflight.' + plan.scope), model: plan.model || '—',
          n: Number.isInteger(plan.per_page) ? plan.per_page : '—', total: Number.isInteger(plan.max_calls) ? plan.max_calls : '—' })}</label>
    </>}
  </div>;
  return { fields, grant, clear, remote, selected: !!plan, blocked: !!plan && !grant };
}

export function PreflightResult({ report }: { report: NonNullable<LanguageReport['ocr_preflight']> }) {
  return <small>{m('preflight.result', { eligible: report.eligible, n: report.planned, reserve: report.translation_reserved })}
    {' · '}{m('preflight.status.' + report.status)}
    {!!report.crop_only && ' · ' + m('preflight.cropOnly', { n: report.crop_only })}
    {report.backend && ' · ' + report.backend.toUpperCase()}{report.context && ' · ' + report.context}</small>;
}
