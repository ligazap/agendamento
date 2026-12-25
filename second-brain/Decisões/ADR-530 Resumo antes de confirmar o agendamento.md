---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, agendamento]
---
# ADR-530: Resumo antes de confirmar o agendamento

## Contexto
A confirmação mostrava só a data, a sala e o médico. Erros de convênio ou de paciente apareciam depois de gravar.

## Decisão
- **O diálogo "Confirmar o agendamento" traz o resumo:**
  - paciente com idade;
  - quando e a duração;
  - procedimento, profissional e local (sala, andar, unidade);
  - pagamento: convênio, plano, coparticipação e se exige autorização, ou o valor particular;
  - preparo.
- **Logo abaixo, os avisos:** cadastro incompleto, paciente que falta muito (ADR-532) e os avisos da cobertura.
- **Depois de agendar:** "Copiar a mensagem" e "Abrir no WhatsApp", com a mensagem de confirmação pronta (link `wa.me`, gratuito).
  - O envio automático pelo LigaZap segue como antes.

## Consequências
- O atendente confere tudo antes de gravar e pode mandar a confirmação na hora, do próprio WhatsApp.
