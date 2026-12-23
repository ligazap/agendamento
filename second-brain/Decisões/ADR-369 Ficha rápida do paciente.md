---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, ficha]
---
# ADR-369: Ficha rápida do paciente

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
Para saber o próximo horário ou se o paciente costuma faltar, era preciso abrir a tela Pacientes e o histórico.

## Decisão
Ao escolher um paciente na busca geral, abre uma gaveta lateral com:
- **Dados:** nome (o social primeiro), idade, prontuário, convênio, CNS e total de atendimentos e faltas.
- **Horários:** os próximos 5 e os últimos 5.

O botão "Abrir em Pacientes" leva à tela completa. Usa a rota existente `GET /patients/:id/appointments` (ADR-223), só para a equipe.

## Consequências
- **Fechar:** com Esc.
- **Proteção:** a gaveta fica dentro do `#app`, então a proteção de tela também a esconde.
- **Permissões:** as mesmas do histórico do paciente.
