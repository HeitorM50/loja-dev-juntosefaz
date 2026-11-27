import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { prisma as defaultPrisma } from '../../db/prisma';
import { NotFoundError } from '../../errors';

const publicProductSelect = {
  id: true,
  slug: true,
  title: true,
  description: true,
  priceCents: true,
} as const;

export const productsRouter = Router();

// Lista apenas os produtos ativos sem expor o nome do arquivo de download
productsRouter.get('/', async (req, res) => {
  const db = (req.app.locals.prisma as PrismaClient | undefined) ?? defaultPrisma;

  const products = await db.product.findMany({
    where: { active: true },
    select: publicProductSelect,
    orderBy: { createdAt: 'asc' },
  });

  res.status(200).json({ products });
});

// Devolve um produto ativo pelo slug ou 404 caso não exista
productsRouter.get('/:slug', async (req, res) => {
  const db = (req.app.locals.prisma as PrismaClient | undefined) ?? defaultPrisma;
  const slug = String(req.params.slug);

  const product = await db.product.findFirst({
    where: { slug, active: true },
    select: publicProductSelect,
  });

  if (!product) {
    throw new NotFoundError('Produto não encontrado');
  }

  res.status(200).json({ product });
});
