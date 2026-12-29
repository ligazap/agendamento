---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, oncologia]
---

# ADR-716: Medicamento de alto custo por outra via

## Contexto

Parte dos remédios não vem do hospital nem do convênio: farmácia do Estado, ação judicial, doação, programa do laboratório. O pedido vivia em planilha, e a falta só aparecia no dia da aplicação.

## Decisão

- Um pedido por paciente, medicamento e via: montando, enviado, aprovado ou negado, encerrado. Negado pode ser enviado de novo. Doação pode ser aceita direto.
- Cada via começa com uma lista sugerida de documentos, que a equipe ajusta. A tela avisa que a lista certa é a do órgão.
- Entregas (com lote e validade), usos e acertos formam um saldo do paciente, que não entra no estoque do hospital e nunca fica negativo.
- Próximo uso: a próxima infusão marcada; sem ela, o último uso mais o intervalo; antes do primeiro uso, a data informada.
- Avisos: falta para o próximo uso em até 15 dias (em destaque em até 5), resposta atrasada, aprovação vencendo em 30 dias, lote vencendo em 30 dias, paciente falecido.
- Encerrar exige dar destino ao que sobrou.

## Consequências

- O uso é registrado à mão: a administração na infusão não baixa este saldo.
- A próxima infusão marcada é qualquer uma do paciente; se ele tem dois tratamentos, o aviso pode vir antes do necessário, nunca depois.
- O saldo que vale na data supõe que o lote que vence antes é usado antes. Acerto para mais entra sem lote e conta como válido.
- Tabelas `drug_access_requests` e `drug_access_log`. Indicador `alto_custo` no Meu dia.
