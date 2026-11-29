import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useVersionMotion } from '../appearance/useVersionMotion';
import { entryAtVolume, textAtVolume, type GlossaryTimeline } from '../api/glossaryTimeline';
import type { RuleEntry, Rules } from '../api/glossaryContracts';
import { t } from '../i18n';
import { ClosedRuleNotice, GlossaryEntryDetails } from './GlossaryEntryDetails';
import { GlossaryVolumeNotice } from './GlossaryVolumeNotice';
import { HorizontalTransition } from './HorizontalTransition';
import { VolumeTrack } from './VolumeTrack';
import { closedRuleLabel, RULE_CATEGORIES, type CategoryId, type RuleCategory } from './glossaryFields';

export interface VolumeEditTarget { category: RuleCategory; volume: number; index?: number; entry?: RuleEntry; content?: string }

function VolumeContent({ timeline, category, volume, markedOnly, closedLabel, readonly, onEdit }: {
  timeline: GlossaryTimeline; category: RuleCategory; volume?: number; markedOnly: boolean; closedLabel?: string;
  readonly: boolean; onEdit: (target: VolumeEditTarget) => void;
}) {
  if (!category.source) {
    const text = timeline.texts[category.data];
    const marked = volume !== undefined && !!text?.volumes.includes(volume);
    if (markedOnly && !marked) return <p className="glossary-volume-empty">{t('gui.glossary.timeline.noMarked')}</p>;
    const content = volume === undefined ? text?.latest || '' : textAtVolume(text, volume);
    const future = volume !== undefined && !!text?.versions.length && text.versions[0].volume > volume;
    const editable = marked && !closedLabel && !readonly && volume !== undefined;
    return <article className="glossary-volume-entry glossary-volume-text" data-marked={marked} data-closed={!!closedLabel}>
      {editable && <button type="button" className="icon-button glossary-volume-edit" aria-label={t('gui.glossary.editVolume', { volume })}
        onClick={() => onEdit({ category, volume, content })}><Pencil size={15} /></button>}
      {closedLabel && <ClosedRuleNotice label={closedLabel} />}
      {volume !== undefined && !marked && <GlossaryVolumeNotice volume={volume} />}
      {content ? <p className="glossary-volume-text-content">{content}</p>
        : <p className="muted">{t(future ? 'gui.glossary.timeline.future' : 'gui.glossary.timeline.noContent')}</p>}
    </article>;
  }
  const entries = (timeline.entries[category.data] || []).filter((entry) => !markedOnly || volume !== undefined && entry.volumes.includes(volume));
  if (!entries.length) return <p className="glossary-volume-empty">{t(markedOnly ? 'gui.glossary.timeline.noMarked' : 'gui.glossary.noMatches')}</p>;
  return <div className="glossary-volume-list">{entries.map((entry) => {
    const marked = volume !== undefined && entry.volumes.includes(volume);
    const future = volume !== undefined && entry.versions.length > 0 && entry.versions[0].volume > volume;
    const shown = volume === undefined ? entry.latest : entryAtVolume(entry, volume);
    const editable = marked && !closedLabel && !readonly && !entry.legacy_reference && volume !== undefined;
    const edit = () => { if (editable) onEdit({ category, volume, index: entry.index, entry: shown }); };
    return <article className="glossary-volume-entry" key={entry.index} data-entry-index={entry.index} data-marked={marked} data-closed={!!closedLabel}>
      {editable && <button type="button" className="icon-button glossary-volume-edit" aria-label={t('gui.glossary.editVolume', { volume })} onClick={edit}><Pencil size={15} /></button>}
      {volume !== undefined && !marked && <GlossaryVolumeNotice volume={volume} />}
      <GlossaryEntryDetails category={category} entry={shown} closedLabel={closedLabel} onEdit={editable ? edit : undefined} />
      {future && <p className="glossary-volume-future muted">{t('gui.glossary.timeline.future')}</p>}
    </article>;
  })}</div>;
}

export function GlossaryVolumeView({ timeline, animations, rules, readonly, onEdit }: {
  timeline: GlossaryTimeline; animations: boolean; rules: Rules; readonly: boolean; onEdit: (target: VolumeEditTarget) => void;
}) {
  const [selectedVolume, setSelectedVolume] = useState<number>();
  const [selectedProfile, setSelectedProfile] = useState(timeline.rules_profile);
  const [categoryId, setCategoryId] = useState<CategoryId>('terms');
  const [markedOnly, setMarkedOnly] = useState(false);
  const profileChanged = selectedProfile !== timeline.rules_profile;
  if (profileChanged) { setSelectedProfile(timeline.rules_profile); setSelectedVolume(undefined); }
  const volume = !profileChanged && selectedVolume !== undefined && timeline.volumes.includes(selectedVolume)
    ? selectedVolume : timeline.volumes[timeline.volumes.length - 1];
  const target = Math.max(0, timeline.volumes.indexOf(volume));
  const motion = useVersionMotion(target, animations);
  const category = RULE_CATEGORIES.find((item) => item.id === categoryId)!;
  const closedLabel = closedRuleLabel(rules, category);
  const filterMarked = markedOnly && timeline.volumes.length > 0;
  const count = (item: RuleCategory) => {
    if (item.source) return (timeline.entries[item.data] || []).filter((entry) => !filterMarked || volume !== undefined && entry.volumes.includes(volume)).length;
    const text = timeline.texts[item.data];
    if (filterMarked && !(volume !== undefined && text?.volumes.includes(volume))) return 0;
    return (volume === undefined ? text?.latest : textAtVolume(text, volume))?.trim() ? 1 : 0;
  };
  return <div className="glossary-volume-view">
    <header className="glossary-volume-heading"><h2>{t('gui.glossary.volumeView')}</h2>
      <label className="glossary-checkbox"><input type="checkbox" checked={filterMarked} disabled={!timeline.volumes.length}
        onChange={(event) => setMarkedOnly(event.target.checked)} />{t('gui.glossary.timeline.markedOnly')}</label>
    </header>
    <div className="glossary-volume-toolbar">
      {timeline.volumes.length > 0 ? <VolumeTrack volumes={timeline.volumes} value={volume} onChange={setSelectedVolume}
        label={t('gui.glossary.timeline.volumeTrack')} animations={animations} motion={motion} layout="inline" />
        : <p className="glossary-volume-no-volumes">{t('gui.glossary.timeline.noVolumes')}</p>}
    </div>
    <nav className="glossary-volume-categories" aria-label={t('gui.glossary.categories')}>
      {RULE_CATEGORIES.map((item) => <button type="button" key={item.id} aria-pressed={item.id === categoryId}
        className={item.id === categoryId ? 'selected' : ''} onClick={() => setCategoryId(item.id)}>
        <span>{t(`gui.glossary.category.${item.id}`)}</span><span className="glossary-category-count">{count(item)}</span>
      </button>)}
    </nav>
    {timeline.volumes.length > 0 ? <HorizontalTransition motion={motion} className="glossary-volume-pages"
      views={timeline.volumes.map((item) => <VolumeContent key={`${timeline.rules_profile}:${category.id}:${item}`} timeline={timeline}
        category={category} volume={item} markedOnly={filterMarked} closedLabel={closedLabel} readonly={readonly} onEdit={onEdit} />)} />
      : <VolumeContent timeline={timeline} category={category} markedOnly={false} closedLabel={closedLabel} readonly={readonly} onEdit={onEdit} />}
  </div>;
}
