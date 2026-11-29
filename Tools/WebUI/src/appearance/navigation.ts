export const PAGE_ORDER = ['translate', 'polish', 'glossary', 'tasks', 'api-settings', 'settings'] as const;
export type Page = typeof PAGE_ORDER[number];
