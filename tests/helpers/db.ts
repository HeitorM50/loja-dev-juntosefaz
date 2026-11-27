import type { PrismaClient } from '@prisma/client';
import { prisma } from '../../src/db/prisma';

function extractDatabaseName(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\/+/, '');
  } catch {
    return '';
  }
}

// Limpa todas as tabelas do banco de testes; recusa rodar em qualquer banco cujo nome não termine em _test
export async function limparBanco(
  db: PrismaClient = prisma,
  databaseUrl: string | undefined = process.env.DATABASE_URL ??
    process.env.DATABASE_URL_TEST,
): Promise<void> {
  if (!databaseUrl) {
    throw new Error(
      'limparBanco recusou rodar: DATABASE_URL não definida para validar o banco de testes',
    );
  }

  const dbName = extractDatabaseName(databaseUrl);
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `limparBanco recusou rodar: banco "${dbName || '(desconhecido)'}" não termina com "_test"`,
    );
  }

  await db.$executeRawUnsafe(
    'TRUNCATE TABLE "order_events", "orders", "webhook_events", "session", "products", "users" CASCADE',
  );
}
