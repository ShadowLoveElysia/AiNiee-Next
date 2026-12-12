export const PAGE_ORDER = ['translate', 'polish', 'live', 'manga', 'glossary', 'prompts', 'proofread', 'tasks', 'automation', 'api-settings', 'settings'] as const;
export type Page = typeof PAGE_ORDER[number];
export type NavigationGuard = (targetHash: string) => boolean;
