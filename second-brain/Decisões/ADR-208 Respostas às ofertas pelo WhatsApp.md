---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, whatsapp, ligazap, ofertas]
---
# ADR-208: Respostas às ofertas pelo WhatsApp

## Contexto
As ofertas da lista de espera (ADR-197), da antecipação (ADR-201) e do sobreaviso (ADR-203) pedem "1 para aceitar, 2 para recusar", mas o LigaZap não sabia levar a resposta de volta: a equipe aceitava à mão.

## Decisão
- **Endpoint único do conector:** `POST /api/v1/ligazap/ofertas/responder` com `tipo` (lista_espera, antecipacao, sobreaviso), `id`, `resposta` (aceitar, recusar), `telefone` e, no sobreaviso, `slot_token`.
- **Dono da oferta:** o telefone tem de ser do paciente da oferta; senão, `nao_autorizado`.
- **Nunca falha por regra de negócio:** o resultado é `aceita`, `recusada`, `encerrada` (prazo vencido ou outra pessoa levou), `indisponivel`, `nao_autorizado` ou `nao_encontrada`, sempre com `mensagem_whatsapp` pronta. Responder de novo devolve o mesmo resultado.
- **LigaZap:** guarda a oferta enviada (`integracao_ofertas`), reconhece o "1"/"2" na janela da oferta e chama a operação `responderOferta`; sem a operação, passa à equipe.

## Consequências
- **Sem migration no LigaSystem:** reusa as funções de aceite e recusa de cada tipo, dentro de SAVEPOINT.
- **Configuração:** `GET /api/v1/ligazap/configuracao` passa a trazer `responderOferta`.
- **LigaZap:** tabela `integracao_ofertas`, `fn_processar_oferta`, `concluir_oferta_agenda` e `processarOfertas` no conector (branch `claude/respostas-ofertas`).
