import { ModelPicker } from './ModelPicker';
import { useState } from 'react';
import { Download } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useJob } from '../../api/useJob';
import { useResource } from '../../api/useResource';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { DirectionField, LetteringFields, OCRField, PinField, RunLimits, type RunPreferences } from './MangaSettings';
import { base, letteringFor, m, textPlan, type Item, type LocalOCR, type Page, type TraditionalRun, type Volume, type Workflow } from './api';
import type { Submitted } from './usePinnedRuns';
import { direction, type Submission } from './DeskDialogs';
import { configured, EndpointFields, translationPath, type Endpoint, type Options } from './TranslationSetup';
import type { Desk } from './useManga';
import { useOCRPreflight } from './OCRPreflight';

export function TraditionalPanel({ desk, api, active, managed, close, request, preview, submitted, options, reviewSource }: {
  options: RunPreferences;
  desk: Desk; api: ApiClient; active: boolean; managed: boolean; close(): void; request: Submission;
  preview(original: Page, lines: Item[]): void; submitted: Submitted;
  reviewSource?(original: Page, job?: string): void;
}) {
  const { volume, page, action, reviewed } = request;
  const { preferences, savePreferences, volumeIndex } = options;
  const whole = !page && !!desk.caps?.unattended;
  const workflow = whole ? preferences.workflow : 'manual';
  const [queue, setQueue] = useState<Volume[]>([]);
  const volumes = [volume, ...queue];
  const extra = desk.projects.filter(p => p.id !== volume.project.id && !p.read_only &&
    p.source_language === volume.project.source_language && p.target_language === volume.project.target_language);
  const counts = volumes.map(v => (page ? [page] : v.pages.filter(p => !p.active_page_final && p.text_presence !== 'none_confirmed'))
    .filter(p => !p.script || p.language_stale || action === 'replan').length);
  const count = counts.reduce((a, b) => a + b, 0);
  const translate = count > 0;
  const { data, error, loading, retry } = useResource<Options>(api, translationPath, active && managed && translate);
  const hayai = desk.caps?.stages.hayai?.status === 'ready';
  const local = hayai && desk.caps?.layered_preview ? 'hayai' : 'rapidocr';
  const ocr = reviewed || !translate ? local : preferences.ocr === 'auto' ? local : preferences.ocr;
  const [endpoint, setEndpoint] = useState<Endpoint>();
  const [allowImages, setAllowImages] = useState(false);
  const [tryFallback, setTryFallback] = useState(false);
  const [fallbackChoice, setFallbackChoice] = useState<string>();
  const [visualCheck, setVisualCheck] = useState(false);
  const [shorten, setShorten] = useState(false);
  const canShorten = translate && workflow !== 'manual' && preferences.autoRepair && preferences.direction === 'auto';
  const vision = endpoint ?? (data && configured(data, 'vision'));
  const cloud = ocr === 'cloud_ocr' || ocr === 'vision';
  const stages = desk.caps?.stages;
  const localReady = stages?.local_ocr?.status === 'ready';
  const install = useJob<{ version: string }>(api, base + '/runtime/hayai', active);
  const installing = install.busy;
  const remote = managed && stages?.vision_ocr?.status === 'ready';
  const canFallback = translate && !reviewed && !cloud && managed && !!desk.caps?.ocr_fallback && preferences.preset !== 'light';
  const fallback = canFallback && tryFallback;
  const inheritedFallback = volume.language?.language?.ocr_api ?? data?.vision;
  const fallbackApi = fallbackChoice ?? data?.choices.find(choice => choice.id === inheritedFallback)?.id ?? '';
  const readyFallback = data?.choices.some(choice => choice.id === fallbackApi);
  const [consent, setConsent] = useState('');
  const [pin, setPin] = useState(false);
  const suggested = Math.min(100000, Math.max(1, Math.max(...counts) * (ocr === 'cloud_ocr' ? 40 : ocr === 'vision' ? 4 : fallback ? 8 : 2)));
  const budget = preferences.maxCalls || suggested;
  const preflight = useOCRPreflight({
    active, enabled: managed && translate && !reviewed && !cloud && !queue.length && action !== 'redraw' &&
      localReady && preferences.preset === 'highres',
    caps: desk.caps, cloud: managed, total: budget, services: data,
    context: [volume.project.id, volume.snapshot_cursor, page?.id, action, volumeIndex, preferences, ocr, fallback, fallbackApi, shorten],
  });
  const canPin = !preflight.selected && !queue.length && !visualCheck && !shorten && !fallback && managed && (!cloud || (!!vision && vision.source !== '@input'));
  const stale = desk.volume?.snapshot_cursor !== volume.snapshot_cursor;
  const unavailable = cloud && !remote ? 'error.HOST_REQUIRED'
    : !reviewed && ocr === 'hayai' && !hayai ? 'error.HAYAI_MISSING'
    : !reviewed && ocr !== 'vision' && !localReady ? 'error.OCR_MISSING'
    : stages?.host_text?.status !== 'ready' ? 'error.HOST_REQUIRED' : '';
  const chosenText=data?.presets?.find(p=>p.id===volume.language?.language?.text_api);
  const revision = managed ? data?.revision : 'external';
  const confirm = cloud || fallback || preflight.remote || !managed || !page || action === 'replan';
  const blocked = !active || stale || desk.busy || installing || preflight.blocked || (!translate && workflow === 'manual' && !page) || volumeIndex + queue.length > 1000000 || (cloud && (!allowImages || !remote || !vision?.url || !vision.model.trim())) || (fallback && (!allowImages || !readyFallback)) || (translate && (
    !!unavailable || !revision || (confirm && consent !== revision) || (managed && (loading || !!error || !(chosenText?.model || data?.text_model)))));

  function recognize(original: Page, engine: LocalOCR) {
    void desk.perform(async () => {
      const result = await desk.worker.previewOCR(volume, original, engine);
      if (!result.items.length) throw new Error(m('checkEmpty'));
      preview(original, result.items.map(item => ({ ...item, target_text: '', locked: false })));
      close();
    });
  }

  function inspect(original: Page, engine: LocalOCR) {
    if (!reviewSource) return;
    if (volume.language?.recognized.includes(original.id)) {
      close();
      reviewSource(original);
      return;
    }
    void desk.perform(async () => {
      const job = await desk.worker.run(volume, 'run', 1, volumeIndex, original.id, {
        language: { stage: 'ocr' }, direction: 'auto', ocr: engine, translate: false, workflow: 'manual',
      });
      close();
      reviewSource(original, job.id);
    });
  }

  return <form className="mg-form mg-run" onSubmit={event => {
      event.preventDefault();
      if (blocked || !(event.nativeEvent as SubmitEvent).submitter) return;
      const fields = new FormData(event.currentTarget);
      void desk.perform(async () => {
        const local: TraditionalRun = {
          recheck: preflight.grant,
          workflow: whole ? workflow : undefined,
          lettering: letteringFor(desk.caps, preferences.lettering),
          autoRepair: whole ? preferences.autoRepair !== false : undefined,
          visualCheck: workflow !== 'manual' && ocr === 'vision' && visualCheck || undefined,
          shorten: canShorten && shorten || undefined,
          queue: whole && queue.length ? queue.map(v => ({ project_id: v.project.id, expected_cursor: v.snapshot_cursor })) : undefined,
          direction: preferences.direction, ocr, translate, reviewed, revision: translate && managed ? revision : undefined,
          language: fallback ? { ...textPlan(volume), ocr_api: fallbackApi, ocr_fallback: true } : undefined,
          allowImages: fallback && allowImages || undefined,
          vision: cloud && vision ? {
            vision: vision.source, vision_url: vision.url, model: vision.model.trim(),
            vision_api_key: vision.source === '@input' ? String(fields.get('vision_api_key') ?? '') : undefined,
          } : undefined,
        };
        const job = await desk.worker.run(volume, action, budget, volumeIndex, page?.id, local);
        submitted(job.id, pin && canPin ? { budget, local } : undefined);
        close();
      });
    }}>
      <strong>{volume.project.name} · {page ? m('page', { n: volume.pages.indexOf(page) + 1 }) : m('scope', { n: volumes.reduce((sum, v) => sum + v.pages.length, 0) })}
        {' · '}{direction(volume.project)}</strong>
      {whole && <>
        <label>{m('automation.mode')}
          <select value={workflow} onChange={e => {
            setQueue([]); setConsent(''); setAllowImages(false); setVisualCheck(false); setShorten(false); setPin(false);
            savePreferences({ ...preferences, workflow: e.target.value as Workflow });
          }}>
            {(['smart','auto','manual'] as const).map(id => <option key={id} value={id}>{m('automation.' + id)}</option>)}
          </select>
        </label>
        <p className="mg-note">{m('automation.' + workflow + 'Hint')}</p>
        {workflow !== 'manual' && <>
          <p className="mg-note">{m('automation.repair')} · {m(preferences.autoRepair === false ? 'automation.off' : 'automation.on')}</p>
          {!!extra.length && <details className="mg-queue"><summary>{m('automation.queue')} · {volumes.length}</summary>
            <p className="mg-note">{m('automation.queueHint')}</p>
            {extra.map(p => {
              const index = queue.findIndex(v => v.project.id === p.id);
              return <label className="mg-consent" key={p.id}><input type="checkbox" checked={index >= 0}
                disabled={desk.busy || (index < 0 && queue.length >= 19)} onChange={() => {
                  setConsent(''); setAllowImages(false); setVisualCheck(false); setShorten(false); setPin(false);
                  if (index >= 0) return setQueue(prev => prev.filter(v => v.project.id !== p.id));
                  void desk.perform(async () => {
                    const next = await desk.worker.snapshot(p.id);
                    if (next.project.source_language !== volume.project.source_language ||
                        next.project.target_language !== volume.project.target_language || next.project.read_only || !next.pages.length)
                      throw new Error(m('error.EDIT_CONFLICT'));
                    if (next.tasks.some(t => ['running','outcome_unknown'].includes(t.status))) throw new Error(m('error.PROJECT_BUSY'));
                    setQueue(prev => [...prev,next]);
                  });
                }} />{index >= 0 ? (volumeIndex + index + 1) + ' · ' : ''}{p.name}</label>;
            })}
          </details>}
        </>}
      </>}
      {translate && !reviewed && <>
        <OCRField value={preferences} hayai={hayai} caps={desk.caps} remote={remote} disabled={desk.busy || installing}
          change={next => { savePreferences(next); setAllowImages(false); setVisualCheck(false); setConsent(''); desk.clearError(); }} />
        {ocr === 'hayai' && stages?.charspot?.status === 'ready' && <p className="mg-note">{m('charspot.active')}</p>}
        {managed && localReady && !hayai && !cloud && preferences.preset !== 'light' && <div className="mg-row">
          {installing ? <>
            <progress value={install.job?.progress?.completed ?? 0} max={install.job?.progress?.total || 1} />
            <button className="mg-tool" type="button" onClick={install.stop}>{m('cancel')}</button>
          </> : <button type="button" className="mg-tool" disabled={desk.busy} onClick={async () => {
            const result = await install.start(base + '/runtime/hayai', { confirmed: true });
            if (result) desk.refreshCatalog();
          }}><Download size={14} />{m('traditional.install')}</button>}
          {install.error && <Feedback message={install.error} />}
        </div>}
        {cloud && data && vision && <fieldset className="mg-keys" disabled={desk.busy}>
          <EndpointFields data={data} role="vision" value={vision} change={next => {
            setEndpoint(next); setAllowImages(false); setVisualCheck(false); setConsent(''); setPin(false);
          }} />
          <p className="mg-note">{m('traditional.endpointHint')}</p>
        </fieldset>}
        {canFallback && <label className="mg-consent"><input type="checkbox" checked={tryFallback}
          onChange={e => { setTryFallback(e.target.checked); setAllowImages(false); setConsent(''); setPin(false); }} />
          {m('lang.ocrFallback')}</label>}
        {fallback && <label>{m('lang.ocrApi')}<select value={fallbackApi}
          onChange={e => { setFallbackChoice(e.target.value); setAllowImages(false); setConsent(''); }}>
          <option value="">{m('lang.choose')}</option>
          {data?.choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name} · {choice.model}</option>)}
        </select></label>}
        {preflight.fields}
        {!cloud && localReady && (ocr !== 'hayai' || hayai) && page && !page.script && <button type="button" className="secondary-button"
          disabled={desk.busy || stale || installing} onClick={() => recognize(page, ocr)}>{m('traditional.preview')}</button>}
        {!cloud && reviewSource && stages?.ocr_review?.status === 'ready' && page && !page.script &&
          (volume.language?.recognized.includes(page.id) || (localReady && (ocr !== 'hayai' || hayai))) &&
          <button type="button" className="secondary-button" disabled={desk.busy || stale || installing}
            onClick={() => inspect(page, ocr)}>
            {m(volume.language?.recognized.includes(page.id) ? 'ocrReview.saved' : 'ocrReview.recognize')}
          </button>}
      </>}
      <DirectionField value={preferences} change={savePreferences} disabled={desk.busy} />
      {desk.caps?.lettering_options && <LetteringFields caps={desk.caps} value={preferences} change={savePreferences} disabled={desk.busy} />}
      {managed && desk.caps?.can_edit_layout && <ModelPicker api={api} active={active} value={preferences}
        change={next => { savePreferences(next); setAllowImages(false); setConsent(''); }} refresh={desk.refreshCatalog} />}
      {translate && <RunLimits options={options} suggested={suggested} />}
      {action === 'replan' && <p className="mg-warning">{m('replanHint')}</p>}
      {!translate ? <p className="mg-note">{m('traditional.local')}</p>
        : unavailable ? <p className="mg-warning">{m(unavailable)}</p>
        : managed && error ? <Feedback message={error} retry={retry} />
        : managed && loading ? <QuietLoading label={m('textService')} />
        : managed && !(chosenText?.model || data?.text_model) ? <div className="mg-warning">{m('missingText')}
          <a className="mg-tool" href="#/api-settings" onClick={close}>{m('apiSettings')}</a></div>
        : <>
          {data && <p>{m('textService')} · {data.profile} · {chosenText?.name??data.text_name} · {chosenText?.model??data.text_model}</p>}
          <p className="mg-warning">{m(reviewed ? 'traditional.reviewed' : cloud ? 'traditional.upload'
            : ocr === 'hayai' ? 'traditional.hayaiNotice' : 'traditional.notice', { n: count })}</p>
          {(cloud || fallback) && <label className="mg-consent"><input type="checkbox" checked={allowImages}
            onChange={event => setAllowImages(event.target.checked)} />
            {m(fallback ? 'lang.ocrFallbackConsent' : ocr === 'vision' ? 'traditional.pageConsent' : 'traditional.cropConsent')}</label>}
          {ocr === 'vision' && workflow !== 'manual' && <label className="mg-consent"><input type="checkbox" checked={visualCheck}
            onChange={e => { setVisualCheck(e.target.checked); setPin(false); }} />{m('automation.visual')}</label>}
          {canShorten && <label className="mg-consent"><input type="checkbox" checked={shorten}
            onChange={e => { setShorten(e.target.checked); setPin(false); }} />{m('automation.shorten')}</label>}
          {confirm && <label className="mg-consent"><input type="checkbox" checked={!!consent && consent === revision}
            onChange={event => setConsent(event.target.checked ? revision ?? '' : '')} />{m('consent')}</label>}
        </>}
      {canPin && <PinField value={pin} change={setPin} />}
      {stale && <p className="mg-warning">{m('error.EDIT_CONFLICT')}</p>}
      {desk.error && <Feedback message={desk.error} />}
      <button className="primary-button" type="submit" disabled={blocked}>{m(workflow !== 'manual' ? 'automation.start' : !translate ? 'traditional.typeset'
        : !confirm ? 'confirmPage' : 'submit')}</button>
    </form>;
}
