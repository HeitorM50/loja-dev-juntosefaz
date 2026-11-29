import { defineConfig } from 'vitest/config';

const dbTestPort = process.env.DB_TEST_PORT ?? '5433';
const databaseUrlTest =
  process.env.DATABASE_URL_TEST ??
  `postgresql://loja:loja@localhost:${dbTestPort}/loja_test?connection_limit=5`;

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    fileParallelism: false,
    globalSetup: ['./tests/setup.ts'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrlTest,
      DATABASE_URL_TEST: databaseUrlTest,
      JSF_API_URL:
        process.env.JSF_API_URL ??
        'https://www.juntosefaz.com.br/gateway/api/v1',
      SESSION_SECRET:
        process.env.SESSION_SECRET ??
        'segredo-de-teste-para-sessao-com-mais-de-32-caracteres',
      WEBHOOK_SECRET:
        process.env.WEBHOOK_SECRET ??
        'segredo-de-teste-para-webhook-com-mais-de-32-caracteres',
      APP_URL: process.env.APP_URL ?? 'http://localhost:3000',
      PORT: process.env.PORT ?? '3000',
    },
  },
});
