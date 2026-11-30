import { centsToReais } from '../domain/payment-status';
import { logger as defaultLogger, maskSecrets, type Logger } from '../logger';
import {
  GatewayAuthError,
  GatewayIntegrationError,
  GatewayUnavailableError,
  GatewayValidationError,
  type CreatePixPaymentInput,
  type PaymentActionResult,
  type PaymentGateway,
  type PixPaymentResult,
} from './types';

export interface JuntosSeFazGatewayOptions {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
  retryDelaysMs?: number[];
  sleepFn?: (ms: number) => Promise<void>;
  logger?: Logger;
}

const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_RETRY_DELAYS_MS = [300, 900];
const MAX_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 2000;
const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

// Identifica erros de rede anteriores ao envio da requisição (seguros para nova tentativa)
function extractRetryableNetworkCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) {
    return null;
  }

  const errorObj = err as { name?: unknown; cause?: unknown };
  if (errorObj.name === 'AbortError') {
    return null;
  }

  const cause = errorObj.cause;
  if (typeof cause !== 'object' || cause === null) {
    return null;
  }

  const causeObj = cause as { code?: unknown; errors?: unknown };
  if (typeof causeObj.code === 'string' && RETRYABLE_NETWORK_CODES.has(causeObj.code)) {
    return causeObj.code;
  }

  // Node/undici pode encapsular múltiplas tentativas de conexão em AggregateError
  if (Array.isArray(causeObj.errors) && causeObj.errors.length > 0) {
    const codes = causeObj.errors.map((nested) =>
      typeof nested === 'object' && nested !== null
        ? (nested as { code?: unknown }).code
        : undefined,
    );
    if (
      codes.every(
        (code): code is string =>
          typeof code === 'string' && RETRYABLE_NETWORK_CODES.has(code),
      )
    ) {
      return codes[0];
    }
  }

  return null;
}

// Interpreta Retry-After em segundos ou data HTTP (RFC 7231), com teto de 2 s (D34)
function parseRetryAfterMs(
  headerValue: string | null,
  nowMs = Date.now(),
): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }

  // Formato delta-seconds (ex.: "1", "5")
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) {
    if (seconds < 0) {
      return null;
    }
    return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS);
  }

  // Formato HTTP-date RFC 7231 (ex.: "Wed, 21 Oct 2026 07:28:00 GMT")
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const deltaMs = parsedDateMs - nowMs;
    if (deltaMs <= 0) {
      return 0;
    }
    return Math.min(deltaMs, MAX_RETRY_AFTER_MS);
  }

  return null;
}

async function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export class JuntosSeFazGateway implements PaymentGateway {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly retryDelaysMs: number[];
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly log: Logger;

  constructor(options: JuntosSeFazGatewayOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retryDelaysMs = (
      options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
    ).slice(0, MAX_RETRIES);
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.log = options.logger ?? defaultLogger;
  }

  async createPixPayment(input: CreatePixPaymentInput): Promise<PixPaymentResult> {
    const payload = {
      amount: centsToReais(input.amountCents),
      currency: 'BRL',
      method: 'pix',
      reference: input.reference,
      ...(input.description ? { description: input.description } : {}),
      ...(input.payer
        ? { name: input.payer.name, email: input.payer.email }
        : {}),
    };

    const data = await this.requestJson('/payments', payload, true);

    const paymentId = typeof data.id === 'string' ? data.id : '';
    const status = typeof data.status === 'string' ? data.status : 'pending';
    const pixCode = typeof data.pix_code === 'string' ? data.pix_code : '';

    if (!paymentId || !pixCode) {
      throw new GatewayUnavailableError(
        'Gateway indisponível: resposta incompleta na criação do Pix',
      );
    }

    return { paymentId, status, pixCode };
  }

  async approvePayment(paymentId: string): Promise<PaymentActionResult> {
    return this.executeAction(paymentId, 'approve');
  }

  async declinePayment(paymentId: string): Promise<PaymentActionResult> {
    return this.executeAction(paymentId, 'decline');
  }

  async refundPayment(paymentId: string): Promise<PaymentActionResult> {
    return this.executeAction(paymentId, 'refund');
  }

  async cancelPayment(paymentId: string): Promise<PaymentActionResult> {
    return this.executeAction(paymentId, 'cancel');
  }

  async expirePayment(paymentId: string): Promise<PaymentActionResult> {
    return this.executeAction(paymentId, 'expire');
  }

  private async executeAction(
    paymentId: string,
    action: 'approve' | 'decline' | 'refund' | 'cancel' | 'expire',
  ): Promise<PaymentActionResult> {
    const safeId = encodeURIComponent(paymentId);
    const data = await this.requestJson(`/payments/${safeId}/${action}`);

    return {
      paymentId: typeof data.id === 'string' ? data.id : paymentId,
      status: typeof data.status === 'string' ? data.status : action,
    };
  }

  private async requestJson(
    endpoint: string,
    body?: Record<string, unknown>,
    allowRetry = false,
  ): Promise<Record<string, unknown>> {
    const maxRetries = allowRetry ? this.retryDelaysMs.length : 0;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const canRetry = attempt < maxRetries;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let retryDecision: { reason: string; delayMs: number } | null = null;

      try {
        const response = await fetch(`${this.baseUrl}${endpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.token}`,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });

        const rawText = await response.text();
        const safeText = maskSecrets(rawText, [this.token]);

        if (!response.ok) {
          this.log.warn('Resposta de erro do gateway Juntos Se Faz', {
            endpoint,
            status: response.status,
            body: safeText.slice(0, 200),
          });

          if (canRetry && response.status === 429) {
            const retryAfterMs = parseRetryAfterMs(
              response.headers.get('retry-after'),
            );
            const delayMs = retryAfterMs ?? this.retryDelaysMs[attempt] ?? 0;
            retryDecision = {
              reason: `HTTP ${response.status}`,
              delayMs,
            };
          } else {
            if (response.status === 401) {
              throw new GatewayAuthError('Credencial do gateway inválida');
            }
            if (response.status === 422) {
              throw new GatewayValidationError('Erro de validação do gateway');
            }
            if (response.status === 429 || response.status >= 500) {
              throw new GatewayUnavailableError('Gateway indisponível');
            }
            if (response.status >= 400 && response.status < 500) {
              throw new GatewayIntegrationError('Erro de integração com o gateway');
            }

            throw new GatewayUnavailableError('Gateway indisponível');
          }
        } else {
          if (!rawText) {
            return {};
          }

          const parsed: unknown = JSON.parse(rawText);
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new GatewayUnavailableError('Gateway indisponível');
          }

          return parsed as Record<string, unknown>;
        }
      } catch (err) {
        if (
          err instanceof GatewayAuthError ||
          err instanceof GatewayValidationError ||
          err instanceof GatewayIntegrationError ||
          err instanceof GatewayUnavailableError
        ) {
          throw err;
        }

        const retryableCode = canRetry ? extractRetryableNetworkCode(err) : null;
        if (retryableCode) {
          retryDecision = {
            reason: retryableCode,
            delayMs: this.retryDelaysMs[attempt] ?? 0,
          };
        } else {
          const safeMessage =
            err instanceof Error ? maskSecrets(err.message, [this.token]) : 'erro de rede';
          this.log.error('Falha de comunicação com o gateway Juntos Se Faz', {
            endpoint,
            reason: safeMessage,
          });

          throw new GatewayUnavailableError('Gateway indisponível');
        }
      } finally {
        clearTimeout(timer);
      }

      if (retryDecision) {
        this.log.warn('Nova tentativa no gateway Juntos Se Faz', {
          endpoint,
          attempt: attempt + 1,
          maxRetries,
          reason: maskSecrets(retryDecision.reason, [this.token]),
          delayMs: retryDecision.delayMs,
        });
        await this.sleepFn(retryDecision.delayMs);
      }
    }

    throw new GatewayUnavailableError('Gateway indisponível');
  }
}
