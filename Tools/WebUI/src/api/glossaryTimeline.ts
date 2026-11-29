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
