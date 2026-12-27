# ADR-660 — Consultório Médico ágil: chamar e abrir a ficha num passo

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** nenhuma

## Contexto
A tela do médico (Consultório Médico e PEP são o mesmo `data-tab="prontuario"`, só mudam os documentos listados no menu) já traz a ficha completa: alergias e precauções, resumo, problemas (CID-10), evoluções SOAP assinadas, linha do tempo, sinais vitais e os alertas oncológicos. O que faltava era agilidade no começo do atendimento: ao **chamar/iniciar** o paciente no painel de chamada, o médico ainda precisava ir à tela e **digitar o prontuário à mão** para abrir a ficha. Dois passos manuais e propensos a erro no momento mais corrido.

## Decisão
- Novo passo único **"chamar e abrir a ficha"**: `chamada.abrir` (rota `POST /queue/tickets/:id/open`, papéis da frente — recepção/farmácia/admin). Se a senha está `chamado`, **inicia o atendimento** (mesmo efeito e auditoria `inicio` do `start`); se o paciente já está `em_atendimento` (ou concluído), apenas **devolve os dados** para reabrir a ficha. **Valida o prontuário antes** de iniciar, para não mudar a situação de um paciente sem prontuário (422 `SEM_PRONTUARIO`); fora desses estados, 409 `CHAME_ANTES`.
- UI (painel de chamada): **"Iniciar atendimento"** passa a abrir a ficha completa direto (prontuário já carregado, sem digitar), e a linha em atendimento ganha **"Abrir ficha"** para reabrir. O front chama `/open`, recebe o prontuário e navega para a tela `prontuario` (helper `abrirFichaPaciente`), onde a ficha já é montada por `ppAbrir`.
- Sem tabela nem migration novas: reaproveita `queue_tickets`, `iniciar` e a ficha (`GET /records`). Os documentos (atestado, receita, encaminhamento, pedido de exames, relatório, sumário) e a nova evolução SOAP seguem no topo da ficha, como já eram.

## Segurança
Sem mudança de dados. `/open` é dos papéis da frente (como `/start`); abrir a ficha segue exigindo STAFF (`/records`). A ação é auditada uma única vez como `inicio` (idempotente ao reabrir). Nada pago (ADR-006).

## Alternativas
- Fila dedicada do médico ("Meu consultório", próximo/chamar por sala) e unificar de vez PEP e Consultório: adiado — escopo enxuto foi o escolhido; o `/open` já entrega a agilidade pedida sem mexer na navegação.
- Deixar o front encadear `/start` + `/records`: recusado — `/start` recusa reabrir quem já está em atendimento (`TRANSICAO_INVALIDA`); `/open` é idempotente e valida o prontuário antes, num só lugar auditável.
