---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, farmacia, estoque]
---
# ADR-699: Livro de medicamentos controlados

## Contexto
A receita de controle especial já existia; a escrituração da farmácia (Portaria SVS/MS 344/1998), não.

## Decisão
- O item do estoque recebe a lista (A1, B1, C1…) e abre o livro com o saldo de cada lote.
- Quem escreve a linha é um gatilho em `inventory_movements`. Assim entram sozinhas a baixa do atendimento, a quimioterapia oral, o home care, a contagem, o descarte e o recebimento da compra. O app não tem permissão de inclusão.
- Cada linha tem número, histórico, lote, saldo do lote e do item, e não se altera. Baixa além do saldo fica escrita como "SAÍDA SEM SALDO".
- Toda linha espera a conferência de outra pessoa, com o login dela. Quem lançou não confere a própria (vale também no banco). Ressalva fica registrada; o acerto do saldo é pela contagem.
- Entrada de controlado exige lote, validade e nota. Perda pede causa; extravio, roubo e furto pedem o boletim de ocorrência. Dispensação avulsa pede paciente, prescritor e receita.
- Encerrar o livro é do administrador, com motivo. Reabrir lança a diferença do período sem escrituração.
- Impressão por período com balanço, assinaturas e pendências à vista.

## Alternativas descartadas
- **Escrever o livro em cada serviço**: bastaria um módulo esquecer para o livro não bater.
- **Senha da segunda pessoa na mesma tela**: incentiva a deixar a senha com o colega.

## Consequências
- Migration 288. A tela pede para confirmar com a Vigilância Sanitária local se o livro informatizado é aceito. O envio ao SNGPC não está incluído.
- A comparação de pessoas é pelo nome: dois usuários com o mesmo nome não conferem um ao outro.
