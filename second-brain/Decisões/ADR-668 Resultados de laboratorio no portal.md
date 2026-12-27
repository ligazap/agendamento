# ADR-668 — Portal do paciente: resultados de laboratório liberados

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** — (sem schema novo)

## Contexto
O paciente já vê no portal os laudos de imagem (ADR-652). Faltava ver os resultados de laboratório liberados — valor, faixa de referência e o que está alterado — sem precisar ligar ou ir à recepção. Reusa `lab_orders`/`lab_results`.

## Decisão
- Serviço: `laboratorio.doPaciente(db, patientId)` traz os pedidos **liberados** do paciente (até 50) com os analitos que têm valor, cada um com valor, unidade, casas, faixa de referência e a marca "alterado" (fora da faixa). Sem dado interno de crítico/comunicação.
- Painel do portal (`portal.painel`) ganha a lista `laboratorio`; a página do portal (sem script, CSP) mostra a seção **"Resultados de laboratório (12 meses)"** com o exame, o código e a tabela de resultados, mais a nota de que a leitura é do médico.
- Só os pedidos do próprio paciente (consulta sob a sessão do portal, com RLS); nenhum grant novo.

## Segurança
Sem tabela nova. Leitura sob a sessão do portal e o papel de aplicação com RLS por tenant e por paciente. A página não traz achado crítico nem canal de comunicação interno. Nada pago (ADR-006).

## Alternativas
- Só PDF do laboratório: recusado — os valores estruturados já existem; mostrá-los é mais útil e sem anexo.
- Expor crítico ao paciente: recusado — a comunicação de crítico é clínica e feita pela equipe; o portal mostra só o valor e a referência.
