export interface CreatePixPaymentPayer {
  name: string;
  email: string;
}

export interface CreatePixPaymentInput {
  amountCents: number;
  reference: string;
  description?: string;
  payer?: CreatePixPaymentPayer;
}

export interface PixPaymentResult {
  paymentId: string;
  status: string;
  pixCode: string;
}

export interface PaymentActionResult {
  paymentId: string;
  status: string;
}

export interface PaymentGateway {
  createPixPayment(input: CreatePixPaymentInput): Promise<PixPaymentResult>;
  approvePayment(paymentId: string): Promise<PaymentActionResult>;
  declinePayment(paymentId: string): Promise<PaymentActionResult>;
  refundPayment(paymentId: string): Promise<PaymentActionResult>;
  cancelPayment(paymentId: string): Promise<PaymentActionResult>;
  expirePayment(paymentId: string): Promise<PaymentActionResult>;
}

export class GatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class GatewayAuthError extends GatewayError {
  constructor(message = 'Credencial do gateway inválida') {
    super(message);
  }
}

export class GatewayValidationError extends GatewayError {
  constructor(message = 'Erro de validação do gateway') {
    super(message);
  }
}

export class GatewayUnavailableError extends GatewayError {
  constructor(message = 'Gateway indisponível') {
    super(message);
  }
}

export class GatewayIntegrationError extends GatewayError {
  constructor(message = 'Erro de integração com o gateway') {
    super(message);
  }
}
