// Parse único para flags booleanas de ambiente ('true'/'1' → true; 'false'/'0'/vazio → false)
export function parseBooleanFlag(value: unknown, name: string): boolean {
  if (value === undefined || value === '') return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  throw new Error(`${name} deve ser true ou false`);
}
