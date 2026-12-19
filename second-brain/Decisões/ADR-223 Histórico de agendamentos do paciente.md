---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, ui, agenda, paciente]
---
# ADR-223: Histórico de agendamentos do paciente

## Contexto
Uma das telas de referência que o Rauan mandou (de outro sistema) mostra o histórico de agendamentos do paciente: cabeçalho
com os dados do cadastro e uma tabela com data, tipo, status, local, especialidade, prestador, serviço, plano e quem
atualizou, com filtro por coluna. No LigaSystem, a equipe só via os agendamentos do paciente um a um, ou os futuros pelo
`GET /appointments/patient` (feito para o bot). Usamos só o layout; marca, textos e dados da tela de origem (que tinha
pacientes reais) não entram.

## Decisão
Uma rota de leitura, sem migration: **`GET /patients/:id/appointments?limite=`** (equipe; padrão 200, máximo 500).
- Cabeçalho: nome, prontuário, CPF, CNS, sexo, idade, convênio e plano do cadastro.
- Todos os agendamentos do paciente, cancelados, faltas e reagendados inclusive, do mais recente ao mais antigo, com o total.
- **Atualizado por / atualizado em:** a última linha da auditoria (`audit_logs`) do agendamento, que já guarda o nome e o papel
  de quem mudou.
- Tela: botão **Histórico de agendamentos** ao lado do paciente escolhido no Novo agendamento; abre uma janela larga com o
  cabeçalho e a tabela, com filtro TODOS por coluna e ordenação ao clicar no título.

## Tela própria no app novo (dez/2026)
- O histórico saiu do modal e abre numa guia nova, em `/app/pacientes/:id/historico-agendamentos`, pelos botões
  Histórico do agendamento e da tela Pacientes. A guia abre com `window.open` sem `noopener`, porque a sessão fica no
  `sessionStorage` e o navegador só a copia para a guia nova assim; o `opener` é apagado logo depois.
- Cabeçalho com voltar e trilha (Início > Detalhes do paciente > Histórico de agendamento), bloco de identificação
  (nº arquivo/prontuário, CPF, convênio, acomodação, CNS, nome completo e nome social) e a grade densa com ordenação,
  filtro TODOS por coluna, filtro por dia de atualização, ícone de detalhe (realçado quando há observação) e o total de
  registros.
- Sala/andar saiu da grade; no lugar entra a coluna Unidade. Tipo segue a tela de referência: consulta = Consulta,
  cirurgia = Cirúrgico, exame e medicação = Ambulatorial. Unidade, acomodação e nome social ficam vazios até o banco
  guardar esses dados (abaixo).

## Fora desta etapa (precisa de dado novo)
Nome social, município, unidade, setor, subespecialidade e acomodação: o cadastro não guarda. "Nº do arquivo" usa o
prontuário. Cada um pede migration.

## Consequências
- 3 consultas por chamada (cadastro, agendamentos com a última auditoria de cada um, total).
- Paciente com mais de 500 agendamentos mostra só os 500 mais recentes, com o total no topo.

## Migration 200: unidade, acomodação e nome social (dez/2026)
- `rooms.unit` (texto, 1 a 60 caracteres): a unidade onde fica a sala. O histórico devolve `unidade` em cada agendamento,
  e a tela nova mostra a Unidade no lugar de Sala/andar. Não há tela para cadastrar salas: a unidade de cada sala entra
  por SQL do administrador.
- `patients_data.social_name` (2 a 120) e `patients_data.accommodation` (`enfermaria` ou `apartamento`), fora da view
  cifrada `patients`, como o sexo (167): sem recriar a view nem o gatilho. O cadastro (`POST/PATCH /patients`) aceita
  `nome_social` e `acomodacao`; o histórico devolve os dois no cabeçalho.
- Ordem para publicar: aplicar a migration no banco antes de mesclar o código, porque a busca de pacientes passa a ler
  as colunas novas. `ADD COLUMN IF NOT EXISTS` não afeta o código antigo.
- Município, setor e subespecialidade continuam fora.
