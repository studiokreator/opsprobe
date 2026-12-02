import process from 'node:process';
import type { FastifyInstance } from 'fastify';
import type { AppDependencies } from '../types/app.js';

export function registerHealthRoutes(app: FastifyInstance, deps: AppDependencies): void {
  app.get('/health/live', async () => {
    return { status: 'ok' };
  });

  app.get('/health/ready', async (_request, reply) => {
    if (deps.readiness.shuttingDown) {
      reply.code(503);
      return { status: 'not_ready' };
    }
    return { status: 'ready' };
  });

  app.get('/health', async () => {
    return {
      status: deps.readiness.shuttingDown ? 'shutting_down' : 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      version: deps.config.appVersion,
      buildId: deps.config.build.id,
      environment: deps.config.appEnv,
      authMode: deps.config.authMode,
      metricsEnabled: deps.config.metricsEnabled,
      insecureHttp: deps.config.allowInsecureHttp,
      checks: {
        configuration: 'ok',
        readiness: deps.readiness.shuttingDown ? 'not_ready' : 'ready',
      },
    };
  });
}
