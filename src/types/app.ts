import type { AppConfig } from '../config.js';
import type { AuthService } from '../services/auth.js';
import type { MetricsService } from '../services/metrics.js';
import type { SessionStore } from '../services/sessions.js';

export interface ReadinessState {
  shuttingDown: boolean;
}

export interface AppDependencies {
  config: AppConfig;
  sessions: SessionStore;
  auth: AuthService;
  metrics: MetricsService;
  readiness: ReadinessState;
  startedAt: number;
  now: () => number;
}
