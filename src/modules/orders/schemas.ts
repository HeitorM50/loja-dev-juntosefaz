import { z } from 'zod';

// Valida o corpo da criação de pedido (D41); campos extras (como amount/price) são descartados pelo Zod
export const createOrderBodySchema = z.object({
  productSlug: z
    .string({ required_error: 'productSlug é obrigatório' })
    .trim()
    .min(1, 'productSlug é obrigatório'),
  payer: z.object(
    {
      name: z
        .string({ required_error: 'Nome do pagador é obrigatório' })
        .trim()
        .min(2, 'Deve ter pelo menos 2 caracteres')
        .max(80, 'Deve ter no máximo 80 caracteres'),
      email: z
        .string({ required_error: 'E-mail do pagador é obrigatório' })
        .trim()
        .toLowerCase()
        .max(254, 'Deve ter no máximo 254 caracteres')
        .email('E-mail inválido'),
    },
    {
      required_error: 'Dados do pagador são obrigatórios',
      invalid_type_error: 'Dados do pagador inválidos',
    },
  ),
  acceptTerms: z.literal(true, {
    errorMap: () => ({
      message: 'Você precisa aceitar os termos para continuar',
    }),
  }),
});

// Valida o parâmetro :id como UUID v4/padrão
export const orderIdParamSchema = z.object({
  id: z.string().uuid('ID de pedido inválido'),
});
