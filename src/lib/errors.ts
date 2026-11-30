export interface ErrorDetail {
  path: string;
  message: string;
}

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: ErrorDetail[];
    requestId: string;
  };
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly publicMessage: string;
  readonly details: ErrorDetail[] | undefined;
  readonly headers: Record<string, string> | undefined;

  constructor(
    statusCode: number,
    code: string,
    publicMessage: string,
    options?: {
      cause?: unknown;
      details?: ErrorDetail[];
      headers?: Record<string, string>;
    },
  ) {
    super(publicMessage, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.publicMessage = publicMessage;
    this.details = options?.details;
    this.headers = options?.headers;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required.') {
    super(401, 'unauthorized', message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Request could not be verified.') {
    super(403, 'forbidden', message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found.') {
    super(404, 'not_found', message);
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends AppError {
  constructor(details: ErrorDetail[], message = 'Invalid request parameters.') {
    super(400, 'validation_error', message, { details });
    this.name = 'ValidationError';
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = 'Too many requests.', retryAfterSeconds = 1) {
    super(429, 'rate_limited', message, {
      headers: { 'retry-after': String(retryAfterSeconds) },
    });
    this.name = 'TooManyRequestsError';
  }
}

interface ValidationIssue {
  instancePath?: unknown;
  message?: unknown;
}

interface FastifyErrorLike {
  statusCode?: unknown;
  code?: unknown;
  validation?: unknown;
}

function asFastifyErrorLike(error: unknown): FastifyErrorLike | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  return error as FastifyErrorLike;
}

function validationDetails(validation: unknown): ErrorDetail[] {
  if (!Array.isArray(validation)) {
    return [];
  }
  return validation.slice(0, 20).map((item) => {
    const issue = (typeof item === 'object' && item !== null ? item : {}) as ValidationIssue;
    const path =
      typeof issue.instancePath === 'string' && issue.instancePath !== ''
        ? issue.instancePath
        : '(root)';
    const message = typeof issue.message === 'string' ? issue.message : 'is invalid';
    return { path, message };
  });
}

export interface ErrorResponse {
  statusCode: number;
  body: ErrorBody;
}

export function toErrorResponse(error: unknown, requestId: string): ErrorResponse {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.publicMessage,
          ...(error.details === undefined ? {} : { details: error.details }),
          requestId,
        },
      },
    };
  }

  const fastifyError = asFastifyErrorLike(error);
  const statusCode = typeof fastifyError?.statusCode === 'number' ? fastifyError.statusCode : 500;
  const code = typeof fastifyError?.code === 'string' ? fastifyError.code : '';

  if (Array.isArray(fastifyError?.validation) || statusCode === 400) {
    const details = validationDetails(fastifyError?.validation);
    return {
      statusCode: 400,
      body: {
        error: {
          code: 'validation_error',
          message: 'Invalid request parameters.',
          ...(details.length === 0 ? {} : { details }),
          requestId,
        },
      },
    };
  }

  if (statusCode === 413 || code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    return {
      statusCode: 413,
      body: {
        error: {
          code: 'payload_too_large',
          message: 'Request body is too large.',
          requestId,
        },
      },
    };
  }

  if (statusCode === 415 || code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
    return {
      statusCode: 415,
      body: {
        error: {
          code: 'unsupported_media_type',
          message: 'Unsupported content type.',
          requestId,
        },
      },
    };
  }

  if (statusCode === 429) {
    return {
      statusCode: 429,
      body: {
        error: {
          code: 'rate_limited',
          message: 'Too many requests.',
          requestId,
        },
      },
    };
  }

  if (statusCode === 404) {
    return {
      statusCode: 404,
      body: {
        error: {
          code: 'not_found',
          message: 'Not found.',
          requestId,
        },
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      error: {
        code: 'internal_error',
        message: 'Internal server error.',
        requestId,
      },
    },
  };
}
