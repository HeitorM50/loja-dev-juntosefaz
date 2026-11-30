import type { Prisma, PrismaClient } from '@prisma/client';

// Trava por pedido para as ações que mudam o pagamento (estornar, cancelar, expirar, simular).
// Sem ela, duas ações simultâneas passariam juntas na checagem de status e chamariam o gateway duas vezes.
//
// - Usa pg_try_advisory_xact_lock: quem não pega a trava não espera na fila (esperar segurava
//   conexões do pool, que tem só 5); decide na hora o que fazer em `seOcupada`.
// - A trava vale até o fim da transação e é liberada sozinha no commit ou no rollback.
// - Tudo dentro de `executar` deve usar o `tx` recebido: uma ação travada usa uma conexão só.
// - O receptor do webhook não pega esta trava: ele roda em outra conexão e travaria esperando o
//   simulador, que espera o webhook.

export const ACAO_TX_TIMEOUT_MS = 20_000;

export interface AcaoTravada<T> {
  executar: (tx: Prisma.TransactionClient) => Promise<T>;
  seOcupada: (tx: Prisma.TransactionClient) => Promise<T>;
}

export function comTravaDoPedido<T>(
  db: PrismaClient,
  orderId: string,
  acao: AcaoTravada<T>,
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext(${'order-action:' + orderId})) AS locked`;
      return locked ? acao.executar(tx) : acao.seOcupada(tx);
    },
    { timeout: ACAO_TX_TIMEOUT_MS },
  );
}
