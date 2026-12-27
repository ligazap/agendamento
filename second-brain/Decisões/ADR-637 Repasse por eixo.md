# ADR-637 — Repasse por eixo

## Contexto
Inspirado no Conceive (Repasse). O Croft já apura o repasse médico (honorários, ADR-080) e mostra o eixo por convênio.
Faltava ver o mesmo repasse por outros eixos: por forma de recebimento (crédito/cartão) e por profissional.

## Decisão
- Relatório **somente-leitura** sobre `fee_items` (os honorários já apurados), sem tabela nova e sem mexer no cálculo do
  repasse. Para uma competência fechada, soma `fee_amount` e quebra em três eixos:
  - **por forma de recebimento:** dinheiro, PIX, cartão (do recebimento no caixa do título, `cash_movements`), ou
    "convênio" quando a conta é de plano.
  - **por profissional:** o médico que recebe o repasse (`fee_statements.professional_id`).
  - **por convênio:** o eixo que já existia, agora no mesmo lugar.
- **Ética:** não é um novo pagamento. O Código de Ética Médica proíbe o médico receber por encaminhar paciente; isso
  continua valendo (o repasse ao parceiro indicador é a comissão da ADR-093, não isto). Este módulo só organiza a visão do
  que já foi apurado.

## Interface
- Nova tela **Repasse por eixo** (Faturamento): escolhe a competência e mostra o total e as três tabelas.

## Rotas
- `GET /repasse/eixos?competencia=AAAA-MM` (faturamento, admin).

## Consequências
- Guardado no e2e (seção 98zzzzzzzzzzC): o total e o nº de atendimentos batem com os honorários da competência, cada eixo
  soma o total, competência inválida → 400, recepção → 403, e o relatório do tenant só soma os honorários do próprio tenant
  (RLS da `fee_items`).
