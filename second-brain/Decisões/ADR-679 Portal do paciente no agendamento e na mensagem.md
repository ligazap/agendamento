---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, portal, whatsapp, recepcao]
---
# ADR-679: Portal do paciente no agendamento e na mensagem

## Contexto
O link do portal só saía no comprovante, e só na primeira vez: o banco guarda o hash, então quem já tinha link não o recebia de novo. A mensagem do agendamento era uma lista seca, igual até para o cancelado. Um link vencido ainda impedia criar outro (índice único).

## Decisão (sem migration)
- **Link recuperável** (`src/services/portalLink.ts`): a URL leva o hash cifrado (AES-256-GCM, chave derivada de `SLOT_TOKEN_SECRET`). O banco continua só com o hash, e os links já enviados seguem valendo.
- **Ao agendar**, o sistema cria ou renova o link. Ele vai na resposta (`portal.link`), na mensagem e no evento para o LigaZap. Link vencido é renovado.
- **Quem vê**: recepção e admin. Farmácia e faturamento recebem o detalhe e a mensagem sem o link. O assistente recebe na criação, com o telefone já conferido.
- **Tela do agendamento**: campo com o link e botão de copiar. Agendamento antigo gera ao abrir (`POST /appointments/:id/portal-link`).
- **Revogado ou bloqueado** não volta sozinho: a tela avisa e a recepção gera outro.
- **Pedido do link pela conversa** (ADR-345) devolve o link em uso; antes trocava e derrubava o anterior.
- **Mensagem** (`src/services/mensagemAgendamento.ts`): saudação, hospital, serviço, data, hora de chegada (regra do ADR-244 ou 15 min), profissional, local, endereço do hospital se cadastrado, protocolo, documentos, preparo, portal e como remarcar. O texto acompanha a situação (marcado, confirmado, cancelado, remarcado). O novo agendamento de uma remarcação diz "foi remarcado", sem o horário anterior, para não confundir o paciente.

## Consequências
- Trocar `SLOT_TOKEN_SECRET` invalida os links cifrados já enviados; o próximo aviso leva o novo.
- O link vai também ao responsável que recebe as mensagens (ADR-166), e pede a data de nascimento, com bloqueio em 5 erros.
- Os lembretes automáticos (D-2, D-1 e do dia) têm texto próprio; ganharam o link no ADR-680.
