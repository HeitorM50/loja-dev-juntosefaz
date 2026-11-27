import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../../src/db/prisma';
import { createTestApp } from '../helpers/app';
import { limparBanco } from '../helpers/db';
import { criarProduto } from '../helpers/factories';

describe('PROD — Catálogo de produtos', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('PROD-01 — `GET /api/products` lista os produtos ativos com slug, título, descrição e preço em centavos, sem expor o arquivo', async () => {
    await criarProduto({
      slug: 'guia-git-iniciantes',
      title: 'Guia de Git para iniciantes',
      description: 'Aprenda Git do zero.',
      priceCents: 2990,
      fileName: 'guia-git-iniciantes.md',
      active: true,
    });
    await criarProduto({
      slug: 'produto-inativo',
      title: 'Produto arquivado',
      description: 'Não deve aparecer.',
      priceCents: 1500,
      fileName: 'segredo.md',
      active: false,
    });

    const { app } = createTestApp();
    const res = await request(app).get('/api/products');

    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(1);
    expect(res.body.products[0]).toEqual({
      id: expect.any(String),
      slug: 'guia-git-iniciantes',
      title: 'Guia de Git para iniciantes',
      description: 'Aprenda Git do zero.',
      priceCents: 2990,
    });
    expect(res.body.products[0]).not.toHaveProperty('fileName');
    expect(res.body.products[0]).not.toHaveProperty('file_name');
  });

  it('PROD-02 — `GET /api/products/:slug` devolve o produto; slug inexistente responde 404', async () => {
    await criarProduto({
      slug: 'templates-readme',
      title: 'Pack de templates de README',
      description: 'Modelos prontos de README.',
      priceCents: 1990,
      fileName: 'templates-readme.md',
      active: true,
    });

    const { app } = createTestApp();

    const found = await request(app).get('/api/products/templates-readme');
    expect(found.status).toBe(200);
    expect(found.body).toEqual({
      product: {
        id: expect.any(String),
        slug: 'templates-readme',
        title: 'Pack de templates de README',
        description: 'Modelos prontos de README.',
        priceCents: 1990,
      },
    });
    expect(found.body.product).not.toHaveProperty('fileName');

    const missing = await request(app).get('/api/products/slug-que-nao-existe');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });
  });

  it('PROD-03 — Produto inativo pedido pelo slug responde 404', async () => {
    await criarProduto({
      slug: 'produto-descontinuado',
      title: 'Produto descontinuado',
      description: 'Indisponível no catálogo.',
      priceCents: 990,
      fileName: 'arquivo.md',
      active: false,
    });

    const { app } = createTestApp();
    const res = await request(app).get('/api/products/produto-descontinuado');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });
  });
});
