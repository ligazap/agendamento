---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, sus]
---

# ADR-713: Regulação do SUS sem integração

## Contexto

Hospitais que atendem o SUS recebem pacientes pela central de regulação (SISREG). O controle fica em planilha: prazo que vence, falta que não é lançada, vaga que se perde sem devolução.

## Decisão

- Tabelas `regulation_requests`, `regulation_offers` e `regulation_returns`. Serviço em `src/services/regulacao.ts`.
- **Sem integração com o SISREG:** a equipe digita ou importa a planilha (CSV ou Excel, até 500 linhas), que é conferida antes de gravar. O paciente tem de estar cadastrado e é achado por CPF, CNS ou prontuário.
- A solicitação ligada ao agendamento segue a situação dele, inclusive nas remarcações: a agendar, agendada, compareceu ou faltou. A baixa tem de bater com a agenda.
- Com agendamento de pé, não há baixa nem devolução: primeiro se resolve na agenda. Encerrada não muda; só o administrador reabre, com motivo.
- Vagas por mês e serviço: oferecidas, ocupadas, livres, devolvidas e o percentual de faltas. Só se devolve o que está livre.
- Meu dia avisa prazo em até 3 dias e baixa a dar.

## Consequências

- O que for feito no Croft precisa ser lançado também no SISREG; a tela lembra disso em cada ação.
- A baixa é considerada atrasada depois de 5 dias; é uma regra do Croft, não do gestor local.
- Se um dia houver integração oficial gratuita, ela entra no lugar da planilha, com as mesmas tabelas.
