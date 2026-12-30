---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, precos, faturamento, particular]
---

# ADR-728: Tabela de Valores

## Contexto

O preço particular era um número só no cadastro do procedimento, sem data, sem histórico e sem tela para mudar. Taxas, diárias e materiais eram digitados em cada orçamento.

## Decisão

- Uma tela com tudo o que se cobra: consultas, exames, cirurgias, infusões e pacotes (vêm do cadastro) e itens avulsos (taxas, diárias, materiais, medicamentos, honorários e portes).
- Várias tabelas. A Particular é a padrão e nasceu com os preços do cadastro. As outras partem dela com um percentual, e um preço próprio vale mais que o percentual. O paciente pode ter a sua tabela.
- Preço com início, fim opcional e unidade opcional. Preço gravado não se altera nem se apaga: é substituído e fica no histórico. Não se grava preço com data passada.
- A regra de qual preço vale está numa função do banco (`preco_de`), nesta ordem: preço próprio da tabela na unidade, preço próprio geral, soma pelo porte (cirurgia), percentual sobre a Particular. Preço vencido sem substituto continua valendo, com alerta.
- Cirurgia sem preço fechado: cirurgião (porte cirúrgico), auxiliares (percentuais configuráveis) e anestesista (porte anestésico).
- Horário especial (noite, sábado, domingo, feriado): acréscimo só no particular, por tipo de atendimento, desligado até o hospital configurar.
- O agendamento grava a tabela e o valor. Na remarcação, mantém o valor de tabela e refaz só o acréscimo do horário.
- Reajuste em lote e planilha: primeiro a simulação, depois a aplicação, que confere se nada mudou no meio. Dá para desfazer até o dia em que começa a valer.
- Desconto máximo por perfil. Sem configuração, valem os limites antigos (20% no orçamento, 30% na conta).

## Consequências

- Os preços de convênio continuam na Administração de Contratos; a tela só os mostra ao lado.
- A CBHPM é paga e não vem no sistema. A clínica importa a que assina.
- `procedures.price_particular` e `checkup_packages.price` continuam aceitos (importação de hospital): um gatilho leva a mudança para a tabela Particular.
- O robô do WhatsApp e o portal usam a tabela do paciente, sem oferecer escolha.
