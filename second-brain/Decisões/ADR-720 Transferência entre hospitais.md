---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, atendimento]
---

# ADR-720: Transferência entre hospitais

## Contexto

A transferência era só um desfecho ou uma forma de chegada. A busca por vaga acontecia por telefone, sem registro.

## Decisão

- Um pedido de entrada ou de saída: procurando vaga, vaga aceita, a caminho, concluída ou cancelada. Só um aberto por paciente.
- Cada contato e cada recusa ficam no histórico, com hora. O tempo de espera corre do pedido ao aceite e é destacado depois de 1 hora na emergência, 12 horas no urgente e 72 horas na eletiva.
- Para sair, o paciente precisa do aceite do destino (nome e CRM), do resumo clínico, do médico responsável, do transporte, da equipe e do acordo dele ou do responsável, ou do risco iminente de morte.
- Vaga zero só na emergência, com o médico regulador e o número da regulação no lugar do aceite.
- O resumo começa com um rascunho do prontuário, que o médico completa. Depois da saída, não muda mais: gatilho no banco.
- Na entrada, o paciente pode ainda não ter cadastro. Para registrar a chegada, precisa ter.

## Consequências

- Reservar leito, dar alta e pedir a ambulância continuam nas telas próprias.
- O Croft não fala com a central de regulação: o número é digitado.
- Os limites de espera são da tela, não de norma.
- Tabelas `hospital_transfers` e `hospital_transfer_events`. Indicador `transferencias` no Meu dia.
