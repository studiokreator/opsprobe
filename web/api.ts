import type { CsrfResult, LoginResult, SessionState } from './types.js';

const state: {
  session: SessionState | null;
  csrfToken: string | null;
} = {
  session: null,
  csrfToken: null,
};

export interface ErrorDetail {
  path: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ErrorDetail[];

  constructor(
    message: string,
    status: number,
    code = 'request_failed',
    details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ApiResult<T> {
  response: Response;
  text: string;
  data: T;
}

export interface ApiRequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  redirect?: RequestRedirect;
  expectText?: boolean;
  csrfToken?: string;
}

function parseErrorBody(text: string, status: number): ApiError {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && 'error' in parsed) {
      const error = (parsed as { error?: unknown }).error;
      if (typeof error === 'object' && error !== null) {
        const body = error as {
          code?: unknown;
          message?: unknown;
          details?: unknown;
        };
        const details: ErrorDetail[] = Array.isArray(body.details)
          ? body.details
              .filter(
                (item): item is ErrorDetail =>
                  typeof item === 'object' &&
                  item !== null &&
                  typeof (item as ErrorDetail).path === 'string' &&
                  typeof (item as ErrorDetail).message === 'string',
              )
              .slice(0, 20)
          : [];
        return new ApiError(
          typeof body.message === 'string' ? body.message : 'Request failed.',
          status,
          typeof body.code === 'string' ? body.code : 'request_failed',
          details,
        );
      }
    }
  } catch {
    // Fall through to a generic error below.
  }
  return new ApiError(`Request failed with status ${status}.`, status);
}

export async function apiRequest<T = unknown>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiResult<T>> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    Accept: options.expectText ? 'text/plain' : 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (method !== 'GET' && method !== 'HEAD' && state.csrfToken !== null) {
    headers['X-CSRF-Token'] = state.csrfToken;
  }
  if (options.csrfToken !== undefined) {
    headers['X-CSRF-Token'] = options.csrfToken;
  }
  Object.assign(headers, options.headers ?? {});

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: options.body === undefined ? null : JSON.stringify(options.body),
      signal: options.signal ?? null,
      redirect: options.redirect ?? 'follow',
    });
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new ApiError(
      'Network request failed. The server may be unreachable.',
      0,
      'network_error',
    );
  }

  const text = await response.text();
  if (!response.ok) {
    throw parseErrorBody(text, response.status);
  }

  if (options.expectText) {
    return { response, text, data: text as T };
  }

  if (text === '') {
    return { response, text, data: null as T };
  }

  try {
    return { response, text, data: JSON.parse(text) as T };
  } catch {
    return { response, text, data: text as T };
  }
}

export async function loadSession(): Promise<SessionState> {
  const { data } = await apiRequest<SessionState>('/api/session');
  state.session = data;
  state.csrfToken = data?.authenticated ? data.csrfToken : null;
  return data;
}

export async function login(password: string): Promise<SessionState> {
  const { data: csrf } = await apiRequest<CsrfResult>('/api/auth/csrf');
  const { data } = await apiRequest<LoginResult>('/api/auth/login', {
    method: 'POST',
    body: { password },
    csrfToken: csrf.csrfToken,
  });
  state.session = {
    authenticated: true,
    authMode: 'password',
    csrfToken: data.csrfToken,
    expiresAt: data.expiresAt,
  };
  state.csrfToken = data.csrfToken;
  return state.session;
}

export async function logout(): Promise<void> {
  try {
    await apiRequest<void>('/api/auth/logout', { method: 'POST' });
  } finally {
    state.session = null;
    state.csrfToken = null;
  }
}

export function getSession(): SessionState | null {
  return state.session;
}

export function getCsrfToken(): string | null {
  return state.csrfToken;
}

export function clearSession(): void {
  state.session = null;
  state.csrfToken = null;
}
