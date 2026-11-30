import bcrypt from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { rateLimit, MemoryStore } from 'express-rate-limit';
import { z } from 'zod';
import {
  EmailTakenError,
  TooManyRequestsError,
  UnauthenticatedError,
  ValidationError,
} from '../../errors';
import { prisma as defaultPrisma } from '../../db/prisma';
import { requireAuth } from '../../middlewares/require-auth';
import { DEMO_EMAIL } from '../../config/demo';
import type { Env } from '../../config/env';

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Deve ter pelo menos 2 caracteres').max(80, 'Deve ter no máximo 80 caracteres'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, 'Deve ter no máximo 254 caracteres')
    .email('E-mail inválido'),
  password: z
    .string()
    .min(8, 'Deve ter pelo menos 8 caracteres')
    .refine(
      (password) => Buffer.byteLength(password, 'utf8') <= 72,
      'Deve ter no máximo 72 bytes',
    ),
});

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, 'Deve ter no máximo 254 caracteres')
    .email('E-mail inválido'),
  password: z.string().min(1, 'Senha obrigatória'),
});

const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
} as const;

const loginStore = new MemoryStore();
const registerStore = new MemoryStore();
const dummyPasswordHash = bcrypt.hashSync('senha-para-timing-de-login', 10);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  store: loginStore,
  handler: (_req, _res, next) => {
    next(new TooManyRequestsError());
  },
});

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  store: registerStore,
  handler: (_req, _res, next) => {
    next(new TooManyRequestsError());
  },
});

export function resetAuthRateLimit(): void {
  loginStore.resetAll();
  registerStore.resetAll();
}

function getDb(req: Request): PrismaClient {
  return (req.app.locals.prisma as PrismaClient | undefined) ?? defaultPrisma;
}

function validate<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      'Dados inválidos',
      parsed.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

function regenerateAndSetUser(
  req: Request,
  res: Response,
  next: NextFunction,
  userId: string,
  status: number,
  body: object,
): void {
  req.session.regenerate((regenerateError) => {
    if (regenerateError) {
      next(regenerateError);
      return;
    }
    req.session.userId = userId;
    req.session.save((saveError) => {
      if (saveError) {
        next(saveError);
        return;
      }
      res.status(status).json(body);
    });
  });
}

export const authRouter = Router();

authRouter.post('/register', registerLimiter, async (req, res, next) => {
  try {
    const input = validate(registerSchema, req.body);
    const db = getDb(req);
    const passwordHash = await bcrypt.hash(input.password, 10);

    let user;
    try {
      user = await db.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash,
        },
        select: publicUserSelect,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new EmailTakenError();
      }
      throw error;
    }

    regenerateAndSetUser(req, res, next, user.id, 201, { user });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const input = validate(loginSchema, req.body);
    const db = getDb(req);
    const env = req.app.locals.env as Env | undefined;
    // Conta demo desligada recusa login com o mesmo 401 e mesmo custo de bcrypt (DEMO-04)
    const isDisabledDemoAccount =
      input.email === DEMO_EMAIL && !env?.DEMO_ACCOUNT;
    const user = isDisabledDemoAccount
      ? null
      : await db.user.findUnique({
          where: { email: input.email },
          select: {
            ...publicUserSelect,
            passwordHash: true,
          },
        });

    const passwordTooLong = Buffer.byteLength(input.password, 'utf8') > 72;
    const passwordMatches =
      user && !passwordTooLong
        ? await bcrypt.compare(input.password, user.passwordHash)
        : await bcrypt.compare(input.password, dummyPasswordHash);

    if (!user || passwordTooLong || !passwordMatches) {
      throw new UnauthenticatedError('E-mail ou senha inválidos');
    }

    const { passwordHash: _passwordHash, ...publicUser } = user;
    regenerateAndSetUser(req, res, next, publicUser.id, 200, { user: publicUser });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/logout', (req, res, next) => {
  req.session.destroy((error) => {
    if (error) {
      next(error);
      return;
    }
    const env = req.app.locals.env as Env | undefined;
    res.clearCookie('connect.sid', {
      httpOnly: true,
      sameSite: 'lax',
      secure: env?.NODE_ENV === 'production',
    });
    res.status(204).end();
  });
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const db = getDb(req);
    const user = await db.user.findUnique({
      where: { id: req.session.userId },
      select: publicUserSelect,
    });
    if (!user) {
      throw new UnauthenticatedError();
    }
    res.status(200).json({ user });
  } catch (error) {
    next(error);
  }
});
