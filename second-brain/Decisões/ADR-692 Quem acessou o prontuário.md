---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, prontuario, lgpd, auditoria]
---
# ADR-692: Quem acessou o prontuário

## Contexto
A auditoria guardava as alterações, mas não quem só abriu e leu. Sem isso, o hospital não responde ao paciente que pergunta quem viu os seus dados.

## Decisão
- Toda leitura do prontuário, da ficha, da linha do tempo, de um documento ou de um módulo clínico por paciente fica em `record_accesses`: quem, quando, o que abriu e o vínculo. O registro não se altera. A mesma pessoa na mesma tela do mesmo paciente gera uma linha a cada 15 minutos.
- Vínculo: paciente do profissional ligado ao login, agendamento na janela (90 dias por padrão) ou pronto-atendimento. O login pode ser ligado a um profissional da agenda em Usuários.
- Sem vínculo, o prontuário pede o motivo antes de abrir (428 `JUSTIFICATIVA_NECESSARIA`). Vale por 12 horas para aquele paciente. Só para login de pessoa: a chave de API e as outras telas apenas registram.
- Avisos para a administração: volume no dia, muitas justificativas, madrugada sem vínculo, prontuário com o próprio nome ou com o de um colega. Cada aviso é conferido como esperado ou a apurar.
- O admin muda os limites e pode desligar o pedido de motivo. O registro não se desliga.
- As leituras entram no relatório do titular (LGPD).

## Alternativas descartadas
- **Bloquear quem não tem vínculo**: atrasaria uma urgência. O motivo registrado inibe sem impedir.
- **Falhar a leitura se o registro falhar**: um defeito aqui não pode deixar o médico sem o prontuário. A falha vai para o log do servidor.

## Consequências
- Migration 281.
- Os avisos de nome igual são indícios: homônimos existem.
