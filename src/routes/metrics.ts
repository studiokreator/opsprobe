import type { FastifyInstance, FastifyRequest } from 'fastify';
import { safeEqualString } from '../lib/crypto.js';
import { NotFoundError, UnauthorizedError } from '../lib/errors.js';
import type { AppDependencies } from '../types/app.js';

function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function registerMetricsRoutes(app: FastifyInstance, deps: AppDependencies): void {
  app.get(
    '/metrics',
    {
      config: {
        rateLimit: {
          max: 60,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
      if (!deps.config.metricsEnabled) {
        throw new NotFoundError();
      }

      const authorization = headerValue(request, 'authorization');
      if (authorization !== undefined) {
        const match = /^Bearer (.+)$/i.exec(authorization);
        const token = match?.[1];
        if (
          token === undefined ||
          deps.config.metricsToken === null ||
          !safeEqualString(token, deps.config.metricsToken)
        ) {
          throw new UnauthorizedError('Invalid metrics token.');
        }
      } else if (request.auth === null) {
        throw new UnauthorizedError();
      }

      reply.type(deps.metrics.contentType);
      reply.header('cache-control', 'no-store');
      return deps.metrics.render();
    },
  );
}
