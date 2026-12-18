-- =====================================================================================
-- 200 · Unidade da sala, acomodação e nome social do paciente (ADR-223)
-- O Histórico de agendamentos (app novo) mostra a Unidade no lugar de Sala/andar e, no bloco do paciente, a
-- Acomodação e o Nome social. Nenhum dos três existia no banco.
--  - rooms.unit: a unidade do hospital onde fica a sala (texto livre, ex.: prédio principal, anexo, policlínica).
--  - patients_data.social_name: nome social informado pelo paciente.
--  - patients_data.accommodation: acomodação de internação coberta (enfermaria ou apartamento).
-- Os dois campos do paciente ficam em patients_data, fora da view cifrada `patients` (como o sexo, em 167): não são
-- cifrados e não pedem recriar a view nem o gatilho. Colunas novas herdam a RLS e os grants das tabelas.
-- =====================================================================================
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS unit text
  CHECK (unit IS NULL OR length(btrim(unit)) BETWEEN 1 AND 60);

ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS social_name text
  CHECK (social_name IS NULL OR length(btrim(social_name)) BETWEEN 2 AND 120);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS accommodation text
  CHECK (accommodation IS NULL OR accommodation IN ('enfermaria', 'apartamento'));
