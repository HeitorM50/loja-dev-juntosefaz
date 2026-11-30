import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { canTransition } from '../../domain/payment-status';
import {
  InvalidTransitionError,
  NotFoundError,
  PaymentNotApprovedError,
  PaymentProviderError,
} from '../../errors';
import type {
  PaymentGateway,
  PixPaymentResult,
} from '../../gateway/types';
import { logger } from '../../logger';
import { transicionarPedido } from '../../services/order-status';
import {
  serializeOrder,
  serializeOrderWithHistory,
  type SerializedOrder,
} from './serializer';

const publicOrderProductSelect = {
  slug: true,
  title: true,
} as const;

export interface OrderPayerInput {
  name: string;
  email: string;
}

export interface CreateOrderParams {
  userId: string;
  productSlug: string;
  payer: OrderPayerInput;
  db: PrismaClient;
  gateway: PaymentGateway;
}

export async function createOrder({
  userId,
  productSlug,
  payer,
  db,
  gateway,
}: CreateOrderParams): Promise<SerializedOrder> {
  const product = await db.product.findFirst({
    where: { slug: productSlug, active: true },
  });

  if (!product) {
    throw new NotFoundError('Produto não encontrado');
  }

  // O preço vem sempre do banco; nunca do corpo da requisição
  const createdOrder = await db.order.create({
    data: {
      userId,
      productId: product.id,
      amountCents: product.priceCents,
      status: 'pending',
      payerName: payer.name,
      payerEmail: payer.email,
    },
    include: {
      product: { select: publicOrderProductSelect },
    },
  });

  let pix: PixPaymentResult;
  try {
    pix = await gateway.createPixPayment({
      amountCents: product.priceCents,
      reference: createdOrder.id,
      description: product.title,
      payer: {
        name: payer.name,
        email: payer.email,
      },
    });
  } catch (err) {
    // Registra a falha sem vazar credenciais e marca o pedido como "failed" via máquina de estados
    logger.error('Falha ao criar pagamento Pix no gateway', {
      orderId: createdOrder.id,
      error: err,
    });

    await transicionarPedido(createdOrder.id, 'failed', 'gateway', db);
    throw new PaymentProviderError();
  }

  try {
    const updatedOrder = await db.order.update({
      where: { id: createdOrder.id },
      data: {
        gatewayPaymentId: pix.paymentId,
        pixCode: pix.pixCode,
      },
      include: {
        product: { select: publicOrderProductSelect },
      },
    });

    return serializeOrder(updatedOrder);
  } catch (err) {
    // Pix já criado no gateway: não marca como "failed" e registra IDs para conciliação
    logger.error('Pix criado no gateway mas falhou ao salvar no banco', {
      orderId: createdOrder.id,
      gatewayPaymentId: pix.paymentId,
      error: err,
    });
    throw err;
  }
}

export async function listUserOrders(
  userId: string,
  db: PrismaClient,
): Promise<SerializedOrder[]> {
  const orders = await db.order.findMany({
    where: { userId },
    include: {
      product: { select: publicOrderProductSelect },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });

  return orders.map(serializeOrder);
}

export async function getUserOrderById(
  userId: string,
  orderId: string,
  db: PrismaClient,
): Promise<SerializedOrder> {
  const order = await db.order.findFirst({
    where: { id: orderId, userId },
    include: {
      product: { select: publicOrderProductSelect },
      events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });

  // Pedido inexistente ou de outro usuário responde 404 para não revelar existência
  if (!order) {
    throw new NotFoundError('Pedido não encontrado');
  }

  return serializeOrderWithHistory(order);
}

export async function refundUserOrder(
  userId: string,
  orderId: string,
  db: PrismaClient,
  gateway: PaymentGateway,
): Promise<SerializedOrder> {
  // Advisory lock por pedido (mesma chave do simulador) impede estornos concorrentes no gateway.
  // Usa a versão "try": quem não pega a trava responde 409 na hora, em vez de ficar na fila
  // segurando uma conexão do pool. Esperar na fila esgotava o pool (o vencedor precisa de uma
  // segunda conexão para gravar o status) e quebrava em máquinas com poucas CPUs, como o CI.
  return db.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext(${'order-action:' + orderId})) AS locked`;

      if (!locked) {
        // Confere o dono antes do 409, para não revelar que o pedido de outro usuário existe
        const own = await tx.order.findFirst({
          where: { id: orderId, userId },
          select: { id: true },
        });
        if (!own) {
          throw new NotFoundError('Pedido não encontrado');
        }
        throw new InvalidTransitionError(
          'Já existe uma operação em andamento para este pedido',
        );
      }

      const order = await tx.order.findFirst({
        where: { id: orderId, userId },
        include: {
          product: { select: publicOrderProductSelect },
        },
      });

      if (!order) {
        throw new NotFoundError('Pedido não encontrado');
      }

      // Valida na máquina de estados antes de acionar o gateway
      if (!canTransition(order.status, 'refunded')) {
        throw new InvalidTransitionError(
          `Não é possível estornar um pedido com status "${order.status}"`,
        );
      }

      if (!order.gatewayPaymentId) {
        logger.error('Pedido aprovado sem gatewayPaymentId ao tentar estornar', {
          orderId: order.id,
        });
        throw new PaymentProviderError();
      }

      try {
        await gateway.refundPayment(order.gatewayPaymentId);
      } catch (err) {
        logger.error('Falha ao estornar pagamento no gateway', {
          orderId: order.id,
          error: err,
        });
        throw new PaymentProviderError();
      }

      const { order: updatedOrder } = await transicionarPedido(
        order.id,
        'refunded',
        'api',
        db,
      );

      return serializeOrder({
        ...updatedOrder,
        product: order.product,
      });
    },
    { timeout: 20000 },
  );
}

export async function cancelUserOrder(
  userId: string,
  orderId: string,
  db: PrismaClient,
  gateway: PaymentGateway,
): Promise<SerializedOrder> {
  // Mesma trava por pedido usada no estorno e no simulador: impede cancelar e simular ao mesmo tempo
  return db.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext(${'order-action:' + orderId})) AS locked`;

      if (!locked) {
        // Confere o dono antes do 409, para não revelar que o pedido de outro usuário existe
        const own = await tx.order.findFirst({
          where: { id: orderId, userId },
          select: { id: true },
        });
        if (!own) {
          throw new NotFoundError('Pedido não encontrado');
        }
        throw new InvalidTransitionError(
          'Já existe uma operação em andamento para este pedido',
        );
      }

      const order = await tx.order.findFirst({
        where: { id: orderId, userId },
        include: {
          product: { select: publicOrderProductSelect },
        },
      });

      if (!order) {
        throw new NotFoundError('Pedido não encontrado');
      }

      // Só pedido aguardando pagamento pode ser cancelado (máquina de estados)
      if (!canTransition(order.status, 'cancelled')) {
        throw new InvalidTransitionError(
          `Não é possível cancelar um pedido com status "${order.status}"`,
        );
      }

      if (!order.gatewayPaymentId) {
        logger.error('Pedido pendente sem gatewayPaymentId ao tentar cancelar', {
          orderId: order.id,
        });
        throw new PaymentProviderError();
      }

      try {
        await gateway.cancelPayment(order.gatewayPaymentId);
      } catch (err) {
        logger.error('Falha ao cancelar pagamento no gateway', {
          orderId: order.id,
          error: err,
        });
        throw new PaymentProviderError();
      }

      const { order: updatedOrder } = await transicionarPedido(
        order.id,
        'cancelled',
        'api',
        db,
      );

      return serializeOrder({
        ...updatedOrder,
        product: order.product,
      });
    },
    { timeout: 20000 },
  );
}

export interface DownloadFileTarget {
  filePath: string;
  fileName: string;
}

export async function resolveOrderDownloadFile(
  userId: string,
  orderId: string,
  db: PrismaClient,
): Promise<DownloadFileTarget> {
  const order = await db.order.findFirst({
    where: { id: orderId, userId },
    include: {
      product: { select: { fileName: true } },
    },
  });

  if (!order) {
    throw new NotFoundError('Pedido não encontrado');
  }

  if (order.status !== 'approved') {
    throw new PaymentNotApprovedError();
  }

  // Usa path.basename e valida o prefixo de storage/ para impedir path traversal (../)
  const storageDir = path.resolve(process.cwd(), 'storage');
  const safeFileName = path.basename(order.product.fileName);

  if (!safeFileName || safeFileName === '.' || safeFileName === '..') {
    throw new NotFoundError('Arquivo do produto não encontrado');
  }

  const filePath = path.resolve(storageDir, safeFileName);
  if (!filePath.startsWith(`${storageDir}${path.sep}`)) {
    throw new NotFoundError('Arquivo do produto não encontrado');
  }

  try {
    await fs.access(filePath, fsConstants.R_OK);
  } catch {
    throw new NotFoundError('Arquivo do produto não encontrado');
  }

  return { filePath, fileName: safeFileName };
}
