import type {
  OrderEventSource,
  OrderStatus,
  PrismaClient,
} from '@prisma/client';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
}

export interface CatalogProduct {
  id: string;
  slug: string;
  title: string;
  description: string;
  priceCents: number;
}

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  amountCents: number;
  createdAt: Date;
  updatedAt: Date;
  product: {
    slug: string;
    title: string;
  };
}

export interface OrderDetail {
  id: string;
  status: OrderStatus;
  amountCents: number;
  pixCode: string | null;
  createdAt: Date;
  updatedAt: Date;
  product: {
    slug: string;
    title: string;
    description: string;
  };
  events: Array<{
    id: string;
    from: OrderStatus | null;
    to: OrderStatus;
    source: OrderEventSource;
    createdAt: Date;
  }>;
}

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export async function buscarUsuarioAtual(
  prisma: PrismaClient,
  userId: string,
): Promise<CurrentUser | null> {
  if (!isValidUuid(userId)) return null;
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
    },
  });
}

export async function listarProdutosAtivos(
  prisma: PrismaClient,
): Promise<CatalogProduct[]> {
  return prisma.product.findMany({
    where: { active: true },
    orderBy: [{ priceCents: 'asc' }, { title: 'asc' }],
    select: {
      id: true,
      slug: true,
      title: true,
      description: true,
      priceCents: true,
    },
  });
}

export async function buscarProdutoPorSlug(
  prisma: PrismaClient,
  slug: string,
): Promise<CatalogProduct | null> {
  return prisma.product.findFirst({
    where: {
      slug,
      active: true,
    },
    select: {
      id: true,
      slug: true,
      title: true,
      description: true,
      priceCents: true,
    },
  });
}

export async function listarPedidosDoUsuario(
  prisma: PrismaClient,
  userId: string,
): Promise<OrderSummary[]> {
  return prisma.order.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      amountCents: true,
      createdAt: true,
      updatedAt: true,
      product: {
        select: {
          slug: true,
          title: true,
        },
      },
    },
  });
}

export async function buscarPedidoDoUsuario(
  prisma: PrismaClient,
  userId: string,
  orderId: string,
): Promise<OrderDetail | null> {
  if (!isValidUuid(orderId)) return null;
  return prisma.order.findFirst({
    where: {
      id: orderId,
      userId,
    },
    select: {
      id: true,
      status: true,
      amountCents: true,
      pixCode: true,
      createdAt: true,
      updatedAt: true,
      product: {
        select: {
          slug: true,
          title: true,
          description: true,
        },
      },
      events: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          from: true,
          to: true,
          source: true,
          createdAt: true,
        },
      },
    },
  });
}
