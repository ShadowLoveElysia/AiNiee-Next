import { t } from '../i18n';
import type { RequestTransport } from '../platform/adapter';

export interface FieldIssue { field: string; message: string }
export interface RequestDiagnosticContext { taskId?: string; stage?: string; blocking?: boolean }
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; signal?: AbortSignal; timeout?: number;
  diagnostic?: RequestDiagnosticContext;
  responseType?: 'blob';
  observeErrors?: boolean;
}
export interface ApiFailure { error: ApiError; path: string; method: string; context?: RequestDiagnosticContext }
export class ApiError extends Error {
  constructor(message: string, public status = 0, public issues: FieldIssue[] = [], public code?: string, public source?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function responseError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null;
  if (Array.isArray(detail)) {
    const issues = detail.map((item: { loc?: unknown[]; msg?: string }) => ({
      field: String(item.loc?.[1] || ''), message: item.msg === 'Invalid value' ? t('gui.errors.invalidField') : String(item.msg || t('gui.errors.invalidParameter')),
    }));
    return new ApiError(t('gui.errors.checkSettings'), response.status, issues);
  }
  const fallback = response.status === 413 ? t('gui.errors.fileTooLarge') : t('gui.errors.requestFailed', { status: response.status });
  const message = typeof detail === 'string' ? detail : detail && typeof detail === 'object' && 'message' in detail && typeof detail.message === 'string'
    ? detail.message : fallback;
  const metadata = detail && typeof detail === 'object' ? detail as Record<string, unknown> : {};
  return new ApiError(message, response.status, [], typeof metadata.code === 'string' ? metadata.code : response.headers.get('X-AiNiee-Error-Code') || undefined,
    typeof metadata.source === 'string' ? metadata.source : response.headers.get('X-AiNiee-Error-Source') || 'http');
}

export class ApiClient {
  private ready = false;
  private errorListeners = new Set<(failure: ApiFailure) => void>();

  subscribeErrors(listener: (failure: ApiFailure) => void): () => void {
    this.errorListeners.add(listener);
    return () => { this.errorListeners.delete(listener); };
  }
  private generation = 0;
  private session: { promise: Promise<void>; controller: AbortController; users: number } | null = null;

  constructor(private transport: RequestTransport) {}

  private async send(url: string, init: RequestInit, timeout: number): Promise<Response> {
    const controller = new AbortController();
    const cancel = () => controller.abort(init.signal?.reason);
    if (init.signal?.aborted) cancel();
    else init.signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException(t('gui.errors.timeout'), 'TimeoutError')), timeout);
    try {
      const response = await this.transport(url, { ...init, credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
      const body = response.status === 204 ? null : await response.arrayBuffer();
      controller.signal.throwIfAborted();
      return new Response(body, { status: response.status, headers: response.headers });
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      throw new ApiError(error instanceof ApiError ? error.message : t('gui.errors.unavailable'), 0, [], 'NETWORK_UNAVAILABLE', 'network');
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', cancel);
    }
  }

  private async bootstrap(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.ready) return;
    if (!this.session || this.session.controller.signal.aborted) {
      const controller = new AbortController();
      const session = { controller, users: 0, promise: Promise.resolve() };
      session.promise = this.send('/api/session/bootstrap', { method: 'POST', signal: controller.signal }, 15000)
        .then(async (response) => {
          if (!response.ok) throw await responseError(response);
          controller.signal.throwIfAborted();
          this.ready = true;
          this.generation++;
        }).finally(() => { if (this.session === session) this.session = null; });
      this.session = session;
    }
    const session = this.session;
    session.users++;
    let abort: (() => void) | undefined;
    try {
      await Promise.race([
        session.promise,
        new Promise<never>((_, reject) => {
          abort = () => reject(signal?.reason);
          signal?.addEventListener('abort', abort, { once: true });
        }),
      ]);
    } finally {
      if (abort) signal?.removeEventListener('abort', abort);
      session.users--;
      if (session.users === 0 && this.session === session) session.controller.abort();
    }
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    try { return await this.perform<T>(path, options); }
    catch (failure) {
      if (options.observeErrors !== false && !options.signal?.aborted && failure instanceof ApiError && !path.startsWith('/system/diagnostics')) {
        const event: ApiFailure = { error: failure, path: path.split('?')[0], method: options.method || 'GET', context: options.diagnostic };
        this.errorListeners.forEach((listener) => {
          try { listener(event); } catch { /* Observation must not change request behavior. */ }
        });
      }
      throw failure;
    }
  }

  private async perform<T>(path: string, options: RequestOptions): Promise<T> {
    const { method = 'GET', body, signal, timeout = 15000 } = options;
    await this.bootstrap(signal);
    const generation = this.generation;
    const form = body instanceof FormData || body instanceof Blob;
    const init: RequestInit = {
      method, signal,
      ...(body !== undefined ? { body: form ? body : JSON.stringify(body), headers: form ? undefined : { 'Content-Type': 'application/json' } } : {}),
    };
    let response = await this.send(`/api${path}`, init, timeout);
    if (response.status === 403 && response.headers.get('X-AiNiee-Auth-Required') === 'web-session') {
      if (generation === this.generation) this.ready = false;
      await this.bootstrap(signal);
      if (method !== 'GET') throw new ApiError(t('gui.errors.sessionRestored'), 403);
      response = await this.send(`/api${path}`, init, timeout);
    }
    if (!response.ok) throw await responseError(response);
    if (options.responseType === 'blob') return await response.blob() as T;
    try { return await response.json() as T; }
    catch { throw new ApiError(t('gui.errors.invalidResponse'), 0, [], 'INVALID_RESPONSE', 'application'); }
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : t('gui.errors.operationFailed');
}
