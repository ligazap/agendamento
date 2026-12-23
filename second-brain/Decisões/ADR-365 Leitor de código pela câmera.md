---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, codigo]
---
# ADR-365: Leitor de código pela câmera

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
Pulseiras e etiquetas têm código de barras ou QR, mas só quem tinha leitor USB conseguia ler.

## Decisão
- **Uso:** onde o navegador tem `BarcodeDetector` e câmera, a busca geral ganha o botão de leitura. Ele lê QR, Code 128, Code 39, EAN-13 e Data Matrix, e põe o texto lido na busca.
- **Privacidade:** a imagem não é gravada nem enviada.
- **Sem suporte:** o botão não aparece. O leitor USB continua funcionando, porque digita como um teclado.

## Consequências
- **Sem biblioteca:** nada externo, só o detector do navegador.
