#!/usr/bin/env bash
# Sobe, derruba ou mostra os logs do app usado pelo E2E (tarefa #10).
#   e2e/app.sh up     → monta a imagem de produção e liga banco + app + Caddy na porta 3100
#   e2e/app.sh down   → desliga e apaga tudo (banco incluso)
#   e2e/app.sh logs   → logs do app
# O token real vem do ambiente (JSF_API_TOKEN). Localmente:
#   (set -a; . ./.env; set +a; e2e/app.sh up)
set -euo pipefail

cd "$(dirname "$0")/.."
PROJECT="${E2E_COMPOSE_PROJECT:-loja-dev-e2e}"
compose() {
  docker compose -p "$PROJECT" -f docker-compose.yml -f e2e/compose.e2e.yml "$@"
}

case "${1:-}" in
  up)
    if [ -z "${JSF_API_TOKEN:-}" ]; then
      echo "❌ JSF_API_TOKEN vazio: o E2E usa o staging real da Juntos Se Faz." >&2
      exit 1
    fi
    # Segredos aleatórios a cada subida (não ficam em arquivo nenhum)
    export E2E_SESSION_SECRET="${E2E_SESSION_SECRET:-$(openssl rand -hex 32)}"
    export E2E_WEBHOOK_SECRET="${E2E_WEBHOOK_SECRET:-$(openssl rand -hex 32)}"
    compose up -d --build --wait --wait-timeout 180 db app proxy
    echo "✅ App do E2E no ar em http://localhost:${E2E_PORT:-3100}"
    ;;
  down)
    # O "down" não precisa dos segredos, mas o compose interpola o arquivo inteiro
    E2E_SESSION_SECRET=x E2E_WEBHOOK_SECRET=x JSF_API_TOKEN=x compose down -v
    ;;
  logs)
    E2E_SESSION_SECRET=x E2E_WEBHOOK_SECRET=x JSF_API_TOKEN=x compose logs app
    ;;
  *)
    echo "uso: e2e/app.sh up|down|logs" >&2
    exit 2
    ;;
esac
