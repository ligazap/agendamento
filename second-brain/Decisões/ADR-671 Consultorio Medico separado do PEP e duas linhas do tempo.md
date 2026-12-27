---
tipo: decisao
status: aceita
data: 2026-12-27
projeto: "[[Croft]]"
tags: [adr, navegacao, clinico]
---
# ADR-671: Consultório Médico com área própria e duas linhas do tempo no PEP

## Contexto
Desde o ADR-631/660, "Consultório Médico" e "Prontuário Eletrônico (PEP)" eram o **mesmo** `data-tab="prontuario"`: o menu só trocava os documentos listados. Na prática o médico tinha uma tela única, de leitura e de ação ao mesmo tempo, e para abrir a ficha de um paciente da fila ainda era preciso voltar à Chamada. O ADR-660 já havia adiado "separar de vez PEP e Consultório" e dar uma fila ao médico. Além disso, a linha do tempo do PEP juntava tudo (passado e futuro) numa lista só, dificultando ver o que já aconteceu e o que ainda está marcado.

## Decisão (só interface + um ajuste de leitura no backend)
- **Consultório Médico vira tela própria** (`data-tab="consultorio"`, `loadConsultorio`), a área de **ação** da consulta:
  - **Fila do consultório**: os pacientes chamados ou em atendimento (reaproveita `GET /queue`); "Iniciar e abrir ficha" / "Abrir ficha" abre a ficha num clique via `POST /queue/tickets/:id/open` (ADR-660), sem digitar prontuário.
  - Ficha enxuta: alergias/precauções, resumo clínico (ADR-632), sinais vitais, **nova evolução SOAP** (mesmos modelos), **atalhos de documentos** (atestado, receita, pedido de exames, encaminhamento, relatório, sumário), as duas linhas do tempo compactas e **"Concluir atendimento"** (marca a consulta como `realizado`, tirando a senha da fila — papéis da frente).
  - "Prontuário completo (PEP)" leva o mesmo paciente ao PEP.
- **PEP (`prontuario`) fica como prontuário de leitura/referência**: alergias, problemas CID-10, evoluções assinadas, sinais vitais e, no lugar da linha do tempo única, **duas**:
  - **Atendimentos agendados**: atendimentos ainda por vir (agenda em aberto, data futura), do mais próximo ao mais distante.
  - **Atendimentos anteriores**: todo o histórico já ocorrido (atendimentos realizados, faltas, cancelamentos e os demais eventos clínicos), do mais recente ao mais antigo; o filtro por tipo age sobre essa lista.
- As duas listas também aparecem, compactas, no Consultório.
- Backend: `linhaDoTempo` passa a devolver, além de `eventos` (mantido), as fatias `anteriores` e `agendados` (um atendimento é "agendado" quando é `agendamento` com situação `agendado`/`confirmado` e data no futuro). Sem migration, sem tabela, sem campo novo — só partição em memória do que já era consultado.

## Consequências
- `public/navegacao.js` (a entrada do Consultório aponta para a tela própria; `check-navegacao` ok, com o botão `data-tab="consultorio"` em `index.html`), `public/app.js`, `public/index.html`, `public/recursos.js` e `src/services/prontuario.ts`. Reaproveita `ppResumoGrid`, os atalhos de documentos, a evolução SOAP e a renderização da linha do tempo (extraídas em funções compartilhadas), então PEP e Consultório não divergem. Evolução segue assinada e imutável (correção por adendo). Nada pago (ADR-006).
