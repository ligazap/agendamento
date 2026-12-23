---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, notificacoes]
---
# ADR-361: Notificações do navegador

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
Os alertas ao vivo (ADR-352) só eram vistos com o sistema na frente. Quem trabalhava em outra janela não percebia uma resposta nova ou um valor crítico.

## Decisão
- **Ativação:** pelas Preferências ou pela busca geral, e só com a permissão do navegador. Vem desligado.
- **Quando avisa:** se um indicador do Meu dia sobe e o sistema não está em foco, aparece uma notificação com o título e a contagem ("1 resposta(s) a tratar (+1)"). O clique abre a tela certa.
- **Sem paciente:** nunca leva nome nem dado de paciente, porque a notificação aparece até com o computador bloqueado.

## Consequências
- **Servidor:** nenhuma rota nova; usa a mesma atualização dos alertas ao vivo.
- **Limite:** até 3 notificações por atualização, agrupadas por indicador (`tag`).
