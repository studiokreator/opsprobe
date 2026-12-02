import process from 'node:process';
import type { FastifyInstance } from 'fastify';
import type { AppDependencies } from '../types/app.js';

export function registerInfoRoutes(app: FastifyInstance, deps: AppDependencies): void {
  app.get('/api/info', async () => {
    return {
      name: deps.config.appName,
      version: deps.config.appVersion,
      build: deps.config.build,
      environment: deps.config.appEnv,
      insecureHttp: deps.config.allowInsecureHttp,
      instanceId: deps.config.instanceId,
      startedAt: new Date(deps.startedAt).toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      status: 'ok',
    };
  });

  app.get('/api/version', async () => {
    return {
      name: deps.config.appName,
      version: deps.config.appVersion,
      buildId: deps.config.build.id,
      gitCommit: deps.config.build.commit,
      buildTimestamp: deps.config.build.timestamp,
    };
  });
}
