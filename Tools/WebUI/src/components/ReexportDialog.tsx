import { useEffect, useRef, useState } from 'react';
import { Check, Download, LoaderCircle, RotateCw } from 'lucide-react';
import { ApiClient, errorMessage } from '../api/client';
import { useJob } from '../api/useJob';
import { useResource } from '../api/useResource';
import type { ExecutionRecord } from '../api/taskRecords';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { PathField } from './PathField';
import { useNotify } from './Notifications';
import type { TaskReference } from './TaskRecordActions';
import type { CacheVariant } from '../api/cacheEditor';

interface Plan { output_path: string; destination_path: string; cache_revision: string; config_revision: string; cache_variant?: CacheVariant; available_variants?: CacheVariant[] }
interface ExportResult { output_path: string; files?: string[] }

export function ReexportDialog({ api, reference, record, disabled, active, onClose, initialVariant }: { api: ApiClient; reference?: TaskReference; record?: ExecutionRecord; disabled: boolean; active: boolean; onClose: () => void; initialVariant?: CacheVariant }) {
  const [input, setInput] = useState(reference?.inputPath || '');
  const [output, setOutput] = useState(reference?.outputPath || record?.output_path || '');
  const [profile, setProfile] = useState(reference?.profile || record?.profile || '');
  const [rulesProfile, setRulesProfile] = useState(record?.rules_profile || reference?.rulesProfile || '');
  const [variant, setVariant] = useState<CacheVariant | ''>(initialVariant || (reference?.inputPath ? 'main' : ''));
  const [variants, setVariants] = useState<CacheVariant[]>();
  const [format, setFormat] = useState('');
  const [strict, setStrict] = useState(true);
  const [plan, setPlan] = useState<Plan>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const profiles = useResource<string[]>(api, '/profiles', active);
  const rules = useResource<string[]>(api, '/rules_profiles', active);
  const job = useJob<ExportResult>(api, reference?.taskId || reference?.inputPath || 'export', active,
    { diagnostic: { taskId: reference?.taskId || record?.task_id, stage: 'export', blocking: true } });
  const notify = useNotify();
  const busy = loading || job.busy;
  const fieldDisabled = disabled || busy || !!job.result;
  const reset = () => { setPlan(undefined); setError(''); };
  const updateSelection = () => { reset(); setVariants(undefined); setVariant(''); };
  const preview = async () => {
    if (fieldDisabled || !input.trim()) return;
    const controller = new AbortController(); request.current = controller; setLoading(true); setError('');
    try {
      const result = await api.request<Plan>('/task-records/export-preview', { method: 'POST', signal: controller.signal,
        diagnostic: { taskId: reference?.taskId || record?.task_id, stage: 'export-preview', blocking: true },
        body: { input_path: input.trim(), output_path: output.trim() || undefined,
          profile: profile || undefined, rules_profile: rulesProfile || undefined, cache_variant: variant || null },
      });
      setPlan(result);
      setVariants(result.available_variants);
      if (result.cache_variant) setVariant(result.cache_variant);
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { request.current = null; setLoading(false); }
  };
  const exportFile = async () => {
    if (!plan || busy || disabled) return;
    const result = await job.start('/task-records/export', { input_path: input.trim(), output_path: plan.output_path,
      profile: profile || undefined, rules_profile: rulesProfile || undefined,
      cache_variant: plan.cache_variant || variant || 'main', destination_path: plan.destination_path, expected_cache_revision: plan.cache_revision,
      expected_config_revision: plan.config_revision, strict_export: strict, export_format: format || undefined, confirmed: true });
    if (result) notify(t('gui.records.exported'));
  };
  const jobId = job.getJobId();
  return <GlossaryDialog active={active} busy={busy} wide title={t(reference ? 'gui.records.reexport' : 'gui.export.only')} onClose={() => { request.current?.abort(); onClose(); }}>
    <p className="glossary-dialog-copy muted">{t('gui.records.exportHint')}</p>
    <form onSubmit={(event) => { event.preventDefault(); void (plan ? exportFile() : preview()); }}>
      <div className="field"><label htmlFor={reference?.inputPath ? undefined : 'reexport-input'}>{t('gui.records.input')}</label>
        {reference?.inputPath ? <p className="path-value">{input}</p> : <PathField api={api} id="reexport-input" value={input} label={t('gui.records.input')} mode="any" disabled={fieldDisabled} onChange={(value) => { setInput(value); updateSelection(); }} />}</div>
      <div className="field"><label htmlFor="reexport-output">{t('gui.records.cacheDirectory')}</label><PathField api={api} id="reexport-output" value={output} label={t('gui.records.cacheDirectory')} mode="any" disabled={fieldDisabled} onChange={(value) => { setOutput(value); updateSelection(); }} /></div>
      <div className="reexport-fields"><div className="field"><label htmlFor="reexport-profile">{t('gui.workspace.profile')}</label><select id="reexport-profile" value={profile} disabled={fieldDisabled} onChange={(event) => { setProfile(event.target.value); updateSelection(); }}><option value="">{t('gui.workspace.currentProfile')}</option>{profile && !profiles.data?.includes(profile) && <option value={profile}>{profile}</option>}{profiles.data?.map((name) => <option value={name} key={name}>{name.replace(/\.json$/, '')}</option>)}</select></div>
        <div className="field"><label htmlFor="reexport-variant">{t('gui.records.cacheVariant')}</label><select id="reexport-variant" value={variant} disabled={fieldDisabled} onChange={(event) => { setVariant(event.target.value as CacheVariant | ''); reset(); }}>
          <option value="">{t('gui.export.detect')}</option><option value="main" disabled={!!variants && !variants.includes('main')}>{t('gui.records.mainCache')}</option><option value="proofread" disabled={!!variants && !variants.includes('proofread')}>{t('gui.records.proofreadCache')}</option></select></div></div>
      <div className="field"><label htmlFor="reexport-rules">{t('gui.workspace.rulesProfile')}</label><select id="reexport-rules" value={rulesProfile} disabled={fieldDisabled}
        onChange={(event) => { setRulesProfile(event.target.value); updateSelection(); }}>
        <option value="">{t('gui.common.inherit')}</option><option value="None">{t('gui.workspace.noRules')}</option>
        {rulesProfile && rulesProfile !== 'None' && !rules.data?.includes(rulesProfile) && <option value={rulesProfile}>{rulesProfile.replace(/\.json$/, '')}</option>}
        {rules.data?.filter((name) => name !== 'None').map((name) => <option key={name} value={name}>{name.replace(/\.json$/, '')}</option>)}</select></div>
      <details className="reexport-options"><summary>{t('gui.providers.advanced')}</summary><div className="field"><label htmlFor="reexport-format">{t('gui.records.format')}</label><select id="reexport-format" value={format} disabled={fieldDisabled} onChange={(event) => { setFormat(event.target.value); reset(); }}><option value="">{t('gui.records.originalFormat')}</option>{['epub', 'mobi', 'azw3', 'fb2', 'pdf', 'txt', 'docx', 'htmlz', 'kepub'].map((item) => <option key={item} value={item}>{item.toUpperCase()}</option>)}</select></div><label className="glossary-checkbox"><input type="checkbox" checked={strict} disabled={fieldDisabled} onChange={(event) => { setStrict(event.target.checked); reset(); }} />{t('gui.records.strict')}</label></details>
      {plan && <div className="reexport-plan"><strong>{t('gui.records.destination')}</strong><code>{plan.destination_path}</code><p className="muted">{t('gui.records.newDirectory')}</p></div>}
      {(error || job.error || profiles.error || rules.error) && <Feedback message={error || job.error || profiles.error || rules.error!} />}
      {job.result && <div className="reexport-plan" role="status"><strong><Check size={16} />{t('gui.records.exported')}</strong><code>{job.result.output_path}</code></div>}
      {jobId && !!job.result?.files?.length && <ul className="export-artifacts" aria-label={t('gui.export.download')}>
        {job.result.files.map((path) => <li key={path}><a className="text-button" download={path.split('/').at(-1)}
          href={`/api/task-records/exports/${encodeURIComponent(jobId)}/file?${new URLSearchParams({ path })}`}><Download size={15} />{path}</a></li>)}
      </ul>}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{t('gui.common.close')}</button><button type="submit" className="primary-button" disabled={fieldDisabled || !input.trim()}>{busy ? <LoaderCircle size={16} className="spin" /> : <RotateCw size={16} />}{t(plan ? 'gui.records.confirmExport' : 'gui.records.previewExport')}</button></footer>
    </form>
  </GlossaryDialog>;
}
