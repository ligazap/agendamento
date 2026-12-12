---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem, oncologia, seguranca-do-paciente, portal]
---
# ADR-113: Cateter de longa permanência

## Contexto
A maior parte dos pacientes em quimioterapia usa um cateter venoso de longa permanência: port-a-cath, PICC ou cateter tunelizado. O cateter precisa de manutenção periódica: o port-a-cath sem uso é lavado a cada 4 semanas, e o PICC tem curativo e flush semanais. Também tem complicações próprias: obstrução, infecção, trombose, deslocamento e extravasamento. O sistema só citava o cateter na notificação de infecção da CCIH. Faltavam o cadastro do dispositivo, o histórico de cuidados e o controle do prazo.

## Decisão
- **Implante:** tipo, local, lúmens, data, quem implantou, marca, lote e se a ponta foi confirmada por imagem.
  - O intervalo de manutenção vem do tipo: 28 dias no port-a-cath e 7 no PICC e no tunelizado. O protocolo do serviço pode ajustar.
  - Um port-a-cath ativo por paciente.
- **Registros (enfermeiro ativo):**
  - uso e manutenção, sempre com o refluxo (presente ou não) e o flush (salina ou heparina) e, se houver, a agulha;
  - curativo;
  - complicação, com a conduta.
  - Uso, manutenção e curativo zeram o prazo. Os registros não mudam.
- **Alertas:** manutenção vencida, último uso sem refluxo (avaliar obstrução) e ponta não confirmada.
- **Retirada:** data e motivo (fim do tratamento, infecção, obstrução, trombose, deslocamento, extravasamento, óbito, outro com nota). O cateter retirado não muda.
- **Fila:** vencidos primeiro.
- **Indicadores:** ativos, vencidos, complicações e infecções de corrente sanguínea em 30 dias, e o % das retiradas em 12 meses por complicação.
- **Prontuário:** cateteres ativos no resumo e no cabeçalho; implantes, retiradas e complicações na linha do tempo (tipo `cateter`).
- **Portal:** "Seu cateter", com a data da próxima manutenção (ou o aviso de vencida) e os sinais de alerta.

## Alternativas consideradas
- **Ligar à punção na central de infusão (ADR-029):** a checagem já pede o acesso venoso pérvio; o registro de uso aqui é feito pela enfermagem à parte e pode ser ligado depois.
- **Aviso automático pelo WhatsApp da manutenção vencida:** útil, mas depende de modelo de mensagem do LigaZap; o portal mostra o prazo por enquanto.

## Consequências
- **Migration 101:**
  - `vascular_devices`: um port-a-cath ativo por paciente; retirado não muda.
  - `vascular_device_events`: o app só lê e insere; o gatilho exige o cateter ativo.
  - RLS e política nas duas.
- **API:** `GET/POST /api/v1/vascular-devices`, `GET /vascular-devices/:id`, `POST /vascular-devices/:id/events`, `POST /vascular-devices/:id/remove`. `GET /records` traz `cateteres`.
- **Aba "Cateteres"** (prefixo `vd`) e a seção "Seu cateter" no portal.
- **e2e 98zzf:**
  - permissões e datas;
  - vencimento;
  - um port-a-cath ativo;
  - regras de registro;
  - alerta de refluxo;
  - complicação;
  - PICC;
  - prontuário e linha do tempo;
  - portal;
  - retirada;
  - gatilho;
  - indicadores;
  - auditoria e RLS.
- **Pendências:** aviso pelo LigaZap da manutenção vencida; ligar o uso à punção da central de infusão; avisar a CCIH na infecção de corrente sanguínea.
