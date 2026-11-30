import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../../src/db/prisma';
import { createTestApp } from '../helpers/app';
import { limparBanco } from '../helpers/db';
import { criarPedido } from '../helpers/factories';

const ROTA = '/webhooks/juntosefaz';

// Assina com o crypto do Node direto, sem usar o código de produção (oráculo independente)
function assinar(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

function montarEvento(
  overrides: Partial<Record<'event_id' | 'type' | 'payment_id' | 'occurred_at', unknown>> = {},
): Record<string, unknown> {
  return {
    event_id: `evt_${randomUUID()}`,
    type: 'payment.approved',
    payment_id: 'pay_inexistente',
    occurred_at: '2026-11-28T12:00:00Z',
    ...overrides,
  };
}

function enviar(
  app: ReturnType<typeof createTestApp>['app'],
  body: string,
  signature?: string,
) {
  const req = request(app).post(ROTA).set('Content-Type', 'application/json');
  if (signature !== undefined) req.set('X-Signature', signature);
  return req.send(body);
}

describe('WH — Webhook da Juntos Se Faz', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('WH-01 — Webhook "pagamento aprovado" com assinatura válida muda o pedido de "aguardando" para "pago" (origem webhook)', async () => {
    const { app, env } = createTestApp();
    const order = await criarPedido({ status: 'pending' });
    const body = JSON.stringify(
      montarEvento({ type: 'payment.approved', payment_id: order.gatewayPaymentId }),
    );

    const res = await enviar(app, body, assinar(body, env.WEBHOOK_SECRET));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    const atualizado = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atualizado.status).toBe('approved');
    const historico = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(historico).toHaveLength(1);
    expect(historico[0]).toMatchObject({ from: 'pending', to: 'approved', source: 'webhook' });
  });

  it('WH-02 — Webhook com assinatura errada responde 401 e não muda nada', async () => {
    const { app } = createTestApp();
    const order = await criarPedido({ status: 'pending' });
    const body = JSON.stringify(montarEvento({ payment_id: order.gatewayPaymentId }));

    const res = await enviar(app, body, assinar(body, 'outro-segredo-qualquer-com-mais-de-32-chars'));

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('pending');
    expect(await prisma.webhookEvent.count()).toBe(0);
    expect(await prisma.orderEvent.count()).toBe(0);
  });

  it('WH-03 — Webhook sem assinatura responde 401', async () => {
    const { app } = createTestApp();
    const order = await criarPedido({ status: 'pending' });
    const body = JSON.stringify(montarEvento({ payment_id: order.gatewayPaymentId }));

    const semHeader = await enviar(app, body);
    // Cabeçalho presente, mas fora do formato "sha256=<hex>"
    const malformado = await enviar(app, body, 'sha256=nao-e-hex');

    for (const res of [semHeader, malformado]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    }
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('pending');
    expect(await prisma.webhookEvent.count()).toBe(0);
  });

  it('WH-04 — Webhook com o corpo alterado depois de assinado responde 401; a assinatura vale para o texto exato recebido (JSON com espaços também é aceito)', async () => {
    const { app, env } = createTestApp();
    const order = await criarPedido({ status: 'pending' });
    const original = JSON.stringify(
      montarEvento({ type: 'payment.declined', payment_id: order.gatewayPaymentId }),
    );
    const assinatura = assinar(original, env.WEBHOOK_SECRET);
    // Atacante troca "recusado" por "aprovado" mantendo a assinatura original
    const alterado = original.replace('payment.declined', 'payment.approved');

    const res = await enviar(app, alterado, assinatura);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('pending');
    expect(await prisma.webhookEvent.count()).toBe(0);

    // JSON "bonito" (com espaços e quebras de linha), assinado sobre esse texto exato:
    // a assinatura vale para os bytes recebidos, não para o JSON re-serializado
    const bonito = JSON.stringify(
      montarEvento({ type: 'payment.declined', payment_id: order.gatewayPaymentId }),
      null,
      2,
    );
    const aceito = await enviar(app, bonito, assinar(bonito, env.WEBHOOK_SECRET));

    expect(aceito.status).toBe(200);
    expect(aceito.body).toEqual({ received: true });
    const depois = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(depois.status).toBe('declined');
  });

  it('WH-05 — O mesmo evento chegando duas vezes muda o pedido uma vez só (a segunda resposta diz "duplicado")', async () => {
    const { app, env } = createTestApp();
    const order = await criarPedido({ status: 'pending' });
    const body = JSON.stringify(montarEvento({ payment_id: order.gatewayPaymentId }));
    const assinatura = assinar(body, env.WEBHOOK_SECRET);

    const primeira = await enviar(app, body, assinatura);
    const segunda = await enviar(app, body, assinatura);

    expect(primeira.status).toBe(200);
    expect(primeira.body).toEqual({ received: true });
    expect(segunda.status).toBe(200);
    expect(segunda.body).toEqual({ received: true, duplicate: true });
    expect(await prisma.orderEvent.count({ where: { orderId: order.id } })).toBe(1);
    expect(await prisma.webhookEvent.count()).toBe(1);
  });

  it('WH-06 — Webhook de um pagamento que não conhecemos responde 200, é ignorado e fica registrado', async () => {
    const { app, env } = createTestApp();
    const evento = montarEvento({ payment_id: 'pay_que_nao_existe' });
    const body = JSON.stringify(evento);

    const res = await enviar(app, body, assinar(body, env.WEBHOOK_SECRET));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, ignored: 'unknown_payment' });
    const registrado = await prisma.webhookEvent.findUnique({
      where: { eventId: evento.event_id as string },
    });
    expect(registrado).toMatchObject({
      paymentId: 'pay_que_nao_existe',
      type: 'payment.approved',
      outcome: 'unknown_payment',
    });
  });

  it('WH-07 — Webhook com mudança proibida (ex.: aprovar um pedido estornado) responde 200, é ignorado e o status se mantém', async () => {
    const { app, env } = createTestApp();
    for (const statusInicial of ['refunded', 'cancelled'] as const) {
      const order = await criarPedido({ status: statusInicial });
      const evento = montarEvento({
        type: 'payment.approved',
        payment_id: order.gatewayPaymentId,
      });
      const body = JSON.stringify(evento);

      const res = await enviar(app, body, assinar(body, env.WEBHOOK_SECRET));

      expect(res.status, statusInicial).toBe(200);
      expect(res.body, statusInicial).toEqual({
        received: true,
        ignored: 'invalid_transition',
      });
      const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(atual.status, statusInicial).toBe(statusInicial);
      expect(await prisma.orderEvent.count({ where: { orderId: order.id } })).toBe(0);
      const registrado = await prisma.webhookEvent.findUnique({
        where: { eventId: evento.event_id as string },
      });
      expect(registrado?.outcome, statusInicial).toBe('invalid_transition');
    }
  });

  it('WH-08 — Webhook sem `event_id` ou com tipo desconhecido responde 400', async () => {
    const { app, env } = createTestApp();
    const order = await criarPedido({ status: 'pending' });

    const semEventId = montarEvento({ payment_id: order.gatewayPaymentId });
    delete semEventId.event_id;
    const tipoDesconhecido = montarEvento({
      type: 'payment.teleported',
      payment_id: order.gatewayPaymentId,
    });

    for (const evento of [semEventId, tipoDesconhecido]) {
      const body = JSON.stringify(evento);
      const res = await enviar(app, body, assinar(body, env.WEBHOOK_SECRET));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('pending');
    expect(await prisma.webhookEvent.count()).toBe(0);
  });

  it('WH-09 — Webhook "pagamento recusado" muda o pedido para "recusado"', async () => {
    const { app, env } = createTestApp();
    const order = await criarPedido({ status: 'pending' });
    const body = JSON.stringify(
      montarEvento({ type: 'payment.declined', payment_id: order.gatewayPaymentId }),
    );

    const res = await enviar(app, body, assinar(body, env.WEBHOOK_SECRET));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('declined');
    const historico = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(historico).toHaveLength(1);
    expect(historico[0]).toMatchObject({ from: 'pending', to: 'declined', source: 'webhook' });
  });

  it('WH-15 — Os eventos "falhou", "expirou" e "estornado" levam o pedido ao status certo', async () => {
    const { app, env } = createTestApp();
    const cenarios = [
      { type: 'payment.failed', de: 'pending', para: 'failed' },
      { type: 'payment.expired', de: 'pending', para: 'expired' },
      { type: 'payment.refunded', de: 'approved', para: 'refunded' },
    ] as const;

    for (const c of cenarios) {
      const order = await criarPedido({ status: c.de });
      const body = JSON.stringify(
        montarEvento({ type: c.type, payment_id: order.gatewayPaymentId }),
      );

      const res = await enviar(app, body, assinar(body, env.WEBHOOK_SECRET));

      expect(res.status, c.type).toBe(200);
      expect(res.body, c.type).toEqual({ received: true });
      const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(atual.status, c.type).toBe(c.para);
      const historico = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
      expect(historico, c.type).toHaveLength(1);
      expect(historico[0], c.type).toMatchObject({ from: c.de, to: c.para, source: 'webhook' });
    }
  });
});
