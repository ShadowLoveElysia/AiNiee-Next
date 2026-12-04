import { useEffect, useState } from 'react';
import { LoaderCircle, RotateCw, Stethoscope } from 'lucide-react';
import { ApiClient } from '../api/client';
import { t } from '../i18n';
import { useDiagnostics } from '../diagnostics/DiagnosticsProvider';
import type { DiagnosticPreferences } from '../diagnostics/contracts';
import { DiagnosticModelFields } from './DiagnosticModelFields';

export function DiagnosticSettings({ api, active, disabled }: { api: ApiClient; active: boolean; disabled: boolean }) {
  const diagnostics = useDiagnostics();
  const { preferences, preferenceError, refreshPreferences, savePreferences } = diagnostics;
  const [original, setOriginal] = useState<DiagnosticPreferences>();
  const [selection, setSelection] = useState({ platform: '', model: '' });
  const [automatic, setAutomatic] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (active) void refreshPreferences(); }, [active, refreshPreferences]);
  const dirty = !!original && (automatic !== original.auto_llm || selection.platform !== (original.platform || '') || selection.model !== (original.model || ''));
  const conflict = !!original && !!preferences && (original.revision !== preferences.revision || original.profile !== preferences.profile);
  const adopt = (value: DiagnosticPreferences) => {
    setOriginal(value); setAutomatic(value.auto_llm); setSelection({ platform: value.platform || '', model: value.model || '' });
  };
  useEffect(() => {
    if (!preferences || dirty) return;
    setOriginal(preferences);
    setAutomatic(preferences.auto_llm); setSelection({ platform: preferences.platform || '', model: preferences.model || '' }); setSaved(false);
  }, [preferences?.revision, preferences?.profile]);
  const save = async () => {
    if (saving || disabled || !dirty) return;
    setSaving(true); setSaved(false);
    try {
      const success = await savePreferences({ ...selection, auto_llm: automatic }, original?.revision, original?.profile);
      if (success) { const next = await refreshPreferences(); if (next) adopt(next); }
      setSaved(success);
    }
    finally { setSaving(false); }
  };
  return <section className="diagnostic-settings" aria-label={t('gui.diagnostics.title')}>
    <div className="diagnostic-settings-heading"><h2><Stethoscope size={19} aria-hidden="true" />{t('gui.diagnostics.title')}</h2>
      <button className="secondary-button" type="button" onClick={diagnostics.openRecent}>{t('gui.diagnostics.recent')}</button></div>
    <p className="muted">{t('gui.diagnostics.settingsHint')}</p>
    {(preferenceError || conflict) && <p className="field-error" role="alert">{conflict ? t('gui.diagnostics.configurationChanged') : preferenceError}
      <button className="text-button" type="button" disabled={saving} onClick={() => { void refreshPreferences().then((next) => { if (next) { adopt(next); setSaved(false); } }); }}><RotateCw size={14} />{t('gui.common.retry')}</button></p>}
    {!preferences && !preferenceError && <p role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" />{t('gui.common.loading')}</p>}
    {preferences && <>
      <label className="diagnostic-auto"><input type="checkbox" checked={automatic} disabled={disabled || saving}
        onChange={(event) => { setAutomatic(event.target.checked); setSaved(false); }} />{t('gui.diagnostics.auto')}</label>
      <p className="field-hint">{t('gui.diagnostics.autoHint')}</p>
      <DiagnosticModelFields api={api} id="diagnostic-settings" active={active} disabled={disabled || saving} {...selection}
        onChange={(value) => { setSelection(value); setSaved(false); }} />
      <p className="field-hint">{t('gui.diagnostics.independentHint')}</p>
      <div className="diagnostic-actions"><button className="primary-button" type="button" disabled={disabled || saving || !dirty || conflict} onClick={() => void save()}>
        {saving && <LoaderCircle size={16} className="spin" aria-hidden="true" />}{t('gui.diagnostics.save')}</button>
        {saved && <span role="status">{t('gui.diagnostics.saved')}</span>}</div>
    </>}
  </section>;
}

