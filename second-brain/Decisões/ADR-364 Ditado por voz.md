---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, voz]
---
# ADR-364: Ditado por voz

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
Evoluções, motivos e observações tomam tempo de digitação.

## Decisão
- **Ativação:** pelas Preferências, desligado por padrão e só onde o navegador tem reconhecimento de voz.
- **Uso:** cada campo de texto ganha um botão de microfone que transcreve em português e acrescenta ao texto.
- **Local quando dá:** se o navegador permitir transcrever no próprio computador, o sistema pede isso.
- **Aviso:** em alguns navegadores o áudio é transcrito por um serviço do próprio navegador, fora do hospital. Por isso é opcional e a tela avisa.

## Consequências
- **Política:** o hospital decide se pode usar; dá para deixar desligado em todos os computadores.
- **Sem custo:** é um recurso do navegador, sem serviço contratado.
