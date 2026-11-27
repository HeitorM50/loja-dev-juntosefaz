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
  logger?: Logger;
}

const DEFAULT_TIMEOUT_MS = 5000;

export class JuntosSeFazGateway implements PaymentGateway {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly log: Logger;

  constructor(options: JuntosSeFazGatewayOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.log = options.logger ?? defaultLogger;
  }

  async createPixPayment(input: CreatePixPaymentInput): Promise<PixPaymentResult> {
    const payload = {
      amount: centsToReais(input.amountCents),
      currency: 'BRL',
      method: 'pix',
      reference: input.reference,
      ...(input.description ? { description: input.description } : {}),
    };

    const data = await this.requestJson('/payments', payload);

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

  private async executeAction(
    paymentId: string,
    action: 'approve' | 'decline' | 'refund',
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
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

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

      if (!rawText) {
        return {};
      }

      const parsed: unknown = JSON.parse(rawText);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new GatewayUnavailableError('Gateway indisponível');
      }

      return parsed as Record<string, unknown>;
    } catch (err) {
      if (
        err instanceof GatewayAuthError ||
        err instanceof GatewayValidationError ||
        err instanceof GatewayIntegrationError ||
        err instanceof GatewayUnavailableError
      ) {
        throw err;
      }

      const safeMessage =
        err instanceof Error ? maskSecrets(err.message, [this.token]) : 'erro de rede';
      this.log.error('Falha de comunicação com o gateway Juntos Se Faz', {
        endpoint,
        reason: safeMessage,
      });

      throw new GatewayUnavailableError('Gateway indisponível');
    } finally {
      clearTimeout(timer);
    }
  }
}
