import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef } from 'react';
import type { ProofreadMarker } from '../api/proofreadMarkers';
import { t } from '../i18n';
import { VolumeTrack } from './VolumeTrack';

export function ProofreadMarkerTrack({ markers, selectedKey, protectedItems = false, disabled, loading, onSelect, onLocate }: {
  markers: ProofreadMarker[]; selectedKey?: string | null; protectedItems?: boolean; disabled: boolean; loading: boolean;
  onSelect: (key: string) => void; onLocate: (marker: ProofreadMarker) => void;
}) {
  const index = selectedKey === undefined && markers.length ? 0 : markers.findIndex((marker) => marker.key === selectedKey);
  const previousIndex = useRef(0);
  if (index >= 0) previousIndex.current = index;
  const focusIndex = Math.min(previousIndex.current, Math.max(0, markers.length - 1));
  const text = (name: string, values?: Record<string, string | number>) => t(`gui.cacheEditor.proofread.${name}`, values);
  const activate = (position: number) => {
    const marker = markers[position];
    if (!disabled && !loading && marker) { onSelect(marker.key); onLocate(marker); }
  };
  return <div className={`proofread-marker-track${protectedItems ? ' is-protected' : ''}${index < 0 ? ' is-unselected' : ''}`} aria-busy={loading}>
    <div className="proofread-marker-heading"><strong>{text(protectedItems ? 'protectedSuggestions' : 'markers')}</strong>
      {index >= 0 && <span className="muted">{text(protectedItems ? 'selectedProtected' : 'selectedMarker', { index: index + 1, total: markers.length })}</span>}</div>
    {!markers.length ? <p className="field-hint">{text(protectedItems ? 'noProtected' : 'noMarkers')}</p> : <div className="proofread-marker-navigation">
      <button type="button" className="icon-button" disabled={disabled || loading || index === 0} aria-label={text('previousMarker')} onClick={() => activate(index < 0 ? focusIndex : index - 1)}><ChevronLeft size={16} /></button>
      <VolumeTrack volumes={markers.map((_, position) => position + 1)} value={index + 1} focusIndex={focusIndex} disabled={disabled || loading} layout="inline"
        label={text(protectedItems ? 'protectedSuggestions' : 'markers')} onChange={(value) => onSelect(markers[value - 1].key)}
        onActivate={(value) => activate(value - 1)}
        getStop={(_, position) => {
          const marker = markers[position];
          const label = text(protectedItems ? 'protectedLabel' : 'markerLabel', { index: position + 1, file: marker.filePath, line: marker.textIndex });
          return { label: `${label}${marker.manuallyEdited ? ` · ${text('manuallyEdited')}` : ''}`, completed: marker.manuallyEdited };
        }} />
      <button type="button" className="icon-button" disabled={disabled || loading || index < 0 || index + 1 >= markers.length} aria-label={text('nextMarker')} onClick={() => activate(index + 1)}><ChevronRight size={16} /></button>
    </div>}
    <p className="field-hint">{text(protectedItems ? 'protectedHint' : 'markersHint')}</p>
  </div>;
}
