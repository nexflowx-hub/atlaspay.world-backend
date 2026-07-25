# AtlasPAY.World Backend

O Atlas CORE é a fonte autoritativa para pagamentos, checkout, saldos e
movimentos financeiros da AtlasPAY.World. A primeira versão é um monólito modular
em Express, TypeScript, Prisma e PostgreSQL/Supabase.

## Módulos disponíveis

- Auth merchant com access JWT e refresh token rotativo;
- organizações, memberships, contas TEST/LIVE e lojas;
- chaves secretas S2S guardadas apenas por hash;
- Payment Intents, tentativas, charges e refunds;
- Hosted Checkout com sessão pública;
- ledger imutável de dupla entrada;
- saldos pending, available, reserved, blocked e payout clearing;
- outbox de eventos, webhooks, auditoria e idempotência;
- registo de providers e regras de routing no Atlas CORE.

O sandbox conclui transações de teste e escreve no ledger. O modo LIVE falha de
forma segura enquanto não existir um provider elegível e um adapter explicitamente
ativado.

## Arranque local

```bash
cp .env.example .env
npm ci
npm run prisma:generate
npm run prisma:migrate:deploy
SEED_ADMIN_PASSWORD='uma-password-local-forte' npm run prisma:seed
npm run dev
```

Use a URL do pooler Supabase em `DATABASE_URL` e a ligação direta em `DIRECT_URL`.
Não use o pooler de transações para migrations.

```bash
curl http://localhost:8080/health/live
curl http://localhost:8080/health/ready
```

## Contratos principais

| Ação | Método e rota | Segurança |
| --- | --- | --- |
| Registar merchant | `POST /api/v1/auth/register` | Público |
| Login | `POST /api/v1/auth/login` | Público |
| Dashboard | `GET /api/v1/merchant/dashboard` | JWT |
| Criar chave | `POST /api/v1/merchant/api-keys` | JWT owner/admin/developer |
| Criar pagamento | `POST /api/v1/payment-intents` | API key + idempotência |
| Confirmar pagamento | `POST /api/v1/payment-intents/:id/confirm` | API key + idempotência |
| Criar refund | `POST /api/v1/refunds` | API key + idempotência |
| Criar Checkout | `POST /api/v1/checkout/session` | API key + idempotência |
| Consultar Checkout | `GET /api/v1/checkout/session/:sessionId` | Público |
| Iniciar Checkout | `POST /api/v1/checkout/initiate` | Público |

Valores monetários entram como inteiros na unidade mínima: `124800` significa
`€1.248,00` em EUR.

## Regras de segurança

- Nunca commitar `.env`, passwords, chaves ou credenciais de providers.
- A API não aceita PAN/CVV; os métodos de cartão recebem apenas tokens.
- Todas as escritas financeiras S2S exigem `Idempotency-Key`.
- Chaves API são apresentadas uma vez e persistidas apenas por HMAC.
- Cada journal do ledger tem débitos e créditos positivos e iguais.
- `prisma migrate deploy` deve correr antes de iniciar uma nova imagem.
