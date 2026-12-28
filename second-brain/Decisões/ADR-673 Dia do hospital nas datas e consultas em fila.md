---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, datas, banco]
---
# ADR-673: O dia do hospital em todas as datas e consultas em fila no pg

## Contexto
O servidor (Render) e o banco (Supabase) rodam em UTC. Das 21h à meia-noite de São Paulo, `toISOString()` e `current_date` já devolvem o dia seguinte. Alguns módulos usavam esse dia: a receita aparecia vencida um dia antes, a idade mudava na véspera do aniversário, a resposta da ouvidoria e a devolução ao SAME no último dia contavam como atrasadas e a NFS-e cancelada na última noite do mês caía no mês seguinte. O PR 104 (11/12/2026) corrigia parte disso, mas não foi mesclado e ficou com conflitos; esta decisão o substitui.

Além disso, vários serviços fazem consultas num `Promise.all` com o mesmo cliente do pg, o que está obsoleto e deixa de funcionar no pg 9.

## Decisão (sem migration)
- **`src/services/dia.ts`**: `hojeEm(timezone)`, `idadeHoje(nascimento, timezone)`, `FUSO_SQL` e `HOJE_SQL` (o `current_date` do hospital). "Hoje" não sai mais de `toISOString()` nem de `current_date`.
- **Corrigidos pelo PR 104**: receituário, prescrição de QT (idade), ouvidoria, SAME, NFS-e (resumo e livro), atestados (filtro), imunização e RHC.
- **Corrigidos agora, fora do PR 104**: idade no PEP e na nutrição; vencimento de anexos do paciente e do credenciamento; competência das retenções; aviso de "não chegou"; ano da mensagem de aniversário; prazo sugerido para trazer documento; e as janelas de dias (30 a 365) dos painéis clínicos, que usavam `current_date`.
- **`conectar()`** (`src/db.ts`): cada cliente do pool tem uma fila, e a consulta só sai quando a anterior termina. Não muda o tempo (o pg já manda uma por vez) nem o código dos serviços.

## Consequências
- O e2e (seção 98zzzzzzzzzzO) fixa horários de 22h30 e usa um fuso cujo dia difere do de UTC a qualquer hora, então pega o erro sem depender de quando roda. Também falha se o aviso de consultas em paralelo do pg voltar.
- Os dados gravados não mudam: só a leitura (prazo, vencimento, mês e idade) passa a usar o dia certo. Nada pago (ADR-006).
