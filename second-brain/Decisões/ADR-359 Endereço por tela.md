---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, link]
---
# ADR-359: Endereço por tela

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
Todas as telas tinham o mesmo endereço. Não dava para salvar uma tela nos favoritos do navegador nem mandar o link para um colega, e o "voltar" do navegador saía do sistema.

## Decisão
- **Endereço:** cada tela tem o seu (`#/agenda`, `#/estoque`…), e voltar e avançar do navegador trocam de tela.
- **Abrir pelo link:** o link abre a tela certa, depois do login se for preciso.
- **Copiar link:** o cabeçalho tem o botão "Copiar link".
- **Permissão:** uma tela que o perfil não enxerga não abre pelo link.

## Consequências
- **Nada no endereço:** o link leva só o nome da tela, sem paciente nem filtro.
