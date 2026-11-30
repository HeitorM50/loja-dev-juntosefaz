# Validação do gateway Juntos Se Faz

- **Data:** 2026-11-30T04:05:27.988Z
- **Base URL:** `https://www.juntosefaz.com.br/gateway/api/v1`
- **Ambiente:** staging (sem dinheiro real)
- **Resultado:** 14/14 verificações aprovadas (12 chamadas, média de 231 ms, mín. 160 ms, máx. 834 ms)

## Resultados das verificações

| Verificação | Esperado | Obtido | ✓/✗ |
| --- | --- | --- | :---: |
| `GET /health` | 200 | 200 (834 ms) | ✓ |
| `POST /payments` (Pix) | 201 com `id`, `pix_code` e `status: "pending"` | 201, id=presente, pix_code=presente, status="pending" | ✓ |
| `POST /payments` com `status: "approved"` na criação | 201 com `status: "approved"` | 201, status="approved" | ✓ |
| `POST /payments/:id/approve` | 200 com `status: "approved"` | 200, status="approved" | ✓ |
| Amnésia (`GET /payments/:id` após aprovação) | 200 com `status: "pending"` (sem persistência) | 200, status="pending" | ✓ |
| `POST /payments/:id/decline` | 200 com `status: "declined"` | 200, status="declined" | ✓ |
| `POST /payments/:id/refund` | 200 com `status: "refunded"` | 200, status="refunded" | ✓ |
| Sem validação de transição (estornar pagamento recusado) | 200 com `status: "refunded"` | 200, status="refunded" | ✓ |
| `POST /payments/:id/cancel` | 200 com `status: "cancelled"` | 200, status="cancelled" | ✓ |
| `POST /payments` com `amount: 0` | 422 com `error: "invalid_amount"` | 422, error="invalid_amount" | ✓ |
| Token inválido (`Authorization` com credencial incorreta) | 401 | 401 | ✓ |
| Rota inexistente (`GET /rota-inexistente-validacao`) | 404 | 404 | ✓ |
| JSON malformado (`POST /payments`) | 400 | 400 | ✓ |
| Tempo de resposta médio | < 5000 ms (limite do cliente) | 231 ms (mín. 160 ms, máx. 834 ms em 12 chamadas) | ✓ |

## Limitações do staging e como contornamos

| Limitação observada no staging | Como a Loja Dev contorna |
| --- | --- |
| **Sem persistência (amnésia):** `GET /payments/:id` devolve `pending` mesmo logo após aprovar o pagamento. | O **PostgreSQL é a fonte da verdade** do status dos pedidos; o gateway é chamado para executar ações, não para consultar estado. |
| **Aceita qualquer transição:** estornar um pagamento recusado responde `200` com `refunded`. | A **máquina de estados é nossa** (`src/domain/payment-status.ts` + `transicionarPedido()`), recusando transições proibidas com `409 INVALID_TRANSITION`. |
| **Pix não pagável:** o `pix_code` retornado é simulado e não liquida dinheiro real. | O **simulador de pagamento** (`POST /api/orders/:id/simular-pagamento`) permite aprovar ou recusar compras no ambiente de testes. |
| **Sem webhooks reais:** o staging não envia notificações HTTP de mudança de status para a loja. | O simulador envia um **webhook assinado (HMAC-SHA256)** para o receptor real `POST /webhooks/juntosefaz`, com verificação em tempo constante e idempotência por `event_id`. |
| **Rate limit de 120 req/min:** excesso de chamadas retorna `429`. | O cliente aplica **nova tentativa segura (D34)** apenas na criação do Pix e somente em `429` (respeitando `Retry-After` em segundos ou data HTTP, até 2 s) e falha de conexão ou de DNS antes do envio (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`), no máximo 2 vezes esperando 300 ms e depois 900 ms. |

---

> Gerado automaticamente por `scripts/validar-gateway.ts` (lê `JSF_API_TOKEN` apenas do ambiente e nunca registra o token).
