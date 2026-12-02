import { useEffect, useRef, useState } from 'react';
import { ApiClient, errorMessage } from '../api/client';
import { useJob } from '../api/useJob';
import type { PromptDocument } from '../api/usePrompts';
import { useResource } from '../api/useResource';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';

interface Preview { system_prompt: string; messages: { role: string; content: unknown }[]; prompt_fingerprint: string }
interface TestResult { content: string; input_tokens: number; output_tokens: number }
const SAMPLE_LIMIT = 4000;

export function PromptTestDialog({ api, active, profile, template, onClose }: {
  api: ApiClient; active: boolean; profile: string; template: PromptDocument; onClose: () => void;
}) {
  const rules = useResource<string[]>(api, '/rules_profiles', active);
  const [rulesProfile, setRulesProfile] = useState('');
  const [sample, setSample] = useState('');
  const [translation, setTranslation] = useState('');
  const [volume, setVolume] = useState('');
  const [pure, setPure] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const request = useRef<AbortController | null>(null);
  const job = useJob<TestResult>(api, `prompt-test:${attempt}`, active);
  useEffect(() => () => request.current?.abort(), []);
  const busy = previewing || job.busy;
  const actualVolume = volume.trim() ? Number(volume) : undefined;
  const invalid = !sample.trim() || sample.length > SAMPLE_LIMIT || translation.length > SAMPLE_LIMIT
    || (!pure && actualVolume !== undefined && (!Number.isSafeInteger(actualVolume) || actualVolume < 0));
  const payload = {
    prompt_file: template.filename, category: template.category, profile: profile || undefined,
    rules_profile: !pure && rulesProfile ? rulesProfile : undefined, volume: pure ? undefined : actualVolume, text: sample,
    translated_text: template.category === 'Polishing' ? translation : undefined, pure_prompt: pure,
  };
  const reset = () => { setPreview(undefined); setError(''); setAttempt((value) => value + 1); };
  const buildPreview = async () => {
    if (request.current || busy || invalid) return;
    const controller = new AbortController(); request.current = controller; setPreviewing(true); reset();
    try {
      const result = await api.request<Preview>('/review/prompt/preview', { method: 'POST', body: payload, signal: controller.signal });
      if (!controller.signal.aborted) setPreview(result);
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { if (request.current === controller) { request.current = null; setPreviewing(false); } }
  };
  return <GlossaryDialog title={t('gui.review.promptCheck')} active={active} wide busy={busy} onClose={onClose}>
    <form onSubmit={(event) => { event.preventDefault(); void buildPreview(); }}>
      <div className="field"><label htmlFor="prompt-check-source">{t('gui.review.sample')}</label>
        <textarea id="prompt-check-source" rows={4} maxLength={SAMPLE_LIMIT} value={sample} disabled={busy}
          onChange={(event) => { setSample(event.target.value); reset(); }} /></div>
      {template.category === 'Polishing' && <div className="field"><label htmlFor="prompt-check-translation">{t('gui.review.translationSample')}</label>
        <textarea id="prompt-check-translation" rows={4} maxLength={SAMPLE_LIMIT} value={translation} disabled={busy}
          onChange={(event) => { setTranslation(event.target.value); reset(); }} /></div>}
      <div className="reexport-fields">
        <div className="field"><label htmlFor="prompt-check-rules">{t('gui.workspace.rulesProfile')}</label>
          <select id="prompt-check-rules" value={rulesProfile} disabled={busy || pure} onChange={(event) => { setRulesProfile(event.target.value); reset(); }}>
            <option value="">{t('gui.common.inherit')}</option><option value="None">{t('gui.workspace.noRules')}</option>
            {rules.data?.filter((name) => name !== 'None').map((name) => <option key={name} value={name}>{name.replace(/\.json$/, '')}</option>)}
          </select></div>
        <div className="field"><label htmlFor="prompt-check-volume">{t('gui.review.volume')}</label>
          <input type="number" min={0} step={1} id="prompt-check-volume" value={volume} disabled={busy || pure}
            onChange={(event) => { setVolume(event.target.value); reset(); }} /></div>
      </div>
      <label className="glossary-checkbox"><input type="checkbox" checked={pure} disabled={busy}
        onChange={(event) => { setPure(event.target.checked); reset(); }} />{t('gui.review.pure')}</label>
      {rules.error && <Feedback message={rules.error} retry={rules.retry} />}
      {(error || job.error) && <Feedback message={error || job.error} />}
      {preview && <section className="prompt-check-results">
        <h3>{t('gui.review.system')}</h3><pre className="prompt-preview">{preview.system_prompt}</pre>
        {preview.messages.map(({ role, content }, index) => <div key={index}><h3>{role}</h3>
          <pre className="prompt-preview">{typeof content === 'string' ? content : JSON.stringify(content, null, 2)}</pre></div>)}
        <p className="field-hint">{t('gui.review.requestHint')}</p>
      </section>}
      {job.result && <section className="prompt-check-results" aria-live="polite"><h3>{t('gui.review.testResult')}</h3>
        <pre className="prompt-preview">{job.result.content}</pre>
        <p>{t('gui.review.tokens', { input: job.result.input_tokens, output: job.result.output_tokens })}</p></section>}
      <footer className="form-footer"><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>{t('gui.common.close')}</button>
        <button type="submit" className="secondary-button" disabled={busy || invalid}>{t('gui.review.assemble')}</button>
        {job.busy ? <button type="button" className="secondary-button" onClick={job.stop}>{t('gui.tasks.stop')}</button>
          : <button type="button" className="primary-button" disabled={busy || invalid || !preview}
            onClick={() => void job.start('/review/prompt/test', { ...payload, expected_prompt_fingerprint: preview?.prompt_fingerprint, confirmed: true })}>{t('gui.review.test')}</button>}</footer>
    </form>
  </GlossaryDialog>;
}
