import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../../src/db/prisma';
import { createTestApp } from '../helpers/app';
import { limparBanco } from '../helpers/db';

const SCRIPT_TEMA = '<script src="/js/theme.js"></script>';

describe('UI — Tema claro e escuro', () => {
  beforeEach(async () => {
    await limparBanco();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('UI-23 — Toda página aplica o tema salvo antes de desenhar (script `/js/theme.js` no `<head>`, antes do CSS) e o topo tem o botão de tema que alterna automático, claro e escuro', async () => {
    const { app } = createTestApp();

    // Catálogo, formulário e página de erro (que usa outro layout)
    for (const rota of ['/', '/entrar', '/produtos/nao-existe']) {
      const res = await request(app).get(rota);
      const html = res.text;
      const head = html.slice(0, html.indexOf('</head>'));

      // O script vem no <head>, sem defer/async, e antes do CSS: assim não pisca o tema errado
      expect(head, rota).toContain(SCRIPT_TEMA);
      expect(head.indexOf(SCRIPT_TEMA), rota).toBeLessThan(head.indexOf('/css/app.css'));
      expect(html, rota).toContain('data-action="toggle-theme"');
    }

    const script = await request(app).get('/js/theme.js');
    expect(script.status).toBe(200);
    expect(script.headers['content-type']).toMatch(/javascript/);
    expect(script.text).toContain('ld-tema');
  });
});
