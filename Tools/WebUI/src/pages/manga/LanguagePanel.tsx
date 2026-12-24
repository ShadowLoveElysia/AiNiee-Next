import { useState } from 'react';
import { BookOpenText, Play } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { useResource } from '../../api/useResource';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { Feedback, QuietLoading } from '../../components/Feedback';
import { languageStages, m, type Item, type LanguagePlan, type LanguageStage, type Page, type Recognition, type RoleSlot, type Volume } from './api';
import { translationPath, type Options } from './TranslationSetup';
import { LanguageResults } from './LanguageResults';
import type { RunPreferences } from './MangaSettings';
import type { Desk } from './useManga';

interface Props {
  direct?:boolean; api: ApiClient; desk: Desk; volume: Volume; page: Page; options: RunPreferences;
  active: boolean; disabled: boolean; selected?: Item; locate(page: Page, id?: string): void;
  preview(page: Page, items: Item[]): void;
}

export function LanguagePanel(props: Props) {
  const [open, show] = useState(false);
  return <>
    <button className="mg-tool" disabled={props.disabled} onClick={() => show(true)}>
      <BookOpenText size={15} />{m('lang.title')}</button>
    {open && <GlossaryDialog wide active={props.active} busy={props.desk.busy}
      title={m('lang.title')} onClose={() => show(false)}>
      <LanguageForm {...props} close={() => show(false)} />
    </GlossaryDialog>}
  </>;
}

function LanguageForm({ api, desk, volume, page, options, active, selected, locate, preview, close, disabled, direct }: Props & {close():void}) {
  const {data, error, retry} = useResource<Options>(api, translationPath, active);
  const [plan, update] = useState<LanguagePlan>(volume.language?.language ?? {});
  const [stage, choose] = useState<LanguageStage>('translate');
  const [single, setSingle] = useState(true);
  const [oneItem, chooseItem] = useState(false);
  const [ocr, engine] = useState<Recognition>(plan.ocr_api ? 'vision' : options.preferences.ocr === 'auto'
    ? desk.caps?.stages.hayai?.status === 'ready' ? 'hayai' : 'rapidocr' : options.preferences.ocr);
  const [budget, setBudget] = useState(options.preferences.maxCalls || Math.min(100000,Math.max(20,volume.pages.length*8)));
  const [approve, consent] = useState(false);
  const [visual, setVisual] = useState(false);
  const [imageOK, allow] = useState(false);
  const [review, setReview] = useState(false);
  const [results, inspect] = useState(!!desk.detail?.options?.language && desk.detail?.options?.language?.stage!=='run');
  if (error) return <Feedback message={error} retry={retry} />;
  if (!data) return <QuietLoading label={m('runtime.check')} />;
  const { preferences } = options;
  const recognized = new Set(volume.language?.recognized);
  const pages = single ? [page] : volume.pages;
  const ready = pages.filter(p => p.script || recognized.has(p.id) || p.text_presence === 'none_confirmed').length;
  const usesOCR = ['run','ocr','bilingual'].includes(stage);
  const mode = stage === 'bilingual' ? 'vision' : usesOCR ? ocr : 'rapidocr';
  const imageEdit=!!direct && stage==='run';
  const images = imageEdit || ['vision','cloud_ocr'].includes(mode);
  const renders = ['run','render','bilingual'].includes(stage);
  const autoReview = ['run','translate','bilingual'].includes(stage) && review;
  const proof = renders && visual;
  const usesText = ['run','translate','extract','compare','fix'].includes(stage);
  const remote = images || proof || usesText || stage === 'review';
  const scope = single && selected && ['translate','compare','review','fix'].includes(stage);
  const rules = plan.rules_profile ?? data.rules_profile ?? '';
  const valid = (key?: string) => !!key && data.presets?.some(p => p.id === key);
  const missing = (imageEdit && desk.caps?.stages.render.status!=='ready') || (images && !valid(plan.ocr_api)) || (proof && !valid(plan.visual_api)) ||
    ((autoReview || stage === 'review') && !valid(plan.review_api)) ||
    (usesText && !(plan.text_api ? valid(plan.text_api) : data.text_model));
  const blocked = disabled || desk.busy || missing || !active || desk.detail?.status === 'outcome_unknown' ||
    (remote && !approve) || ((images || proof) && !imageOK) || !Number.isInteger(budget) || budget < 1 || budget > 100000 ||
    !Number.isInteger(options.volumeIndex) || options.volumeIndex < 1 || options.volumeIndex > 1000000;

  function preset(slot: RoleSlot) {
    const key = (slot + '_api') as 'text_api'|'ocr_api'|'visual_api'|'review_api';
    const choices = data?.presets?.filter(p => !['ocr','visual'].includes(slot) || data.choices.some(c => c.id === p.id));
    return <label>{m('lang.' + slot + 'Api')}
      <select value={plan[key] || ''} onChange={e => update({...plan,[key]:e.target.value || undefined})}>
        <option value="">{slot === 'text' ? m('lang.inherit') + ' · ' + (data?.text_model || '—') : m('lang.choose')}</option>
        {choices?.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
      </select>
    </label>;
  }

  async function start() {
    if (blocked || !data) return;
    const language: LanguagePlan = {
      ...plan,stage, rules_profile: rules || undefined,auto_review:autoReview,
      affected:scope && oneItem ? [selected.item_id] : undefined, refresh_ocr:stage === 'ocr' && !!plan.refresh_ocr,
      ocr_api:images ? plan.ocr_api : undefined, visual_api:proof ? plan.visual_api : undefined,
      text_api:plan.text_api || data.text_api, glossary:plan.glossary ?? data.glossary,
    };
    const ok=await desk.perform(async () => {
      if (imageEdit) {
        await desk.worker.direct(volume,single?page:undefined,budget,options.volumeIndex,language,data.revision);
        return;
      }
      await desk.worker.run(volume,'run',budget,options.volumeIndex,single ? page.id : undefined,{
        language,translate:remote,allowImages:images || proof,revision:remote ? data.revision : undefined,
        ocr:mode, direction:preferences.direction,lettering:preferences.lettering,autoRepair:preferences.autoRepair,
        workflow:renders ? 'smart' : 'manual',visualCheck:proof,
      });
    });
    if (ok) close();
  }

  return <div className="mg-language">
    <div className="mg-row">
      <button className="mg-tool" aria-pressed={!results} onClick={()=>inspect(false)}>{m('lang.configure')}</button>
      <button className="mg-tool" aria-pressed={results} onClick={()=>inspect(true)}>{m('lang.results')}</button>
      <span className="mg-spacer"/><small>{volume.project.name} · {m('lang.cached',{n:ready,total:pages.length})}</small>
    </div>
    {results ? <LanguageResults api={api} desk={desk} volume={volume} page={page} rules={rules} volumeIndex={options.volumeIndex}
      locate={(p,id)=>{locate(p,id);close();}} preview={(p,items)=>{preview(p,items);close();}} /> :
    <form className="mg-form" onChange={e => {
      if (!(e.target instanceof HTMLInputElement && e.target.name === 'consent')) { consent(false); allow(false); }
    }} onSubmit={e=>{ e.preventDefault(); void start(); }}>
      <div className="mg-language-grid">
        <label>{m('lang.stage')}<select value={stage} onChange={e=>choose(e.target.value as LanguageStage)}>
          {languageStages.map(id=><option key={id} value={id}>{m('lang.stage.'+id)}</option>)}</select></label>
        <label>{m('lang.scope')}<select value={single?'page':'all'} onChange={e=>setSingle(e.target.value==='page')}>
          <option value="page">{m('page',{n:volume.pages.indexOf(page)+1})}</option>
          <option value="all">{m('studio.all')} · {volume.pages.length}</option></select></label>
        {usesOCR && !imageEdit && stage!=='bilingual' && <label>{m('traditional.ocr')}<select value={ocr} onChange={e=>engine(e.target.value as Recognition)}>
          {['rapidocr','hayai','cloud_ocr','vision'].map(id=><option key={id} value={id}>{m('traditional.'+id)}</option>)}</select></label>}
        {images && preset('ocr')}
        {usesText && preset('text')}
        {(autoReview || stage==='review') && preset('review')}
        {proof && preset('visual')}
        <label>{m('lang.rules')}<select value={rules} onChange={e=>update({...plan,rules_profile:e.target.value})}>
          {data.rules_profiles?.map(p=><option key={p} value={p}>{p}</option>)}</select></label>
        <label>{m('volume')}<input type="number" min={1} max={1000000} value={options.volumeIndex||''}
          onChange={e=>options.setVolumeIndex(+e.target.value)}/></label>
        <label>{m('lang.series')}<input value={plan.series||''} maxLength={200} placeholder={m('lang.private')}
          onChange={e=>update({...plan,series:e.target.value || undefined})}/></label>
        {remote && <label>{m('maxCalls')}<input type="number" min={1} max={100000} value={budget||''} onChange={e=>setBudget(+e.target.value)}/></label>}
      </div>
      <div className="mg-language-checks">
        {scope && <label><input type="checkbox" checked={oneItem} onChange={e=>chooseItem(e.target.checked)}/>{m('lang.item')}</label>}
        {stage==='ocr' && <label><input type="checkbox" checked={!!plan.refresh_ocr} onChange={e=>update({...plan,refresh_ocr:e.target.checked})}/>{m('lang.refresh')}</label>}
        <label><input type="checkbox" checked={plan.glossary ?? !!data.glossary} onChange={e=>update({...plan,glossary:e.target.checked})}/>{m('lang.terms')}</label>
        <label><input type="checkbox" checked={plan.consistency ?? true} onChange={e=>update({...plan,consistency:e.target.checked})}/>{m('lang.memory')}</label>
        {plan.consistency!==false && usesText && <label><input type="checkbox" checked={plan.rag ?? !!data.rag} onChange={e=>update({...plan,rag:e.target.checked})}/>RAG</label>}
        {plan.consistency!==false && usesText && <label><input type="checkbox" checked={plan.tools ?? !!data.consistency} onChange={e=>update({...plan,tools:e.target.checked})}/>{m('lang.tools')}</label>}
        {['run','translate','bilingual'].includes(stage) && <label><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/>{m('lang.autoReview')}</label>}
        {renders && <label><input type="checkbox" checked={visual} onChange={e=>setVisual(e.target.checked)}/>{m('lang.visual')}</label>}
      </div>
      {imageEdit && <p className="mg-warning">{m('submitNotice')} · {desk.caps?.stages.render.status==='ready'?m('direct.title'):m('configureHint')}</p>}
      <p className="mg-note">{m('lang.hint.'+stage)}</p>
      {plan.series && <p className="mg-warning">{m('lang.seriesHint')}</p>}
      {remote && <details><summary>{m('lang.prices')}</summary><div className="mg-language-grid">
        {(['ocr','text','review','visual','edit'] as const).map(role=><label key={role}>{m('lang.'+role+'Api')}
          <input type="number" min={0} max={1000000} step="any" value={plan.cost_per_call?.[role]??''}
            onChange={e=>update({...plan,cost_per_call:{...plan.cost_per_call,[role]:e.target.value===''?undefined:+e.target.value}})}/></label>)}
      </div></details>}
      {(images || proof) && <label className="mg-consent"><input name="consent" type="checkbox" checked={imageOK} onChange={e=>allow(e.target.checked)}/>{m('lang.images')}</label>}
      {remote && <label className="mg-consent"><input name="consent" type="checkbox" checked={approve} onChange={e=>consent(e.target.checked)}/>{m('lang.consent')}</label>}
      {desk.error && <Feedback message={desk.error}/>}
      <button type="submit" className="primary-button" disabled={!!blocked}><Play size={15}/>{m('lang.stage.'+stage)}</button>
    </form>}
  </div>;
}
