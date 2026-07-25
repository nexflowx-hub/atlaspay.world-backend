# Deploy na VPS

Esta pasta levanta os três serviços AtlasPAY.World atrás de Caddy:

- `atlaspay.world` → frontend;
- `api.atlaspay.world` → Atlas CORE;
- `checkout.atlaspay.world` → Hosted Checkout.

## Pré-requisitos

- Ubuntu com Docker Engine e Compose;
- registos Cloudflare para os três hostnames apontados à VPS;
- SSL/TLS Cloudflare em `Full (strict)`;
- acesso de leitura ao GHCR caso os packages estejam privados.

## Instalação

1. Copiar esta pasta para `/opt/atlaspay`.
2. Criar `/opt/atlaspay/.env` a partir de `../.env.example`.
3. Preencher secrets fortes, o pooler em `DATABASE_URL` e a ligação direta
   Supabase em `DIRECT_URL`.
4. Levantar os containers:

```bash
docker compose -f docker-compose.production.yml pull
docker compose -f docker-compose.production.yml up -d
```

O container API executa `prisma migrate deploy` antes de arrancar.

## Atualização

```bash
docker compose -f docker-compose.production.yml pull
docker compose -f docker-compose.production.yml up -d
docker image prune -f
```

Mantenha apenas as portas 22, 80 e 443 expostas. A API e os serviços Next.js
ficam acessíveis somente através da rede Docker.
