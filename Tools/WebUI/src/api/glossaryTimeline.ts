import type { RuleEntry } from './glossaryContracts';

export interface TimelineEntry {
  index: number;
  base: RuleEntry;
  identity: RuleEntry;
  volumes: number[];
  versions: { volume: number; entry: RuleEntry }[];
  latest: RuleEntry;
  latest_volume: number | null;
  legacy_reference: boolean;
}

export interface TimelineText {
  base: string;
  volumes: number[];
  versions: { volume: number; content: string }[];
  latest: string;
  latest_volume: number | null;
}

export interface GlossaryTimeline {
  revision: string;
  profile: string;
  rules_profile: string;
  volumes: number[];
  entries: Record<string, TimelineEntry[]>;
  texts: Record<string, TimelineText>;
}

export function entryAtVolume(entry: TimelineEntry, volume: number): RuleEntry {
  if (!entry.versions.length && !entry.volumes.length) return entry.latest;
  for (let index = entry.versions.length - 1; index >= 0; index--) {
    if (entry.versions[index].volume <= volume) return entry.versions[index].entry;
  }
  return entry.identity;
}

export function textAtVolume(text: TimelineText | undefined, volume: number): string {
  if (text && !text.versions.length && !text.volumes.length) return text.latest;
  if (text) for (let index = text.versions.length - 1; index >= 0; index--) {
    if (text.versions[index].volume <= volume) return text.versions[index].content;
  }
  return '';
}

export interface VolumeProjection { entries: { entry: TimelineEntry; shown: RuleEntry; marked: boolean; future: boolean }[]; text: string; marked: boolean; future: boolean }
const projections = new WeakMap<GlossaryTimeline, Map<string, VolumeProjection>>();

export function projectVolume(timeline: GlossaryTimeline, dataKey: string, volume?: number): VolumeProjection {
  let cache = projections.get(timeline);
  if (!cache) { cache = new Map(); projections.set(timeline, cache); }
  const key = `${dataKey}:${volume ?? 'latest'}`;
  const known = cache.get(key);
  if (known) return known;
  const text = timeline.texts[dataKey];
  const projection: VolumeProjection = {
    entries: (timeline.entries[dataKey] || []).map((entry) => ({ entry,
      shown: volume === undefined ? entry.latest : entryAtVolume(entry, volume),
      marked: volume !== undefined && entry.volumes.includes(volume),
      future: volume !== undefined && entry.versions.length > 0 && entry.versions[0].volume > volume,
    })),
    text: volume === undefined ? text?.latest || '' : textAtVolume(text, volume),
    marked: volume !== undefined && !!text?.volumes.includes(volume),
    future: volume !== undefined && !!text?.versions.length && text.versions[0].volume > volume,
  };
  cache.set(key, projection);
  if (cache.size > 72) cache.delete(cache.keys().next().value!);
  return projection;
}
