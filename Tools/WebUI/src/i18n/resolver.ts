export type Catalog = Record<string, string>;
export type MessageParameters = Record<string, string | number>;
export type MessageTransform = (key: string, template: string) => string;

export function resolveMessage(key: string, catalogs: readonly Catalog[], parameters: MessageParameters = {}, fallback = key, transform?: MessageTransform): string {
  const template = catalogs.map((catalog) => Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : undefined)
    .find((value) => typeof value === 'string' && value.length > 0);
  // Style catalog templates before interpolation; fallback strings and user data stay untouched.
  const text = template === undefined ? fallback : transform ? transform(key, template) : template;
  return text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(parameters, name) ? String(parameters[name]) : placeholder);
}
