# Gateway Juntos Se Faz — notas de reconhecimento

> Levantado em 2026-11-27 navegando em https://www.juntosefaz.com.br/gateway
> (landing, `/gateway/docs` e painel da conta).

## Visão geral

- API REST, JSON, autenticação `Authorization: Bearer <token>`.
- **Base URL:** `https://www.juntosefaz.com.br/gateway/api/v1`
- 20 recursos × 14 operações (282 no total): `payments`, `pix`, `charges`,
  `customers`, `orders`, `subscriptions`, `invoices`, `refunds`, `transfers`,
  `payouts`, `cards`, `payment-links`, `webhooks`, `disputes`, `transactions`,
  `recipients`, `plans`, `coupons`, `products`, `checkout-sessions`.
- Utilitários: `GET /balance`, `GET /health`.
- Rate limit: 120 req/min por IP.

## Comportamento do staging (o ponto mais importante)

O staging é um **mock sem estado**:

- "Operações simuladas, sem persistência. IDs não precisam existir."
- `POST` de criação devolve o recurso com `id`, `status`, `environment`,
  `simulated: true` e `created_at` — **mas não grava nada**.
- `GET /payments/:id` devolve o ID informado sem consultar nada; o status volta
  como `pending`.
- Na criação, o campo `status` do corpo define o resultado:
  `pending | approved | declined | failed` (qualquer outro valor → `pending`).
- Com `method: "pix"`, a resposta inclui `pix_code` (não pagável).
- Nenhum campo é obrigatório; só o `POST` de criação valida `amount`
  (número finito positivo, senão `422 { "error": "invalid_amount" }`).
- Não há validação de transição de estado nem de existência de IDs.
- Campos desconhecidos são ignorados.

### Ações sobre um pagamento (todas `POST /payments/:id/<ação>`, sem checar estado)

| Ação      | Status retornado |
| --------- | ---------------- |
| `approve` | `approved`       |
| `decline` | `declined`       |
| `cancel`  | `cancelled`      |
| `capture` | `captured`       |
| `refund`  | `refunded`       |
| `expire`  | `expired`        |
| `retry`   | `pending`        |
| `confirm` | `confirmed`      |

### Webhooks

`/webhooks` é só mais um recurso CRUD simulado. **Nada na documentação indica
que o gateway envie POSTs para uma URL nossa.**

## Erros documentados

| HTTP | Significado                         |
| ---- | ----------------------------------- |
| 400  | JSON inválido                       |
| 401  | Token ausente ou inválido           |
| 404  | Rota inexistente                    |
| 413  | Corpo acima de 32 KB                |
| 422  | `invalid_amount` (criação)          |
| 429  | Rate limit (formato varia)          |
| 500  | Erro interno                        |
| 503  | Token do servidor não configurado   |

## Implicações para o projeto

1. **Nosso banco é a fonte da verdade.** Como o gateway não persiste nada, o
   status do pagamento precisa viver no nosso Postgres; consultar o gateway
   não devolve o estado real.
2. **As transições de estado são responsabilidade nossa.** Precisamos
   implementar e testar a máquina de estados (ex.: não estornar o que não foi
   aprovado), porque o gateway aceita qualquer coisa.
3. **Webhook precisa ser simulado do nosso lado**, se quisermos o diferencial.
4. **Acesso:** a conta está "Pendente — aguardando ativação". O token só
   aparece depois de um **pagamento único de R$ 3,90 via Pix**, com nome e CPF.
