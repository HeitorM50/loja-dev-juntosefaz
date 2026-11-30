import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { maskSecrets } from '../src/logger';

interface CheckRow {
  verification: string;
  expected: string;
  obtained: string;
  ok: boolean;
}

interface HttpCallResult {
  status: number;
  rawBody: string;
  json: Record<string, unknown> | null;
  elapsedMs: number;
}

const DEFAULT_BASE_URL = 'https://www.juntosefaz.com.br/gateway/api/v1';
const OUTPUT_PATH = path.resolve(process.cwd(), 'docs/gateway-validacao.md');
const REQUEST_TIMEOUT_MS = 10000;
const RATE_LIMIT_PAUSE_MS = 350;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function callGateway(options: {
  baseUrl: string;
  endpoint: string;
  method: 'GET' | 'POST';
  token: string;
  secretToMask: string;
  rawBody?: string;
}): Promise<HttpCallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const startedAt = performance.now();

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.token}`,
    };
    if (options.rawBody !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(`${options.baseUrl}${options.endpoint}`, {
      method: options.method,
      headers,
      body: options.rawBody,
      signal: controller.signal,
    });

    const rawText = await response.text();
    const safeBody = maskSecrets(rawText, [options.secretToMask]);
    const elapsedMs = performance.now() - startedAt;

    return {
      status: response.status,
      rawBody: safeBody,
      json: parseJsonObject(safeBody),
      elapsedMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

function buildReport(options: {
  executedAt: string;
  baseUrl: string;
  rows: CheckRow[];
  avgMs: number;
  minMs: number;
  maxMs: number;
  totalCalls: number;
}): string {
  const passed = options.rows.filter((r) => r.ok).length;
  const total = options.rows.length;

  const tableLines = [
    '| Verificação | Esperado | Obtido | ✓/✗ |',
    '| --- | --- | --- | :---: |',
    ...options.rows.map(
      (row) =>
        `| ${escapeCell(row.verification)} | ${escapeCell(row.expected)} | ${escapeCell(row.obtained)} | ${row.ok ? '✓' : '✗'} |`,
    ),
  ];

  return [
    '# Validação do gateway Juntos Se Faz',
    '',
    `- **Data:** ${options.executedAt}`,
    `- **Base URL:** \`${options.baseUrl}\``,
    '- **Ambiente:** staging (sem dinheiro real)',
    `- **Resultado:** ${passed}/${total} verificações aprovadas (${options.totalCalls} chamadas, média de ${Math.round(options.avgMs)} ms, mín. ${Math.round(options.minMs)} ms, máx. ${Math.round(options.maxMs)} ms)`,
    '',
    '## Resultados das verificações',
    '',
    ...tableLines,
    '',
    '## Limitações do staging e como contornamos',
    '',
    '| Limitação observada no staging | Como a Loja Dev contorna |',
    '| --- | --- |',
    '| **Sem persistência (amnésia):** `GET /payments/:id` devolve `pending` mesmo logo após aprovar o pagamento. | O **PostgreSQL é a fonte da verdade** do status dos pedidos; o gateway é chamado para executar ações, não para consultar estado. |',
    '| **Aceita qualquer transição:** estornar um pagamento recusado responde `200` com `refunded`. | A **máquina de estados é nossa** (`src/domain/payment-status.ts` + `transicionarPedido()`), recusando transições proibidas com `409 INVALID_TRANSITION`. |',
    '| **Pix não pagável:** o `pix_code` retornado é simulado e não liquida dinheiro real. | O **simulador de pagamento** (`POST /api/orders/:id/simular-pagamento`) permite aprovar ou recusar compras no ambiente de testes. |',
    '| **Sem webhooks reais:** o staging não envia notificações HTTP de mudança de status para a loja. | O simulador envia um **webhook assinado (HMAC-SHA256)** para o receptor real `POST /webhooks/juntosefaz`, com verificação em tempo constante e idempotência por `event_id`. |',
    '| **Rate limit de 120 req/min:** excesso de chamadas retorna `429`. | O cliente aplica **nova tentativa segura (D34)** apenas na criação do Pix e somente em `429` (respeitando `Retry-After` em segundos ou data HTTP, até 2 s) e falha de conexão ou de DNS antes do envio (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`), no máximo 2 vezes esperando 300 ms e depois 900 ms. |',
    '',
    '---',
    '',
    '> Gerado automaticamente por `scripts/validar-gateway.ts` (lê `JSF_API_TOKEN` apenas do ambiente e nunca registra o token).',
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const token = process.env.JSF_API_TOKEN?.trim() ?? '';
  if (!token) {
    console.error(
      'Erro: defina JSF_API_TOKEN no ambiente antes de executar a validação.',
    );
    process.exit(1);
  }

  const baseUrl = (process.env.JSF_API_URL?.trim() || DEFAULT_BASE_URL).replace(
    /\/+$/,
    '',
  );

  const latencies: number[] = [];
  const rows: CheckRow[] = [];

  const runCall = async (
    endpoint: string,
    method: 'GET' | 'POST',
    opts?: { rawBody?: string; overrideToken?: string },
  ): Promise<HttpCallResult> => {
    if (latencies.length > 0) {
      await sleep(RATE_LIMIT_PAUSE_MS);
    }
    const result = await callGateway({
      baseUrl,
      endpoint,
      method,
      token: opts?.overrideToken ?? token,
      secretToMask: token,
      rawBody: opts?.rawBody,
    });
    latencies.push(result.elapsedMs);
    return result;
  };

  const runId = Date.now();

  // 1. GET /health
  const health = await runCall('/health', 'GET');
  rows.push({
    verification: '`GET /health`',
    expected: '200',
    obtained: `${health.status} (${Math.round(health.elapsedMs)} ms)`,
    ok: health.status === 200,
  });

  // 2. POST /payments pix -> 201, id, pix_code e status pending
  const createPix = await runCall('/payments', 'POST', {
    rawBody: JSON.stringify({
      amount: 39.9,
      currency: 'BRL',
      method: 'pix',
      reference: `validacao-pix-${runId}`,
      description: 'Validacao staging Loja Dev',
    }),
  });
  const paymentId = asString(createPix.json?.id);
  const pixCode = asString(createPix.json?.pix_code);
  const createdStatus = asString(createPix.json?.status);
  rows.push({
    verification: '`POST /payments` (Pix)',
    expected: '201 com `id`, `pix_code` e `status: "pending"`',
    obtained: `${createPix.status}, id=${paymentId ? 'presente' : 'ausente'}, pix_code=${pixCode ? 'presente' : 'ausente'}, status="${createdStatus || 'ausente'}"`,
    ok:
      createPix.status === 201 &&
      Boolean(paymentId) &&
      Boolean(pixCode) &&
      createdStatus === 'pending',
  });

  const targetId = paymentId || `payments_validacao_${runId}`;

  // 3. POST /payments com status: "approved" na criação
  const createApproved = await runCall('/payments', 'POST', {
    rawBody: JSON.stringify({
      amount: 19.9,
      currency: 'BRL',
      method: 'pix',
      status: 'approved',
      reference: `validacao-approved-${runId}`,
    }),
  });
  const approvedOnCreateStatus = asString(createApproved.json?.status);
  rows.push({
    verification: '`POST /payments` com `status: "approved"` na criação',
    expected: '201 com `status: "approved"`',
    obtained: `${createApproved.status}, status="${approvedOnCreateStatus || 'ausente'}"`,
    ok: createApproved.status === 201 && approvedOnCreateStatus === 'approved',
  });

  // 4. POST /payments/:id/approve
  const approve = await runCall(
    `/payments/${encodeURIComponent(targetId)}/approve`,
    'POST',
  );
  const approveStatus = asString(approve.json?.status);
  rows.push({
    verification: '`POST /payments/:id/approve`',
    expected: '200 com `status: "approved"`',
    obtained: `${approve.status}, status="${approveStatus || 'ausente'}"`,
    ok: approve.status === 200 && approveStatus === 'approved',
  });

  // 5. Amnésia: GET /payments/:id do pagamento recém-aprovado volta pending
  const getAfterApprove = await runCall(
    `/payments/${encodeURIComponent(targetId)}`,
    'GET',
  );
  const persistedStatus = asString(getAfterApprove.json?.status);
  rows.push({
    verification: 'Amnésia (`GET /payments/:id` após aprovação)',
    expected: '200 com `status: "pending"` (sem persistência)',
    obtained: `${getAfterApprove.status}, status="${persistedStatus || 'ausente'}"`,
    ok: getAfterApprove.status === 200 && persistedStatus === 'pending',
  });

  // 6. POST /payments/:id/decline
  const decline = await runCall(
    `/payments/${encodeURIComponent(targetId)}/decline`,
    'POST',
  );
  const declineStatus = asString(decline.json?.status);
  rows.push({
    verification: '`POST /payments/:id/decline`',
    expected: '200 com `status: "declined"`',
    obtained: `${decline.status}, status="${declineStatus || 'ausente'}"`,
    ok: decline.status === 200 && declineStatus === 'declined',
  });

  // 7. POST /payments/:id/refund (e sem validação de transição: estornar pagamento recusado)
  const refund = await runCall(
    `/payments/${encodeURIComponent(targetId)}/refund`,
    'POST',
  );
  const refundStatus = asString(refund.json?.status);
  rows.push({
    verification: '`POST /payments/:id/refund`',
    expected: '200 com `status: "refunded"`',
    obtained: `${refund.status}, status="${refundStatus || 'ausente'}"`,
    ok: refund.status === 200 && refundStatus === 'refunded',
  });
  rows.push({
    verification: 'Sem validação de transição (estornar pagamento recusado)',
    expected: '200 com `status: "refunded"`',
    obtained: `${refund.status}, status="${refundStatus || 'ausente'}"`,
    ok: refund.status === 200 && refundStatus === 'refunded',
  });

  // 8. POST /payments/:id/cancel
  const cancel = await runCall(
    `/payments/${encodeURIComponent(targetId)}/cancel`,
    'POST',
  );
  const cancelStatus = asString(cancel.json?.status);
  rows.push({
    verification: '`POST /payments/:id/cancel`',
    expected: '200 com `status: "cancelled"`',
    obtained: `${cancel.status}, status="${cancelStatus || 'ausente'}"`,
    ok: cancel.status === 200 && cancelStatus === 'cancelled',
  });

  // 9. amount: 0 -> 422 invalid_amount
  const invalidAmount = await runCall('/payments', 'POST', {
    rawBody: JSON.stringify({
      amount: 0,
      currency: 'BRL',
      method: 'pix',
      reference: `validacao-zero-${runId}`,
    }),
  });
  const invalidAmountError = asString(invalidAmount.json?.error);
  rows.push({
    verification: '`POST /payments` com `amount: 0`',
    expected: '422 com `error: "invalid_amount"`',
    obtained: `${invalidAmount.status}, error="${invalidAmountError || invalidAmount.rawBody.slice(0, 60)}"`,
    ok: invalidAmount.status === 422 && invalidAmountError === 'invalid_amount',
  });

  // 10. Token inválido -> 401
  const invalidToken = await runCall('/payments', 'POST', {
    overrideToken: 'token-invalido-para-validacao',
    rawBody: JSON.stringify({
      amount: 10,
      currency: 'BRL',
      method: 'pix',
    }),
  });
  rows.push({
    verification: 'Token inválido (`Authorization` com credencial incorreta)',
    expected: '401',
    obtained: `${invalidToken.status}`,
    ok: invalidToken.status === 401,
  });

  // 11. Rota inexistente -> 404
  const notFound = await runCall('/rota-inexistente-validacao', 'GET');
  rows.push({
    verification: 'Rota inexistente (`GET /rota-inexistente-validacao`)',
    expected: '404',
    obtained: `${notFound.status}`,
    ok: notFound.status === 404,
  });

  // 12. JSON malformado -> 400
  const malformedJson = await runCall('/payments', 'POST', {
    rawBody: '{json-malformado',
  });
  rows.push({
    verification: 'JSON malformado (`POST /payments`)',
    expected: '400',
    obtained: `${malformedJson.status}`,
    ok: malformedJson.status === 400,
  });

  // 13. Tempo de resposta médio
  const sumMs = latencies.reduce((acc, ms) => acc + ms, 0);
  const avgMs = latencies.length > 0 ? sumMs / latencies.length : 0;
  const minMs = latencies.length > 0 ? Math.min(...latencies) : 0;
  const maxMs = latencies.length > 0 ? Math.max(...latencies) : 0;
  rows.push({
    verification: 'Tempo de resposta médio',
    expected: '< 5000 ms (limite do cliente)',
    obtained: `${Math.round(avgMs)} ms (mín. ${Math.round(minMs)} ms, máx. ${Math.round(maxMs)} ms em ${latencies.length} chamadas)`,
    ok: avgMs > 0 && avgMs < 5000,
  });

  const executedAt = new Date().toISOString();
  const report = maskSecrets(
    buildReport({
      executedAt,
      baseUrl,
      rows,
      avgMs,
      minMs,
      maxMs,
      totalCalls: latencies.length,
    }),
    [token],
  );

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, report, 'utf-8');

  const failedRows = rows.filter((r) => !r.ok);
  console.log(
    `Relatório gerado em ${path.relative(process.cwd(), OUTPUT_PATH)}: ${rows.length - failedRows.length}/${rows.length} verificações OK (média ${Math.round(avgMs)} ms).`,
  );

  if (failedRows.length > 0) {
    console.error(
      `Verificações com divergência: ${failedRows.map((r) => r.verification).join(', ')}`,
    );
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  const token = process.env.JSF_API_TOKEN?.trim() ?? '';
  const message = err instanceof Error ? err.message : String(err);
  console.error(
    'Falha ao executar validação do gateway:',
    maskSecrets(message, token ? [token] : []),
  );
  process.exit(1);
});
