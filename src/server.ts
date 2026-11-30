import { createApp } from './app';
import { parseEnv } from './config/env';
import { JuntosSeFazGateway } from './gateway/juntosefaz';
import { prisma } from './db/prisma';
import { logger } from './logger';
import { closeSessionPools } from './middlewares/session';

// Tempo máximo para terminar as requisições em andamento antes de sair
const SHUTDOWN_TIMEOUT_MS = 10_000;

export function startServer(rawEnv: NodeJS.ProcessEnv = process.env): void {
  const env = parseEnv(rawEnv);

  // Recusa subir o servidor real em modo de teste para evitar expor rotas auxiliares de teste
  if (env.NODE_ENV === 'test') {
    throw new Error(
      'O servidor real não pode iniciar com NODE_ENV=test; use development ou production',
    );
  }

  const gateway = new JuntosSeFazGateway({
    baseUrl: env.JSF_API_URL,
    token: env.JSF_API_TOKEN,
  });

  const app = createApp({ gateway, env });

  const server = app.listen(env.PORT, () => {
    logger.info('Servidor Loja Dev iniciado', {
      port: env.PORT,
      nodeEnv: env.NODE_ENV,
    });
  });

  // Desligamento limpo: o Docker manda SIGTERM a cada deploy. Para de aceitar conexões,
  // espera as requisições em andamento (ex.: um estorno no meio) e fecha o banco e as sessões.
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Desligando o servidor', { signal });

    const forceExit = setTimeout(() => {
      logger.error('Desligamento passou do limite; saindo à força');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    server.close(() => {
      Promise.allSettled([prisma.$disconnect(), closeSessionPools()]).finally(() => {
        process.exit(0);
      });
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  try {
    startServer();
  } catch (err) {
    logger.error('Falha ao iniciar o servidor', err);
    process.exit(1);
  }
}
