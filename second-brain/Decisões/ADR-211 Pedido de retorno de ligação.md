---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, atendimento, whatsapp, portal]
---
# ADR-211: Pedido de retorno de ligação

## Contexto
Pacientes pediam "me liguem" no WhatsApp, no balcão ou por telefone, e o pedido ficava num papel. Não havia prazo, tentativas nem aviso quando ninguém atendia.

## Decisão
- **Pedido** por telefone, com assunto, detalhes e melhor turno. Canais:
  - o bot (sempre "whatsapp");
  - a recepção ("recepcao" ou "telefone");
  - o portal (o telefone do cadastro).
- Liga ao paciente quando o telefone identifica um só; sem cadastro, o nome é obrigatório.
- **Um pedido aberto por telefone:** pedir de novo devolve o mesmo (200, `ja_existia`).
- **Prazo** de 24 horas. Até 3 tentativas: atendeu (com o que foi resolvido), não atendeu, caixa postal, ocupado ou número inválido.
- **Sem sucesso** na 3ª tentativa: avisa pelo WhatsApp (`callback.unreachable`), para o paciente responder por escrito. Número inválido encerra sem aviso.
- Telefone cifrado (`private.pii_enc`), com busca por hash e rotação de chave.

## Consequências
- **Migration 194:** `callback_requests` e `callback_attempts` (só inserção).
- **API:** `GET/POST /api/v1/callbacks`, `POST /callbacks/{id}/attempts` e `/cancel`.
- **Portal:** "Pedir uma ligação do hospital".
- **Aba "Pedidos de ligação"**. Auditoria `callback_request`.
