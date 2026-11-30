export type AuthMode = 'password' | 'disabled';
export type StatusVariant = 'ok' | 'info' | 'warn' | 'err';
export type BadgeVariant = StatusVariant | 'neutral';

export interface SessionState {
  authenticated: boolean;
  authMode: AuthMode;
  csrfToken: string | null;
  expiresAt: string | null;
}

export interface CsrfResult {
  csrfToken: string;
  expiresInSeconds: number;
}

export interface LoginResult {
  csrfToken: string;
  expiresAt: string;
}

export interface BuildInfo {
  id: string;
  commit: string;
  timestamp: string;
}

export interface HealthResponse {
  status: string;
  uptimeSeconds: number;
  version: string;
  buildId: string;
  environment: string;
  authMode: AuthMode;
  metricsEnabled: boolean;
  checks: Record<string, string>;
}

export interface InfoResponse {
  name: string;
  version: string;
  build: BuildInfo;
  environment: string;
  instanceId: string;
  startedAt: string;
  uptimeSeconds: number;
  status: string;
}

export interface VersionResponse {
  name: string;
  version: string;
  buildId: string;
  gitCommit: string;
  buildTimestamp: string;
}

export interface DiagnosticsResponse {
  runtime: {
    nodeVersion: string;
    platform: string;
    arch: string;
    release: string;
    pid: number;
    uptimeSeconds: number;
    startedAt: string;
    instanceId: string;
    hostname: string;
  };
  memory: {
    rssBytes: number;
    heapTotalBytes: number;
    heapUsedBytes: number;
    externalBytes: number;
    arrayBuffersBytes: number;
  };
  cpu: {
    count: number;
    model: string;
    speedMHz: number;
    processUserMicros: number;
    processSystemMicros: number;
  };
  container: {
    containerized: boolean;
    runtime: 'docker' | 'kubernetes' | 'unknown' | null;
  };
  proxy: {
    trustProxy: boolean;
    ip: string;
    protocol: string;
    host: string;
    forwardedIps: string[];
  };
  build: BuildInfo;
  environment: string;
}

export interface BodyPreview {
  present: boolean;
  type?: 'json' | 'text';
  bytes?: number;
  truncated?: boolean;
  value?: unknown;
}

export interface EchoResponse {
  requestId: string;
  method: string;
  path: string;
  query: Record<string, unknown>;
  headers: Record<string, string>;
  body: BodyPreview;
  client: {
    ip: string;
    protocol: string;
    host: string;
  };
  receivedAt: string;
}

export interface HeadersResponse extends Omit<EchoResponse, 'query' | 'body'> {}

export interface DelayResponse {
  requestedMs: number;
  elapsedMs: number;
  requestId: string;
}

export interface StatusResponse {
  code: number;
  requestId: string;
  simulated: boolean;
  message?: string;
  location?: string;
}

export interface ViewContext {
  navigate?: (route: string) => void;
  reload: () => void;
  onInfo?: (info: { version?: string }) => void;
}
