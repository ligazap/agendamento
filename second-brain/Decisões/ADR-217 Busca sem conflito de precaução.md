---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, agenda, ccih, disponibilidade]
---
# ADR-217: Busca sem conflito de precaução

## Contexto
A regra da precaução de contato ([[ADR-215 Precaução de contato na agenda]]) só agia na marcação. A busca de horários oferecia horários que a marcação recusava depois (`PRECAUCAO_EXIGE_ULTIMO_HORARIO`, `SALA_RESERVADA_PRECAUCAO`), e o paciente ou a recepção escolhia um horário para ouvir um erro.

## Decisão
- **Mesma regra na busca:** `findSlots` passa os horários pelo filtro único da busca (`filtroBusca`, que junta também o látex e o jejum, ADR-225 e ADR-227), uma consulta só para a lista inteira, com as mesmas condições da marcação.
- **Com paciente em precaução:** some o horário que tenha outro atendimento ativo depois, na mesma sala e no mesmo dia.
- **Com ou sem paciente:** some o horário depois de um atendimento em precaução na mesma sala e dia, sem a limpeza terminal de isolamento concluída depois do início dele.
- **Fora da regra:** como na ADR-215, salas de isolamento, salas coletivas e centro cirúrgico.
- Vale para todos que usam a busca: disponibilidade (recepção, bot, portal), remarcações, séries, ciclos, jornadas, aviso de atraso e a capacidade das cotas.

## Consequências
- Sem migration e sem rota nova; a verificação na marcação continua (corrida entre a busca e a marcação).
- O filtro roda depois do limite da busca: num dia muito cheio, a lista pode vir com menos horários que o limite, como já acontece com a reserva temporária de vaga.
- e2e 98zzzzzzzze.
