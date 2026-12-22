---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, ligazap, integracao, ci]
---
# ADR-346: Integração com o LigaZap sem passos manuais

## Contexto
Depois de cada mescla que mexia na integração ([[ADR-345 Pedidos da conversa do WhatsApp]]), sobravam três passos à mão:
- aplicar o SQL do LigaZap;
- colar de novo a configuração do conector;
- conferir os eventos da assinatura.

Juntar os dois sistemas num banco só não tiraria esses passos e misturaria o prontuário com um produto multiempresa vendido a outros clientes (LGPD e risco de uma falha atingir os dois). Os bancos continuam separados.

## Decisão
- **Configuração do conector:** `connectorConfig` ganhou a operação `lerConfiguracao` (`GET /configuracao`).
  - Colada uma vez no LigaZap, de hora em hora ele lê as operações aqui e substitui as de lá, conferidas pelas mesmas regras da tela.
  - A URL base, a autenticação e o segredo nunca mudam por esse caminho. Operação que o LigaZap ainda não conhece é ignorada.
- **Eventos:** a assinatura do LigaZap já recebe todos os eventos (`*`, conferido em produção). Evento novo não exige mudar nada.
- **Banco do LigaZap:** o CI de lá aplica `schema.sql` e `integracao.sql` ao mesclar na `main`, com o token no segredo `SUPABASE_ACCESS_TOKEN`, e confere RLS, grants e funções antes de publicar o front.
- **Migrations do LigaSystem:** seguem como estão. O Claude aplica pelo conector do Supabase depois do "Mesclei, aplique" e confere RLS e grants.

## Consequências
- **Contrato:** `scripts/ligazap-contract.ts` confere `lerConfiguracao`.
- **Produção (uma vez):**
  - Colar a configuração com `lerConfiguracao` no LigaZap.
  - Criar o segredo `SUPABASE_ACCESS_TOKEN` no repositório `ligazap/whatsapp`.
