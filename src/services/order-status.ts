import type { Order, OrderEvent, PrismaClient } from '@prisma/client';
import { prisma } from '../db/prisma';
import {
  evaluateTransition,
  isOrderStatus,
  type OrderStatus,
} from '../domain/payment-status';
import {
  InvalidTransitionError,
  NotFoundError,
  ValidationError,
} from '../errors';

export type OrderEventSource = 'api' | 'webhook' | 'gateway';

export interface TransitionOrderResult {
  changed: boolean;
  order: Order;
  event: OrderEvent | null;
}

// Aplica a transição de status e grava o histórico dentro da mesma transação no Postgres
export async function transicionarPedido(
  orderId: string,
  to: OrderStatus,
  source: OrderEventSource,
  db: PrismaClient = prisma,
): Promise<TransitionOrderResult> {
  // Recusa status desconhecido antes de abrir transação ou consultar o banco
  if (!isOrderStatus(to)) {
    throw new ValidationError(`Status de destino desconhecido: ${String(to)}`);
  }

  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });

    if (!order) {
      throw new NotFoundError('Pedido não encontrado');
    }

    const evaluation = evaluateTransition(order.status, to);

    if (!evaluation.ok) {
      if (evaluation.reason === 'invalid_status') {
        throw new ValidationError(evaluation.message);
      }
      throw new InvalidTransitionError(evaluation.message);
    }

    if (!evaluation.changed) {
      return { changed: false, order, event: null };
    }

    // Atualização condicional garante que só uma transação concorrente aplique a mudança
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: order.status },
      data: { status: to },
    });

    if (updated.count === 0) {
      const current = await tx.order.findUnique({ where: { id: orderId } });
      if (!current) {
        throw new NotFoundError('Pedido não encontrado');
      }
      // Outra transação concorrente já levou o pedido ao mesmo destino: trata como sem mudança
      if (current.status === to) {
        return { changed: false, order: current, event: null };
      }
      throw new InvalidTransitionError(
        `Transição proibida de "${current.status}" para "${to}"`,
      );
    }

    const [freshOrder, event] = await Promise.all([
      tx.order.findUniqueOrThrow({ where: { id: orderId } }),
      tx.orderEvent.create({
        data: {
          orderId,
          from: order.status,
          to,
          source,
        },
      }),
    ]);

    return { changed: true, order: freshOrder, event };
  });
}
