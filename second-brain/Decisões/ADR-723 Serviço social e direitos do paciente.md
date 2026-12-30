---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, atendimento]
---

# ADR-723: Serviço social e direitos do paciente

## Contexto

A triagem de distress encaminhava para o serviço social, mas o trabalho da assistente social não tinha registro. Pedidos de benefícios corriam por fora, com prazo perdido.

## Decisão

- Atendimento com tipo, data, assistente, necessidades, renda da família, resumo e retorno. Não muda depois de registrado.
- Anotação sigilosa: a API só devolve a quem escreveu, pelo login. Os demais veem que ela existe.
- O encaminhamento da triagem aparece na fila e se fecha ao registrar o atendimento.
- Pedido de benefício com lista de documentos e situações: juntando documentos, esperando resposta, exigência, aprovado, negado e encerrado. Cada etapa tem o seu prazo e avisa 7 dias antes. A revisão avisa 30 dias antes.
- Lista de direitos com quem pode e os documentos, como ponto de partida. A tela lembra de conferir a regra no órgão.

## Consequências

- O Croft não fala com INSS, Caixa ou prefeitura: as respostas são digitadas.
- O prazo de 30 dias para exigência e recurso é sugestão, e a equipe confere na carta.
- A anotação sigilosa não é cifrada: a cópia de segurança do banco a contém.
- TFD aqui é o pedido do direito. A viagem continua no transporte (ADR-144) e o remédio por outra via, no alto custo (ADR-716).
- Tabelas `social_visits`, `benefit_requests` e `benefit_request_log`. Indicador `servico_social` no Meu dia. O faturamento não tem acesso.
