---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes, cadastro, migration]
---
# ADR-525: Cadastro completo do paciente

## Contexto
O cadastro tinha nome, CPF, nascimento, telefone, e-mail e convênio. Faltavam os dados que o SUS (CNS, nome da mãe, raça/cor),
a TISS e a recepção pedem: endereço, um segundo telefone e o contato de emergência.

## Decisão
- **Migration 244:** colunas em `patients_data`, que herdam a RLS e os grants da tabela:
  - `mother_name` e `race_color` (lista do IBGE);
  - endereço: `address_zip` (8 dígitos), `address_street`, `address_number`, `address_complement`, `address_district`, `address_city`, `address_state` (UF);
  - `phone2`;
  - emergência: `emergency_name`, `emergency_phone`, `emergency_relation`.

  Cada coluna tem o seu CHECK.
- **API (`/patients`):**
  - campos novos `sexo`, `nome_mae`, `raca_cor`, `cep`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf`, `telefone2`, `contato_emergencia`, `parentesco_emergencia` e `telefone_emergencia`;
  - `cadastro_pendente` lista o que falta (nome da mãe, sexo, raça/cor, endereço);
  - a auditoria mascara os telefones novos.
- **CEP:** `GET /cep/:cep` consulta o ViaCEP (gratuito, sem chave), com 4 s de teto e cache em memória. Sem rede, o formulário segue sem preencher.
- **Formulário em blocos:** Identificação, "Dados para o SUS e a TISS", Contato, Endereço e "Convênio e prontuário".

## Consequências
- Nada é obrigatório além do que já era: a recepção completa na chegada, e o sistema aponta o que falta.
