import { useEffect } from 'react';
import { ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react';
import { t } from '../i18n';
import { useUpdates } from '../updates/UpdateProvider';
import { GroupedSelect } from './GroupedSelect';
import { externalUpdateLink, updateChannels, updateSources, type UpdateChannel, type UpdateSource } from '../updates/contracts';
import '../updates/updates.css';

export function AboutSettings({ active, disabled }: { active: boolean; disabled: boolean }) {
  const updates = useUpdates();
  const { about, preferences, refresh } = updates;
  useEffect(() => { if (active) void refresh(); }, [active, refresh]);
  const projectLink = externalUpdateLink(about?.project_url);
  const locked = disabled || updates.loading || updates.saving || updates.updating;
  return <section className="panel about-settings" aria-labelledby="about-heading">
    <header className="about-project">
      <img src="/logo.jpg" alt="" className="about-project-logo" />
      <div><h2 id="about-heading">{about?.project_name || 'AiNiee-Next'}</h2>
        <p className="muted">{t('gui.updates.about')}</p>
        {projectLink && <a href={projectLink} target="_blank" rel="noreferrer" className="about-project-link">{projectLink}<ExternalLink size={14} aria-hidden="true" /></a>}
      </div>
    </header>
    <section className="about-origin" aria-labelledby="about-origin-heading">
      <h3 id="about-origin-heading">{t('gui.updates.originTitle')}</h3>
      <p>{t('gui.updates.originDescription')}</p>
      <p>{t('gui.updates.originThanks')}</p>
      <a href="https://github.com/NEKOparapa/AiNiee" target="_blank" rel="noreferrer" className="about-project-link">
        {t('gui.updates.originLink')}<ExternalLink size={14} aria-hidden="true" />
      </a>
    </section>
    <div className="setting-row about-version-row"><span>{t('gui.updates.currentVersion')}</span>
      <div><strong>{about?.current_version || t(updates.aboutLoading ? 'gui.common.loading' : 'gui.updates.aboutUnavailable')}</strong>{about?.current_commit && <code>{about.current_commit.slice(0, 12)}</code>}</div></div>
    {updates.aboutError && <p className="field-error about-error" role="alert">{updates.aboutError}<button className="text-button" type="button" disabled={updates.aboutLoading} onClick={() => void refresh()}>{t('gui.common.retry')}</button></p>}
    {updates.preferenceError && <p className="field-error about-error" role="alert">{updates.preferenceError}<button className="text-button" type="button" disabled={updates.loading || updates.saving} onClick={() => void refresh()}>{t('gui.common.retry')}</button></p>}
    <div className="setting-row about-update-channel">
      <div><label htmlFor="gui-update-source">{t('gui.updates.updateSource')}</label>
        <p className="field-hint">{t(`gui.updates.sourceDescription.${preferences?.source || 'github'}`)}</p></div>
      <GroupedSelect id="gui-update-source" label={t('gui.updates.updateSource')} value={preferences?.source || 'github'}
        active={active} disabled={locked || !preferences}
        groups={[{ label: t('gui.updates.updateSource'), options: updateSources.map(value => ({ value, label: t(`gui.updates.source.${value}`) })) }]}
        onSelect={(value) => void updates.savePreferences({ source: value as UpdateSource })} />
    </div>
    <div className="setting-row about-update-channel">
      <div><label htmlFor="gui-update-channel">{t('gui.updates.updateLevel')}</label>
        <p id="gui-update-channel-description" className="field-hint">{t(`gui.updates.channelDescription.${preferences?.channel || 'stable'}`)}</p></div>
      <select id="gui-update-channel" aria-describedby="gui-update-channel-description" value={preferences?.channel || 'stable'} disabled={locked || !preferences}
        onChange={(event) => void updates.savePreferences({ channel: event.target.value as UpdateChannel })}>
        {updateChannels.map((value) => <option value={value} key={value}>{t(`gui.updates.channel.${value}`)}</option>)}
      </select>
    </div>
    <div className="setting-row about-automatic-row"><div><label htmlFor="gui-auto-update">{t('gui.updates.automatic')}</label>
      <p className="field-hint">{t('gui.updates.automaticHint')}</p></div>
      <div className="schema-field-control"><input id="gui-auto-update" type="checkbox" role="switch" checked={preferences?.auto_check || false}
        disabled={disabled || updates.loading || updates.saving || !preferences} onChange={(event) => void updates.savePreferences({ auto_check: event.target.checked })} /></div>
    </div>
    <div className="about-update-actions">
      <button type="button" className="primary-button" disabled={locked || updates.checking || !preferences} onClick={() => void updates.check()}>
        {updates.checking ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
        {t(updates.checking ? 'gui.updates.checking' : 'gui.updates.check')}
      </button>
      {updates.saving && <span className="muted" role="status">{t('gui.settings.saving')}</span>}
      {updates.latest && !updates.latest.update_available && !updates.checking && <span className="muted" role="status">{t('gui.updates.upToDate')}</span>}
    </div>
    {updates.error && <p className="field-error about-error" role="alert">{updates.error}</p>}
    {disabled && <p className="muted about-read-only">{t('gui.settings.readOnly')}</p>}
  </section>;
}
