import type { PrismaClient } from '@prisma/client';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import type { Env } from '../../config/env';
import { prisma as defaultPrisma } from '../../db/prisma';
import { TooManyRequestsError } from '../../errors';
import type { PaymentGateway } from '../../gateway/types';
import { requireAuth } from '../../middlewares/require-auth';
import { createOrderBodySchema, orderIdParamSchema } from './schemas';
import { DEFAULT_PIX_EXPIRATION_MINUTES } from './serializer';
import {
  cancelUserOrder,
  createOrder,
  getUserOrderById,
  listUserOrders,
  refundUserOrder,
  resolveOrderDownloadFile,
} from './service';

// Rate limit leve na criação de pedidos (20/min por usuário autenticado)
const createOrderRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.session.userId ?? 'anonymous',
  handler: (_req, _res, next) => {
    next(new TooManyRequestsError());
  },
});

function getPrisma(req: Request): PrismaClient {
  return (req.app.locals.prisma as PrismaClient | undefined) ?? defaultPrisma;
}

function getGateway(req: Request): PaymentGateway {
  return req.app.locals.gateway as PaymentGateway;
}

function getExpirationMinutes(req: Request): number {
  const env = req.app.locals.env as Env | undefined;
  return env?.PIX_EXPIRATION_MINUTES ?? DEFAULT_PIX_EXPIRATION_MINUTES;
}

function getClock(req: Request): () => Date {
  const injected = req.app.locals.now as (() => Date) | undefined;
  return injected ?? (() => new Date());
}

function getSecrets(req: Request): string[] {
  const env = req.app.locals.env as Env | undefined;
  return env?.JSF_API_TOKEN ? [env.JSF_API_TOKEN] : [];
}

// Rotas da API de pedidos (POST /:id/simulate-payment fica no simulationRouter, tarefa #3)
export const ordersRouter = Router();

ordersRouter.post('/', requireAuth, createOrderRateLimiter, async (req, res) => {
  const { productSlug, payer } = createOrderBodySchema.parse(req.body ?? {});
  const userId = req.session.userId!;

  const order = await createOrder({
    userId,
    productSlug,
    payer,
    db: getPrisma(req),
    gateway: getGateway(req),
    expirationMinutes: getExpirationMinutes(req),
  });

  res.status(201).json({ order });
});

ordersRouter.get('/', requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const orders = await listUserOrders(userId, getPrisma(req), {
    gateway: getGateway(req),
    expirationMinutes: getExpirationMinutes(req),
    now: getClock(req),
    secrets: getSecrets(req),
  });

  res.status(200).json({ orders });
});

ordersRouter.get('/:id', requireAuth, async (req, res) => {
  const { id } = orderIdParamSchema.parse(req.params);
  const userId = req.session.userId!;

  const order = await getUserOrderById(userId, id, getPrisma(req), {
    gateway: getGateway(req),
    expirationMinutes: getExpirationMinutes(req),
    now: getClock(req),
    secrets: getSecrets(req),
  });

  res.status(200).json({ order });
});

ordersRouter.post('/:id/refund', requireAuth, async (req, res) => {
  const { id } = orderIdParamSchema.parse(req.params);
  const userId = req.session.userId!;

  const order = await refundUserOrder(
    userId,
    id,
    getPrisma(req),
    getGateway(req),
  );

  res.status(200).json({ order });
});

ordersRouter.post('/:id/cancel', requireAuth, async (req, res) => {
  const { id } = orderIdParamSchema.parse(req.params);
  const userId = req.session.userId!;

  const order = await cancelUserOrder(
    userId,
    id,
    getPrisma(req),
    getGateway(req),
  );

  res.status(200).json({ order });
});

ordersRouter.get('/:id/download', requireAuth, async (req, res) => {
  const { id } = orderIdParamSchema.parse(req.params);
  const userId = req.session.userId!;

  const { filePath, fileName } = await resolveOrderDownloadFile(
    userId,
    id,
    getPrisma(req),
  );

  await new Promise<void>((resolve, reject) => {
    res.download(filePath, fileName, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
});
