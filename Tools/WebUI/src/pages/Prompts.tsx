import { useState } from 'react';
import { BookOpenText, Check, FilePlus2, FileText, LoaderCircle, Save, Search } from 'lucide-react';
import { ApiClient } from '../api/client';
import { usePrompts, type PromptCategory } from '../api/usePrompts';
import { Feedback, Loading } from '../components/Feedback';
import { GlossaryDialog } from '../components/GlossaryDialog';
import { useNotify } from '../components/Notifications';
import { PromptTestDialog } from '../components/PromptTestDialog';
import { t } from '../i18n';

export function Prompts({ api, active }: { api: ApiClient; active: boolean }) {
  const store = usePrompts(api, active);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState(false);
  const [testing, setTesting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [filename, setFilename] = useState('');
  const [transition, setTransition] = useState<() => void>();
  const notify = useNotify();
  const leave = (action: () => void) => { if (store.dirty || store.document?.revision === 'missing') setTransition(() => action); else action(); };
  const selected = store.settings.data?.selections[store.category]?.last_selected_id;
  const selectedName = selected == null ? t('gui.prompts.notSelected') : /^\d+$/.test(String(selected)) ? t('gui.prompts.builtin') : String(selected);
  const disabled = store.readonly || store.busy;
  return <div className="page prompts-page">
    <header className="page-heading"><div><h1>{t('gui.prompts.title')}</h1><p className="page-subtitle">{t('gui.prompts.subtitle')}</p></div>
      <button type="button" className="secondary-button" disabled={disabled} onClick={() => leave(() => { setFilename(''); setCreating(true); })}><FilePlus2 size={16} />{t('gui.prompts.create')}</button>
    </header>
    <section className="panel prompt-selection-bar">
      <span className="section-icon"><BookOpenText size={21} /></span>
      <div className="field"><label htmlFor="prompt-profile">{t('gui.workspace.profile')}</label><select id="prompt-profile" value={store.profile} disabled={store.busy} onChange={(event) => store.setProfile(event.target.value)}>
        <option value="">{t('gui.workspace.currentProfile')}</option>{store.profiles.data?.map((name) => <option key={name} value={name}>{name.replace(/\.json$/, '')}</option>)}</select></div>
      <div className="prompt-current"><span>{t('gui.prompts.current')}</span><strong>{selectedName}</strong></div>
    </section>
    {(store.profiles.error || store.settings.error) && <Feedback message={store.profiles.error || store.settings.error!} retry={() => { store.profiles.retry(); store.settings.retry(); }} />}
    {store.readonly && <p className="muted">{t('gui.providers.readonly')}</p>}
    <div className="prompt-layout">
      <section className="panel prompt-library" aria-label={t('gui.prompts.library')}>
        <nav className="segmented-tabs" aria-label={t('gui.prompts.categories')}>
          {(['Translate', 'Polishing'] as PromptCategory[]).map((category) => <button type="button" key={category} className={store.category === category ? 'selected' : ''}
            aria-pressed={store.category === category} disabled={store.busy} onClick={() => leave(() => { store.selectCategory(category); setQuery(''); })}>{t(`gui.prompts.category.${category}`)}</button>)}
        </nav>
        <label className="search-field"><Search size={16} /><input aria-label={t('gui.prompts.search')} placeholder={t('gui.prompts.search')} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {store.files.error && <Feedback message={store.files.error} retry={store.files.retry} />}
        {store.files.loading && !store.files.data ? <Loading /> : <div className="prompt-files">{store.files.data?.filter((name) => name.toLowerCase().includes(query.toLowerCase())).map((name) => <button type="button" key={name}
          className={store.document?.filename === name ? 'selected' : ''} disabled={store.busy} onClick={() => leave(() => { void store.open(name); })}>
          <FileText size={17} /><span title={name}>{name.replace(/\.(txt|json)$/, '')}</span>{String(selected) === name.replace(/\.(txt|json)$/, '') && <Check size={14} />}
        </button>)}</div>}
      </section>
      <section className="panel prompt-editor">
        {store.error && <Feedback message={store.error} />}
        {store.document ? <>
          <header className="prompt-editor-heading"><div><h2>{store.document.filename}</h2><p className="muted">{t(store.document.readonly ? 'gui.prompts.systemReadonly' : store.dirty ? 'gui.prompts.unsaved' : 'gui.prompts.saved')}</p></div>
            <nav className="segmented-tabs" aria-label={t('gui.prompts.view')}><button type="button" aria-pressed={!preview} className={!preview ? 'selected' : ''} onClick={() => setPreview(false)}>{t('gui.prompts.edit')}</button>
              <button type="button" aria-pressed={preview} className={preview ? 'selected' : ''} onClick={() => setPreview(true)}>{t('gui.prompts.preview')}</button></nav></header>
          {preview ? <pre className="prompt-preview">{store.content || t('gui.prompts.emptyContent')}</pre> : <textarea className="prompt-textarea" aria-label={t('gui.prompts.content')} spellCheck={false}
            value={store.content} readOnly={store.document.readonly || disabled} onChange={(event) => store.setContent(event.target.value)} />}
          <footer className="prompt-actions"><span className="muted">{t('gui.prompts.applyHint')}</span>
            {!store.document.readonly && <><button type="button" className="secondary-button" disabled={disabled || store.dirty || store.document.revision === 'missing'}
              onClick={() => setTesting(true)}>{t('gui.review.promptCheck')}</button>
              <button type="button" className="secondary-button" disabled={disabled || !store.dirty && store.document.revision !== 'missing'} onClick={async () => { if (await store.save()) notify(t('gui.prompts.saved')); }}><Save size={16} />{t('gui.prompts.save')}</button>
              <button type="button" className="primary-button" disabled={disabled || store.dirty || store.document.revision === 'missing' || !store.content.trim() || store.settings.loading || !!store.settings.error}
                onClick={async () => { if (await store.apply()) notify(t('gui.prompts.applied')); }}>{store.busy ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}{t('gui.prompts.apply')}</button></>}
          </footer>
        </> : <div className="glossary-empty"><span className="empty-icon"><BookOpenText size={27} /></span><h2>{t('gui.prompts.choose')}</h2><p>{t('gui.prompts.chooseHint')}</p></div>}
      </section>
    </div>
    {active && testing && store.document && <PromptTestDialog api={api} active={active} profile={store.profile} template={store.document}
      onClose={() => setTesting(false)} />}
    {creating && <GlossaryDialog active={active} title={t('gui.prompts.create')} onClose={() => setCreating(false)}><form onSubmit={(event) => {
      event.preventDefault(); const name = filename.trim().endsWith('.txt') ? filename.trim() : `${filename.trim()}.txt`;
      if (!filename.trim() || /[\\/:\0]/.test(name) || store.files.data?.includes(name)) return;
      store.create(name); setPreview(false); setCreating(false);
    }}><div className="field"><label htmlFor="prompt-filename">{t('gui.prompts.filename')}</label><input id="prompt-filename" required autoFocus maxLength={120} value={filename} onChange={(event) => setFilename(event.target.value)} /></div>
      <p className="field-hint">{t('gui.prompts.filenameHint')}</p><footer className="form-footer"><button type="button" className="secondary-button" onClick={() => setCreating(false)}>{t('gui.common.cancel')}</button><button type="submit" className="primary-button" disabled={!filename.trim() || /[\\/:\0]/.test(filename) || !!store.files.data?.includes(filename.endsWith('.txt') ? filename : `${filename}.txt`)}>{t('gui.prompts.create')}</button></footer></form></GlossaryDialog>}
    {transition && <GlossaryDialog active={active} title={t('gui.prompts.unsaved')} onClose={() => setTransition(undefined)}><p className="glossary-dialog-copy">{t('gui.providers.discardPrompt')}</p><footer className="form-footer"><button className="secondary-button" onClick={() => setTransition(undefined)}>{t('gui.providers.keepEditing')}</button><button className="primary-button" onClick={() => { transition(); setTransition(undefined); }}>{t('gui.providers.discard')}</button></footer></GlossaryDialog>}
  </div>;
}
