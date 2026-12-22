import { ModelPicker } from './ModelPicker';
import { useState } from 'react';
import { Download } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useJob } from '../../api/useJob';
import { useResource } from '../../api/useResource';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { DirectionField, OCRField, PinField, RunLimits, type RunPreferences } from './MangaSettings';
import { base, m, type Item, type LocalOCR, type Page, type TraditionalRun } from './api';
import type { Submitted } from './usePinnedRuns';
import { direction, type Submission } from './DeskDialogs';
import { configured, EndpointFields, translationPath, type Endpoint, type Options } from './TranslationSetup';
import type { Desk } from './useManga';

export function TraditionalPanel({ desk, api, active, managed, close, request, preview, submitted, options }: {
  options: RunPreferences;
  desk: Desk; api: ApiClient; active: boolean; managed: boolean; close(): void; request: Submission;
  preview(original: Page, lines: Item[]): void; submitted: Submitted;
}) {
  const { volume, page, action, reviewed } = request;
  const scope = page ? [page] : volume.pages.filter(p => !p.active_page_final && p.text_presence !== 'none_confirmed');
  const count = scope.filter(p => !p.script || p.language_stale || action === 'replan').length;
  const translate = count > 0;
  const { data, error, loading, retry } = useResource<Options>(api, translationPath, active && managed && translate);
  const { preferences, savePreferences, volumeIndex } = options;
  const hayai = desk.caps?.stages.hayai?.status === 'ready';
  const local = hayai && desk.caps?.layered_preview ? 'hayai' : 'rapidocr';
  const ocr = reviewed || !translate ? local : preferences.ocr === 'auto' ? local : preferences.ocr;
  const [endpoint, setEndpoint] = useState<Endpoint>();
  const [allowImages, setAllowImages] = useState(false);
  const vision = endpoint ?? (data && configured(data, 'vision'));
  const cloud = ocr === 'cloud_ocr' || ocr === 'vision';
  const stages = desk.caps?.stages;
  const localReady = stages?.local_ocr?.status === 'ready';
  const install = useJob<{ version: string }>(api, base + '/runtime/hayai', active);
  const installing = install.busy;
  const remote = managed && stages?.vision_ocr?.status === 'ready';
  const [consent, setConsent] = useState('');
  const [pin, setPin] = useState(false);
  const canPin = managed && (!cloud || (!!vision && vision.source !== '@input'));
  const suggested = Math.min(100000, Math.max(1, count * (ocr === 'cloud_ocr' ? 40 : ocr === 'vision' ? 4 : 2)));
  const budget = preferences.maxCalls || suggested;
  const stale = desk.volume?.snapshot_cursor !== volume.snapshot_cursor;
  const unavailable = cloud && !remote ? 'error.HOST_REQUIRED'
    : !reviewed && ocr === 'hayai' && !hayai ? 'error.HAYAI_MISSING'
    : !reviewed && ocr !== 'vision' && !localReady ? 'error.OCR_MISSING'
    : stages?.host_text?.status !== 'ready' ? 'error.HOST_REQUIRED' : '';
  const revision = managed ? data?.revision : 'external';
  const confirm = cloud || !managed || !page || action === 'replan';
  const blocked = !active || stale || desk.busy || installing || !scope.length || (cloud && (!allowImages || !remote || !vision?.url || !vision.model.trim())) || (translate && (
    !!unavailable || !revision || (confirm && consent !== revision) || (managed && (loading || !!error || !data?.text_model))));

  function recognize(original: Page, engine: LocalOCR) {
    void desk.perform(async () => {
      const result = await desk.worker.previewOCR(volume, original, engine);
      if (!result.items.length) throw new Error(m('checkEmpty'));
      preview(original, result.items.map(item => ({ ...item, target_text: '', locked: false })));
      close();
    });
  }

  return <form className="mg-form mg-run" onSubmit={event => {
      event.preventDefault();
      if (blocked || !(event.nativeEvent as SubmitEvent).submitter) return;
      const fields = new FormData(event.currentTarget);
      void desk.perform(async () => {
        const local: TraditionalRun = {
          direction: preferences.direction, ocr, translate, reviewed, revision: translate && managed ? revision : undefined,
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
      <strong>{volume.project.name} · {page ? m('page', { n: volume.pages.indexOf(page) + 1 }) : m('scope', { n: scope.length })}
        {' · '}{direction(volume.project)}</strong>
      {translate && !reviewed && <>
        <OCRField value={preferences} hayai={hayai} remote={remote} disabled={desk.busy || installing}
          change={next => { savePreferences(next); setAllowImages(false); setConsent(''); desk.clearError(); }} />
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
            setEndpoint(next); setAllowImages(false); setConsent(''); setPin(false);
          }} />
          <p className="mg-note">{m('traditional.endpointHint')}</p>
        </fieldset>}
        {!cloud && localReady && (ocr !== 'hayai' || hayai) && page && !page.script && <button type="button" className="secondary-button"
          disabled={desk.busy || stale || installing} onClick={() => recognize(page, ocr)}>{m('traditional.preview')}</button>}
      </>}
      <DirectionField value={preferences} change={savePreferences} disabled={desk.busy} />
      {managed && desk.caps?.can_edit_layout && <ModelPicker api={api} active={active} value={preferences} change={savePreferences} refresh={desk.refreshCatalog} />}
      {translate && <RunLimits options={options} suggested={suggested} />}
      {action === 'replan' && <p className="mg-warning">{m('replanHint')}</p>}
      {!translate ? <p className="mg-note">{m('traditional.local')}</p>
        : unavailable ? <p className="mg-warning">{m(unavailable)}</p>
        : managed && error ? <Feedback message={error} retry={retry} />
        : managed && loading ? <QuietLoading label={m('textService')} />
        : managed && !data?.text_model ? <div className="mg-warning">{m('missingText')}
          <a className="mg-tool" href="#/api-settings" onClick={close}>{m('apiSettings')}</a></div>
        : <>
          {data && <p>{m('textService')} · {data.profile} · {data.text_name} · {data.text_model}</p>}
          <p className="mg-warning">{m(reviewed ? 'traditional.reviewed' : cloud ? 'traditional.upload'
            : ocr === 'hayai' ? 'traditional.hayaiNotice' : 'traditional.notice', { n: count })}</p>
          {cloud && <label className="mg-consent"><input type="checkbox" checked={allowImages}
            onChange={event => setAllowImages(event.target.checked)} />{m(ocr === 'vision' ? 'traditional.pageConsent' : 'traditional.cropConsent')}</label>}
          {confirm && <label className="mg-consent"><input type="checkbox" checked={!!consent && consent === revision}
            onChange={event => setConsent(event.target.checked ? revision ?? '' : '')} />{m('consent')}</label>}
        </>}
      {canPin && <PinField value={pin} change={setPin} />}
      {stale && <p className="mg-warning">{m('error.EDIT_CONFLICT')}</p>}
      {desk.error && <Feedback message={desk.error} />}
      <button className="primary-button" type="submit" disabled={blocked}>{m(!translate ? 'traditional.typeset'
        : !confirm ? 'confirmPage' : 'submit')}</button>
    </form>;
}
