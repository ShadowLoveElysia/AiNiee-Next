import { resolveMessage, type Catalog, type MessageParameters } from './resolver';
import { styleVariantTemplate, type VariantTone } from './variantTone';

export const LOCALES = [
  { value: 'zh_CN', label: '简体中文', intl: 'zh-CN' },
  { value: 'zh_CN_gpt', label: 'GPT', intl: 'zh-CN' },
  { value: 'zh_CN_neko', label: '杂鱼猫娘', intl: 'zh-CN' },
  { value: 'zh_CNTW', label: '繁體中文', intl: 'zh-TW' },
  { value: 'en', label: 'English', intl: 'en' },
  { value: 'ja', label: '日本語', intl: 'ja' },
  { value: 'ko', label: '한국어', intl: 'ko' },
  { value: 'ru', label: 'Русский', intl: 'ru' },
  { value: 'es', label: 'Español', intl: 'es' },
] as const;
export type Locale = typeof LOCALES[number]['value'];
export type VariantLocale = Extract<Locale, 'zh_CN_gpt' | 'zh_CN_neko'>;
export type BaseLocale = Exclude<Locale, VariantLocale>;
export const DEFAULT_LOCALE: Locale = 'zh_CN';
export const FALLBACK_LOCALE: Locale = 'en';
const projectModules = import.meta.glob<{ default: Catalog }>('../../../../I18N/*.json');
const guiModules = import.meta.glob<{ default: Catalog }>('./locales/*/*.json');
const variantModules = import.meta.glob<{ default: Catalog }>('./variants/*/*.json');
const cache = new Map<BaseLocale, Promise<{ project: Catalog; gui: Catalog }>>();
const variantCache = new Map<VariantLocale, Promise<Catalog>>();
const listeners = new Set<() => void>();
let locale: Locale = DEFAULT_LOCALE;
let layers: Catalog[] = [];
let activeVariant: Catalog | undefined;
let revision = 0;
let generation = 0;

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((item) => item.value === value);
}

export function isVariantLocale(value: Locale): value is VariantLocale {
  return value === 'zh_CN_gpt' || value === 'zh_CN_neko';
}

export function getBaseLocale(value: Locale = locale): BaseLocale {
  return isVariantLocale(value) ? 'zh_CN' : value;
}

export function isSimplifiedChineseLocale(value: Locale = locale): boolean {
  return getBaseLocale(value) === 'zh_CN';
}

function variantTone(value: Locale): VariantTone | undefined {
  return value === 'zh_CN_gpt' ? 'gpt' : value === 'zh_CN_neko' ? 'neko' : undefined;
}

function mergeCatalogs(catalogs: { default: Catalog }[], label: string): Catalog {
  const merged: Catalog = {};
  for (const catalog of catalogs) {
    for (const [key, text] of Object.entries(catalog.default)) {
      if (key in merged) throw new Error(`Duplicate ${label} language key: ${key}`);
      merged[key] = text;
    }
  }
  return merged;
}

async function load(base: BaseLocale) {
  let pending = cache.get(base);
  if (!pending) {
    pending = (async () => {
      const projectLoader = projectModules[`../../../../I18N/${base}.json`];
      const guiLoaders = Object.entries(guiModules).filter(([path]) => path.startsWith(`./locales/${base}/`));
      if (!projectLoader || guiLoaders.length === 0) throw new Error(`Missing language catalog: ${base}`);
      const [project, gui] = await Promise.all([
        projectLoader(),
        Promise.all(guiLoaders.map(([, loader]) => loader())),
      ]);
      return { project: project.default, gui: mergeCatalogs(gui, 'GUI') };
    })();
    cache.set(base, pending);
    void pending.catch(() => cache.delete(base));
  }
  return pending;
}

async function loadVariant(variant: VariantLocale): Promise<Catalog> {
  let pending = variantCache.get(variant);
  if (!pending) {
    pending = (async () => {
      const loaders = Object.entries(variantModules).filter(([path]) => path.startsWith(`./variants/${variant}/`));
      if (loaders.length === 0) throw new Error(`Missing variant catalog: ${variant}`);
      const catalogs = await Promise.all(loaders.map(([, loader]) => loader()));
      return mergeCatalogs(catalogs, `variant(${variant})`);
    })();
    variantCache.set(variant, pending);
    void pending.catch(() => variantCache.delete(variant));
  }
  return pending;
}

export async function setLocale(next: Locale): Promise<boolean> {
  const request = ++generation;
  const [selected, fallback, variant] = await Promise.all([
    load(getBaseLocale(next)),
    load(getBaseLocale(FALLBACK_LOCALE)),
    isVariantLocale(next) ? loadVariant(next) : Promise.resolve(undefined),
  ]);
  if (request !== generation) return false;
  locale = next;
  activeVariant = variant;
  layers = [...(variant ? [variant] : []), selected.gui, selected.project, fallback.gui, fallback.project];
  document.documentElement.lang = getIntlLocale();
  revision++;
  listeners.forEach((listener) => listener());
  return true;
}

export const getLocale = (): Locale => locale;
export const getIntlLocale = (): string => LOCALES.find((item) => item.value === locale)!.intl;
export const getLanguageRevision = (): number => revision;
export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function t(key: string, parameters?: MessageParameters, fallback?: string): string {
  const tone = variantTone(locale);
  const variant = activeVariant;
  return resolveMessage(key, layers, parameters, fallback, tone ? (name, template) =>
    variant && Object.prototype.hasOwnProperty.call(variant, name) ? template : styleVariantTemplate(template, tone) : undefined);
}
