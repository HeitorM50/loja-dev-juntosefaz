import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../../src/db/prisma';
import { createTestApp } from '../helpers/app';
import { loginComo } from '../helpers/auth';
import { limparBanco } from '../helpers/db';
import { criarPedido, criarUsuario } from '../helpers/factories';

// Extrai a imagem do QR (data URI em SVG) da página do pedido
function qrDaPagina(html: string): string | null {
  const m = html.match(/<img[^>]*class="pix-qr__img"[^>]*src="data:image\/svg\+xml;base64,([^"]+)"/);
  return m ? Buffer.from(m[1], 'base64').toString('utf8') : null;
}

describe('UI — QR code do Pix', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('UI-20 — O pedido aguardando mostra um QR code gerado a partir do código Pix do próprio pedido, com o aviso "QR de teste · não pagável"; pedido pago não mostra QR', async () => {
    const user = await criarUsuario();
    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const pedidoA = await criarPedido({ userId: user.id, pixCode: 'SIMULATED_PIX_NOT_PAYABLE_payments_aaa111' });
    const pedidoB = await criarPedido({ userId: user.id, pixCode: 'SIMULATED_PIX_NOT_PAYABLE_payments_bbb222' });

    const paginaA = await agent.get(`/pedidos/${pedidoA.id}`);
    expect(paginaA.status).toBe(200);
    const qrA = qrDaPagina(paginaA.text);
    expect(qrA, 'o pedido aguardando deveria ter o QR').not.toBeNull();
    // É uma imagem SVG de verdade, com os quadradinhos desenhados
    expect(qrA).toMatch(/^<svg[\s\S]*<path/);
    // O aviso aparece junto do QR, e a imagem tem descrição para leitor de tela
    expect(paginaA.text).toContain('QR de teste · não pagável');
    expect(paginaA.text).toMatch(/class="pix-qr__img"[^>]*alt="[^"]*não pagável[^"]*"|alt="[^"]*não pagável[^"]*"[^>]*class="pix-qr__img"/);

    // Gerado a partir do código do próprio pedido: códigos diferentes geram QRs diferentes
    const qrB = qrDaPagina((await agent.get(`/pedidos/${pedidoB.id}`)).text);
    expect(qrB).not.toBeNull();
    expect(qrB).not.toBe(qrA);

    // Pedido pago não mostra QR
    const pago = await criarPedido({ userId: user.id, status: 'approved', pixCode: 'SIMULATED_PIX_NOT_PAYABLE_payments_ccc333' });
    const paginaPaga = await agent.get(`/pedidos/${pago.id}`);
    expect(paginaPaga.status).toBe(200);
    expect(qrDaPagina(paginaPaga.text)).toBeNull();
    expect(paginaPaga.text).not.toContain('não pagável');
  });
});
