import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import {
  AppError,
  InvalidJsonError,
  NotFoundError,
  PayloadTooLargeError,
} from '../errors';
import { logger } from '../logger';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new NotFoundError('Rota não encontrada'));
};

function isJsonSyntaxError(err: unknown): boolean {
  if (!(err instanceof SyntaxError)) return false;
  const candidate = err as SyntaxError & { status?: number; body?: unknown };
  return candidate.status === 400 && 'body' in candidate;
}

function isPayloadTooLargeError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { type?: string; status?: number; statusCode?: number };
  return (
    candidate.type === 'entity.too.large' ||
    candidate.status === 413 ||
    candidate.statusCode === 413
  );
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (isPayloadTooLargeError(err)) {
    const payloadErr = new PayloadTooLargeError();
    res.status(payloadErr.status).json({
      error: {
        code: payloadErr.code,
        message: payloadErr.message,
      },
    });
    return;
  }

  if (isJsonSyntaxError(err)) {
    const jsonErr = new InvalidJsonError();
    res.status(jsonErr.status).json({
      error: {
        code: jsonErr.code,
        message: jsonErr.message,
      },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details && err.details.length > 0 ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Dados inválidos',
        details: err.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return;
  }

  // Erro inesperado: registra internamente sem expor detalhes nem stack trace ao cliente
  logger.error('Erro inesperado na requisição', err);

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Erro interno do servidor',
    },
  });
};
