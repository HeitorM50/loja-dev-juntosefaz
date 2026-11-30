import fs from 'node:fs';
import path from 'node:path';

const PASTA = path.resolve(process.cwd(), 'public/img/produtos');

// Lida uma vez no primeiro uso: as ilustrações só mudam com um novo deploy
let disponiveis: Set<string> | null = null;

function carregar(): Set<string> {
  if (disponiveis) return disponiveis;
  try {
    disponiveis = new Set(
      fs
        .readdirSync(PASTA)
        .filter((nome) => nome.endsWith('.svg'))
        .map((nome) => nome.slice(0, -'.svg'.length)),
    );
  } catch {
    disponiveis = new Set();
  }
  return disponiveis;
}

// Caminho público da ilustração do produto, ou null para usar a miniatura em CSS.
// Só devolve slugs que existem na pasta, então o slug nunca vira caminho arbitrário.
export function imagemProduto(slug: string): string | null {
  return carregar().has(slug) ? `/img/produtos/${slug}.svg` : null;
}
