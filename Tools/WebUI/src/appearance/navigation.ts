export const PAGE_ORDER = ['translate', 'polish', 'live', 'glossary', 'prompts', 'proofread', 'tasks', 'automation', 'api-settings', 'settings'] as const;
export type Page = typeof PAGE_ORDER[number];
