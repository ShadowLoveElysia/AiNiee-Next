export const PROVIDER_CREDENTIAL_KEYS = ['api_key', 'access_key', 'secret_key'] as const;
export type ProviderCredential = typeof PROVIDER_CREDENTIAL_KEYS[number];
export type ProviderTask = 'translate' | 'polish';

export interface ProviderIcon { id: string; name: string; url: string }
export interface ProviderTemplate {
  id: string;
  name: string;
  group: string;
  api_format: string;
  api_url: string;
  model: string;
  icon: string;
  available_models: string[];
  custom_models: string[];
}
export interface Provider extends ProviderTemplate {
  configured: Record<ProviderCredential, boolean>;
  masked_credentials: Record<ProviderCredential, string>;
  values: Record<string, unknown>;
  selected_for: ProviderTask[];
}
export interface ProvidersDocument {
  providers: Provider[];
  order: string[];
  revision: string;
  profile: string;
  catalog: ProviderTemplate[];
  icons: ProviderIcon[];
  formats: string[];
}
export type ProviderChanges = Record<string, unknown> & Partial<Record<ProviderCredential, string>>;
