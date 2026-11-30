import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RETRY_DELAYS_MS,
  JuntosSeFazGateway,
} from '../../src/gateway/juntosefaz';
import { FakeGateway } from '../../src/gateway/fake';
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
      retryDelaysMs: [0, 0],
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
        retryDelaysMs: [0, 0],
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
      retryDelaysMs: [0, 0],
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

  it(
    'GW-12 — Criar Pix tenta de novo (até 2 novas tentativas, esperando 300 ms e depois 900 ms) só quando é certo que o gateway não processou: falha de conexão ou de DNS antes do envio, ou 429 (respeitando o `Retry-After`, em segundos ou em data, com teto de 2 s); a nova tentativa usa a mesma referência do pedido',
    async () => {
      const secretToken = 'jsf_token_gw12_secreto';

      // 1) Esperas padrão 300 ms e 900 ms quando o gateway é criado sem retryDelaysMs
      {
        expect(DEFAULT_RETRY_DELAYS_MS).toEqual([300, 900]);

        const recordedDelays: number[] = [];
        const mock = await startMockGateway((_req, res) => {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'too_many_requests' }));
        });
        closers.push(mock.close);

        const gw = new JuntosSeFazGateway({
          baseUrl: mock.baseUrl,
          token: secretToken,
          sleepFn: async (ms) => {
            recordedDelays.push(ms);
          },
        });

        await expect(
          gw.createPixPayment({
            amountCents: 1990,
            reference: 'order-default-delays',
          }),
        ).rejects.toThrowError(GatewayUnavailableError);

        expect(mock.requests).toHaveLength(3);
        expect(recordedDelays).toEqual([300, 900]);
      }

      // 2) Limite de 2 novas tentativas mesmo quando 5 esperas são passadas (exatamente 3 chamadas)
      {
        const mock = await startMockGateway((_req, res) => {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'too_many_requests' }));
        });
        closers.push(mock.close);

        const gw = new JuntosSeFazGateway({
          baseUrl: mock.baseUrl,
          token: secretToken,
          retryDelaysMs: [0, 0, 0, 0, 0],
        });

        await expect(
          gw.createPixPayment({
            amountCents: 1990,
            reference: 'order-max-retries',
          }),
        ).rejects.toThrowError(GatewayUnavailableError);

        expect(mock.requests).toHaveLength(3);
      }

      // 3) 429 seguido de 201: sai na 2ª chamada mantendo a mesma reference e logando warn mascarado
      {
        const warnCalls: Array<{ message: string; meta: unknown }> = [];
        let calls = 0;
        const mock = await startMockGateway((_req, res) => {
          calls += 1;
          if (calls === 1) {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `rate_limit ${secretToken}` }));
            return;
          }
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'pay_retry_429',
              status: 'pending',
              pix_code: '000201pix429',
            }),
          );
        });
        closers.push(mock.close);

        const gw = new JuntosSeFazGateway({
          baseUrl: mock.baseUrl,
          token: secretToken,
          retryDelaysMs: [0, 0],
          logger: {
            info: () => {},
            warn: (message, meta) => warnCalls.push({ message, meta }),
            error: () => {},
          },
        });

        const result = await gw.createPixPayment({
          amountCents: 3990,
          reference: 'order-retry-429',
        });

        expect(result).toEqual({
          paymentId: 'pay_retry_429',
          status: 'pending',
          pixCode: '000201pix429',
        });
        expect(mock.requests).toHaveLength(2);
        expect(JSON.parse(mock.requests[0].body).reference).toBe('order-retry-429');
        expect(JSON.parse(mock.requests[1].body).reference).toBe('order-retry-429');

        const retryWarn = warnCalls.find((w) =>
          JSON.stringify(w).includes('"attempt":1'),
        );
        expect(retryWarn).toBeDefined();
        expect(JSON.stringify(retryWarn)).toMatch(/429/);
        for (const call of warnCalls) {
          expect(JSON.stringify(call)).not.toContain(secretToken);
        }
      }

      // 4) Retry-After em segundos (1 s respeitado; 5 s limitado ao teto de 2 s; inválido usa espera padrão)
      {
        for (const scenario of [
          { header: '1', expectedDelayMs: 1000 },
          { header: '5', expectedDelayMs: 2000 },
          { header: 'valor-invalido', expectedDelayMs: 300 },
        ]) {
          let calls = 0;
          const recordedDelays: number[] = [];
          const mock = await startMockGateway((_req, res) => {
            calls += 1;
            if (calls === 1) {
              res.writeHead(429, {
                'Content-Type': 'application/json',
                'Retry-After': scenario.header,
              });
              res.end(JSON.stringify({ error: 'rate_limit' }));
              return;
            }
            res.writeHead(201, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                id: 'pay_retry_after_sec',
                status: 'pending',
                pix_code: '000201pixsec',
              }),
            );
          });
          closers.push(mock.close);

          const gw = new JuntosSeFazGateway({
            baseUrl: mock.baseUrl,
            token: secretToken,
            retryDelaysMs: [300, 900],
            sleepFn: async (ms) => {
              recordedDelays.push(ms);
            },
          });

          const result = await gw.createPixPayment({
            amountCents: 2990,
            reference: 'order-retry-after-sec',
          });

          expect(result.paymentId).toBe('pay_retry_after_sec');
          expect(recordedDelays).toEqual([scenario.expectedDelayMs]);
        }
      }

      // 5) Retry-After em data HTTP (RFC 7231): ~1 s no futuro espera ~1 s; no passado espera 0; muito no futuro respeita teto de 2 s
      {
        // Alinha ao início do próximo segundo para evitar truncamento de ms do formato HTTP-date
        const msUntilNextSec = 1000 - (Date.now() % 1000) + 15;
        await new Promise<void>((resolve) => setTimeout(resolve, msUntilNextSec));

        // 5a) Data a 1 s no futuro -> espera ~1 s (usando sleep real)
        let callsFuture = 0;
        const mockFuture = await startMockGateway((_req, res) => {
          callsFuture += 1;
          if (callsFuture === 1) {
            const futureHttpDate = new Date(Date.now() + 1000).toUTCString();
            res.writeHead(429, {
              'Content-Type': 'application/json',
              'Retry-After': futureHttpDate,
            });
            res.end(JSON.stringify({ error: 'rate_limit' }));
            return;
          }
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'pay_retry_date_future',
              status: 'pending',
              pix_code: '000201pixdate1',
            }),
          );
        });
        closers.push(mockFuture.close);

        const gwFuture = new JuntosSeFazGateway({
          baseUrl: mockFuture.baseUrl,
          token: secretToken,
          retryDelaysMs: [0, 0],
        });

        const startedFuture = Date.now();
        const resFuture = await gwFuture.createPixPayment({
          amountCents: 2990,
          reference: 'order-retry-date-future',
        });
        const elapsedFutureMs = Date.now() - startedFuture;

        expect(resFuture.paymentId).toBe('pay_retry_date_future');
        expect(mockFuture.requests).toHaveLength(2);
        expect(elapsedFutureMs).toBeGreaterThanOrEqual(800);
        expect(elapsedFutureMs).toBeLessThan(1600);

        // 5b) Data no passado -> espera 0 (mesmo com retryDelaysMs alto)
        let callsPast = 0;
        const mockPast = await startMockGateway((_req, res) => {
          callsPast += 1;
          if (callsPast === 1) {
            const pastHttpDate = new Date(Date.now() - 60_000).toUTCString();
            res.writeHead(429, {
              'Content-Type': 'application/json',
              'Retry-After': pastHttpDate,
            });
            res.end(JSON.stringify({ error: 'rate_limit' }));
            return;
          }
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'pay_retry_date_past',
              status: 'pending',
              pix_code: '000201pixdate2',
            }),
          );
        });
        closers.push(mockPast.close);

        const gwPast = new JuntosSeFazGateway({
          baseUrl: mockPast.baseUrl,
          token: secretToken,
          retryDelaysMs: [1000, 1000],
        });

        const startedPast = Date.now();
        const resPast = await gwPast.createPixPayment({
          amountCents: 2990,
          reference: 'order-retry-date-past',
        });
        const elapsedPastMs = Date.now() - startedPast;

        expect(resPast.paymentId).toBe('pay_retry_date_past');
        expect(mockPast.requests).toHaveLength(2);
        expect(elapsedPastMs).toBeLessThan(300);

        // 5c) Data distante no futuro -> teto de 2 s
        let callsCap = 0;
        const recordedCapDelays: number[] = [];
        const mockCap = await startMockGateway((_req, res) => {
          callsCap += 1;
          if (callsCap === 1) {
            const farFutureDate = new Date(Date.now() + 60_000).toUTCString();
            res.writeHead(429, {
              'Content-Type': 'application/json',
              'Retry-After': farFutureDate,
            });
            res.end(JSON.stringify({ error: 'rate_limit' }));
            return;
          }
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'pay_retry_date_cap',
              status: 'pending',
              pix_code: '000201pixdate3',
            }),
          );
        });
        closers.push(mockCap.close);

        const gwCap = new JuntosSeFazGateway({
          baseUrl: mockCap.baseUrl,
          token: secretToken,
          retryDelaysMs: [0, 0],
          sleepFn: async (ms) => {
            recordedCapDelays.push(ms);
          },
        });

        const resCap = await gwCap.createPixPayment({
          amountCents: 2990,
          reference: 'order-retry-date-cap',
        });
        expect(resCap.paymentId).toBe('pay_retry_date_cap');
        expect(recordedCapDelays).toEqual([2000]);
      }

      // 6) Conexão recusada (ECONNREFUSED) na 1ª tentativa e servidor disponível na 2ª
      {
        const closedUrl = await getClosedBaseUrl();
        const port = Number(new URL(closedUrl).port);
        let serverStarted = false;
        const lateRequests: CapturedRequest[] = [];
        const lateServer = http.createServer((req, res) => {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer) => chunks.push(chunk));
          req.on('end', () => {
            lateRequests.push({
              method: req.method,
              url: req.url,
              headers: req.headers,
              body: Buffer.concat(chunks).toString('utf-8'),
            });
            res.writeHead(201, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                id: 'pay_retry_refused',
                status: 'pending',
                pix_code: '000201pixrefused',
              }),
            );
          });
        });

        closers.push(
          () =>
            new Promise<void>((resolve) => {
              if (!lateServer.listening) {
                resolve();
                return;
              }
              lateServer.closeAllConnections();
              lateServer.close(() => resolve());
            }),
        );

        const warnCalls: Array<{ message: string; meta: unknown }> = [];
        const gw = new JuntosSeFazGateway({
          baseUrl: closedUrl,
          token: secretToken,
          retryDelaysMs: [150, 300],
          logger: {
            info: () => {},
            warn: (message, meta) => {
              warnCalls.push({ message, meta });
              if (!serverStarted) {
                serverStarted = true;
                lateServer.listen(port, '127.0.0.1');
              }
            },
            error: () => {},
          },
        });

        const result = await gw.createPixPayment({
          amountCents: 1990,
          reference: 'order-retry-refused',
        });

        expect(result.paymentId).toBe('pay_retry_refused');
        expect(lateRequests).toHaveLength(1);
        expect(JSON.parse(lateRequests[0].body).reference).toBe(
          'order-retry-refused',
        );
        expect(
          warnCalls.some((w) => JSON.stringify(w).includes('ECONNREFUSED')),
        ).toBe(true);
      }

      // 7) Erro de DNS (ENOTFOUND / EAI_AGAIN): tenta de novo até 2 vezes e desiste com GatewayUnavailableError
      for (const dnsCode of ['ENOTFOUND', 'EAI_AGAIN'] as const) {
        const dnsErr = Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error(`getaddrinfo ${dnsCode}`), {
            code: dnsCode,
          }),
        });
        const fetchSpy = vi
          .spyOn(globalThis, 'fetch')
          .mockRejectedValue(dnsErr);

        try {
          const gw = new JuntosSeFazGateway({
            baseUrl: 'http://gateway.invalid',
            token: secretToken,
            retryDelaysMs: [0, 0],
          });

          await expect(
            gw.createPixPayment({
              amountCents: 1990,
              reference: `order-${dnsCode}`,
            }),
          ).rejects.toThrowError(GatewayUnavailableError);

          expect(fetchSpy).toHaveBeenCalledTimes(3);
        } finally {
          fetchSpy.mockRestore();
        }
      }
    },
    15000,
  );

  it('GW-13 — Qualquer resposta 5xx (inclusive 503), timeout ou conexão cortada no meio: criar Pix não tenta de novo, porque o pagamento pode ter sido criado (evita cobrança duplicada)', async () => {
    // 500, 502, 503 e 504: exatamente 1 requisição cada
    for (const status of [500, 502, 503, 504]) {
      const mock = await startMockGateway((_req, res) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `http_${status}` }));
      });
      closers.push(mock.close);

      const gw = new JuntosSeFazGateway({
        baseUrl: mock.baseUrl,
        token: 'token-gw13',
        retryDelaysMs: [0, 0],
      });

      await expect(
        gw.createPixPayment({
          amountCents: 2990,
          reference: `order-no-retry-${status}`,
        }),
      ).rejects.toThrowError(GatewayUnavailableError);

      expect(
        mock.requests,
        `status ${status} não pode repetir`,
      ).toHaveLength(1);
    }

    // Timeout (AbortError): exatamente 1 requisição
    const hangingMock = await startMockGateway((_req, _res) => {
      // Não responde para disparar o AbortController
    });
    closers.push(hangingMock.close);

    const gwTimeout = new JuntosSeFazGateway({
      baseUrl: hangingMock.baseUrl,
      token: 'token-gw13',
      timeoutMs: 100,
      retryDelaysMs: [0, 0],
    });

    await expect(
      gwTimeout.createPixPayment({
        amountCents: 2990,
        reference: 'order-no-retry-timeout',
      }),
    ).rejects.toThrowError(GatewayUnavailableError);

    expect(hangingMock.requests).toHaveLength(1);

    // Conexão cortada no meio (socket encerrado depois de receber a requisição): exatamente 1 requisição
    const droppedMock = await startMockGateway((req) => {
      req.socket.destroy();
    });
    closers.push(droppedMock.close);

    const gwDropped = new JuntosSeFazGateway({
      baseUrl: droppedMock.baseUrl,
      token: 'token-gw13',
      retryDelaysMs: [0, 0],
    });

    await expect(
      gwDropped.createPixPayment({
        amountCents: 2990,
        reference: 'order-no-retry-dropped',
      }),
    ).rejects.toThrowError(GatewayUnavailableError);

    expect(droppedMock.requests).toHaveLength(1);
  });

  it('GW-14 — Estorno, aprovação, recusa e cancelamento num pagamento existente nunca são repetidos automaticamente', async () => {
    // Estorno, aprovação, recusa, cancelamento e expiração com 503 ou 429 recebem exatamente 1 requisição cada
    for (const status of [503, 429] as const) {
      for (const action of [
        'refund',
        'approve',
        'decline',
        'cancel',
        'expire',
      ] as const) {
        const mock = await startMockGateway((_req, res) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `http_${status}` }));
        });
        closers.push(mock.close);

        const gw = new JuntosSeFazGateway({
          baseUrl: mock.baseUrl,
          token: 'token-gw14',
          retryDelaysMs: [0, 0],
        });

        const call =
          action === 'refund'
            ? gw.refundPayment(`pay_gw14_${status}`)
            : action === 'approve'
              ? gw.approvePayment(`pay_gw14_${status}`)
              : action === 'decline'
                ? gw.declinePayment(`pay_gw14_${status}`)
                : action === 'cancel'
                  ? gw.cancelPayment(`pay_gw14_${status}`)
                  : gw.expirePayment(`pay_gw14_${status}`);

        await expect(call).rejects.toThrowError(GatewayUnavailableError);
        expect(
          mock.requests,
          `${action} com ${status} deve fazer 1 requisição só`,
        ).toHaveLength(1);
        expect(mock.requests[0].method).toBe('POST');
        expect(mock.requests[0].url).toBe(
          `/payments/pay_gw14_${status}/${action}`,
        );
      }
    }

    // Cancelamento com 200 chama POST /payments/:id/cancel e devolve o status
    {
      const mock = await startMockGateway((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'pay_gw14_ok', status: 'cancelled' }));
      });
      closers.push(mock.close);

      const gw = new JuntosSeFazGateway({
        baseUrl: mock.baseUrl,
        token: 'token-gw14',
      });

      const res = await gw.cancelPayment('pay_gw14_ok');
      expect(res).toEqual({ paymentId: 'pay_gw14_ok', status: 'cancelled' });
      expect(mock.requests).toHaveLength(1);
      expect(`${mock.requests[0].method} ${mock.requests[0].url}`).toBe(
        'POST /payments/pay_gw14_ok/cancel',
      );
    }

    // Expiração com 200 chama POST /payments/:id/expire e devolve o status
    {
      const mock = await startMockGateway((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'pay_gw14_expire_ok', status: 'expired' }));
      });
      closers.push(mock.close);

      const gw = new JuntosSeFazGateway({
        baseUrl: mock.baseUrl,
        token: 'token-gw14',
      });

      const res = await gw.expirePayment('pay_gw14_expire_ok');
      expect(res).toEqual({ paymentId: 'pay_gw14_expire_ok', status: 'expired' });
      expect(mock.requests).toHaveLength(1);
      expect(`${mock.requests[0].method} ${mock.requests[0].url}`).toBe(
        'POST /payments/pay_gw14_expire_ok/expire',
      );
    }

    // Estorno, cancelamento e expiração com conexão recusada também não repetem
    for (const action of ['refund', 'cancel', 'expire'] as const) {
      const warnCalls: unknown[] = [];
      const closedUrl = await getClosedBaseUrl();
      const gw = new JuntosSeFazGateway({
        baseUrl: closedUrl,
        token: 'token-gw14',
        retryDelaysMs: [0, 0],
        logger: {
          info: () => {},
          warn: (msg, meta) => warnCalls.push({ msg, meta }),
          error: () => {},
        },
      });

      const call =
        action === 'refund'
          ? gw.refundPayment('pay_gw14_refused')
          : action === 'cancel'
            ? gw.cancelPayment('pay_gw14_refused')
            : gw.expirePayment('pay_gw14_refused');
      await expect(call).rejects.toThrowError(GatewayUnavailableError);
      expect(warnCalls).toHaveLength(0);
    }
  });

  it('GW-15 — Criar Pix envia o nome e o e-mail do pagador para a Juntos Se Faz', async () => {
    const mock = await startMockGateway((_req, res) => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'pay_gw15',
          status: 'pending',
          pix_code: '00020126pix_gw15',
        }),
      );
    });
    closers.push(mock.close);

    const gw = new JuntosSeFazGateway({
      baseUrl: mock.baseUrl,
      token: 'token-gw15',
    });

    await gw.createPixPayment({
      amountCents: 3990,
      reference: 'order-gw15',
      description: 'Guia Git para iniciantes',
      payer: {
        name: 'Maria Silva',
        email: 'maria@exemplo.com',
      },
    });

    expect(mock.requests).toHaveLength(1);
    const req = mock.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/payments');

    const payload = JSON.parse(req.body) as Record<string, unknown>;
    expect(payload).toMatchObject({
      amount: 39.9,
      currency: 'BRL',
      method: 'pix',
      reference: 'order-gw15',
      description: 'Guia Git para iniciantes',
      name: 'Maria Silva',
      email: 'maria@exemplo.com',
    });

    // FakeGateway também registra os dados do pagador na chamada
    const fake = new FakeGateway();
    await fake.createPixPayment({
      amountCents: 3990,
      reference: 'order-gw15',
      payer: {
        name: 'Maria Silva',
        email: 'maria@exemplo.com',
      },
    });

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toEqual({
      method: 'createPixPayment',
      args: expect.objectContaining({
        payer: {
          name: 'Maria Silva',
          email: 'maria@exemplo.com',
        },
      }),
    });
  });
});
