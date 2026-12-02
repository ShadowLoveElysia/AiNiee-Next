export const PAGE_ORDER = ['translate', 'polish', 'glossary', 'prompts', 'proofread', 'tasks', 'api-settings', 'settings'] as const;
export type Page = typeof PAGE_ORDER[number];
