import { useRef, useState } from 'react';
import { ApiClient, errorMessage } from '../api/client';
import { useResource } from '../api/useResource';
import { t } from '../i18n';
import { Feedback, Loading } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { useNotify } from './Notifications';

type Action = 'create' | 'rename' | 'delete' | 'switch';

export function ProfileManagement({ api, profile, active, onChange, onClose }: {
  api: ApiClient; profile: string; active: boolean; onChange: () => void; onClose: () => void;
}) {
  const profiles = useResource<string[]>(api, '/profiles', active);
  const notify = useNotify();
  const request = useRef(false);
  const [selected, setSelected] = useState(profile);
  const [action, setAction] = useState<Action>();
  const [name, setName] = useState('');
  const [base, setBase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const validSelection = !!profiles.data?.includes(selected);
  const ready = !busy && !profiles.loading && !profiles.error;
  const newName = name.trim();
  const validName = !!newName && !/[<>:"/\\|?*\u0000-\u001f]/.test(newName) && !/^[.']|[.']$/.test(newName)
    && newName !== 'None' && !profiles.data?.includes(newName);
  const validAction = !!action && (action === 'create' || validSelection)
    && ((action !== 'create' && action !== 'rename') || validName)
    && ((action !== 'delete' && action !== 'switch') || selected !== profile)
    && (action !== 'delete' || (profiles.data?.length ?? 0) > 1);
  const choose = (next?: Action) => {
    setAction(next);
    setName('');
    setError('');
    setBase(validSelection ? selected : '');
  };

  const save = async () => {
    if (request.current || !ready || !action || !validAction) return;
    const body = action === 'create' ? { name: newName, ...(base ? { base } : {}) }
      : action === 'rename' ? { old_name: selected, new_name: newName } : { profile: selected };
    request.current = true;
    setBusy(true);
    setError('');
    try {
      await api.request(`/profiles/${action}`, { method: 'POST', body });
      notify(t(`gui.management.profiles.done.${action}`, { name: action === 'create' || action === 'rename' ? newName : selected }));
      onChange();
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
      profiles.retry();
      onChange();
    } finally {
      request.current = false;
      setBusy(false);
    }
  };

  return <GlossaryDialog active={active} title={t('menu_profiles')} busy={busy} onClose={onClose}>
    <p className="muted">{t('gui.settings.profileName', { name: profile })}</p>
    {profiles.error && <Feedback message={profiles.error} retry={profiles.retry} />}
    {profiles.loading && !profiles.data && <Loading />}
    {profiles.data && <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="field"><label htmlFor="manage-profile-select">{t('gui.workspace.profile')}</label>
        <select id="manage-profile-select" value={validSelection ? selected : ''} disabled={!ready} onChange={(event) => { setSelected(event.target.value); choose(); }}>
          {!validSelection && <option value="">{t('gui.management.profiles.choose')}</option>}
          {profiles.data.map((item) => <option key={item} value={item}>{item}</option>)}
        </select></div>
      <div className="settings-tool-actions">
        <button type="button" className="secondary-button" disabled={!ready} onClick={() => choose('create')}>{t('gui.management.profiles.create')}</button>
        <button type="button" className="secondary-button" disabled={!ready || !validSelection} onClick={() => choose('rename')}>{t('gui.management.profiles.rename')}</button>
        <button type="button" className="secondary-button" disabled={!ready || !validSelection || selected === profile} onClick={() => choose('switch')}>{t('gui.management.profiles.switch')}</button>
        <button type="button" className="text-button" disabled={!ready || !validSelection || selected === profile || profiles.data.length <= 1} onClick={() => choose('delete')}>{t('gui.management.delete')}</button>
      </div>
      {(action === 'create' || action === 'rename') && <div className="field"><label htmlFor="manage-profile-name">{t('gui.glossary.profileName')}</label>
        <input id="manage-profile-name" value={name} maxLength={100} required disabled={busy} onChange={(event) => setName(event.target.value)} />
        {!!name && !validName && <span className="field-error">{t('gui.management.profiles.invalidName')}</span>}</div>}
      {action === 'create' && <div className="field"><label htmlFor="manage-profile-base">{t('gui.management.profiles.base')}</label>
        <select id="manage-profile-base" value={base} disabled={busy} onChange={(event) => setBase(event.target.value)}>
          <option value="">{t('gui.workspace.currentProfile')}</option>
          {profiles.data.map((item) => <option key={item} value={item}>{item}</option>)}
        </select></div>}
      {(action === 'delete' || action === 'switch') && <p>{t(`gui.management.profiles.confirm.${action}`, { name: selected })}</p>}
      {error && <Feedback message={error} />}
      {action && <footer className="form-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => choose()}>{t('gui.common.cancel')}</button>
        <button type="submit" className="primary-button" disabled={!ready || !validAction}>{t('gui.management.confirm')}</button>
      </footer>}
    </form>}
  </GlossaryDialog>;
}
