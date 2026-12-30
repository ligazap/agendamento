---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, unidades, agenda, acesso]
---

# ADR-727: Unidades na mesma conta

## Contexto

Clínicas com mais de um endereço contratam o Croft uma vez e querem todas as unidades nele. Um hospital separado por unidade duplicaria pacientes e prontuários.

## Decisão

- Paciente, prontuário, equipe, convênios e preços são da conta. Salas, equipamentos, poltronas, leitos e agenda são da unidade.
- O que já existia passa para a "Unidade principal". Com uma unidade só, nada muda na tela, no portal e no WhatsApp.
- O agendamento é da unidade da sala. O leito do pós-operatório sai da mesma unidade.
- O administrador marca as unidades de cada usuário. Sem marcação, vale para todas. Administrador e suporte acessam todas.
- A unidade é escolhida no topo da tela e vai no cabeçalho `x-unidade`. O banco guarda o filtro na transação (`set_branch_scope`), e um gatilho em `appointments` barra marcar, mudar e cancelar em unidade sem acesso (`UNIDADE_SEM_ACESSO`).
- O prontuário é único: quem atende em uma unidade abre o do paciente de outra. "Quem acessou o prontuário" mostra a unidade de onde a pessoa abriu.
- O óbito cancela a agenda futura em todas as unidades.
- O contrato limita as unidades ativas (`tenants.licenses.max_unidades`; sem o campo, uma). O app não altera esse limite: usa-se `npm run tenant:unidades`.
- A unidade nova pode copiar salas, equipamentos, poltronas e leitos de outra. A grade de horários não é copiada, porque o mesmo médico não atende em dois lugares ao mesmo tempo.
- No WhatsApp, o LigaZap recebe cada especialidade uma vez por unidade, com o nome dela. A principal mantém os ids; as outras levam `~SIGLA`. O conector não muda.
- Mensagens, lembretes, comprovante, portal e calendário levam o nome e o endereço da unidade.

## Consequências

- Caixa, faturamento e estoque ainda são da conta inteira. Ficam para a etapa 2, com transferência de estoque entre unidades. O painel que compara as unidades é a etapa 3.
- Relatórios e listas que não são de agenda ou de leitos ainda mostram a conta toda.
- Uma chave de API sem usuário acessa todas as unidades.
- Uma cópia de segurança anterior a esta versão precisa ser restaurada na versão em que foi feita.
