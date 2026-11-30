import type { PrismaClient } from '@prisma/client';
import type { Express } from 'express';
import { createApp } from '../../src/app';
import type { Env } from '../../src/config/env';
import { prisma } from '../../src/db/prisma';
import { FakeGateway } from '../../src/gateway/fake';
import type { PaymentGateway } from '../../src/gateway/types';

export interface TestAppOptions {
  gateway?: PaymentGateway;
  env?: Partial<Env>;
  prisma?: PrismaClient;
  configureTestRoutes?: (app: Express) => void;
}

export function buildTestEnv(overrides: Partial<Env> = {}): Env {
  const dbTestPort = process.env.DB_TEST_PORT ?? '5433';
  const databaseUrl =
    process.env.DATABASE_URL_TEST ??
    process.env.DATABASE_URL ??
    `postgresql://loja:loja@localhost:${dbTestPort}/loja_test?connection_limit=5`;

  return {
    DATABASE_URL: databaseUrl,
    JSF_API_URL: 'https://www.juntosefaz.com.br/gateway/api/v1',
    JSF_API_TOKEN: 'test-token-nao-real-123456',
    SESSION_SECRET:
      'segredo-de-teste-para-sessao-com-mais-de-32-caracteres',
    WEBHOOK_SECRET:
      'segredo-de-teste-para-webhook-com-mais-de-32-caracteres',
    APP_URL: 'http://localhost:3000',
    PORT: 3000,
    NODE_ENV: 'test',
    TRUST_PROXY: false,
    DEMO_ACCOUNT: false,
    // Ligado por padrão para os testes do simulador; WH-19 e UI-25 desligam explicitamente
    ENABLE_SIMULATOR: true,
    PIX_EXPIRATION_MINUTES: 30,
    ...overrides,
  };
}

// Cria a instância do app Express para testes com FakeGateway injetado
export function createTestApp(options: TestAppOptions = {}): {
  app: Express;
  gateway: FakeGateway;
  env: Env;
} {
  const fakeGateway =
    options.gateway instanceof FakeGateway ? options.gateway : new FakeGateway();
  const gateway = options.gateway ?? fakeGateway;
  const env = buildTestEnv(options.env);

  const app = createApp({
    gateway,
    env,
    prisma: options.prisma ?? prisma,
    configureTestRoutes: options.configureTestRoutes,
  });

  return { app, gateway: fakeGateway, env };
}
