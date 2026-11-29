import { useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';
import { ChevronDown, GripVertical, Plus, Search } from 'lucide-react';
import type { Provider, ProviderTemplate } from '../api/providerContracts';
import { t } from '../i18n';
import { ProviderLogo } from './ProviderLogo';

const OFFICIAL_CHANNELS = ['openai', 'anthropic', 'google', 'deepseek', 'dashscope', 'zhipu', 'moonshot', 'volcengine'];
type Group = 'custom' | 'common' | 'other';
interface ListItem { provider: ProviderTemplate; configured: boolean; group: Group }
export const isCustomProvider = (provider: ProviderTemplate) => provider.group === 'custom' || provider.id === 'custom' || provider.id.startsWith('custom_');

export function ProviderList({ providers, catalog, order, selectedId, templateId, busy, reorderDisabled, onSelect, onReorder, onAdd }: {
  providers: Provider[]; catalog: ProviderTemplate[]; order: string[]; selectedId: string; templateId?: string;
  busy: boolean; reorderDisabled: boolean; onSelect: (provider: ProviderTemplate, configured: boolean) => void;
  onReorder: (ids: string[]) => Promise<boolean>; onAdd: () => void;
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState<string>();
  const [dropTarget, setDropTarget] = useState<string>();
  const items = useMemo(() => {
    const configured = new Set(providers.map((item) => item.id));
    const merged = [...providers, ...catalog.filter((item) => !configured.has(item.id))];
    const rank = new Map(order.map((id, index) => [id, index]));
    return merged.map((provider): ListItem => ({ provider, configured: configured.has(provider.id), group: isCustomProvider(provider) ? 'custom'
      : OFFICIAL_CHANNELS.includes(provider.id) ? 'common' : 'other' })).sort((left, right) => {
      const leftRank = rank.get(left.provider.id), rightRank = rank.get(right.provider.id);
      if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank;
      if (leftRank !== undefined || rightRank !== undefined) return leftRank === undefined ? 1 : -1;
      return OFFICIAL_CHANNELS.indexOf(left.provider.id) - OFFICIAL_CHANNELS.indexOf(right.provider.id);
    });
  }, [providers, catalog, order]);
  const matching = items.filter(({ provider }) => `${provider.name} ${provider.id} ${provider.api_url}`.toLowerCase().includes(query.trim().toLowerCase()));
  const grouped = (group: Group) => matching.filter((item) => item.group === group);
  const move = async (from: string, to: string) => {
    if (reorderDisabled || from === to) return;
    const source = items.find((item) => item.provider.id === from), target = items.find((item) => item.provider.id === to);
    if (!source || !target || source.group !== target.group) return;
    const ids = items.map((item) => item.provider.id);
    const fromIndex = ids.indexOf(from), toIndex = ids.indexOf(to);
    ids.splice(fromIndex, 1); ids.splice(toIndex, 0, from);
    await onReorder(ids);
  };
  const drop = (event: DragEvent, item: ListItem) => {
    event.preventDefault();
    const from = dragging;
    setDragging(undefined); setDropTarget(undefined);
    if (from) void move(from, item.provider.id);
  };
  const keyboard = (event: KeyboardEvent, item: ListItem) => {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || reorderDisabled) return;
    event.preventDefault();
    const group = items.filter((row) => row.group === item.group);
    const next = group[group.findIndex((row) => row.provider.id === item.provider.id) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (next) void move(item.provider.id, next.provider.id);
  };
  const row = (item: ListItem) => {
    const provider = item.provider;
    const selected = item.configured ? !templateId && selectedId === provider.id : templateId === provider.id;
    const used = item.configured && providers.find((value) => value.id === provider.id)?.selected_for.length;
    return <div key={provider.id} className={`provider-sort-row${dropTarget === provider.id ? ' drop-target' : ''}${dragging === provider.id ? ' is-dragging' : ''}`}
      data-provider-id={provider.id} data-provider-group={item.group}
      onDragOver={(event) => {
        if (!reorderDisabled && items.find((row) => row.provider.id === dragging)?.group === item.group) {
          event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropTarget(provider.id);
        }
      }} onDrop={(event) => drop(event, item)}>
      <button type="button" className="provider-sort-handle" draggable={!reorderDisabled} disabled={reorderDisabled}
        aria-label={t('gui.providers.dragReorder')} title={t('gui.providers.dragReorder')} onKeyDown={(event) => keyboard(event, item)}
        onDragStart={(event) => { setDragging(provider.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', provider.id); }}
        onDragEnd={() => { setDragging(undefined); setDropTarget(undefined); }}><GripVertical size={14} /></button>
      <button type="button" className={`provider-list-item${selected ? ' selected' : ''}`} disabled={busy} onClick={() => onSelect(provider, item.configured)}>
        <ProviderLogo id={provider.icon} name={provider.name} /><span><strong>{provider.name}</strong><small>{provider.model || provider.api_format}</small></span>
        {used ? <span className="provider-active-dot" aria-label={t('gui.providers.inUse')} /> : !item.configured && <Plus size={14} />}
      </button>
    </div>;
  };
  const others = grouped('other');
  const showOthers = expanded || !!query.trim();
  return <aside className="panel provider-sidebar">
    <label className="settings-search provider-search"><Search size={16} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('gui.providers.search')} placeholder={t('gui.providers.search')} /></label>
    <div className="provider-list-scroll">
      <section className="provider-list-group" data-group="custom"><div className="provider-group-heading"><h2 className="provider-list-label">{t('gui.providers.customProviders')}</h2>
        <button type="button" className="icon-button" disabled={busy || reorderDisabled} aria-label={t('gui.providers.addProvider')} onClick={onAdd}><Plus size={14} /></button></div>
        {grouped('custom').map(row)}</section>
      {grouped('common').length > 0 && <section className="provider-list-group" data-group="common"><h2 className="provider-list-label">{t('gui.providers.commonProviders')}</h2>{grouped('common').map(row)}</section>}
      {others.length > 0 && <section className="provider-list-group" data-group="other"><button type="button" className="provider-group-toggle" aria-expanded={showOthers} onClick={() => setExpanded((value) => !value)}>
        <span>{t('gui.providers.otherProviders')}</span><small>{others.length}</small><ChevronDown size={14} className={showOthers ? 'rotated' : ''} /></button>
        {showOthers && others.map(row)}</section>}
      {!matching.length && <p className="provider-list-empty">{t('gui.providers.noMatches')}</p>}
    </div>
  </aside>;
}
