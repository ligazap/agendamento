# ADR-640 — DRE comparativa (mês × mês anterior)

## Contexto
A DRE da Contabilidade mostrava só um período. No Tasy/Amigo o gestor compara o resultado do mês com o anterior para
ver a variação. Faltava isso no Croft (item 3 — otimização, direcionada aos módulos de gestão).

## Decisão (só interface; nenhum endpoint, serviço ou tabela novo)
- Na visão DRE da Contabilidade, um botão **"comparar com <mês anterior>"**. Ligado, a tela busca o mesmo relatório
  (`GET /accounting/reports/income`) para o mês escolhido e para o mês anterior e monta uma tabela de quatro colunas:
  conta, valor do mês, valor do mês anterior e **variação (R$ e %)**, nas receitas, despesas e nos totais (receita,
  resultado bruto, custos/despesas e resultado do período).
- Reaproveita o endpoint existente (duas chamadas no front). Sem migração, sem rota nova, sem mudança de serviço.

## Consequências
- `node --check public/app.js`: ok. Probe (Playwright): tela de Contabilidade sem erro de console e sem id repetido
  (o tenant demo tem plano de contas vazio, então a DRE sai cedo — comportamento normal).
- `npm run -s check`: e2e 4125 OK / 0 falhas, contrato 34 ok, typecheck ok (o e2e já cobre `/accounting/reports/income`).
- Nota de rumo: ao vasculhar o núcleo operacional e os módulos de gestão, confirmei que o sistema já é muito completo
  (contadores da agenda, TMA, MAR, conferência de caixa, achados de glosa, DRE/balanço/custos/VPL-TIR, BSC, 5W2H já
  existem). A otimização "profunda" rende poucas lacunas reais por vez, como esta; as levas de item 3 tendem a ser
  pequenas e pontuais, não de 10 itens.
