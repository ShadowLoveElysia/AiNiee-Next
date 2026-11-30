import { useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, RotateCw } from 'lucide-react';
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

interface Plan { output_path: string; destination_path: string; cache_revision: string; config_revision: string }

export function ReexportDialog({ api, reference, record, disabled, active, onClose }: { api: ApiClient; reference: TaskReference; record?: ExecutionRecord; disabled: boolean; active: boolean; onClose: () => void }) {
  const [output, setOutput] = useState(reference.outputPath || record?.output_path || '');
  const [profile, setProfile] = useState(reference.profile || record?.profile || '');
  const [variant, setVariant] = useState('main');
  const [format, setFormat] = useState('');
  const [strict, setStrict] = useState(true);
  const [plan, setPlan] = useState<Plan>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const profiles = useResource<string[]>(api, '/profiles', active);
  const job = useJob<{ output_path: string }>(api, reference.taskId || reference.inputPath, active);
  const notify = useNotify();
  const busy = loading || job.busy;
  const reset = () => { setPlan(undefined); setError(''); };
  const preview = async () => {
    if (busy || disabled) return;
    const controller = new AbortController(); request.current = controller; setLoading(true); setError('');
    try {
      const result = await api.request<Plan>('/task-records/export-preview', { method: 'POST', signal: controller.signal,
        body: { input_path: reference.inputPath, output_path: output || record?.output_path || undefined,
          profile: profile || undefined, rules_profile: record?.rules_profile || reference.rulesProfile || undefined, cache_variant: variant },
      });
      setPlan(result);
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { request.current = null; setLoading(false); }
  };
  const exportFile = async () => {
    if (!plan || busy || disabled) return;
    const result = await job.start('/task-records/export', { input_path: reference.inputPath, output_path: plan.output_path,
      profile: profile || undefined, rules_profile: record?.rules_profile || reference.rulesProfile || undefined,
      cache_variant: variant, destination_path: plan.destination_path, expected_cache_revision: plan.cache_revision,
      expected_config_revision: plan.config_revision, strict_export: strict, export_format: format || undefined, confirmed: true });
    if (result) notify(t('gui.records.exported'));
  };
  return <GlossaryDialog active={active} busy={busy} wide title={t('gui.records.reexport')} onClose={() => { request.current?.abort(); onClose(); }}>
    <p className="glossary-dialog-copy muted">{t('gui.records.exportHint')}</p>
    <form onSubmit={(event) => { event.preventDefault(); void (plan ? exportFile() : preview()); }}>
      <div className="field"><label>{t('gui.records.input')}</label><p className="path-value">{reference.inputPath}</p></div>
      <div className="field"><label htmlFor="reexport-output">{t('gui.records.cacheDirectory')}</label><PathField api={api} id="reexport-output" value={output} label={t('gui.records.cacheDirectory')} mode="directory" disabled={busy || disabled} onChange={(value) => { setOutput(value); reset(); }} /></div>
      <div className="reexport-fields"><div className="field"><label htmlFor="reexport-profile">{t('gui.workspace.profile')}</label><select id="reexport-profile" value={profile} disabled={busy || disabled} onChange={(event) => { setProfile(event.target.value); reset(); }}><option value="">{t('gui.workspace.currentProfile')}</option>{profile && !profiles.data?.includes(profile) && <option value={profile}>{profile}</option>}{profiles.data?.map((name) => <option value={name} key={name}>{name.replace(/\.json$/, '')}</option>)}</select></div>
        <div className="field"><label htmlFor="reexport-variant">{t('gui.records.cacheVariant')}</label><select id="reexport-variant" value={variant} disabled={busy || disabled} onChange={(event) => { setVariant(event.target.value); reset(); }}><option value="main">{t('gui.records.mainCache')}</option><option value="proofread">{t('gui.records.proofreadCache')}</option></select></div></div>
      <details className="reexport-options"><summary>{t('gui.providers.advanced')}</summary><div className="field"><label htmlFor="reexport-format">{t('gui.records.format')}</label><select id="reexport-format" value={format} disabled={busy} onChange={(event) => { setFormat(event.target.value); reset(); }}><option value="">{t('gui.records.originalFormat')}</option>{['epub', 'mobi', 'azw3', 'fb2', 'pdf', 'txt', 'docx', 'htmlz', 'kepub'].map((item) => <option key={item} value={item}>{item.toUpperCase()}</option>)}</select></div><label className="glossary-checkbox"><input type="checkbox" checked={strict} disabled={busy} onChange={(event) => { setStrict(event.target.checked); reset(); }} />{t('gui.records.strict')}</label></details>
      {plan && <div className="reexport-plan"><strong>{t('gui.records.destination')}</strong><code>{plan.destination_path}</code><p className="muted">{t('gui.records.newDirectory')}</p></div>}
      {(error || job.error || profiles.error) && <Feedback message={error || job.error || profiles.error!} />}
      {job.result && <div className="reexport-plan" role="status"><strong><Check size={16} />{t('gui.records.exported')}</strong><code>{job.result.output_path}</code></div>}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{t('gui.common.close')}</button><button type="submit" className="primary-button" disabled={busy || disabled || !!job.result}>{busy ? <LoaderCircle size={16} className="spin" /> : <RotateCw size={16} />}{t(plan ? 'gui.records.confirmExport' : 'gui.records.previewExport')}</button></footer>
    </form>
  </GlossaryDialog>;
}
