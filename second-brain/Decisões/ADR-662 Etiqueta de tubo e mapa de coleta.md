# ADR-662 — Laboratório: etiqueta de tubo e mapa de coleta

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 271

## Contexto
Na coleta faltavam duas coisas práticas: saber **em que tubo** cada exame vai (e quantos tubos tirar do paciente) e ter uma **lista de quem coletar** no posto, com os tubos, para organizar a rotina. Sem isso, erro de tubo e idas e vindas.

## Decisão
- Coluna `tube` em `lab_analytes` (soro, EDTA, citrato, fluoreto, heparina, urina, outro). O catálogo padrão já vem preenchido (hemograma→EDTA, glicemia→fluoreto, coagulograma→citrato, demais→soro). O conjunto de tubos de um pedido é derivado dos analitos dos seus exames e exposto em `pedido.tubos`.
- **Etiqueta de tubo** (UI, imprimível): botão **"Etiqueta de tubo"** no detalhe de um pedido já coletado gera uma etiqueta por tubo (90×30 mm) com nome, prontuário, código do pedido, tubo e o **código da amostra em barras** (Code 39, mesmo helper da pulseira — ADR-539). Sem servidor novo: a página é montada no front e impressa com Ctrl+P.
- **Mapa de coleta**: `GET /lab/collection-map` (STAFF) lista os pedidos aguardando coleta (urgentes primeiro), com paciente, exames, tubos e recoletas. Tela **"Mapa de coleta"** mostra e imprime a lista para o posto.

## Segurança
Sem tabela nova (só a coluna `tube`). As rotas são STAFF. A etiqueta e o mapa não expõem dado clínico além de identificação e exames. Nada pago (ADR-006).

## Alternativas
- Renderizar a etiqueta no servidor: desnecessário — o front já imprime pulseira/etiquetas assim (ADR-539), e o código da amostra já está no pedido.
- Tubo fixo por código de exame no código-fonte: recusado — fica no catálogo, que o laboratório revisa como já faz com referência e valor crítico.
