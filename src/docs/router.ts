import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

const router = Router();

const openApiPath = path.resolve(process.cwd(), 'docs/openapi.yaml');
const openApiContent = fs.readFileSync(openApiPath, 'utf-8');
const swaggerDocument = YAML.parse(openApiContent) as Record<string, unknown>;

// CSP local para o Swagger UI funcionar sob as políticas do helmet
// O Swagger UI carrega scripts externos locais ('self') sem inline scripts, mas precisa de inline styles.
router.use((_req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;",
  );
  next();
});

// Serve o arquivo OpenAPI YAML cru
router.get('/openapi.yaml', (_req, res) => {
  res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
  res.send(openApiContent);
});

// Serve o Swagger UI em / e /api/docs
router.use('/', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

export { router as docsRouter };
