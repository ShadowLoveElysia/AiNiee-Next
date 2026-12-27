import { useState } from 'react';
import type { ApiClient } from '../../api/client';
import { useResource } from '../../api/useResource';
import { Feedback } from '../../components/Feedback';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { m, type Item, type JobDetail, type Page, type Volume } from './api';
import { configured, EndpointFields, translationPath, type Endpoint, type Options } from './TranslationSetup';
import type { Desk } from './useManga';
import { PreflightResult, useOCRPreflight } from './OCRPreflight';

export function JobDetails({ job }: { job: JobDetail }) {
  const info = job.diagnostic;
  return <details>
    <summary>{m('live.details')}</summary>
    <p>{job.id} · {new Date(job.updated_at).toLocaleString()}</p>
    {job.region_text && <p>{m('translated')} · {job.region_text}</p>}
    <p>{m('live.devices')} · {Object.entries(job.devices ?? {}).map(([model, device]) =>
      model.replace(/\.onnx$/, '') + ' · ' + (device === 'CPU_FALLBACK' ? m('live.fallback') : device === 'CPU_UNAVAILABLE' ? m('live.unavailable') : device)).join(' / ') || '—'}</p>
    {info && <p>{m('live.' + info.reason)} {info.http_status && 'HTTP ' + info.http_status} {info.request_id}
      {info.partial && ' · ' + m('live.partial')}</p>}
    <p>{m('budgetHint')}</p>
    {job.page_id && job.results[job.page_id]?.ocr_preflight &&
      <PreflightResult report={job.results[job.page_id].ocr_preflight!} />}
  </details>;
}

export type JobAction = { volume: Volume } & (
  { kind: 'mark'; page: Page; item: Item } | { kind: 'retry' | 'skip' | 'resume'; job: JobDetail }
);

export function JobDialog({ api, active, action, desk, managed, close, volumeIndex }: {
  volumeIndex?: number;
  api: ApiClient; active: boolean; action: JobAction; desk: Desk; managed: boolean; close(): void;
}) {
  const { volume, kind } = action;
  const job = action.kind === 'mark' ? undefined : action.job;
  const resolving = kind === 'skip' && !!job?.terminate_requested;
  const text = !resolving && !job?.options?.local_only;
  const ocr = job?.options?.traditional?.ocr;
  const remote = !resolving && !job?.options?.language?.ocr_api && (ocr === 'cloud_ocr' || ocr === 'vision');
  const images = !resolving && !!job && (!job.options?.traditional || remote || !!job.options.language?.ocr_api || !!job.options.language?.visual_api);
  const { data, loading, error, retry } = useResource<Options>(api, translationPath, active && text && managed);
  const preset=data?.presets?.find(p=>p.id===(job?.options?.language?.text_api??volume.language?.language?.text_api));
  const [selected, select] = useState<Endpoint>();
  const endpoint = selected ?? (data && configured(data, 'vision'));
  const [approved, approve] = useState(false);
  const [allowed, allow] = useState(false);
  const [budget, setBudget] = useState(job?.max_calls ?? 1);
  const preflight = useOCRPreflight({
    active, enabled: managed, original: resolving ? undefined : job?.options?.ocr_recheck, caps: desk.caps,
    cloud: text, total: budget, services: data, context: [volume.snapshot_cursor, job?.id, kind],
  });
  const exhausted = job && job.calls >= job.max_calls;
  const actionLabel = m(resolving ? 'region.resolve' : 'live.' + kind + 'Action');
  const disabled = desk.busy || preflight.blocked || volume.snapshot_cursor !== desk.volume?.snapshot_cursor ||
    (text && (!approved || (managed && ((!data?.text_model && !preset && !job?.options?.language) || loading || !!error)))) ||
    (images && !allowed) || (remote && managed && !endpoint) ||
    (exhausted && (kind === 'retry' || job.error === 'BUDGET_EXHAUSTED' || !desk.caps?.job_control) &&
      kind !== 'skip' && budget <= job.max_calls);
  return <GlossaryDialog active={active} busy={desk.busy} title={actionLabel} onClose={close}>
    <form className="mg-form mg-run" onSubmit={e => {
      e.preventDefault();
      if (disabled) return;
      const fields = new FormData(e.currentTarget);
      void desk.perform(async () => {
        if (action.kind === 'mark') await desk.worker.translateMark(volume, action.page, action.item, data?.revision, volumeIndex);
        else await desk.worker.recover(volume, action.job, action.kind, budget > action.job.max_calls ? budget : undefined,
          data?.revision, remote && endpoint ? { vision: endpoint.source, vision_url: endpoint.url, model: endpoint.model,
            vision_api_key: endpoint.source === '@input' ? String(fields.get('vision_api_key') ?? '') : undefined } : undefined,
          preflight.grant);
        close();
      });
    }}>
      <strong>{volume.project.name} · {m('page', { n: volume.pages.findIndex(p =>
        p.id === (action.kind === 'mark' ? action.page.id : action.job.page_id)) + 1 })}</strong>
      {action.kind === 'mark' ? <><p>{m('live.markHint')}</p><p>{action.item.source_text}</p></> :
        <><p>{action.job.id} · {m('live.calls', { n: action.job.calls, total: action.job.max_calls })}</p>
          <p className="mg-warning">{m(resolving ? 'region.resolveHint' : 'live.' + kind + 'Hint')}</p></>}
      {managed && text && error && <Feedback message={error} retry={retry} />}
      {data && <p>{m('textService')} · {data.profile} · {preset?.name??data.text_name} · {preset?.model??data.text_model}</p>}
      {remote && managed && data && endpoint && <EndpointFields data={data} role="vision" value={endpoint}
        change={v => { select(v); approve(false); allow(false); }} />}
      {exhausted && job && !resolving && <label>{m('maxCalls')}<input type="number" min={job.max_calls} max={100000} required
        value={budget} onChange={e => { setBudget(+e.target.value); approve(false); }} /></label>}
      {!resolving && job?.options?.ocr_recheck && preflight.fields}
      {images && <label className="mg-consent"><input type="checkbox" checked={allowed} onChange={e => allow(e.target.checked)} />
        {m(job?.options?.language?.ocr_fallback && !job.options.language.visual_api ? 'lang.ocrFallbackConsent'
          : ocr === 'cloud_ocr' ? 'traditional.cropConsent' : 'traditional.pageConsent')}</label>}
      {images && job?.options?.traditional?.visual_check && <p className="mg-warning">{m('automation.visual')}</p>}
      {text && job?.options?.traditional?.shorten && <p className="mg-warning">{m('automation.shorten')}</p>}
      {text && <label className="mg-consent"><input type="checkbox" checked={approved} onChange={e => approve(e.target.checked)} />{m('consent')}</label>}
      {desk.error && <Feedback message={desk.error} />}
      <div className="mg-row">
        <button type="button" className="secondary-button" disabled={desk.busy} onClick={close}>{m('live.hold')}</button>
        <button type="submit" className="primary-button" disabled={disabled}>{actionLabel}</button>
      </div>
    </form>
  </GlossaryDialog>;
}
