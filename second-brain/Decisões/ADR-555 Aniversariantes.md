---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-555: Aniversariantes

## Contexto
Hospitais querem lembrar o aniversário de quem trata lá.

## Decisão
- Tela **Aniversariantes** (`GET /birthdays?periodo=hoje|semana`): pacientes atendidos nos últimos 2 anos (sem óbito ou unificados), com a idade e uma mensagem pronta; 29/02 cai em 28/02 nos anos comuns.
- Quem recusou campanhas (LGPD) não aparece; quem recusou mensagens não essenciais não tem o botão WhatsApp. O envio é manual e fica registrado na ficha.

## Consequências
- Opcional e respeitando a LGPD.
