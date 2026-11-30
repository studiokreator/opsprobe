import type { FastifyInstance } from 'fastify';
import { collectDiagnostics } from '../services/diagnostics.js';
import type { AppDependencies } from '../types/app.js';

export function registerDiagnosticsRoutes(app: FastifyInstance, deps: AppDependencies): void {
  app.get('/api/diagnostics', async (request) => {
    return collectDiagnostics(
      deps.config,
      {
        ip: request.ip,
        protocol: request.protocol,
        host: request.host,
        ips: request.ips ?? [],
      },
      deps.startedAt,
    );
  });
}
