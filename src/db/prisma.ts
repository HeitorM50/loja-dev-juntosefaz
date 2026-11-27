import { PrismaClient } from '@prisma/client';

// Instância única do PrismaClient compartilhada pela aplicação
export const prisma = new PrismaClient();
