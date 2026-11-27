import { createApp } from './app';
import { parseEnv } from './config/env';
import { JuntosSeFazGateway } from './gateway/juntosefaz';
import { logger } from './logger';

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

  app.listen(env.PORT, () => {
    logger.info('Servidor Loja Dev iniciado', {
      port: env.PORT,
      nodeEnv: env.NODE_ENV,
    });
  });
}

if (require.main === module) {
  try {
    startServer();
  } catch (err) {
    logger.error('Falha ao iniciar o servidor', err);
    process.exit(1);
  }
}
