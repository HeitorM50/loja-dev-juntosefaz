import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { parseEnv } from '../../src/config/env';
import { prisma } from '../../src/db/prisma';
import { seedProducts } from '../../prisma/seed';
import { createTestApp } from '../helpers/app';
import { limparBanco } from '../helpers/db';

describe('BASE — O esqueleto do servidor', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('BASE-01 — `GET /health` com o banco no ar responde 200 com `status: "ok"`', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'ok' });
  });

  it('BASE-02 — Rota que não existe responde 404 no formato padrão de erro', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/api/rota-inexistente');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });

    // Em development e production, a rota auxiliar /__test/login não existe e responde 404
    for (const nodeEnv of ['development', 'production'] as const) {
      const { app: envApp } = createTestApp({ env: { NODE_ENV: nodeEnv } });
      const envRes = await request(envApp)
        .post('/__test/login')
        .send({ userId: '00000000-0000-0000-0000-000000000000' });

      expect(envRes.status, `NODE_ENV=${nodeEnv}`).toBe(404);
      expect(envRes.body).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: expect.any(String),
        },
      });
    }
  });

  it('BASE-03 — JSON malformado no corpo responde 400 `INVALID_JSON`, sem mostrar detalhes internos', async () => {
    const { app } = createTestApp();
    const res = await request(app)
      .post('/api/orders')
      .set('Content-Type', 'application/json')
      .send('{"quebrado": ');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: {
        code: 'INVALID_JSON',
        message: expect.any(String),
      },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/SyntaxError|Unexpected|position/i);
  });

  it('BASE-04 — Erro inesperado responde 500 com mensagem genérica e sem stack trace', async () => {
    const { app } = createTestApp({
      configureTestRoutes: (testApp) => {
        testApp.get('/__test/boom', () => {
          throw new Error('Detalhe interno sensível do banco');
        });
      },
    });

    const res = await request(app).get('/__test/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: expect.any(String),
      },
    });
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('Detalhe interno sensível');
    expect(serialized).not.toContain('stack');
    expect(serialized).not.toMatch(/at\s+.*:\d+:\d+/);
  });

  it('BASE-05 — O app se recusa a iniciar se faltar `JSF_API_TOKEN`, `SESSION_SECRET` ou `WEBHOOK_SECRET` (ou se um segredo for curto demais, ou o gateway não for https em produção), e diz exatamente qual variável está errada', () => {
    const validBase: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgresql://loja:loja@localhost:5432/loja',
      JSF_API_URL: 'https://www.juntosefaz.com.br/gateway/api/v1',
      JSF_API_TOKEN: 'token-de-teste',
      SESSION_SECRET: 'segredo-sessao-com-mais-de-32-caracteres-ok',
      WEBHOOK_SECRET: 'segredo-webhook-com-mais-de-32-caracteres-ok',
      APP_URL: 'http://localhost:3000',
      PORT: '3000',
      NODE_ENV: 'test',
    };

    const allCheckedKeys = [
      'JSF_API_TOKEN',
      'SESSION_SECRET',
      'WEBHOOK_SECRET',
      'JSF_API_URL',
    ] as const;

    const expectOnlyKeyMentioned = (
      env: NodeJS.ProcessEnv,
      expectedKey: (typeof allCheckedKeys)[number],
    ) => {
      let caught: Error | undefined;
      try {
        parseEnv(env);
      } catch (err) {
        caught = err as Error;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(caught!.message).toContain(expectedKey);
      for (const otherKey of allCheckedKeys) {
        if (otherKey !== expectedKey) {
          expect(caught!.message).not.toContain(otherKey);
        }
      }
    };

    // Variáveis ausentes
    const withoutToken = { ...validBase };
    delete withoutToken.JSF_API_TOKEN;
    expectOnlyKeyMentioned(withoutToken, 'JSF_API_TOKEN');

    const withoutSession = { ...validBase };
    delete withoutSession.SESSION_SECRET;
    expectOnlyKeyMentioned(withoutSession, 'SESSION_SECRET');

    const withoutWebhook = { ...validBase };
    delete withoutWebhook.WEBHOOK_SECRET;
    expectOnlyKeyMentioned(withoutWebhook, 'WEBHOOK_SECRET');

    // Valores vazios
    expectOnlyKeyMentioned({ ...validBase, JSF_API_TOKEN: '' }, 'JSF_API_TOKEN');
    expectOnlyKeyMentioned({ ...validBase, SESSION_SECRET: '' }, 'SESSION_SECRET');
    expectOnlyKeyMentioned({ ...validBase, WEBHOOK_SECRET: '' }, 'WEBHOOK_SECRET');

    // Segredos com menos de 32 caracteres
    expectOnlyKeyMentioned(
      { ...validBase, SESSION_SECRET: 'curto-demais' },
      'SESSION_SECRET',
    );
    expectOnlyKeyMentioned(
      { ...validBase, WEBHOOK_SECRET: 'curto-demais' },
      'WEBHOOK_SECRET',
    );

    // HTTP no gateway em produção deve ser recusado citando só JSF_API_URL
    expectOnlyKeyMentioned(
      {
        ...validBase,
        NODE_ENV: 'production',
        JSF_API_URL: 'http://www.juntosefaz.com.br/gateway/api/v1',
      },
      'JSF_API_URL',
    );
  });

  it('BASE-06 — As respostas trazem cabeçalhos de segurança (ex.: `X-Content-Type-Options: nosniff`)', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('BASE-07 — O seed cria os produtos do catálogo, e rodar o seed duas vezes não duplica nada', async () => {
    await seedProducts(prisma);
    const firstRun = await prisma.product.findMany({ orderBy: { slug: 'asc' } });

    await seedProducts(prisma);
    const secondRun = await prisma.product.findMany({ orderBy: { slug: 'asc' } });

    expect(firstRun).toHaveLength(5);
    expect(secondRun).toHaveLength(5);
    expect(secondRun.map((p) => ({ slug: p.slug, priceCents: p.priceCents }))).toEqual([
      { slug: 'checklist-entrevista-junior', priceCents: 3990 },
      { slug: 'guia-git-iniciantes', priceCents: 2990 },
      { slug: 'mapa-estudos-node', priceCents: 4990 },
      { slug: 'snippets-express', priceCents: 2490 },
      { slug: 'templates-readme', priceCents: 1990 },
    ]);
  });

  it('BASE-08 — Corpo maior que o limite responde 413 `PAYLOAD_TOO_LARGE` no formato padrão de erro, e não 500', async () => {
    const { app } = createTestApp();
    const oversizedPayload = JSON.stringify({ data: 'x'.repeat(200 * 1024) });

    const res = await request(app)
      .post('/api/orders')
      .set('Content-Type', 'application/json')
      .send(oversizedPayload);

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: expect.any(String),
      },
    });
  });

  it(
    'BASE-09 — A rota de teste `/__test/login` só existe com NODE_ENV=test (404 em development e production), e o servidor real se recusa a iniciar com NODE_ENV=test',
    async () => {
      // Em test, /__test/login existe e autentica
      const { app: testApp } = createTestApp({ env: { NODE_ENV: 'test' } });
      const okRes = await request(testApp)
        .post('/__test/login')
        .send({ userId: '00000000-0000-0000-0000-000000000001' });
      expect(okRes.status).toBe(200);

      // Em development e production, responde 404
      for (const nodeEnv of ['development', 'production'] as const) {
        const { app: otherApp } = createTestApp({ env: { NODE_ENV: nodeEnv } });
        const res = await request(otherApp)
          .post('/__test/login')
          .send({ userId: '00000000-0000-0000-0000-000000000001' });
        expect(res.status, `NODE_ENV=${nodeEnv}`).toBe(404);
      }

      // O servidor real (src/server.ts) deve se recusar a subir com NODE_ENV=test
      const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
      const serverPath = path.resolve(process.cwd(), 'src/server.ts');
      const child = spawnSync(tsxBin, [serverPath], {
        env: {
          ...process.env,
          NODE_ENV: 'test',
          PORT: '3999',
          JSF_API_TOKEN: 'token-apenas-para-teste-recusa',
          SESSION_SECRET: 'segredo-sessao-com-mais-de-32-caracteres-ok',
          WEBHOOK_SECRET: 'segredo-webhook-com-mais-de-32-caracteres-ok',
        },
        encoding: 'utf-8',
        timeout: 8000,
      });

      expect(child.error).toBeUndefined();
      expect(child.status).not.toBe(0);
      expect(`${child.stdout}\n${child.stderr}`).toMatch(/NODE_ENV=test/i);
    },
    10000,
  );

  it('BASE-10 — `GET /health` com o banco fora do ar responde 503 com `status: "error"` e `db: "down"`', async () => {
    const brokenPrisma = {
      $queryRaw: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
      },
    } as unknown as PrismaClient;

    const { app } = createTestApp({ prisma: brokenPrisma });
    const res = await request(app).get('/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'error', db: 'down' });
  });
});
