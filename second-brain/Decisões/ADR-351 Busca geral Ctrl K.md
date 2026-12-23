---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, paleta]
---
# ADR-351: Busca geral (Ctrl+K)

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
Com mais de 300 telas, achar uma tela ou um paciente exigia saber em que grupo do menu procurar.

## Decisão
`public/paleta.js` abre com Ctrl+K (⌘K no Mac) ou com o botão "Busca geral" do menu. Uma busca só encontra:
- **Telas** que o perfil enxerga.
- **Pacientes:** a partir de 3 letras, pela mesma rota `GET /patients` da tela Pacientes. O agente de IA recebe 403 e o mínimo de 2 letras continua.
- **Ações:** novo agendamento, tema, preferências, bloquear a tela, imprimir e atalhos.

Navega por ↑ e ↓, abre com Enter e fecha com Esc.

## Consequências
- **Pacientes:** a regra de acesso continua no servidor; a busca não guarda nada.
- **Teclado:** nenhuma ação depende do mouse.
