import type { OrderStatus, Prisma, PrismaClient } from '@prisma/client';
import { InvalidTransitionError } from '../../errors';
import type { PaymentGateway } from '../../gateway/types';
import { logger, maskSecrets } from '../../logger';
import { transicionarPedido } from '../../services/order-status';
import { comTravaDoPedido } from './order-lock';
import { calcularExpiracaoPix, DEFAULT_PIX_EXPIRATION_MINUTES } from './serializer';

// Ciclo de vida do Pix: um pedido aguardando vence depois de PIX_EXPIRATION_MINUTES.
// Não há processo agendado: a expiração acontece quando alguém consulta o pedido
// (API e telas) ou tenta pagá-lo pelo simulador.

export interface ExpireCandidateOrder {
  id: string;
  status: OrderStatus;
  createdAt: Date;
}

export interface ExpireIfDueOptions {
  db: PrismaClient;
  gateway: PaymentGateway;
  expirationMinutes?: number;
  now?: Date | (() => Date);
  secrets?: string[];
}

export function isPixExpired(
  order: Pick<ExpireCandidateOrder, 'status' | 'createdAt'>,
  expirationMinutes: number = DEFAULT_PIX_EXPIRATION_MINUTES,
  now: Date = new Date(),
): boolean {
  if (order.status !== 'pending') {
    return false;
  }
  return calcularExpiracaoPix(order.createdAt, expirationMinutes).getTime() < now.getTime();
}

// Expira no gateway e grava "expirado", dentro de uma trava já aberta.
// Gateway primeiro: se ele falhar, nada muda e o pedido continua aguardando, porque marcar
// expirado um Pix que ainda pode ser pago faria o cliente pagar e não receber.
// Devolve true se o status do pedido mudou.
export async function expirarDentroDaTrava(
  tx: Prisma.TransactionClient,
  gateway: PaymentGateway,
  order: { id: string; gatewayPaymentId: string },
  secrets: string[] = [],
): Promise<boolean> {
  try {
    await gateway.expirePayment(order.gatewayPaymentId);
  } catch (err) {
    const safeError =
      err instanceof Error
        ? { name: err.name, message: maskSecrets(err.message, secrets) }
        : maskSecrets(String(err), secrets);
    logger.error('Falha ao expirar pagamento Pix no gateway', {
      orderId: order.id,
      error: safeError,
    });
    return false;
  }

  try {
    const { changed } = await transicionarPedido(order.id, 'expired', 'gateway', tx);
    return changed;
  } catch (err) {
    if (err instanceof InvalidTransitionError) {
      logger.warn('Status do pedido mudou antes de concluir a expiração do Pix', {
        orderId: order.id,
      });
      return true;
    }
    throw err;
  }
}

// Expira um Pix aguardando cujo prazo já venceu; usada nas consultas da API e das telas.
// Se outra ação estiver com a trava, não responde 409 (é só leitura): devolve o pedido como está.
export async function expirarSeVencido(
  order: ExpireCandidateOrder,
  options: ExpireIfDueOptions,
): Promise<boolean> {
  const expirationMinutes = options.expirationMinutes ?? DEFAULT_PIX_EXPIRATION_MINUTES;
  const now = typeof options.now === 'function' ? options.now() : (options.now ?? new Date());

  if (!isPixExpired(order, expirationMinutes, now)) {
    return false;
  }

  return comTravaDoPedido(options.db, order.id, {
    seOcupada: async () => false,
    executar: async (tx) => {
      const current = await tx.order.findUnique({
        where: { id: order.id },
        select: { id: true, status: true, createdAt: true, gatewayPaymentId: true },
      });

      if (!current) {
        return false;
      }
      // Outra ação (ou um webhook) mudou o pedido enquanto isso: a leitura recarrega o status
      if (current.status !== 'pending') {
        return current.status !== order.status;
      }
      if (!isPixExpired(current, expirationMinutes, now)) {
        return false;
      }
      if (!current.gatewayPaymentId) {
        logger.error('Pedido pendente vencido sem gatewayPaymentId ao expirar', {
          orderId: current.id,
        });
        return false;
      }

      return expirarDentroDaTrava(
        tx,
        options.gateway,
        { id: current.id, gatewayPaymentId: current.gatewayPaymentId },
        options.secrets,
      );
    },
  });
}
