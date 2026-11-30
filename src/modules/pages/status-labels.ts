import type { OrderEventSource, OrderStatus } from '@prisma/client';

// Rótulos de status em português exigidos pelo contrato (UI-06, UI-21)
export const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Aguardando pagamento',
  approved: 'Pago',
  declined: 'Recusado',
  failed: 'Falhou',
  expired: 'Expirado',
  refunded: 'Estornado',
  cancelled: 'Cancelado',
};

export const STATUS_BADGE_CLASSES: Record<OrderStatus, string> = {
  pending: 'badge--pending',
  approved: 'badge--approved',
  declined: 'badge--declined',
  failed: 'badge--failed',
  expired: 'badge--expired',
  refunded: 'badge--refunded',
  cancelled: 'badge--cancelled',
};

export const EVENT_SOURCE_LABELS: Record<OrderEventSource, string> = {
  api: 'API',
  webhook: 'Webhook',
  gateway: 'Gateway',
};

const currencyFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

const timeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

export function formatarPreco(priceCents: number): string {
  return currencyFormatter.format(priceCents / 100);
}

export function formatarDataHora(date: Date): string {
  return dateTimeFormatter.format(date);
}

export function formatarHora(date: Date): string {
  return timeFormatter.format(date);
}

export function obterRotuloStatus(status: OrderStatus): string {
  return STATUS_LABELS[status] ?? status;
}

export function obterClasseStatus(status: OrderStatus): string {
  return STATUS_BADGE_CLASSES[status] ?? 'badge--neutral';
}

// Código curto e estável do produto, usado só na interface: "guia-git-iniciantes" → "GGI"
export function siglaProduto(slug: string): string {
  const sigla = slug
    .split('-')
    .filter(Boolean)
    .slice(0, 3)
    .map((parte) => parte.charAt(0).toUpperCase())
    .join('');
  return sigla || 'LD';
}

// Permite apenas caminhos relativos internos para evitar open redirect (UI-03, UI-14)
export function sanitizarVoltar(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return '';
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '';
  if (trimmed.includes('\\') || /[\r\n\t\0]/.test(trimmed)) return '';
  const firstSlashIndex = trimmed.indexOf('/');
  const firstColonIndex = trimmed.indexOf(':');
  if (firstColonIndex !== -1 && firstColonIndex < firstSlashIndex) return '';
  return trimmed;
}
