---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes, cadastro]
---
# ADR-526: Aviso de cadastro duplicado

## Contexto
A mesma pessoa cadastrada duas vezes (CPF digitado errado, sem CPF, nome abreviado) divide o histórico e os documentos.

## Decisão
- **`GET /patients/duplicados?nome&data_nascimento&telefone&ignorar`** devolve os possíveis duplicados:
  - **nome parecido e o mesmo nascimento:** o mesmo primeiro nome, metade dos sobrenomes em comum, sem acento e em qualquer ordem;
  - **o mesmo telefone:** comparado pelo hash.
- **No formulário:** antes de salvar, a lista aparece com "Usar este". Confirmar de novo grava assim mesmo (não bloqueia).
- **A resposta não traz dado sensível:** o CPF vai mascarado.

## Consequências
- Menos cadastros repetidos, sem travar a recepção nos homônimos.
