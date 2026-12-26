---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-633: Comprovante de agendamento melhorado

## Contexto
O comprovante (ADR-183) já tinha texto congelado com hash, código CMP, código de verificação e conferência pública em /verificar. Faltava, na folha impressa, o que o paciente precisa para o dia: QR da verificação, o preparo e onde é.

## Decisão
- `extrasImpressos` monta, **fora do texto congelado** (não entram no hash, podem mudar sem invalidar o comprovante):
  - **QR code** da URL de verificação (pacote `qrcode`, SVG), ao lado do código de verificação;
  - **Local e como chegar**: unidade, sala/andar e, se o hospital preencher em `settings`, endereço e telefone;
  - **Preparo e orientações**: horário de chegada, o que levar e o preparo do procedimento (jejum, suspensão de medicamentos, acompanhante, contraste, instruções e o texto do preparo).
- `paginaImpressa` recebe esses blocos e ganha um cartão de verificação com o QR. O texto congelado e o hash não mudam.

## Consequências
- `src/services/comprovante.ts` e a rota `GET /appointments/:id/receipt/print`. Sem migration. `endereco`/`telefone` ficam em `tenants.settings` (opcionais).
