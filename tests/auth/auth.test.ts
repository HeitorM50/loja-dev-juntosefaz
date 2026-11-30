import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { parseEnv } from '../../src/config/env';
import { prisma } from '../../src/db/prisma';
import { resetAuthRateLimit } from '../../src/modules/auth/router';
import { createTestApp } from '../helpers/app';
import { limparBanco } from '../helpers/db';
import { criarUsuario } from '../helpers/factories';

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string | undefined {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const sessionCookie = cookies.find((cookie) => cookie.startsWith('connect.sid='));
  return sessionCookie?.split(';')[0];
}

describe('AUTH — Cadastro, login e sessão', () => {
  beforeEach(async () => {
    await limparBanco();
    resetAuthRateLimit();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('AUTH-01 — Cadastro válido responde 201, já deixa o usuário logado e não devolve senha nem hash', async () => {
    const { app } = createTestApp();
    const agent = request.agent(app);

    const res = await agent.post('/api/auth/register').send({
      name: 'Fulano da Silva',
      email: ' Fulano@Email.com ',
      password: 'senha1234',
    });

    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({
      id: expect.any(String),
      name: 'Fulano da Silva',
      email: 'fulano@email.com',
      createdAt: expect.any(String),
    });
    expect(res.body.user).not.toHaveProperty('password');
    expect(res.body.user).not.toHaveProperty('passwordHash');

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
  });

  it('AUTH-02 — A senha é guardada como hash bcrypt, nunca como texto', async () => {
    const { app } = createTestApp();
    await request(app).post('/api/auth/register').send({
      name: 'Fulana',
      email: 'fulana@teste.dev',
      password: 'senha1234',
    });

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'fulana@teste.dev' },
    });
    expect(user.passwordHash).not.toBe('senha1234');
    expect(user.passwordHash).toMatch(/^\$2[aby]\$/);
  });

  it('AUTH-03 — Cadastro com e-mail já usado responde 409', async () => {
    await criarUsuario({ email: 'repetido@teste.dev', password: 'senha1234' });
    const { app } = createTestApp();

    const res = await request(app).post('/api/auth/register').send({
      name: 'Outro Nome',
      email: ' Repetido@Teste.dev ',
      password: 'outrasenha',
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('AUTH-04 — Cadastro com e-mail inválido, senha com menos de 8 caracteres ou mais de 72 bytes, nome vazio ou com mais de 80 caracteres responde 400 dizendo qual campo', async () => {
    const { app } = createTestApp();

    const invalidBasic = await request(app).post('/api/auth/register').send({
      name: ' ',
      email: 'email-invalido',
      password: '1234567',
    });

    expect(invalidBasic.status).toBe(400);
    expect(invalidBasic.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      invalidBasic.body.error.details.map((detail: { field: string }) => detail.field),
    ).toEqual(expect.arrayContaining(['name', 'email', 'password']));

    // 40 caracteres multibyte ('á') = 80 bytes em UTF-8 (> 72 bytes do bcrypt)
    const passwordTooManyBytes = await request(app).post('/api/auth/register').send({
      name: 'Fulano da Silva',
      email: 'bytes@teste.dev',
      password: 'á'.repeat(40),
    });

    expect(passwordTooManyBytes.status).toBe(400);
    expect(passwordTooManyBytes.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      passwordTooManyBytes.body.error.details.map(
        (detail: { field: string }) => detail.field,
      ),
    ).toContain('password');

    const nameTooLong = await request(app).post('/api/auth/register').send({
      name: 'a'.repeat(81),
      email: 'nomelongo@teste.dev',
      password: 'senha1234',
    });

    expect(nameTooLong.status).toBe(400);
    expect(nameTooLong.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      nameTooLong.body.error.details.map((detail: { field: string }) => detail.field),
    ).toContain('name');
  });

  it('AUTH-05 — `Fulano@Email.com ` e `fulano@email.com` são o mesmo e-mail', async () => {
    await criarUsuario({ email: 'fulano@email.com', password: 'senha1234' });
    const { app } = createTestApp();

    const res = await request(app).post('/api/auth/register').send({
      name: 'Fulano',
      email: ' Fulano@Email.com ',
      password: 'outrasenha',
    });
    expect(res.status).toBe(409);
  });

  it('AUTH-06 — Login correto responde 200 e cria cookie de sessão `httpOnly` e `SameSite=Lax`', async () => {
    const user = await criarUsuario({ email: 'login@teste.dev', password: 'senha1234' });
    const { app } = createTestApp();
    const agent = request.agent(app);

    const res = await agent.post('/api/auth/login').send({
      email: ' Login@Teste.dev ',
      password: 'senha1234',
    });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(user.id);
    expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(res.headers['set-cookie'][0]).toMatch(/SameSite=Lax/i);
  });

  it('AUTH-07 — Senha errada e e-mail inexistente respondem o mesmo 401, com a mesma mensagem', async () => {
    await criarUsuario({ email: 'existente@teste.dev', password: 'senha1234' });
    const { app } = createTestApp();

    const wrongPassword = await request(app).post('/api/auth/login').send({
      email: 'existente@teste.dev',
      password: 'senhaerrada',
    });
    const missingEmail = await request(app).post('/api/auth/login').send({
      email: 'ausente@teste.dev',
      password: 'senhaerrada',
    });

    expect(wrongPassword.status).toBe(401);
    expect(missingEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(missingEmail.body);
  });

  it('AUTH-08 — `/api/auth/me` devolve o usuário logado, e sem sessão responde 401', async () => {
    const user = await criarUsuario({ email: 'me@teste.dev', password: 'senha1234' });
    const { app } = createTestApp();
    const agent = request.agent(app);

    const anonymous = await agent.get('/api/auth/me');
    expect(anonymous.status).toBe(401);

    await agent.post('/__test/login').send({ userId: user.id });
    const logged = await agent.get('/api/auth/me');
    expect(logged.status).toBe(200);
    expect(logged.body.user.id).toBe(user.id);
  });

  it('AUTH-09 — Depois do logout, `/api/auth/me` responde 401', async () => {
    const user = await criarUsuario({ email: 'logout@teste.dev', password: 'senha1234' });
    const { app } = createTestApp();
    const agent = request.agent(app);
    await agent.post('/__test/login').send({ userId: user.id });

    const logout = await agent.post('/api/auth/logout');
    expect(logout.status).toBe(204);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(401);
  });

  it('AUTH-10 — Rota protegida da API sem login responde 401', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('AUTH-11 — Mais de 10 tentativas de login em 15 minutos do mesmo IP responde 429', { timeout: 20_000 }, async () => {
    const { app } = createTestApp();

    for (let attempt = 0; attempt < 11; attempt += 1) {
      const res = await request(app).post('/api/auth/login').send({
        email: 'ratelimit@teste.dev',
        password: 'senhaerrada',
      });
      if (attempt < 10) expect(res.status).toBe(401);
      else expect(res.status).toBe(429);
    }
  });

  it('AUTH-12 — Login e cadastro com campo faltando ou de tipo errado (corpo vazio, senha como número) respondem 400', async () => {
    const { app } = createTestApp();

    const emptyRegister = await request(app).post('/api/auth/register').send({});
    expect(emptyRegister.status).toBe(400);
    expect(emptyRegister.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      emptyRegister.body.error.details.map((detail: { field: string }) => detail.field),
    ).toEqual(expect.arrayContaining(['name', 'email', 'password']));

    const numberPasswordRegister = await request(app).post('/api/auth/register').send({
      name: 'Fulano',
      email: 'tipo@teste.dev',
      password: 12345678,
    });
    expect(numberPasswordRegister.status).toBe(400);
    expect(numberPasswordRegister.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      numberPasswordRegister.body.error.details.map(
        (detail: { field: string }) => detail.field,
      ),
    ).toContain('password');

    const emptyLogin = await request(app).post('/api/auth/login').send({});
    expect(emptyLogin.status).toBe(400);
    expect(emptyLogin.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      emptyLogin.body.error.details.map((detail: { field: string }) => detail.field),
    ).toEqual(expect.arrayContaining(['email', 'password']));

    const numberPasswordLogin = await request(app).post('/api/auth/login').send({
      email: 'tipo@teste.dev',
      password: 12345678,
    });
    expect(numberPasswordLogin.status).toBe(400);
    expect(numberPasswordLogin.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      numberPasswordLogin.body.error.details.map(
        (detail: { field: string }) => detail.field,
      ),
    ).toContain('password');
  });

  it('AUTH-13 — Depois do login, o identificador da sessão muda (proteção contra session fixation)', async () => {
    const previousUser = await criarUsuario({
      email: 'anterior@teste.dev',
      password: 'senha1234',
    });
    const targetUser = await criarUsuario({
      email: 'alvo@teste.dev',
      password: 'senha1234',
    });
    const { app } = createTestApp();
    const agent = request.agent(app);

    const beforeRes = await agent
      .post('/__test/login')
      .send({ userId: previousUser.id });
    expect(beforeRes.status).toBe(200);
    const cookieBefore = extractSessionCookie(beforeRes.headers['set-cookie']);
    expect(cookieBefore).toMatch(/^connect\.sid=/);

    const loginRes = await agent.post('/api/auth/login').send({
      email: targetUser.email,
      password: 'senha1234',
    });
    expect(loginRes.status).toBe(200);
    const cookieAfter = extractSessionCookie(loginRes.headers['set-cookie']);
    expect(cookieAfter).toMatch(/^connect\.sid=/);
    expect(cookieAfter).not.toBe(cookieBefore);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(targetUser.id);
  });

  it('AUTH-14 — O login devolve só id, nome, e-mail e data de criação, nunca a senha nem o hash', async () => {
    const user = await criarUsuario({
      name: 'Maria Clara',
      email: 'maria@teste.dev',
      password: 'senha-super-secreta',
    });
    const { app } = createTestApp();

    const res = await request(app).post('/api/auth/login').send({
      email: 'maria@teste.dev',
      password: 'senha-super-secreta',
    });

    expect(res.status).toBe(200);
    expect(Object.keys(res.body.user).sort()).toEqual([
      'createdAt',
      'email',
      'id',
      'name',
    ]);
    expect(res.body.user).toEqual({
      id: user.id,
      name: 'Maria Clara',
      email: 'maria@teste.dev',
      createdAt: expect.any(String),
    });
    expect(res.body.user).not.toHaveProperty('password');
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(res.body)).not.toContain('senha-super-secreta');
    expect(JSON.stringify(res.body)).not.toContain(user.passwordHash);
  });

  it('AUTH-15 — O logout apaga a sessão no servidor (reenviar o cookie antigo responde 401), e logout sem estar logado responde 204', async () => {
    const user = await criarUsuario({
      email: 'destroy@teste.dev',
      password: 'senha1234',
    });
    const { app } = createTestApp();
    const agent = request.agent(app);

    const loginRes = await agent.post('/api/auth/login').send({
      email: user.email,
      password: 'senha1234',
    });
    expect(loginRes.status).toBe(200);
    const oldCookie = extractSessionCookie(loginRes.headers['set-cookie']);
    expect(oldCookie).toMatch(/^connect\.sid=/);

    const beforeRows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count FROM "session"
    `;
    expect(beforeRows[0].count).toBe(1);

    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(204);

    const replayMe = await request(app)
      .get('/api/auth/me')
      .set('Cookie', oldCookie!);
    expect(replayMe.status).toBe(401);

    const afterRows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count FROM "session"
    `;
    expect(afterRows[0].count).toBe(0);

    const anonymousLogout = await request(app).post('/api/auth/logout');
    expect(anonymousLogout.status).toBe(204);
  });

  it('AUTH-16 — Mais de 10 cadastros em 15 minutos do mesmo IP respondem 429', { timeout: 20_000 }, async () => {
    const { app } = createTestApp();

    for (let attempt = 0; attempt < 11; attempt += 1) {
      const res = await request(app).post('/api/auth/register').send({
        name: `Usuario ${attempt}`,
        email: `cadastro${attempt}@teste.dev`,
        password: 'senha1234',
      });
      if (attempt < 10) {
        expect(res.status).toBe(201);
      } else {
        expect(res.status).toBe(429);
        expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');
      }
    }
  });

  it('AUTH-17 — E-mail com mais de 254 caracteres responde 400, e senha acima de 72 bytes no login responde o mesmo 401 de senha errada', async () => {
    const { app } = createTestApp();
    // E-mail sintaticamente válido porém com 268 caracteres (> 254)
    const longEmail = `${'a'.repeat(60)}@${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(20)}.com`;
    expect(longEmail.length).toBeGreaterThan(254);

    const registerLongEmail = await request(app).post('/api/auth/register').send({
      name: 'Email Longo',
      email: longEmail,
      password: 'senha1234',
    });
    expect(registerLongEmail.status).toBe(400);
    expect(registerLongEmail.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      registerLongEmail.body.error.details.map(
        (detail: { field: string }) => detail.field,
      ),
    ).toContain('email');

    const loginLongEmail = await request(app).post('/api/auth/login').send({
      email: longEmail,
      password: 'senha1234',
    });
    expect(loginLongEmail.status).toBe(400);
    expect(loginLongEmail.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      loginLongEmail.body.error.details.map((detail: { field: string }) => detail.field),
    ).toContain('email');

    // Usuário com senha de exatamente 72 bytes ('á'.repeat(36)): tentar logar com 'á'.repeat(40)
    // (80 bytes, mesmos 72 primeiros bytes) deve responder o mesmo 401 de senha errada
    await criarUsuario({
      email: 'limite72@teste.dev',
      password: 'á'.repeat(36),
    });

    const wrongPassword = await request(app).post('/api/auth/login').send({
      email: 'limite72@teste.dev',
      password: 'senha-errada-qualquer',
    });
    const over72Bytes = await request(app).post('/api/auth/login').send({
      email: 'limite72@teste.dev',
      password: 'á'.repeat(40),
    });

    expect(wrongPassword.status).toBe(401);
    expect(over72Bytes.status).toBe(401);
    expect(over72Bytes.body).toEqual(wrongPassword.body);
  });

  it('AUTH-18 — Com TRUST_PROXY desligado (padrão), trocar o cabeçalho X-Forwarded-For não burla o limite de tentativas de login', { timeout: 20_000 }, async () => {
    const baseEnv: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgresql://loja:loja@localhost:5432/loja',
      JSF_API_URL: 'https://www.juntosefaz.com.br/gateway/api/v1',
      JSF_API_TOKEN: 'token-de-teste',
      SESSION_SECRET: 'segredo-sessao-com-mais-de-32-caracteres-ok',
      WEBHOOK_SECRET: 'segredo-webhook-com-mais-de-32-caracteres-ok',
      APP_URL: 'http://localhost:3000',
      PORT: '3000',
      NODE_ENV: 'test',
    };
    expect(parseEnv(baseEnv).TRUST_PROXY).toBe(false);
    expect(parseEnv({ ...baseEnv, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false);
    expect(parseEnv({ ...baseEnv, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);

    const { app } = createTestApp();

    for (let attempt = 0; attempt < 11; attempt += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', `203.0.113.${attempt + 1}`)
        .send({
          email: 'spoof@teste.dev',
          password: 'senhaerrada',
        });

      if (attempt < 10) {
        expect(res.status).toBe(401);
      } else {
        expect(res.status).toBe(429);
        expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');
      }
    }
  });
});
