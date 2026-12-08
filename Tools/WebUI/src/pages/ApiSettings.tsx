import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Download, ImagePlus, KeyRound, LoaderCircle, Plus, RefreshCw, Save } from 'lucide-react';
import { ApiClient } from '../api/client';
import { useProviders } from '../api/useProviders';
import { useProviderModels } from '../api/useProviderModels';
import { PROVIDER_CREDENTIAL_KEYS, type Provider, type ProviderChanges, type ProviderCredential, type ProviderTask, type ProviderTemplate } from '../api/providerContracts';
import type { NavigationGuard } from '../appearance/navigation';
import { t } from '../i18n';
import { Feedback, Loading } from '../components/Feedback';
import { GlossaryDialog } from '../components/GlossaryDialog';
import { ProviderLogo } from '../components/ProviderLogo';
import { ProviderLogoPicker } from '../components/ProviderLogoPicker';
import { ProviderList, isCustomProvider } from '../components/ProviderList';
import { ProviderModelPicker } from '../components/ProviderModelPicker';
import { ProviderAssignmentDialog } from '../components/ProviderAssignmentDialog';
import { useJob } from '../api/useJob';
import { useNotify } from '../components/Notifications';

function CredentialField({ credential, provider, values, disabled, onChange }: {
  credential: ProviderCredential; provider: Provider; values: ProviderChanges; disabled: boolean; onChange: (key: string, value: unknown) => void;
}) {
  const [editing, setEditing] = useState(false);
  const changed = Object.hasOwn(values, credential);
  const configured = provider.configured[credential];
  const id = `provider-${credential}`;
  return <div className="field provider-credential"><label htmlFor={editing || !configured || changed ? id : undefined}>{t(`gui.providers.${credential}`)}</label>
    {configured && !editing && !changed ? <div className="provider-key-summary"><KeyRound size={16} /><code>{provider.masked_credentials[credential]}</code>
      <button type="button" className="text-button" disabled={disabled} onClick={() => setEditing(true)}>{t('gui.providers.changeKey')}</button></div>
      : <><input id={id} type="password" autoComplete="new-password" value={String(values[credential] ?? '')} disabled={disabled}
        placeholder={configured ? t('gui.providers.keepKey') : t('gui.providers.enterKey')} onChange={(event) => onChange(credential, event.target.value || undefined)} />
        {changed && values[credential] === '' && <span className="field-hint">{t('gui.providers.keyWillClear')}</span>}
        {configured && <button type="button" className="text-button" disabled={disabled} onClick={() => { onChange(credential, undefined); setEditing(false); }}>{t('gui.providers.keepExisting')}</button>}</>}
    {configured && <details className="provider-key-actions"><summary>{t('gui.providers.keyOptions')}</summary>
      <button type="button" className="text-button danger" disabled={disabled} onClick={() => { onChange(credential, ''); setEditing(true); }}>{t('gui.providers.clearKey')}</button></details>}
  </div>;
}

export function ApiSettings({ api, active, registerNavigationGuard }: {
  api: ApiClient; active: boolean; registerNavigationGuard: (guard?: NavigationGuard) => void;
}) {
  const store = useProviders(api, active);
  const [template, setTemplate] = useState<ProviderTemplate>();
  const [changes, setChanges] = useState<ProviderChanges>({});
  const [logoOpen, setLogoOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTemplate, setNewTemplate] = useState('');
  const [duplicateFrom, setDuplicateFrom] = useState<string>();
  const [transition, setTransition] = useState<{ action?: () => void }>();
  const [assignmentCandidate, setAssignmentCandidate] = useState<{ id: string; profile: string | undefined }>();
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [pendingHash, setPendingHash] = useState('');
  const pendingHashRef = useRef('');
  const approvedHash = useRef('');
  const assigning = useRef(false);
  const editorHash = useRef('#/api-settings');
  const [notice, setNotice] = useState('');
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [extraBody, setExtraBody] = useState<string>();
  const [extraInvalid, setExtraInvalid] = useState(false);
  const selected = store.providers.find((item) => item.id === store.selectedId);
  const displayed = template || selected;
  const dirty = Object.keys(changes).length > 0 || extraInvalid;
  const disabled = store.readonly || store.busy || store.conflict;
  const assignmentProvider = assignmentCandidate?.profile === store.profile
    ? store.providers.find((item) => item.id === assignmentCandidate?.id && item.selected_for.length === 0) : undefined;
  const models = useProviderModels(api, template ? '' : selected?.id || '', store.profile, store.revision, active && !template);
  const test = useJob<{ success: boolean; elapsed_ms: number }>(api, JSON.stringify([store.selectedId, store.profile, store.revision]), active && !template);
  const [testingModel, setTestingModel] = useState('');
  const notify = useNotify();
  const testModel = async (model: string) => {
    if (!selected || dirty || disabled || test.busy || models.loading) return;
    setTestingModel(model);
    const result = await test.start('/system/platforms/validate', { platform: selected.id, profile: store.profile,
      expected_revision: store.revision, model, confirmed: true }, 60000);
    setTestingModel('');
    if (result) notify(t(result.success ? 'gui.providers.testSuccess' : 'gui.providers.testFailed', { model, ms: result.elapsed_ms }), !result.success);
  };
  const scope = useRef({ selectedId: store.selectedId, revision: store.revision, dirty });
  scope.current = { selectedId: store.selectedId, revision: store.revision, dirty };
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (dirty || ['save', 'create', 'duplicate', 'reorder', 'select'].includes(store.operation || '')) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, store.operation]);
  const reset = () => { setChanges({}); setExtraBody(undefined); setExtraInvalid(false); setNotice(''); setEditorEpoch((value) => value + 1); };
  const leave = (action: () => void) => { if (dirty) setTransition({ action }); else { reset(); action(); } };
  const update = (key: string, value: unknown) => {
    setNotice('');
    setChanges((current) => {
      const next = { ...current };
      const old = selected && (key in selected ? selected[key as keyof Provider] : selected.values[key]);
      if (value === undefined || !PROVIDER_CREDENTIAL_KEYS.some((item) => item === key) && JSON.stringify(value) === JSON.stringify(old)) delete next[key];
      else next[key] = value;
      return next;
    });
  };
  const value = (key: string, fallback: unknown = ''): unknown => changes[key] ?? (selected && (key in selected ? selected[key as keyof Provider] : selected.values[key])) ?? fallback;
  const save = async () => {
    if (!selected || template || !dirty || extraInvalid || disabled) return false;
    if (!await store.save(selected.id, changes)) return false;
    if (Object.keys(changes).some((key) => [...PROVIDER_CREDENTIAL_KEYS, 'api_url', 'api_format', 'model', 'region', 'extra_body'].includes(key))) {
      setAssignmentCandidate({ id: selected.id, profile: store.profile });
    }
    reset(); setNotice(t('gui.providers.saved')); return true;
  };
  const finishNavigation = () => {
    const target = pendingHashRef.current;
    if (!target) return;
    approvedHash.current = target; pendingHashRef.current = '';
    setAssignmentOpen(false); setAssignmentCandidate(undefined); setPendingHash('');
    window.location.hash = target;
  };
  useLayoutEffect(() => {
    if (!active) return;
    if (window.location.hash.split('?')[0] === '#/api-settings') editorHash.current = window.location.hash;
    registerNavigationGuard((targetHash) => {
      const target = targetHash || '#/translate';
      if (target === approvedHash.current) { approvedHash.current = ''; return true; }
      if (target.split('?')[0] === '#/api-settings' || !dirty && !store.busy && !assignmentProvider) return true;
      window.history.replaceState(null, '', editorHash.current);
      pendingHashRef.current = target; setPendingHash(target); return false;
    });
    return () => registerNavigationGuard(undefined);
  }, [active, dirty, store.busy, assignmentProvider, registerNavigationGuard]);
  useEffect(() => {
    if (!pendingHash || store.busy || transition) return;
    if (assignmentOpen) { if (!assignmentProvider) finishNavigation(); return; }
    if (dirty) setTransition({});
    else if (assignmentProvider) setAssignmentOpen(true);
    else finishNavigation();
  }, [pendingHash, store.busy, transition, assignmentOpen, dirty, assignmentProvider]);
  useEffect(() => {
    if (!active) { pendingHashRef.current = ''; setAssignmentCandidate(undefined); setAssignmentOpen(false); setPendingHash(''); }
  }, [active]);
  const cancelTransition = () => { pendingHashRef.current = ''; setTransition(undefined); setPendingHash(''); };
  const assignAndLeave = async (tasks: ProviderTask[]) => {
    if (!assignmentProvider || disabled || assigning.current || !tasks.length) return;
    assigning.current = true;
    try {
      if (await store.selectFor(assignmentProvider.id, tasks.length === 2 ? 'both' : tasks[0])) finishNavigation();
    } finally { assigning.current = false; }
  };
  const fetchModels = async () => {
    if (!selected || dirty || disabled) return;
    const origin = { id: selected.id, revision: store.revision };
    const found = await models.loadModels();
    if (!found || scope.current.selectedId !== origin.id || scope.current.revision !== origin.revision || scope.current.dirty) return;
    if (!found.length) { setNotice(t('gui.providers.modelsEmpty')); return; }
    const available = [...new Set([...selected.available_models, ...found])].slice(0, 1000);
    if (await store.save(origin.id, { model_datas: available })) setNotice(t('gui.providers.modelsFound', { count: found.length }));
  };
  const icon = String(template?.icon || value('icon', 'custom'));
  const openCreate = (source?: ProviderTemplate) => { setDuplicateFrom(undefined); setNewTemplate(source?.id || ''); setNewName(source?.name || ''); setCreating(true); };
  const openDuplicate = () => {
    if (!selected) return;
    setDuplicateFrom(selected.id); setNewTemplate('');
    const base = `${selected.name} ${t('gui.providers.copySuffix')}`;
    let name = base, number = 2;
    while (store.providers.some((item) => item.name === name)) name = `${base} ${number++}`;
    setNewName(name); setCreating(true);
  };
  const field = (key: string, label: string, placeholder = '', type = 'text') => <div className="field"><label htmlFor={`provider-${key}`}>{label}</label>
    <input id={`provider-${key}`} type={type} value={String(value(key))} placeholder={placeholder} disabled={disabled} onChange={(event) => update(key, event.target.value)} /></div>;
  return <div className="page providers-page">
    <header className="page-heading providers-heading"><h1>{t('gui.providers.title')}</h1>
      <div className="providers-heading-actions"><button type="button" className="icon-button" title={t('gui.providers.reload')} aria-label={t('gui.providers.reload')} disabled={store.busy}
        onClick={() => leave(() => { void store.refresh(); })}><RefreshCw size={18} /></button>
        <button type="button" className="primary-button" disabled={disabled} onClick={() => leave(() => openCreate())}><Plus size={17} />{t('gui.providers.addProvider')}</button></div>
    </header>
    {store.loading && !store.document ? <Loading /> : <div className="providers-layout">
      <ProviderList providers={store.providers} catalog={store.catalog} order={store.order} selectedId={store.selectedId} templateId={template?.id}
        busy={store.busy} reorderDisabled={disabled || dirty || models.loading}
        onSelect={(item, configured) => leave(() => { if (configured) { setTemplate(undefined); store.setSelectedId(item.id); } else setTemplate(item); })}
        onReorder={store.reorder} onAdd={() => leave(() => openCreate())} />
      <section className="panel provider-detail">
        {displayed ? <>
          <header className="provider-detail-heading"><button type="button" className="provider-logo-edit" disabled={!!template || disabled} onClick={() => setLogoOpen(true)} aria-label={t('gui.providers.changeLogo')}>
            <ProviderLogo id={icon} name={displayed.name} />{!template && <span><ImagePlus size={13} /></span>}</button>
            <div><h2>{template?.name || String(value('name'))}</h2><p>{displayed.api_format}{store.profile && !template ? ` · ${store.profile.replace(/\.json$/, '')}` : ''}</p></div>
            {!template && selected && <div className="provider-use-tags">{isCustomProvider(selected) && <button type="button" className="icon-button" disabled={disabled || models.loading} aria-label={t('gui.providers.duplicate')} title={t('gui.providers.duplicate')} onClick={() => leave(openDuplicate)}><Copy size={16} /></button>}{selected.selected_for.map((task) => <span key={task}>{t(`gui.providers.${task}`)}</span>)}</div>}
          </header>
          {store.error && <Feedback message={store.error} retry={!dirty ? () => void store.refresh() : undefined} />}
          {store.readonly && <p className="provider-notice">{t('gui.providers.readonly')}</p>}
          {template ? <div className="provider-template-view"><dl><div><dt>{t('gui.providers.address')}</dt><dd>{template.api_url || t('gui.providers.customAddress')}</dd></div>
            <div><dt>{t('gui.providers.protocol')}</dt><dd>{template.api_format}</dd></div></dl>
            <button type="button" className="primary-button" disabled={disabled} onClick={() => openCreate(template)}><Plus size={16} />{t('gui.providers.addThisProvider')}</button></div>
            : selected && <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
              <fieldset disabled={disabled} className="provider-form">
                {field('name', t('gui.providers.name'))}
                {field('api_url', t('gui.providers.address'), 'https://…')}
                {PROVIDER_CREDENTIAL_KEYS.filter((key) => key === 'api_key' ? selected.api_format !== 'Amazon Bedrock' : selected.api_format === 'Amazon Bedrock').map((key) =>
                  <CredentialField key={`${selected.id}:${key}:${editorEpoch}`} credential={key} provider={selected} values={changes} disabled={disabled} onChange={update} />)}
                {selected.api_format === 'Amazon Bedrock' && field('region', t('gui.providers.region'), 'us-east-1')}
                <div className="field provider-model-field"><div className="provider-model-heading"><label htmlFor="provider-model">{t('gui.providers.model')}</label>
                  <ProviderModelPicker key={selected.id} value={String(value('model'))} available={selected.available_models}
                    custom={Array.isArray(changes.custom_model_ids) ? changes.custom_model_ids as string[] : selected.custom_models}
                    disabled={disabled || models.loading} active={active}
                    onTest={(model) => void testModel(model)} testingModel={test.busy ? testingModel : undefined} testDisabled={disabled || dirty || models.loading}
                    onChange={(model) => update('model', model)} onAdd={(model) => {
                      const current = Array.isArray(changes.custom_model_ids) ? changes.custom_model_ids as string[] : selected.custom_models;
                      update('custom_model_ids', [...new Set([...current, model])]); update('model', model);
                    }} />
                  </div>
                  <button type="button" className="text-button provider-fetch-models" disabled={disabled || dirty || models.loading || !['OpenAI', 'Anthropic', 'Google'].includes(selected.api_format)} onClick={() => void fetchModels()}>
                    {models.loading ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}{t(models.loading ? 'gui.providers.fetchingModels' : 'gui.providers.fetchModels')}
                  </button>
                  {models.error && <Feedback message={models.error} />}
                  {test.error && <Feedback message={test.error} />}
                </div>
                <details className="provider-advanced"><summary>{t('gui.providers.advanced')}<ChevronDown size={15} /></summary>
                  <div className="field"><label htmlFor="provider-api_format">{t('gui.providers.protocol')}</label><select id="provider-api_format" disabled={disabled || !selected.id.startsWith('custom_platform_')}
                    value={String(value('api_format'))} onChange={(event) => update('api_format', event.target.value)}>
                    {[...new Set([...store.formats, selected.api_format])].map((format) => <option key={format} value={format}>{format}</option>)}</select></div>
                  <div className="provider-number-fields">{['temperature', 'top_p', 'rpm_limit', 'tpm_limit'].map((key) => <div className="field" key={key}><label htmlFor={`provider-${key}`}>{t(`gui.providers.${key}`)}</label>
                    <input id={`provider-${key}`} type="number" min={0} step={key === 'temperature' || key === 'top_p' ? '0.1' : '1'} value={String(value(key, 0))}
                      onChange={(event) => update(key, event.target.value === '' ? undefined : Number(event.target.value))} /></div>)}</div>
                  <label className="glossary-checkbox"><input type="checkbox" checked={value('auto_complete', true) === true} onChange={(event) => update('auto_complete', event.target.checked)} />{t('gui.providers.autoComplete')}</label>
                  <div className="field provider-extra"><label htmlFor="provider-extra_body">{t('gui.providers.extraBody')}</label><textarea id="provider-extra_body" rows={4} spellCheck={false}
                    value={extraBody ?? JSON.stringify(value('extra_body', {}), null, 2)} aria-invalid={extraInvalid} onChange={(event) => {
                      setExtraBody(event.target.value); try { const parsed: unknown = JSON.parse(event.target.value || '{}'); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(); update('extra_body', parsed); setExtraInvalid(false); } catch { setExtraInvalid(true); }
                    }} />{extraInvalid && <span className="field-error">{t('gui.providers.invalidJson')}</span>}</div>
                </details>
              </fieldset>
              <footer className="provider-save-bar"><span role="status">{notice || (dirty ? t('gui.providers.unsaved') : t('gui.providers.saved'))}</span>
                <button type="submit" className="primary-button" disabled={disabled || !dirty || extraInvalid}>{store.operation === 'save' ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}{t('gui.providers.save')}</button></footer>
              <div className="provider-assignment"><span>{t('gui.providers.useFor')}</span>{(['translate', 'polish'] as const).map((task) => <button type="button" key={task} className="secondary-button"
                disabled={disabled || dirty || selected.selected_for.includes(task)} onClick={async () => { if (await store.selectFor(selected.id, task)) setAssignmentCandidate(undefined); }}>{selected.selected_for.includes(task) && <Check size={14} />}{t(`gui.providers.${task}`)}</button>)}</div>
            </form>}
        </> : <div className="glossary-empty"><KeyRound size={28} /><p>{t('gui.providers.chooseProvider')}</p>{store.error && <Feedback message={store.error} retry={() => void store.refresh()} />}</div>}
      </section>
    </div>}
    {logoOpen && <ProviderLogoPicker api={api} icons={store.icons} active={active} busy={store.busy} error={store.error} upload={store.uploadLogo} fromPath={store.loadLogoPath}
      onClose={() => setLogoOpen(false)} onSelect={(logo) => { update('icon', logo.id); setLogoOpen(false); }} />}
    {creating && <GlossaryDialog title={t(duplicateFrom ? 'gui.providers.duplicate' : 'gui.providers.addProvider')} onClose={() => setCreating(false)} active={active} busy={store.busy}>
      <form onSubmit={async (event) => { event.preventDefault(); if (newName.trim() && await (duplicateFrom ? store.duplicate(duplicateFrom, newName.trim()) : store.create(newName.trim(), newTemplate || undefined))) { reset(); setTemplate(undefined); setCreating(false); } }}>
        <div className="field"><label htmlFor="provider-new-name">{t(duplicateFrom ? 'gui.providers.duplicateName' : 'gui.providers.name')}</label><input id="provider-new-name" value={newName} maxLength={100} required autoFocus onChange={(event) => setNewName(event.target.value)} /></div>
        {!duplicateFrom && <div className="field"><label htmlFor="provider-new-template">{t('gui.providers.template')}</label><select id="provider-new-template" value={newTemplate} onChange={(event) => setNewTemplate(event.target.value)}>
          <option value="">{t('gui.providers.custom')}</option>{store.catalog.filter((item) => ['OpenAI', 'Anthropic', 'Google'].includes(item.api_format)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}
        {duplicateFrom && <p className="glossary-dialog-copy muted">{t('gui.providers.copyCredentials')}</p>}
        {store.error && <Feedback message={store.error} />}<footer className="form-footer"><button type="button" className="secondary-button" disabled={store.busy} onClick={() => setCreating(false)}>{t('gui.providers.cancel')}</button>
          <button type="submit" className="primary-button" disabled={disabled || !newName.trim()}>{t(duplicateFrom ? 'gui.providers.duplicate' : 'gui.providers.create')}</button></footer>
      </form>
    </GlossaryDialog>}
    {transition && <GlossaryDialog title={t('gui.providers.unsaved')} onClose={cancelTransition} active={active} busy={store.busy}>
      <p className="glossary-dialog-copy">{t('gui.providers.discardPrompt')}</p>
      {store.error && <Feedback message={store.error} />}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={store.busy} onClick={cancelTransition}>{t('gui.providers.keepEditing')}</button>
        <button type="button" className={pendingHash ? 'secondary-button' : 'primary-button'} disabled={store.busy} onClick={() => { reset(); transition.action?.(); setTransition(undefined); }}>{t('gui.providers.discard')}</button>
        {pendingHash && <button type="button" className="primary-button" disabled={disabled || extraInvalid} onClick={async () => { if (await save()) { transition.action?.(); setTransition(undefined); } }}>
          {store.busy ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}{t('gui.providers.save')}</button>}</footer>
    </GlossaryDialog>}
    {assignmentOpen && assignmentProvider && <ProviderAssignmentDialog provider={assignmentProvider} providers={store.providers} active={active}
      busy={store.busy} disabled={disabled} error={store.error} onClose={finishNavigation} onConfirm={(tasks) => void assignAndLeave(tasks)} />}
  </div>;
}
