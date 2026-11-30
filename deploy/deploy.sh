#!/usr/bin/env bash
# Envia o código para a EC2 e (re)sobe a loja com Docker Compose.
# Uso: deploy/deploy.sh <ip-do-servidor> [caminho-da-chave]
# Pré-requisito: deploy/.env.prod já criado no servidor em ~/loja-dev/deploy/.env.prod
set -euo pipefail

HOST="${1:?informe o IP do servidor}"
KEY="${2:-$HOME/.ssh/loja-dev.pem}"
DEST="ubuntu@${HOST}"
SSH=(ssh -i "$KEY" -o ConnectTimeout=15)

cd "$(dirname "$0")/.."

echo "→ Enviando o código (sem node_modules, .env nem testes)"
rsync -az --delete -e "ssh -i $KEY" \
  --exclude node_modules --exclude dist --exclude coverage --exclude .git \
  --exclude '.env' --exclude '.env.*' --exclude 'deploy/.env.prod' \
  --exclude tests --exclude .claude \
  ./ "$DEST:~/loja-dev/"

echo "→ Construindo a imagem e subindo os containers no servidor"
"${SSH[@]}" "$DEST" 'cd ~/loja-dev/deploy && test -f .env.prod && docker compose -f compose.prod.yml --env-file .env.prod up -d --build --wait'

# O rsync troca o Caddyfile por um arquivo novo, e um container que monta um arquivo
# avulso continua vendo o antigo. Recriar o Caddy aplica a configuração nova
# (o certificado fica no volume caddy_data e não é emitido de novo).
echo "→ Aplicando o Caddyfile"
"${SSH[@]}" "$DEST" 'cd ~/loja-dev/deploy && docker compose -f compose.prod.yml --env-file .env.prod up -d --force-recreate --no-deps --wait caddy'

echo "→ Conferindo a saúde"
"${SSH[@]}" "$DEST" 'cd ~/loja-dev/deploy && docker compose -f compose.prod.yml --env-file .env.prod ps'
