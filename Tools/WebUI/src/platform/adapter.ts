export type RequestTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PlatformWindow {
  minimize(): Promise<void>;
  maximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  startDragging(): Promise<void>;
}

export interface PlatformAdapter {
  environment: 'browser' | 'tauri';
  transport: RequestTransport;
  preferences: PreferenceStorage;
  capabilities: {
    nativeFiles: boolean;
    openOutput: boolean;
    windowControls: boolean;
  };
  selectFile?: () => Promise<string | null>;
  selectDirectory?: () => Promise<string | null>;
  openOutput?: (path: string) => Promise<void>;
  window?: PlatformWindow;
}

export const browserPlatform: PlatformAdapter = {
  environment: 'browser',
  transport: (url, init) => window.fetch(url, init),
  preferences: {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  },
  capabilities: { nativeFiles: false, openOutput: false, windowControls: false },
};

interface TauriWindow {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  startDragging(): Promise<void>;
}

declare global {
  interface Window {
    __TAURI__?: { window?: { getCurrentWindow(): TauriWindow } };
  }
}

export function getPlatformAdapter(): PlatformAdapter {
  const native = window.__TAURI__?.window?.getCurrentWindow();
  if (!native) return browserPlatform;
  return {
    ...browserPlatform,
    environment: 'tauri',
    capabilities: { ...browserPlatform.capabilities, windowControls: true },
    window: {
      minimize: () => native.minimize(),
      maximize: () => native.toggleMaximize(),
      close: () => native.close(),
      isMaximized: () => native.isMaximized(),
      startDragging: () => native.startDragging(),
    },
  };
}
