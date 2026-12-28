---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, encaminhamento, documentos, consultorio]
---
# ADR-694: Médicos encaminhadores e carta de retorno

## Contexto
A origem do paciente era um texto livre. Não dava para saber quantos pacientes vieram por cada médico, nem dar retorno a quem encaminhou.

## Decisão
- Cadastro de encaminhadores com conselho, número e UF (sem repetição), e o registro de cada paciente encaminhado. A origem do cadastro é preenchida se estiver vazia, e a ficha mostra "Encaminhado por".
- Relatório por encaminhador: pacientes, atendidos, cartas e quem foi atendido sem carta.
- Carta de retorno `CAR-AAAA-000000`, em nome do médico do atendimento, até 90 dias depois dele. Texto congelado, uma válida por atendimento, conferência pública em `/verificar` sem texto nem CID. O CID só entra com autorização do paciente.
- O sistema não envia a carta: ela é impressa, assinada à mão, e a equipe registra como saiu.

## Alternativas descartadas
- **Enviar a carta por WhatsApp ou e-mail**: levaria dado clínico a um contato não verificado.
- **Comissão por encaminhamento**: vedada pela ética médica. O relatório só conta pacientes.

## Consequências
- Migration 283.
