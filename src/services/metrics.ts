import process from 'node:process';
import { Counter, collectDefaultMetrics, Gauge, Histogram, Registry } from 'prom-client';
import type { AppConfig } from '../config.js';

export interface HttpObservation {
  method: string;
  route: string | undefined;
  statusCode: number;
  durationSeconds: number;
}

const KNOWN_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

export function normalizeMethod(method: string): string {
  const upper = method.toUpperCase();
  return KNOWN_METHODS.has(upper) ? upper : 'OTHER';
}

export function normalizeRoute(route: string | undefined): string {
  if (route === undefined || route === '') {
    return 'unmatched';
  }
  if (!route.startsWith('/') || route.length > 100 || route.includes('?') || route.includes('#')) {
    return 'unmatched';
  }
  return route;
}

export function statusClass(statusCode: number): string {
  if (statusCode >= 100 && statusCode <= 599) {
    return `${Math.floor(statusCode / 100)}xx`;
  }
  return 'unknown';
}

export class MetricsService {
  readonly registry: Registry;
  private readonly requests: Counter<'method' | 'route' | 'status_class'>;
  private readonly duration: Histogram<'method' | 'route' | 'status_class'>;
  private readonly errors: Counter<'method' | 'route' | 'status_class'>;

  constructor(config: AppConfig) {
    this.registry = new Registry();
    collectDefaultMetrics({ register: this.registry, prefix: 'opsprobe_' });

    this.requests = new Counter({
      name: 'opsprobe_http_requests_total',
      help: 'Total number of HTTP requests handled by OpsProbe.',
      labelNames: ['method', 'route', 'status_class'],
      registers: [this.registry],
    });

    this.duration = new Histogram({
      name: 'opsprobe_http_request_duration_seconds',
      help: 'HTTP request duration in seconds.',
      labelNames: ['method', 'route', 'status_class'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });

    this.errors = new Counter({
      name: 'opsprobe_http_errors_total',
      help: 'Total number of HTTP error responses.',
      labelNames: ['method', 'route', 'status_class'],
      registers: [this.registry],
    });

    const buildInfo = new Gauge({
      name: 'opsprobe_build_info',
      help: 'Build information for the running OpsProbe instance.',
      labelNames: ['version', 'commit', 'environment'],
      registers: [this.registry],
    });
    buildInfo.set(
      {
        version: config.appVersion,
        commit: config.build.commit,
        environment: config.appEnv,
      },
      1,
    );

    new Gauge({
      name: 'opsprobe_process_uptime_seconds',
      help: 'Process uptime in seconds.',
      registers: [this.registry],
      collect() {
        this.set(process.uptime());
      },
    });
  }

  observe(observation: HttpObservation): void {
    const labels = {
      method: normalizeMethod(observation.method),
      route: normalizeRoute(observation.route),
      status_class: statusClass(observation.statusCode),
    };
    this.requests.inc(labels);
    this.duration.observe(labels, observation.durationSeconds);
    if (observation.statusCode >= 400) {
      this.errors.inc(labels);
    }
  }

  async render(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }

  close(): void {
    this.registry.clear();
  }
}
