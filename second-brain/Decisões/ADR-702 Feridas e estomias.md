---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, enfermagem, prontuario]
---
# ADR-702: Feridas e estomias

## Contexto
Havia a escala de risco e a lesão por pressão como evento, mas não o acompanhamento: medida, curativo, foto e próxima troca ficavam no texto da evolução.

## Decisão
- `wounds` guarda a lesão ou o estoma; `wound_assessments`, cada avaliação ou troca; `wound_photos`, a foto (até 400 KB, reduzida no aparelho).
- A avaliação não se altera. A errada é anulada uma vez, com motivo: sai do gráfico e dos avisos e continua à vista. O material baixado não volta.
- Calculados: área (comprimento × largura) e escore PUSH. Avisos: troca de hoje ou atrasada, área 20% maior que a anterior, redução menor que 20% em 28 dias, dois ou mais sinais de infecção, estoma escuro e pele lesionada em volta.
- O material sai do estoque na hora: insumo, kit ou medicamento comum. Controlado e quimioterápico têm caminho próprio.
- Lesão por pressão que surgiu no hospital abre sozinha o evento de segurança do paciente.
- Entra na linha do tempo, no Meu dia, na guarda do prontuário (LGPD) e nos acessos registrados.

## Consequências
- Migration 291. As fotos ocupam o banco gratuito: 1.000 fotos podem chegar a 400 MB no pior caso; o comum é bem menos.
- O PUSH foi criado para lesão por pressão; nas outras feridas a tela o apresenta só como tendência.
- Os limites dos avisos (20% e 28 dias) devem ser validados pela enfermagem.
