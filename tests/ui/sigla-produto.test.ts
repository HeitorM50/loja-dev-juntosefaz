import { describe, expect, it } from 'vitest';
import { siglaProduto } from '../../src/modules/pages/status-labels';

describe('UI — Código do produto', () => {
  it('UI-18 — O código do produto na tela vem do slug: a inicial de até três partes, em maiúsculas (`guia-git-iniciantes` → `GGI`, `mapa-node` → `MN`); slug sem partes vira `LD`', () => {
    expect(siglaProduto('guia-git-iniciantes')).toBe('GGI');
    expect(siglaProduto('mapa-node')).toBe('MN');
    // Mais de três partes: só as três primeiras contam
    expect(siglaProduto('checklist-da-entrevista-junior')).toBe('CDE');
    // Hífens repetidos ou nas pontas não geram letras vazias
    expect(siglaProduto('-templates--readme-')).toBe('TR');
    expect(siglaProduto('')).toBe('LD');
    expect(siglaProduto('---')).toBe('LD');
  });
});
