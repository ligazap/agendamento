# ADR-646 — Relatório de cancelamentos (CSV)

## Contexto
O catálogo de relatórios CSV (tela Relatórios, em Gerencial) tinha agenda, faltas, financeiro, estoque e produção. Havia
o relatório de **faltas** (absenteísmo), mas não um de **cancelamentos** — informação que recepção e gestão usam para
análise de motivos e busca ativa, e que o Tasy/Amigo oferecem. Novo foco: relatórios e exportações.

## Decisão (só leitura; nenhuma tabela ou migração)
- `gestao.RELATORIOS` ganha o tipo `cancelamentos`, com o mesmo SQL da agenda filtrado por `status = 'cancelado'`
  (traz paciente, recurso, convênio, status financeiro e o **motivo do cancelamento**).
- A tela Relatórios lista o novo CSV. A exportação é auditada como as demais (LGPD: quem, quando, qual relatório e
  período), reaproveitando o fluxo existente.

## Consequências
- `npm run -s check`: typecheck ok; e2e **4135 OK / 0 falhas** (nova verificação: cabeçalho e só linhas de status
  cancelado). Contrato LigaZap 34 ok.
- Interface só acrescenta um item ao catálogo; nenhum arquivo novo, nenhuma rota nova (reusa `GET /reports/:tipo`) e
  service worker inalterado.
