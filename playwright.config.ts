import { defineConfig, devices } from '@playwright/test';

// E2E no navegador de verdade (tarefa #10). O app precisa estar no ar (e2e/app.sh up).
// Relatório e anexos ficam em node_modules/.cache para o git e o ESLint não verem.
const OUTPUT_ROOT = 'node_modules/.cache/playwright';

export default defineConfig({
  testDir: 'e2e',
  // Sufixo próprio: o Vitest só pega *.test.ts / *.spec.ts
  testMatch: '**/*.e2e.ts',
  outputDir: `${OUTPUT_ROOT}/results`,
  // Fala com o staging real: um teste por vez, sem pressa
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: `${OUTPUT_ROOT}/report`, open: 'never' }],
  ],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3100',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
