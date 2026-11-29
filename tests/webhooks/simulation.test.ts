import { createHmac } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../../src/db/prisma';
import { FakeGateway } from '../../src/gateway/fake';
import { GatewayUnavailableError } from '../../src/gateway/types';
import { createTestApp } from '../helpers/app';
import { loginComo } from '../helpers/auth';
import { limparBanco } from '../helpers/db';
import { criarPedido, criarUsuario } from '../helpers/factories';

interface Entrega {
  url: string;
  body: string;
  signature: string;
}

// Monta o app com o "envio do webhook" trocado por uma chamada ao próprio app via
// supertest: sem porta real e sem depender do APP_URL
// Gateway que demora a responder: abre a janela de corrida entre "checar pending" e
// "o webhook mudar o status", para que o teste de concorrência seja determinístico
class SlowGateway extends FakeGateway {
  constructor(private readonly delayMs: number) {
    super();
  }

  private wait(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.delayMs));
  }

  override async approvePayment(paymentId: string) {
    await this.wait();
    return super.approvePayment(paymentId);
  }

  override async declinePayment(paymentId: string) {
    await this.wait();
    return super.declinePayment(paymentId);
  }
}

function montarApp(gateway: FakeGateway = new FakeGateway()) {
  const ctx = createTestApp({ gateway });
  const entregas: Entrega[] = [];
  ctx.app.locals.deliverWebhook = async (url: string, body: string, signature: string) => {
    entregas.push({ url, body, signature });
    const res = await request(ctx.app)
      .post(new URL(url).pathname)
      .set('Content-Type', 'application/json')
      .set('X-Signature', signature)
      .send(body);
    return { status: res.status };
  };
  return { ...ctx, entregas };
}

function rota(orderId: string): string {
  return `/api/orders/${orderId}/simular-pagamento`;
}

describe('WH — Simulador de pagamento', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('WH-10 — "Simular pagamento aprovado" chama a aprovação no gateway, envia um webhook assinado e o pedido vira "pago"', async () => {
    const { app, gateway, env, entregas } = montarApp();
    const user = await criarUsuario();
    const order = await criarPedido({ status: 'pending', userId: user.id });
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(rota(order.id)).send({ resultado: 'aprovado' });

    expect(res.status).toBe(202);
    expect(res.body.order).toMatchObject({ id: order.id, status: 'approved' });
    expect(gateway.calls).toEqual([
      { method: 'approvePayment', args: { paymentId: order.gatewayPaymentId } },
    ]);

    // Um webhook foi enviado para o nosso endpoint, assinado com o WEBHOOK_SECRET
    expect(entregas).toHaveLength(1);
    const [entrega] = entregas;
    expect(entrega.url).toBe(`${env.APP_URL}/webhooks/juntosefaz`);
    const esperado = `sha256=${createHmac('sha256', env.WEBHOOK_SECRET).update(entrega.body).digest('hex')}`;
    expect(entrega.signature).toBe(esperado);
    expect(JSON.parse(entrega.body)).toMatchObject({
      event_id: expect.any(String),
      type: 'payment.approved',
      payment_id: order.gatewayPaymentId,
      occurred_at: expect.any(String),
    });

    // A mudança veio pelo webhook (e não direto pelo simulador)
    const historico = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(historico).toHaveLength(1);
    expect(historico[0]).toMatchObject({ from: 'pending', to: 'approved', source: 'webhook' });
  });

  it('WH-11 — "Simular pagamento recusado" deixa o pedido "recusado"', async () => {
    const { app, gateway, entregas } = montarApp();
    const user = await criarUsuario();
    const order = await criarPedido({ status: 'pending', userId: user.id });
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(rota(order.id)).send({ resultado: 'recusado' });

    expect(res.status).toBe(202);
    expect(res.body.order).toMatchObject({ id: order.id, status: 'declined' });
    expect(gateway.calls.map((c) => c.method)).toEqual(['declinePayment']);
    expect(entregas).toHaveLength(1);
    expect(JSON.parse(entregas[0].body).type).toBe('payment.declined');
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('declined');
  });

  it('WH-12 — Simular o pagamento do pedido de outro usuário responde 404', async () => {
    const { app, gateway, entregas } = montarApp();
    const dono = await criarUsuario();
    const intruso = await criarUsuario();
    const order = await criarPedido({ status: 'pending', userId: dono.id });
    const agent = request.agent(app);
    await loginComo(agent, intruso);

    const res = await agent.post(rota(order.id)).send({ resultado: 'aprovado' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(gateway.calls).toHaveLength(0);
    expect(entregas).toHaveLength(0);
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('pending');
  });

  it('WH-13 — Simular o pagamento de um pedido que não está aguardando responde 409', async () => {
    const { app, gateway, entregas } = montarApp();
    const user = await criarUsuario();
    const order = await criarPedido({ status: 'approved', userId: user.id });
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(rota(order.id)).send({ resultado: 'recusado' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
    expect(gateway.calls).toHaveLength(0);
    expect(entregas).toHaveLength(0);
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('approved');
  });

  it('WH-14 — Simular sem login responde 401', async () => {
    const { app, gateway, entregas } = montarApp();
    const order = await criarPedido({ status: 'pending' });

    const res = await request(app).post(rota(order.id)).send({ resultado: 'aprovado' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(gateway.calls).toHaveLength(0);
    expect(entregas).toHaveLength(0);
  });

  it('WH-16 — Se o gateway falhar ao simular, responde 502 e o pedido continua aguardando', async () => {
    const { app, gateway, entregas } = montarApp();
    gateway.failMethod('approvePayment', new GatewayUnavailableError());
    const user = await criarUsuario();
    const order = await criarPedido({ status: 'pending', userId: user.id });
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.post(rota(order.id)).send({ resultado: 'aprovado' });

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('PAYMENT_PROVIDER_ERROR');
    // A mensagem é amigável: o tipo do erro do gateway fica só no log
    expect(res.body.error.message).not.toMatch(/Gateway indisponível/);
    expect(gateway.calls.map((c) => c.method)).toEqual(['approvePayment']);
    expect(entregas).toHaveLength(0);
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('pending');
    expect(await prisma.orderEvent.count({ where: { orderId: order.id } })).toBe(0);
  });

  it('WH-17 — Simular com `resultado` inválido ou com o corpo vazio responde 400', async () => {
    const { app, gateway, entregas } = montarApp();
    const user = await criarUsuario();
    const order = await criarPedido({ status: 'pending', userId: user.id });
    const agent = request.agent(app);
    await loginComo(agent, user);

    const invalido = await agent.post(rota(order.id)).send({ resultado: 'talvez' });
    const vazio = await agent.post(rota(order.id)).set('Content-Type', 'application/json').send('');

    for (const res of [invalido, vazio]) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(gateway.calls).toHaveLength(0);
    expect(entregas).toHaveLength(0);
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe('pending');
  });

  it('WH-18 — "Aprovar" e "recusar" simulados ao mesmo tempo: só um vale, e o outro responde 409', async () => {
    const { app, gateway, entregas } = montarApp(new SlowGateway(200));
    const user = await criarUsuario();
    const order = await criarPedido({ status: 'pending', userId: user.id });
    // Duas abas do mesmo usuário, cada uma com o seu cookie de sessão
    const abaA = request.agent(app);
    const abaB = request.agent(app);
    await loginComo(abaA, user);
    await loginComo(abaB, user);

    const [aprovar, recusar] = await Promise.all([
      abaA.post(rota(order.id)).send({ resultado: 'aprovado' }),
      abaB.post(rota(order.id)).send({ resultado: 'recusado' }),
    ]);

    const statuses = [aprovar.status, recusar.status].sort();
    expect(statuses).toEqual([202, 409]);
    const vencedor = aprovar.status === 202 ? aprovar : recusar;
    const perdedor = aprovar.status === 202 ? recusar : aprovar;
    const esperado = vencedor === aprovar ? 'approved' : 'declined';
    expect(vencedor.body.order.status).toBe(esperado);
    expect(perdedor.body.error.code).toBe('INVALID_TRANSITION');

    // Só a ação vencedora chegou ao gateway e ao webhook
    expect(gateway.calls).toHaveLength(1);
    expect(entregas).toHaveLength(1);
    const atual = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(atual.status).toBe(esperado);
    const historico = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(historico).toHaveLength(1);
    expect(historico[0]).toMatchObject({ from: 'pending', to: esperado, source: 'webhook' });
  });
});
