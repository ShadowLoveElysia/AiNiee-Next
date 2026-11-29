import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronDown, ChevronLeft, ChevronRight, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import type { RuleEntry } from '../api/glossaryContracts';
import type { TimelineEntry } from '../api/glossaryTimeline';
import { useVersionMotion } from '../appearance/useVersionMotion';
import { t } from '../i18n';
import { displayValue, type RuleCategory } from './glossaryFields';
import { GlossaryEntryDetails } from './GlossaryEntryDetails';
import { VolumeTrack } from './VolumeTrack';
import { HorizontalTransition } from './HorizontalTransition';

function EntryRow({ entry, index, category, timeline, readonly, selected, onSelect, onEdit, animations, closedLabel }: {
  entry: RuleEntry; index: number; category: RuleCategory; timeline?: TimelineEntry; readonly: boolean; selected: boolean;
  onSelect: () => void; onEdit: () => void; animations: boolean; closedLabel?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selectedVolume, setSelectedVolume] = useState<number>();
  const badge = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<CSSProperties>({ visibility: 'hidden' });
  const [trackWidth, setTrackWidth] = useState<number>();
  const versions = timeline?.versions || [];
  const volumes = versions.map((version) => version.volume);
  const versionIndex = selectedVolume === undefined ? versions.length - 1 : Math.max(0, volumes.indexOf(selectedVolume));
  const currentVolume = volumes[versionIndex];
  const motion = useVersionMotion(Math.max(0, versionIndex), animations);
  const entryContent = JSON.stringify(entry);
  useEffect(() => { setSelectedVolume(undefined); setExpanded(false); }, [entryContent]);
  useLayoutEffect(() => {
    if (!expanded) return;
    const position = () => {
      const anchor = badge.current?.getBoundingClientRect();
      if (anchor) {
        const style = getComputedStyle(document.body);
        const zoom = Number.parseFloat(style.zoom) || 1;
        const center = anchor.left + anchor.width / 2;
        setTrackWidth(Math.max(52, (2 * Math.min(center - 10, innerWidth - center - 10)) / zoom - 12));
        setPlacement({ left: center / zoom, top: (anchor.top - 10) / zoom, visibility: 'visible' });
      }
    };
    position();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!badge.current?.contains(target) && !popover.current?.contains(target)) setExpanded(false);
    };
    const keyboard = (event: KeyboardEvent) => { if (event.key === 'Escape') { setExpanded(false); badge.current?.focus(); } };
    const leave = () => setExpanded(false);
    const observer = new ResizeObserver(position); if (badge.current) observer.observe(badge.current);
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
    window.addEventListener('hashchange', leave); document.addEventListener('pointerdown', outside); document.addEventListener('keydown', keyboard);
    return () => {
      observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true);
      window.removeEventListener('hashchange', leave); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keyboard);
    };
  }, [expanded]);
  const views = versions.length ? versions.map((version) => <GlossaryEntryDetails key={version.volume} category={category} entry={version.entry} closedLabel={closedLabel} onEdit={readonly ? undefined : onEdit} />)
    : [<GlossaryEntryDetails key="base" category={category} entry={timeline?.latest || entry} closedLabel={closedLabel} onEdit={readonly ? undefined : onEdit} />];
  return <article className={`glossary-entry-row${selected ? ' is-selected' : ''}`} data-entry-index={index} data-closed={!!closedLabel}>
    <div className="glossary-entry-check"><input type="checkbox" aria-label={t('gui.glossary.selectEntry', { name: displayValue(entry[category.source]) })}
      checked={selected} disabled={readonly} onChange={onSelect} /></div>
    <div className="glossary-entry-main"><HorizontalTransition motion={motion} views={views} /></div>
    <div className="glossary-entry-tools">
      <button ref={badge} type="button" className="glossary-volume-badge" aria-expanded={expanded} aria-label={t('gui.glossary.timeline.entryVersions', { name: displayValue(entry[category.source]) })}
        disabled={!versions.length} onClick={() => setExpanded((value) => !value)}>
        <span>{currentVolume === undefined ? t('gui.glossary.timeline.unversioned') : t('gui.glossary.volumeLabel', { volume: currentVolume })}</span>
        {versionIndex === versions.length - 1 && versions.length > 0 && <small>{t('gui.glossary.timeline.latest')}</small>}
        {versions.length > 0 && <ChevronDown size={13} className={expanded ? 'rotated' : ''} />}
      </button>
      <button type="button" className="icon-button" aria-label={t('gui.glossary.editNamed', { name: displayValue(entry[category.source]) })} disabled={readonly} onClick={onEdit}><Pencil size={15} /></button>
    </div>
    {expanded && versions.length > 0 && createPortal(<div ref={popover} className="glossary-entry-version-track" style={placement}><VolumeTrack volumes={volumes} value={currentVolume} maxWidth={trackWidth}
      onChange={setSelectedVolume} label={t('gui.glossary.timeline.entryVersions', { name: displayValue(entry[category.source]) })} animations={animations} motion={motion} /></div>, document.body)}
  </article>;
}

export function GlossaryTable({ category, entries, timeline, readonly, onEdit, onAdd, onDelete, animations = true, closedLabel }: {
  category: RuleCategory; entries: RuleEntry[]; timeline?: TimelineEntry[]; readonly: boolean;
  onEdit: (index: number) => void; onAdd: () => void; onDelete: (indices: number[]) => void; animations?: boolean; closedLabel?: string;
}) {
  const [query, setQuery] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  useEffect(() => setSelected(new Set()), [entries]);
  const versionsByIndex = useMemo(() => new Map(timeline?.map((entry) => [entry.index, entry]) || []), [timeline]);
  const matches = useMemo(() => entries.map((entry, index) => ({ entry, index })).filter(({ entry, index }) => {
    const shown = versionsByIndex.get(index)?.latest || entry;
    if (missingOnly && displayValue(shown[category.target]).trim()) return false;
    return [shown[category.source], shown[category.target], shown.type, shown.info, shown.additional_info, shown.aliases,
      shown.gender, shown.age, shown.personality, shown.speech_style, shown.pronouns, shown.speech_quirks]
      .map(displayValue).join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  }), [entries, category, query, missingOnly, versionsByIndex]);
  const pages = Math.max(1, Math.ceil(matches.length / 30));
  const current = Math.min(page, pages - 1);
  const rows = matches.slice(current * 30, (current + 1) * 30);
  const allSelected = rows.length > 0 && rows.every(({ index }) => selected.has(index));
  const toggle = (index: number) => setSelected((previous) => {
    const next = new Set(previous); if (next.has(index)) next.delete(index); else next.add(index); return next;
  });
  return <>
    <div className="glossary-table-toolbar">
      <label className="settings-search glossary-search"><Search size={16} aria-hidden="true" /><input type="search" value={query}
        aria-label={t('gui.glossary.search')} placeholder={t('gui.glossary.search')} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
      {category.id !== 'exclusions' && <label className="glossary-checkbox"><input type="checkbox" checked={missingOnly}
        onChange={(event) => { setMissingOnly(event.target.checked); setPage(0); }} />{t('gui.glossary.missingOnly')}</label>}
      <div className="glossary-table-actions">
        {selected.size > 0 && <button type="button" className="text-button danger" disabled={readonly} onClick={() => onDelete([...selected])}>
          <Trash2 size={15} />{t('gui.glossary.deleteSelected', { count: selected.size })}</button>}
        <button type="button" className="primary-button" disabled={readonly} onClick={onAdd}><Plus size={17} />{t('gui.glossary.addEntry')}</button>
      </div>
    </div>
    {rows.length === 0 ? <div className="glossary-empty"><span className="empty-icon"><BookOpen size={24} /></span>
      <h2>{t(entries.length ? 'gui.glossary.noMatches' : 'gui.glossary.noEntries')}</h2>
      <p>{t(entries.length ? 'gui.glossary.trySearch' : 'gui.glossary.emptyHint')}</p>
      {!entries.length && <button type="button" className="text-button" onClick={onAdd} disabled={readonly}><Plus size={15} />{t('gui.glossary.addFirst')}</button>}
    </div> : <div className="glossary-entry-list">
      <header className="glossary-list-heading"><label className="glossary-checkbox"><input type="checkbox" aria-label={t('gui.glossary.selectPage')} checked={allSelected} disabled={readonly}
        onChange={() => setSelected((previous) => { const next = new Set(previous); for (const { index } of rows) { if (allSelected) next.delete(index); else next.add(index); } return next; })} />{t('gui.glossary.timeline.entryDetails')}</label>
        <span>{t('gui.glossary.timeline.displayVersion')}</span></header>
      {rows.map(({ entry, index }) => <EntryRow key={index} entry={entry} index={index} category={category} timeline={versionsByIndex.get(index)}
        readonly={readonly} selected={selected.has(index)} onSelect={() => toggle(index)} onEdit={() => onEdit(index)} animations={animations} closedLabel={closedLabel} />)}
    </div>}
    <footer className="glossary-table-footer"><span>{t('gui.glossary.entryCount', { count: matches.length })}</span>
      {pages > 1 && <div className="glossary-pagination"><button type="button" className="icon-button" aria-label={t('gui.glossary.previousPage')} disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft size={17} /></button>
        <span>{current + 1} / {pages}</span><button type="button" className="icon-button" aria-label={t('gui.glossary.nextPage')} disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><ChevronRight size={17} /></button></div>}
    </footer>
  </>;
}
