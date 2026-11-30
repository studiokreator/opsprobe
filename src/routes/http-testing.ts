import { performance } from 'node:perf_hooks';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { TooManyRequestsError, ValidationError } from '../lib/errors.js';
import { redactHeaders, redactValue } from '../lib/redaction.js';
import {
  ALLOWED_CACHE_CONTROL,
  ALLOWED_CONTENT_TYPES,
  buildBodyPreview,
  isValidTestHeaderValue,
  parseSimulatedStatusCode,
  validateRedirectLocation,
} from '../services/http-testing.js';
import type { AppDependencies } from '../types/app.js';

const TESTING_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;

function requestPath(request: FastifyRequest): string {
  return request.url.split('?')[0] ?? request.url;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

interface StatusParams {
  code: string;
}

interface StatusQuery {
  location?: string;
  contentType?: string;
  cacheControl?: string;
  xTest?: string;
}

export function registerHttpTestingRoutes(app: FastifyInstance, deps: AppDependencies): void {
  let activeDelays = 0;

  const echoHandler = async (request: FastifyRequest) => {
    return {
      requestId: request.id,
      method: request.method,
      path: requestPath(request),
      query: redactValue(request.query),
      headers: redactHeaders(request.headers),
      body: buildBodyPreview(request.body),
      client: {
        ip: request.ip,
        protocol: request.protocol,
        host: request.host,
      },
      receivedAt: new Date().toISOString(),
    };
  };

  const headersHandler = async (request: FastifyRequest) => {
    return {
      requestId: request.id,
      method: request.method,
      path: requestPath(request),
      headers: redactHeaders(request.headers),
      client: {
        ip: request.ip,
        protocol: request.protocol,
        host: request.host,
      },
      receivedAt: new Date().toISOString(),
    };
  };

  app.route({
    method: [...TESTING_METHODS],
    url: '/api/echo',
    handler: echoHandler,
  });

  app.route({
    method: [...TESTING_METHODS],
    url: '/api/headers',
    handler: headersHandler,
  });

  app.get(
    '/api/delay',
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '1 minute',
        },
      },
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          required: ['ms'],
          properties: {
            ms: {
              type: 'integer',
              minimum: 0,
              maximum: deps.config.maxDelayMs,
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Querystring: { ms: number } }>) => {
      if (activeDelays >= 10) {
        throw new TooManyRequestsError('Too many concurrent delay requests.', 1);
      }

      activeDelays += 1;
      const started = performance.now();
      try {
        await sleep(request.query.ms);
      } finally {
        activeDelays -= 1;
      }

      return {
        requestedMs: request.query.ms,
        elapsedMs: Math.round(performance.now() - started),
        requestId: request.id,
      };
    },
  );

  app.route({
    method: [...TESTING_METHODS],
    url: '/api/status/:code',
    schema: {
      params: {
        type: 'object',
        required: ['code'],
        properties: {
          code: { type: 'string', pattern: '^[0-9]{3}$' },
        },
      },
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          location: { type: 'string', maxLength: 512 },
          contentType: { type: 'string', enum: [...ALLOWED_CONTENT_TYPES] },
          cacheControl: { type: 'string', enum: [...ALLOWED_CACHE_CONTROL] },
          xTest: { type: 'string', maxLength: 128 },
        },
      },
    },
    handler: async (
      request: FastifyRequest<{ Params: StatusParams; Querystring: StatusQuery }>,
      reply,
    ) => {
      const statusCode = parseSimulatedStatusCode(request.params.code);
      if (statusCode === null) {
        throw new ValidationError(
          [
            {
              path: 'code',
              message: 'must be one of 200, 201, 301, 302, 400, 401, 403, 404, 429, 500, 502, 503',
            },
          ],
          'Unsupported status code.',
        );
      }

      const { location, contentType, cacheControl, xTest } = request.query;
      if (contentType !== undefined) {
        reply.type(contentType);
      }
      if (cacheControl !== undefined) {
        reply.header('cache-control', cacheControl);
      }
      if (xTest !== undefined) {
        if (!isValidTestHeaderValue(xTest)) {
          throw new ValidationError([
            { path: 'xTest', message: 'must contain 1-128 printable ASCII characters' },
          ]);
        }
        reply.header('x-opsprobe-test', xTest);
      }

      reply.header('x-opsprobe-simulated', 'true');

      if (statusCode === 301 || statusCode === 302) {
        const redirectLocation = location ?? '/api/echo';
        const safeLocation = validateRedirectLocation(redirectLocation);
        if (safeLocation === null) {
          throw new ValidationError([
            {
              path: 'location',
              message: 'must be a same-origin relative path without control characters',
            },
          ]);
        }
        reply.code(statusCode).header('location', safeLocation);
        const redirectPayload = {
          code: statusCode,
          requestId: request.id,
          simulated: true,
          location: safeLocation,
        };
        return contentType === 'text/plain'
          ? `Simulated redirect to ${safeLocation} (request ${request.id})`
          : redirectPayload;
      }

      if (statusCode === 429) {
        reply.header('retry-after', '1');
      }

      reply.code(statusCode);
      const payload = {
        code: statusCode,
        requestId: request.id,
        simulated: true,
        message: statusCode >= 500 ? 'Simulated server error.' : 'Simulated response.',
      };
      return contentType === 'text/plain' ? `${payload.message} (request ${request.id})` : payload;
    },
  });
}
