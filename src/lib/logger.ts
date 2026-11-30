import type { LoggerOptions } from 'pino';
import pino from 'pino';
import type { AppConfig } from '../config.js';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-auth-token"]',
  'req.headers["x-csrf-token"]',
  'req.headers["x-session-id"]',
  'res.headers["set-cookie"]',
  'password',
  '*.password',
  'token',
  '*.token',
  'secret',
  '*.secret',
  'csrfToken',
  '*.csrfToken',
  'sessionId',
  '*.sessionId',
  'sessionCookie',
  '*.sessionCookie',
];

function serializeRequest(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const request = value as {
    method?: unknown;
    url?: unknown;
    ip?: unknown;
    socket?: { remotePort?: unknown };
  };
  return {
    method: typeof request.method === 'string' ? request.method : undefined,
    url: typeof request.url === 'string' ? request.url.split('?')[0] : undefined,
    remoteAddress: typeof request.ip === 'string' ? request.ip : undefined,
    remotePort:
      typeof request.socket?.remotePort === 'number' ? request.socket.remotePort : undefined,
  };
}

function serializeResponse(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const response = value as { statusCode?: unknown };
  return {
    statusCode: typeof response.statusCode === 'number' ? response.statusCode : undefined,
  };
}

function serializeError(value: unknown): Record<string, unknown> {
  if (value instanceof Error) {
    return {
      type: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  return { message: String(value) };
}

export function createLoggerOptions(config: AppConfig): LoggerOptions {
  const options: LoggerOptions = {
    level: config.logLevel,
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    serializers: {
      req: serializeRequest,
      res: serializeResponse,
      err: serializeError,
    },
  };

  if (!config.isProduction) {
    return {
      ...options,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      },
    };
  }

  return options;
}
