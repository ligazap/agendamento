---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-546: Totem de autoatendimento

## Contexto
A chegada pelo QR da TV exige celular; quem não tem fila na recepção só para pegar a senha.

## Decisão
- Tela **Totens de autoatendimento** (admin): `POST /kiosks` cria o link `/totem/<token>` mostrado uma vez (o banco guarda só o hash, como no painel da TV); `POST /kiosks/:id/revoke` desliga.
- Página pública sem script e sem login: CPF (ou o prontuário lido do QR do cartão por um leitor USB) e data de nascimento; acha o agendamento de hoje e gera a senha (`gerarSenha`, canal `totem`), a partir de 2 h antes do horário; se já tinha senha, mostra a mesma.
- Mostra só o primeiro nome, a senha, a sala e o horário; nascimento errado responde como "não encontrado". 8 erros em 10 minutos travam o totem (429). A tela volta ao início sozinha.

## Consequências
- O paciente sem celular pega a senha sozinho; `queue_tickets.checkin_channel` passa a aceitar `totem`.
