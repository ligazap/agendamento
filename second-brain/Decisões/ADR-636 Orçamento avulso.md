# ADR-636 — Orçamento avulso / rápido

## Contexto
Inspirado no Conceive (Orçamento avulso). O orçamento particular do Croft (ADR-094) exige um paciente cadastrado.
Faltava um orçamento rápido para quem ainda **não** é paciente (balcão, telefone), só com nome, CPF e telefone digitados.

## Decisão
- Tabela `quick_quotes` (migration 260): código `ORA-AAAA-NNNNNN`, `patient_name`, `cpf`/`phone` opcionais, `items` (jsonb:
  descrição, quantidade, valor_unitário), `total` calculado no servidor, `status` aberto/fechado. RLS `tenant_isolation`,
  grants SELECT/INSERT/UPDATE a `ligasystem_app` (editável enquanto aberto; sem DELETE; worker sem grant), gatilho de
  `updated_at`.
- Editável enquanto `aberto`; `fechar` congela (depois não muda mais). Sem conversão automática em conta: "Agendar" é um
  atalho da interface que leva ao Novo agendamento (o cadastro do paciente é feito lá).

## Interface
- Nova tela **Orçamento avulso** (Financeiro): lista com busca (nome/CPF/código) e filtro de situação; "Novo orçamento",
  "Editar" e "Fechar" (só abertos), "Imprimir" (folha simples) e "Agendar". Itens digitados um por linha
  (`descrição; quantidade; valor`).

## Rotas
- `GET/POST /quick-quotes`, `GET/PATCH /quick-quotes/:id`, `POST /quick-quotes/:id/close` (recepção, faturamento, admin).

## Consequências
- Guardado no e2e (seção 98zzzzzzzzzzB): criação com total somado, busca, edição enquanto aberto, fechamento, bloqueio de
  edição depois de fechado, auditoria (`quick_quote`) e RLS.
