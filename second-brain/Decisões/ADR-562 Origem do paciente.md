---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-562: Origem do paciente

## Contexto
O hospital não sabia de onde vêm os pacientes novos.

## Decisão
- Campos `origem` (indicação médica, convênio, paciente ou familiar, site, redes sociais, busca, WhatsApp, outro hospital, evento, outro) e `origem_detalhe` (quem indicou).
- Tela **Origem dos pacientes** (admin, `GET /reports/patient-origin?de=&ate=`, até 366 dias): cadastros por origem, % informados, quantos já foram atendidos e as indicações mais frequentes.

## Consequências
- Mostra quais médicos e canais trazem pacientes.
