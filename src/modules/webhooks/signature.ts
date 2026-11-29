import { createHmac, timingSafeEqual } from 'node:crypto';

const PREFIX = 'sha256=';
// SHA-256 tem 32 bytes = 64 caracteres hexadecimais
const HEADER_PATTERN = /^sha256=([0-9a-f]{64})$/i;

function hmacHex(body: string | Buffer, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

// Gera o valor do cabeçalho X-Signature: "sha256=<hex>" do HMAC-SHA256 do corpo
export function sign(body: string | Buffer, secret: string): string {
  return `${PREFIX}${hmacHex(body, secret)}`;
}

// Confere a assinatura do corpo bruto em tempo constante; ausente ou malformada → false
export function verify(
  rawBody: Buffer | undefined,
  header: string | undefined,
  secret: string,
): boolean {
  if (!rawBody || typeof header !== 'string') return false;

  const match = HEADER_PATTERN.exec(header.trim());
  if (!match) return false;

  const received = Buffer.from(match[1].toLowerCase(), 'hex');
  const expected = Buffer.from(hmacHex(rawBody, secret), 'hex');

  // timingSafeEqual lança erro com tamanhos diferentes: confere antes
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}
