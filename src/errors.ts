export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'UNAUTHENTICATED'
  | 'INVALID_SIGNATURE'
  | 'PAYMENT_NOT_APPROVED'
  | 'NOT_FOUND'
  | 'EMAIL_TAKEN'
  | 'INVALID_TRANSITION'
  | 'PAYLOAD_TOO_LARGE'
  | 'TOO_MANY_REQUESTS'
  | 'PAYMENT_PROVIDER_ERROR'
  | 'INTERNAL_ERROR';

export interface ErrorDetail {
  field: string;
  message: string;
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly status: number;
  public readonly details?: ErrorDetail[];

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    details?: ErrorDetail[],
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Dados inválidos', details?: ErrorDetail[]) {
    super('VALIDATION_ERROR', 400, message, details);
  }
}

export class InvalidJsonError extends AppError {
  constructor(message = 'JSON inválido no corpo da requisição') {
    super('INVALID_JSON', 400, message);
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = 'Autenticação necessária') {
    super('UNAUTHENTICATED', 401, message);
  }
}

export class InvalidSignatureError extends AppError {
  constructor(message = 'Assinatura do webhook inválida ou ausente') {
    super('INVALID_SIGNATURE', 401, message);
  }
}

export class PaymentNotApprovedError extends AppError {
  constructor(message = 'Pagamento ainda não aprovado') {
    super('PAYMENT_NOT_APPROVED', 403, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Recurso não encontrado') {
    super('NOT_FOUND', 404, message);
  }
}

export class EmailTakenError extends AppError {
  constructor(message = 'E-mail já cadastrado') {
    super('EMAIL_TAKEN', 409, message);
  }
}

export class InvalidTransitionError extends AppError {
  constructor(message = 'Transição de status inválida') {
    super('INVALID_TRANSITION', 409, message);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = 'Corpo da requisição excede o limite permitido') {
    super('PAYLOAD_TOO_LARGE', 413, message);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = 'Muitas requisições; tente novamente em instantes') {
    super('TOO_MANY_REQUESTS', 429, message);
  }
}

export class PaymentProviderError extends AppError {
  constructor(
    message = 'Serviço de pagamento indisponível no momento; tente novamente',
  ) {
    super('PAYMENT_PROVIDER_ERROR', 502, message);
  }
}
