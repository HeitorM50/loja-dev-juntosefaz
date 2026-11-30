import type { Order, OrderEvent } from '@prisma/client';

export const DEFAULT_PIX_EXPIRATION_MINUTES = 30;

// Calcula o instante em que o Pix vence a partir da criação do pedido (D44)
export function calcularExpiracaoPix(
  createdAt: Date,
  expirationMinutes: number = DEFAULT_PIX_EXPIRATION_MINUTES,
): Date {
  return new Date(createdAt.getTime() + expirationMinutes * 60_000);
}

export interface SerializedOrderProduct {
  slug: string;
  title: string;
}

export interface SerializedOrderHistoryItem {
  from: OrderEvent['from'];
  to: OrderEvent['to'];
  source: OrderEvent['source'];
  createdAt: Date;
}

export interface SerializedOrderPayer {
  name: string;
  email: string;
}

export interface SerializedOrder {
  id: string;
  status: Order['status'];
  amountCents: number;
  pixCode: string | null;
  expiresAt: string | null;
  payer: SerializedOrderPayer | null;
  product: SerializedOrderProduct;
  createdAt: Date;
  updatedAt: Date;
  history?: SerializedOrderHistoryItem[];
}

type OrderWithProduct = Order & {
  product: SerializedOrderProduct;
};

type OrderWithProductAndEvents = OrderWithProduct & {
  events: OrderEvent[];
};

// Serializa o pedido exatamente no formato do contrato, sem expor userId, fileName ou gatewayPaymentId
export function serializeOrder(
  order: OrderWithProduct,
  expirationMinutes: number = DEFAULT_PIX_EXPIRATION_MINUTES,
): SerializedOrder {
  return {
    id: order.id,
    status: order.status,
    amountCents: order.amountCents,
    pixCode: order.pixCode,
    expiresAt:
      order.status === 'pending'
        ? calcularExpiracaoPix(order.createdAt, expirationMinutes).toISOString()
        : null,
    payer:
      order.payerName !== null && order.payerEmail !== null
        ? {
            name: order.payerName,
            email: order.payerEmail,
          }
        : null,
    product: {
      slug: order.product.slug,
      title: order.product.title,
    },
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

// Serializa o pedido incluindo o histórico cronológico de transições
export function serializeOrderWithHistory(
  order: OrderWithProductAndEvents,
  expirationMinutes: number = DEFAULT_PIX_EXPIRATION_MINUTES,
): SerializedOrder {
  return {
    ...serializeOrder(order, expirationMinutes),
    history: order.events.map((event) => ({
      from: event.from,
      to: event.to,
      source: event.source,
      createdAt: event.createdAt,
    })),
  };
}
