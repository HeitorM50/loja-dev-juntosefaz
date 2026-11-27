import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JuntosSeFazGateway } from '../../src/gateway/juntosefaz';
import {
  GatewayAuthError,
  GatewayIntegrationError,
  GatewayUnavailableError,
  GatewayValidationError,
} from '../../src/gateway/types';

interface CapturedRequest {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

async function startMockGateway(
  handler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: string,
  ) => void,
): Promise<{
  baseUrl: string;
  requests: CapturedRequest[];
  close: () => Promise<void>;
}> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf-8');
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      handler(req, res, body);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function getClosedBaseUrl(): Promise<string> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
  return `http://127.0.0.1:${port}`;
}

describe('GW — Cliente do gateway Juntos Se Faz', () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  it('GW-01 — Criar Pix envia `POST /payments` com valor em reais, `BRL`, `pix`, a referência do pedido e o token Bearer', async () => {
    const mock = await startMockGateway((_req, res) => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'pay_01',
          status: 'pending',
          pix_code: '00020126pixcode',
        }),
      );
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'meu-token-secreto-gw01',
    });

    await gw.createPixPayment({
      amountCents: 3990,
      reference: 'order-abc-123',
      description: 'Checklist da entrevista júnior',
    });

    expect(mock.requests).toHaveLength(1);
    const req = mock.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/payments');
    expect(req.headers.authorization).toBe('Bearer meu-token-secreto-gw01');

    const payload = JSON.parse(req.body);
    expect(payload).toMatchObject({
      amount: 39.9,
      currency: 'BRL',
      method: 'pix',
      reference: 'order-abc-123',
    });
  });

  it('GW-02 — Resposta 201 do gateway devolve o id do pagamento, o status e o código Pix', async () => {
    const mock = await startMockGateway((_req, res) => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'payments_xyz_42',
          status: 'pending',
          pix_code: '00020126580014br.gov.bcb.pix_simulado',
          simulated: true,
        }),
      );
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'token-gw02',
    });

    const result = await gw.createPixPayment({
      amountCents: 2990,
      reference: 'order-2',
    });

    expect(result).toEqual({
      paymentId: 'payments_xyz_42',
      status: 'pending',
      pixCode: '00020126580014br.gov.bcb.pix_simulado',
    });
  });

  it('GW-03 — Gateway respondendo 401 vira erro "credencial do gateway inválida"', async () => {
    const mock = await startMockGateway((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'token-invalido',
    });

    await expect(
      gw.createPixPayment({ amountCents: 1990, reference: 'order-3' }),
    ).rejects.toThrowError(GatewayAuthError);

    await expect(
      gw.createPixPayment({ amountCents: 1990, reference: 'order-3' }),
    ).rejects.toThrow(/credencial do gateway inválida/i);
  });

  it('GW-04 — Gateway respondendo 422 vira erro de validação do gateway', async () => {
    const mock = await startMockGateway((_req, res) => {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_amount' }));
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'token-gw04',
    });

    await expect(
      gw.createPixPayment({ amountCents: 1990, reference: 'order-4' }),
    ).rejects.toThrowError(GatewayValidationError);

    await expect(
      gw.createPixPayment({ amountCents: 1990, reference: 'order-4' }),
    ).rejects.toThrow(/erro de validação do gateway/i);
  });

  it('GW-05 — Gateway respondendo 429 ou 5xx vira erro "gateway indisponível"', async () => {
    let statusToReturn = 429;
    const mock = await startMockGateway((_req, res) => {
      res.writeHead(statusToReturn, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'temporary_failure' }));
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'token-gw05',
    });

    for (const status of [429, 500, 503]) {
      statusToReturn = status;
      await expect(
        gw.createPixPayment({ amountCents: 1990, reference: `order-${status}` }),
      ).rejects.toThrowError(GatewayUnavailableError);

      await expect(
        gw.createPixPayment({ amountCents: 1990, reference: `order-${status}` }),
      ).rejects.toThrow(/gateway indisponível/i);
    }
  });

  it(
    'GW-06 — Gateway que demora mais de 5 segundos vira erro "gateway indisponível"',
    async () => {
      // O servidor falso nunca responde: só o AbortController de 5 s pode abortar a requisição
      const mock = await startMockGateway((_req, _res) => {
        // Mantém a conexão aberta indefinidamente até o encerramento do servidor no afterEach
      });
      closers.push(mock.close);

      const gw = new JuntosSeFazGateway({
        baseUrl: mock.baseUrl,
        token: 'token-gw06',
      });

      const startedAt = Date.now();
      const err = await gw
        .createPixPayment({ amountCents: 1990, reference: 'order-slow' })
        .catch((e: unknown) => e);
      const elapsedMs = Date.now() - startedAt;

      expect(err).toBeInstanceOf(GatewayUnavailableError);
      expect((err as Error).message).toMatch(/gateway indisponível/i);
      expect(elapsedMs).toBeGreaterThanOrEqual(4950);
      expect(elapsedMs).toBeLessThan(6000);
    },
    10000,
  );

  it('GW-07 — Aprovar, recusar e estornar chamam `/payments/:id/approve`, `/decline` e `/refund`', async () => {
    const mock = await startMockGateway((req, res) => {
      const statusMap: Record<string, string> = {
        '/payments/pay_123/approve': 'approved',
        '/payments/pay_123/decline': 'declined',
        '/payments/pay_123/refund': 'refunded',
      };
      const status = statusMap[req.url ?? ''] ?? 'pending';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'pay_123', status }));
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'token-gw07',
    });

    const approved = await gw.approvePayment('pay_123');
    const declined = await gw.declinePayment('pay_123');
    const refunded = await gw.refundPayment('pay_123');

    expect(approved).toEqual({ paymentId: 'pay_123', status: 'approved' });
    expect(declined).toEqual({ paymentId: 'pay_123', status: 'declined' });
    expect(refunded).toEqual({ paymentId: 'pay_123', status: 'refunded' });

    expect(mock.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'POST /payments/pay_123/approve',
      'POST /payments/pay_123/decline',
      'POST /payments/pay_123/refund',
    ]);
  });

  it('GW-08 — O token nunca aparece em mensagens de erro nem em logs', async () => {
    const secretToken = 'jsf_super_secreto_99887766';
    const loggedLines: string[] = [];
    const previousEnvToken = process.env.JSF_API_TOKEN;
    process.env.JSF_API_TOKEN = secretToken;

    const logSpy = vi
      .spyOn(console, 'log')
      .mockImplementation((...args: unknown[]) => {
        loggedLines.push(args.map(String).join(' '));
      });
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation((...args: unknown[]) => {
        loggedLines.push(args.map(String).join(' '));
      });
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation((...args: unknown[]) => {
        loggedLines.push(args.map(String).join(' '));
      });

    try {
      // Gateway falso que ecoa o token no corpo das respostas de erro
      let mode: 'http' | 'hang' = 'http';
      let statusToReturn = 401;
      const mock = await startMockGateway((_req, res) => {
        if (mode === 'hang') return;
        res.writeHead(statusToReturn, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: `Token rejeitado: Bearer ${secretToken} (${secretToken})`,
          }),
        );
      });
      closers.push(mock.close);

      // Usa o logger padrão (mesma configuração do server.ts, sem injetar secrets manualmente)
      const gw = new JuntosSeFazGateway({
        baseUrl: mock.baseUrl,
        token: secretToken,
        timeoutMs: 100,
      });

      const assertCleanError = (err: unknown) => {
        expect(err).toBeInstanceOf(Error);
        const errorObj = err as Error & { cause?: unknown };
        expect(errorObj.message).not.toContain(secretToken);
        expect(String(errorObj.cause ?? '')).not.toContain(secretToken);
        expect(JSON.stringify(errorObj)).not.toContain(secretToken);
      };

      // 401, 422, 500
      for (const status of [401, 422, 500]) {
        statusToReturn = status;
        const promise = gw.createPixPayment({
          amountCents: 1990,
          reference: `order-${status}`,
        });
        await expect(promise).rejects.toBeInstanceOf(Error);
        assertCleanError(await promise.catch((e: unknown) => e));
      }

      // Timeout
      mode = 'hang';
      const timeoutPromise = gw.createPixPayment({
        amountCents: 1990,
        reference: 'order-timeout',
      });
      await expect(timeoutPromise).rejects.toBeInstanceOf(GatewayUnavailableError);
      assertCleanError(await timeoutPromise.catch((e: unknown) => e));

      // Conexão recusada
      const closedUrl = await getClosedBaseUrl();
      const gwRefused = new JuntosSeFazGateway({
        baseUrl: closedUrl,
        token: secretToken,
      });
      const refusedPromise = gwRefused.createPixPayment({
        amountCents: 1990,
        reference: 'order-refused',
      });
      await expect(refusedPromise).rejects.toBeInstanceOf(GatewayUnavailableError);
      assertCleanError(await refusedPromise.catch((e: unknown) => e));

      // Confere que o próprio gateway emitiu logs e nenhum deles vazou o token
      expect(loggedLines.length).toBeGreaterThanOrEqual(5);
      for (const line of loggedLines) {
        expect(line).not.toContain(secretToken);
      }
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
      if (previousEnvToken === undefined) {
        delete process.env.JSF_API_TOKEN;
      } else {
        process.env.JSF_API_TOKEN = previousEnvToken;
      }
    }
  });

  it.skipIf(!process.env.JSF_API_TOKEN)(
    'GW-09 — Com o token real, criar um Pix na Juntos Se Faz staging devolve um `pix_code` (só roda se houver token)',
    async () => {
      const gw = new JuntosSeFazGateway({
        baseUrl:
          process.env.JSF_API_URL ??
          'https://www.juntosefaz.com.br/gateway/api/v1',
        token: process.env.JSF_API_TOKEN!,
      });

      const result = await gw.createPixPayment({
        amountCents: 2990,
        reference: `e2e-test-${Date.now()}`,
        description: 'Teste e2e Loja Dev',
      });

      expect(result.paymentId).toBeTruthy();
      expect(result.pixCode).toBeTruthy();
      expect(typeof result.pixCode).toBe('string');
    },
    15000,
  );

  it('GW-10 — Gateway que responde sucesso sem `id` ou sem `pix_code`, com JSON quebrado, ou que recusa a conexão vira erro "gateway indisponível"', async () => {
    let bodyToReturn = JSON.stringify({ status: 'pending', pix_code: 'abc' });
    const mock = await startMockGateway((_req, res) => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(bodyToReturn);
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'token-gw10',
    });

    // Sem id
    bodyToReturn = JSON.stringify({ status: 'pending', pix_code: '000201pix' });
    await expect(
      gw.createPixPayment({ amountCents: 1990, reference: 'no-id' }),
    ).rejects.toThrowError(GatewayUnavailableError);

    // Sem pix_code
    bodyToReturn = JSON.stringify({ id: 'pay_1', status: 'pending' });
    await expect(
      gw.createPixPayment({ amountCents: 1990, reference: 'no-pix' }),
    ).rejects.toThrowError(GatewayUnavailableError);

    // JSON quebrado
    bodyToReturn = '{json-quebrado';
    await expect(
      gw.createPixPayment({ amountCents: 1990, reference: 'bad-json' }),
    ).rejects.toThrowError(GatewayUnavailableError);

    // Conexão recusada
    const closedUrl = await getClosedBaseUrl();
    const gwClosed = new JuntosSeFazGateway({
      baseUrl: closedUrl,
      token: 'token-gw10',
    });
    await expect(
      gwClosed.createPixPayment({ amountCents: 1990, reference: 'refused' }),
    ).rejects.toThrowError(GatewayUnavailableError);
    await expect(
      gwClosed.createPixPayment({ amountCents: 1990, reference: 'refused' }),
    ).rejects.toThrow(/gateway indisponível/i);
  });

  it('GW-11 — Gateway respondendo 400, 403 ou 404 vira "erro de integração" (não adianta tentar de novo) e fica registrado no log sem o token', async () => {
    const secretToken = 'jsf_token_gw11_sigiloso';
    const loggedLines: string[] = [];
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation((...args: unknown[]) => {
        loggedLines.push(args.map(String).join(' '));
      });

    try {
      let statusToReturn = 400;
      const mock = await startMockGateway((_req, res) => {
        res.writeHead(statusToReturn, { 'Content-Type': 'application/json' });
        // Devolve o token puro (sem prefixo "Bearer") para garantir que o mascaramento do gateway atue
        res.end(
          JSON.stringify({
            error: `falha cliente com credencial ${secretToken}`,
          }),
        );
      });
      closers.push(mock.close);

      const gw = new JuntosSeFazGateway({
        baseUrl: mock.baseUrl,
        token: secretToken,
      });

      for (const status of [400, 403, 404]) {
        statusToReturn = status;
        const promise = gw.createPixPayment({
          amountCents: 1990,
          reference: `order-${status}`,
        });
        await expect(promise).rejects.toBeInstanceOf(GatewayIntegrationError);
        await expect(promise).rejects.toThrow(/erro de integração/i);

        const matchingLine = loggedLines.find((line) =>
          line.includes(`"status":${status}`),
        );
        expect(matchingLine, `log deveria conter status ${status}`).toBeDefined();
      }

      expect(loggedLines.length).toBeGreaterThanOrEqual(3);
      for (const line of loggedLines) {
        expect(line).not.toContain(secretToken);
      }
    } finally {
      warnSpy.mockRestore();
    }
  });
});
