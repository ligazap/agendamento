---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, financeiro, cobranca, portal, whatsapp]
---
# ADR-200: Bloqueio por débito com valor e prazo

## Contexto
A configuração `block_on_financial_pendency` barrava qualquer pendência, de qualquer valor e idade, em todos os canais. Isso incluía a equipe e o atendimento realizado ontem. Também ignorava a promessa de pagamento registrada na cobrança (ADR-085).

## Decisão
- **Regra do hospital:**
  - valor mínimo em aberto;
  - dias desde o atendimento particular realizado e não pago mais antigo (0 a 365);
  - mensagem opcional ao paciente.
  - Uma regra ativa; a nova substitui a anterior.
- **Com a regra ativa, ela substitui a configuração geral:**
  - O bot e o portal veem o bloqueio `DEBITO_EM_ABERTO` já na busca, sem horários, e a marcação dá 422. A mensagem orienta a procurar o financeiro e não mostra o valor.
  - A equipe marca, com o aviso "Débito em aberto: R$ X desde dd/mm (N dias)".
  - A última promessa de pagamento (contato manual), se ainda estiver dentro do prazo, suspende o bloqueio.
- **Sem a regra:** vale a configuração antiga, sem mudança.
- **Uma ida ao banco:** a regra, o débito, a promessa e a pendência geral (com as taxas do ADR-175) saem numa só consulta (`bloqueioDebito.avaliar`). O portal passa esse resultado para a busca de horários.

## Consequências
- **Migration 184:** `debt_block_rules`, com RLS e guarda.
- **API:** `GET /api/v1/debt-blocks`, `POST /debt-blocks/settings` e `POST /debt-blocks/settings/deactivate`.
- **Desempenho:** a marcação pelo portal faz uma consulta a menos que antes, porque eram duas para a pendência.
