import { Prisma, type PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { prisma as defaultPrisma } from '../../db/prisma';
import type { OrderStatus } from '../../domain/payment-status';
import { InvalidSignatureError, InvalidTransitionError } from '../../errors';
import { logger } from '../../logger';
import { transicionarPedido } from '../../services/order-status';
import { verify } from './signature';

// Tipos de evento aceitos e o status de pedido que cada um representa
const EVENT_TO_STATUS = {
  'payment.approved': 'approved',
  'payment.declined': 'declined',
  'payment.failed': 'failed',
  'payment.expired': 'expired',
  'payment.refunded': 'refunded',
} as const satisfies Record<string, OrderStatus>;

export type WebhookEventType = keyof typeof EVENT_TO_STATUS;

export const WEBHOOK_EVENT_TYPES = Object.keys(EVENT_TO_STATUS) as [
  WebhookEventType,
  ...WebhookEventType[],
];

const webhookEventSchema = z.object({
  event_id: z.string().trim().min(1).max(200),
  type: z.enum(WEBHOOK_EVENT_TYPES),
  payment_id: z.string().trim().min(1).max(200),
  occurred_at: z.string().datetime({ offset: true }),
});

export type WebhookEventPayload = z.infer<typeof webhookEventSchema>;

// Resultado gravado em WebhookEvent.outcome
type Outcome =
  | 'processing'
  | 'applied'
  | 'no_change'
  | 'unknown_payment'
  | 'invalid_transition';

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

export const webhooksRouter = Router();

webhooksRouter.post('/juntosefaz', async (req, res) => {
  const env = req.app.locals.env as Env;
  const db = (req.app.locals.prisma as PrismaClient | undefined) ?? defaultPrisma;

  // 1) Assinatura primeiro: nada do corpo é usado antes de provar a origem
  if (!verify(req.rawBody, req.get('X-Signature'), env.WEBHOOK_SECRET)) {
    throw new InvalidSignatureError();
  }

  // 2) Formato (ZodError vira 400 VALIDATION_ERROR no error-handler)
  const event = webhookEventSchema.parse(req.body);

  // 3) Idempotência: o PK de event_id decide quem processa, à prova de corrida
  try {
    await db.webhookEvent.create({
      data: {
        eventId: event.event_id,
        paymentId: event.payment_id,
        type: event.type,
        outcome: 'processing' satisfies Outcome,
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }
    throw err;
  }

  const setOutcome = (outcome: Outcome) =>
    db.webhookEvent.update({ where: { eventId: event.event_id }, data: { outcome } });

  try {
    const order = await db.order.findUnique({
      where: { gatewayPaymentId: event.payment_id },
      select: { id: true },
    });

    if (!order) {
      await setOutcome('unknown_payment');
      logger.warn('Webhook de pagamento desconhecido ignorado', {
        eventId: event.event_id,
        paymentId: event.payment_id,
      });
      res.status(200).json({ received: true, ignored: 'unknown_payment' });
      return;
    }

    try {
      const result = await transicionarPedido(
        order.id,
        EVENT_TO_STATUS[event.type],
        'webhook',
        db,
      );
      await setOutcome(result.changed ? 'applied' : 'no_change');
    } catch (err) {
      if (err instanceof InvalidTransitionError) {
        await setOutcome('invalid_transition');
        logger.warn('Webhook com transição proibida ignorado', {
          eventId: event.event_id,
          orderId: order.id,
          type: event.type,
        });
        res.status(200).json({ received: true, ignored: 'invalid_transition' });
        return;
      }
      throw err;
    }

    res.status(200).json({ received: true });
  } catch (err) {
    // Falha inesperada: libera o event_id para que o reenvio do gateway seja processado
    await db.webhookEvent
      .delete({ where: { eventId: event.event_id } })
      .catch((cleanupErr: unknown) => {
        logger.error('Falha ao liberar evento de webhook após erro', cleanupErr);
      });
    throw err;
  }
});
