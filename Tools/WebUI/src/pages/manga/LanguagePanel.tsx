import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useResource } from '../../api/useResource';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { base, hayaiLabel, languageStages, letteringFor, m, type Item, type LanguagePlan, type LanguageStage, type Page, type Recognition, type RoleSlot, type Volume } from './api';
import { translationPath, type Options } from './TranslationSetup';
import { LanguageResults } from './LanguageResults';
import { useOCRPreflight } from './OCRPreflight';
import type { RunPreferences } from './MangaSettings';
import type { Desk } from './useManga';

interface Props {
  direct?:boolean; api: ApiClient; desk: Desk; volume: Volume; page: Page; options: RunPreferences;
  active: boolean; disabled: boolean; selected?: Item; locate(page: Page, id?: string, review?: boolean): void;
  preview(page: Page, items: Item[]): void;
}

type Defaults = Pick<LanguagePlan, 'ocr_api'|'ocr_fallback'|'text_api'|'review_api'|'visual_api'|'rules_profile'|'glossary'|'consistency'|'rag'|'tools'> & {
  cloud?: boolean; stage?: LanguageStage; ocr?: Recognition | 'auto'; budget?: number; review?: boolean; visual?: boolean;
};
const path = base + '/runtime/language-preferences';
const localStages: LanguageStage[] = ['ocr','audit','render'];
let saving = Promise.resolve();

export function LanguagePanel(props: Props) {
  const defaults = useResource<Defaults>(props.api, path, props.active);
  const services = useResource<Options>(props.api, translationPath, props.active);
  if (defaults.error || services.error) return <Feedback message={defaults.error || services.error} retry={() => {defaults.retry();services.retry();}} />;
  if (!defaults.data || !services.data) return <QuietLoading label={m('runtime.check')} />;
  return <LanguageForm {...props} defaults={defaults.data} data={services.data}/>;
}

function LanguageForm({ api, desk, volume, page, options, active, selected, locate, preview, disabled, direct, defaults, data }: Props & {defaults: Defaults; data: Options}) {
  const {cloud: savedCloud, stage: savedStage, ocr: savedOCR, budget: savedBudget, review: savedReview, visual: savedVisual, ...choices} = defaults;
  const [plan, update] = useState<LanguagePlan>(() => ({
    ...volume.language?.language, ...choices, text_api:choices.text_api, review_api:choices.review_api,
    ocr_api:choices.ocr_api, visual_api:choices.visual_api,
  }));
  const [cloud, setCloud] = useState(!!savedCloud);
  const [stage, choose] = useState<LanguageStage>(savedStage && (savedCloud || localStages.includes(savedStage)) ? savedStage : 'ocr');
  const [single, setSingle] = useState(true);
  const [oneItem, chooseItem] = useState(false);
  const [ocr, engine] = useState<Recognition|'auto'>(savedOCR ?? 'auto');
  const [budget, setBudget] = useState(savedBudget || options.preferences.maxCalls || Math.min(100000,Math.max(20,volume.pages.length*8)));
  const [approve, consent] = useState(false);
  const [visual, setVisual] = useState(!!savedVisual);
  const [imageOK, allow] = useState(false);
  const [review, setReview] = useState(!!savedReview);
  const [results, inspect] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const {ocr_api,ocr_fallback,text_api,review_api,visual_api,rules_profile,glossary,consistency,rag,tools} = plan;
  const serialized = JSON.stringify({cloud,stage,ocr,budget,review,visual,ocr_api,ocr_fallback,text_api,review_api,visual_api,
    rules_profile,glossary,consistency,rag,tools});
  const previous = useRef(serialized);
  useEffect(() => {
    if (serialized === previous.current || !Number.isInteger(budget) || budget < 1 || budget > 100000) return;
    previous.current = serialized;
    saving = saving.then(async () => {
      try {
        await api.request(path, {method:'PUT',body:JSON.parse(serialized)});
        setSaveError(false);
      } catch { setSaveError(true); }
    });
  }, [api,serialized,budget]);
  useEffect(() => { consent(false); allow(false); chooseItem(false); }, [page.id,volume.project.revision,active,results]);
  const { preferences } = options;
  const recognized = new Set(volume.language?.recognized);
  const pages = single ? [page] : volume.pages;
  const ready = pages.filter(p => p.script || recognized.has(p.id) || p.text_presence === 'none_confirmed').length;
  const usesOCR = ['run','ocr','bilingual'].includes(stage);
  const localOCR = desk.caps?.stages.hayai?.status === 'ready' ? 'hayai' : 'rapidocr';
  const selectedOCR = !cloud && (ocr==='cloud_ocr'||ocr==='vision') ? 'auto' : ocr;
  const mode = stage === 'bilingual' ? 'vision' : usesOCR ? (selectedOCR==='auto'?localOCR:selectedOCR) : 'rapidocr';
  const imageEdit=!!direct && stage==='run';
  const missingHayai = !imageEdit && mode === 'hayai' && localOCR !== 'hayai' &&
    (ready < pages.length || (stage === 'ocr' && !!plan.refresh_ocr));
  const images = imageEdit || ['vision','cloud_ocr'].includes(mode);
  const canFallback = cloud && usesOCR && !direct && !images && !!desk.caps?.ocr_fallback && preferences.preset !== 'light';
  const fallback = canFallback && !!ocr_fallback;
  const renders = ['run','render','bilingual'].includes(stage);
  const autoReview = ['run','translate','bilingual'].includes(stage) && review;
  const proof = cloud && renders && visual;
  const usesText = ['run','translate','extract','compare','fix'].includes(stage);
  const preflight = useOCRPreflight({
    active: active && !results, enabled: !direct && usesOCR && !images && preferences.preset === 'highres',
    caps: desk.caps, cloud, total: budget, services: data,
    context: [volume.project.id, volume.snapshot_cursor, single && page.id, stage, mode, plan, preferences,
      options.volumeIndex, fallback, proof, autoReview],
  });
  const remote = images || fallback || proof || usesText || stage === 'review' || preflight.remote;
  const scope = single && selected && ['translate','compare','review','fix'].includes(stage);
  const rules = plan.rules_profile ?? data.rules_profile ?? '';
  const available = data.presets?.filter(p=>p.configured || data.choices.some(c=>c.id===p.id)) ?? [];
  const valid = (key?: string) => !!key && available.some(p=>p.id===key);
  const visionReady = (key?:string) => valid(key) && data.choices.some(c=>c.id===key);
  const inheritedReview = available.find(p=>p.id===data.review_api);
  const missing = (imageEdit && desk.caps?.stages.render.status!=='ready') || ((images || fallback) && !visionReady(plan.ocr_api)) || (proof && !visionReady(plan.visual_api)) ||
    ((autoReview || stage === 'review') && !valid(plan.review_api || inheritedReview?.id)) ||
    (usesText && !valid(plan.text_api || data.text_api));
  const blocked = disabled || desk.busy || missing || missingHayai || !active || preflight.blocked || desk.detail?.status === 'outcome_unknown' ||
    (remote && !approve) || ((images || fallback || proof) && !imageOK) || !Number.isInteger(budget) || budget < 1 || budget > 100000 ||
    !Number.isInteger(options.volumeIndex) || options.volumeIndex < 1 || options.volumeIndex > 1000000;

  function preset(slot: RoleSlot) {
    const key = (slot + '_api') as 'text_api'|'ocr_api'|'visual_api'|'review_api';
    const choices = available.filter(p => !['ocr','visual'].includes(slot) || data.choices.some(c => c.id === p.id));
    return <label>{m('lang.' + slot + 'Api')}
      <select value={plan[key] || ''} onChange={e => update({...plan,[key]:e.target.value || undefined})}>
        <option value="">{slot === 'text' ? m('lang.inherit') + ' · ' + (data.text_model || '—') :
          slot==='review' && inheritedReview ? m('lang.inheritReview')+' · '+inheritedReview.model : m('lang.choose')}</option>
        {plan[key] && !choices.some(p=>p.id===plan[key]) && <option value={plan[key]} disabled>{m('lang.unavailable')}</option>}
        {choices?.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
      </select>
    </label>;
  }

  async function start() {
    if (blocked || !data) return;
    const language: LanguagePlan = {
      ...plan,stage, rules_profile: rules || undefined,auto_review:autoReview,
      affected:scope && oneItem ? [selected.item_id] : undefined, refresh_ocr:stage === 'ocr' && !!plan.refresh_ocr,
      ocr_api:images || fallback ? plan.ocr_api : undefined, ocr_fallback: fallback || undefined, visual_api:proof ? plan.visual_api : undefined,
      review_api: autoReview || stage==='review' ? plan.review_api || inheritedReview?.id : undefined,
      text_api:usesText ? plan.text_api || data.text_api : undefined, glossary:plan.glossary ?? data.glossary,
    };
    const ok=await desk.perform(async () => {
      if (imageEdit) {
        await desk.worker.direct(volume,single?page:undefined,budget,options.volumeIndex,language,data.revision);
        return;
      }
      await desk.worker.run(volume,'run',budget,options.volumeIndex,single ? page.id : undefined,{
        language,translate:remote,allowImages:images || fallback || proof,revision:remote ? data.revision : undefined,
        recheck:preflight.grant,
        ocr:mode, direction:preferences.direction,lettering:letteringFor(desk.caps, preferences.lettering),autoRepair:preferences.autoRepair,
        workflow:renders ? 'smart' : 'manual',visualCheck:proof,
      });
    });
    if (ok) { preflight.clear(); consent(false); allow(false); chooseItem(false); update(prev=>({...prev,refresh_ocr:false})); }
  }

  return <div className="mg-language">
    <div className="mg-row">
      <button className="mg-tool" aria-pressed={!results} onClick={()=>inspect(false)}>{m('lang.configure')}</button>
      <button className="mg-tool" aria-pressed={results} onClick={()=>inspect(true)}>{m('lang.results')}</button>
      <small>{m('lang.cached',{n:ready,total:pages.length})}</small>
    </div>
    {results ? <LanguageResults api={api} desk={desk} volume={volume} page={page} rules={rules} volumeIndex={options.volumeIndex}
      locate={locate} preview={preview} /> :
    <form className="mg-form" onChange={e => {
      if (!(e.target instanceof HTMLInputElement && e.target.name === 'consent')) { consent(false); allow(false); }
    }} onSubmit={e=>{ e.preventDefault(); void start(); }}>
      <div className="mg-language-mode">
        <button type="button" aria-pressed={!cloud} onClick={()=>{setCloud(false);choose('ocr');consent(false);allow(false);}}>{m('lang.local')}</button>
        <button type="button" aria-pressed={cloud} onClick={()=>{setCloud(true);choose('translate');consent(false);allow(false);}}>{m('lang.cloud')}</button>
      </div>
      <p className="mg-note">{m(cloud?'lang.cloudNote':'lang.localNote')}</p>
      {saveError && <Feedback message={m('lang.saveError')}/>}
      <div className="mg-language-grid">
        <label>{m('lang.stage')}<select value={stage} onChange={e=>choose(e.target.value as LanguageStage)}>
          {(cloud ? languageStages : localStages).map(id=><option key={id} value={id}>{m('lang.stage.'+id)}</option>)}</select></label>
        <label>{m('lang.scope')}<select value={single?'page':'all'} onChange={e=>setSingle(e.target.value==='page')}>
          <option value="page">{m('page',{n:volume.pages.indexOf(page)+1})}</option>
          <option value="all">{m('studio.all')} · {volume.pages.length}</option></select></label>
        {usesOCR && !imageEdit && stage!=='bilingual' && <label>{m('traditional.ocr')}<select value={selectedOCR} onChange={e=>engine(e.target.value as Recognition|'auto')}>
          <option value="auto">{m('lang.autoLocal')} · {localOCR === 'hayai' ? hayaiLabel(desk.caps) : m('traditional.rapidocr')}</option>
          {(cloud?['rapidocr','hayai','cloud_ocr','vision']:['rapidocr','hayai']).map(id=><option key={id} value={id} disabled={id === 'hayai' && localOCR !== 'hayai'}>
            {id === 'hayai' ? hayaiLabel(desk.caps) : m('traditional.'+id)}</option>)}</select></label>}
        {missingHayai && <p className="mg-warning">{m('error.HAYAI_MISSING')}</p>}
        {!imageEdit && mode === 'hayai' && desk.caps?.stages.charspot?.status === 'ready' &&
          <p className="mg-note">{m('charspot.active')}</p>}
        {canFallback && <label className="mg-consent"><input type="checkbox" checked={!!ocr_fallback}
          onChange={e=>update({...plan,ocr_fallback:e.target.checked})}/>{m('lang.ocrFallback')}</label>}
        {(images || fallback) && preset('ocr')}
        {usesText && preset('text')}
        {(autoReview || stage==='review') && preset('review')}
        {proof && preset('visual')}
      </div>
      {preflight.fields}
      <details className="mg-language-extra"><summary>{m('advanced')} · {m('lang.rules')} · {rules || '—'} · {m('volume')} {options.volumeIndex}</summary>
      <div className="mg-language-grid">
        <label>{m('lang.rules')}<select value={rules} onChange={e=>update({...plan,rules_profile:e.target.value})}>
          {data.rules_profiles?.map(p=><option key={p} value={p}>{p}</option>)}</select></label>
        <label>{m('volume')}<input type="number" min={1} max={1000000} value={options.volumeIndex||''}
          onChange={e=>options.setVolumeIndex(+e.target.value)}/></label>
        <label>{m('lang.series')}<input value={plan.series||''} maxLength={200} placeholder={m('lang.private')}
          onChange={e=>update({...plan,series:e.target.value || undefined})}/></label>
        {(remote || preflight.selected) && <label>{m('maxCalls')}<input type="number" min={1} max={100000} value={budget||''} onChange={e=>setBudget(+e.target.value)}/></label>}
      </div>
      <div className="mg-language-checks">
        {scope && <label><input type="checkbox" checked={oneItem} onChange={e=>chooseItem(e.target.checked)}/>{m('lang.item')}</label>}
        {stage==='ocr' && <label><input type="checkbox" checked={!!plan.refresh_ocr} onChange={e=>update({...plan,refresh_ocr:e.target.checked})}/>{m('lang.refresh')}</label>}
        <label><input type="checkbox" checked={plan.glossary ?? !!data.glossary} onChange={e=>update({...plan,glossary:e.target.checked})}/>{m('lang.terms')}</label>
        <label><input type="checkbox" checked={plan.consistency ?? true} onChange={e=>update({...plan,consistency:e.target.checked})}/>{m('lang.memory')}</label>
        {plan.consistency!==false && usesText && <label><input type="checkbox" checked={plan.rag ?? !!data.rag} onChange={e=>update({...plan,rag:e.target.checked})}/>RAG</label>}
        {plan.consistency!==false && usesText && <label><input type="checkbox" checked={plan.tools ?? !!data.consistency} onChange={e=>update({...plan,tools:e.target.checked})}/>{m('lang.tools')}</label>}
        {['run','translate','bilingual'].includes(stage) && <label><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/>{m('lang.autoReview')}</label>}
        {cloud && renders && <label><input type="checkbox" checked={visual} onChange={e=>setVisual(e.target.checked)}/>{m('lang.visual')}</label>}
      </div>
      </details>
      {imageEdit && <p className="mg-warning">{m('submitNotice')} · {desk.caps?.stages.render.status==='ready'?m('direct.title'):m('configureHint')}</p>}
      {cloud && <p className="mg-note">{m('lang.hint.'+stage)}</p>}
      {cloud && plan.series && <p className="mg-warning">{m('lang.seriesHint')}</p>}
      {remote && missing && <a className="mg-tool" href="#/api-settings">{m('lang.manage')}</a>}
      {remote && <details><summary>{m('lang.prices')}</summary><div className="mg-language-grid">
        {(['ocr','text','review','visual','edit'] as const).map(role=><label key={role}>{m('lang.'+role+'Api')}
          <input type="number" min={0} max={1000000} step="any" value={plan.cost_per_call?.[role]??''}
            onChange={e=>update({...plan,cost_per_call:{...plan.cost_per_call,[role]:e.target.value===''?undefined:+e.target.value}})}/></label>)}
      </div></details>}
      {(images || fallback || proof) && <label className="mg-consent"><input name="consent" type="checkbox" checked={imageOK} onChange={e=>allow(e.target.checked)}/>
        {m(fallback && !proof ? 'lang.ocrFallbackConsent' : 'lang.images')}</label>}
      {remote && <label className="mg-consent"><input name="consent" type="checkbox" checked={approve} onChange={e=>consent(e.target.checked)}/>{m('lang.consent')}</label>}
      {desk.error && <Feedback message={desk.error}/>}
      <button type="submit" className="primary-button" disabled={!!blocked}><Play size={15}/>{m('lang.stage.'+stage)}</button>
    </form>}
  </div>;
}
