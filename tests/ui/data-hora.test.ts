import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatarDataHora } from '../../src/modules/pages/status-labels';

function formatarEmFuso(isoDate: string, tz: string): string {
  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const script = `import { formatarDataHora } from './src/modules/pages/status-labels'; console.log(formatarDataHora(new Date(${JSON.stringify(isoDate)})));`;
  const result = spawnSync(tsxBin, ['-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, TZ: tz },
    encoding: 'utf-8',
    timeout: 10000,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`tsx falhou (${result.status}): ${result.stderr}`);
  }

  return result.stdout.trim();
}

describe('UI — Data e hora no fuso de Brasília', () => {
  it('UI-22 — Datas e horários aparecem no horário de Brasília, mesmo com o servidor em outro fuso', () => {
    const iso = '2026-11-30T04:14:00Z';
    const esperado = '30/11/2026, 01:14';

    expect(formatarDataHora(new Date(iso))).toBe(esperado);
    expect(formatarEmFuso(iso, 'UTC')).toBe(esperado);
    expect(formatarEmFuso(iso, 'Asia/Tokyo')).toBe(esperado);
  });
});
