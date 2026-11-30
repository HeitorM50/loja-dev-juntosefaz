export const ORDER_STATUSES = [
  'pending',
  'approved',
  'declined',
  'failed',
  'expired',
  'refunded',
  'cancelled',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ['approved', 'declined', 'failed', 'expired', 'cancelled'],
  approved: ['refunded'],
  declined: [],
  failed: [],
  expired: [],
  refunded: [],
  cancelled: [],
};

export type TransitionResult =
  | { ok: true; changed: boolean; from: OrderStatus; to: OrderStatus }
  | { ok: false; reason: 'invalid_status' | 'invalid_transition'; message: string };

export function isOrderStatus(value: unknown): value is OrderStatus {
  return (
    typeof value === 'string' &&
    (ORDER_STATUSES as readonly string[]).includes(value)
  );
}

// Função pura da máquina de estados de pagamento (D3)
export function evaluateTransition(from: string, to: string): TransitionResult {
  if (!isOrderStatus(from)) {
    return {
      ok: false,
      reason: 'invalid_status',
      message: `Status de origem desconhecido: ${from}`,
    };
  }

  if (!isOrderStatus(to)) {
    return {
      ok: false,
      reason: 'invalid_status',
      message: `Status de destino desconhecido: ${to}`,
    };
  }

  // Ir para o mesmo status é "sem mudança": não é erro e não grava histórico
  if (from === to) {
    return { ok: true, changed: false, from, to };
  }

  if (ALLOWED_TRANSITIONS[from].includes(to)) {
    return { ok: true, changed: true, from, to };
  }

  return {
    ok: false,
    reason: 'invalid_transition',
    message: `Transição proibida de "${from}" para "${to}"`,
  };
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  const result = evaluateTransition(from, to);
  return result.ok && result.changed;
}

// Converte centavos inteiros para reais (usado apenas na borda do gateway — D8)
export function centsToReais(cents: number): number {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new RangeError('Valor em centavos deve ser um inteiro não negativo');
  }
  return Number((cents / 100).toFixed(2));
}
