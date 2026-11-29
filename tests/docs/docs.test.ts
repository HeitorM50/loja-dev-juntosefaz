import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { createTestApp } from '../helpers/app';

// Extrai todas as rotas listadas nas seções de rotas de docs/api-contrato.md
function extractContractRoutes(): { method: string; path: string }[] {
  const contractPath = path.resolve(process.cwd(), 'docs/api-contrato.md');
  const content = fs.readFileSync(contractPath, 'utf-8');
  const lines = content.split(/\r?\n/);

  const routes: { method: string; path: string }[] = [];
  let inRoutesSection = false;

  for (const line of lines) {
    if (/^## Rotas\b/.test(line)) {
      inRoutesSection = true;
      continue;
    }
    // Quando chegar nas telas ou banco, saímos da listagem de rotas da API
    if (inRoutesSection && (/^## Telas\b/.test(line) || /^## Banco\b/.test(line))) {
      break;
    }

    if (inRoutesSection) {
      // Ignora a subseção descritiva do Simulador (passos internos que chamam a API do gateway externo)
      if (/^### Simulador\b/.test(line)) {
        continue;
      }

      // Linha de tabela Markdown como: | GET | `/health` | ... |
      // Ou | POST | `/api/auth/register` | ... |
      const tableMatch = line.match(
        /^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`([^`]+)`(?:\s*🔒)?\s*\|/,
      );
      if (tableMatch) {
        routes.push({
          method: tableMatch[1].toUpperCase(),
          path: tableMatch[2].trim(),
        });
        continue;
      }

      // Rota com formatação de cabeçalho da seção: ex.: `POST /webhooks/juntosefaz`
      const webhookMatch = line.match(/^`?(POST)\s+(\/webhooks\/[a-zA-Z0-9_-]+)`?/);
      if (webhookMatch) {
        routes.push({
          method: webhookMatch[1].toUpperCase(),
          path: webhookMatch[2].trim(),
        });
      }
    }
  }

  return routes;
}

// Converte parâmetro no padrão Express (:id) para o padrão OpenAPI ({id})
function normalizePathForOpenApi(routePath: string): string {
  return routePath.replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
}

describe('DOC — Documentação da API', () => {
  it('DOC-01 — `/api/docs` abre o Swagger e lista todas as rotas deste contrato', async () => {
    const { app } = createTestApp();

    // 1. /api/docs responde 200 com HTML do Swagger UI
    const resDocs = await request(app).get('/api/docs/');
    expect(resDocs.status).toBe(200);
    expect(resDocs.headers['content-type']).toMatch(/text\/html/);
    expect(resDocs.text).toContain('swagger-ui');

    // 1.1 O HTML de /api/docs não deve conter <script> inline (apenas scripts externos com src)
    const scriptTags = resDocs.text.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) ?? [];
    for (const tag of scriptTags) {
      expect(tag).toMatch(/<script\b[^>]*\bsrc=["'][^"']+["']/i);
      const innerContent = tag.replace(/<script\b[^>]*>/i, '').replace(/<\/script>/i, '').trim();
      expect(innerContent).toBe('');
    }

    // 1.2 O CSP de /api/docs não contém 'unsafe-inline' em script-src
    const docsCsp = resDocs.headers['content-security-policy'] as string;
    expect(docsCsp).toBeDefined();
    const scriptSrcMatch = docsCsp.match(/script-src\s+([^;]+)/);
    expect(scriptSrcMatch).toBeTruthy();
    expect(scriptSrcMatch![1]).not.toContain("'unsafe-inline'");

    // 1.3 Uma rota fora de /api/docs (/health) continua com o CSP padrão do helmet, sem 'unsafe-inline' em script-src
    const resHealth = await request(app).get('/health');
    expect(resHealth.status).toBe(200);
    const healthCsp = resHealth.headers['content-security-policy'] as string;
    expect(healthCsp).toBeDefined();
    const healthScriptSrcMatch = healthCsp.match(/script-src\s+([^;]+)/);
    expect(healthScriptSrcMatch).toBeTruthy();
    expect(healthScriptSrcMatch![1]).not.toContain("'unsafe-inline'");

    // 2. /api/docs/openapi.yaml serve o YAML cru válido
    const resYaml = await request(app).get('/api/docs/openapi.yaml');
    expect(resYaml.status).toBe(200);
    expect(resYaml.headers['content-type']).toMatch(/yaml|text\/plain/);

    const openapi = YAML.parse(resYaml.text) as {
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, Record<string, unknown>>;
      components?: {
        securitySchemes?: Record<string, unknown>;
      };
    };

    expect(openapi.openapi).toMatch(/^3\.0\./);
    expect(openapi.info.title).toBeTruthy();
    expect(openapi.paths).toBeDefined();

    // 3. Security schemes obrigatórios do contrato
    expect(openapi.components?.securitySchemes).toBeDefined();
    expect(openapi.components?.securitySchemes?.sessionCookie).toBeDefined();
    expect(openapi.components?.securitySchemes?.webhookSignature).toBeDefined();

    // 4. Todas as rotas extraídas de docs/api-contrato.md devem estar presentes no YAML
    const contractRoutes = extractContractRoutes();
    expect(contractRoutes.length).toBeGreaterThanOrEqual(10);

    for (const route of contractRoutes) {
      const normalizedPath = normalizePathForOpenApi(route.path);
      const pathItem = openapi.paths[normalizedPath];
      expect(
        pathItem,
        `Rota ${route.method} ${normalizedPath} (original: ${route.path}) não encontrada no openapi.yaml`,
      ).toBeDefined();

      const methodLower = route.method.toLowerCase();
      expect(
        pathItem[methodLower],
        `Método ${route.method} em ${normalizedPath} não encontrado no openapi.yaml`,
      ).toBeDefined();
    }
  });
});
