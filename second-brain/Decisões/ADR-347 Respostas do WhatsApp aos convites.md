---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, ligazap, whatsapp, conversa]
---
# ADR-347: Respostas do WhatsApp aos convites

## Contexto
Seis avisos do hospital pedem ao paciente "responda esta mensagem":
- convite do rastreamento;
- reativação de pacientes;
- mutirão;
- consulta por valor crítico;
- encaixe recusado;
- laudo pronto.

A resposta caía na fila geral do LigaZap, sem assunto, e não ficava registrada aqui. É a etapa 2 da fase LigaZap, depois de [[ADR-345 Pedidos da conversa do WhatsApp]].

## Decisão
- **LigaZap:** cada convite vira um aviso. A primeira resposta em 48 h vai à equipe com o assunto (sem nome nem telefone no resumo). Com a operação `pedidoConversa`, ela também vem para cá como `tipo: resposta`, com `assunto` e `referencia` (o id do convite; no rastreamento e na reativação, o id do evento).
- **LigaSystem:** a tabela `whatsapp_replies` (migration 229) guarda o assunto, a referência, o paciente do número (quando há um só titular), o telefone e o texto.
  - A aba **Respostas do WhatsApp** (Atendimento) lista as pendentes e as resolvidas, com a aba do módulo de cada assunto.
  - A equipe resolve com uma nota. O banco exige nota, autor e data.
  - Uma segunda resposta do mesmo número e assunto em 60 minutos entra na mesma linha e não gera outra mensagem ao paciente.
- O paciente recebe "Recebemos sua resposta sobre …". A conversa continua com a equipe no LigaZap.
- A configuração do conector ganhou `assunto` e `referencia`. O LigaZap a relê sozinho ([[ADR-346 Integração com o LigaZap sem passos manuais]]).

## Consequências
- **Auditoria:** `whatsapp_reply:resposta_whatsapp` e `whatsapp_reply:resolver_resposta_whatsapp`.
- **Segurança:** RLS `tenant_isolation`; `ligasystem_app` sem DELETE; anon e authenticated sem acesso.
- **Ordem de entrada em produção:** primeiro o LigaSystem, depois o LigaZap. Ao contrário, as respostas viram falha (400), o paciente recebe "Recebemos!" e a equipe segue normalmente.
