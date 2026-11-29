import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { parseEnv, type Env } from './config/env';
import { prisma as defaultPrisma } from './db/prisma';
import { ValidationError } from './errors';
import type { PaymentGateway } from './gateway/types';
import { logger } from './logger';
import { docsRouter } from './docs/router';
import { errorHandler, notFoundHandler } from './middlewares/error-handler';
import { createSessionMiddleware } from './middlewares/session';
import { authRouter } from './modules/auth/router';
import { ordersRouter } from './modules/orders/router';
import { pagesRouter } from './modules/pages/router';
import { productsRouter } from './modules/products/router';
import { webhooksRouter } from './modules/webhooks/router';
import { simulationRouter } from './modules/webhooks/simulation-router';

declare module 'express-serve-static-core' {
  interface Request {
    // Corpo bruto preservado para validação HMAC-SHA256 de webhooks
    rawBody?: Buffer;
  }
}

export interface AppDependencies {
  gateway: PaymentGateway;
  env?: Env;
  prisma?: PrismaClient;
  configureTestRoutes?: (app: Express) => void;
}

// Monta a aplicação Express completa sem abrir porta (facilita testes com Supertest)
export function createApp(deps: AppDependencies): Express {
  const env = deps.env ?? parseEnv();
  const db = deps.prisma ?? defaultPrisma;

  const app = express();

  app.locals.gateway = deps.gateway;
  app.locals.env = env;
  app.locals.prisma = db;

  app.set('trust proxy', env.TRUST_PROXY ? 1 : false);
  app.set('view engine', 'ejs');
  app.set('views', path.resolve(process.cwd(), 'src/views'));

  app.use(helmet());
  app.use(
    express.json({
      // Limite explícito de 100 kb para evitar abuso de memória no body parser
      limit: '100kb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(createSessionMiddleware(env));
  // Fontes têm nome fixo e não mudam: cache longo evita baixar de novo a cada visita
  app.use(
    '/fonts',
    express.static(path.resolve(process.cwd(), 'public/fonts'), {
      immutable: true,
      maxAge: '365d',
    }),
  );
  app.use(express.static(path.resolve(process.cwd(), 'public')));

  app.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.status(200).json({ status: 'ok', db: 'ok' });
    } catch (err) {
      logger.error('Falha na verificação de saúde do banco de dados', err);
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  // Rota exclusiva para testes automatizados (NODE_ENV=test): grava req.session.userId
  // sem depender das rotas de login (tarefa #4). Em produção/dev responde 404.
  if (env.NODE_ENV === 'test') {
    app.post('/__test/login', (req, res, next) => {
      const userId =
        typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
      if (!userId) {
        next(new ValidationError('userId obrigatório'));
        return;
      }

      req.session.userId = userId;
      req.session.save((err) => {
        if (err) {
          next(err);
          return;
        }
        res.status(200).json({ ok: true });
      });
    });

    if (deps.configureTestRoutes) {
      deps.configureTestRoutes(app);
    }
  }

  app.use('/api/products', productsRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/orders', simulationRouter);
  app.use('/webhooks', webhooksRouter);
  app.use('/api/docs', docsRouter);
  app.use('/', pagesRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
