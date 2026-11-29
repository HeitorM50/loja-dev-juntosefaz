import { z } from 'zod';

// Valida o corpo da criação de pedido; campos extras (como amount/price) são descartados pelo Zod
export const createOrderBodySchema = z.object({
  productSlug: z
    .string({ required_error: 'productSlug é obrigatório' })
    .trim()
    .min(1, 'productSlug é obrigatório'),
});

// Valida o parâmetro :id como UUID v4/padrão
export const orderIdParamSchema = z.object({
  id: z.string().uuid('ID de pedido inválido'),
});
