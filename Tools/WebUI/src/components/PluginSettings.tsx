import { useRef, useState } from 'react';
import { ApiClient, errorMessage } from '../api/client';
import { useResource } from '../api/useResource';
import { t } from '../i18n';
import { Feedback, Loading } from './Feedback';
import { useNotify } from './Notifications';

interface Plugin { name: string; description: string; enabled: boolean }

export function PluginSettings({ api, active, disabled, onConfigurationChanged }: {
  api: ApiClient; active: boolean; disabled: boolean; onConfigurationChanged?: () => void;
}) {
  const plugins = useResource<Plugin[]>(api, '/plugins', active);
  const notify = useNotify();
  const saving = useRef(false);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');

  const toggle = async (plugin: Plugin, enabled: boolean) => {
    if (disabled || saving.current || plugins.loading || !!plugins.error) return;
    saving.current = true;
    setPending(plugin.name);
    setError('');
    try {
      await api.request('/plugins/toggle', { method: 'POST', body: { name: plugin.name, enabled } });
      plugins.setData((current) => current?.map((item) => item.name === plugin.name ? { ...item, enabled } : item));
      notify(t(enabled ? 'gui.management.plugins.enabled' : 'gui.management.plugins.disabled', { name: plugin.name }));
      onConfigurationChanged?.();
    } catch (failure) {
      setError(errorMessage(failure));
      plugins.retry();
    } finally {
      saving.current = false;
      setPending('');
    }
  };

  return <>
    {plugins.error && <Feedback message={plugins.error} retry={plugins.retry} stale={!!plugins.data} />}
    {error && <Feedback message={error} />}
    {plugins.loading && !plugins.data && <Loading />}
    {plugins.data?.length === 0 && <p className="muted">{t('msg_no_plugins_found')}</p>}
    {plugins.data?.map((plugin, index) => <div key={plugin.name} className="setting-row">
      <div><label htmlFor={`settings-plugin-${index}`}>{plugin.name}</label>
        {plugin.description && <p className="field-hint">{plugin.description}</p>}</div>
      <input id={`settings-plugin-${index}`} type="checkbox" role="switch" checked={plugin.enabled}
        aria-busy={pending === plugin.name} disabled={disabled || !!pending || plugins.loading || !!plugins.error}
        onChange={(event) => void toggle(plugin, event.target.checked)} />
    </div>)}
  </>;
}
