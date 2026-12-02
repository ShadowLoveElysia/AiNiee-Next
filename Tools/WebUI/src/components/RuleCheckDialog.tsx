import { useState } from 'react';
import type { ApiClient } from '../api/client';
import type { RulePreview } from '../api/glossaryContracts';
import { useResource } from '../api/useResource';
import { translateSetting } from '../appearance/settingLabels';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';

export function RuleCheckDialog({ api, active, name, validate, onClose }: {
  api: ApiClient; active: boolean; name: string;
  validate: (profile?: string, volume?: number) => Promise<RulePreview | undefined>;
  onClose: () => void;
}) {
  const profiles = useResource<string[]>(api, '/profiles', active);
  const [profile, setProfile] = useState('');
  const [volume, setVolume] = useState('');
  const [result, setResult] = useState<RulePreview>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const actualVolume = volume.trim() ? Number(volume) : undefined;
  const invalid = actualVolume !== undefined && (!Number.isSafeInteger(actualVolume) || actualVolume < 0);
  const reset = () => { setResult(undefined); setFailed(false); };
  const check = async () => {
    if (busy || invalid) return;
    setBusy(true); reset();
    try {
      const reviewed = await validate(profile, actualVolume);
      setResult(reviewed); setFailed(!reviewed);
    } finally { setBusy(false); }
  };
  return <GlossaryDialog title={t('gui.review.rulesCheck')} active={active} busy={busy} onClose={onClose} wide>
    <form onSubmit={(event) => { event.preventDefault(); void check(); }}>
      <div className="field"><label htmlFor="rule-check-profile">{t('gui.workspace.profile')}</label>
        <select id="rule-check-profile" value={profile} disabled={busy} onChange={(event) => { setProfile(event.target.value); reset(); }}>
          <option value="">{t('gui.workspace.currentProfile')}</option>
          {profiles.data?.map((item) => <option key={item} value={item}>{item.replace(/\.json$/, '')}</option>)}
        </select></div>
      <div className="field"><label htmlFor="rule-check-volume">{t('gui.review.volume')}</label>
        <input type="number" min={0} step={1} id="rule-check-volume" value={volume} disabled={busy}
          onChange={(event) => { setVolume(event.target.value); reset(); }} /></div>
      <p className="field-hint">{t('gui.review.rulesSource', { name: name.replace(/\.json$/, '') })}</p>
      {profiles.error && <Feedback message={profiles.error} retry={profiles.retry} />}
      {failed && <Feedback message={t('gui.review.checkFailed')} />}
      {result && <>
        <dl className="task-setting-details">{(result.summaries || []).map((row) =>
          <div key={row.switch_key}><dt>{translateSetting(row.label, row.switch_key)}</dt>
            <dd>{t(row.effective_enabled ? 'gui.review.effective' : 'gui.review.ineffective', { count: row.count })}</dd></div>)}</dl>
        {result.issues.length ? <ul>{result.issues.map((issue, index) => <li key={index}>{issue.level} · {issue.message}</li>)}</ul>
          : <p role="status">{t('gui.review.noIssues')}</p>}
      </>}
      <footer className="form-footer"><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>{t('gui.common.close')}</button>
        <button type="submit" className="primary-button" disabled={busy || invalid}>{t('gui.review.rulesCheck')}</button></footer>
    </form>
  </GlossaryDialog>;
}
