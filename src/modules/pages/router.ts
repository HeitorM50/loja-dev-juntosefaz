import type { PrismaClient } from '@prisma/client';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../config/demo';
import type { Env } from '../../config/env';
import type { PaymentGateway } from '../../gateway/types';
import {
  calcularExpiracaoPix,
  DEFAULT_PIX_EXPIRATION_MINUTES,
} from '../orders/serializer';
import { expirarSeVencido } from '../orders/expiration';
import {
  buscarPedidoDoUsuario,
  buscarProdutoPorSlug,
  buscarUsuarioAtual,
  listarPedidosDoUsuario,
  listarProdutosAtivos,
  type CurrentUser,
} from './queries';
import {
  EVENT_SOURCE_LABELS,
  formatarDataHora,
  formatarHora,
  formatarPreco,
  obterClasseStatus,
  obterRotuloStatus,
  sanitizarVoltar,
  siglaProduto,
} from './status-labels';
import { imagemProduto } from './product-images';
import { qrPixDataUri } from './pix-qrcode';

export const pagesRouter = Router();

interface RenderPageOptions {
  title: string;
  scripts?: string[];
  data?: Record<string, unknown>;
  status?: number;
}

function getPrisma(req: Request): PrismaClient {
  return req.app.locals.prisma as PrismaClient;
}

function getGateway(req: Request): PaymentGateway {
  return req.app.locals.gateway as PaymentGateway;
}

function getExpirationMinutes(req: Request): number {
  const env = req.app.locals.env as Env | undefined;
  return env?.PIX_EXPIRATION_MINUTES ?? DEFAULT_PIX_EXPIRATION_MINUTES;
}

function getClock(req: Request): () => Date {
  const injected = req.app.locals.now as (() => Date) | undefined;
  return injected ?? (() => new Date());
}

function getSecrets(req: Request): string[] {
  const env = req.app.locals.env as Env | undefined;
  return env?.JSF_API_TOKEN ? [env.JSF_API_TOKEN] : [];
}

function getCurrentUser(res: Response): CurrentUser | null {
  return (res.locals.currentUser as CurrentUser | null) ?? null;
}

// Renderiza a view da página dentro do layout.ejs mantendo helpers compartilhados
function renderPage(
  req: Request,
  res: Response,
  next: NextFunction,
  view: string,
  options: RenderPageOptions,
): void {
  const viewLocals = {
    ...(options.data ?? {}),
    currentUser: getCurrentUser(res),
    currentPath: req.path,
    formatarPreco,
    formatarDataHora,
    formatarHora,
    obterRotuloStatus,
    obterClasseStatus,
    siglaProduto,
    imagemProduto,
    EVENT_SOURCE_LABELS,
  };

  req.app.render(view, viewLocals, (err, bodyHtml) => {
    if (err) {
      next(err);
      return;
    }

    res.status(options.status ?? 200).render('layout', {
      title: options.title,
      body: bodyHtml,
      scripts: options.scripts ?? [],
      currentUser: getCurrentUser(res),
      currentPath: req.path,
    });
  });
}

function renderNotFoundPage(
  req: Request,
  res: Response,
  message: string,
): void {
  res.status(404).render('error', {
    status: 404,
    title: 'Página não encontrada — Loja Dev',
    message,
    currentUser: getCurrentUser(res),
    currentPath: req.path,
  });
}

// Carrega o usuário logado na sessão para exibir o topo correto em todas as telas (UI-11)
pagesRouter.use(async (req, res, next) => {
  try {
    const userId = req.session?.userId;
    res.locals.currentUser = userId
      ? await buscarUsuarioAtual(getPrisma(req), userId)
      : null;
    next();
  } catch (err) {
    next(err);
  }
});

// Catálogo (UI-01)
pagesRouter.get('/', async (req, res, next) => {
  try {
    const products = await listarProdutosAtivos(getPrisma(req));
    renderPage(req, res, next, 'catalog', {
      title: 'Catálogo — Loja Dev',
      data: { products },
    });
  } catch (err) {
    next(err);
  }
});

// Detalhe do produto (UI-02, UI-03)
pagesRouter.get('/produtos/:slug', async (req, res, next) => {
  try {
    const product = await buscarProdutoPorSlug(
      getPrisma(req),
      String(req.params.slug ?? ''),
    );
    if (!product) {
      renderNotFoundPage(
        req,
        res,
        'Produto não encontrado ou indisponível no catálogo.',
      );
      return;
    }

    renderPage(req, res, next, 'product', {
      title: `${product.title} — Loja Dev`,
      scripts: ['/js/product.js'],
      data: { product },
    });
  } catch (err) {
    next(err);
  }
});

// Termos de uso da loja de demonstração (UI-24)
pagesRouter.get('/termos', (req, res, next) => {
  renderPage(req, res, next, 'termos', {
    title: 'Termos de uso — Loja Dev',
  });
});

// Entrar (UI-03, UI-04, DEMO-02)
pagesRouter.get('/entrar', (req, res, next) => {
  const voltar = sanitizarVoltar(req.query.voltar);
  const env = req.app.locals.env as Env | undefined;
  const demoAccount = env?.DEMO_ACCOUNT
    ? { email: DEMO_EMAIL, password: DEMO_PASSWORD }
    : null;
  renderPage(req, res, next, 'login', {
    title: 'Entrar — Loja Dev',
    scripts: ['/js/auth.js'],
    data: { voltar, demoAccount },
  });
});

// Cadastrar (UI-04)
pagesRouter.get('/cadastrar', (req, res, next) => {
  const voltar = sanitizarVoltar(req.query.voltar);
  renderPage(req, res, next, 'register', {
    title: 'Criar conta — Loja Dev',
    scripts: ['/js/auth.js'],
    data: { voltar },
  });
});

// Meus pedidos (UI-05, UI-06, UI-26)
pagesRouter.get('/pedidos', async (req, res, next) => {
  try {
    const currentUser = getCurrentUser(res);
    if (!currentUser) {
      res.redirect(302, '/entrar');
      return;
    }

    const db = getPrisma(req);
    const gateway = getGateway(req);
    const expirationMinutes = getExpirationMinutes(req);
    const now = getClock(req);
    const secrets = getSecrets(req);

    let orders = await listarPedidosDoUsuario(db, currentUser.id);
    let anyChanged = false;
    for (const order of orders) {
      const changed = await expirarSeVencido(order, {
        db,
        gateway,
        expirationMinutes,
        now,
        secrets,
      });
      if (changed) {
        anyChanged = true;
      }
    }
    if (anyChanged) {
      orders = await listarPedidosDoUsuario(db, currentUser.id);
    }

    renderPage(req, res, next, 'orders', {
      title: 'Meus pedidos — Loja Dev',
      data: { orders },
    });
  } catch (err) {
    next(err);
  }
});

// Detalhe do pedido (UI-05, UI-07, UI-08, UI-09, UI-15, UI-26)
pagesRouter.get('/pedidos/:id', async (req, res, next) => {
  try {
    const currentUser = getCurrentUser(res);
    if (!currentUser) {
      const orderId = String(req.params.id ?? '');
      const candidate = `/pedidos/${encodeURIComponent(orderId)}`;
      const safeVoltar = sanitizarVoltar(candidate);
      const target = safeVoltar ? `/entrar?voltar=${safeVoltar}` : '/entrar';
      res.redirect(302, target);
      return;
    }

    const db = getPrisma(req);
    const orderId = String(req.params.id ?? '');
    let order = await buscarPedidoDoUsuario(db, currentUser.id, orderId);
    if (!order) {
      renderNotFoundPage(req, res, 'Pedido não encontrado.');
      return;
    }

    const expirationMinutes = getExpirationMinutes(req);
    const changed = await expirarSeVencido(order, {
      db,
      gateway: getGateway(req),
      expirationMinutes,
      now: getClock(req),
      secrets: getSecrets(req),
    });
    if (changed) {
      order = (await buscarPedidoDoUsuario(db, currentUser.id, orderId)) ?? order;
    }

    // Validade e QR só enquanto o pedido espera o pagamento (UI-20, UI-26)
    const expiresAt =
      order.status === 'pending'
        ? calcularExpiracaoPix(order.createdAt, expirationMinutes)
        : null;
    const qrPix =
      order.status === 'pending' && order.pixCode
        ? await qrPixDataUri(order.pixCode)
        : null;

    const env = req.app.locals.env as Env | undefined;
    renderPage(req, res, next, 'order-detail', {
      title: `Pedido #${order.id.slice(0, 8)} — Loja Dev`,
      scripts: ['/js/order.js'],
      // Sem ENABLE_SIMULATOR o bloco do simulador nem é renderizado (UI-25)
      data: {
        order,
        qrPix,
        expiresAt,
        simulatorEnabled: Boolean(env?.ENABLE_SIMULATOR),
      },
    });
  } catch (err) {
    next(err);
  }
});
