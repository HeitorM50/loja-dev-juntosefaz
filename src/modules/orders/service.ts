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
import { expirarSeVencido } from './expiration';
import { comTravaDoPedido } from './order-lock';
import {
  DEFAULT_PIX_EXPIRATION_MINUTES,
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
  expirationMinutes?: number;
}

export async function createOrder({
  userId,
  productSlug,
  payer,
  db,
  gateway,
  expirationMinutes = DEFAULT_PIX_EXPIRATION_MINUTES,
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

    return serializeOrder(updatedOrder, expirationMinutes);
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

export interface ReadOrderOptions {
  gateway: PaymentGateway;
  expirationMinutes?: number;
  now?: Date | (() => Date);
  secrets?: string[];
}

export async function listUserOrders(
  userId: string,
  db: PrismaClient,
  options?: ReadOrderOptions,
): Promise<SerializedOrder[]> {
  const expirationMinutes =
    options?.expirationMinutes ?? DEFAULT_PIX_EXPIRATION_MINUTES;

  const findOrders = () =>
    db.order.findMany({
      where: { userId },
      include: {
        product: { select: publicOrderProductSelect },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

  let orders = await findOrders();

  if (options) {
    let anyChanged = false;
    // Processa em sequência para não esgotar o pool de conexões em listas com vários Pix vencidos
    for (const order of orders) {
      const changed = await expirarSeVencido(order, {
        db,
        gateway: options.gateway,
        expirationMinutes,
        now: options.now,
        secrets: options.secrets,
      });
      if (changed) {
        anyChanged = true;
      }
    }
    if (anyChanged) {
      orders = await findOrders();
    }
  }

  return orders.map((order) => serializeOrder(order, expirationMinutes));
}

export async function getUserOrderById(
  userId: string,
  orderId: string,
  db: PrismaClient,
  options?: ReadOrderOptions,
): Promise<SerializedOrder> {
  const expirationMinutes =
    options?.expirationMinutes ?? DEFAULT_PIX_EXPIRATION_MINUTES;

  const findOrder = () =>
    db.order.findFirst({
      where: { id: orderId, userId },
      include: {
        product: { select: publicOrderProductSelect },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });

  let order = await findOrder();

  // Pedido inexistente ou de outro usuário responde 404 para não revelar existência
  if (!order) {
    throw new NotFoundError('Pedido não encontrado');
  }

  if (options) {
    const changed = await expirarSeVencido(order, {
      db,
      gateway: options.gateway,
      expirationMinutes,
      now: options.now,
      secrets: options.secrets,
    });
    if (changed) {
      order = (await findOrder()) ?? order;
    }
  }

  return serializeOrderWithHistory(order, expirationMinutes);
}

type DonoAcao = 'refunded' | 'cancelled';

interface AcaoDoDono {
  destino: DonoAcao;
  verbo: string;
  chamarGateway: (gateway: PaymentGateway, paymentId: string) => Promise<unknown>;
}

const ESTORNO: AcaoDoDono = {
  destino: 'refunded',
  verbo: 'estornar',
  chamarGateway: (gateway, paymentId) => gateway.refundPayment(paymentId),
};

const CANCELAMENTO: AcaoDoDono = {
  destino: 'cancelled',
  verbo: 'cancelar',
  chamarGateway: (gateway, paymentId) => gateway.cancelPayment(paymentId),
};

// Estorno e cancelamento seguem o mesmo roteiro, sob a trava do pedido:
// conferir dono → validar na máquina de estados → gateway → gravar o status.
// Se o gateway falhar, nada muda no banco.
async function executarAcaoDoDono(
  acao: AcaoDoDono,
  userId: string,
  orderId: string,
  db: PrismaClient,
  gateway: PaymentGateway,
): Promise<SerializedOrder> {
  return comTravaDoPedido(db, orderId, {
    seOcupada: async (tx) => {
      // Confere o dono antes do 409, para não revelar que o pedido de outro usuário existe
      const own = await tx.order.findFirst({
        where: { id: orderId, userId },
        select: { id: true },
      });
      if (!own) {
        throw new NotFoundError('Pedido não encontrado');
      }
      throw new InvalidTransitionError('Já existe uma operação em andamento para este pedido');
    },
    executar: async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, userId },
        include: { product: { select: publicOrderProductSelect } },
      });

      if (!order) {
        throw new NotFoundError('Pedido não encontrado');
      }

      if (!canTransition(order.status, acao.destino)) {
        throw new InvalidTransitionError(
          `Não é possível ${acao.verbo} um pedido com status "${order.status}"`,
        );
      }

      if (!order.gatewayPaymentId) {
        logger.error(`Pedido sem gatewayPaymentId ao tentar ${acao.verbo}`, {
          orderId: order.id,
        });
        throw new PaymentProviderError();
      }

      try {
        await acao.chamarGateway(gateway, order.gatewayPaymentId);
      } catch (err) {
        logger.error(`Falha ao ${acao.verbo} pagamento no gateway`, {
          orderId: order.id,
          error: err,
        });
        throw new PaymentProviderError();
      }

      const { order: updatedOrder } = await transicionarPedido(order.id, acao.destino, 'api', tx);
      return serializeOrder({ ...updatedOrder, product: order.product });
    },
  });
}

export function refundUserOrder(
  userId: string,
  orderId: string,
  db: PrismaClient,
  gateway: PaymentGateway,
): Promise<SerializedOrder> {
  return executarAcaoDoDono(ESTORNO, userId, orderId, db, gateway);
}

export function cancelUserOrder(
  userId: string,
  orderId: string,
  db: PrismaClient,
  gateway: PaymentGateway,
): Promise<SerializedOrder> {
  return executarAcaoDoDono(CANCELAMENTO, userId, orderId, db, gateway);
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
