import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowUp, Check, ChevronRight, FileText, Folder, FolderOpen, Home, LoaderCircle, X } from 'lucide-react';
import { ApiClient, errorMessage } from '../api/client';
import { t } from '../i18n';
import { Feedback } from './Feedback';

export type PathSelectionMode = 'file' | 'directory' | 'any';
interface PathEntry { name: string; path: string; kind: 'file' | 'directory' }
interface DirectoryListing {
  path: string; parent: string | null; selected_path: string | null;
  entries: PathEntry[]; locations: { name: string; path: string }[];
  next_offset: number | null; truncated: boolean;
}
interface SelectionGesture {
  pointerId: number; startX: number; startY: number; lastIndex: number;
  checked: boolean; moved: boolean;
}

const locationKeys: Record<string, string> = {
  '项目目录': 'gui.path.projectDirectory',
  '用户目录': 'gui.path.userDirectory',
  '文件系统': 'gui.path.fileSystem',
};
const locationLabel = (name: string) => locationKeys[name] ? t(locationKeys[name]) : name;

export function PathPicker({ api, mode = 'directory', initialPath = '', title = t('gui.path.title'), onSelect, onSelectMany, onClose }: {
  api: ApiClient; mode?: PathSelectionMode; initialPath?: string; title?: string;
  onSelect: (path: string) => void; onClose: () => void;
  onSelectMany?: (paths: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const entries = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const anchor = useRef<string | undefined>(undefined);
  const gesture = useRef<SelectionGesture | undefined>(undefined);
  const suppressClick = useRef(false);
  const suppressDoubleClick = useRef(false);
  const clickReset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [listing, setListing] = useState<DirectoryListing>();
  const [location, setLocation] = useState(initialPath);
  const [selected, setSelected] = useState<PathEntry>();
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const finishGesture = () => {
    const current = gesture.current;
    gesture.current = undefined;
    if (!current) return;
    if (current.moved) {
      suppressClick.current = true;
      suppressDoubleClick.current = true;
      clearTimeout(clickReset.current);
      clickReset.current = setTimeout(() => { suppressClick.current = false; }, 0);
    }
    if (entries.current?.hasPointerCapture(current.pointerId)) entries.current.releasePointerCapture(current.pointerId);
  };
  const browse = async (path: string, hidden = showHidden, offset = 0) => {
    finishGesture(); anchor.current = undefined;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError(''); setSelected(undefined);
    const query = new URLSearchParams({ path, show_hidden: String(hidden), directories_only: String(mode === 'directory'), offset: String(offset) });
    try {
      const result = await api.request<DirectoryListing>(`/files/browse?${query}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setListing(result); setLocation(result.path);
      if (result.selected_path) setSelected({ path: result.selected_path, name: result.selected_path.split(/[\\/]/).pop() || result.selected_path, kind: 'file' });
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { if (request.current === controller) { request.current = null; setLoading(false); } }
  };
  useEffect(() => {
    const element = dialog.current; element?.showModal(); void browse(initialPath);
    const leave = () => onClose();
    const endPointer = (event: PointerEvent) => { if (gesture.current?.pointerId === event.pointerId) finishGesture(); };
    const blur = () => finishGesture();
    window.addEventListener('hashchange', leave);
    window.addEventListener('pointerup', endPointer, true);
    window.addEventListener('pointercancel', endPointer, true);
    window.addEventListener('blur', blur);
    return () => {
      finishGesture(); clearTimeout(clickReset.current); request.current?.abort(); element?.close();
      window.removeEventListener('hashchange', leave);
      window.removeEventListener('pointerup', endPointer, true);
      window.removeEventListener('pointercancel', endPointer, true);
      window.removeEventListener('blur', blur);
    };
  }, []);
  const selectedPath = selected && (mode !== 'file' || selected.kind === 'file') ? selected.path
    : mode !== 'file' ? listing?.path : undefined;
  const locationChanged = !!listing && location !== listing.path;
  const selectionBlocked = () => loading || !!error || locationChanged || !!request.current;
  const paintRange = (first: number, last: number, checked: boolean) => {
    const paths = listing?.entries.slice(Math.min(first, last), Math.max(first, last) + 1)
      .filter((entry) => mode !== 'file' || entry.kind === 'file').map((entry) => entry.path) || [];
    setSelectedPaths((previous) => {
      const next = new Set(previous);
      let changed = false;
      for (const path of paths) {
        if (next.has(path) === checked) continue;
        changed = true;
        if (checked) next.add(path); else next.delete(path);
      }
      return changed ? [...next] : previous;
    });
  };
  const checkEntry = (entry: PathEntry, index: number, checked: boolean, range: boolean) => {
    if (!onSelectMany || selectionBlocked() || (mode === 'file' && entry.kind !== 'file')) return;
    const anchored = range ? listing?.entries.findIndex((item) => item.path === anchor.current) ?? -1 : -1;
    paintRange(anchored < 0 ? index : anchored, index, checked);
    if (anchored < 0) anchor.current = entry.path;
  };
  const beginSelection = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!onSelectMany || selectionBlocked() || event.pointerType !== 'mouse' || event.button !== 0 || !event.isPrimary) return;
    clearTimeout(clickReset.current); suppressClick.current = false; suppressDoubleClick.current = false;
    const target = event.target instanceof Element ? event.target : undefined;
    if (target?.closest('[data-path-navigate]')) return;
    const row = target?.closest<HTMLElement>('[data-path-index]');
    const index = Number(row?.dataset.pathIndex);
    const entry = row && event.currentTarget.contains(row) ? listing?.entries[index] : undefined;
    if (!entry || (mode === 'file' && entry.kind !== 'file')) return;
    const anchored = event.shiftKey ? listing?.entries.findIndex((item) => item.path === anchor.current) ?? -1 : -1;
    gesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      lastIndex: anchored < 0 ? index : anchored, checked: !selectedPaths.includes(entry.path), moved: false };
    if (anchored < 0) anchor.current = entry.path;
  };
  const moveSelection = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!onSelectMany || selectionBlocked() || !(event.buttons & 1)) { finishGesture(); return; }
    if (!current.moved && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 4) return;
    current.moved = true;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-path-index]');
    const index = Number(row?.dataset.pathIndex);
    if (!row || !event.currentTarget.contains(row) || !listing?.entries[index]) return;
    paintRange(current.lastIndex, index, current.checked);
    current.lastIndex = index;
  };
  const choose = () => {
    if (loading || error || locationChanged) return;
    if (onSelectMany && selectedPaths.length) onSelectMany(selectedPaths);
    else if (selectedPath) onSelect(selectedPath);
  };

  return <dialog ref={dialog} className="path-picker" aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="dialog-heading"><div><h2>{title}</h2><p className="path-picker-hint">{t('gui.path.hostHint')}</p></div>
      <button type="button" className="icon-button" aria-label={t('gui.path.close')} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="path-picker-body">
      <div className="path-picker-toolbar">
        <button type="button" className="icon-button" title={t('gui.path.projectDirectory')} aria-label={t('gui.path.openProject')} onClick={() => void browse('')}><Home size={18} /></button>
        <button type="button" className="icon-button" title={t('gui.path.parentDirectory')} aria-label={t('gui.path.openParent')} disabled={!listing?.parent || loading}
          onClick={() => listing?.parent && void browse(listing.parent)}><ArrowUp size={18} /></button>
        <input aria-label={t('gui.path.location')} value={location} onChange={(event) => setLocation(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void browse(location); } }} />
        <button type="button" className="secondary-button" disabled={loading} onClick={() => void browse(location)}>{t('gui.path.go')}</button>
      </div>
      <div className="path-picker-locations">
        {listing?.locations.map((item) => <button type="button" key={item.path} className="text-button" title={item.path} onClick={() => void browse(item.path)}>{locationLabel(item.name)}</button>)}
        <label><input type="checkbox" checked={showHidden} onChange={(event) => { setShowHidden(event.target.checked); void browse(listing?.path || '', event.target.checked); }} />{t('gui.path.showHidden')}</label>
      </div>
      {error && <Feedback message={error} retry={() => void browse(location)} />}
      <div ref={entries} className="path-picker-entries" aria-busy={loading} aria-label={t('gui.path.contents')}
        style={onSelectMany ? { userSelect: 'none' } : undefined} onPointerDown={beginSelection} onPointerMove={moveSelection}
        onLostPointerCapture={finishGesture} onDragStart={(event) => { if (onSelectMany) event.preventDefault(); }}
        onClickCapture={(event) => {
          if (suppressClick.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; }
        }} onDoubleClickCapture={(event) => {
          if (onSelectMany && suppressDoubleClick.current) { event.preventDefault(); event.stopPropagation(); }
        }}>
        {loading && <div className="loading" role="status"><LoaderCircle size={16} className="spin" />{t('gui.path.reading')}</div>}
        {!loading && !error && listing?.entries.length === 0 && <p className="muted path-picker-empty">{t('gui.path.empty')}</p>}
        {!error && listing?.entries.map((entry, index) => <div key={entry.path + entry.name} data-path-index={index} className={`path-picker-entry ${selected?.path === entry.path || selectedPaths.includes(entry.path) ? 'selected' : ''}`}>
          {onSelectMany && <input type="checkbox" checked={selectedPaths.includes(entry.path)} disabled={loading || locationChanged || (mode === 'file' && entry.kind !== 'file')}
            aria-label={t('gui.path.selectFile') + ': ' + entry.name} onChange={(event) => {
              if (suppressClick.current) return;
              checkEntry(entry, index, event.target.checked, 'shiftKey' in event.nativeEvent && event.nativeEvent.shiftKey === true);
            }} />}
          <button type="button" className="path-entry-name" disabled={loading || locationChanged} aria-pressed={selected?.path === entry.path}
            onClick={(event) => {
              if (selectionBlocked()) return;
              if (onSelectMany && event.shiftKey) checkEntry(entry, index, true, true);
              else { setSelected(entry); if (onSelectMany) anchor.current = entry.path; }
            }} onDoubleClick={() => {
              if (selectionBlocked()) return;
              if (entry.kind === 'directory') void browse(entry.path); else onSelect(entry.path);
            }}>
            {entry.kind === 'directory' ? <Folder size={18} /> : <FileText size={18} />}<span title={entry.path}>{entry.name}</span>
          </button>
          {entry.kind === 'directory' && <button type="button" data-path-navigate disabled={loading} className="icon-button" aria-label={t('gui.path.openFolder', { name: entry.name })} onClick={() => void browse(entry.path)}><ChevronRight size={17} /></button>}
        </div>)}
      </div>
      {listing && !error && <div className="path-picker-pagination">
        <button type="button" className="text-button" disabled={loading} onClick={() => void browse(listing.path)}>{t('gui.path.firstPage')}</button>
        {listing.next_offset !== null && <button type="button" className="text-button" disabled={loading} onClick={() => void browse(listing.path, showHidden, listing.next_offset!)}>{t('gui.path.nextPage')}</button>}
        {listing.truncated && <span className="muted">{t('gui.path.truncated')}</span>}
      </div>}
    </div>
    <footer className="dialog-footer path-picker-footer">
      <span className="path-picker-selected" title={selectedPath}>{onSelectMany && selectedPaths.length ? t('gui.batch.selectedCount', { count: selectedPaths.length }) : selectedPath || t('gui.path.chooseFile')}</span>
      <button type="button" className="secondary-button" onClick={onClose}>{t('gui.common.cancel')}</button>
      <button type="button" className="primary-button" disabled={(!selectedPath && !selectedPaths.length) || loading || !!error || locationChanged} onClick={choose}>
        {mode === 'file' || selected?.kind === 'file' || selectedPaths.length ? <Check size={16} /> : <FolderOpen size={16} />}
        {t(onSelectMany && selectedPaths.length ? 'gui.batch.selectFiles' : mode === 'file' || selected?.kind === 'file' ? 'gui.path.selectFile' : 'gui.path.selectDirectory')}
      </button>
    </footer>
  </dialog>;
}
