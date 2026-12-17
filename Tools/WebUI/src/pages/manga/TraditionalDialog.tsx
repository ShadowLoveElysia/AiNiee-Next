import { ModelPicker } from './ModelPicker';
import { useState } from 'react';
import { Download, Type } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useJob } from '../../api/useJob';
import { useResource } from '../../api/useResource';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { base, m, type Item, type LocalOCR, type Page, type Recognition, type TextDirection } from './api';
import { direction, type Submission } from './DeskDialogs';
import { configured, EndpointFields, translationPath, type Endpoint, type Options } from './TranslationSetup';
import type { Desk } from './useManga';

export function TraditionalDialog({ desk, api, active, managed, close, request, preview, submitted }: {
  desk: Desk; api: ApiClient; active: boolean; managed: boolean; close(): void; request: Submission;
  preview(original: Page, lines: Item[]): void; submitted(id: string): void;
}) {
  const { volume, page, action, reviewed } = request;
  const scope = page ? [page] : volume.pages.filter(p => !p.active_page_final && p.text_presence !== 'none_confirmed');
  const count = scope.filter(p => !p.script || p.language_stale || action === 'replan').length;
  const translate = count > 0;
  const { data, error, loading, retry } = useResource<Options>(api, translationPath, active && managed && translate);
  const [layout, setLayout] = useState<TextDirection>('auto');
  const [ocr, setOCR] = useState<Recognition>(desk.caps?.layered_preview && desk.caps.stages.hayai?.status === 'ready' ? 'hayai' : 'rapidocr');
  const [endpoint, setEndpoint] = useState<Endpoint>();
  const [allowImages, setAllowImages] = useState(false);
  const vision = endpoint ?? (data && configured(data, 'vision'));
  const cloud = ocr === 'cloud_ocr' || ocr === 'vision';
  const stages = desk.caps?.stages;
  const localReady = stages?.local_ocr?.status === 'ready';
  const hayai = stages?.hayai?.status === 'ready';
  const install = useJob<{ version: string }>(api, base + '/runtime/hayai', active);
  const installing = install.busy;
  const remote = managed && stages?.vision_ocr?.status === 'ready';
  const [consent, setConsent] = useState('');
  const [index, setIndex] = useState(1);
  const [budget, setBudget] = useState(Math.max(1, count * 2));
  const stale = desk.volume?.snapshot_cursor !== volume.snapshot_cursor;
  const unavailable = !reviewed && ocr !== 'vision' && !localReady ? 'error.OCR_MISSING'
    : stages?.host_text?.status !== 'ready' ? 'error.HOST_REQUIRED' : '';
  const revision = managed ? data?.revision : 'external';
  const blocked = stale || desk.busy || installing || !scope.length || (cloud && (!allowImages || !remote || !vision?.url || !vision.model.trim())) || (translate && (
    !!unavailable || !revision || consent !== revision || (managed && (loading || !!error || !data?.text_model))));

  function recognize(original: Page, engine: LocalOCR) {
    void desk.perform(async () => {
      const result = await desk.worker.previewOCR(volume, original, engine);
      if (!result.items.length) throw new Error(m('checkEmpty'));
      preview(original, result.items.map(item => ({ ...item, target_text: '', locked: false })));
      close();
    });
  }

  function choose(next: Recognition) {
    setOCR(next); setAllowImages(false); setConsent(''); desk.clearError();
    setBudget(Math.min(100000, Math.max(1, count * (next === 'cloud_ocr' ? 40 : next === 'vision' ? 4 : 2))));
  }

  return <GlossaryDialog active={active} busy={desk.busy || installing} title={m('traditional.title')} icon={<Type size={20} />} onClose={close}>
    <form className="mg-form mg-run" onSubmit={event => {
      event.preventDefault();
      if (blocked) return;
      const fields = new FormData(event.currentTarget);
      void desk.perform(async () => {
        const job = await desk.worker.run(volume, action, budget, index, page?.id, {
          direction: layout, ocr, translate, reviewed, revision: translate && managed ? revision : undefined,
          vision: cloud && vision ? {
            vision: vision.source, vision_url: vision.url, model: vision.model.trim(),
            vision_api_key: vision.source === '@input' ? String(fields.get('vision_api_key') ?? '') : undefined,
          } : undefined,
        });
        submitted(job.id);
        close();
      });
    }}>
      <strong>{volume.project.name} · {page ? m('page', { n: volume.pages.indexOf(page) + 1 }) : m('scope', { n: scope.length })}
        {' · '}{direction(volume.project)}</strong>
      {translate && !reviewed && <>
        <label>{m('traditional.ocr')}
          <select disabled={desk.busy || installing} value={ocr} onChange={event => choose(event.target.value as Recognition)}>
            <option value="rapidocr">{m('traditional.rapidocr')}</option>
            <option value="hayai" disabled={!hayai}>{m('traditional.hayai')}{!hayai && ' · ' + m('runtime.missing')}</option>
            {remote && <><option value="cloud_ocr">{m('traditional.cloud_ocr')}</option>
              <option value="vision">{m('traditional.vision')}</option></>}
          </select>
        </label>
        {managed && localReady && !hayai && !cloud && <div className="mg-row">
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
            setEndpoint(next); setAllowImages(false); setConsent('');
          }} />
          <p className="mg-note">{m('traditional.endpointHint')}</p>
        </fieldset>}
        {!cloud && localReady && page && !page.script && <button type="button" className="secondary-button"
          disabled={desk.busy || stale || installing} onClick={() => recognize(page, ocr)}>{m('traditional.preview')}</button>}
      </>}
      {managed && desk.caps?.can_edit_layout && <ModelPicker api={api} active={active} refresh={desk.refreshCatalog} />}
      <label>{m('traditional.direction')}
        <select value={layout} onChange={event => setLayout(event.target.value as TextDirection)}>
          {['auto', 'horizontal', 'vertical'].map(value => <option key={value} value={value}>{m('traditional.' + value)}</option>)}
        </select>
      </label>
      <p className="mg-note">{m(desk.caps?.layered_preview ? 'live.hint' : 'traditional.layoutHint')}</p>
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
          <details><summary>{m('advanced')}</summary><div className="mg-pair">
            <label>{m('volume')}<input required type="number" min="1" max="1000000" value={index} onChange={e => setIndex(Number(e.target.value))} /></label>
            <label>{m('maxCalls')}<input required type="number" min="1" max="100000" value={budget} onChange={e => setBudget(Number(e.target.value))} /></label>
          </div><p className="mg-note">{m('budgetHint')}</p></details>
          <label className="mg-consent"><input type="checkbox" checked={!!consent && consent === revision}
            onChange={event => setConsent(event.target.checked ? revision ?? '' : '')} />{m('consent')}</label>
        </>}
      {stale && <p className="mg-warning">{m('error.EDIT_CONFLICT')}</p>}
      {desk.error && <Feedback message={desk.error} />}
      <button className="primary-button" disabled={blocked}>{m(translate ? 'submit' : 'traditional.typeset')}</button>
    </form>
  </GlossaryDialog>;
}
