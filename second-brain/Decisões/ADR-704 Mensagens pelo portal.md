---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, portal, atendimento]
---
# ADR-704: Mensagens pelo portal

## Contexto
O paciente só tinha o telefone e o WhatsApp para tirar dúvidas simples (preparo, documentos, medicação). No portal ele lia, mas não escrevia.

## Decisão
- O paciente escreve no portal e a mensagem cai numa fila da equipe, com assunto, responsável, prazo e respostas prontas. Tabelas `portal_threads`, `portal_messages`, `portal_reply_templates` e `portal_message_settings` (migration 292).
- Não serve para urgência: o aviso com o 192 fica acima do formulário e o paciente confirma antes de cada envio. Se o texto fala de um sinal de alarme (febre, falta de ar, dor no peito…), o portal orienta na hora e a conversa sobe na fila.
- O WhatsApp só avisa que há resposta, com o link do portal. O assunto e o texto não saem do portal (evento `portal.message_replied`).
- Padrão: a recepção responde em 1 dia útil, contando feriados. O administrador muda o prazo, quem responde, ou desliga.
- Mensagem nova enquanto a equipe escreve: a resposta é recusada até a pessoa ler. O prazo de quem já espera não recomeça.
- Limites: 3 conversas abertas e 10 mensagens por dia por paciente. Mensagem enviada não muda; conversa encerrada não reabre.

## Consequências
- A lista de sinais de alarme é por palavras: ajuda a priorizar, não substitui a leitura.
- Sem anexos nesta versão.
