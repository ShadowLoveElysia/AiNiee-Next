import { useState } from 'react';
import { Feedback, QuietLoading } from '../../components/Feedback';
import type { ApiClient } from '../../api/client';
import { useGlossary } from '../../api/useGlossary';
import type { ImportPreview } from '../../api/glossaryContracts';
import { useResource } from '../../api/useResource';
import { m, mangaMessage, projectPath, type Item, type JobDetail, type Page, type Volume } from './api';
import type { Desk } from './useManga';
import { PreflightResult } from './OCRPreflight';

interface Props {
  api: ApiClient; desk: Desk; volume: Volume; page: Page; rules:string; volumeIndex:number;
  locate(page:Page,id?:string,review?:boolean):void; preview(page:Page,items:Item[]):void;
}

function Terms({api,job,rules,volumeIndex}:{api:ApiClient;job:JobDetail;rules:string;volumeIndex:number}) {
  const glossary=useGlossary(api,true,false,rules);
  const [confirmed,confirm]=useState<ImportPreview>();
  const [excluded,exclude]=useState<Set<string>>(new Set());
  const rows=Object.values(job.results);
  const terms=Array.from(new Map(rows.flatMap(row=>row.terms??[]).map(t=>[JSON.stringify([t.src,t.dst]),t])).values());
  const actors=rows.flatMap(row=>row.characters??[]);
  const selected=terms.filter((_,i)=>!excluded.has('t'+i));
  const people=actors.filter((_,i)=>!excluded.has('c'+i));
  function check(id:string,text:string){
    return <label key={id}><input type="checkbox" disabled={glossary.busy} checked={!excluded.has(id)} onChange={()=>{
      const next=new Set(excluded);
      if(next.has(id)) next.delete(id);else next.add(id);
      exclude(next);confirm(undefined);
    }}/>{text}</label>;
  }
  return <section>
    <strong>{m('lang.rules')} · {rules} · {m('volume')} {volumeIndex}</strong>
    <div className="mg-language-terms">
      {terms.map((t,i)=>check('t'+i,t.src+' → '+t.dst+' · '+t.info))}
      {actors.map((c,i)=>check('c'+i,JSON.stringify(c)))}
    </div>
    {!!glossary.error && <Feedback message={glossary.error}/>}
    {confirmed ? <div className="mg-row">
      <small>{Object.entries(confirmed.summary).map(([key,n])=>key+' '+n).join(' · ')}</small>
      <button className="primary-button" disabled={glossary.busy} onClick={async()=>{
        if(await glossary.applyImport(confirmed)) confirm(undefined);
      }}>{m('lang.merge')}</button>
      <button className="mg-tool" onClick={()=>confirm(undefined)}>{m('cancel')}</button>
    </div> : <div className="mg-row">
      <button className="secondary-button" disabled={glossary.busy||glossary.readonly||!glossary.snapshot||glossary.selected!==rules||
          (!selected.length&&!people.length)||rules==='None'} onClick={async()=>{
        const result=await glossary.importPreview({prompt_dictionary_data:selected,characterization_data:people},'merge',false,
          {enabled:true,new:true,replace:false,source_label:'Manga',source_volume:volumeIndex});
        confirm(result);
      }}>{m('lang.previewMerge')}</button>
      {glossary.canUndo && <button className="mg-tool" onClick={()=>void glossary.undo()}>{m('lang.undo')}</button>}
    </div>}
  </section>;
}

export function LanguageResults({api,desk,volume,page,rules,volumeIndex,locate,preview}:Props) {
  const [id,select]=useState(desk.detail?.id||'');
  const [changes,choose]=useState<Record<string,boolean>>({});
  const path=projectPath(volume.project.id);
  const {data:job,error,retry}=useResource<JobDetail>(api,path+'/jobs/'+encodeURIComponent(id),!!id);
  const localReview = desk.caps?.stages.ocr_review?.status === 'ready';
  const origin=!localReview && job?.id===id && job.options?.language?.stage==='ocr' && job.results[page.id]?.state==='recognized'
    ? path+'/jobs/'+encodeURIComponent(id)+'/original/'+encodeURIComponent(page.id)
    : path+'/pages/'+encodeURIComponent(page.id)+'/transcript';
  const original=useResource<{items:Omit<Item,'target_text'|'locked'>[]}|null>(api,origin,true);
  const busy=desk.busy||desk.detail?.status==='running';
  return <>
    <details className="mg-language-original">
      <summary>{m('lang.source')} · {m('page',{n:volume.pages.indexOf(page)+1})}</summary>
      {original.error && <Feedback message={original.error} retry={original.retry}/>}
      {!original.loading && original.data?.items.map(item=><p key={item.item_id}>{item.reading_order} · {item.source_text}
        {job?.id === id && job.results[page.id]?.uncertain?.includes(item.item_id) &&
          !volume.language?.ocr_resolved?.[page.id]?.includes(item.item_id) && <small className="mg-warning"> · {m('lang.uncertain')}</small>}</p>)}
      {!original.data?.items.length && <p>{m('lang.missing')}</p>}
      {!original.loading&&!page.script&&!!original.data?.items.length&&<button className="mg-tool" disabled={busy} onClick={()=>
        preview(page,original.data!.items.map(item=>({...item,target_text:'',locked:false})))}>{m('traditional.preview')}</button>}
    </details>
    <select value={id} aria-label={m('lang.results')} onChange={e=>{select(e.target.value);choose({});}}>
      {volume.tasks.map(t=><option key={t.id} value={t.id}>{t.updated_at ? new Date(t.updated_at).toLocaleString() : ''} · {t.stage} · {t.status} · {t.id.slice(-6)}</option>)}
    </select>
    {error && <Feedback message={error} retry={retry}/>}
    {desk.error && <Feedback message={desk.error}/>}
    {id && !error && (!job || job.id!==id) && <QuietLoading label={m('lang.results')}/>}
    {job && job.id===id && <>
      <div className="mg-row">
        <strong>{m('lang.stage.'+(job.options?.language?.stage??'run'))}</strong>
        <span>{m('volume')} {job.options?.volume_index}</span>
        {Object.entries(job.usage??{}).map(([role,data])=><small key={role}>
          {m('lang.'+role+'Api')} · {data.calls} × · {data.seconds.toFixed(1)} s
          {!!(data.input_tokens || data.output_tokens) && ' · ↑' + data.input_tokens + ' ↓' + data.output_tokens}
          {data.estimated!=null && ' · ≈ '+data.estimated}
        </small>)}
      </div>
      {job.options?.language?.stage==='extract' && <Terms key={job.id+rules+volumeIndex}
        api={api} job={job} rules={rules} volumeIndex={job.options.volume_index??volumeIndex}/>}
      {volume.pages.map((p,i)=>{
        const row=job.results[p.id];
        if (!row) return null;
        const resolved = volume.language?.ocr_resolved?.[p.id];
        const pending = row.uncertain?.filter(key => !resolved?.includes(key));
        const proposal=row.proposal;
        const delta=proposal?.items.filter(it=>!it.locked && it.target_text!==p.script?.items.find(a=>a.item_id===it.item_id)?.target_text)??[];
        const picked=delta.filter(it=>changes[p.id+':'+it.item_id]!==false);
        return <section className="mg-language-result" key={p.id}>
          <div className="mg-row">
            <button className="mg-tool" onClick={()=>locate(p)}>{m('page',{n:i+1})}</button>
            <span>{row.state} · {m('lang.hits',{n:row.hits?.length??0})}</span>
            {row.issues?.filter(k=>k!=='uncertain_ocr'||!row.uncertain?.length||pending?.length)
              .map(k=><small className="mg-warning" key={k}>{mangaMessage(k,k)}</small>)}
          </div>
          {row.ocr_preflight && <PreflightResult report={row.ocr_preflight}/>}
          {row.ocr_counts && <small>{m('lang.ocrCounts', {
            primary: row.ocr_counts.primary_blocks ?? 0, lines: row.ocr_counts.v6_lines ?? 0,
            added: row.ocr_counts.supplement_kept ?? 0, sfx: row.ocr_counts.sfx_kept ?? 0,
            retries: row.ocr_counts.recrops ?? 0,
          })}</small>}
          {!!row.ocr_counts?.charspot_reads && <small>{m('charspot.counts', {
            reads: row.ocr_counts.charspot_reads, conflicts: row.ocr_counts.charspot_conflicts ?? 0,
            empty: row.ocr_counts.charspot_empty ?? 0,
          })}</small>}
          {!!row.ocr_counts?.review_candidates && <small>{m('ocrReview.counts', {
            total: row.ocr_counts.review_candidates, selected: row.ocr_counts.review_selected ?? 0,
            requests: row.ocr_counts.review_requests ?? 0, retries: row.ocr_counts.review_retries ?? 0,
          })}</small>}
          {!!row.hits?.length && <details><summary>{m('lang.terms')}</summary>
            {row.hits.map((hit,n)=><button className="mg-tool" key={n} onClick={()=>locate(p,hit.item_id)}>{hit.src} → {hit.dst} · {hit.info}</button>)}
          </details>}
          {row.conflicts?.map((hit,n)=><button type="button" className="mg-tool mg-warning" key={n} onClick={()=>locate(p,hit.item_id)}>
            {hit.src} → {hit.dst} · {p.script?.items.find(it=>it.item_id===hit.item_id)?.target_text} {hit.locked?'🔒':''}
          </button>)}
          {!!pending?.length && localReview && (!p.script || pending.some(id => !p.script?.items.some(item => item.item_id === id))) &&
            <button type="button" className="mg-tool" disabled={busy || p.text_presence === 'none_confirmed'}
              onClick={() => locate(p,pending[0],true)}>{m('ocrReview.open')}</button>}
          {pending?.map(key=>{
            const current=p.script?.items.find(it=>it.item_id===key);
            return current && <button key={key} className="mg-tool" disabled={busy}
              onClick={()=>locate(p,key,!!row.ocr_counts?.review_candidates)}>{m('lang.uncertain')} · {current.reading_order}</button>;
          })}
          {delta.map(it=>{
            const key=p.id+':'+it.item_id;
            return <label className="mg-language-pair" key={key}>
              <input type="checkbox" checked={changes[key]!==false} onChange={e=>choose({...changes,[key]:e.target.checked})}/>
              <span>{it.source_text}</span><span>{p.script?.items.find(a=>a.item_id===it.item_id)?.target_text}</span>
              <strong>{it.target_text}</strong>
            </label>;
          })}
          {proposal && !!delta.length && <button className="secondary-button" disabled={busy||!picked.length||row.revision!==p.revision}
            onClick={()=>void desk.perform(async()=>{await desk.worker.apply(volume,job,p,picked.map(it=>it.item_id));})}>
            {m(row.revision===p.revision?'lang.adopt':'error.EDIT_CONFLICT',{n:picked.length})}</button>}
        </section>;
      })}
    </>}
  </>;
}
