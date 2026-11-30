import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../../src/db/prisma';
import { createTestApp } from '../helpers/app';
import { loginComo } from '../helpers/auth';
import { limparBanco } from '../helpers/db';
import { criarPedido, criarProduto, criarUsuario } from '../helpers/factories';

// Normaliza espaços não separáveis usados pelo Intl.NumberFormat ('R$\u00a039,90' -> 'R$ 39,90')
function normalizarEspacos(texto: string): string {
  return texto.replace(/[\u00a0\u202f]/g, ' ');
}

describe('UI — Telas', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('UI-01 — O catálogo (`/`) mostra cada produto com nome, preço no formato `R$ 39,90` e link para o detalhe', async () => {
    await criarProduto({
      slug: 'checklist-entrevista-junior',
      title: 'Checklist da entrevista júnior',
      description: 'Roteiro prático de entrevista.',
      priceCents: 3990,
      active: true,
    });
    await criarProduto({
      slug: 'templates-readme',
      title: 'Pack de templates de README',
      description: 'Modelos prontos de README.',
      priceCents: 1990,
      active: true,
    });
    await criarProduto({
      slug: 'produto-oculto',
      title: 'Produto inativo secreto',
      description: 'Não deve aparecer no catálogo.',
      priceCents: 990,
      active: false,
    });

    const { app } = createTestApp();
    const res = await request(app).get('/');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);

    const html = normalizarEspacos(res.text);
    expect(html).toContain('Checklist da entrevista júnior');
    expect(html).toContain('R$ 39,90');
    expect(html).toContain('href="/produtos/checklist-entrevista-junior"');
    expect(html).toContain('Pack de templates de README');
    expect(html).toContain('R$ 19,90');
    expect(html).toContain('href="/produtos/templates-readme"');
    expect(html).not.toContain('Produto inativo secreto');
  });

  it('UI-02 — A página do produto mostra os detalhes; produto inexistente mostra uma página 404 amigável', async () => {
    await criarProduto({
      slug: 'guia-git-iniciantes',
      title: 'Guia de Git para iniciantes',
      description: 'Aprenda branches, commits e resolução de conflitos.',
      priceCents: 2990,
      active: true,
    });
    await criarProduto({
      slug: 'guia-arquivado',
      title: 'Guia arquivado',
      description: 'Indisponível.',
      priceCents: 1500,
      active: false,
    });

    const { app } = createTestApp();

    const okRes = await request(app).get('/produtos/guia-git-iniciantes');
    expect(okRes.status).toBe(200);
    expect(okRes.headers['content-type']).toMatch(/text\/html/);
    const okHtml = normalizarEspacos(okRes.text);
    expect(okHtml).toContain('Guia de Git para iniciantes');
    expect(okHtml).toContain(
      'Aprenda branches, commits e resolução de conflitos.',
    );
    expect(okHtml).toContain('R$ 29,90');

    const missingRes = await request(app).get('/produtos/slug-inexistente');
    expect(missingRes.status).toBe(404);
    expect(missingRes.headers['content-type']).toMatch(/text\/html/);
    expect(missingRes.text).toContain('404');
    expect(missingRes.text).toMatch(/não encontrado/i);

    const inactiveRes = await request(app).get('/produtos/guia-arquivado');
    expect(inactiveRes.status).toBe(404);
    expect(inactiveRes.headers['content-type']).toMatch(/text\/html/);
  });

  it('UI-03 — Visitante que tenta comprar é levado para `/entrar`, e depois do login volta ao produto', async () => {
    await criarProduto({
      slug: 'snippets-express',
      title: 'Snippets de Express prontos',
      description: 'Receitas reutilizáveis.',
      priceCents: 2490,
      active: true,
    });

    const { app } = createTestApp();

    const productRes = await request(app).get('/produtos/snippets-express');
    expect(productRes.status).toBe(200);
    expect(productRes.text).toContain(
      'href="/entrar?voltar=/produtos/snippets-express"',
    );

    const safeLoginRes = await request(app).get(
      '/entrar?voltar=/produtos/snippets-express',
    );
    expect(safeLoginRes.status).toBe(200);
    expect(safeLoginRes.text).toContain(
      'data-voltar="/produtos/snippets-express"',
    );

    // Proteção contra open redirect: URLs externas ou protocol-relative não são renderizadas
    const externalRes = await request(app).get(
      '/entrar?voltar=https://evil.example/phish',
    );
    expect(externalRes.status).toBe(200);
    expect(externalRes.text).not.toContain('evil.example');

    const protoRelRes = await request(app).get('/entrar?voltar=//evil.example');
    expect(protoRelRes.status).toBe(200);
    expect(protoRelRes.text).not.toContain('evil.example');
  });

  it('UI-04 — Os formulários de entrar e cadastrar têm rótulo em cada campo e mostram o erro ao lado do campo', async () => {
    const { app } = createTestApp();

    const loginRes = await request(app).get('/entrar');
    expect(loginRes.status).toBe(200);
    expect(loginRes.text).toContain('for="email"');
    expect(loginRes.text).toContain('id="email"');
    expect(loginRes.text).toContain('data-field-error="email"');
    expect(loginRes.text).toContain('for="password"');
    expect(loginRes.text).toContain('id="password"');
    expect(loginRes.text).toContain('data-field-error="password"');

    const registerRes = await request(app).get('/cadastrar');
    expect(registerRes.status).toBe(200);
    expect(registerRes.text).toContain('for="name"');
    expect(registerRes.text).toContain('id="name"');
    expect(registerRes.text).toContain('data-field-error="name"');
    expect(registerRes.text).toContain('for="email"');
    expect(registerRes.text).toContain('id="email"');
    expect(registerRes.text).toContain('data-field-error="email"');
    expect(registerRes.text).toContain('for="password"');
    expect(registerRes.text).toContain('id="password"');
    expect(registerRes.text).toContain('data-field-error="password"');
  });

  it('UI-05 — `/pedidos` sem login leva para `/entrar`', async () => {
    const order = await criarPedido({ status: 'pending' });
    const { app } = createTestApp();

    const listRes = await request(app).get('/pedidos');
    expect(listRes.status).toBe(302);
    expect(listRes.headers.location).toMatch(/^\/entrar/);

    const detailRes = await request(app).get(`/pedidos/${order.id}`);
    expect(detailRes.status).toBe(302);
    expect(detailRes.headers.location).toMatch(/^\/entrar/);
  });

  it('UI-06 — `/pedidos` lista os pedidos com selo de status em português (Aguardando pagamento, Pago, Recusado, Falhou, Expirado, Estornado)', async () => {
    const user = await criarUsuario({ name: 'Maria Dev' });
    const otherUser = await criarUsuario({ name: 'Outro Usuário' });
    const product = await criarProduto({
      slug: 'mapa-node',
      title: 'Mapa de estudos Node.js',
      priceCents: 4990,
    });
    const otherProduct = await criarProduto({
      slug: 'produto-alheio',
      title: 'Produto Exclusivo Outro',
      priceCents: 1990,
    });

    const cases = [
      {
        status: 'pending' as const,
        label: 'Aguardando pagamento',
        amountCents: 1990,
        formattedPrice: 'R$ 19,90',
      },
      {
        status: 'approved' as const,
        label: 'Pago',
        amountCents: 2990,
        formattedPrice: 'R$ 29,90',
      },
      {
        status: 'declined' as const,
        label: 'Recusado',
        amountCents: 3990,
        formattedPrice: 'R$ 39,90',
      },
      {
        status: 'failed' as const,
        label: 'Falhou',
        amountCents: 4990,
        formattedPrice: 'R$ 49,90',
      },
      {
        status: 'expired' as const,
        label: 'Expirado',
        amountCents: 5990,
        formattedPrice: 'R$ 59,90',
      },
      {
        status: 'refunded' as const,
        label: 'Estornado',
        amountCents: 6990,
        formattedPrice: 'R$ 69,90',
      },
    ];

    const created: Array<{
      id: string;
      label: string;
      formattedPrice: string;
    }> = [];
    for (const item of cases) {
      const order = await criarPedido({
        userId: user.id,
        productId: product.id,
        status: item.status,
        amountCents: item.amountCents,
      });
      created.push({
        id: order.id,
        label: item.label,
        formattedPrice: item.formattedPrice,
      });
    }

    await criarPedido({
      userId: otherUser.id,
      productId: otherProduct.id,
      status: 'approved',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get('/pedidos');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);

    const html = normalizarEspacos(res.text);
    for (const item of created) {
      const itemRegex = new RegExp(
        `<li[^>]*data-order-id="${item.id}"[^>]*>[\\s\\S]*?<\\/li>`,
      );
      const match = html.match(itemRegex);
      expect(
        match,
        `Item do pedido ${item.id} (${item.label}) não encontrado com data-order-id`,
      ).not.toBeNull();
      const itemHtml = match![0];
      expect(itemHtml).toContain(`href="/pedidos/${item.id}"`);
      expect(itemHtml).toContain(item.label);
      expect(itemHtml).toContain(item.formattedPrice);
    }
    expect(html).not.toContain('Produto Exclusivo Outro');
  });

  it('UI-07 — O pedido aguardando mostra o código Pix simulado, um botão de copiar, os botões de simular e a atualização automática do status', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-git',
      title: 'Guia de Git para iniciantes',
      priceCents: 2990,
    });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      pixCode: '00020126360014br.gov.bcb.pix.codigo-simulado-ui07',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get(`/pedidos/${order.id}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);

    expect(res.text).toContain('Aguardando pagamento');
    expect(res.text).toContain(
      '00020126360014br.gov.bcb.pix.codigo-simulado-ui07',
    );
    expect(res.text).toContain('data-action="copy-pix"');
    expect(res.text).toContain('data-action="simulate-payment"');
    expect(res.text).toContain('data-result="approved"');
    expect(res.text).toContain('data-result="declined"');
    expect(res.text).toContain(`data-order-id="${order.id}"`);
    expect(res.text).toContain('data-order-status="pending"');
    expect(res.text).toContain('data-poll-interval="5000"');
    expect(res.text).toContain('/js/order.js');
  });

  it('UI-08 — O pedido pago mostra o botão Baixar e não mostra os botões de simular', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-pago',
      title: 'Guia Pago',
      priceCents: 3990,
    });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'approved',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get(`/pedidos/${order.id}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('Pago');
    expect(res.text).toContain(`/api/orders/${order.id}/download`);
    expect(res.text).toMatch(/Baixar/);
    expect(res.text).not.toContain('data-action="simulate-payment"');
  });

  it('UI-09 — O pedido de outro usuário mostra uma página 404 amigável', async () => {
    const dono = await criarUsuario({ name: 'Dono do Pedido' });
    const invasor = await criarUsuario({ name: 'Outro Usuário' });
    const order = await criarPedido({
      userId: dono.id,
      status: 'pending',
      pixCode: 'pix-secreto-do-dono-nao-vazar',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, invasor);

    const res = await agent.get(`/pedidos/${order.id}`);
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('404');
    expect(res.text).not.toContain('pix-secreto-do-dono-nao-vazar');

    const invalidIdRes = await agent.get('/pedidos/nao-e-um-uuid');
    expect(invalidIdRes.status).toBe(404);
    expect(invalidIdRes.headers['content-type']).toMatch(/text\/html/);
  });

  it('UI-10 — Toda tela tem uma área de aviso (`role="alert"`) onde os erros da API aparecem', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({ slug: 'produto-alert' });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);

    const publicRoutes = [
      '/',
      `/produtos/${product.slug}`,
      '/entrar',
      '/cadastrar',
      '/produtos/nao-existe',
    ];
    for (const route of publicRoutes) {
      const res = await agent.get(route);
      expect(res.text, `Rota ${route} sem role="alert"`).toContain(
        'role="alert"',
      );
    }

    await loginComo(agent, user);
    const privateRoutes = ['/pedidos', `/pedidos/${order.id}`];
    for (const route of privateRoutes) {
      const res = await agent.get(route);
      expect(res.status).toBe(200);
      expect(res.text, `Rota ${route} sem role="alert"`).toContain(
        'role="alert"',
      );
    }
  });

  it('UI-11 — O topo mostra "Entrar" para visitante, e o nome do usuário com "Sair" para quem está logado', async () => {
    const user = await criarUsuario({ name: 'Ada Lovelace' });
    const { app } = createTestApp();

    const visitorRes = await request(app).get('/');
    expect(visitorRes.status).toBe(200);
    expect(visitorRes.text).toContain('href="/entrar"');
    expect(visitorRes.text).toContain('Entrar');
    expect(visitorRes.text).not.toContain('data-action="logout"');

    const agent = request.agent(app);
    await loginComo(agent, user);

    const authRes = await agent.get('/');
    expect(authRes.status).toBe(200);
    expect(authRes.text).toContain('Ada Lovelace');
    expect(authRes.text).toContain('Sair');
    expect(authRes.text).toContain('data-action="logout"');
    expect(authRes.text).not.toContain('href="/entrar"');
  });

  it('UI-13 — Textos do banco (título, nome do usuário, código Pix) aparecem escapados: um `<script>` vira texto, não código', async () => {
    const xssTitle = '<script>alert(1)</script>';
    const xssUserName = '<img src=x onerror=alert(1)>';
    const xssPix = 'pix-<b>simulado</b>-123';

    const user = await criarUsuario({ name: xssUserName });
    const product = await criarProduto({
      slug: 'produto-xss',
      title: xssTitle,
      description: 'Descrição segura',
      priceCents: 1990,
      active: true,
    });
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      pixCode: xssPix,
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    // Catálogo (/) + header logado
    const catalogRes = await agent.get('/');
    expect(catalogRes.status).toBe(200);
    expect(catalogRes.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(catalogRes.text).not.toContain(xssTitle);
    expect(catalogRes.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(catalogRes.text).not.toContain(xssUserName);

    // Página do produto (/produtos/:slug)
    const productRes = await agent.get(`/produtos/${product.slug}`);
    expect(productRes.status).toBe(200);
    expect(productRes.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(productRes.text).not.toContain(xssTitle);
    expect(productRes.text).not.toContain(xssUserName);

    // Detalhe do pedido (/pedidos/:id)
    const orderRes = await agent.get(`/pedidos/${order.id}`);
    expect(orderRes.status).toBe(200);
    expect(orderRes.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(orderRes.text).not.toContain(xssTitle);
    expect(orderRes.text).toContain('pix-&lt;b&gt;simulado&lt;/b&gt;-123');
    expect(orderRes.text).not.toContain(xssPix);
    expect(orderRes.text).not.toContain(xssUserName);
  });

  it('UI-14 — Um `voltar` que aponta para fora do site (`https://…`, `//…` ou `/\\…`) é ignorado em `/entrar` e `/cadastrar`', async () => {
    const { app } = createTestApp();
    const maliciousTargets = [
      'https://evil.example/roubo',
      'http://evil.example/roubo',
      '//evil.example/roubo',
      '/\\evil.example/roubo',
      'javascript:alert(1)',
    ];

    for (const route of ['/entrar', '/cadastrar']) {
      for (const bad of maliciousTargets) {
        const res = await request(app).get(
          `${route}?voltar=${encodeURIComponent(bad)}`,
        );
        expect(res.status).toBe(200);
        expect(res.text, `${route} aceitou ${bad}`).toContain('data-voltar=""');
        expect(res.text, `${route} vazou ${bad}`).not.toContain('evil.example');
        expect(res.text, `${route} vazou ${bad}`).not.toContain('javascript:');
      }

      // Caminho interno válido continua funcionando
      const okRes = await request(app).get(
        `${route}?voltar=/produtos/guia-git`,
      );
      expect(okRes.status).toBe(200);
      expect(okRes.text).toContain('data-voltar="/produtos/guia-git"');
    }
  });

  it('UI-15 — `/pedidos/:id` sem login leva para `/entrar?voltar=/pedidos/:id`', async () => {
    const order = await criarPedido({ status: 'pending' });
    const { app } = createTestApp();

    const res = await request(app).get(`/pedidos/${order.id}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/entrar?voltar=/pedidos/${order.id}`);
  });

  it('UI-16 — Pedido aguardando não mostra o botão Baixar; pedido final (recusado, falhou, expirado, estornado) não mostra simulador nem Baixar', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({ slug: 'produto-ui16' });
    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const pendingOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
    });
    const pendingRes = await agent.get(`/pedidos/${pendingOrder.id}`);
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.text).not.toContain(`/api/orders/${pendingOrder.id}/download`);
    expect(pendingRes.text).not.toContain('Baixar arquivo');

    const finalStatuses = [
      'declined',
      'failed',
      'expired',
      'refunded',
    ] as const;

    for (const status of finalStatuses) {
      const order = await criarPedido({
        userId: user.id,
        productId: product.id,
        status,
      });
      const res = await agent.get(`/pedidos/${order.id}`);
      expect(res.status).toBe(200);
      expect(res.text, `Status ${status} não deve mostrar simulador`).not.toContain(
        'data-action="simulate-payment"',
      );
      expect(res.text, `Status ${status} não deve mostrar Baixar`).not.toContain(
        `/api/orders/${order.id}/download`,
      );
      expect(res.text, `Status ${status} não deve mostrar Baixar`).not.toContain(
        'Baixar arquivo',
      );
    }
  });

  it('UI-17 — `/pedidos` sem nenhum pedido mostra a mensagem "nenhum pedido ainda"', async () => {
    const user = await criarUsuario({ name: 'Novo Comprador' });
    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get('/pedidos');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text.toLowerCase()).toContain('nenhum pedido ainda');
  });

  it('UI-21 — O pedido aguardando mostra o botão "cancelar pedido"; o cancelado mostra o selo "Cancelado" e não mostra QR, simulador nem Baixar', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-ui21',
      title: 'Guia de Teste UI-21',
      priceCents: 2990,
    });
    const pendingOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      pixCode: 'SIMULATED_PIX_NOT_PAYABLE_ui21_pending',
    });
    const cancelledOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'cancelled',
      pixCode: 'SIMULATED_PIX_NOT_PAYABLE_ui21_cancelled',
    });

    const { app } = createTestApp();
    const agent = request.agent(app);
    await loginComo(agent, user);

    // Pedido aguardando mostra o botão "Cancelar pedido" e confirmação inline
    const pendingRes = await agent.get(`/pedidos/${pendingOrder.id}`);
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.text).toContain('data-action="cancel-order"');
    expect(pendingRes.text).toMatch(/cancelar pedido/i);
    expect(pendingRes.text).toContain('data-action="confirm-cancel-order"');
    expect(pendingRes.text).toMatch(/confirmar cancelamento/i);

    // Pedido cancelado mostra selo "Cancelado" e não mostra QR, simulador, cancelar nem Baixar
    const cancelledRes = await agent.get(`/pedidos/${cancelledOrder.id}`);
    expect(cancelledRes.status).toBe(200);
    expect(cancelledRes.text).toContain('data-order-status="cancelled"');
    expect(cancelledRes.text).toContain('badge--cancelled');
    expect(cancelledRes.text).toContain('Cancelado');
    expect(cancelledRes.text).not.toContain('pix-qr__img');
    expect(cancelledRes.text).not.toContain('data:image/svg+xml');
    expect(cancelledRes.text).not.toContain('não pagável');
    expect(cancelledRes.text).not.toContain('data-action="simulate-payment"');
    expect(cancelledRes.text).not.toContain('data-action="cancel-order"');
    expect(cancelledRes.text).not.toContain(`/api/orders/${cancelledOrder.id}/download`);
    expect(cancelledRes.text).not.toContain('Baixar arquivo');
    expect(cancelledRes.text).not.toContain('data-polling-indicator');

    // Lista /pedidos também exibe o selo "Cancelado"
    const listRes = await agent.get('/pedidos');
    expect(listRes.status).toBe(200);
    const itemRegex = new RegExp(
      `<li[^>]*data-order-id="${cancelledOrder.id}"[^>]*>[\\s\\S]*?<\\/li>`,
    );
    const match = listRes.text.match(itemRegex);
    expect(match).not.toBeNull();
    expect(match![0]).toContain('Cancelado');
    expect(match![0]).toContain('badge--cancelled');
  });

  it('UI-24 — A página do produto tem o formulário de checkout com rótulo em cada campo, validação no navegador e o erro ao lado do campo', async () => {
    const user = await criarUsuario({
      name: 'Maria Pagadora',
      email: 'maria.pagadora@lojadev.dev',
    });
    const product = await criarProduto({
      slug: 'guia-git-iniciantes',
      title: 'Guia de Git para iniciantes',
      priceCents: 2990,
      active: true,
    });

    const { app } = createTestApp();

    // Visitante continua vendo "Entrar para comprar" e não vê o formulário de checkout
    const visitorRes = await request(app).get(`/produtos/${product.slug}`);
    expect(visitorRes.status).toBe(200);
    expect(visitorRes.text).toContain('Entrar para comprar');
    expect(visitorRes.text).toContain(
      `href="/entrar?voltar=/produtos/${product.slug}"`,
    );
    expect(visitorRes.text).not.toContain('data-checkout-form');

    // Usuário logado vê o formulário de checkout com rótulos, pré-preenchimento, validação nativa e áreas de erro
    const agent = request.agent(app);
    await loginComo(agent, user);
    const authRes = await agent.get(`/produtos/${product.slug}`);
    expect(authRes.status).toBe(200);

    const html = authRes.text;

    // Formulário sem novalidate (validação no navegador ativa) e sem script inline (CSP)
    const formMatch = html.match(/<form\b[^>]*data-checkout-form[^>]*>/i);
    expect(formMatch).not.toBeNull();
    expect(formMatch![0]).not.toMatch(/\bnovalidate\b/i);
    expect(html).toContain('src="/js/product.js"');
    const inlineScripts = html.match(/<script\b(?![^>]*\bsrc=)[^>]*>/gi) ?? [];
    expect(inlineScripts).toHaveLength(0);

    // Campo nome do pagador: <label for="payer-name">, required, minlength=2, maxlength=80, pré-preenchido e erro ao lado
    expect(html).toMatch(/<label\b[^>]*\bfor="payer-name"[^>]*>/i);
    const nameInputMatch = html.match(/<input\b[^>]*\bid="payer-name"[^>]*>/i);
    expect(nameInputMatch).not.toBeNull();
    expect(nameInputMatch![0]).toMatch(/\brequired\b/i);
    expect(nameInputMatch![0]).toMatch(/\bminlength="2"/i);
    expect(nameInputMatch![0]).toMatch(/\bmaxlength="80"/i);
    expect(nameInputMatch![0]).toContain('value="Maria Pagadora"');
    expect(html).toContain('data-field-error="payer.name"');

    // Campo e-mail do pagador: <label for="payer-email">, type=email, required, pré-preenchido e erro ao lado
    expect(html).toMatch(/<label\b[^>]*\bfor="payer-email"[^>]*>/i);
    const emailInputMatch = html.match(/<input\b[^>]*\bid="payer-email"[^>]*>/i);
    expect(emailInputMatch).not.toBeNull();
    expect(emailInputMatch![0]).toMatch(/\btype="email"/i);
    expect(emailInputMatch![0]).toMatch(/\brequired\b/i);
    expect(emailInputMatch![0]).toContain('value="maria.pagadora@lojadev.dev"');
    expect(html).toContain('data-field-error="payer.email"');

    // Checkbox de aceite dos termos: <label for="accept-terms">, type=checkbox, required, link /termos e erro ao lado
    expect(html).toMatch(/<label\b[^>]*\bfor="accept-terms"[^>]*>/i);
    const termsInputMatch = html.match(/<input\b[^>]*\bid="accept-terms"[^>]*>/i);
    expect(termsInputMatch).not.toBeNull();
    expect(termsInputMatch![0]).toMatch(/\btype="checkbox"/i);
    expect(termsInputMatch![0]).toMatch(/\brequired\b/i);
    expect(html).toContain('href="/termos"');
    expect(html).toMatch(/Li e aceito os/i);
    expect(html).toContain('data-field-error="acceptTerms"');

    // Botão de envio "Gerar Pix" e área de aviso geral role="alert"
    expect(html).toMatch(/<button\b[^>]*\btype="submit"[^>]*>[\s\S]*?gerar pix[\s\S]*?<\/button>/i);
    expect(html).toContain('role="alert"');

    // Página /termos acessível e com os tópicos da loja de demonstração
    const termosRes = await request(app).get('/termos');
    expect(termosRes.status).toBe(200);
    expect(termosRes.headers['content-type']).toMatch(/text\/html/);
    expect(termosRes.text).toContain('role="alert"');
    expect(termosRes.text).toMatch(/demonstração/i);
    expect(termosRes.text).toMatch(/staging/i);
    expect(termosRes.text).toMatch(/estorno/i);
    expect(termosRes.text).toMatch(/cancelamento/i);
  });

  it('UI-25 — Com o simulador desligado, a tela do pedido não mostra os botões de simular', async () => {
    const user = await criarUsuario();
    const order = await criarPedido({
      userId: user.id,
      status: 'pending',
      pixCode: '00020126360014br.gov.bcb.pix.codigo-simulado-ui25',
    });

    const { app } = createTestApp({ env: { ENABLE_SIMULATOR: false } });
    const agent = request.agent(app);
    await loginComo(agent, user);

    const res = await agent.get(`/pedidos/${order.id}`);
    expect(res.status).toBe(200);
    // O resto da tela do pedido aguardando continua lá
    expect(res.text).toContain('00020126360014br.gov.bcb.pix.codigo-simulado-ui25');
    expect(res.text).toContain('data-action="cancel-order"');
    // O bloco do simulador não é renderizado (não basta esconder com CSS)
    expect(res.text).not.toContain('simulator-box');
    expect(res.text).not.toContain('data-action="simulate-payment"');
    expect(res.text).not.toContain('data-result=');
  });

  it('UI-26 — O pedido aguardando mostra até quando o Pix vale, e o expirado mostra o selo "Expirado" sem QR nem simulador', async () => {
    const user = await criarUsuario();
    const product = await criarProduto({
      slug: 'guia-ui26',
      title: 'Guia de Teste UI-26',
      priceCents: 2990,
    });

    // 15:10 UTC = 12:10 em Brasília; com 30 min, Pix vale até 15:40 UTC = 12:40 em Brasília
    const createdAt = new Date('2026-11-30T15:10:00.000Z');
    const order = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_ui26_detail',
      pixCode: 'SIMULATED_PIX_NOT_PAYABLE_ui26',
      createdAt,
    });

    let currentNow = new Date('2026-11-30T15:20:00.000Z');
    const { app, gateway } = createTestApp();
    app.locals.now = () => currentNow;

    const agent = request.agent(app);
    await loginComo(agent, user);

    // 1) Aguardando pagamento: mostra "Pix válido até 12:40" (horário de Brasília) e o QR
    const pendingRes = await agent.get(`/pedidos/${order.id}`);
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.text).toContain('data-order-status="pending"');
    expect(pendingRes.text).toContain('Pix válido até 12:40');
    expect(pendingRes.text).toContain('pix-qr__img');
    expect(pendingRes.text).toContain('data-action="simulate-payment"');
    expect(pendingRes.text).toContain('data-action="cancel-order"');
    expect(gateway.calls).toHaveLength(0);

    // Confere também a formatação da hora em Brasília com o processo em outro fuso (UTC)
    const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
    const tzCheck = spawnSync(
      tsxBin,
      [
        '-e',
        `import { formatarHora } from './src/modules/pages/status-labels'; console.log(formatarHora(new Date('2026-11-30T15:40:00.000Z')));`,
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, TZ: 'UTC' },
        encoding: 'utf-8',
        timeout: 10000,
      },
    );
    expect(tzCheck.status).toBe(0);
    expect(tzCheck.stdout.trim()).toBe('12:40');

    // 2) Após vencer: abrir /pedidos/:id expira o pedido e mostra "Expirado" sem QR, simulador, cancelar nem Baixar
    currentNow = new Date('2026-11-30T15:40:01.000Z');
    const expiredRes = await agent.get(`/pedidos/${order.id}`);
    expect(expiredRes.status).toBe(200);
    expect(expiredRes.text).toContain('data-order-status="expired"');
    expect(expiredRes.text).toContain('badge--expired');
    expect(expiredRes.text).toContain('Expirado');
    expect(expiredRes.text).not.toContain('Pix válido até');
    expect(expiredRes.text).not.toContain('pix-qr__img');
    expect(expiredRes.text).not.toContain('data:image/svg+xml');
    expect(expiredRes.text).not.toContain('não pagável');
    expect(expiredRes.text).not.toContain('data-action="simulate-payment"');
    expect(expiredRes.text).not.toContain('data-action="cancel-order"');
    expect(expiredRes.text).not.toContain(`/api/orders/${order.id}/download`);
    expect(expiredRes.text).not.toContain('Baixar arquivo');
    expect(expiredRes.text).not.toContain('data-polling-indicator');
    expect(expiredRes.text).toContain('Origem: Gateway');
    expect(gateway.calls).toEqual([
      { method: 'expirePayment', args: { paymentId: 'pay_ui26_detail' } },
    ]);

    // 3) Lista /pedidos também expira pedido vencido ao abrir e exibe o selo "Expirado"
    const listOrder = await criarPedido({
      userId: user.id,
      productId: product.id,
      status: 'pending',
      gatewayPaymentId: 'pay_ui26_list',
      pixCode: 'SIMULATED_PIX_NOT_PAYABLE_ui26_list',
      createdAt,
    });
    const listRes = await agent.get('/pedidos');
    expect(listRes.status).toBe(200);
    const itemRegex = new RegExp(
      `<li[^>]*data-order-id="${listOrder.id}"[^>]*>[\\s\\S]*?<\\/li>`,
    );
    const match = listRes.text.match(itemRegex);
    expect(match).not.toBeNull();
    expect(match![0]).toContain('Expirado');
    expect(match![0]).toContain('badge--expired');
    expect(gateway.calls).toContainEqual({
      method: 'expirePayment',
      args: { paymentId: 'pay_ui26_list' },
    });

    // 4) Polling em public/js/order.js trata "expired" como status final e para o intervalo
    const orderJs = fs.readFileSync(
      path.resolve(process.cwd(), 'public/js/order.js'),
      'utf-8',
    );
    expect(orderJs).toContain("expired: 'Expirado'");
    expect(orderJs).toContain("expired: 'badge--expired'");
    expect(orderJs).toContain('stopPolling()');
  });
});
