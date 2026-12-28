---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, importacao, pacientes, agenda]
---
# ADR-693: Importar pacientes e agenda por planilha

## Contexto
Quem vem de outro sistema precisava digitar pacientes e agenda um a um.

## Decisão
- Só o admin. Excel (.xlsx) ou CSV, até 2.000 linhas, lido no navegador e sem biblioteca nova. O servidor recebe as células, não o arquivo.
- Conferência antes de gravar: pronta, com erro, já existe, ou parecida com outro paciente (mesmo nome e nascimento). A parecida só entra se for marcada. Nada é gravado antes da confirmação.
- Paciente já cadastrado não é alterado.
- A gravação é em partes e pode ser retomada. Cada chamada pega linhas que ninguém está gravando: dois cliques não duplicam.
- A agenda passa pelas mesmas regras de um agendamento comum (choque, bloqueio, sala, financeiro). O paciente não recebe a mensagem de confirmação; os lembretes automáticos seguem as regras do hospital.
- Os dados da planilha ficam cifrados e são apagados ao importar, descartar ou vencer (7 dias).

## Alternativas descartadas
- **Atualizar cadastros existentes pela planilha**: um arquivo antigo apagaria dados corrigidos.
- **Criar o convênio que falta**: um nome digitado errado viraria um convênio novo.

## Consequências
- Migration 282.
- Não há desfazer: paciente cadastrado não se apaga. O prontuário no formato `PR-000000` é reservado à numeração do sistema.
