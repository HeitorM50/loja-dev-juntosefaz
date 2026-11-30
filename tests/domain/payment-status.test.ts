import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/db/prisma';
import {
  ORDER_STATUSES,
  centsToReais,
  evaluateTransition,
  type OrderStatus,
} from '../../src/domain/payment-status';
import {
  InvalidTransitionError,
  NotFoundError,
  ValidationError,
} from '../../src/errors';
import { transicionarPedido } from '../../src/services/order-status';
import { limparBanco } from '../helpers/db';
import { criarPedido } from '../helpers/factories';

describe('DOM — Máquina de estados do pagamento', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('DOM-01 — De "aguardando" pode ir para "pago"', () => {
    const res = evaluateTransition('pending', 'approved');
    expect(res).toEqual({
      ok: true,
      changed: true,
      from: 'pending',
      to: 'approved',
    });
  });

  it('DOM-02 — De "aguardando" pode ir para "recusado"', () => {
    const res = evaluateTransition('pending', 'declined');
    expect(res).toEqual({
      ok: true,
      changed: true,
      from: 'pending',
      to: 'declined',
    });
  });

  it('DOM-03 — De "aguardando" pode ir para "falhou"', () => {
    const res = evaluateTransition('pending', 'failed');
    expect(res).toEqual({
      ok: true,
      changed: true,
      from: 'pending',
      to: 'failed',
    });
  });

  it('DOM-04 — De "aguardando" pode ir para "expirado"', () => {
    const res = evaluateTransition('pending', 'expired');
    expect(res).toEqual({
      ok: true,
      changed: true,
      from: 'pending',
      to: 'expired',
    });
  });

  it('DOM-05 — De "pago" pode ir para "estornado"', () => {
    const res = evaluateTransition('approved', 'refunded');
    expect(res).toEqual({
      ok: true,
      changed: true,
      from: 'approved',
      to: 'refunded',
    });
  });

  it('DOM-06 — De "recusado" **não** pode ir para "estornado" (nunca foi pago)', () => {
    const res = evaluateTransition('declined', 'refunded');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('invalid_transition');
    }
  });

  it('DOM-07 — De "pago" **não** pode voltar para "aguardando"', () => {
    const res = evaluateTransition('approved', 'pending');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('invalid_transition');
    }
  });

  it('DOM-08 — Estados finais (recusado, falhou, expirado, estornado) não vão para lugar nenhum', () => {
    const finals = ['declined', 'failed', 'expired', 'refunded'] as const;
    const targets = ['pending', 'approved', 'declined', 'failed', 'expired', 'refunded'] as const;

    for (const from of finals) {
      for (const to of targets) {
        if (from === to) continue;
        const res = evaluateTransition(from, to);
        expect(res.ok, `${from} -> ${to} deveria ser proibido`).toBe(false);
      }
    }
  });

  it('DOM-09 — Ir para o mesmo status de novo é "sem mudança": não é erro e não grava histórico', async () => {
    const pureRes = evaluateTransition('approved', 'approved');
    expect(pureRes).toEqual({
      ok: true,
      changed: false,
      from: 'approved',
      to: 'approved',
    });

    const order = await criarPedido({ status: 'approved' });
    const dbRes = await transicionarPedido(order.id, 'approved', 'webhook');
    expect(dbRes.changed).toBe(false);
    expect(dbRes.event).toBeNull();

    const events = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(events).toHaveLength(0);
  });

  it('DOM-10 — Um status desconhecido é rejeitado', () => {
    const resTo = evaluateTransition('pending', 'cancelado_inventado');
    expect(resTo.ok).toBe(false);
    if (!resTo.ok) {
      expect(resTo.reason).toBe('invalid_status');
    }

    const resFrom = evaluateTransition('desconhecido', 'approved');
    expect(resFrom.ok).toBe(false);
    if (!resFrom.ok) {
      expect(resFrom.reason).toBe('invalid_status');
    }
  });

  it('DOM-11 — Mudar o status de um pedido grava o novo status e uma linha no histórico (de, para, origem, data)', async () => {
    const order = await criarPedido({ status: 'pending' });

    const result = await transicionarPedido(order.id, 'approved', 'webhook');

    expect(result.changed).toBe(true);
    expect(result.order.status).toBe('approved');

    const updated = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('approved');

    const events = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      orderId: order.id,
      from: 'pending',
      to: 'approved',
      source: 'webhook',
    });
    expect(events[0].createdAt).toBeInstanceOf(Date);
  });

  it('DOM-12 — Uma mudança proibida não altera nada no banco', async () => {
    const order = await criarPedido({ status: 'declined' });

    await expect(
      transicionarPedido(order.id, 'refunded', 'api'),
    ).rejects.toBeInstanceOf(InvalidTransitionError);

    const fresh = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(fresh.status).toBe('declined');

    const events = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(events).toHaveLength(0);
  });

  it('DOM-13 — Centavos viram reais para o gateway sem erro de arredondamento (3990 → 39.9, 1999 → 19.99, 100 → 1, 1 → 0.01), e valores negativos ou quebrados são recusados', () => {
    expect(centsToReais(3990)).toBe(39.9);
    expect(centsToReais(1999)).toBe(19.99);
    expect(centsToReais(100)).toBe(1);
    expect(centsToReais(1)).toBe(0.01);

    expect(() => centsToReais(-1)).toThrow(RangeError);
    expect(() => centsToReais(-3990)).toThrow(RangeError);
    expect(() => centsToReais(12.5)).toThrow(RangeError);
    expect(() => centsToReais(Number.NaN)).toThrow(RangeError);
    expect(() => centsToReais(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('DOM-14 — Todas as combinações de/para, agora com `cancelled`, batem com a tabela de status do contrato', () => {
    const allowed: Record<string, readonly string[]> = {
      pending: ['approved', 'declined', 'failed', 'expired', 'cancelled'],
      approved: ['refunded'],
      declined: [],
      failed: [],
      expired: [],
      refunded: [],
      cancelled: [],
    };

    expect(ORDER_STATUSES).toHaveLength(7);
    expect(ORDER_STATUSES).toContain('cancelled');

    let checked = 0;
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        checked += 1;
        const result = evaluateTransition(from, to);

        if (from === to) {
          expect(result, `${from} -> ${to}`).toEqual({
            ok: true,
            changed: false,
            from,
            to,
          });
        } else if (allowed[from].includes(to)) {
          expect(result, `${from} -> ${to}`).toEqual({
            ok: true,
            changed: true,
            from,
            to,
          });
        } else {
          expect(result.ok, `${from} -> ${to}`).toBe(false);
          if (!result.ok) {
            expect(result.reason).toBe('invalid_transition');
          }
        }
      }
    }

    expect(checked).toBe(49);
  });

  it(
    'DOM-15 — Duas mudanças iguais ao mesmo tempo no mesmo pedido gravam um histórico só, e nenhuma delas dá erro',
    async () => {
      // Repete 5 vezes com 20 chamadas simultâneas para garantir a detecção de corrida no Postgres
      for (let round = 0; round < 5; round += 1) {
        const order = await criarPedido({ status: 'pending' });

        const results = await Promise.all(
          Array.from({ length: 20 }, () =>
            transicionarPedido(order.id, 'approved', 'webhook'),
          ),
        );

        const changedCount = results.filter((r) => r.changed).length;
        const unchangedCount = results.filter((r) => !r.changed).length;

        expect(changedCount, `rodada ${round + 1}`).toBe(1);
        expect(unchangedCount, `rodada ${round + 1}`).toBe(19);

        const updated = await prisma.order.findUniqueOrThrow({
          where: { id: order.id },
        });
        expect(updated.status).toBe('approved');

        const events = await prisma.orderEvent.findMany({
          where: { orderId: order.id },
        });
        expect(events, `rodada ${round + 1}`).toHaveLength(1);
        expect(events[0]).toMatchObject({
          orderId: order.id,
          from: 'pending',
          to: 'approved',
          source: 'webhook',
        });
      }
    },
    15000,
  );

  it('DOM-16 — Mudar o status de um pedido inexistente dá "não encontrado", e um status desconhecido é recusado sem tocar no banco', async () => {
    await expect(
      transicionarPedido('00000000-0000-0000-0000-000000000000', 'approved', 'api'),
    ).rejects.toBeInstanceOf(NotFoundError);

    const transactionSpy = vi.fn();
    const fakeDb = { $transaction: transactionSpy } as unknown as typeof prisma;

    await expect(
      transicionarPedido(
        '00000000-0000-0000-0000-000000000000',
        'status_inexistente' as OrderStatus,
        'api',
        fakeDb,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(transactionSpy).not.toHaveBeenCalled();
  });

  it('DOM-17 — De "aguardando" pode ir para "cancelado", e "cancelado" é final', () => {
    const fromPending = evaluateTransition('pending', 'cancelled');
    expect(fromPending).toEqual({
      ok: true,
      changed: true,
      from: 'pending',
      to: 'cancelled',
    });

    const sameStatus = evaluateTransition('cancelled', 'cancelled');
    expect(sameStatus).toEqual({
      ok: true,
      changed: false,
      from: 'cancelled',
      to: 'cancelled',
    });

    const otherStatuses = [
      'pending',
      'approved',
      'declined',
      'failed',
      'expired',
      'refunded',
    ] as const;

    for (const target of otherStatuses) {
      const res = evaluateTransition('cancelled', target);
      expect(res.ok, `cancelled -> ${target} deveria ser proibido`).toBe(false);
      if (!res.ok) {
        expect(res.reason).toBe('invalid_transition');
      }
    }

    // Não pode cancelar pedido já aprovado ou em outro estado final
    for (const origin of ['approved', 'declined', 'failed', 'expired', 'refunded'] as const) {
      const res = evaluateTransition(origin, 'cancelled');
      expect(res.ok, `${origin} -> cancelled deveria ser proibido`).toBe(false);
      if (!res.ok) {
        expect(res.reason).toBe('invalid_transition');
      }
    }
  });
});
