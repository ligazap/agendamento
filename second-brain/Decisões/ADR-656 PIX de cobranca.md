# ADR-656 — PIX de cobrança (copia-e-cola)

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 267

## Contexto
A cobrança de particulares (ADR-085) manda lembrete pelo WhatsApp com valor e datas e pede para pagar na recepção. Faltava um jeito de o paciente pagar na hora, sem ir ao hospital. O projeto é gratuito (ADR-006): nada de gateway pago.

## Decisão
- O hospital cadastra a chave PIX de recebimento em `pix_billing_config` (uma por tenant, editável): tipo (cpf/cnpj/email/telefone/aleatoria), chave, beneficiário (≤25) e cidade (≤15).
- `pixCobranca.brcode` monta o BR Code estático (payload EMV do Banco Central, com CRC16-CCITT) já com o valor da dívida — o "copia e cola". Nome e cidade viram ASCII maiúsculo (limites dos campos 59 e 60).
- A cobrança (`cobranca.lembrar`) injeta o copia-e-cola no texto do `billing.reminder` e no payload (`pix_copia_cola`), quando há PIX ativo. Sem gateway, sem webhook: a baixa continua pelo caixa.
- UI: Cobrança › **PIX de cobrança** (cadastro); rotas `GET/POST /pix-billing/settings` e `POST /pix-billing/settings/deactivate`.

## Segurança
`pix_billing_config`: RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), REVOKE anon/authenticated. Cadastrar/desativar é faturamento; configuração auditada. A chave PIX não é dado clínico; vai só no texto do lembrete.

## Alternativas
- Gateway (cobrança dinâmica com confirmação automática): recusado — custo e dependência externa (ADR-006).
- QR por imagem: desnecessário — o copia-e-cola resolve no WhatsApp e no texto da carta.
