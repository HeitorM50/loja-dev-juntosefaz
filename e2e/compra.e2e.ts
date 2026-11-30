import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Ponta a ponta no navegador (tarefa #10): app em container (imagem de produção)
// falando com o staging real da Juntos Se Faz.

const PRODUCT_SLUG = 'guia-git-iniciantes';
const PRODUCT_FILE = 'guia-git-iniciantes.md';
const PASSWORD = 'senha-do-e2e-123';

// E-mail único por execução: o banco do E2E pode ser reaproveitado entre rodadas.
// Atenção: o app limita 10 cadastros a cada 15 min por IP (AUTH-16). Cada rodada cadastra
// 2 usuários (e o npm run screenshots, 1); muitas rodadas seguidas no mesmo container
// dão 429. Para zerar o limite: e2e/app.sh down && e2e/app.sh up.
function uniqueEmail(tag: string): string {
  return `e2e-${Date.now()}-${tag}@lojadev.example`;
}

function statusBadge(page: Page) {
  return page.locator('[data-status-badge]');
}

// Cadastro pela API, no mesmo contexto do navegador (o cookie de sessão fica valendo para a página)
async function registerViaApi(request: APIRequestContext, tag: string): Promise<string> {
  const email = uniqueEmail(tag);
  const res = await request.post('/api/auth/register', {
    data: { name: 'Cliente E2E', email, password: PASSWORD },
  });
  expect(res.status(), await res.text()).toBe(201);
  return email;
}

test('E2E-01 — Um visitante se cadastra, compra, vê o QR, simula o pagamento aprovado, vê o status virar "Pago" sozinho e baixa o arquivo', async ({
  page,
  context,
}) => {
  const email = uniqueEmail('compra');

  // Cadastro pela tela, voltando para o produto
  await page.goto(`/cadastrar?voltar=/produtos/${PRODUCT_SLUG}`);
  await page.getByLabel('Nome').fill('Cliente E2E');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: /Criar conta/ }).click();
  await expect(page).toHaveURL(new RegExp(`/produtos/${PRODUCT_SLUG}$`));

  // Compra: preenche o formulário de checkout, marca o aceite e gera o Pix no staging
  const payerName = page.getByLabel('Nome do pagador');
  const payerEmail = page.getByLabel('E-mail do pagador');
  await expect(payerName).toHaveValue('Cliente E2E');
  await expect(payerEmail).toHaveValue(email);
  await payerName.fill('Cliente Pagador E2E');
  await payerEmail.fill(email);
  await page.getByLabel(/Li e aceito os termos/i).check();
  await page.getByRole('button', { name: 'Gerar Pix' }).click();
  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]{36}$/);
  await expect(statusBadge(page)).toHaveText('Aguardando pagamento');

  // QR do próprio pedido
  const qr = page.getByAltText(/QR code Pix deste pedido/);
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute('src', /^data:image\/(svg\+xml|png);base64,/);
  await expect(page.getByText('QR de teste · não pagável')).toBeVisible();

  // Marca a página: se ela recarregar, a marca some
  await page.evaluate(() => {
    (window as unknown as { __semRecarregar: boolean }).__semRecarregar = true;
  });

  // Simula o pagamento em OUTRA aba (como se fosse o banco): a primeira aba
  // só fica sabendo pelo polling de 5 s
  const otherTab = await context.newPage();
  await otherTab.goto(page.url());
  await otherTab.getByRole('button', { name: 'Simular pagamento aprovado' }).click();
  await expect(statusBadge(otherTab)).toHaveText('Pago');
  await otherTab.close();

  // O selo da primeira aba vira "Pago" sozinho (polling de 5 s + folga)
  await expect(statusBadge(page)).toHaveText('Pago', { timeout: 15_000 });
  expect(
    await page.evaluate(
      () => (window as unknown as { __semRecarregar?: boolean }).__semRecarregar,
    ),
  ).toBe(true);

  // Download do arquivo do produto
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Baixar arquivo' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(PRODUCT_FILE);
  expect(await download.failure()).toBeNull();
});

test('E2E-02 — Um pedido pago é estornado, o selo vira "Estornado" e o download fica bloqueado', async ({
  page,
}) => {
  // Preparação pela API (o fluxo de compra pela tela já é coberto no E2E-01)
  const email = await registerViaApi(page.request, 'estorno');
  const created = await page.request.post('/api/orders', {
    data: {
      productSlug: PRODUCT_SLUG,
      payer: { name: 'Cliente E2E', email },
      acceptTerms: true,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { order } = (await created.json()) as { order: { id: string } };

  const simulated = await page.request.post(`/api/orders/${order.id}/simular-pagamento`, {
    data: { resultado: 'aprovado' },
  });
  expect(simulated.status(), await simulated.text()).toBe(202);

  // Estorno pelo botão da tela
  await page.goto(`/pedidos/${order.id}`);
  await expect(statusBadge(page)).toHaveText('Pago');
  await page.getByRole('button', { name: 'Solicitar estorno' }).click();

  await expect(statusBadge(page)).toHaveText('Estornado');
  await expect(page.getByRole('alert')).toHaveText('Pedido estornado com sucesso.');
  await expect(page.getByRole('link', { name: 'Baixar arquivo' })).toHaveCount(0);
  // Linha do tempo: Aguardando → Pago e Pago → Estornado
  const history = page.locator('[data-order-history] li');
  await expect(history).toHaveCount(2);
  await expect(history.last()).toContainText('Pago → Estornado');

  // Depois de recarregar, continua estornado (veio do banco, não só da tela)
  await page.reload();
  await expect(statusBadge(page)).toHaveText('Estornado');
  await expect(page.getByRole('link', { name: 'Baixar arquivo' })).toHaveCount(0);

  // O download fica bloqueado na API
  const download = await page.request.get(`/api/orders/${order.id}/download`);
  expect(download.status()).toBe(403);
});

test('E2E-03 — Na tela de login, o botão "entrar como demo" entra na conta demo', async ({
  page,
}) => {
  await page.goto('/entrar');
  await expect(page.locator('[data-demo-box]')).toBeVisible();
  await page.getByRole('button', { name: 'Entrar como demo' }).click();

  await expect(page).toHaveURL(/\/pedidos$/);
  await expect(page.locator('.user-name')).toHaveText('Conta Demo');

  // Aproveita a sessão da conta demo para validar o cancelamento de um Pix pendente
  let dialogOpened = false;
  page.on('dialog', async (dialog) => {
    dialogOpened = true;
    await dialog.dismiss();
  });

  const created = await page.request.post('/api/orders', {
    data: {
      productSlug: PRODUCT_SLUG,
      payer: { name: 'Conta Demo', email: 'demo@lojadev.duckdns.org' },
      acceptTerms: true,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { order } = (await created.json()) as { order: { id: string } };
  await page.goto(`/pedidos/${order.id}`);
  await expect(statusBadge(page)).toHaveText('Aguardando pagamento');
  await expect(page.getByAltText(/QR code Pix deste pedido/)).toBeVisible();

  // Confirmação em dois cliques na própria página, sem window.confirm()
  await page.getByRole('button', { name: 'Cancelar pedido' }).click();
  await page.getByRole('button', { name: 'Confirmar cancelamento' }).click();
  expect(dialogOpened).toBe(false);

  await expect(statusBadge(page)).toHaveText('Cancelado');
  await expect(page.getByRole('alert')).toHaveText('Pedido cancelado com sucesso.');
  await expect(page.getByAltText(/QR code Pix deste pedido/)).toHaveCount(0);
  await expect(page.locator('[data-action="simulate-payment"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Baixar arquivo' })).toHaveCount(0);
  const history = page.locator('[data-order-history] li');
  await expect(history).toHaveCount(1);
  await expect(history.last()).toContainText('Aguardando pagamento → Cancelado');

  // Persiste depois de recarregar
  await page.reload();
  await expect(statusBadge(page)).toHaveText('Cancelado');
  await expect(page.getByAltText(/QR code Pix deste pedido/)).toHaveCount(0);
  await expect(page.locator('[data-action="simulate-payment"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Baixar arquivo' })).toHaveCount(0);
});
