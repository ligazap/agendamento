---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, recepcao, portal, chamada]
---
# ADR-195: Fila virtual do dia

## Contexto
Depois da chegada, o paciente só via a senha no portal (ADR-099/104). Sem saber quantos estão antes, ele não sai para um café nem avisa o acompanhante, e pergunta na recepção.

## Decisão
- **Regra do hospital:** liga a fila virtual, com ou sem previsão de espera, e os minutos padrão por paciente (3 a 120). Uma regra ativa; a nova substitui a anterior; só é desativada. Sem regra, o portal mostra só a senha.
- **Posição:** a mesma ordem do "chamar o próximo" na sala: prioridade, horário marcado, chegada. "Você é o 3º da fila (2 pessoas antes)".
- **Previsão:** posição × intervalo médio entre as últimas chamadas da sala no dia (até 10, com pelo menos 2); sem histórico, os minutos padrão. Arredondada para 5 minutos e apresentada como estimativa, lembrando que a prioridade legal passa na frente.
- **Portal sem script:** a posição aparece no cartão da senha; o paciente atualiza a página.
- **Recepção:** vê a fila como o paciente vê, por sala, com o ritmo e a base do cálculo.

## Consequências
- **Migration 180:** `virtual_queue_settings` (RLS, política, gatilho de guarda).
- **API:** `GET /api/v1/virtual-queue?sala_id=`, `GET` e `POST /virtual-queue/settings`, `POST /virtual-queue/settings/deactivate`.
