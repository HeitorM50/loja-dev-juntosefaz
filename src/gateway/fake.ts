import type {
  CreatePixPaymentInput,
  PaymentActionResult,
  PaymentGateway,
  PixPaymentResult,
} from './types';

export type FakeGatewayMethod =
  | 'createPixPayment'
  | 'approvePayment'
  | 'declinePayment'
  | 'refundPayment'
  | 'cancelPayment'
  | 'expirePayment';

export interface FakeGatewayCall {
  method: FakeGatewayMethod;
  args: unknown;
}

// Implementação em memória para testes: registra chamadas e permite programar falhas (D4)
export class FakeGateway implements PaymentGateway {
  public calls: FakeGatewayCall[] = [];
  private sequence = 0;
  private nextError: Error | null = null;
  private methodErrors: Partial<Record<FakeGatewayMethod, Error | null>> = {};
  private nextCreateOverride: Partial<PixPaymentResult> | null = null;

  reset(): void {
    this.calls = [];
    this.nextError = null;
    this.methodErrors = {};
    this.nextCreateOverride = null;
  }

  failNext(error: Error): void {
    this.nextError = error;
  }

  failMethod(method: FakeGatewayMethod, error: Error | null): void {
    this.methodErrors[method] = error;
  }

  setNextCreateResult(override: Partial<PixPaymentResult>): void {
    this.nextCreateOverride = override;
  }

  private checkFailure(method: FakeGatewayMethod): void {
    if (this.nextError) {
      const err = this.nextError;
      this.nextError = null;
      throw err;
    }

    const methodErr = this.methodErrors[method];
    if (methodErr) {
      throw methodErr;
    }
  }

  async createPixPayment(input: CreatePixPaymentInput): Promise<PixPaymentResult> {
    this.calls.push({ method: 'createPixPayment', args: input });
    this.checkFailure('createPixPayment');

    this.sequence += 1;
    const override = this.nextCreateOverride;
    this.nextCreateOverride = null;

    return {
      paymentId: override?.paymentId ?? `pay_fake_${this.sequence}`,
      status: override?.status ?? 'pending',
      pixCode:
        override?.pixCode ??
        `00020126580014br.gov.bcb.pix_fake_${this.sequence}`,
    };
  }

  async approvePayment(paymentId: string): Promise<PaymentActionResult> {
    this.calls.push({ method: 'approvePayment', args: { paymentId } });
    this.checkFailure('approvePayment');
    return { paymentId, status: 'approved' };
  }

  async declinePayment(paymentId: string): Promise<PaymentActionResult> {
    this.calls.push({ method: 'declinePayment', args: { paymentId } });
    this.checkFailure('declinePayment');
    return { paymentId, status: 'declined' };
  }

  async refundPayment(paymentId: string): Promise<PaymentActionResult> {
    this.calls.push({ method: 'refundPayment', args: { paymentId } });
    this.checkFailure('refundPayment');
    return { paymentId, status: 'refunded' };
  }

  async cancelPayment(paymentId: string): Promise<PaymentActionResult> {
    this.calls.push({ method: 'cancelPayment', args: { paymentId } });
    this.checkFailure('cancelPayment');
    return { paymentId, status: 'cancelled' };
  }

  async expirePayment(paymentId: string): Promise<PaymentActionResult> {
    this.calls.push({ method: 'expirePayment', args: { paymentId } });
    this.checkFailure('expirePayment');
    return { paymentId, status: 'expired' };
  }
}
