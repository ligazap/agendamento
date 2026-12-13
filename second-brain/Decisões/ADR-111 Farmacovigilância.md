---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, farmacia, seguranca-do-paciente, oncologia, anvisa]
---
# ADR-111: Farmacovigilância

## Contexto
Reações adversas a medicamentos, sobretudo a quimioterápicos e anticorpos, são frequentes na oncologia. O serviço de saúde precisa notificar as suspeitas à Anvisa pelo VigiMed e acompanhar o desfecho. O sistema registrava a reação infusional na quimio e a alergia no prontuário, e a segurança do paciente (incidentes) já tinha a categoria "medicação". Faltavam a ficha de farmacovigilância, a avaliação de causalidade pela farmácia e o controle do envio.

## Decisão
- **Notificação** (recepção, farmácia ou admin; o profissional notificador é opcional):
  - o remédio suspeito: classe (medicamento, quimioterápico, imunobiológico, contraste, outro), lote, fabricante, dose, via, indicação e início do uso;
  - a reação: início, descrição e grau CTCAE (1 a 5);
  - os critérios de gravidade da OMS (óbito, risco de vida, hospitalização, incapacidade, anomalia congênita, clinicamente relevante);
  - se a reação é esperada pela bula, a conduta com o remédio e o desfecho.
  - CTCAE 5 exige o desfecho óbito, e o óbito vira critério de gravidade sozinho.
- **Avaliação da causalidade:** feita pela farmácia, com um farmacêutico ativo, pelo **algoritmo de Naranjo** (10 perguntas). A pontuação classifica a causalidade: definida ≥ 9, provável de 5 a 8, possível de 1 a 4, duvidosa ≤ 0.
  - Com causalidade definida ou provável, a farmácia pode registrar a alergia no prontuário, que passa a alertar a prescrição e a conciliação.
  - Se a alergia já está ativa, a ficha só se liga a ela.
- **Envio:** a farmácia registra o protocolo do VigiMed ou descarta a ficha com motivo (não é reação adversa, duplicada).
  - Prazo interno para enviar: 3 dias para a grave e 30 para as demais.
  - Depois do envio, só o desfecho muda, e os critérios de gravidade só podem ser acrescentados. O gatilho no banco garante essa regra.
- **Alertas na ficha:** alergia já registrada ao remédio e outra notificação do mesmo remédio para o paciente.
- **Fila:** a grave primeiro e as fora do prazo marcadas.
- **Indicadores do ano:** total, graves, por quimioterápico, causalidade, % enviadas no prazo e os remédios mais notificados.
- **Exportação CSV** com os campos do VigiMed. O paciente aparece pelas iniciais e pelo nascimento, sem nome nem documento.
- **Prontuário:** a reação entra na linha do tempo (tipo `reacao_adversa`).

## Alternativas consideradas
- **Integração direta com o VigiMed:** a Anvisa não oferece API pública para serviços de saúde; o envio é feito no formulário, com o CSV de apoio.
- **Usar a ficha de incidente (segurança do paciente):** incidente é falha de processo (erro de medicação); a reação adversa pode ocorrer com o uso correto e tem fluxo regulatório próprio.
- **Escalas WHO-UMC ou Liverpool:** o Naranjo é o mais usado no Brasil e cabe num formulário; outras escalas podem entrar como nota.

## Consequências
- **Migration 099:** `adverse_drug_reactions`, com CHECKs de coerência (avaliada exige causalidade, notificada exige protocolo, óbito exige critério) e gatilho de imutabilidade. RLS e política.
- **API:**
  - `GET/POST /api/v1/adverse-reactions`;
  - `GET /adverse-reactions/indicators`, `/export`, `/:id`;
  - `POST /adverse-reactions/:id/assess`, `/submit`, `/discard`, `/outcome`.
- **Aba "Farmacovigilância"** (prefixo `fv`).
- **e2e 98zzd:**
  - permissões e validações;
  - prazo da grave;
  - fila;
  - Naranjo;
  - alergia;
  - alertas;
  - envio;
  - imutabilidade;
  - descarte;
  - óbito;
  - indicadores;
  - exportação;
  - linha do tempo;
  - auditoria e RLS.
- **Pendências:** definir com a farmácia quem envia ao VigiMed e o prazo interno; ligar a reação infusional da quimio à notificação.
