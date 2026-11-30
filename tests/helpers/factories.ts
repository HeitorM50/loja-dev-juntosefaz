import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Order, OrderStatus, Product, User } from '@prisma/client';
import { prisma } from '../../src/db/prisma';

let counter = 0;
function nextId(): string {
  counter += 1;
  return `${counter}-${randomUUID().slice(0, 8)}`;
}

export interface CreateUserInput {
  name?: string;
  email?: string;
  password?: string;
}

export async function criarUsuario(input: CreateUserInput = {}): Promise<User> {
  const suffix = nextId();
  const passwordHash = await bcrypt.hash(input.password ?? 'senha1234', 4);
  return prisma.user.create({
    data: {
      name: input.name ?? `Usuário Teste ${suffix}`,
      email: (input.email ?? `usuario-${suffix}@teste.dev`).trim().toLowerCase(),
      passwordHash,
    },
  });
}

export interface CreateProductInput {
  slug?: string;
  title?: string;
  description?: string;
  priceCents?: number;
  fileName?: string;
  active?: boolean;
}

export async function criarProduto(
  input: CreateProductInput = {},
): Promise<Product> {
  const suffix = nextId();
  return prisma.product.create({
    data: {
      slug: input.slug ?? `produto-${suffix}`,
      title: input.title ?? `Produto Teste ${suffix}`,
      description: input.description ?? 'Descrição de produto de teste',
      priceCents: input.priceCents ?? 2990,
      fileName: input.fileName ?? 'guia-git-iniciantes.md',
      active: input.active ?? true,
    },
  });
}

export interface CreateOrderInput {
  userId?: string;
  productId?: string;
  status?: OrderStatus;
  amountCents?: number;
  gatewayPaymentId?: string | null;
  pixCode?: string | null;
  createdAt?: Date;
}

export async function criarPedido(input: CreateOrderInput = {}): Promise<Order> {
  const userId = input.userId ?? (await criarUsuario()).id;
  const product = input.productId
    ? await prisma.product.findUniqueOrThrow({ where: { id: input.productId } })
    : await criarProduto();

  return prisma.order.create({
    data: {
      userId,
      productId: product.id,
      amountCents: input.amountCents ?? product.priceCents,
      status: input.status ?? 'pending',
      gatewayPaymentId:
        input.gatewayPaymentId === undefined
          ? `pay_test_${nextId()}`
          : input.gatewayPaymentId,
      pixCode:
        input.pixCode === undefined
          ? `00020126360014br.gov.bcb.pix${nextId()}`
          : input.pixCode,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
}
