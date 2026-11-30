# Deploy — AWS EC2

A Loja Dev roda numa instância **EC2 `t3.micro`** (1 GiB de memória, 2 vCPUs, Ubuntu)
na região **São Paulo (`sa-east-1`)**, com **Docker Compose** e o **Caddy** na frente,
gerando e renovando o certificado HTTPS (Let's Encrypt) sozinho.

**No ar:** https://lojadev.duckdns.org · Swagger: https://lojadev.duckdns.org/api/docs/

## Arquitetura

```
Internet ──80/443──▶ Caddy (HTTPS) ──▶ app (Node/Express :3000) ──▶ Postgres
                     única parte          rede interna do Docker, sem porta exposta
                     exposta
```

- **Só o Caddy publica portas.** App e banco ficam na rede interna do Docker.
- `TRUST_PROXY=true` em produção: o app confia no `X-Forwarded-For` do Caddy para o
  limite de tentativas de login (decisão D27). Sem proxy na frente, isso fica desligado.
- O simulador de pagamento entrega o webhook pela rede interna (`APP_URL=http://app:3000`).
- **Domínio:** `lojadev.duckdns.org`, um subdomínio grátis do [DuckDNS](https://www.duckdns.org)
  apontando para o Elastic IP. O Caddy emite o certificado HTTPS para ele sozinho.
- O endereço inicial, `15-229-165-61.sslip.io` (o `sslip.io` transforma um IP em domínio),
  continua respondendo com um **redirecionamento permanente (301)** para o domínio novo,
  mantendo o caminho, para nenhum link antigo quebrar (`REDIRECT_FROM` no `.env.prod`).

## Arquivos

| Arquivo | Para quê |
| --- | --- |
| `deploy/compose.prod.yml` | Serviços de produção: `db`, `app` (montado a partir do `Dockerfile`) e `caddy` |
| `deploy/Caddyfile` | Endereço do site e proxy reverso para o app |
| `deploy/.env.prod.example` | Variáveis de produção, sem valores. O `.env.prod` real fica **só no servidor** |
| `deploy/deploy.sh` | Envia o código por `rsync` e sobe/atualiza os containers |

## Dimensionamento (medido, não estimado)

Medição com a loja rodando em Docker e 1000 requisições (30 em paralelo):

| Parte | Pico |
| --- | --- |
| App | ~190 MiB (no arranque, durante as migrations) |
| Postgres | ~130 MiB (`shared_buffers=64MB`, `max_connections=30`) |
| Caddy | ~20 MiB |
| Ubuntu + Docker | ~300 MiB |

Cabe em 1 GiB. O servidor tem **2 GB de swap** (`vm.swappiness=10`) como reserva, usada
principalmente durante a montagem da imagem (`npm ci` + compilação).

## Preparar o servidor (uma vez)

1. EC2 Ubuntu, `t3.micro`, 20 GB `gp3`, chave ED25519 (`~/.ssh/loja-dev.pem`, `chmod 400`).
2. Security group:
   - SSH (22): **só o seu IPv4** (`x.x.x.x/32`). Atenção: se o navegador usar IPv6, a opção
     "Meu IP" grava o IPv6, e o SSH pelo terminal (IPv4) dá timeout.
   - HTTP (80) e HTTPS (443): qualquer lugar.
3. Elastic IP associado à instância (o endereço não muda se a máquina reiniciar).
4. Swap e Docker:
   ```bash
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf && sudo sysctl -p /etc/sysctl.d/99-swap.conf
   sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 rsync
   sudo usermod -aG docker ubuntu && sudo systemctl enable --now docker
   ```
5. Criar `~/loja-dev/deploy/.env.prod` no servidor a partir do `.env.prod.example`, com
   segredos **novos** (`openssl rand -hex 32`) e permissão `600`.

## Publicar uma nova versão

```bash
deploy/deploy.sh 15.229.165.61
```

O script envia o código (sem `node_modules`, `.env` nem testes), monta a imagem **no
servidor** e espera os três containers ficarem saudáveis. As migrations e o seed rodam
na subida do app.

## Conferir

```bash
curl https://lojadev.duckdns.org/health          # {"status":"ok","db":"ok"}
ssh -i ~/.ssh/loja-dev.pem ubuntu@15.229.165.61 \
  'cd ~/loja-dev/deploy && docker compose -f compose.prod.yml --env-file .env.prod ps'
```

## Custos e desligamento

- Alerta de custo "Zero spend" configurado no AWS Budgets.
- O IPv4 público (Elastic IP) tem custo por hora.
- Para pausar: **EC2 → Instances → Stop**. Para encerrar de vez: **Terminate** a instância
  **e** **Release** do Elastic IP (Elastic IP solto continua sendo cobrado).

## Evoluções possíveis

- Banco gerenciado (**RDS**) com backup automático no lugar do Postgres em container.
- Imagem montada no CI e publicada num registry (ECR/GHCR), em vez de montar no servidor.
- Deploy automático pelo GitHub Actions a cada merge na `main`.
