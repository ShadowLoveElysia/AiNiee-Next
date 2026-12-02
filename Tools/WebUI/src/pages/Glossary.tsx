import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, Download, FilePlus2, History, LoaderCircle, RefreshCw, RotateCcw, Sparkles, Trash2, Upload } from 'lucide-react';
import { ApiClient } from '../api/client';
import { useGlossary } from '../api/useGlossary';
import type { RuleEntry, Rules } from '../api/glossaryContracts';
import { useGlossaryTimeline } from '../api/useGlossaryTimeline';
import { useShatterRemoval } from '../appearance/useShatterRemoval';
import { Feedback, Loading } from '../components/Feedback';
import { GlossaryDialog } from '../components/GlossaryDialog';
import { GlossaryEntryEditor } from '../components/GlossaryEntryEditor';
import { GlossaryImport } from '../components/GlossaryImport';
import { GlossaryTable } from '../components/GlossaryTable';
import { GlossaryVolumeView, type VolumeEditTarget } from '../components/GlossaryVolumeView';
import { GlossaryVolumeTextEditor } from '../components/GlossaryVolumeTextEditor';
import { ClosedRuleNotice } from '../components/GlossaryEntryDetails';
import { closedRuleLabel, downloadRules, RULE_CATEGORIES, ruleCount, ruleEntries, type CategoryId } from '../components/glossaryFields';
import { t } from '../i18n';
import { useVersionMotion } from '../appearance/useVersionMotion';
import { HorizontalTransition } from '../components/HorizontalTransition';
import { GlossaryExtraction } from '../components/GlossaryExtraction';
import { RuleCheckDialog } from '../components/RuleCheckDialog';

export function Glossary({ api, active, animations = true }: { api: ApiClient; active: boolean; animations?: boolean }) {
  const store = useGlossary(api, active);
  const [categoryId, setCategoryId] = useState<CategoryId>('terms');
  const [editor, setEditor] = useState<{ index?: number; entry?: RuleEntry }>();
  const [nameAction, setNameAction] = useState<'new' | 'copy'>();
  const [deletingProfile, setDeletingProfile] = useState('');
  const [name, setName] = useState('');
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState<number[]>();
  const [switchTo, setSwitchTo] = useState<string>();
  const [reloadConfirm, setReloadConfirm] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [volumeEditor, setVolumeEditor] = useState<VolumeEditTarget>();
  const [removing, setRemoving] = useState(false);
  const [heldRules, setHeldRules] = useState<Rules>();
  const [extractionOpen, setExtractionOpen] = useState(false);
  const [manualEmpty, setManualEmpty] = useState(false);
  const [showRuleCheck, setShowRuleCheck] = useState(false);
  const extractionMotion = useVersionMotion(extractionOpen ? 1 : 0, animations);
  useEffect(() => { setManualEmpty(false); }, [store.selected]);
  const pageElement = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  const visible = useRef(active); visible.current = active;
  const shatter = useShatterRemoval(animations);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!active) shatter.cancel(); }, [active, shatter.cancel]);
  const shownRules = heldRules || store.draft;
  const timeline = useGlossaryTimeline(api, store.selected, shownRules, active && !!store.snapshot);
  const category = RULE_CATEGORIES.find((item) => item.id === categoryId)!;
  const entries = ruleEntries(shownRules, category);
  const closedLabel = closedRuleLabel(shownRules, category);
  const blocked = store.readonly || !store.snapshot || store.selected === 'None' || store.editingBlocked || removing;
  const contentBlocked = blocked || !!closedLabel;
  const volumeTimeline = timeline.timeline || timeline.retainedTimeline;
  const toolsBlocked = blocked || store.busy || store.dirty || store.paused;
  const readBlocked = !store.snapshot || store.selected === 'None' || store.busy || store.dirty || store.paused || removing;
  const choose = async (value: string) => {
    if (store.dirty) { setSwitchTo(value); return; }
    await store.selectProfile(value);
    setEditor(undefined); setVolumeOpen(false);
  };
  const exportData = async (format: 'structured' | 'glossary') => {
    const result = await store.exportRules(format);
    if (result) downloadRules(result.filename, result.content);
  };
  const saveEntry = (entry: RuleEntry) => {
    if (contentBlocked) return;
    const next = [...entries];
    if (editor?.index !== undefined) next[editor.index] = entry; else next.push(entry);
    store.change(category.data, next); setEditor(undefined);
  };
  const editVolume = (target: VolumeEditTarget) => {
    if (blocked || store.dirty || store.paused || timeline.stale || closedRuleLabel(shownRules, target.category)) return;
    setVolumeEditor(target);
  };
  const saveVolume = async (edited: RuleEntry | string) => {
    if (!volumeEditor) return;
    const changes = typeof edited === 'string' ? { content: edited }
      : Object.fromEntries(Object.entries(edited).filter(([key, value]) => JSON.stringify(volumeEditor.entry?.[key]) !== JSON.stringify(value)));
    if (!Object.keys(changes).length) { setVolumeEditor(undefined); return; }
    if (await store.saveVolumeEdit(volumeEditor.category.data, volumeEditor.index, volumeEditor.volume, changes)) setVolumeEditor(undefined);
  };
  const removeEntries = async () => {
    if (!deleting || removing || store.busy || store.dirty) return;
    const before = store.draft;
    const nodes = deleting.map((index) => pageElement.current?.querySelector<HTMLElement>(`.glossary-entry-row[data-entry-index="${index}"]`)).filter((node): node is HTMLElement => !!node);
    setRemoving(true); setHeldRules(before);
    const success = await store.removeEntries(category.data, deleting);
    if (!mounted.current) return;
    if (!success) { setHeldRules(undefined); setRemoving(false); setDeleting(undefined); return; }
    setDeleting(undefined);
    if (visible.current) {
      const captures = nodes.map((node) => shatter.capture(node));
      nodes.forEach((node) => { node.style.visibility = 'hidden'; });
      await Promise.all(captures.map(shatter.play));
      if (visible.current && animations && document.documentElement.dataset.uiAnimations !== 'off' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        await Promise.allSettled(nodes.map((node) => node.animate([
          { height: `${node.offsetHeight}px`, minHeight: '0', paddingTop: getComputedStyle(node).paddingTop, paddingBottom: getComputedStyle(node).paddingBottom },
          { height: '0px', minHeight: '0', paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px' },
        ], { duration: 170, easing: 'ease-out', fill: 'forwards' }).finished));
      }
    }
    nodes.forEach((node) => { node.style.visibility = ''; node.getAnimations().forEach((animation) => animation.cancel()); });
    if (mounted.current) { setHeldRules(undefined); setRemoving(false); }
  };
  const status = store.busy ? 'saving' : store.paused ? 'paused' : store.dirty ? 'pending' : 'saved';
  return <div ref={pageElement} className="page glossary-page">
    <header className="page-heading glossary-heading"><h1>{t('gui.glossary.title')}</h1>
      <div className="glossary-heading-actions"><button type="button" className="secondary-button" disabled={store.readonly || store.busy || store.dirty || removing} onClick={() => { setName(''); setNameAction('new'); }}><FilePlus2 size={16} />{t('gui.glossary.newProfile')}</button>
        <button type="button" className="secondary-button" disabled={store.readonly || store.busy || store.dirty || store.paused || removing} onClick={() => setExtractionOpen(true)}><Sparkles size={16} />{t('gui.extraction.shortTitle')}</button>
        <button type="button" className="secondary-button" disabled={toolsBlocked} onClick={() => setImporting(true)}><Upload size={16} />{t('gui.glossary.import')}</button>
        <details className="glossary-export"><summary className="secondary-button"><Download size={16} />{t('gui.glossary.export')}<ChevronDown size={14} /></summary>
          <div className="glossary-export-menu"><button type="button" disabled={readBlocked} onClick={() => void exportData('glossary')}>{t('gui.glossary.exportTerms')}</button>
            <button type="button" disabled={readBlocked} onClick={() => void exportData('structured')}>{t('gui.glossary.exportAll')}</button>
            <button type="button" disabled={toolsBlocked} onClick={() => { setName(''); setNameAction('copy'); }}>{t('gui.glossary.saveAs')}</button></div></details>
      </div>
    </header>
    <section className="panel glossary-profile-bar" aria-label={t('gui.glossary.profile')}>
      <div className="glossary-profile-icon"><BookOpen size={22} /></div>
      <div className="glossary-profile-field"><label htmlFor="glossary-profile">{t('gui.glossary.profile')}</label>
        <select id="glossary-profile" value={store.selected} disabled={store.busy || store.loading || removing} onChange={(event) => void choose(event.target.value)}>
          {!store.selected && <option value="">{t('gui.glossary.chooseProfile')}</option>}
          {store.profiles.map((profile) => <option key={profile} value={profile}>{profile === 'None' ? t('gui.glossary.noProfile') : profile.replace(/\.json$/, '')}</option>)}
        </select></div>
      <label className="glossary-master"><span>{t('gui.glossary.master')}</span><input type="checkbox" role="switch" checked={store.draft.prompt_dictionary_switch === true}
        disabled={blocked} onChange={(event) => store.change('prompt_dictionary_switch', event.target.checked)} /></label>
      <div className="glossary-save-tools"><span className={`glossary-save-state ${store.paused ? 'danger' : ''}`} role="status">
        {store.busy ? <LoaderCircle size={14} className="spin" /> : status === 'saved' ? <Check size={14} /> : null}{store.snapshot && t(`gui.glossary.status.${status}`)}</span>
        <button type="button" className="icon-button" title={t('gui.glossary.undo')} aria-label={t('gui.glossary.undo')} disabled={!store.canUndo || store.busy || removing} onClick={() => void store.undo()}><RotateCcw size={17} /></button>
        <button type="button" className="icon-button" title={t('gui.glossary.reload')} aria-label={t('gui.glossary.reload')} disabled={store.busy || removing} onClick={() => { if (store.dirty) setReloadConfirm(true); else void store.reload(); }}><RefreshCw size={17} /></button>
        <button type="button" className="icon-button" title={t('gui.management.rules.delete')} aria-label={t('gui.management.rules.delete')}
          disabled={toolsBlocked} onClick={() => setDeletingProfile(store.selected)}><Trash2 size={17} /></button>
      </div>
    </section>
    {store.error && <Feedback message={store.error} retry={store.dirty && !store.conflict ? () => void store.save() : undefined} />}
    {store.readonly && <p className="glossary-mode-hint">{t('gui.glossary.readonly')}</p>}
    <div className="glossary-heading-actions"><button type="button" className="secondary-button"
      disabled={!store.snapshot || store.loading || removing} onClick={() => setShowRuleCheck(true)}>{t('gui.review.rulesCheck')}</button></div>
    {active && showRuleCheck && <RuleCheckDialog api={api} active={active} name={store.selected} validate={store.validate}
      onClose={() => setShowRuleCheck(false)} />}
    <HorizontalTransition motion={extractionMotion} keepMounted views={[<div key="rules">
    {store.loading && !store.snapshot ? <Loading /> : !store.snapshot || store.selected === 'None' ? <section className="panel glossary-empty">
      <span className="empty-icon"><BookOpen size={25} /></span><h2>{t('gui.glossary.noProfile')}</h2><p>{t('gui.glossary.noProfileHint')}</p>
    </section> : !manualEmpty && RULE_CATEGORIES.every((item) => ruleCount(shownRules, item) === 0) ? <section className="panel glossary-empty glossary-no-rules">
      <span className="empty-icon"><BookOpen size={25} /></span><h2>{t('gui.extraction.noRules')}</h2><p>{t('gui.extraction.emptyQuestion')}</p>
      <div className="empty-actions"><button type="button" className="primary-button" disabled={toolsBlocked} onClick={() => setExtractionOpen(true)}><Sparkles size={16} />{t('gui.extraction.open')}</button>
        <button type="button" className="text-button" disabled={blocked} onClick={() => setManualEmpty(true)}>{t('gui.extraction.manual')}</button></div>
    </section> : <div className="glossary-layout">
      <nav className="glossary-categories" aria-label={t('gui.glossary.categories')}>
        {RULE_CATEGORIES.map((item) => <button key={item.id} type="button" disabled={removing} aria-current={!volumeOpen && item.id === categoryId ? 'page' : undefined} className={!volumeOpen && item.id === categoryId ? 'selected' : ''}
          onClick={() => { setCategoryId(item.id); setEditor(undefined); setVolumeOpen(false); }}><span>{t(`gui.glossary.category.${item.id}`)}</span><span className="glossary-category-count">{ruleCount(store.draft, item)}</span></button>)}
        <div className="glossary-nav-divider" /><button type="button" className={volumeOpen ? 'selected' : ''} aria-current={volumeOpen ? 'page' : undefined} disabled={removing} onClick={() => setVolumeOpen(true)}><History size={15} /><span>{t('gui.glossary.volumeView')}</span></button>
      </nav>
      <section className="panel glossary-content" aria-label={t(volumeOpen ? 'gui.glossary.volumeView' : `gui.glossary.category.${category.id}`)}>
        {volumeOpen ? <>
          {timeline.error && <Feedback message={timeline.error} retry={timeline.retry} />}
          {volumeTimeline ? <GlossaryVolumeView timeline={volumeTimeline} animations={animations} rules={shownRules}
            readonly={blocked || store.dirty || store.paused || timeline.stale} onEdit={editVolume} /> : !timeline.error && <Loading />}
        </> : <>
        <header className="glossary-content-heading"><div><h2>{t(`gui.glossary.category.${category.id}`)}</h2><p>{t(`gui.glossary.description.${category.id}`)}</p></div>
          {category.id !== 'terms' && <label className="glossary-checkbox"><input type="checkbox" checked={store.draft[category.switch] === true} disabled={blocked}
            onChange={(event) => store.change(category.switch, event.target.checked)} />{t('gui.glossary.enabled')}</label>}
        </header>
        {store.draft.prompt_dictionary_switch !== true && <p className="glossary-inactive">{t('gui.glossary.masterOff')}</p>}
        {category.source ? <GlossaryTable key={`${store.selected}:${category.id}`} category={category} entries={entries} timeline={timeline.timeline?.entries[category.data]} readonly={contentBlocked} animations={animations} closedLabel={closedLabel}
          onAdd={() => setEditor({})} onEdit={(index) => setEditor({ index, entry: entries[index] })} onDelete={(indices) => { if (!store.busy && !store.dirty && !removing) setDeleting(indices); }} />
          : <div className="glossary-text-editor" data-closed={!!closedLabel}>{closedLabel && <ClosedRuleNotice label={closedLabel} />}<label className="sr-only" htmlFor={`glossary-${category.id}`}>{t(`gui.glossary.category.${category.id}`)}</label>
            <textarea id={`glossary-${category.id}`} disabled={contentBlocked} rows={15} value={String(store.draft[category.data] || '')}
              placeholder={t(`gui.glossary.placeholder.${category.id}`)} onChange={(event) => store.change(category.data, event.target.value)} />
            {Array.isArray(store.draft[`${category.id === 'world' ? 'world_building' : 'writing_style'}_history`]) && (store.draft[`${category.id === 'world' ? 'world_building' : 'writing_style'}_history`] as unknown[]).length > 0 && <p className="muted">{t('gui.glossary.historyHint')}</p>}
          </div>}
        {timeline.error && <Feedback message={timeline.error} retry={timeline.retry} />}
        {store.snapshot.issues.length > 0 && <details className="glossary-issues"><summary>{t('gui.glossary.checkIssues', { count: store.snapshot.issues.length })}</summary>
          <ul>{store.snapshot.issues.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul></details>}
        </>}
      </section>
    </div>}</div>, <GlossaryExtraction api={api} rulesProfile={store.selected} active={active && extractionOpen}
      disabled={store.readonly || !store.snapshot || store.busy || store.dirty || store.paused}
      onMergedTarget={(name) => store.selectProfile(name, true)} onBack={() => setExtractionOpen(false)} />]} />
    {editor && <GlossaryEntryEditor category={category} entry={editor.entry} active={active} onClose={() => setEditor(undefined)} onApply={saveEntry} />}
    {volumeEditor?.entry && <GlossaryEntryEditor category={volumeEditor.category} entry={volumeEditor.entry} active={active}
      title={t('gui.glossary.editVolume', { volume: volumeEditor.volume })} busy={store.busy} error={store.error}
      readOnlyFields={['src', 'original_name']} onClose={() => setVolumeEditor(undefined)} onApply={(entry) => void saveVolume(entry)} />}
    {volumeEditor && !volumeEditor.entry && <GlossaryVolumeTextEditor volume={volumeEditor.volume} label={t(`gui.glossary.category.${volumeEditor.category.id}`)}
      content={volumeEditor.content || ''} busy={store.busy} error={store.error} active={active} onClose={() => setVolumeEditor(undefined)} onApply={(content) => void saveVolume(content)} />}
    {importing && <GlossaryImport api={api} active={active} busy={store.busy} error={store.error} onClose={() => setImporting(false)} parse={store.parse} parseFile={store.parseFile} previewImport={store.importPreview} applyImport={store.applyImport} />}
    {deletingProfile && <GlossaryDialog active={active} busy={store.busy} title={t('gui.management.rules.delete')} onClose={() => setDeletingProfile('')}>
      <p>{t('gui.management.rules.confirmDelete', { name: deletingProfile })}</p>
      {store.error && <Feedback message={store.error} />}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={store.busy} onClick={() => setDeletingProfile('')}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={toolsBlocked} onClick={async () => {
          if (await store.deleteProfile(deletingProfile)) { setDeletingProfile(''); setEditor(undefined); setVolumeOpen(false); }
        }}>{t('gui.management.delete')}</button></footer>
    </GlossaryDialog>}
    {nameAction && <GlossaryDialog active={active} title={t(nameAction === 'copy' ? 'gui.glossary.saveAs' : 'gui.glossary.newProfile')} onClose={() => setNameAction(undefined)} busy={store.busy}>
      <form onSubmit={async (event) => { event.preventDefault(); if (name.trim() && await store.create(name.trim(), nameAction === 'copy')) setNameAction(undefined); }}>
        <div className="field"><label htmlFor="glossary-profile-name">{t('gui.glossary.profileName')}</label><input id="glossary-profile-name" required maxLength={100} autoFocus value={name} onChange={(event) => setName(event.target.value)} /></div>
        {store.error && <Feedback message={store.error} />}<footer className="form-footer"><button type="button" className="secondary-button" disabled={store.busy} onClick={() => setNameAction(undefined)}>{t('gui.glossary.cancel')}</button>
          <button className="primary-button" type="submit" disabled={!name.trim() || store.busy}>{store.busy && <LoaderCircle size={16} className="spin" />}{t('gui.glossary.create')}</button></footer></form>
    </GlossaryDialog>}
    {deleting && <GlossaryDialog active={active} busy={removing} title={t('gui.glossary.deleteTitle')} onClose={() => setDeleting(undefined)}><p className="glossary-dialog-copy">{t('gui.glossary.deleteConfirm', { count: deleting.length })}</p>
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={removing} onClick={() => setDeleting(undefined)}>{t('gui.glossary.cancel')}</button><button type="button" className="primary-button" disabled={removing} onClick={() => void removeEntries()}>{t('gui.glossary.delete')}</button></footer>
    </GlossaryDialog>}
    {(switchTo !== undefined || reloadConfirm) && <GlossaryDialog active={active} title={t('gui.glossary.unsavedTitle')} onClose={() => { setSwitchTo(undefined); setReloadConfirm(false); }} busy={store.busy}>
      <p className="glossary-dialog-copy">{t('gui.glossary.unsavedChanges')}</p><footer className="form-footer"><button type="button" className="secondary-button" onClick={() => { setSwitchTo(undefined); setReloadConfirm(false); }}>{t('gui.glossary.keepEditing')}</button>
        <button type="button" className="primary-button" disabled={store.busy} onClick={async () => { if (switchTo !== undefined) await store.selectProfile(switchTo, true); else await store.reload(true); setSwitchTo(undefined); setReloadConfirm(false); }}>{t('gui.glossary.discard')}</button></footer>
    </GlossaryDialog>}

  </div>;
}
