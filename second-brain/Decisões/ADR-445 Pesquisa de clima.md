---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, clima]
---
# ADR-445: Pesquisa de clima

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Medir o clima com regularidade orienta as ações de gestão de pessoas.

## Decisão
- **Criar (admin):** título, período de até 61 dias e grupo mínimo de respostas (3 a 20, padrão 5). Não pode haver duas pesquisas no mesmo período.
- **Perguntas fixas:** eNPS (0 a 10, "recomendaria o hospital como lugar para trabalhar") e cinco afirmações de 1 a 5: recursos, reconhecimento, comunicação com a liderança, segurança para relatar erros e carga de trabalho.
- **Comparação:** perguntas fixas permitem comparar uma pesquisa com a outra.
- **Encerrar antes do prazo:** admin.

## Consequências
- **Tabela** `climate_surveys`.
- **Auditoria:** `criar_pesquisa_clima` e `encerrar_pesquisa_clima`.
