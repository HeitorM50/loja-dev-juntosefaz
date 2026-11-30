import bcrypt from 'bcryptjs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD } from '../../src/config/demo';
import { parseEnv } from '../../src/config/env';
import { prisma } from '../../src/db/prisma';
import { resetAuthRateLimit } from '../../src/modules/auth/router';
import { runSeed, seedDemoAccount } from '../../prisma/seed';
import { createTestApp } from '../helpers/app';
import { limparBanco } from '../helpers/db';
import { criarUsuario } from '../helpers/factories';

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string | undefined {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const sessionCookie = cookies.find((cookie) =>
    cookie.startsWith('connect.sid='),
  );
  return sessionCookie?.split(';')[0];
}

describe('DEMO — Conta de demonstração', () => {
  beforeEach(async () => {
    await limparBanco();
    resetAuthRateLimit();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('DEMO-01 — Com `DEMO_ACCOUNT=true`, o seed cria a conta de demonstração ou corrige o nome e a senha dela; desligado, não cria e não apaga', async () => {
    const validBase: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgresql://loja:loja@localhost:5432/loja',
      JSF_API_URL: 'https://www.juntosefaz.com.br/gateway/api/v1',
      JSF_API_TOKEN: 'token-de-teste',
      SESSION_SECRET: 'segredo-sessao-com-mais-de-32-caracteres-ok',
      WEBHOOK_SECRET: 'segredo-webhook-com-mais-de-32-caracteres-ok',
      APP_URL: 'http://localhost:3000',
      PORT: '3000',
      NODE_ENV: 'test',
    };

    // Parse da variável DEMO_ACCOUNT em env.ts (mesmo comportamento do TRUST_PROXY)
    expect(parseEnv(validBase).DEMO_ACCOUNT).toBe(false);
    expect(parseEnv({ ...validBase, DEMO_ACCOUNT: '' }).DEMO_ACCOUNT).toBe(
      false,
    );
    expect(parseEnv({ ...validBase, DEMO_ACCOUNT: 'false' }).DEMO_ACCOUNT).toBe(
      false,
    );
    expect(parseEnv({ ...validBase, DEMO_ACCOUNT: '0' }).DEMO_ACCOUNT).toBe(
      false,
    );
    expect(parseEnv({ ...validBase, DEMO_ACCOUNT: 'true' }).DEMO_ACCOUNT).toBe(
      true,
    );
    expect(parseEnv({ ...validBase, DEMO_ACCOUNT: '1' }).DEMO_ACCOUNT).toBe(
      true,
    );
    expect(() =>
      parseEnv({ ...validBase, DEMO_ACCOUNT: 'invalido' }),
    ).toThrow(/DEMO_ACCOUNT/);
    expect(() =>
      parseEnv({ ...validBase, DEMO_ACCOUNT: 'yes' }),
    ).toThrow(/DEMO_ACCOUNT/);
    await expect(
      runSeed(prisma, { demoAccount: 'yes' }),
    ).rejects.toThrow(/DEMO_ACCOUNT/);

    // Desligado: não cria a conta
    await seedDemoAccount(prisma, false);
    const absent = await prisma.user.findUnique({
      where: { email: DEMO_EMAIL },
    });
    expect(absent).toBeNull();

    // Ligado: cria a conta com e-mail, nome e hash bcrypt da senha
    await seedDemoAccount(prisma, true);
    const created = await prisma.user.findUnique({
      where: { email: DEMO_EMAIL },
    });
    expect(created).not.toBeNull();
    expect(created!.name).toBe(DEMO_NAME);
    expect(created!.passwordHash).not.toBe(DEMO_PASSWORD);
    expect(created!.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(await bcrypt.compare(DEMO_PASSWORD, created!.passwordHash)).toBe(
      true,
    );

    // Idempotente: rodar duas vezes não duplica
    await seedDemoAccount(prisma, true);
    const count = await prisma.user.count({ where: { email: DEMO_EMAIL } });
    expect(count).toBe(1);

    // Corrige nome e senha se alguém tiver alterado
    const alteredHash = await bcrypt.hash('senha-alterada-manualmente', 10);
    await prisma.user.update({
      where: { email: DEMO_EMAIL },
      data: { name: 'Nome Alterado', passwordHash: alteredHash },
    });

    await seedDemoAccount(prisma, true);
    const restored = await prisma.user.findUniqueOrThrow({
      where: { email: DEMO_EMAIL },
    });
    expect(restored.name).toBe(DEMO_NAME);
    expect(await bcrypt.compare(DEMO_PASSWORD, restored.passwordHash)).toBe(
      true,
    );

    // Desligado depois de existir: não apaga a conta
    await seedDemoAccount(prisma, false);
    const stillThere = await prisma.user.findUnique({
      where: { email: DEMO_EMAIL },
    });
    expect(stillThere).not.toBeNull();
  });

  it('DEMO-02 — A tela `/entrar` mostra o quadro "conta de demonstração", com e-mail, senha e o botão "entrar como demo", só quando a conta demo está ligada', async () => {
    // Ligada: mostra quadro com e-mail, senha e botão "entrar como demo"
    const { app: appOn } = createTestApp({ env: { DEMO_ACCOUNT: true } });
    const resOn = await request(appOn).get('/entrar');

    expect(resOn.status).toBe(200);
    expect(resOn.text).toMatch(/conta de demonstração/i);
    expect(resOn.text).toContain(DEMO_EMAIL);
    expect(resOn.text).toContain(DEMO_PASSWORD);
    expect(resOn.text).toMatch(/entrar como demo/i);
    expect(resOn.text).toContain('data-demo-login');
    expect(resOn.text).toContain('/js/auth.js');

    // A página de cadastro não muda (não mostra o quadro demo)
    const registerOn = await request(appOn).get('/cadastrar');
    expect(registerOn.status).toBe(200);
    expect(registerOn.text).not.toMatch(/conta de demonstração/i);
    expect(registerOn.text).not.toContain('data-demo-login');

    // Desligada: o quadro não existe no HTML
    const { app: appOff } = createTestApp({ env: { DEMO_ACCOUNT: false } });
    const resOff = await request(appOff).get('/entrar');

    expect(resOff.status).toBe(200);
    expect(resOff.text).not.toMatch(/conta de demonstração/i);
    expect(resOff.text).not.toContain(DEMO_EMAIL);
    expect(resOff.text).not.toContain(DEMO_PASSWORD);
    expect(resOff.text).not.toMatch(/entrar como demo/i);
    expect(resOff.text).not.toContain('data-demo-login');
  });

  it('DEMO-03 — O botão "entrar como demo" faz o login normal na conta demo (sessão nova, mesmo limite de tentativas)', { timeout: 20_000 }, async () => {
    await seedDemoAccount(prisma, true);

    const { app } = createTestApp({ env: { DEMO_ACCOUNT: true } });
    const agent = request.agent(app);

    // Garante sessão prévia para confirmar que o login gera uma sessão nova (session fixation)
    const preLogin = await agent
      .post('/__test/login')
      .send({ userId: '00000000-0000-0000-0000-000000000099' });
    expect(preLogin.status).toBe(200);
    const oldSid = extractSessionCookie(preLogin.headers['set-cookie']);
    expect(oldSid).toBeDefined();

    const loginRes = await agent.post('/api/auth/login').send({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
    });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user).toEqual({
      id: expect.any(String),
      name: DEMO_NAME,
      email: DEMO_EMAIL,
      createdAt: expect.any(String),
    });
    expect(loginRes.body.user).not.toHaveProperty('password');
    expect(loginRes.body.user).not.toHaveProperty('passwordHash');

    const newSid = extractSessionCookie(loginRes.headers['set-cookie']);
    expect(newSid).toBeDefined();
    expect(newSid).not.toBe(oldSid);

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe(DEMO_EMAIL);
    expect(meRes.body.user.name).toBe(DEMO_NAME);

    // Mesmo limite de tentativas (10 tentativas na janela; já houve 1 acima)
    for (let i = 0; i < 9; i++) {
      const attempt = await request(app).post('/api/auth/login').send({
        email: DEMO_EMAIL,
        password: DEMO_PASSWORD,
      });
      expect(attempt.status).toBe(200);
    }

    const blocked = await request(app).post('/api/auth/login').send({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
  });

  it('DEMO-04 — Com a conta demo desligada, o login dela é recusado (401), mesmo que ela exista no banco', async () => {
    // Conta demo já existe no banco (criada antes quando a flag estava ligada)
    await seedDemoAccount(prisma, true);

    const { app } = createTestApp({ env: { DEMO_ACCOUNT: false } });

    const demoLogin = await request(app).post('/api/auth/login').send({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
    });
    const unknownLogin = await request(app).post('/api/auth/login').send({
      email: 'nao-existe@teste.dev',
      password: DEMO_PASSWORD,
    });

    expect(demoLogin.status).toBe(401);
    expect(demoLogin.body).toEqual(unknownLogin.body);
    expect(demoLogin.body.error.code).toBe('UNAUTHENTICATED');

    // A conta continua no banco (não foi apagada)
    const demoUser = await prisma.user.findUnique({
      where: { email: DEMO_EMAIL },
    });
    expect(demoUser).not.toBeNull();
  });

  it('DEMO-05 — O seed completo cria os produtos e a conta demo sem apagar nada', async () => {
    const existingUser = await criarUsuario({
      name: 'Cliente Existente',
      email: 'cliente@teste.dev',
      password: 'senha-segura-123',
    });

    await runSeed(prisma, { demoAccount: true });

    const firstProducts = await prisma.product.findMany({
      orderBy: { slug: 'asc' },
    });
    const firstUsers = await prisma.user.findMany({
      orderBy: { email: 'asc' },
    });

    expect(firstProducts).toHaveLength(5);
    expect(firstUsers).toHaveLength(2);
    expect(firstUsers.map((u) => u.email)).toEqual(
      [existingUser.email, DEMO_EMAIL].sort(),
    );

    // Rodar de novo mantém tudo sem duplicar nem apagar
    await runSeed(prisma, { demoAccount: true });

    const secondProducts = await prisma.product.findMany({
      orderBy: { slug: 'asc' },
    });
    const secondUsers = await prisma.user.findMany({
      orderBy: { email: 'asc' },
    });

    expect(secondProducts).toHaveLength(5);
    expect(secondUsers).toHaveLength(2);
    expect(secondUsers.map((u) => u.email)).toEqual(
      [existingUser.email, DEMO_EMAIL].sort(),
    );
  });
});
