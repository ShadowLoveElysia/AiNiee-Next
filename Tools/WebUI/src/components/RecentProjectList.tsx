import { useRef, useState } from 'react';
import { ChevronRight, Ellipsis, FileText, History, Pin } from 'lucide-react';
import { ApiClient, ApiError, errorMessage } from '../api/client';
import type { RecentProject, RecentProjects } from '../api/contracts';
import { useResource } from '../api/useResource';
import { t } from '../i18n';
import { Feedback, QuietLoading } from './Feedback';
import { fileName } from './FileImport';
import { GlossaryDialog } from './GlossaryDialog';
import { useNotify } from './Notifications';
import { TaskRecordActions } from './TaskRecordActions';

type Action = { type: 'edit' | 'remove'; path: string } | { type: 'clean' };

export function RecentProjectList({ api, id, active, selectionDisabled, disabled, profiles, rules, onSelect }: {
  api: ApiClient; id: string; active: boolean; selectionDisabled: boolean; disabled: boolean;
  profiles?: string[]; rules?: string[]; onSelect: (project: RecentProject) => void;
}) {
  const projects = useResource<RecentProjects>(api, '/system/recent-projects', active);
  const notify = useNotify();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [action, setAction] = useState<Action>();
  const [profile, setProfile] = useState('');
  const [rulesProfile, setRulesProfile] = useState('');
  const selected = action && 'path' in action ? projects.data?.projects.find((item) => item.path === action.path) : undefined;
  const locked = disabled || busy || projects.loading || !!projects.error || !projects.data?.revision;
  const canBind = profiles?.includes(profile) && rules?.includes(rulesProfile);
  const open = (next: Action) => { setError(''); setAction(next); };
  const edit = (item: RecentProject) => {
    setProfile(item.profile);
    setRulesProfile(item.rules_profile);
    open({ type: 'edit', path: item.path });
  };

  const mutate = async (successKey: string, update?: (items: RecentProject[]) => RecentProject[]) => {
    const snapshot = projects.data;
    if (locked || pending.current || !snapshot?.revision) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const body = { expected_revision: snapshot.revision };
      const next = update ? await api.request<RecentProjects>('/system/recent-projects', { method: 'PUT', body: { ...body, projects: update(snapshot.projects) } })
        : await api.request<RecentProjects>('/system/recent-projects/clean', { method: 'POST', body });
      projects.setData(next);
      setAction(undefined);
      notify(t(successKey));
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setAction(undefined);
      setError(errorMessage(failure));
      projects.retry();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return <section className="recent-section" aria-labelledby={`${id}-recent-title`}>
    <div className="recent-heading"><History size={18} /><h2 id={`${id}-recent-title`}>{t('gui.workspace.recentProjects')}</h2>
      {!!projects.data?.projects.length && <button type="button" className="text-button recent-clean" disabled={locked}
        onClick={() => open({ type: 'clean' })}>{t('option_recent_clean_missing')}</button>}
    </div>
    {projects.loading && !projects.data && <QuietLoading label={t('gui.workspace.loadingRecent')} />}
    {projects.error && <Feedback message={projects.error} retry={projects.retry} stale={!!projects.data} />}
    {error && !action && <Feedback message={error} />}
    {projects.data?.projects.length === 0 && <div className="recent-empty"><span className="empty-icon"><History size={26} strokeWidth={1.2} /></span><p>{t('gui.workspace.noRecentProjects')}</p></div>}
    <div className="recent-list">{projects.data?.projects.map((project) => <div key={project.path} className="recent-project-item">
      <button type="button" className="recent-project" onClick={() => onSelect(project)} disabled={selectionDisabled}>
        <FileText size={20} strokeWidth={1.5} /><span className="recent-info"><strong title={project.path}>{fileName(project.path)}</strong>
          <span>{project.profile.replace(/\.json$/, '')}</span></span>{project.pinned && <Pin size={13} aria-label={t('gui.workspace.pinned')} />}<ChevronRight size={15} />
      </button>
      <TaskRecordActions api={api} active={active} disabled={disabled} reference={{ inputPath: project.path, profile: project.profile, rulesProfile: project.rules_profile }} />
      <button type="button" className="icon-button" disabled={locked} title={t('gui.management.recent.manage')}
        aria-label={t('gui.management.recent.manageNamed', { name: fileName(project.path) })} onClick={() => edit(project)}><Ellipsis size={17} /></button>
    </div>)}</div>
    {action && (selected || action.type === 'clean') && <GlossaryDialog active={active} title={selected ? fileName(selected.path) : t('option_recent_clean_missing')}
      busy={busy} onClose={() => setAction(undefined)}>
      {selected && action.type === 'edit' && <>
        <div className="field"><label htmlFor={`${id}-recent-profile`}>{t('gui.workspace.profile')}</label>
          <select id={`${id}-recent-profile`} value={profile} disabled={locked} onChange={(event) => setProfile(event.target.value)}>
            {!profiles?.includes(profile) && <option value={profile} disabled>{profile}</option>}
            {profiles?.map((name) => <option key={name} value={name}>{name}</option>)}
          </select></div>
        <div className="field"><label htmlFor={`${id}-recent-rules`}>{t('gui.workspace.rulesProfile')}</label>
          <select id={`${id}-recent-rules`} value={rulesProfile} disabled={locked} onChange={(event) => setRulesProfile(event.target.value)}>
            {!rules?.includes(rulesProfile) && <option value={rulesProfile} disabled>{rulesProfile}</option>}
            {rules?.map((name) => <option key={name} value={name}>{name === 'None' ? t('gui.workspace.noRules') : name}</option>)}
          </select></div>
        <div className="settings-tool-actions">
          <button type="button" className="secondary-button" disabled={locked} onClick={() => void mutate(
            selected.pinned ? 'gui.management.recent.unpinned' : 'gui.management.recent.pinned',
            (items) => items.map((item) => item.path === selected.path ? { ...item, pinned: !item.pinned } : item),
          )}>{t(selected.pinned ? 'gui.management.recent.unpin' : 'gui.management.recent.pin')}</button>
          <button type="button" className="text-button" disabled={locked} onClick={() => open({ type: 'remove', path: selected.path })}>{t('option_recent_remove')}</button>
        </div>
        <footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={() => setAction(undefined)}>{t('gui.common.cancel')}</button>
          <button type="button" className="primary-button" disabled={locked || !canBind || (profile === selected.profile && rulesProfile === selected.rules_profile)}
            onClick={() => void mutate('gui.management.recent.bindingSaved', (items) => items.map((item) => item.path === selected.path
              ? { ...item, profile, rules_profile: rulesProfile } : item))}>{t('gui.management.recent.saveBinding')}</button></footer>
      </>}
      {action.type !== 'edit' && <><p>{t(action.type === 'clean' ? 'gui.management.recent.confirmClean' : 'gui.management.recent.confirmRemove')}</p>
        <footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={() => setAction(undefined)}>{t('gui.common.cancel')}</button>
          <button type="button" className="primary-button" disabled={locked} onClick={() => action.type === 'clean'
            ? void mutate('gui.management.recent.cleaned') : void mutate('gui.management.recent.removed', (items) => items.filter((item) => item.path !== action.path))}>{t('gui.management.confirm')}</button></footer>
      </>}
      {error && <Feedback message={error} />}
    </GlossaryDialog>}
  </section>;
}
