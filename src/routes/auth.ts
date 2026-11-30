import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createSessionCookie } from '../lib/crypto.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../lib/errors.js';
import type { AppDependencies } from '../types/app.js';

function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function registerAuthRoutes(app: FastifyInstance, deps: AppDependencies): void {
  const { config, auth, sessions } = deps;

  app.get('/api/session', async (request) => {
    if (config.authMode === 'disabled') {
      return {
        authenticated: true,
        authMode: 'disabled',
        csrfToken: null,
        expiresAt: null,
      };
    }
    const context = request.auth;
    if (context === null) {
      return {
        authenticated: false,
        authMode: 'password',
        csrfToken: null,
        expiresAt: null,
      };
    }
    return {
      authenticated: true,
      authMode: 'password',
      csrfToken: context.csrfToken,
      expiresAt: context.expiresAt,
    };
  });

  app.get('/api/auth/csrf', async (_request, reply) => {
    if (config.authMode === 'disabled') {
      throw new NotFoundError();
    }
    const csrf = auth.createLoginCsrf();
    reply.setCookie(config.cookieNames.loginCsrf, csrf.cookieValue, auth.loginCsrfCookieOptions());
    return {
      csrfToken: csrf.token,
      expiresInSeconds: auth.loginCsrfMaxAgeSeconds,
    };
  });

  app.post(
    '/api/auth/login',
    {
      bodyLimit: 4 * 1024,
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '5 minutes',
        },
      },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['password'],
          properties: {
            password: { type: 'string', minLength: 1, maxLength: 1024 },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Body: { password: string } }>, reply) => {
      if (config.authMode === 'disabled') {
        throw new NotFoundError();
      }

      const origin = headerValue(request, 'origin');
      const secFetchSite = headerValue(request, 'sec-fetch-site');
      if (!auth.verifyOrigin(origin, request.host, secFetchSite)) {
        throw new ForbiddenError();
      }

      const csrfCookie = request.cookies[config.cookieNames.loginCsrf];
      const csrfHeader = headerValue(request, 'x-csrf-token');
      if (!auth.verifyLoginCsrf(csrfCookie, csrfHeader)) {
        throw new ForbiddenError();
      }

      const session = auth.login(request.body.password);
      if (session === null) {
        request.log.warn({ event: 'auth.login.failed', ip: request.ip }, 'login failed');
        throw new UnauthorizedError('Invalid credentials.');
      }

      reply.setCookie(
        config.cookieNames.session,
        createSessionCookie(config.sessionSecret, session.sid),
        auth.sessionCookieOptions(),
      );
      reply.clearCookie(config.cookieNames.loginCsrf, auth.clearCookieOptions());
      request.log.info({ event: 'auth.login.success' }, 'login succeeded');

      return {
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      };
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    const context = request.auth;
    const sessionCookie = request.cookies[config.cookieNames.session];

    if (context !== null && context.authMode === 'password' && sessionCookie !== undefined) {
      if (!auth.validateCsrf(context, headerValue(request, 'x-csrf-token'))) {
        throw new ForbiddenError();
      }
      sessions.destroy(sessionCookie);
    }

    reply.clearCookie(config.cookieNames.session, auth.clearCookieOptions());
    reply.clearCookie(config.cookieNames.loginCsrf, auth.clearCookieOptions());
    request.log.info({ event: 'auth.logout' }, 'logout completed');
    return reply.code(204).send();
  });
}
