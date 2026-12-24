---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, licencas, seguranca, api]
---
# ADR-502: Plano do hospital na API

Fecha a pendência da ADR-480: o plano contratado fica gravado no banco e a API barra os módulos fora dele. Nada pago nem externo (ADR-006).

## Contexto
- A interface já escondia os módulos fora do plano (cadeado e "Módulo não contratado").
- Ela lia `licencas.plano` do `/me`, que não existia; valia sempre Hospitais Oncológicos.
- A API não conferia plano nenhum: uma chamada direta abria qualquer módulo.

## Decisão
- **Onde gravar:** chave `plano` em `tenants.licenses` (migration 242). Valores: `clinicas`, `hospitais`, `hospitais_cc` e `hospitais_onco`.
  - Os planos são cumulativos, como em `public/navegacao.js`.
  - O plano chega em toda requisição pela autenticação, que já lia `licenses`. As funções de login não mudaram.
  - Uma regra CHECK no banco aceita só os 4 valores.
  - Os hospitais já cadastrados e os novos ficam em `hospitais_onco`, então nada muda para eles.
- **Quem muda:** só a plataforma, por SQL como dono do banco. O papel `ligasystem_app` não tem UPDATE em `tenants` (migration 002), então nenhum admin de hospital sobe o próprio plano.
  ```sql
  UPDATE tenants SET licenses = jsonb_set(licenses, '{plano}', '"hospitais"') WHERE slug = '<hospital>';
  ```
  - As sessões abertas pegam o novo plano na próxima requisição.
- **Bloqueio** (`src/middleware/plano.ts`, depois da autenticação): o primeiro trecho do caminho da rota é procurado numa tabela de 132 prefixos, cada um com o plano mínimo.
  - Fora do plano, leitura e escrita respondem 402 `PLANO_NAO_CONTRATADO`, com o módulo e o plano na mensagem.
  - Rotas fora da tabela seguem liberadas: são do plano Clínicas ou comuns a várias telas (pacientes, agenda, Meu dia, ramais, assinaturas, LGPD, orçamentos, parenteral, mapa de ocupação, comissão de óbitos).
- **Interface:** os contadores dos módulos (`*/summary`) só são pedidos quando a tela faz parte do plano (`noPlano` em `menu.js`).

## Verificação
- e2e: o hospital de teste "Onco Vida" fica no plano Clínicas.
  - Quimioterapia, leitos, centro cirúrgico e AIH respondem 402; pacientes e agenda seguem.
  - O papel da aplicação não altera o plano (42501), e o banco recusa um plano fora da lista (23514).
  - Toda entrada da tabela de prefixos existe na API.
- Playwright: como admin e como recepção do plano Clínicas, todas as telas liberadas abrem sem nenhuma resposta 402.

## Consequências
- Rota nova de um módulo acima de Clínicas: acrescentar o prefixo em `PREFIXOS` (o e2e confere que cada prefixo existe).
- O bloqueio vale por módulo, não por filtro de tela. A UTI usa a rota de leitos e fica no plano Hospitais.
- Vender um plano menor exige só o UPDATE acima; não há tela para isso.
