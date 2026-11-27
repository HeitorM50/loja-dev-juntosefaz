import { PrismaClient } from '@prisma/client';

export const SEED_PRODUCTS = [
  {
    slug: 'guia-git-iniciantes',
    title: 'Guia de Git para iniciantes',
    description:
      'Manual direto ao ponto com fluxo diário de branches, commits limpos e resolução de conflitos.',
    priceCents: 2990,
    fileName: 'guia-git-iniciantes.md',
    active: true,
  },
  {
    slug: 'templates-readme',
    title: 'Pack de templates de README',
    description:
      'Coleção de modelos de README prontos para destacar projetos de portfólio e repositórios open-source.',
    priceCents: 1990,
    fileName: 'templates-readme.md',
    active: true,
  },
  {
    slug: 'checklist-entrevista-junior',
    title: 'Checklist da entrevista júnior',
    description:
      'Roteiro prático com fundamentos de HTTP, SQL, testes e segurança mais cobrados em vagas júnior.',
    priceCents: 3990,
    fileName: 'checklist-entrevista-junior.md',
    active: true,
  },
  {
    slug: 'snippets-express',
    title: 'Snippets de Express prontos',
    description:
      'Receitas reutilizáveis de middlewares, validação com Zod, tratamento de erros e sessões em Express 5.',
    priceCents: 2490,
    fileName: 'snippets-express.md',
    active: true,
  },
  {
    slug: 'mapa-estudos-node',
    title: 'Mapa de estudos Node.js',
    description:
      'Trilha organizada em etapas para evoluir em backend Node.js, TypeScript, PostgreSQL e Docker.',
    priceCents: 4990,
    fileName: 'mapa-estudos-node.md',
    active: true,
  },
] as const;

// Seed idempotente por slug: pode ser executado várias vezes sem duplicar registros
export async function seedProducts(db: PrismaClient): Promise<void> {
  for (const product of SEED_PRODUCTS) {
    await db.product.upsert({
      where: { slug: product.slug },
      update: {
        title: product.title,
        description: product.description,
        priceCents: product.priceCents,
        fileName: product.fileName,
        active: product.active,
      },
      create: {
        slug: product.slug,
        title: product.title,
        description: product.description,
        priceCents: product.priceCents,
        fileName: product.fileName,
        active: product.active,
      },
    });
  }
}

async function main(): Promise<void> {
  const db = new PrismaClient();
  try {
    await seedProducts(db);
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Erro ao executar seed:', err);
    process.exit(1);
  });
}
