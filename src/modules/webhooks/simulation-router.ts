import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  Router,
  type Application,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { prisma as defaultPrisma } from '../../db/prisma';
import {
  InvalidTransitionError,
  NotFoundError,
  PaymentProviderError,
  ValidationError,
} from '../../errors';
import { GatewayError, type PaymentGateway } from '../../gateway/types';
import { logger } from '../../logger';
import { requireAuth } from '../../middlewares/require-auth';
import { serializeOrderWithHistory } from '../orders/serializer';
import { expirarDentroDaTrava, isPixExpired } from '../orders/expiration';
import { comTravaDoPedido } from '../orders/order-lock';
import type { WebhookEventPayload } from './router';
import { sign } from './signature';

// Simulador de pagamento: POST /api/orders/:id/simulate-payment.
// Só existe com ENABLE_SIMULATOR=true; desligado, responde 404 como rota inexistente.
// Fica na pasta de webhooks porque faz o papel do gateway (assina e envia o webhook), mas é
// montado em /api/orders ao lado do router de pedidos: o módulo de pedidos não depende do webhook.

export interface WebhookDeliveryResult {
  status: number;
}

// Envia o webhook assinado; isolado para que os testes troquem por uma chamada sem rede
export type DeliverWebhook = (
  url: string,
  body: string,
  signature: string,
) => Promise<WebhookDeliveryResult>;

const DELIVERY_TIMEOUT_MS = 5000;

export const defaultDeliverWebhook: DeliverWebhook = async (url, body, signature) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
    body,
    signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
  });
  return { status: res.status };
};

// Ponto de injeção: app.locals.deliverWebhook (testes) ou o fetch padrão
function getDeliverWebhook(app: Application): DeliverWebhook {
  const injected = app.locals.deliverWebhook as DeliverWebhook | undefined;
  return injected ?? defaultDeliverWebhook;
}

const paramsSchema = z.object({ id: z.string().uuid('id deve ser um UUID') });
const bodySchema = z.object({ result: z.enum(['approved', 'declined']) });

type SimulationResult = z.infer<typeof bodySchema>['result'];

// 1) Faz o papel do banco: aprova ou recusa o pagamento no gateway
async function callGateway(
  gateway: PaymentGateway,
  result: SimulationResult,
  orderId: string,
  paymentId: string,
): Promise<void> {
  try {
    if (result === 'approved') {
      await gateway.approvePayment(paymentId);
    } else {
      await gateway.declinePayment(paymentId);
    }
  } catch (err) {
    if (err instanceof GatewayError) {
      logger.error('Falha no gateway ao simular pagamento', {
        orderId,
        errorType: err.name,
      });
      throw new PaymentProviderError();
    }
    throw err;
  }
}

// 2) Faz o papel do gateway: monta o evento, assina e envia para o nosso webhook
async function sendWebhook(
  app: Application,
  env: Env,
  result: SimulationResult,
  orderId: string,
  paymentId: string,
): Promise<void> {
  const event: WebhookEventPayload = {
    event_id: `evt_${randomUUID()}`,
    type: result === 'approved' ? 'payment.approved' : 'payment.declined',
    payment_id: paymentId,
    occurred_at: new Date().toISOString(),
  };
  const body = JSON.stringify(event);
  const signature = sign(body, env.WEBHOOK_SECRET);
  const url = `${env.APP_URL.replace(/\/+$/, '')}/webhooks/juntosefaz`;

  let delivery: WebhookDeliveryResult;
  try {
    delivery = await getDeliverWebhook(app)(url, body, signature);
  } catch (err) {
    logger.error('Falha ao entregar o webhook simulado', {
      orderId,
      eventId: event.event_id,
      error: err instanceof Error ? err.message : String(err),
    });
    throw new PaymentProviderError();
  }
  if (delivery.status < 200 || delivery.status >= 300) {
    logger.error('Webhook simulado recusado pelo receptor', {
      orderId,
      eventId: event.event_id,
      status: delivery.status,
    });
    throw new PaymentProviderError();
  }
}

export const simulationRouter = Router();

// Com o simulador desligado, cai no 404 genérico antes até do login: não revela que a rota existe
function requireSimulatorEnabled(req: Request, _res: Response, next: NextFunction): void {
  const env = req.app.locals.env as Env;
  if (!env.ENABLE_SIMULATOR) {
    next('router');
    return;
  }
  next();
}

simulationRouter.post('/:id/simulate-payment', requireSimulatorEnabled, requireAuth, async (req, res) => {
  const env = req.app.locals.env as Env;
  const gateway = req.app.locals.gateway as PaymentGateway;
  const db = (req.app.locals.prisma as PrismaClient | undefined) ?? defaultPrisma;
  const userId = req.session.userId as string;

  const params = paramsSchema.safeParse(req.params);
  if (!params.success) {
    throw new ValidationError('Pedido inválido', [
      { field: 'id', message: 'id deve ser um UUID' },
    ]);
  }
  const { result } = bodySchema.parse(req.body ?? {});

  // Pedido de outro usuário responde 404, igual a inexistente (não revela que existe)
  const owned = await db.order.findFirst({
    where: { id: params.data.id, userId },
    select: { id: true },
  });
  if (!owned) {
    throw new NotFoundError('Pedido não encontrado');
  }

  // Relógio injetável nos testes (mesmo ponto usado pela expiração ao consultar o pedido)
  const now = (req.app.locals.now as (() => Date) | undefined)?.() ?? new Date();

  // A trava cobre reler → checar → gateway → webhook: duas simulações (ou simular e estornar)
  // ao mesmo tempo no mesmo pedido não passam juntas pela checagem de "aguardando"
  const outcome = await comTravaDoPedido<'simulated' | 'expired'>(db, owned.id, {
    seOcupada: () => {
      throw new InvalidTransitionError('Já existe uma operação em andamento para este pedido');
    },
    executar: async (tx) => {
      const order = await tx.order.findUniqueOrThrow({
        where: { id: owned.id },
        select: { id: true, status: true, gatewayPaymentId: true, createdAt: true },
      });
      if (order.status !== 'pending') {
        throw new InvalidTransitionError('O pedido não está aguardando pagamento');
      }
      if (!order.gatewayPaymentId) {
        throw new InvalidTransitionError('O pedido não tem pagamento no gateway');
      }

      // Pix vencido não pode ser pago, mesmo que ninguém tenha aberto o pedido depois do prazo
      if (isPixExpired(order, env.PIX_EXPIRATION_MINUTES, now)) {
        await expirarDentroDaTrava(tx, gateway, {
          id: order.id,
          gatewayPaymentId: order.gatewayPaymentId,
        });
        return 'expired';
      }

      await callGateway(gateway, result, order.id, order.gatewayPaymentId);
      await sendWebhook(req.app, env, result, order.id, order.gatewayPaymentId);

      // O webhook já foi processado (em outra conexão); confere se ele aplicou o esperado
      const after = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true },
      });
      if (after.status !== result) {
        logger.warn('Webhook simulado não aplicou o status esperado', {
          orderId: order.id,
          expected: result,
          actual: after.status,
        });
        throw new InvalidTransitionError('O status do pedido mudou durante a simulação');
      }
      return 'simulated';
    },
  });

  // Lançado só depois do commit, para a expiração acima ficar gravada
  if (outcome === 'expired') {
    throw new InvalidTransitionError('O Pix deste pedido venceu e não pode mais ser pago');
  }

  // 3) Devolve o pedido já com o status que o webhook aplicou
  const updated = await db.order.findUniqueOrThrow({
    where: { id: owned.id },
    // Mesmo include do módulo de pedidos: a resposta sai no formato único do contrato
    include: {
      product: { select: { slug: true, title: true } },
      events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });

  res.status(202).json({ order: serializeOrderWithHistory(updated) });
});
