import { createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { parseEnv } from '../../src/config/env';
import { prisma } from '../../src/db/prisma';
import { FakeGateway } from '../../src/gateway/fake';
import {
  GatewayAuthError,
  GatewayUnavailableError,
  type PaymentActionResult,
} from '../../src/gateway/types';
import { transicionarPedido } from '../../src/services/order-status';
import { createTestApp } from '../helpers/app';
import { loginComo } from '../helpers/auth';
import { limparBanco } from '../helpers/db';
import { criarPedido, criarProduto, criarUsuario } from '../helpers/factories';

const DEFAULT_PAYER = {
  name: 'Cliente Teste',
  email: 'cliente@teste.dev',
};

function checkoutBody(
  productSlug: unknown,
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    productSlug,
    payer: DEFAULT_PAYER,
    acceptTerms: true,
    ...extras,
  };
}

describe('PED — Pedidos e pagamentos', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('PED-01 — Usuário logado compra um produto: responde 201, status "aguardando", com código Pix e o preço do produto', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-git-iniciantes',
      title: 'Guia de Git para iniciantes',
      priceCents: 2990,
      fileName: 'guia-git-iniciantes.md',
    });

    const { app, gateway } = createTestApp();
    gateway.setNextCreateResult({
      paymentId: 'pay_pix_001',
      status: 'pending',
      pixCode: '00020126580014br.gov.bcb.pix_pedido_01',
    });

    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent
      .post('/api/orders')
      .send(checkoutBody(product.slug));

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      order: {
        id: expect.any(String),
        status: 'pending',
        amountCents: 2990,
        pixCode: '00020126580014br.gov.bcb.pix_pedido_01',
        expiresAt: expect.any(String),
        payer: DEFAULT_PAYER,
        product: {
          slug: 'guia-git-iniciantes',
          title: 'Guia de Git para iniciantes',
        },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    });
    expect(res.body.order).not.toHaveProperty('userId');
    expect(res.body.order.product).not.toHaveProperty('fileName');

    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0]).toEqual({
      method: 'createPixPayment',
      args: expect.objectContaining({
        amountCents: 2990,
        reference: res.body.order.id,
        payer: DEFAULT_PAYER,
      }),
    });

    const saved = await prisma.order.findUniqueOrThrow({
      where: { id: res.body.order.id },
    });
    expect(saved.userId).toBe(user.id);
    expect(saved.productId).toBe(product.id);
    expect(saved.amountCents).toBe(2990);
    expect(saved.status).toBe('pending');
    expect(saved.gatewayPaymentId).toBe('pay_pix_001');
    expect(saved.pixCode).toBe('00020126580014br.gov.bcb.pix_pedido_01');
    expect(saved.payerName).toBe(DEFAULT_PAYER.name);
    expect(saved.payerEmail).toBe(DEFAULT_PAYER.email);
  });

  it('PED-02 — Mandar um preço no corpo da compra é ignorado: vale o preço do banco', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'mapa-estudos-node',
      title: 'Mapa de estudos Node.js',
      priceCents: 4990,
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post('/api/orders').send(
      checkoutBody(product.slug, {
        amount: 1,
        price: 1,
        amountCents: 100,
        priceCents: 100,
      }),
    );

    expect(res.status).toBe(201);
    expect(res.body.order.amountCents).toBe(4990);
    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0]).toEqual({
      method: 'createPixPayment',
      args: expect.objectContaining({
        amountCents: 4990,
      }),
    });

    const saved = await prisma.order.findUniqueOrThrow({
      where: { id: res.body.order.id },
    });
    expect(saved.amountCents).toBe(4990);
  });

  it('PED-03 — Comprar produto que não existe ou está desativado responde 404', async () => {
    const user = await criarUsuario();
    await criarProduto({
      slug: 'produto-inativo',
      active: false,
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const missing = await agent
      .post('/api/orders')
      .send(checkoutBody('nao-existe'));
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });

    const inactive = await agent
      .post('/api/orders')
      .send(checkoutBody('produto-inativo'));
    expect(inactive.status).toBe(404);
    expect(inactive.body.error.code).toBe('NOT_FOUND');

    expect(gateway.calls).toHaveLength(0);
  });

  it('PED-04 — Compra sem `productSlug`, ou com `productSlug` que não é texto, responde 400', async () => {
    const user = await criarUsuario();
    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const emptyBody = await agent.post('/api/orders').send({});
    expect(emptyBody.status).toBe(400);
    expect(emptyBody.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: expect.any(String),
        details: expect.arrayContaining([
          expect.objectContaining({ field: 'productSlug' }),
        ]),
      },
    });

    const blankSlug = await agent
      .post('/api/orders')
      .send(checkoutBody('   '));
    expect(blankSlug.status).toBe(400);
    expect(blankSlug.body.error.code).toBe('VALIDATION_ERROR');

    for (const invalidSlug of [123, true, ['guia-git'], { slug: 'a' }, null]) {
      const nonStringRes = await agent
        .post('/api/orders')
        .send(checkoutBody(invalidSlug));
      expect(nonStringRes.status).toBe(400);
      expect(nonStringRes.body.error.code).toBe('VALIDATION_ERROR');
    }

    expect(gateway.calls).toHaveLength(0);
  });

  it('PED-05 — Compra sem login responde 401', async () => {
    const product = await criarProduto({ slug: 'templates-readme' });
    const { app, gateway } = createTestApp();

    const res = await request(app)
      .post('/api/orders')
      .send(checkoutBody(product.slug));

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: {
        code: 'UNAUTHENTICATED',
        message: expect.any(String),
      },
    });
    expect(gateway.calls).toHaveLength(0);

    // Garante que as demais rotas de pedidos também exigem login
    const listRes = await request(app).get('/api/orders');
    expect(listRes.status).toBe(401);
  });

  it('PED-06 — Se o gateway estiver fora do ar, responde 502, o pedido fica gravado como "falhou" e a mensagem é amigável', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'snippets-express',
      priceCents: 2490,
    });

    const { app, gateway } = createTestApp();
    gateway.failNext(
      new GatewayUnavailableError('connect ECONNREFUSED 10.0.0.1:443'),
    );

    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent
      .post('/api/orders')
      .send(checkoutBody(product.slug));

    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      error: {
        code: 'PAYMENT_PROVIDER_ERROR',
        message: expect.any(String),
      },
    });
    expect(res.body.error.message).not.toMatch(/ECONNREFUSED|10\.0\.0\.1|stack/i);

    const orders = await prisma.order.findMany({
      where: { userId: user.id },
      include: { events: true },
    });
    expect(orders).toHaveLength(1);
    expect(orders[0].status).toBe('failed');
    expect(orders[0].events).toHaveLength(1);
    expect(orders[0].events[0]).toMatchObject({
      from: 'pending',
      to: 'failed',
      source: 'gateway',
    });
  });

  it('PED-07 — Se o gateway recusar a credencial, responde 502 sem mostrar o token', async () => {
    const secretToken = 'token-super-secreto-jsf-987654321';
    const user = await criarUsuario();
    const product = await criarProduto({ slug: 'checklist-entrevista-junior' });

    const { app, gateway } = createTestApp({
      env: { JSF_API_TOKEN: secretToken },
    });
    gateway.failNext(
      new GatewayAuthError(`401 Unauthorized com Bearer ${secretToken}`),
    );

    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent
      .post('/api/orders')
      .send(checkoutBody(product.slug));

    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      error: {
        code: 'PAYMENT_PROVIDER_ERROR',
        message: expect.any(String),
      },
    });
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(secretToken);
    expect(serialized).not.toMatch(/Bearer/i);

    const orders = await prisma.order.findMany({ where: { userId: user.id } });
    expect(orders).toHaveLength(1);
    expect(orders[0].status).toBe('failed');
  });

  it('PED-08 — O dono vê o pedido com status, produto e histórico', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-git-iniciantes',
      title: 'Guia de Git para iniciantes',
      priceCents: 2990,
      fileName: 'guia-git-iniciantes.md',
    });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
    });
    await transicionarPedido(order.id, 'approved', 'webhook');

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get(`/api/orders/${order.id}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      order: {
        id: order.id,
        status: 'approved',
        amountCents: 2990,
        pixCode: order.pixCode,
        expiresAt: null,
        payer: null,
        product: {
          slug: 'guia-git-iniciantes',
          title: 'Guia de Git para iniciantes',
        },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        history: [
          {
            from: 'pending',
            to: 'approved',
            source: 'webhook',
            createdAt: expect.any(String),
          },
        ],
      },
    });
    expect(res.body.order).not.toHaveProperty('userId');
    expect(res.body.order.product).not.toHaveProperty('fileName');
  });

  it('PED-09 — Ver o pedido de outro usuário responde 404', async () => {
    const owner = await criarUsuario();
    const intruder = await criarUsuario();
    const order = await criarPedido({ userId: owner.id });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, intruder);

    const res = await agent.get(`/api/orders/${order.id}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });
  });

  it('PED-10 — "Meus pedidos" lista só os pedidos do usuário, do mais novo para o mais antigo', async () => {
    const userA = await criarUsuario();
    const userB = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-git-iniciantes',
      title: 'Guia de Git',
      fileName: 'guia-git-iniciantes.md',
    });

    const older = await criarPedido({
      userId: userA.id,
      productId: product.id,
      status: 'approved',
    });
    const newer = await criarPedido({
      userId: userA.id,
      productId: product.id,
      status: 'pending',
    });
    await criarPedido({
      userId: userB.id,
      productId: product.id,
      status: 'approved',
    });

    // Garante ordenação determinística sem depender da resolução de milissegundos
    await prisma.order.update({
      where: { id: older.id },
      data: { createdAt: new Date('2026-11-01T10:00:00.000Z') },
    });
    await prisma.order.update({
      where: { id: newer.id },
      data: { createdAt: new Date('2026-11-02T10:00:00.000Z') },
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, userA);

    const res = await agent.get('/api/orders');

    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(2);
    expect(res.body.orders.map((o: { id: string }) => o.id)).toEqual([
      newer.id,
      older.id,
    ]);
    for (const item of res.body.orders) {
      expect(item).not.toHaveProperty('userId');
      expect(item.product).not.toHaveProperty('fileName');
    }
  });

  it('PED-11 — Estornar um pedido pago responde 200, chama o estorno no gateway e o status vira "estornado"', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'approved',
      gatewayPaymentId: 'pay_approved_11',
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(`/api/orders/${order.id}/refund`);

    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({
      id: order.id,
      status: 'refunded',
    });
    expect(gateway.calls).toEqual([
      {
        method: 'refundPayment',
        args: { paymentId: 'pay_approved_11' },
      },
    ]);

    const updated = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { events: true },
    });
    expect(updated.status).toBe('refunded');
    expect(updated.events).toHaveLength(1);
    expect(updated.events[0]).toMatchObject({
      from: 'approved',
      to: 'refunded',
      source: 'api',
    });
  });

  it('PED-12 — Estornar um pedido recusado responde 409 e o status continua "recusado"', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'declined',
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(`/api/orders/${order.id}/refund`);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'INVALID_TRANSITION',
        message: expect.any(String),
      },
    });
    expect(gateway.calls).toHaveLength(0);

    const unchanged = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(unchanged.status).toBe('declined');
  });

  it('PED-13 — Estornar um pedido que ainda está aguardando responde 409', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'pending',
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(`/api/orders/${order.id}/refund`);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'INVALID_TRANSITION',
        message: expect.any(String),
      },
    });
    expect(gateway.calls).toHaveLength(0);

    const unchanged = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(unchanged.status).toBe('pending');
  });

  it('PED-14 — O dono de um pedido pago consegue baixar o arquivo', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-git-iniciantes',
      fileName: 'guia-git-iniciantes.md',
    });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'approved',
    });

    const expectedContent = await fs.readFile(
      path.resolve(process.cwd(), 'storage/guia-git-iniciantes.md'),
      'utf-8',
    );

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get(`/api/orders/${order.id}/download`);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment/i);
    expect(res.headers['content-disposition']).toContain(
      'guia-git-iniciantes.md',
    );
    expect(res.text).toBe(expectedContent);
  });

  it('PED-15 — Baixar um pedido que ainda está aguardando responde 403 "pagamento ainda não aprovado"', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'pending',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get(`/api/orders/${order.id}/download`);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: {
        code: 'PAYMENT_NOT_APPROVED',
        message: expect.stringMatching(/pagamento ainda não aprovado/i),
      },
    });
  });

  it('PED-16 — Baixar o pedido de outro usuário responde 404', async () => {
    const owner = await criarUsuario();
    const intruder = await criarUsuario();
    const order = await criarPedido({
      userId: owner.id,
      status: 'approved',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, intruder);

    const res = await agent.get(`/api/orders/${order.id}/download`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });
  });

  it('PED-17 — Depois do estorno, o download é bloqueado (403)', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'approved',
      gatewayPaymentId: 'pay_refund_download',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const refundRes = await agent.post(`/api/orders/${order.id}/refund`);
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.order.status).toBe('refunded');

    const downloadRes = await agent.get(`/api/orders/${order.id}/download`);
    expect(downloadRes.status).toBe(403);
    expect(downloadRes.body).toEqual({
      error: {
        code: 'PAYMENT_NOT_APPROVED',
        message: expect.any(String),
      },
    });
  });

  it('PED-18 — Um id de pedido malformado responde 400', async () => {
    const user = await criarUsuario();
    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const getRes = await agent.get('/api/orders/id-invalido');
    expect(getRes.status).toBe(400);
    expect(getRes.body.error.code).toBe('VALIDATION_ERROR');

    const refundRes = await agent.post('/api/orders/id-invalido/refund');
    expect(refundRes.status).toBe(400);
    expect(refundRes.body.error.code).toBe('VALIDATION_ERROR');

    const downloadRes = await agent.get('/api/orders/id-invalido/download');
    expect(downloadRes.status).toBe(400);
    expect(downloadRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('PED-19 — Cada mudança de status aparece no histórico com data e origem (api, webhook ou gateway)', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({ slug: 'guia-git-iniciantes' });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    // Fluxo 1: criação -> aprovação (webhook) -> estorno (api)
    const createRes = await agent
      .post('/api/orders')
      .send(checkoutBody(product.slug));
    expect(createRes.status).toBe(201);
    const orderId = createRes.body.order.id as string;

    await transicionarPedido(orderId, 'approved', 'webhook');
    const refundRes = await agent.post(`/api/orders/${orderId}/refund`);
    expect(refundRes.status).toBe(200);

    const detailRes = await agent.get(`/api/orders/${orderId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.order.history).toHaveLength(2);
    expect(detailRes.body.order.history[0]).toEqual({
      from: 'pending',
      to: 'approved',
      source: 'webhook',
      createdAt: expect.any(String),
    });
    expect(detailRes.body.order.history[1]).toEqual({
      from: 'approved',
      to: 'refunded',
      source: 'api',
      createdAt: expect.any(String),
    });
    expect(
      new Date(detailRes.body.order.history[0].createdAt).getTime(),
    ).toBeLessThanOrEqual(
      new Date(detailRes.body.order.history[1].createdAt).getTime(),
    );

    // Fluxo 2: falha no gateway registra origem "gateway" no histórico
    gateway.failNext(new GatewayUnavailableError('Timeout no gateway'));
    const failRes = await agent
      .post('/api/orders')
      .send(checkoutBody(product.slug));
    expect(failRes.status).toBe(502);

    const failedOrder = await prisma.order.findFirstOrThrow({
      where: { userId: user.id, status: 'failed' },
    });
    const failedDetailRes = await agent.get(`/api/orders/${failedOrder.id}`);
    expect(failedDetailRes.status).toBe(200);
    expect(failedDetailRes.body.order.history).toEqual([
      {
        from: 'pending',
        to: 'failed',
        source: 'gateway',
        createdAt: expect.any(String),
      },
    ]);
  });

  it('PED-20 — Ver, estornar e baixar sem login respondem 401', async () => {
    const order = await criarPedido({ status: 'approved' });
    const { app, gateway } = createTestApp();

    const listRes = await request(app).get('/api/orders');
    expect(listRes.status).toBe(401);
    expect(listRes.body.error.code).toBe('UNAUTHENTICATED');

    const detailRes = await request(app).get(`/api/orders/${order.id}`);
    expect(detailRes.status).toBe(401);
    expect(detailRes.body.error.code).toBe('UNAUTHENTICATED');

    const refundRes = await request(app).post(`/api/orders/${order.id}/refund`);
    expect(refundRes.status).toBe(401);
    expect(refundRes.body.error.code).toBe('UNAUTHENTICATED');

    const downloadRes = await request(app).get(
      `/api/orders/${order.id}/download`,
    );
    expect(downloadRes.status).toBe(401);
    expect(downloadRes.body.error.code).toBe('UNAUTHENTICATED');

    expect(gateway.calls).toHaveLength(0);
  });

  it('PED-21 — Estornar o pedido de outro usuário responde 404 e não chama o gateway', async () => {
    const owner = await criarUsuario();
    const intruder = await criarUsuario();
    const order = await criarPedido({
      userId: owner.id,
      status: 'approved',
      gatewayPaymentId: 'pay_owner_21',
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, intruder);

    const res = await agent.post(`/api/orders/${order.id}/refund`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });
    expect(gateway.calls).toHaveLength(0);

    const unchanged = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(unchanged.status).toBe('approved');
  });

  it('PED-22 — Se o gateway falhar no estorno, responde 502 e o pedido continua "pago"', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'approved',
      gatewayPaymentId: 'pay_refund_fail_22',
    });

    const { app, gateway } = createTestApp();
    gateway.failNext(new GatewayUnavailableError('Gateway fora do ar'));

    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(`/api/orders/${order.id}/refund`);

    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      error: {
        code: 'PAYMENT_PROVIDER_ERROR',
        message: expect.any(String),
      },
    });

    const unchanged = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { events: true },
    });
    expect(unchanged.status).toBe('approved');
    expect(unchanged.events).toHaveLength(0);
  });

  it('PED-23 — Baixar pedido recusado, que falhou ou expirado responde 403', async () => {
    const user = await criarUsuario();
    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    for (const status of ['declined', 'failed', 'expired'] as const) {
      const order = await criarPedido({
        userId: user.id,
        status,
      });

      const res = await agent.get(`/api/orders/${order.id}/download`);

      expect(res.status, `status=${status}`).toBe(403);
      expect(res.body, `status=${status}`).toEqual({
        error: {
          code: 'PAYMENT_NOT_APPROVED',
          message: expect.any(String),
        },
      });
    }
  });

  it('PED-24 — Estornar de novo um pedido já estornado responde 409', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'refunded',
      gatewayPaymentId: 'pay_already_refunded_24',
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(`/api/orders/${order.id}/refund`);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'INVALID_TRANSITION',
        message: expect.any(String),
      },
    });
    expect(gateway.calls).toHaveLength(0);

    const unchanged = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(unchanged.status).toBe('refunded');
  });

  it('PED-25 — O download nunca sai da pasta `storage/`, mesmo que o nome do arquivo tenha `../`', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'produto-traversal',
      fileName: '../package.json',
    });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'approved',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get(`/api/orders/${order.id}/download`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });
    expect(res.text).not.toContain('loja-dev-juntosefaz');
  });

  it('PED-26 — Dois estornos ao mesmo tempo chamam o estorno do gateway uma vez só', async () => {
    class SlowRefundFakeGateway extends FakeGateway {
      override async refundPayment(
        paymentId: string,
      ): Promise<PaymentActionResult> {
        // Simula latência de rede do gateway para expor corrida sem advisory lock
        await new Promise((resolve) => setTimeout(resolve, 30));
        return super.refundPayment(paymentId);
      }
    }

    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'approved',
      gatewayPaymentId: 'pay_concurrent_refund_26',
    });

    const slowGateway = new SlowRefundFakeGateway();
    const { app } = createTestApp({ gateway: slowGateway });
    const agent = request.agent(app);
    await loginComo(agent, user);

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        agent.post(`/api/orders/${order.id}/refund`),
      ),
    );

    const statuses = responses.map((r) => r.status);
    const okResponses = statuses.filter((s) => s === 200);
    const conflictResponses = statuses.filter((s) => s === 409);

    expect(okResponses).toHaveLength(1);
    expect(conflictResponses).toHaveLength(9);

    const refundCalls = slowGateway.calls.filter(
      (c) => c.method === 'refundPayment',
    );
    expect(refundCalls).toHaveLength(1);

    const finalOrder = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { events: true },
    });
    expect(finalOrder.status).toBe('refunded');
    expect(finalOrder.events).toHaveLength(1);
    expect(finalOrder.events[0]).toMatchObject({
      from: 'approved',
      to: 'refunded',
      source: 'api',
    });
  });

  it('PED-27 — Se o Pix foi criado mas o banco falhou ao salvar, o pedido não vira "falhou" e o erro fica no log com o id do pagamento', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-conciliacao',
      priceCents: 3500,
    });

    const failingPrisma = new Proxy(prisma, {
      get(target, prop, receiver) {
        if (prop === 'order') {
          return new Proxy(target.order, {
            get(orderTarget, orderProp, orderReceiver) {
              if (orderProp === 'update') {
                return vi
                  .fn()
                  .mockRejectedValue(
                    new Error('Falha simulada de conexão ao salvar Pix'),
                  );
              }
              return Reflect.get(orderTarget, orderProp, orderReceiver);
            },
          });
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as unknown as PrismaClient;

    const { app, gateway } = createTestApp({ prisma: failingPrisma });
    gateway.setNextCreateResult({
      paymentId: 'pay_conciliacao_27',
      status: 'pending',
      pixCode: '00020126580014br.gov.bcb.pix_27',
    });

    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    try {
      const agent = request.agent(app);
      await loginComo(agent, user);

      const res = await agent
        .post('/api/orders')
        .send(checkoutBody(product.slug));

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: {
          code: 'INTERNAL_ERROR',
          message: expect.any(String),
        },
      });

      const savedOrders = await prisma.order.findMany({
        where: { userId: user.id },
        include: { events: true },
      });
      expect(savedOrders).toHaveLength(1);
      expect(savedOrders[0].status).toBe('pending');
      expect(savedOrders[0].events).toHaveLength(0);

      const loggedLines = consoleErrorSpy.mock.calls.map((args) =>
        args.map(String).join(' '),
      );
      expect(
        loggedLines.some(
          (line) =>
            line.includes('pay_conciliacao_27') &&
            line.includes(savedOrders[0].id),
        ),
      ).toBe(true);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('PED-28 — Mais de 20 compras por minuto do mesmo usuário respondem 429', async () => {
    const user = await criarUsuario();
    const otherUser = await criarUsuario();
    const product = await criarProduto({ slug: 'guia-rate-limit' });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    for (let i = 0; i < 20; i += 1) {
      const res = await agent
        .post('/api/orders')
        .send(checkoutBody(product.slug));
      expect(res.status, `compra #${i + 1}`).toBe(201);
    }

    const blocked = await agent
      .post('/api/orders')
      .send(checkoutBody(product.slug));
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: expect.any(String),
      },
    });

    // Outro usuário não é bloqueado pelo limite do primeiro
    const otherAgent = request.agent(app);
    await loginComo(otherAgent, otherUser);
    const otherRes = await otherAgent
      .post('/api/orders')
      .send(checkoutBody(product.slug));
    expect(otherRes.status).toBe(201);
  });

  it('PED-29 — O dono cancela um pedido aguardando: o cancelamento é chamado no gateway e o status vira "cancelado"', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-cancelamento',
      title: 'Guia de Cancelamento',
      priceCents: 2990,
    });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_pending_29',
    });

    const { app, gateway } = createTestApp();

    // Sem login responde 401
    const unauthRes = await request(app).post(`/api/orders/${order.id}/cancel`);
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.body.error.code).toBe('UNAUTHENTICATED');

    const agent = request.agent(app);
    await loginComo(agent, user);

    // ID malformado responde 400
    const badIdRes = await agent.post('/api/orders/id-invalido/cancel');
    expect(badIdRes.status).toBe(400);
    expect(badIdRes.body.error.code).toBe('VALIDATION_ERROR');

    const res = await agent.post(`/api/orders/${order.id}/cancel`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      order: {
        id: order.id,
        status: 'cancelled',
        amountCents: 2990,
        pixCode: order.pixCode,
        expiresAt: null,
        payer: null,
        product: {
          slug: 'guia-cancelamento',
          title: 'Guia de Cancelamento',
        },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    });
    expect(res.body.order).not.toHaveProperty('userId');
    expect(res.body.order.product).not.toHaveProperty('fileName');

    expect(gateway.calls).toEqual([
      {
        method: 'cancelPayment',
        args: { paymentId: 'pay_pending_29' },
      },
    ]);

    const updated = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { events: true },
    });
    expect(updated.status).toBe('cancelled');
    expect(updated.events).toHaveLength(1);
    expect(updated.events[0]).toMatchObject({
      from: 'pending',
      to: 'cancelled',
      source: 'api',
    });

    // Depois de cancelado, o download continua bloqueado (403)
    const downloadRes = await agent.get(`/api/orders/${order.id}/download`);
    expect(downloadRes.status).toBe(403);
    expect(downloadRes.body.error.code).toBe('PAYMENT_NOT_APPROVED');
  });

  it('PED-30 — Cancelar pedido que não está aguardando responde 409, e o de outro usuário responde 404 (sem chamar o gateway)', async () => {
    const owner = await criarUsuario();
    const intruder = await criarUsuario();

    const { app, gateway } = createTestApp();
    const ownerAgent = request.agent(app);
    await loginComo(ownerAgent, owner);

    const nonPendingStatuses = [
      'approved',
      'declined',
      'failed',
      'expired',
      'refunded',
      'cancelled',
    ] as const;

    for (const status of nonPendingStatuses) {
      const order = await criarPedido({
        userId: owner.id,
        status,
        gatewayPaymentId: `pay_non_pending_${status}`,
      });

      const res = await ownerAgent.post(`/api/orders/${order.id}/cancel`);
      expect(res.status, `status=${status}`).toBe(409);
      expect(res.body, `status=${status}`).toEqual({
        error: {
          code: 'INVALID_TRANSITION',
          message: expect.any(String),
        },
      });

      const unchanged = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
      });
      expect(unchanged.status, `status=${status}`).toBe(status);
    }

    // Pedido aguardando de outro usuário responde 404 e não chama o gateway
    const otherPendingOrder = await criarPedido({
      userId: owner.id,
      status: 'pending',
      gatewayPaymentId: 'pay_owner_pending_30',
    });

    const intruderAgent = request.agent(app);
    await loginComo(intruderAgent, intruder);

    const intruderRes = await intruderAgent.post(
      `/api/orders/${otherPendingOrder.id}/cancel`,
    );
    expect(intruderRes.status).toBe(404);
    expect(intruderRes.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });

    const stillPending = await prisma.order.findUniqueOrThrow({
      where: { id: otherPendingOrder.id },
    });
    expect(stillPending.status).toBe('pending');
    expect(gateway.calls).toHaveLength(0);
  });

  it('PED-31 — Se o gateway falhar ao cancelar, responde 502 e o pedido continua aguardando', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'pending',
      gatewayPaymentId: 'pay_cancel_fail_31',
    });

    const { app, gateway } = createTestApp();
    gateway.failNext(new GatewayUnavailableError('Gateway fora do ar'));

    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(`/api/orders/${order.id}/cancel`);

    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      error: {
        code: 'PAYMENT_PROVIDER_ERROR',
        message: expect.any(String),
      },
    });

    const unchanged = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { events: true },
    });
    expect(unchanged.status).toBe('pending');
    expect(unchanged.events).toHaveLength(0);
  });

  it(
    'PED-32 — Cancelar e simular pagamento ao mesmo tempo no mesmo pedido: só um vale, e o outro responde 409',
    async () => {
      class SlowRaceFakeGateway extends FakeGateway {
        private wait(): Promise<void> {
          return new Promise((resolve) => setTimeout(resolve, 40));
        }

        override async approvePayment(
          paymentId: string,
        ): Promise<PaymentActionResult> {
          await this.wait();
          return super.approvePayment(paymentId);
        }

        override async cancelPayment(
          paymentId: string,
        ): Promise<PaymentActionResult> {
          await this.wait();
          return super.cancelPayment(paymentId);
        }
      }

      const user = await criarUsuario();

      // 5 rodadas para garantir a detecção determinística de corrida caso a trava seja removida
      for (let round = 0; round < 5; round += 1) {
        const slowGateway = new SlowRaceFakeGateway();
        const { app } = createTestApp({ gateway: slowGateway });
        const entregas: Array<{ url: string; body: string; signature: string }> =
          [];
        app.locals.deliverWebhook = async (
          url: string,
          body: string,
          signature: string,
        ) => {
          entregas.push({ url, body, signature });
          const res = await request(app)
            .post(new URL(url).pathname)
            .set('Content-Type', 'application/json')
            .set('X-Signature', signature)
            .send(body);
          return { status: res.status };
        };

        const order = await criarPedido({
          userId: user.id,
          status: 'pending',
          gatewayPaymentId: `pay_race_32_${round}`,
        });

        const abaCancelar = request.agent(app);
        const abaSimular = request.agent(app);
        await loginComo(abaCancelar, user);
        await loginComo(abaSimular, user);

        const [resCancelar, resSimular] = await Promise.all([
          abaCancelar.post(`/api/orders/${order.id}/cancel`),
          abaSimular
            .post(`/api/orders/${order.id}/simulate-payment`)
            .send({ result: 'approved' }),
        ]);

        const cancelWon = resCancelar.status === 200;
        const simWon = resSimular.status === 202;

        expect(
          cancelWon !== simWon,
          `rodada ${round + 1}: cancelar=${resCancelar.status}, simular=${resSimular.status}`,
        ).toBe(true);

        if (cancelWon) {
          expect(resCancelar.body.order.status).toBe('cancelled');
          expect(resSimular.status).toBe(409);
          expect(resSimular.body.error.code).toBe('INVALID_TRANSITION');
          expect(slowGateway.calls, `rodada ${round + 1}`).toEqual([
            {
              method: 'cancelPayment',
              args: { paymentId: `pay_race_32_${round}` },
            },
          ]);
          expect(entregas, `rodada ${round + 1}`).toHaveLength(0);
        } else {
          expect(resSimular.body.order.status).toBe('approved');
          expect(resCancelar.status).toBe(409);
          expect(resCancelar.body.error.code).toBe('INVALID_TRANSITION');
          expect(slowGateway.calls, `rodada ${round + 1}`).toEqual([
            {
              method: 'approvePayment',
              args: { paymentId: `pay_race_32_${round}` },
            },
          ]);
          expect(entregas, `rodada ${round + 1}`).toHaveLength(1);
        }

        const expectedStatus = cancelWon ? 'cancelled' : 'approved';
        const expectedSource = cancelWon ? 'api' : 'webhook';
        const finalOrder = await prisma.order.findUniqueOrThrow({
          where: { id: order.id },
          include: { events: true },
        });
        expect(finalOrder.status, `rodada ${round + 1}`).toBe(expectedStatus);
        expect(finalOrder.events, `rodada ${round + 1}`).toHaveLength(1);
        expect(finalOrder.events[0], `rodada ${round + 1}`).toMatchObject({
          from: 'pending',
          to: expectedStatus,
          source: expectedSource,
        });
      }
    },
    15000,
  );

  it('PED-33 — A compra exige nome do pagador, e-mail válido e o aceite dos termos; faltando algum, responde 400 dizendo qual campo', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({ slug: 'guia-checkout-validacao' });
    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const invalidCases: Array<{
      label: string;
      body: Record<string, unknown>;
      expectedFields: string[];
    }> = [
      {
        label: 'sem payer',
        body: { productSlug: product.slug, acceptTerms: true },
        expectedFields: ['payer'],
      },
      {
        label: 'nome vazio após trim',
        body: {
          productSlug: product.slug,
          payer: { name: '   ', email: 'maria@exemplo.com' },
          acceptTerms: true,
        },
        expectedFields: ['payer.name'],
      },
      {
        label: 'nome com menos de 2 caracteres',
        body: {
          productSlug: product.slug,
          payer: { name: ' A ', email: 'maria@exemplo.com' },
          acceptTerms: true,
        },
        expectedFields: ['payer.name'],
      },
      {
        label: 'nome acima de 80 caracteres',
        body: {
          productSlug: product.slug,
          payer: { name: 'A'.repeat(81), email: 'maria@exemplo.com' },
          acceptTerms: true,
        },
        expectedFields: ['payer.name'],
      },
      {
        label: 'e-mail inválido',
        body: {
          productSlug: product.slug,
          payer: { name: 'Maria Silva', email: 'nao-e-um-email' },
          acceptTerms: true,
        },
        expectedFields: ['payer.email'],
      },
      {
        label: 'e-mail acima de 254 caracteres',
        body: {
          productSlug: product.slug,
          payer: {
            name: 'Maria Silva',
            email: `${'a'.repeat(246)}@teste.com`,
          },
          acceptTerms: true,
        },
        expectedFields: ['payer.email'],
      },
      {
        label: 'acceptTerms ausente',
        body: {
          productSlug: product.slug,
          payer: { name: 'Maria Silva', email: 'maria@exemplo.com' },
        },
        expectedFields: ['acceptTerms'],
      },
      {
        label: 'acceptTerms false',
        body: {
          productSlug: product.slug,
          payer: { name: 'Maria Silva', email: 'maria@exemplo.com' },
          acceptTerms: false,
        },
        expectedFields: ['acceptTerms'],
      },
      {
        label: 'acceptTerms como string "true"',
        body: {
          productSlug: product.slug,
          payer: { name: 'Maria Silva', email: 'maria@exemplo.com' },
          acceptTerms: 'true',
        },
        expectedFields: ['acceptTerms'],
      },
      {
        label: 'todos os campos do checkout inválidos',
        body: {
          productSlug: product.slug,
          payer: { name: ' ', email: 'invalido' },
          acceptTerms: false,
        },
        expectedFields: ['payer.name', 'payer.email', 'acceptTerms'],
      },
    ];

    for (const testCase of invalidCases) {
      const res = await agent.post('/api/orders').send(testCase.body);
      expect(res.status, testCase.label).toBe(400);
      expect(res.body.error.code, testCase.label).toBe('VALIDATION_ERROR');
      const returnedFields = (
        res.body.error.details as Array<{ field: string; message: string }>
      ).map((d) => d.field);
      for (const expectedField of testCase.expectedFields) {
        expect(returnedFields, testCase.label).toContain(expectedField);
      }
    }

    expect(gateway.calls).toHaveLength(0);
    const savedOrders = await prisma.order.findMany({
      where: { userId: user.id },
    });
    expect(savedOrders).toHaveLength(0);
  });

  it('PED-34 — O nome e o e-mail do pagador vão para o gateway e ficam guardados no pedido', async () => {
    const owner = await criarUsuario({
      name: 'Conta Original',
      email: 'conta@exemplo.com',
    });
    const otherUser = await criarUsuario({
      name: 'Outro Cliente',
      email: 'outro@exemplo.com',
    });
    const product = await criarProduto({
      slug: 'guia-checkout-payer',
      title: 'Guia de Checkout',
      priceCents: 3990,
    });
    const legacyOrder = await criarPedido({
      userId: owner.id,
      productId: product.id,
      status: 'approved',
    });

    const { app, gateway } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, owner);

    const createRes = await agent.post('/api/orders').send({
      productSlug: product.slug,
      payer: {
        name: '  Maria da Silva  ',
        email: '  Maria.Silva@Exemplo.COM  ',
      },
      acceptTerms: true,
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body.order.payer).toEqual({
      name: 'Maria da Silva',
      email: 'maria.silva@exemplo.com',
    });

    // Gateway recebeu o pagador normalizado
    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0]).toEqual({
      method: 'createPixPayment',
      args: expect.objectContaining({
        amountCents: 3990,
        reference: createRes.body.order.id,
        payer: {
          name: 'Maria da Silva',
          email: 'maria.silva@exemplo.com',
        },
      }),
    });

    // Banco guardou payer_name e payer_email normalizados
    const saved = await prisma.order.findUniqueOrThrow({
      where: { id: createRes.body.order.id },
    });
    expect(saved.payerName).toBe('Maria da Silva');
    expect(saved.payerEmail).toBe('maria.silva@exemplo.com');

    // GET /api/orders/:id e GET /api/orders devolvem payer no pedido novo e null no antigo
    const detailRes = await agent.get(`/api/orders/${createRes.body.order.id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.order.payer).toEqual({
      name: 'Maria da Silva',
      email: 'maria.silva@exemplo.com',
    });

    const legacyDetailRes = await agent.get(`/api/orders/${legacyOrder.id}`);
    expect(legacyDetailRes.status).toBe(200);
    expect(legacyDetailRes.body.order.payer).toBeNull();

    const listRes = await agent.get('/api/orders');
    expect(listRes.status).toBe(200);
    const listedNew = (
      listRes.body.orders as Array<{ id: string; payer: unknown }>
    ).find((item) => item.id === createRes.body.order.id);
    const listedLegacy = (
      listRes.body.orders as Array<{ id: string; payer: unknown }>
    ).find((item) => item.id === legacyOrder.id);
    expect(listedNew?.payer).toEqual({
      name: 'Maria da Silva',
      email: 'maria.silva@exemplo.com',
    });
    expect(listedLegacy?.payer).toBeNull();

    // Outro usuário não vê pedidos nem dados do pagador
    const otherAgent = request.agent(app);
    await loginComo(otherAgent, otherUser);
    const otherListRes = await otherAgent.get('/api/orders');
    expect(otherListRes.status).toBe(200);
    expect(otherListRes.body.orders).toHaveLength(0);
    const otherDetailRes = await otherAgent.get(
      `/api/orders/${createRes.body.order.id}`,
    );
    expect(otherDetailRes.status).toBe(404);
  });

  it('PED-35 — Um pedido aguardando há mais de 30 minutos vira "expirado" ao ser consultado, com o `/expire` chamado no gateway', async () => {
    // Validação de PIX_EXPIRATION_MINUTES no parseEnv (inteiro positivo, padrão 30)
    const validBaseEnv: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgresql://loja:loja@localhost:5432/loja',
      JSF_API_URL: 'https://www.juntosefaz.com.br/gateway/api/v1',
      JSF_API_TOKEN: 'token-de-teste',
      SESSION_SECRET: 'segredo-sessao-com-mais-de-32-caracteres-ok',
      WEBHOOK_SECRET: 'segredo-webhook-com-mais-de-32-caracteres-ok',
      APP_URL: 'http://localhost:3000',
      PORT: '3000',
      NODE_ENV: 'test',
    };
    expect(parseEnv(validBaseEnv).PIX_EXPIRATION_MINUTES).toBe(30);
    expect(
      parseEnv({ ...validBaseEnv, PIX_EXPIRATION_MINUTES: '15' })
        .PIX_EXPIRATION_MINUTES,
    ).toBe(15);
    for (const badValue of ['0', '-5', '2.5', 'abc', '']) {
      expect(
        () => parseEnv({ ...validBaseEnv, PIX_EXPIRATION_MINUTES: badValue }),
        `PIX_EXPIRATION_MINUTES=${JSON.stringify(badValue)}`,
      ).toThrow(/PIX_EXPIRATION_MINUTES/);
    }

    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-expiracao-35',
      title: 'Guia de Expiração',
      priceCents: 2990,
    });

    const createdAt = new Date('2026-11-30T12:00:00.000Z');
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_expire_35',
      createdAt,
    });

    let currentNow = new Date('2026-11-30T12:30:00.000Z'); // exatamente 30 min (< agora é falso)
    const { app, gateway, env } = createTestApp();
    app.locals.now = () => currentNow;

    const agent = request.agent(app);
    await loginComo(agent, user);

    // Exatamente no limite de 30 min: ainda aguardando, com expiresAt ISO e sem chamar o gateway
    const boundaryRes = await agent.get(`/api/orders/${order.id}`);
    expect(boundaryRes.status).toBe(200);
    expect(boundaryRes.body.order.status).toBe('pending');
    expect(boundaryRes.body.order.expiresAt).toBe('2026-11-30T12:30:00.000Z');
    expect(gateway.calls).toHaveLength(0);

    // 1 ms depois do limite: expira ao consultar, chama expirePayment e grava histórico com origem gateway
    currentNow = new Date('2026-11-30T12:30:00.001Z');
    const expiredRes = await agent.get(`/api/orders/${order.id}`);
    expect(expiredRes.status).toBe(200);
    expect(expiredRes.body.order.status).toBe('expired');
    expect(expiredRes.body.order.expiresAt).toBeNull();
    expect(expiredRes.body.order.history).toEqual([
      {
        from: 'pending',
        to: 'expired',
        source: 'gateway',
        createdAt: expect.any(String),
      },
    ]);
    expect(gateway.calls).toEqual([
      { method: 'expirePayment', args: { paymentId: 'pay_expire_35' } },
    ]);

    const saved = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { events: true },
    });
    expect(saved.status).toBe('expired');
    expect(saved.events).toHaveLength(1);
    expect(saved.events[0]).toMatchObject({
      from: 'pending',
      to: 'expired',
      source: 'gateway',
    });

    // Consultar de novo não chama o gateway outra vez
    const secondRead = await agent.get(`/api/orders/${order.id}`);
    expect(secondRead.status).toBe(200);
    expect(secondRead.body.order.status).toBe('expired');
    expect(gateway.calls).toHaveLength(1);

    // Webhook tardio para pedido já expirado é ignorado (invalid_transition)
    const webhookBody = JSON.stringify({
      event_id: 'evt_tardio_ped35',
      type: 'payment.approved',
      payment_id: 'pay_expire_35',
      occurred_at: '2026-11-30T12:35:00.000Z',
    });
    const sig = `sha256=${createHmac('sha256', env.WEBHOOK_SECRET).update(webhookBody).digest('hex')}`;
    const whRes = await request(app)
      .post('/webhooks/juntosefaz')
      .set('Content-Type', 'application/json')
      .set('X-Signature', sig)
      .send(webhookBody);
    expect(whRes.status).toBe(200);
    expect(whRes.body).toEqual({ received: true, ignored: 'invalid_transition' });
    const afterWh = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(afterWh.status).toBe('expired');

    // Respeita PIX_EXPIRATION_MINUTES customizada (ex.: 10 min) e também expira em GET /api/orders
    const customCreatedAt = new Date('2026-11-30T14:00:00.000Z');
    const customOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_expire_custom_10m',
      createdAt: customCreatedAt,
    });
    const recentOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_recent_ok',
      createdAt: new Date('2026-11-30T14:08:00.000Z'),
    });
    const approvedOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'approved',
      gatewayPaymentId: 'pay_approved_35',
      createdAt: customCreatedAt,
    });

    let customNow = new Date('2026-11-30T14:10:00.000Z'); // exatamente 10 min
    const { app: customApp, gateway: customGateway } = createTestApp({
      env: { PIX_EXPIRATION_MINUTES: 10 },
    });
    customApp.locals.now = () => customNow;

    const customAgent = request.agent(customApp);
    await loginComo(customAgent, user);

    const before10m = await customAgent.get(`/api/orders/${customOrder.id}`);
    expect(before10m.status).toBe(200);
    expect(before10m.body.order.status).toBe('pending');
    expect(before10m.body.order.expiresAt).toBe('2026-11-30T14:10:00.000Z');
    expect(customGateway.calls).toHaveLength(0);

    // 1 ms depois de 10 min: GET /api/orders expira só o vencido, mantém o recente pendente e o aprovado
    customNow = new Date('2026-11-30T14:10:00.001Z');
    const listRes = await customAgent.get('/api/orders');
    expect(listRes.status).toBe(200);

    const listed = listRes.body.orders as Array<{
      id: string;
      status: string;
      expiresAt: string | null;
    }>;
    expect(listed.find((o) => o.id === customOrder.id)).toMatchObject({
      status: 'expired',
      expiresAt: null,
    });
    expect(listed.find((o) => o.id === recentOrder.id)).toMatchObject({
      status: 'pending',
      expiresAt: '2026-11-30T14:18:00.000Z',
    });
    expect(listed.find((o) => o.id === approvedOrder.id)).toMatchObject({
      status: 'approved',
      expiresAt: null,
    });
    expect(customGateway.calls).toEqual([
      { method: 'expirePayment', args: { paymentId: 'pay_expire_custom_10m' } },
    ]);

    // Concorrência em leitura: trava ocupada não responde 409 e só chama expirePayment uma vez
    class SlowExpireFakeGateway extends FakeGateway {
      override async expirePayment(
        paymentId: string,
      ): Promise<PaymentActionResult> {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return super.expirePayment(paymentId);
      }
    }

    const raceOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_expire_race_35',
      createdAt: new Date('2026-11-30T10:00:00.000Z'),
    });

    const slowGateway = new SlowExpireFakeGateway();
    const { app: raceApp } = createTestApp({ gateway: slowGateway });
    raceApp.locals.now = () => new Date('2026-11-30T11:00:00.000Z');
    const raceAgent = request.agent(raceApp);
    await loginComo(raceAgent, user);

    const [r1, r2] = await Promise.all([
      raceAgent.get(`/api/orders/${raceOrder.id}`),
      raceAgent.get(`/api/orders/${raceOrder.id}`),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect([r1.body.order.status, r2.body.order.status]).toContain('expired');
    expect(
      slowGateway.calls.filter((c) => c.method === 'expirePayment'),
    ).toHaveLength(1);
  });

  it('PED-36 — Se o gateway falhar ao expirar, o pedido continua aguardando e a expiração é tentada de novo na próxima consulta', async () => {
    const secretToken = 'jsf_token_secreto_ped36_9988';
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-expiracao-falha-36',
      title: 'Guia de Falha na Expiração',
      priceCents: 2990,
    });
    const createdAt = new Date('2026-11-30T12:00:00.000Z');
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_expire_fail_36',
      createdAt,
    });

    const { app, gateway } = createTestApp({
      env: { JSF_API_TOKEN: secretToken },
    });
    app.locals.now = () => new Date('2026-11-30T12:35:00.000Z');

    // Primeira tentativa falha no gateway (com erro que contém o token para validar mascaramento no log)
    gateway.failNext(
      new GatewayUnavailableError(
        `Gateway indisponível com credencial ${secretToken}`,
      ),
    );

    const loggedLines: string[] = [];
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation((...args: unknown[]) => {
        loggedLines.push(args.map(String).join(' '));
      });

    try {
      const agent = request.agent(app);
      await loginComo(agent, user);

      const firstRes = await agent.get(`/api/orders/${order.id}`);
      expect(firstRes.status).toBe(200);
      expect(firstRes.body.order.status).toBe('pending');
      expect(firstRes.body.order.expiresAt).toBe('2026-11-30T12:30:00.000Z');
      expect(firstRes.body.order.history).toEqual([]);
      expect(gateway.calls).toEqual([
        { method: 'expirePayment', args: { paymentId: 'pay_expire_fail_36' } },
      ]);

      // Banco continua pending, sem evento de expiração
      const stillPending = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { events: true },
      });
      expect(stillPending.status).toBe('pending');
      expect(stillPending.events).toHaveLength(0);

      // Erro registrado no log sem vazar o token
      expect(loggedLines.length).toBeGreaterThanOrEqual(1);
      expect(loggedLines.some((line) => line.includes(order.id))).toBe(true);
      for (const line of loggedLines) {
        expect(line).not.toContain(secretToken);
      }

      // Na próxima consulta, o gateway responde bem e o pedido finalmente vira "expired"
      const secondRes = await agent.get(`/api/orders/${order.id}`);
      expect(secondRes.status).toBe(200);
      expect(secondRes.body.order.status).toBe('expired');
      expect(secondRes.body.order.expiresAt).toBeNull();
      expect(secondRes.body.order.history).toEqual([
        {
          from: 'pending',
          to: 'expired',
          source: 'gateway',
          createdAt: expect.any(String),
        },
      ]);
      expect(gateway.calls).toEqual([
        { method: 'expirePayment', args: { paymentId: 'pay_expire_fail_36' } },
        { method: 'expirePayment', args: { paymentId: 'pay_expire_fail_36' } },
      ]);

      const finalOrder = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { events: true },
      });
      expect(finalOrder.status).toBe('expired');
      expect(finalOrder.events).toHaveLength(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it(
    'PED-37 — Várias leituras ao mesmo tempo de pedidos vencidos diferentes não travam a loja: todas respondem e todos os pedidos viram expirados',
    async () => {
      class PoolTestExpireGateway extends FakeGateway {
        override async expirePayment(
          paymentId: string,
        ): Promise<PaymentActionResult> {
          // Pequena latência simula chamada HTTP real ao gateway e garante ocupação simultânea das 5 conexões do pool
          await new Promise((resolve) => setTimeout(resolve, 40));
          return super.expirePayment(paymentId);
        }
      }

      const user = await criarUsuario();
      const product = await criarProduto({
        slug: 'guia-expiracao-pool-37',
        title: 'Guia Pool Concorrente',
        priceCents: 2990,
      });

      const createdAt = new Date('2026-11-30T10:00:00.000Z');
      const orders = [];
      for (let i = 0; i < 8; i += 1) {
        orders.push(
          await criarPedido({
            userId: user.id,
            productId: product.id,
            status: 'pending',
            gatewayPaymentId: `pay_pool_37_${i + 1}`,
            createdAt,
          }),
        );
      }

      const gateway = new PoolTestExpireGateway();
      const { app } = createTestApp({ gateway });
      app.locals.now = () => new Date('2026-11-30T11:00:00.000Z');

      const agent = request.agent(app);
      await loginComo(agent, user);

      const startedAt = Date.now();
      const responses = await Promise.all(
        orders.map((order) => agent.get(`/api/orders/${order.id}`)),
      );
      const elapsedMs = Date.now() - startedAt;

      expect(elapsedMs).toBeLessThan(5000);

      for (const [index, res] of responses.entries()) {
        expect(res.status, `pedido #${index + 1}`).toBe(200);
        expect(res.body.order.status, `pedido #${index + 1}`).toBe('expired');
        expect(res.body.order.expiresAt, `pedido #${index + 1}`).toBeNull();
        expect(res.body.order.history, `pedido #${index + 1}`).toEqual([
          {
            from: 'pending',
            to: 'expired',
            source: 'gateway',
            createdAt: expect.any(String),
          },
        ]);
      }

      const expireCalls = gateway.calls.filter(
        (call) => call.method === 'expirePayment',
      );
      expect(expireCalls).toHaveLength(8);

      const savedOrders = await prisma.order.findMany({
        where: { id: { in: orders.map((o) => o.id) } },
        include: { events: true },
      });
      expect(savedOrders).toHaveLength(8);
      for (const saved of savedOrders) {
        expect(saved.status).toBe('expired');
        expect(saved.events).toHaveLength(1);
        expect(saved.events[0]).toMatchObject({
          from: 'pending',
          to: 'expired',
          source: 'gateway',
        });
      }
    },
    15000,
  );
});
