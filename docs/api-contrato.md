# Contrato da API — Loja Dev

> Fonte única das rotas, corpos e respostas. Fica **congelado** depois da fundação
> (decisão D10): quem precisar mudar abre um pedido de decisão antes.

## Convenções

- JSON em todas as rotas `/api/*`. Telas EJS ficam fora de `/api`.
- Dinheiro sempre em **centavos inteiros** (`priceCents`, `amountCents`). O gateway recebe
  reais (`39.9`) só dentro do cliente do gateway (D8).
- IDs de usuário e pedido são UUID. ID malformado → `400`.
- Rotas marcadas com 🔒 exigem sessão. Sem sessão → `401`.
- Recurso de outro usuário responde `404` (não `403`), para não revelar que existe.

### Formato de erro (todas as rotas)

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Dados inválidos", "details": [{ "field": "email", "message": "E-mail inválido" }] } }
```

| HTTP | `code`                    | Quando                                         |
| ---- | ------------------------- | ---------------------------------------------- |
| 400  | `VALIDATION_ERROR`        | Corpo, query ou parâmetro fora do formato      |
| 400  | `INVALID_JSON`            | JSON malformado                                |
| 401  | `UNAUTHENTICATED`         | Sem sessão / login inválido                    |
| 401  | `INVALID_SIGNATURE`       | Webhook com assinatura ausente ou errada       |
| 403  | `PAYMENT_NOT_APPROVED`    | Download de pedido não aprovado                |
| 404  | `NOT_FOUND`               | Recurso inexistente ou de outro usuário        |
| 409  | `EMAIL_TAKEN`             | Cadastro com e-mail já usado                   |
| 409  | `INVALID_TRANSITION`      | Mudança de status proibida                     |
| 413  | `PAYLOAD_TOO_LARGE`       | Corpo acima do limite                          |
| 429  | `TOO_MANY_REQUESTS`       | Rate limit                                     |
| 502  | `PAYMENT_PROVIDER_ERROR`  | Gateway fora do ar, recusou a credencial etc.  |
| 500  | `INTERNAL_ERROR`          | Erro inesperado (mensagem genérica, sem stack) |

> Falhas do gateway (indisponível, credencial, validação ou erro de integração) chegam ao cliente como `502 PAYMENT_PROVIDER_ERROR` com mensagem amigável. O tipo exato fica só no log.

## Status do pedido

`pending` · `approved` · `declined` · `failed` · `expired` · `refunded` · `cancelled`

| De        | Para permitido                                           |
| --------- | -------------------------------------------------------- |
| `pending` | `approved`, `declined`, `failed`, `expired`, `cancelled` |
| `approved`| `refunded`                                               |
| demais    | nenhum (estados finais)                                  |

Mesmo status de novo → "sem mudança" (não é erro e não grava histórico).

## Rotas

### Utilitários

| Método | Rota      | Resposta                                     |
| ------ | --------- | -------------------------------------------- |
| GET    | `/health` | `200 { "status": "ok", "db": "ok" }` ou `503 { "status": "error", "db": "down" }` |
| GET    | `/api/docs` | Swagger UI (tarefa #6)                     |

### Autenticação

| Método | Rota                 | Corpo                         | Sucesso                         | Erros            |
| ------ | -------------------- | ----------------------------- | ------------------------------- | ---------------- |
| POST   | `/api/auth/register` | `{ name, email, password }`   | `201 { user }` + sessão criada  | 400, 409, 429    |
| POST   | `/api/auth/login`    | `{ email, password }`         | `200 { user }` + cookie         | 400, 401, 429    |
| POST   | `/api/auth/logout`   | —                             | `204`                           | —                |
| GET    | `/api/auth/me` 🔒     | —                             | `200 { user }`                  | 401              |

- `user` = `{ id, name, email, createdAt }`. Nunca inclui senha ou hash.
- Regras: `name` 2–80 caracteres; `email` válido, salvo em minúsculas e sem espaços;
  `password` 8 caracteres a 72 bytes UTF-8 (o bcrypt ignora o que passa de 72 bytes; e-mail com no máximo 254 caracteres).
- Cookie de sessão: `httpOnly`, `SameSite=Lax`, `Secure` em produção.

### Produtos (públicos)

| Método | Rota                   | Sucesso                         | Erros |
| ------ | ---------------------- | ------------------------------- | ----- |
| GET    | `/api/products`        | `200 { products: Product[] }`   | —     |
| GET    | `/api/products/:slug`  | `200 { product }`               | 404   |

`Product` = `{ id, slug, title, description, priceCents }`. O arquivo do download não
aparece na API.

### Pedidos 🔒

| Método | Rota                                | Corpo                                   | Sucesso                                    | Erros                    |
| ------ | ----------------------------------- | --------------------------------------- | ------------------------------------------ | ------------------------ |
| POST   | `/api/orders`                       | `{ productSlug, payer: { name, email }, acceptTerms: true }` | `201 { order }` (status `pending`, `pixCode`, `payer`) | 400, 401, 404, 429, 502 |
| GET    | `/api/orders`                       | —                                       | `200 { orders: Order[] }` (mais novo antes) | 401                    |
| GET    | `/api/orders/:id`                   | —                                       | `200 { order }` com `history`              | 400, 401, 404            |
| POST   | `/api/orders/:id/refund`            | —                                       | `200 { order }` (status `refunded`)        | 400, 401, 404, 409, 502  |
| POST   | `/api/orders/:id/cancel`            | —                                       | `200 { order }` (status `cancelled`)       | 400, 401, 404, 409, 502  |
| POST   | `/api/orders/:id/simulate-payment`  | `{ result: "approved" \| "declined" }` | `202 { order }` (só com `ENABLE_SIMULATOR=true`) | 400, 401, 404, 409, 502  |
| GET    | `/api/orders/:id/download`          | —                                       | `200` arquivo (`Content-Disposition: attachment`) | 400, 401, 403, 404 |

`Order` = `{ id, status, amountCents, pixCode, expiresAt, payer: { name, email } | null, product: { slug, title }, createdAt, updatedAt, history? }`
`history` = `[{ from, to, source: "api" | "webhook" | "gateway", createdAt }]`

- `expiresAt`: data/hora ISO até quando o Pix é válido (`createdAt + PIX_EXPIRATION_MINUTES`, padrão 30 min) para pedidos `pending`; `null` nos demais status. Ao consultar pedidos (`GET /api/orders`, `GET /api/orders/:id` e telas `/pedidos`, `/pedidos/:id`), se um pedido `pending` estiver vencido (`expiresAt < agora`), a loja chama `/expire` no gateway e transiciona para `expired` (origem `gateway`); se o gateway falhar, o pedido permanece `pending` para nova tentativa na próxima consulta.
- `payer.name`: 2–80 caracteres após trim; `payer.email`: válido, até 254 caracteres, normalizado (trim + minúsculas); `acceptTerms`: literal `true` (faltando ou `false` → `400 VALIDATION_ERROR` com `details[].field` em `payer.name`, `payer.email`, `acceptTerms`). Pedidos antigos sem pagador retornam `payer: null`.
- O preço vem **sempre do banco**. Qualquer `amount`/`price` no corpo é ignorado.
- Se o gateway falhar na criação, o pedido fica gravado como `failed` e a resposta é `502`.

### Webhook (chamado pelo "gateway"; no nosso caso, pelo simulador)

`POST /webhooks/juntosefaz`

- Cabeçalho `X-Signature: sha256=<hex>`: HMAC-SHA256 do **corpo bruto** com `WEBHOOK_SECRET`.
- Corpo:

```json
{ "event_id": "evt_...", "type": "payment.approved", "payment_id": "payments_...", "occurred_at": "2026-11-28T12:00:00Z" }
```

- `type`: `payment.approved` · `payment.declined` · `payment.failed` · `payment.expired` · `payment.refunded`

| Situação                           | Resposta                                      | Efeito                    |
| ---------------------------------- | --------------------------------------------- | ------------------------- |
| Assinatura válida, evento novo     | `200 { "received": true }`                    | Aplica a transição        |
| Mesmo `event_id` de novo           | `200 { "received": true, "duplicate": true }` | Nada                      |
| `payment_id` desconhecido          | `200 { "received": true, "ignored": "unknown_payment" }` | Nada, registra o evento |
| Transição proibida                 | `200 { "received": true, "ignored": "invalid_transition" }` | Nada            |
| Assinatura ausente/errada          | `401 INVALID_SIGNATURE`                       | Nada                      |
| Corpo fora do formato              | `400 VALIDATION_ERROR`                        | Nada                      |

### Simulador (D5, D42, D43)

`POST /api/orders/:id/simulate-payment` com `{ "result": "approved" | "declined" }` faz o papel do banco + gateway.

**Disponível só com `ENABLE_SIMULATOR=true`** (padrão `false`; deixe desligado em produção real).
Desligado, a rota responde `404 NOT_FOUND`, igual a uma rota inexistente (inclusive sem login), sem
chamar o gateway nem enviar webhook, e a tela do pedido não mostra os botões de simular.
A rota antiga `POST /api/orders/:id/simular-pagamento` (`{ resultado: "aprovado" | "recusado" }`) não existe mais.

Com o simulador ligado:

1. Confere dono e status `pending` (senão `404`/`409`).
   Se o Pix já passou do prazo (`PIX_EXPIRATION_MINUTES`), expira no gateway, marca `expired` e responde `409`, sem aprovar (WH-20).
2. Chama `POST /payments/:paymentId/approve` (ou `/decline`) na Juntos Se Faz.
3. Monta o evento, assina com `WEBHOOK_SECRET` e envia para o nosso `/webhooks/juntosefaz`.

## Telas (EJS)

| Rota             | Login | Mostra                                                               |
| ---------------- | ----- | -------------------------------------------------------------------- |
| `/`              | não   | Catálogo                                                             |
| `/produtos/:slug`| não   | Detalhe e botão Comprar                                              |
| `/entrar`        | não   | Formulário de login (`?voltar=` para voltar ao produto)              |
| `/cadastrar`     | não   | Formulário de cadastro                                               |
| `/pedidos`       | sim   | Meus pedidos com selo de status                                      |
| `/pedidos/:id`   | sim   | Status, Pix simulado, botões de simular, Baixar quando aprovado      |

Rótulos de status nas telas: `pending` Aguardando pagamento · `approved` Pago ·
`declined` Recusado · `failed` Falhou · `expired` Expirado · `refunded` Estornado ·
`cancelled` Cancelado.

## Banco (Prisma, resumo)

- `User` (id, name, email único, passwordHash, createdAt)
- `Product` (id, slug único, title, description, priceCents, fileName, active)
- `Order` (id, userId, productId, amountCents, status, gatewayPaymentId único, pixCode, createdAt, updatedAt)
- `OrderEvent` (id, orderId, from, to, source, createdAt): o histórico de transações
- `WebhookEvent` (eventId PK, paymentId, type, outcome, receivedAt): idempotência
- `session`: tabela de sessões (connect-pg-simple)

## Variáveis de ambiente

| Variável           | Exemplo                                      | Uso                        |
| ------------------ | -------------------------------------------- | -------------------------- |
| `DATABASE_URL`     | `postgresql://loja:loja@localhost:5432/loja` | Banco                      |
| `JSF_API_URL`      | `https://www.juntosefaz.com.br/gateway/api/v1` | Gateway                  |
| `JSF_API_TOKEN`    | — (segredo)                                  | Gateway                    |
| `SESSION_SECRET`   | — (segredo, ≥ 32 caracteres)                 | Assinar cookie de sessão   |
| `WEBHOOK_SECRET`   | — (segredo, ≥ 32 caracteres)                 | HMAC do webhook            |
| `APP_URL`          | `http://localhost:3000`                      | Simulador chama o webhook  |
| `PORT`             | `3000`                                       | Porta do app               |
| `NODE_ENV`         | `development`                                | Ambiente                   |
| `TRUST_PROXY`      | `false`                                      | `true` só atrás de proxy reverso (ex.: Caddy na EC2) |
