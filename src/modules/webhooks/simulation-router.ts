import { Router } from 'express';

// Simulador de pagamento (tarefa #3): POST /api/orders/:id/simular-pagamento.
// Fica na pasta de webhooks, mas é montado em /api/orders ao lado do router de pedidos,
// para que pedidos (#2) e webhook (#3) não editem o mesmo arquivo.
export const simulationRouter = Router();
