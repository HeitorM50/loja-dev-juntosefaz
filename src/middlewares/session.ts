import connectPgSimple from 'connect-pg-simple';
import type { RequestHandler } from 'express';
import session from 'express-session';
import { Pool } from 'pg';
import type { Env } from '../config/env';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
  }
}

const poolsByUrl = new Map<string, Pool>();

function getSessionPool(connectionString: string): Pool {
  let pool = poolsByUrl.get(connectionString);
  if (!pool) {
    // allowExitOnIdle evita prender o processo ao encerrar testes automatizados
    pool = new Pool({ connectionString, allowExitOnIdle: true });
    poolsByUrl.set(connectionString, pool);
  }
  return pool;
}

export async function closeSessionPools(): Promise<void> {
  const pools = [...poolsByUrl.values()];
  poolsByUrl.clear();
  await Promise.all(pools.map((pool) => pool.end()));
}

export function createSessionMiddleware(env: Env): RequestHandler {
  const PgStore = connectPgSimple(session);
  const store = new PgStore({
    pool: getSessionPool(env.DATABASE_URL),
    tableName: 'session',
    createTableIfMissing: false,
  });

  return session({
    store,
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  });
}
