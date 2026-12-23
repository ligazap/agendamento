---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, status]
---
# ADR-381: Status do sistema

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
O administrador só sabia de problema técnico (integração parada, banco lento) quando alguém reclamava.

## Decisão
- **Rota:** `GET /system/status` (admin) traz a versão publicada, o horário em que entrou no ar, o tempo de resposta do banco, as integrações (enviados e falhas em 24 h, pendentes, atraso do mais antigo), os relatos abertos (ADR-370) e os usuários ativos.
- **Alertas:** banco acima de 200 ms, falha de integração, evento pendente há mais de 30 min, relato aberto.
- **Tela:** menu Minha conta e busca geral.

## Consequências
- **Escopo:** dados do próprio hospital (RLS); sem dado de paciente.
