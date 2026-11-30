import process from 'node:process';
import { buildApp } from './app.js';
import { type AppConfig, ConfigError, loadConfig } from './config.js';

let config: AppConfig;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error('Failed to load configuration.');
  }
  process.exit(1);
}

const app = await buildApp({ config });

for (const warning of config.warnings) {
  app.log.warn({ event: 'config.warning' }, warning);
}

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.fatal({ err: error }, 'failed to start server');
  process.exit(1);
}

app.log.info(
  {
    event: 'server.started',
    host: config.host,
    port: config.port,
    environment: config.appEnv,
    authMode: config.authMode,
    metricsEnabled: config.metricsEnabled,
    version: config.appVersion,
    buildId: config.build.id,
    instanceId: config.instanceId,
  },
  'OpsProbe started',
);

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  app.readiness.shuttingDown = true;
  app.log.info({ event: 'server.shutdown', signal }, 'shutting down');

  const timeout = setTimeout(() => {
    app.log.fatal({ event: 'server.shutdown.timeout' }, 'graceful shutdown timed out');
    process.exit(1);
  }, 10_000);
  timeout.unref();

  try {
    await app.close();
    clearTimeout(timeout);
    app.log.info({ event: 'server.stopped' }, 'shutdown complete');
    process.exit(0);
  } catch (error) {
    clearTimeout(timeout);
    app.log.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
}

process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('uncaughtException', (error) => {
  app.log.fatal({ err: error }, 'uncaught exception');
  void shutdown('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  app.log.fatal({ err: reason }, 'unhandled rejection');
  void shutdown('unhandledRejection');
});
