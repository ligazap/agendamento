---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, prontuario, consultorio]
---
# ADR-698: Fichas por especialidade

## Contexto
A evolução era texto livre com modelos (ADR-648). Pressão, peso ou escala de dor escritos no texto não viravam série nem dava para exigir um campo.

## Decisão
- O administrador monta a ficha: número (unidade, limites, gráfico), escolha, várias escolhas, sim ou não, texto, data e títulos; obrigatório por campo. Há três exemplos para começar.
- O médico preenche no Consultório ou no Prontuário e assina. A ficha guarda a cópia dos campos daquela versão e não se altera (gatilho no banco). A correção é outra ficha que substitui a original, uma vez, com motivo.
- O campo tem um id que o acompanha entre as versões e liga os pontos do gráfico. Mudou o tipo ou a unidade, ganha outro id: valores em unidades diferentes nunca ficam na mesma linha.
- O gráfico usa a data do atendimento e ignora as fichas corrigidas.
- "Usar na evolução" leva as respostas para o Objetivo do SOAP, sem copiar à mão.
- Abrir as fichas conta como leitura do prontuário (ADR-692).

## Alternativas descartadas
- **Trocar a evolução pela ficha**: o raciocínio clínico continua em texto; a ficha guarda o que se mede.
- **Uma tabela por especialidade**: cada mudança exigiria uma migration.

## Consequências
- Migration 287. O rascunho da ficha fica só na memória da página: recarregar o navegador o perde, de propósito.
