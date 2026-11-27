import type { RequestHandler } from 'express';
import { UnauthenticatedError } from '../errors';

// Exige sessão autenticada na API; responde 401 UNAUTHENTICATED caso contrário
export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.session?.userId) {
    next(new UnauthenticatedError());
    return;
  }
  next();
};
