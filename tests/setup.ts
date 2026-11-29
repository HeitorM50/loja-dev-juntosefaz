import { execSync } from 'node:child_process';

// Aplica as migrations no banco de testes uma única vez antes da suíte
export async function setup(): Promise<void> {
  const dbTestPort = process.env.DB_TEST_PORT ?? '5433';
  const databaseUrlTest =
    process.env.DATABASE_URL_TEST ??
    `postgresql://loja:loja@localhost:${dbTestPort}/loja_test?connection_limit=5`;

  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: {
      ...process.env,
      DATABASE_URL: databaseUrlTest,
    },
  });
}
