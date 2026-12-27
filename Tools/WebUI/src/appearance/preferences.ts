import { browserPlatform, type PreferenceStorage } from '../platform/adapter';
import { DEFAULT_LOCALE, isLocale, type Locale } from '../i18n';
import { fontPresets, punctuationModes, type LetteringOptions, type Recognition, type TextDirection, type Workflow } from '../pages/manga/api';

export type Theme = 'system' | 'light' | 'dark';
export type SidebarMode = 'auto' | 'fixed';
export type MangaPreset = 'light' | 'recommended' | 'quality' | 'highres';
export interface MangaPreferences {
  lettering: LetteringOptions;
  autoRepair: boolean; workflow: Workflow;
  ocr: 'auto' | Recognition; direction: TextDirection; maxCalls: number;
  preset: MangaPreset; device: 'auto' | 'cpu' | 'cuda'; hayaiPrecision: 'int8' | 'fp32';
  charspotMode: 'off' | 'auto' | 'all';
}
export const defaultManga: MangaPreferences = { ocr: 'auto', direction: 'auto', maxCalls: 0, preset: 'recommended', device: 'auto', autoRepair: true, workflow: 'smart',
  hayaiPrecision: 'int8', charspotMode: 'off', lettering: { font: 'auto', punctuation: 'breaks' } };
export interface Preferences { theme: Theme; sidebar: SidebarMode; uiAnimations: boolean; language: Locale; manga?: MangaPreferences }
export const PREFERENCES_KEY = 'ainiee.webui.appearance.v1';
const defaults: Preferences = { theme: 'system', sidebar: 'auto', uiAnimations: true, language: DEFAULT_LOCALE };

export function readPreferences(storage: PreferenceStorage = browserPlatform.preferences): Preferences {
  try {
    const data: unknown = JSON.parse(storage.getItem(PREFERENCES_KEY) || 'null');
    if (!data || typeof data !== 'object') return defaults;
    const item = data as { theme?: unknown; sidebar?: unknown; uiAnimations?: unknown; language?: unknown; manga?: MangaPreferences };
    const manga = item.manga;
    return {
      theme: item.theme === 'light' || item.theme === 'dark' ? item.theme : defaults.theme,
      sidebar: item.sidebar === 'fixed' || item.sidebar === 'pinned-open' ? 'fixed' : 'auto',
      uiAnimations: item.uiAnimations !== false,
      language: isLocale(item.language) ? item.language : DEFAULT_LOCALE,
      ...(manga && typeof manga === 'object' && { manga: {
        autoRepair: manga.autoRepair !== false,
        lettering: {
          font: fontPresets.find(v => v === manga.lettering?.font) ?? defaultManga.lettering.font,
          punctuation: punctuationModes.find(v => v === manga.lettering?.punctuation) ?? defaultManga.lettering.punctuation,
        },
        workflow: manga.workflow === 'auto' || manga.workflow === 'manual' ? manga.workflow : defaultManga.workflow,
        preset: ['light', 'recommended', 'quality', 'highres'].includes(manga.preset) ? manga.preset : defaultManga.preset,
        device: manga.device === 'cpu' || manga.device === 'cuda' ? manga.device : 'auto',
        hayaiPrecision: manga.hayaiPrecision === 'fp32' ? 'fp32' : 'int8',
        charspotMode: manga.charspotMode === 'auto' || manga.charspotMode === 'all' ? manga.charspotMode : 'off',
        ocr: ['rapidocr', 'hayai', 'cloud_ocr', 'vision'].includes(manga.ocr) ? manga.ocr : defaultManga.ocr,
        direction: manga.direction === 'horizontal' || manga.direction === 'vertical' ? manga.direction : 'auto',
        maxCalls: Number.isInteger(manga.maxCalls) && manga.maxCalls > 0 && manga.maxCalls <= 100000 ? manga.maxCalls : 0,
      } }),
    };
  } catch {
    return defaults;
  }
}

export function savePreferences(value: Preferences, storage: PreferenceStorage): boolean {
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function applyTheme(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

export function applyAnimationPreference(enabled: boolean): void {
  document.documentElement.dataset.uiAnimations = enabled ? 'on' : 'off';
}
