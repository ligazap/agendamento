# ADR-649 — Gráfico de sinais vitais no PEP

## Contexto
A enfermagem já afere sinais vitais (`vital_signs`, ADR-034/202): temperatura, FC, FR, PA, SpO₂, dor e peso, por
`measured_at`. No prontuário, porém, não havia uma visão da **evolução temporal** desses sinais — recurso padrão no
Tasy/Amigo para acompanhar o paciente. Só leitura; a tabela já existe.

## Decisão (só leitura; nenhuma tabela nova)
- Serviço `prontuario.sinaisVitais(prontuario)`: últimas 200 aferições do paciente (mais recente primeiro) com os sinais.
  Rota `GET /records/vital-signs` (`allow(...STAFF)`).
- PEP: nova seção **Sinais vitais** com o último valor de cada sinal e uma minissérie temporal (sparkline em SVG, sem
  biblioteca, cor por `--accent`). A PA mostra sistólica/diastólica no último registro.

## Consequências
- O médico vê a tendência dos sinais sem sair do prontuário.
- `npm run -s check`: typecheck ok; e2e verifica a série do paciente com aferições e as chaves do gráfico. Nenhuma rota de
  escrita, nenhuma migração.
