import type { PrismaClient } from '@prisma/client';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { prisma as defaultPrisma } from '../../db/prisma';
import { TooManyRequestsError } from '../../errors';
import type { PaymentGateway } from '../../gateway/types';
import { requireAuth } from '../../middlewares/require-auth';
import { createOrderBodySchema, orderIdParamSchema } from './schemas';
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

// Rotas da API de pedidos (POST /:id/simular-pagamento fica no simulationRouter, tarefa #3)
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
  });

  res.status(201).json({ order });
});

ordersRouter.get('/', requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const orders = await listUserOrders(userId, getPrisma(req));

  res.status(200).json({ orders });
});

ordersRouter.get('/:id', requireAuth, async (req, res) => {
  const { id } = orderIdParamSchema.parse(req.params);
  const userId = req.session.userId!;

  const order = await getUserOrderById(userId, id, getPrisma(req));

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
