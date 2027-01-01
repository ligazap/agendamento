---
tipo: decisao
status: aceita
data: 2026-12-31
projeto: "[[Croft]]"
tags: [adr, centro-cirurgico, enfermagem]
---

# ADR-731: Pós-operatório

## Contexto

O sistema preparava a cirurgia, registrava o ato e a recuperação na sala, mas perdia o paciente depois da alta. A maior parte das infecções da ferida aparece em casa: sem procurar, o hospital não fica sabendo.

## Decisão

- Cada cirurgia realizada pede contatos: nos primeiros dias em casa (24 a 72 horas), com 10 dias, com 30 e, quando há implante, com 90. Os 30 e os 90 dias seguem o prazo da vigilância da infecção do sítio cirúrgico.
- A lista é calculada da agenda e da alta do leito; nada é gerado antes. Internado, falecido e quem já operou de novo não entram.
- O roteiro pergunta temperatura, dor, ferida, dreno, sintomas gerais, antibiótico por causa da ferida e se procurou outro serviço.
- As respostas geram o sinal de alarme: urgente (conduta em 1 hora) ou moderado (em 24 horas). O alarme fica na lista até alguém registrar a conduta.
- Quando as respostas apontam infecção da ferida, a equipe pode notificar a CCIH ao registrar a conduta. A CCIH confirma ou descarta, como já fazia (ADR-031).

## Consequências

- Nenhuma mensagem sai sozinha: quem liga é a equipe. O sistema separa quem precisa de avaliação e não faz diagnóstico.
- A taxa de infecção usa as cirurgias de 45 a 135 dias atrás e só conta o que a CCIH confirmou. Ela aparece junto com o número de pacientes contatados aos 30 dias, porque sem contato a taxa fica baixa sem motivo.
- Tabela `postop_calls`: o contato não muda; a conduta é gravada uma vez. Indicador `pos_operatorio` no Meu dia e cartão no prontuário.
