---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, portal, whatsapp, lembretes, prontuario, interface]
---
# ADR-680: Portal nos lembretes automáticos e prontuário em nova guia

## Contexto
O link do portal ia só no aviso do agendamento (ADR-679). Os lembretes nascem no banco (pg_cron), que não tem a chave que remonta o link. Na interface, abrir o prontuário, o consultório ou um documento trocava a tela em uso.

## Lembretes (migration 277)
- Um gatilho na fila (`outbox_portal_lembrete`) acrescenta o link e o texto aos eventos `appointment.reminder`, `same_day_reminder`, `release_warning`, `companion_reminder` e `prep_check`. As funções que geram os lembretes não mudam. Se o gatilho falhar, o lembrete sai como antes.
- Cada lembrete leva um token próprio do **mesmo** link (`portal_link_tokens`, só o hash). Tentativas, bloqueio, revogação e validade são os do link do paciente.
- Sem link ainda: o lembrete cria o primeiro, com auditoria. Sem data de nascimento, com óbito ou com o acesso revogado ou bloqueado: vai sem link.
- `appointment.reminder` passa a trazer `mensagem_whatsapp` pronta, que não tinha.
- O endereço público vem de `portal_links.base_url`, gravado pela API ao criar ou renovar um link. Até o primeiro link depois da publicação, os lembretes seguem sem ele.
- **Ordem:** a migration precisa estar no banco antes do código, que grava `base_url`.

## Nova guia
- Os documentos do prontuário e do consultório, o "Prontuário completo" e a ficha aberta pela fila abrem em outra guia, já com o paciente. Pelo menu, Prontuário Eletrônico e Consultório Médico também.
- A sessão e o paciente passam por `sessionStorage`, nunca pelo endereço. Os rascunhos não são copiados.
- Clicar de novo traz a guia já aberta, se ela ainda mostra o mesmo paciente. "Voltar" fecha a guia, e a de origem recarrega o paciente.
- Guia bloqueada pelo navegador, ou app instalado no celular: abre na mesma tela, como antes.
