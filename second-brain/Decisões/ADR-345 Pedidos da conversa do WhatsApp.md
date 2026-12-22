---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, ligazap, whatsapp, portal, comissoes, faltosos]
---
# ADR-345: Pedidos da conversa do WhatsApp

## Contexto
Primeira etapa da fase LigaZap. Três pendências esperavam pelo LigaZap: oferecer o portal na conversa ([[ADR-090 Portal do paciente]]), registrar o código de indicação ([[ADR-093 Comissões]]) e tratar a resposta do faltoso ([[ADR-106 Busca ativa de faltosos]]). O LigaZap já entregava os eventos com mensagem, mas não tinha como pedir algo ao LigaSystem no meio da conversa.

## Decisão
- **Uma rota no formato do conector:** `POST /api/v1/ligazap/conversa` (chave do agente), operação `pedidoConversa`, com `tipo` (portal, indicacao, faltoso) e o telefone da conversa.
  - Como na resposta às ofertas ([[ADR-208 Respostas às ofertas pelo WhatsApp]]), nunca falha por regra de negócio: devolve `resultado` e a `mensagem_whatsapp`. Erro só para falha técnica; 400 para parâmetros inválidos (o LigaZap não repete).
- **Portal:** gera o link do titular do número, sem enviar o evento `patient.portal`, porque a mensagem volta na resposta.
  - Com dois pacientes no mesmo número, pede o CPF.
  - Sem cadastro, sem data de nascimento ou com óbito registrado, o pedido vai para a recepção.
- **Indicação:** usa o atendimento particular mais próximo (dos últimos 30 dias ou futuro, com a conta aberta) do titular do número.
  - Responde código inválido, já registrada ou sem atendimento.
- **Falta:** o evento `appointment.no_show` ganha a mensagem própria ("Sentimos a sua falta… responda aqui"), que antes repetia a do agendamento.
  - A resposta do paciente entra na busca ativa como contato pelo WhatsApp, com o texto.
  - Se ele já remarcou ou a busca foi encerrada, responde de acordo.
- **No LigaZap** (repositório `ligazap/whatsapp`):
  - O assistente reconhece "meus agendamentos", "meus dados", "portal", "código de indicação ABC123" e "cupom ABC123".
  - Também reconhece o CPF enviado logo depois de "mais de um paciente".
  - A falta vira um aviso com resposta livre, que vai para a equipe e, com a operação, para a busca ativa.
  - Cada pedido fica em `integracao_pedidos_conversa` por 30 dias; o CPF e o texto são apagados ao concluir.

## Consequências
- **API:** `POST /api/v1/ligazap/conversa`; `GET /api/v1/ligazap/configuracao` passa a trazer `pedidoConversa`.
- **Contrato:** `scripts/ligazap-contract.ts` ganhou três verificações. e2e 98zzzzzzzzzzzzw.
- **Produção:**
  - Aplicar o SQL novo no Supabase do LigaZap.
  - Colar de novo a configuração do conector (com `pedidoConversa`) na Integração da agenda.
  - Assinar o evento `appointment.no_show` na assinatura de webhooks do LigaZap.
