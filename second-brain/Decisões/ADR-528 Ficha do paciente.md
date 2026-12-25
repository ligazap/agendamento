---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes, interface]
---
# ADR-528: Ficha do paciente

## Contexto
Os dados do paciente ficavam espalhados: cadastro num diálogo, histórico numa página, alergias no prontuário, pendência no
financeiro. O Tasy e o Sistema Amigo têm uma ficha única com o cabeçalho do paciente sempre à vista.

## Decisão
- **`GET /patients/:id/ficha`** (equipe), numa ida só, devolve:
  - o cadastro, com o que falta completar;
  - as alergias ativas (as graves primeiro) ou "nega alergias";
  - os 5 próximos agendamentos;
  - os documentos emitidos: atestados, declarações, receitas, encaminhamentos e pedidos de exames, só com tipo, código e data, sem o texto;
  - a pendência e o bloqueio por débito (ADR-175);
  - os indicadores (ADR-532).
- **Página `fichapac`:**
  - cabeçalho fixo com nome, idade, sexo, prontuário, CPF e convênio;
  - alertas em destaque: alergia, alergias não verificadas, cadastro incompleto, débito, falta muito;
  - abas Dados, Agendamentos, Documentos e Financeiro (setas do teclado);
  - botões Agendar e Editar cadastro.
- **Por onde se abre:**
  - o botão "Ficha" na lista de Pacientes;
  - o link "Ficha do paciente" no Novo agendamento;
  - "Detalhes do paciente" no histórico.

## Consequências
- Nenhuma tabela nova. A ficha não mostra texto clínico, só o que a recepção já vê em outras telas.
