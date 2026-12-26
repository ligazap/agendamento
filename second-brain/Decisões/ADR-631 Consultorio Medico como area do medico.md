---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, navegacao, clinico]
---
# ADR-631: Consultório Médico como área do médico

## Contexto
O cartão "Consultório Médico" abria a Agenda (mesma tela do Atendimento › Agenda), sem função própria — só um redirecionamento. Outros cartões que caem numa tela existente ao menos a abrem **filtrada** (Farmácia/Central de Infusão → agenda de medicação; Exames; Consignados/OPME → estoque; Gestão de Autorizações → financeiro; UTI → leitos), então esses ficam.

## Decisão
- "Consultório Médico" passa a abrir o **Prontuário Eletrônico (PEP)** — a área do médico — em vez da Agenda. Mantém as telas relacionadas (atestado, receita, encaminhamento, pedido de exames, relatório), agora ao lado do prontuário, e ganha os atalhos de documentos do PEP (ADR-632).
- "Classificação de Risco / Triagem" continua apontando para o Pronto-Atendimento: a triagem é feita lá (tela coerente), não é um redirecionamento vazio.

## Consequências
- Só `public/navegacao.js` (fonte única do menu); `check-navegacao` ok. Compartilhar a aba `prontuario` entre dois cartões segue o padrão já usado (vários cartões abrem a mesma tela).
