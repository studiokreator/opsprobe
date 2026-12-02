import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import helmet, { type FastifyHelmetOptions } from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import type { AppConfig } from './config.js';
import { ForbiddenError, toErrorResponse, UnauthorizedError } from './lib/errors.js';
import { createLoggerOptions } from './lib/logger.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerDiagnosticsRoutes } from './routes/diagnostics.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerHttpTestingRoutes } from './routes/http-testing.js';
import { registerInfoRoutes } from './routes/info.js';
import { registerMetricsRoutes } from './routes/metrics.js';
import { registerStaticRoutes } from './routes/static.js';
import { AuthService } from './services/auth.js';
import { MetricsService } from './services/metrics.js';
import { SessionStore } from './services/sessions.js';
import type { AppDependencies, ReadinessState } from './types/app.js';

export interface BuildAppOptions {
  config: AppConfig;
  logger?: FastifyServerOptions['logger'];
  now?: () => number;
}

const PUBLIC_GET_ROUTES = new Set([
  '/',
  '/login',
  '/favicon.svg',
  '/robots.txt',
  '/health/live',
  '/health/ready',
  '/api/session',
  '/api/auth/csrf',
  '/metrics',
]);

const PUBLIC_POST_ROUTES = new Set(['/api/auth/login', '/api/auth/logout']);

function isPublicRoute(method: string, route: string | undefined): boolean {
  if (route === undefined) {
    return false;
  }
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD') {
    return PUBLIC_GET_ROUTES.has(route) || route.startsWith('/assets');
  }
  return upperMethod === 'POST' && PUBLIC_POST_ROUTES.has(route);
}

function isMutatingMethod(method: string): boolean {
  const upperMethod = method.toUpperCase();
  return (
    upperMethod === 'POST' ||
    upperMethod === 'PUT' ||
    upperMethod === 'PATCH' ||
    upperMethod === 'DELETE'
  );
}

function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function shouldDisableCaching(url: string): boolean {
  const path = url.split('?')[0] ?? url;
  return (
    path === '/' ||
    path === '/login' ||
    path === '/metrics' ||
    path.startsWith('/api/') ||
    path.startsWith('/health')
  );
}

function securityHeaders(config: AppConfig): FastifyHelmetOptions {
  return {
    global: true,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'none'"],
        fontSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        connectSrc: ["'self'"],
        workerSrc: ["'none'"],
        ...(config.secureCookies ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    hsts: config.secureCookies
      ? { maxAge: 31_536_000, includeSubDomains: false, preload: false }
      : false,
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
    xContentTypeOptions: true,
    xPoweredBy: false,
    crossOriginEmbedderPolicy: false,
  };
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config } = options;
  const now = options.now ?? Date.now;
  const startedAt = now();
  const app: FastifyInstance = Fastify({
    logger: options.logger ?? createLoggerOptions(config),
    trustProxy: config.trustProxy as NonNullable<FastifyServerOptions['trustProxy']>,
    bodyLimit: 32 * 1024,
    requestTimeout: config.requestTimeoutMs,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    forceCloseConnections: 'idle',
  });

  const readiness: ReadinessState = { shuttingDown: false };
  const sessions = new SessionStore(config, now);
  const auth = new AuthService(config, sessions);
  const metrics = new MetricsService(config);

  const dependencies: AppDependencies = {
    config,
    sessions,
    auth,
    metrics,
    readiness,
    startedAt,
    now,
  };

  app.decorate('readiness', readiness);
  app.decorateRequest('auth', null);

  await app.register(helmet, securityHeaders(config));
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: '1 minute',
  });

  const startTimes = new WeakMap<FastifyRequest, bigint>();

  app.addHook('onRequest', async (request) => {
    startTimes.set(request, process.hrtime.bigint());
  });

  app.addHook('onRequest', async (request) => {
    request.auth = null;
    const route = request.routeOptions.url;
    const requestPath = request.url.split('?')[0] ?? request.url;
    const publicRoute =
      isPublicRoute(request.method, route) || isPublicRoute(request.method, requestPath);

    if (config.authMode === 'disabled') {
      request.auth = auth.disabledContext();
      return;
    }

    const cookieValue = request.cookies[config.cookieNames.session];
    const context = auth.authenticate(cookieValue);
    if (context !== null) {
      request.auth = context;
    }

    if (!publicRoute && context === null) {
      throw new UnauthorizedError();
    }

    if (context !== null && isMutatingMethod(request.method) && route !== '/api/auth/login') {
      if (
        !auth.verifyOrigin(
          headerValue(request, 'origin'),
          request.host,
          headerValue(request, 'sec-fetch-site'),
        )
      ) {
        throw new ForbiddenError();
      }
      if (!auth.validateCsrf(context, headerValue(request, 'x-csrf-token'))) {
        throw new ForbiddenError();
      }
    }
  });

  app.addHook('onResponse', async (request, reply) => {
    const start = startTimes.get(request);
    if (start === undefined) {
      return;
    }
    startTimes.delete(request);
    const durationSeconds = Number(process.hrtime.bigint() - start) / 1_000_000_000;
    metrics.observe({
      method: request.method,
      route: request.routeOptions.url,
      statusCode: reply.statusCode,
      durationSeconds,
    });
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (shouldDisableCaching(request.url)) {
      reply.header('cache-control', 'no-store');
    }
    return payload;
  });

  const sweepTimer = setInterval(() => {
    sessions.sweep();
  }, 60_000);
  sweepTimer.unref();

  app.addHook('onClose', async () => {
    clearInterval(sweepTimer);
    sessions.clear();
    metrics.close();
  });

  const publicDir = fileURLToPath(new URL('../public', import.meta.url));
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/',
    index: false,
    redirect: false,
    serveDotFiles: false,
    cacheControl: true,
    maxAge: 0,
    immutable: false,
    wildcard: true,
  });

  registerStaticRoutes(app);
  registerHealthRoutes(app, dependencies);
  registerAuthRoutes(app, dependencies);
  registerInfoRoutes(app, dependencies);
  registerDiagnosticsRoutes(app, dependencies);
  registerHttpTestingRoutes(app, dependencies);
  registerMetricsRoutes(app, dependencies);

  app.setNotFoundHandler((request, reply) => {
    if (request.auth === null) {
      const response = toErrorResponse(new UnauthorizedError(), request.id);
      reply.code(response.statusCode).type('application/json; charset=utf-8').send(response.body);
      return;
    }
    reply
      .code(404)
      .type('application/json; charset=utf-8')
      .send({
        error: {
          code: 'not_found',
          message: 'Not found.',
          requestId: request.id,
        },
      });
  });

  app.setErrorHandler((error, request, reply) => {
    if (reply.sent) {
      return;
    }
    const response = toErrorResponse(error, request.id);
    if (error instanceof ForbiddenError || error instanceof UnauthorizedError) {
      request.log.warn({ code: response.body.error.code }, 'request rejected');
    } else if (response.statusCode >= 500) {
      request.log.error({ err: error }, 'request failed');
    } else {
      request.log.warn(
        { code: response.body.error.code, statusCode: response.statusCode },
        'request rejected',
      );
    }
    reply.code(response.statusCode).type('application/json; charset=utf-8').send(response.body);
  });

  return app;
}
