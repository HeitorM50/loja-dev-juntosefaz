import { z } from 'zod';
import { parseBooleanFlag } from './flags';

const envSchema = z
  .object({
    DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL é obrigatória'),
    JSF_API_URL: z
      .string()
      .url('JSF_API_URL deve ser uma URL válida')
      .default('https://www.juntosefaz.com.br/gateway/api/v1'),
    JSF_API_TOKEN: z.string().trim().min(1, 'JSF_API_TOKEN é obrigatória'),
    SESSION_SECRET: z
      .string()
      .trim()
      .min(32, 'SESSION_SECRET deve ter pelo menos 32 caracteres'),
    WEBHOOK_SECRET: z
      .string()
      .trim()
      .min(32, 'WEBHOOK_SECRET deve ter pelo menos 32 caracteres'),
    APP_URL: z
      .string()
      .url('APP_URL deve ser uma URL válida')
      .default('http://localhost:3000'),
    PORT: z.coerce.number().int().positive().default(3000),
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    TRUST_PROXY: z
      .preprocess((value) => {
        if (value === undefined || value === '') return false;
        if (typeof value === 'boolean') return value;
        if (typeof value === 'string') {
          const normalized = value.trim().toLowerCase();
          if (normalized === 'true' || normalized === '1') return true;
          if (normalized === 'false' || normalized === '0') return false;
        }
        return value;
      }, z.boolean({ invalid_type_error: 'TRUST_PROXY deve ser true ou false' }))
      .default(false),
    DEMO_ACCOUNT: z.unknown().transform((value, ctx) => {
      try {
        return parseBooleanFlag(value, 'DEMO_ACCOUNT');
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            err instanceof Error
              ? err.message
              : 'DEMO_ACCOUNT deve ser true ou false',
        });
        return z.NEVER;
      }
    }),
    // Simulador de pagamento (D42): desligado por padrão; sem ele, a rota responde 404
    ENABLE_SIMULATOR: z.unknown().transform((value, ctx) => {
      try {
        return parseBooleanFlag(value, 'ENABLE_SIMULATOR');
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            err instanceof Error
              ? err.message
              : 'ENABLE_SIMULATOR deve ser true ou false',
        });
        return z.NEVER;
      }
    }),
    // Prazo de validade do Pix pendente em minutos (D44; padrão 30)
    PIX_EXPIRATION_MINUTES: z.coerce
      .number({
        invalid_type_error:
          'PIX_EXPIRATION_MINUTES deve ser um inteiro positivo',
      })
      .int('PIX_EXPIRATION_MINUTES deve ser um inteiro positivo')
      .positive('PIX_EXPIRATION_MINUTES deve ser um inteiro positivo')
      .default(30),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      const parsedUrl = new URL(data.JSF_API_URL);
      if (parsedUrl.protocol !== 'https:') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JSF_API_URL'],
          message: 'JSF_API_URL deve usar HTTPS em produção',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

// Valida as variáveis de ambiente e falha explicitamente listando qual está ausente ou inválida
export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(rawEnv);

  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const key = issue.path.join('.') || 'env';
      return `${key} (${issue.message})`;
    });
    throw new Error(
      `Variáveis de ambiente inválidas ou ausentes: ${problems.join('; ')}`,
    );
  }

  return result.data;
}
