# ADR-669 — Estoque: contagem / inventário cíclico com acerto

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 273

## Contexto
O estoque (`inventory_items`/`inventory_lots`, ADR-059) tinha entrada, baixa FEFO, lotes, descarte e alerta de validade, mas não tinha **conferência periódica**: comparar o saldo do sistema com a contagem física e acertar a diferença. Sem isso o saldo vai acumulando erro (perdas, quebras, baixas fora do sistema) e os bloqueios por estoque deixam de ser confiáveis.

## Decisão
- Tabelas novas: `inventory_counts` (sessão de contagem, com escopo opcional por categoria, status aberta/fechada/cancelada e acurácia) e `inventory_count_lines` (uma linha por lote, com `system_qty` tirado na abertura e `counted_qty` lançado na contagem).
- Serviço `contagemEstoque.ts`: `abrir` (tira a foto dos lotes com saldo do escopo; só uma contagem aberta por escopo, garantido por índice único parcial), `contar` (lança a quantidade física de um lote), `fechar` (exige todos os lotes contados; para cada lote divergente o saldo passa a ser o contado — um `UPDATE inventory_lots` que o gatilho de 058 propaga para o saldo do item — com um movimento `inventory_movements` do tipo `ajuste`; grava a acurácia = % de lotes sem divergência), `cancelar` e `listar`.
- O acerto é sempre feito **no lote** porque o saldo do item é a soma dos lotes, mantida por gatilho, e não aceita escrita direta.
- Rotas em `/inventory/counts` (`allow('farmacia')` nas escritas, STAFF na leitura). UI na tela Estoque: card "Contagem de estoque" com nova contagem, contagem por lote e fechamento com a acurácia.

## Segurança
Tabelas com RLS e política `tenant_isolation` (`current_tenant()`), `GRANT SELECT, INSERT, UPDATE` a `ligasystem_app` (sem DELETE), sem grant a anon/authenticated nem ao worker. O acerto usa o mesmo caminho de movimento auditado do estoque; o fechamento é auditado com os ajustes e a acurácia. Nada pago (ADR-006).

## Alternativas
- Escrever direto em `quantity_on_hand`: impossível e indesejado — o gatilho de 058 bloqueia; o saldo é derivado dos lotes.
- Ajuste avulso por item (sem sessão de contagem): recusado — perde a rastreabilidade da conferência (quem contou, quando, divergência por lote e acurácia).
- Contagem por item (não por lote): recusado — o acerto precisa cair num lote (validade/FEFO), senão o saldo do item e os lotes divergem.
