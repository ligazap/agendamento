---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, centro-cirurgico, seguranca]
---
# ADR-677: Registro anestésico e recuperação

## Contexto
O centro cirúrgico tinha o mapa, a fila, o checklist da cirurgia segura (ADR-322) e só o horário previsto da recuperação. Não havia avaliação pré-anestésica, ficha da anestesia nem critério para liberar o paciente da recuperação.

## Decisão (migration 276)
- **Avaliação pré-anestésica** (`preanesthetic_assessments`): ASA, peso, altura, Mallampati, via aérea difícil com plano, alergias conferidas, doenças, remédios, exames, técnica, consentimento e conclusão. Pode ser refeita até a indução; vale a última.
- **Ficha** (`anesthesia_records`, `anesthesia_entries`): só começa com o paciente em sala, avaliação sem "inapto", consentimento, fase "Antes da indução" da cirurgia segura e jejum de 8 h de sólidos e 2 h de líquidos claros. Emergência dispensa consentimento e jejum; fora dela, jejum curto exige justificativa. Sinais, drogas, fluidos e eventos têm hora e não se alteram. Droga que casa com alergia do prontuário pede ciência.
- **Recuperação** (`pacu_scores`, `pacu_discharges`): escala de Aldrete, dor e náusea. A alta é do anestesista, com 9 ou mais nos últimos 30 minutos; abaixo disso, com justificativa. Para casa, exige acompanhante. A UTI recebe sem Aldrete.
- **Trava**: cirurgia com ficha aberta aqui só vira "realizada" com a ficha encerrada e a alta registrada. Cirurgia sem ficha segue como antes, para não parar o centro cirúrgico na implantação.
- Entra na linha do tempo do prontuário. Plano Hospitais com Centro Cirúrgico.

## Consequências
- **A anestesia precisa confirmar o jejum, o corte do Aldrete e a validade de 30 minutos.** São constantes em `src/services/anestesia.ts`. O jejum é o de adulto; o de criança (leite materno, fórmula) entra por justificativa.
- A ficha eletrônica não tem assinatura digital: siga a regra do hospital para o documento assinado. Os sinais são digitados, sem ligação com o monitor. Nada pago (ADR-006).
