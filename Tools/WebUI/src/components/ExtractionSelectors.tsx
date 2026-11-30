import { useState } from 'react';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import type { useGlossaryExtraction } from '../api/useGlossaryExtraction';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { GroupedSelect } from './GroupedSelect';

type Store = ReturnType<typeof useGlossaryExtraction>;
const fileLabel = (name: string) => name.endsWith('.json') ? name : `${name}.json`;

function CreateProfileDialog({ kind, active, profiles = [], initialBase = '', busy, error, onClose, onCreate }: {
  kind: 'settings' | 'rules'; active: boolean; profiles?: string[]; initialBase?: string; busy: boolean; error: string;
  onClose: () => void; onCreate: (name: string, base: string) => Promise<boolean>;
}) {
  const [name, setName] = useState('');
  const [base, setBase] = useState(initialBase);
  return <GlossaryDialog title={t(kind === 'settings' ? 'gui.extraction.createConfig' : 'gui.extraction.createTarget')} active={active} busy={busy} onClose={onClose}>
    <form onSubmit={async (event) => { event.preventDefault(); if (name.trim() && !busy && await onCreate(name.trim(), base)) onClose(); }}>
      <div className="field"><label htmlFor="extraction-new-profile">{t('gui.glossary.profileName')}</label><input id="extraction-new-profile" autoFocus required maxLength={100} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></div>
      {kind === 'settings' && <div className="field"><label htmlFor="extraction-profile-base">{t('gui.extraction.baseConfig')}</label><select id="extraction-profile-base" value={base} disabled={busy} onChange={(event) => setBase(event.target.value)}><option value="">{t('gui.workspace.currentProfile')}</option>{profiles.map((profile) => <option key={profile} value={profile}>{profile.replace(/\.json$/, '')}</option>)}</select><span className="field-hint">{t('gui.extraction.baseConfigHint')}</span></div>}
      {error && <Feedback message={error} />}<footer className="form-footer"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{t('gui.common.cancel')}</button>
        <button type="submit" className="primary-button" disabled={busy || !name.trim()}>{busy && <LoaderCircle size={16} className="spin" />}{t('gui.extraction.createAndSelect')}</button></footer>
    </form>
  </GlossaryDialog>;
}

export function ExtractionProfileSelect({ store, active }: { store: Store; active: boolean }) {
  const [creating, setCreating] = useState(false);
  const names = [...new Set([...(store.profiles.data || []), ...(store.profile ? [store.profile] : [])])];
  return <>
    <div className="field"><label htmlFor="extraction-profile">{t('gui.extraction.configLabel')}</label><GroupedSelect id="extraction-profile" label={t('gui.extraction.configLabel')}
      value={store.profile} active={active} disabled={store.busy} onSelect={(name) => store.setProfile(name)} onCreate={() => setCreating(true)} createLabel={t('gui.extraction.createConfig')}
      groups={[{ label: t('gui.extraction.configGroup'), options: [{ value: '', label: t('gui.workspace.currentProfile') }, ...names.map((name) => ({ value: name, label: name.replace(/\.json$/, '') }))] }]} /></div>
    {creating && <CreateProfileDialog kind="settings" active={active} profiles={names} initialBase={store.profile} busy={store.creatingProfile} error={store.profileError}
      onClose={() => setCreating(false)} onCreate={store.createProfile} />}
  </>;
}

export function ExtractionMergeSelect({ store, active, canMerge }: { store: Store; active: boolean; canMerge: boolean }) {
  const [creating, setCreating] = useState(false);
  const targets = store.targets;
  return <div className="extraction-merge-control"><div className="extraction-merge-split">
    <button type="button" className="primary-button" disabled={store.busy || targets.readonly || !canMerge || !targets.selected || targets.selected === 'None'} onClick={() => void store.prepareMerge()}>{t('gui.extraction.merge')}</button>
    <GroupedSelect className="merge-target-picker" label={t('gui.extraction.selectTarget')} value={targets.selected} active={active} disabled={store.busy}
      triggerContent={<ChevronDown size={16} />} onSelect={(name) => { store.setPreview(undefined); void targets.selectProfile(name, true); }}
      onCreate={() => setCreating(true)} createLabel={t('gui.extraction.createTarget')}
      groups={[{ label: t('gui.extraction.targetGroup'), options: targets.profiles.filter((name) => name !== 'None').map((name) => ({ value: name, label: t('gui.extraction.mergeInto', { file: fileLabel(name) }) })) }]} />
  </div><span className="extraction-current-target">{t('gui.extraction.currentTarget', { file: targets.selected && targets.selected !== 'None' ? fileLabel(targets.selected) : t('gui.glossary.chooseProfile') })}</span>
    {creating && <CreateProfileDialog kind="rules" active={active} busy={targets.busy} error={targets.error} onClose={() => setCreating(false)} onCreate={(name) => targets.create(name, false)} />}
  </div>;
}
