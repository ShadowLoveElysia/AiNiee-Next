export interface ProofreadSuggestion {
  suggestion_id: string; file_path: string; text_index: number; target_field: string;
  source_text: string; current_translation: string; suggested_translation: string;
  reason: string; severity: string; status: string; was_discarded?: boolean;
  manually_edited?: boolean; completion_reason?: string;
}

export interface ProofreadMarker {
  key: string;
  filePath: string;
  textIndex: number;
  manuallyEdited: boolean;
  suggestions: ProofreadSuggestion[];
}

export function resolveProofreadMarker(markers: ProofreadMarker[], previousKeys: string[], selectedKey: string): ProofreadMarker | undefined {
  const available = new Map(markers.map((marker) => [marker.key, marker]));
  const selected = available.get(selectedKey);
  if (selected) return selected;
  const position = previousKeys.indexOf(selectedKey);
  if (position < 0) return;
  for (const key of previousKeys.slice(position + 1)) {
    const next = available.get(key);
    if (next) return next;
  }
}

export function proofreadMarkerKey(filePath: string, textIndex: number): string {
  return JSON.stringify([filePath, textIndex]);
}

export function isManuallyEditedSuggestion(suggestion: ProofreadSuggestion): boolean {
  return suggestion.manually_edited === true || suggestion.status === 'completed' && suggestion.completion_reason === 'manual_edit';
}

export function proofreadMarkers(suggestions: ProofreadSuggestion[], filter: string, protectedOnly = false): ProofreadMarker[] {
  const markers = new Map<string, ProofreadMarker>();
  for (const suggestion of suggestions) {
    if ((suggestion.status === 'discarded') !== protectedOnly) continue;
    const manuallyEdited = isManuallyEditedSuggestion(suggestion);
    const completedManually = filter === 'pending' && manuallyEdited && !['ignored', 'rejected', 'stale'].includes(suggestion.status);
    if (!protectedOnly && filter !== 'all' && suggestion.status !== filter && !completedManually) continue;
    const key = proofreadMarkerKey(suggestion.file_path, suggestion.text_index);
    let marker = markers.get(key);
    if (!marker) {
      marker = { key, filePath: suggestion.file_path, textIndex: suggestion.text_index, manuallyEdited: false, suggestions: [] };
      markers.set(key, marker);
    }
    marker.manuallyEdited ||= manuallyEdited;
    marker.suggestions.push(suggestion);
  }
  return [...markers.values()];
}
