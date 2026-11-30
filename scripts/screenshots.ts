import fs from 'node:fs';
import path from 'node:path';
import { chromium, type APIRequestContext, type Page } from '@playwright/test';

// Gera os prints do README de forma reproduzível (D36, tarefa #10).
// Precisa do app no ar (e2e/app.sh up). Uso: npm run screenshots
// E2E_BASE_URL troca o endereço (padrão http://localhost:3100).

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3100';
const OUT_DIR = path.resolve(process.cwd(), 'docs/screenshots');
const WIDTHS = [375, 1280] as const;
const VIEWPORT_HEIGHT = 900;
const PRODUCT_SLUG = 'mapa-estudos-node';
const EXTRA_SLUGS = ['guia-git-iniciantes', 'templates-readme'];

async function shoot(page: Page, name: string, widths: readonly number[] = WIDTHS): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
    await page.reload({ waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    const file = path.join(OUT_DIR, `${name}-${width}.png`);
    await page.screenshot({ path: file, fullPage: true, animations: 'disabled', caret: 'hide' });
    console.log(`📸 ${path.relative(process.cwd(), file)}`);
  }
}

async function expectStatus(res: Awaited<ReturnType<APIRequestContext['post']>>, status: number) {
  if (res.status() !== status) {
    throw new Error(`${res.url()} respondeu ${res.status()} (esperado ${status}): ${await res.text()}`);
  }
}

async function createOrder(
  request: APIRequestContext,
  slug: string,
  payerEmail: string,
): Promise<string> {
  const res = await request.post('/api/orders', {
    data: {
      productSlug: slug,
      payer: { name: 'Heitor Demo', email: payerEmail },
      acceptTerms: true,
    },
  });
  await expectStatus(res, 201);
  return ((await res.json()) as { order: { id: string } }).order.id;
}

async function approve(request: APIRequestContext, orderId: string): Promise<void> {
  const res = await request.post(`/api/orders/${orderId}/simular-pagamento`, {
    data: { resultado: 'aprovado' },
  });
  await expectStatus(res, 202);
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: BASE_URL,
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    viewport: { width: WIDTHS[1], height: VIEWPORT_HEIGHT },
  });
  const page = await context.newPage();

  try {
    // Telas de visitante
    await page.goto('/');
    await shoot(page, 'catalogo');
    await page.goto(`/produtos/${PRODUCT_SLUG}`);
    await shoot(page, 'produto');
    await page.goto('/entrar');
    await shoot(page, 'entrar');
    await page.goto('/cadastrar');
    await shoot(page, 'cadastrar');

    // Usuário de demonstração (e-mail único por execução)
    const demoEmail = `demo-${Date.now()}@lojadev.example`;
    const register = await page.request.post('/api/auth/register', {
      data: {
        name: 'Heitor Demo',
        email: demoEmail,
        password: 'senha-da-demo-123',
      },
    });
    await expectStatus(register, 201);

    // Página do produto logado, com o formulário de checkout
    await page.goto(`/produtos/${PRODUCT_SLUG}`);
    await shoot(page, 'checkout');

    // Um pedido passando por aguardando → pago → estornado
    const orderId = await createOrder(page.request, PRODUCT_SLUG, demoEmail);
    await page.goto(`/pedidos/${orderId}`);
    await page.getByAltText(/QR code Pix deste pedido/).waitFor();
    await shoot(page, 'pedido');

    await approve(page.request, orderId);
    await page.goto(`/pedidos/${orderId}`);
    await page.getByRole('link', { name: 'Baixar arquivo' }).waitFor();
    await shoot(page, 'pedido-pago');

    const refund = await page.request.post(`/api/orders/${orderId}/refund`);
    await expectStatus(refund, 200);
    await page.goto(`/pedidos/${orderId}`);
    await shoot(page, 'pedido-estornado');

    // Um pedido cancelado antes de pagar
    const canceladoId = await createOrder(page.request, EXTRA_SLUGS[1], demoEmail);
    const cancel = await page.request.post(`/api/orders/${canceladoId}/cancel`);
    await expectStatus(cancel, 200);
    await page.goto(`/pedidos/${canceladoId}`);
    await shoot(page, 'pedido-cancelado');

    // "Meus pedidos" com status variados: cancelado, estornado, pago e aguardando
    await approve(page.request, await createOrder(page.request, EXTRA_SLUGS[0], demoEmail));
    await createOrder(page.request, PRODUCT_SLUG, demoEmail);
    await page.goto('/pedidos');
    await shoot(page, 'meus-pedidos');

    // Swagger só no desktop
    await page.goto('/api/docs/');
    await page.locator('.swagger-ui .opblock').first().waitFor();
    await shoot(page, 'swagger', [1280]);
  } finally {
    await browser.close();
  }
}

main().catch((err: unknown) => {
  console.error('❌ Falha ao gerar os prints:', err instanceof Error ? err.message : err);
  process.exit(1);
});
