export interface Logger {
  info(message: string, meta?: unknown): void;
  warn(message: string, meta?: unknown): void;
  error(message: string, meta?: unknown): void;
}

export interface LoggerOptions {
  secrets?: string[];
  sink?: (line: string, level: 'info' | 'warn' | 'error') => void;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectSecrets(extraSecrets: string[] = []): string[] {
  const envSecrets = [
    process.env.JSF_API_TOKEN,
    process.env.SESSION_SECRET,
    process.env.WEBHOOK_SECRET,
  ].filter((v): v is string => typeof v === 'string' && v.length >= 4);

  return [...new Set([...envSecrets, ...extraSecrets.filter((s) => s.length >= 4)])];
}

// Substitui credenciais Bearer e segredos conhecidos antes de gravar logs ou mensagens
export function maskSecrets(text: string, extraSecrets: string[] = []): string {
  let sanitized = text.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');

  for (const secret of collectSecrets(extraSecrets)) {
    sanitized = sanitized.replace(new RegExp(escapeRegExp(secret), 'g'), '[REDACTED]');
  }

  return sanitized;
}

function sanitizeValue(value: unknown, secrets: string[]): unknown {
  if (typeof value === 'string') {
    return maskSecrets(value, secrets);
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: maskSecrets(value.message, secrets),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, secrets));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (/authorization|token|secret|password/i.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeValue(val, secrets);
      }
    }
    return out;
  }
  return value;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const secrets = options.secrets ?? [];
  const sink =
    options.sink ??
    ((line: string, level: 'info' | 'warn' | 'error') => {
      if (level === 'error') {
        console.error(line);
      } else if (level === 'warn') {
        console.warn(line);
      } else {
        console.log(line);
      }
    });

  const emit = (level: 'info' | 'warn' | 'error', message: string, meta?: unknown) => {
    const entry: Record<string, unknown> = {
      level,
      time: new Date().toISOString(),
      message: maskSecrets(message, secrets),
    };

    if (meta !== undefined) {
      entry.meta = sanitizeValue(meta, secrets);
    }

    sink(maskSecrets(JSON.stringify(entry), secrets), level);
  };

  return {
    info: (message, meta) => emit('info', message, meta),
    warn: (message, meta) => emit('warn', message, meta),
    error: (message, meta) => emit('error', message, meta),
  };
}

export const logger = createLogger();
