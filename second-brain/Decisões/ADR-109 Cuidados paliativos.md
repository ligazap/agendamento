---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, paliativos, prontuario, seguranca-do-paciente]
---
# ADR-109: Cuidados paliativos

## Contexto
Boa parte dos pacientes oncológicos precisa de cuidado paliativo, e as diretrizes pedem que ele comece cedo, junto ao tratamento. Faltavam ao sistema três coisas: uma forma padronizada de medir os sintomas ao longo do tempo, o registro dos objetivos do cuidado e as diretivas antecipadas de vontade (Res. CFM 1.995/2012), que precisam estar visíveis para quem atende o paciente numa intercorrência. A reunião multidisciplinar (ADR-107) já pode decidir "cuidados paliativos" como conduta, e o diário de sintomas (ADR-105) cuida dos efeitos da quimio, não do controle de sintomas na doença avançada.

## Decisão
- **Acompanhamento paliativo:** motivo do encaminhamento, objetivos do cuidado (combinados com o paciente e a família) e o intervalo de revisão (1 a 90 dias, padrão 14). Um ativo por paciente; encerra por óbito, alta, transferência ou recusa, com nota. Sem avaliação no intervalo, a revisão fica atrasada.
- **Avaliação ESAS-r** (Edmonton, 9 itens de 0 a 10: dor, cansaço, sonolência, náusea, falta de apetite, falta de ar, depressão, ansiedade e mal-estar, mais um problema livre) e a **PPS** (0 a 100%, de 10 em 10), com quem respondeu (paciente, cuidador ou profissional) e o profissional.
  - Alertas: item ≥ 7 é sintoma intenso; piora de 3 pontos ou mais no mesmo item desde a avaliação anterior.
  - A avaliação não muda depois de gravada; vale também sem acompanhamento ativo (ex.: interconsulta).
- **Diretiva antecipada de vontade:** registrada por um médico ativo, com o que o paciente (ou o representante que ele indicou) deseja sobre reanimação, ventilação mecânica, UTI, nutrição artificial e diálise (deseja, não deseja, não decidido), o local de preferência no fim da vida e a declaração nas palavras dele.
  - Uma vigente por paciente; não muda: para mudar, revoga (com motivo, fica no histórico) e registra outra.
  - O prontuário mostra o alerta no cabeçalho ("Não deseja: reanimação (RCP), ...") e a linha do tempo traz as diretivas e as avaliações.
- **Fila:** revisões atrasadas primeiro, depois quem tem sintoma intenso; contagem de ativos, atrasados, com sintoma intenso e com diretiva.
- **Permissões:** recepção, farmácia e admin registram; a equipe toda vê.

## Alternativas consideradas
- **ESAS pelo portal do paciente:** útil no domicílio, mas o paciente em fim de vida muitas vezes depende do cuidador e o diário de sintomas já ocupa o portal; fica para depois, reaproveitando o padrão do ADR-105.
- **Diretiva como documento assinado (ADR-091):** a resolução pede o registro no prontuário pelo médico; a assinatura do paciente pode ser acrescentada com o modelo de documento já existente.
- **Bloquear procedimentos pela diretiva:** a decisão na intercorrência é do médico, com o alerta à vista; o sistema não impede.

## Consequências
- **Migration 097:** `palliative_followups` (um ativo por paciente; encerrado não muda), `palliative_assessments` (o app só lê e insere; gatilho) e `advance_directives` (uma vigente; só a revogação, uma vez). RLS e política em todas.
- **API:** `GET/POST /api/v1/palliative`, `GET /palliative/patient?prontuario=`, `PATCH /palliative/:id`, `POST /palliative/:id/close`, `POST /palliative/assessments`, `POST /palliative/directives`, `POST /palliative/directives/:id/revoke`; `GET /records` traz `diretiva_antecipada`.
- **Aba "Cuidados paliativos"** (prefixo `pz`) com a série das avaliações; alerta no cabeçalho do prontuário; tipos `paliativo` e `diretiva_antecipada` na linha do tempo.
- **e2e 98zzb:** acompanhamento; validação da ESAS e da PPS; alertas de intensidade e piora; fila e contagem; diretiva (médico, representante, uma vigente, alerta, revogação, nova); gatilhos; objetivos; encerramento; linha do tempo; auditoria e RLS.
- **Pendências:** definir com a equipe de paliativos quem avalia e o intervalo padrão; avaliar a ESAS pelo portal e mostrar a diretiva no pronto atendimento e na internação.
