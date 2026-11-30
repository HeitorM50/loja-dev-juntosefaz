import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../../src/db/prisma';
import { createTestApp } from '../helpers/app';
import { limparBanco } from '../helpers/db';
import { criarProduto } from '../helpers/factories';

describe('UI — Ilustração do produto', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('UI-19 — Produto com ilustração em `public/img/produtos/<slug>.svg` mostra a imagem no catálogo e na página do produto; produto sem ilustração mostra a miniatura em CSS', async () => {
    // guia-git-iniciantes tem arquivo em public/img/produtos; produto-sem-imagem não tem
    await criarProduto({ slug: 'guia-git-iniciantes', title: 'Guia de Git para iniciantes', priceCents: 2990 });
    await criarProduto({ slug: 'produto-sem-imagem', title: 'Produto sem imagem', priceCents: 1990 });

    const { app } = createTestApp();

    const catalogo = await request(app).get('/');
    expect(catalogo.status).toBe(200);
    expect(catalogo.text).toContain('src="/img/produtos/guia-git-iniciantes.svg"');
    expect(catalogo.text).not.toContain('/img/produtos/produto-sem-imagem.svg');
    expect(catalogo.text).toContain('class="module"');

    const comImagem = await request(app).get('/produtos/guia-git-iniciantes');
    expect(comImagem.status).toBe(200);
    expect(comImagem.text).toContain('src="/img/produtos/guia-git-iniciantes.svg"');
    expect(comImagem.text).not.toContain('class="module"');

    const semImagem = await request(app).get('/produtos/produto-sem-imagem');
    expect(semImagem.status).toBe(200);
    expect(semImagem.text).not.toContain('/img/produtos/');
    expect(semImagem.text).toContain('class="module"');

    // O arquivo é servido como SVG
    const arquivo = await request(app).get('/img/produtos/guia-git-iniciantes.svg');
    expect(arquivo.status).toBe(200);
    expect(arquivo.headers['content-type']).toMatch(/image\/svg\+xml/);
  });
});
