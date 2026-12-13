---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, paciente, responsavel, whatsapp, lgpd]
---
# ADR-166: Responsável pelo paciente

## Contexto
Criança, idoso dependente e paciente interditado são agendados por outra pessoa, pelo telefone dela. O bot só reconhecia o telefone do próprio paciente e recusava o do responsável.

## Decisão
- **Cadastro** (recepção e administrador):
  - nome, parentesco, telefone, se é o responsável legal e se recebe as mensagens;
  - o telefone é gravado cifrado, com hash de busca, como o do paciente (ADR-058), e entra na troca de chave `private.pii_rotacionar()`;
  - o telefone do próprio paciente → 422; o mesmo telefone ativo de novo → 409;
  - a revogação, com motivo, é final.
- **No bot:**
  - o telefone do responsável sozinho não identifica o paciente: a busca de horários não identifica, e a marcação → 409 `PACIENTE_AMBIGUO` ("peça o CPF do paciente");
  - com o CPF do paciente e o telefone do responsável: marca, confirma, cancela e remarca como o titular;
  - revogado, o telefone deixa de valer (403).
- **Mensagens:** os eventos do agendamento levam `responsavel` (nome, parentesco, telefone) quando há um ativo que recebe as mensagens; o responsável legal vem primeiro.

## Consequências
- **Migration 152:** `patient_guardians`, com RLS, política e gatilho; recria `private.pii_rotacionar()` com os telefones dos responsáveis.
- **API:** `GET /api/v1/guardians` e `/patient`; `POST /guardians` e `/:id/revoke` (recepção e administrador).
- **Aba "Responsáveis"** (prefixo `kg`).
- **e2e 98zzzzg.**
