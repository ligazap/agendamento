---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, enfermagem, seguranca]
---
# ADR-701: Checagem da medicação pela pulseira

## Contexto
A pulseira já saía com código de barras (ADR-539), mas ninguém a lia na hora de administrar: o "paciente certo" era uma caixa marcada à mão.

## Decisão
- Cada prescrição aprazada ganha código (`MED-AAAA-NNNNNN`) e cada dose, uma etiqueta com o número dela no fim. Assim a etiqueta diz também a hora. A bolsa manipulada já tinha código (`MQT-…`) e passa a sair com o código de barras.
- A leitura da pulseira com a etiqueta confere paciente, item, hora, suspensão, dose já dada e, na bolsa, liberação, validade e check-in. Toda leitura fica em `bedside_scans`, inclusive a barrada: por isso a resposta é 200 com `ok: false` (um erro desfaria o registro).
- A leitura que confere vale 15 minutos, só para quem leu, e autoriza uma administração. Ela não substitui a segunda checagem da alta vigilância nem da quimioterapia.
- O administrador pode exigir a leitura. Exigida, administrar sem ler só com o motivo escrito, que aparece no relatório.
- Câmera: usa o leitor do navegador quando ele lê Código 39; senão (iPhone, Firefox), um leitor próprio, sem biblioteca. Só aceita quando duas linhas da imagem dão o mesmo texto.
- A guarda de `med_orders` passa a deixar a unificação de cadastros levar a prescrição: antes ela ficava no cadastro antigo.

## Consequências
- Migration 290. Começa opcional: exigir só depois de as etiquetas estarem em uso.
- A leitura por câmera foi testada com imagem simulada. Falta testar com pulseira impressa e os celulares da equipe.
- Medicação de demanda (sem aprazamento) não tem etiqueta.
- Correção (29/12/2026): os rascunhos de tela devolviam a pulseira e a etiqueta já lidas, e a próxima pulseira podia ser conferida com a etiqueta anterior. A leitura não vira mais rascunho, e a leitura barrada limpa os campos na hora.
