---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, interface, prontuario]
---
# ADR-674: Ditado liberado, documentos com o paciente aberto e só atendimentos realizados

## Contexto
Três falhas relatadas pelo hospital:
1. O ditado por voz não preenchia nada em nenhuma tela. A API mandava `Permissions-Policy: microphone=()`, que proíbe o microfone no sistema inteiro, mesmo com a permissão dada no navegador.
2. Os botões de documentos do prontuário e do Consultório abriam a outra tela sem o paciente: era preciso procurar de novo.
3. "Atendimentos anteriores" misturava realizados com agendados, confirmados, cancelados, remarcados e faltas.

## Decisão (sem migration)
- **Microfone**: a política passa a `microphone=(self)` e `camera=(self)` (a foto do paciente usa a câmera); os outros sites continuam sem acesso. O ditado tenta o reconhecimento no próprio aparelho e, se o navegador não tiver o idioma, usa o serviço de voz dele. Religa no silêncio, mantém o que já estava digitado e avisa quando não consegue captar.
- **Documentos**: atestado, receita, pedido de exames, encaminhamento, relatório e sumário abrem já filtrados pelo paciente, com o nome dele no topo e no diálogo de emissão, o atendimento já escolhido e o botão de voltar ao prontuário.
- **Atendimentos anteriores**: só agendamentos com situação `realizado`, mais os registros clínicos não cancelados. "Agendados" mostra os futuros e os de hoje. O filtro da linha do tempo completa não muda na API (`eventos`).

## Consequências
- Com o serviço de voz do navegador, o áudio é processado pelo fabricante dele (Google, Microsoft ou Apple); por isso o ditado continua desligado até o usuário ligar.
- O teste de tela (seção 11) usa um reconhecedor simulado: a voz real só se confere num computador com microfone. Nada pago (ADR-006).
