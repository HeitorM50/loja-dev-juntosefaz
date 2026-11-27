import type TestAgent from 'supertest/lib/agent';

// Autentica um agente Supertest usando a rota exclusiva de testes (NODE_ENV=test)
export async function loginComo(
  agent: TestAgent,
  user: { id: string },
): Promise<void> {
  const res = await agent.post('/__test/login').send({ userId: user.id });
  if (res.status !== 200) {
    throw new Error(
      `Falha ao autenticar usuário de teste: status ${res.status}`,
    );
  }
}
