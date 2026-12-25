-- =====================================================================================
-- 244 · Cadastro completo do paciente (ADR-525)
-- Campos que o SUS (BPA/APAC/AIH), a TISS e a recepção pedem e o cadastro não tinha: nome da mãe, raça/cor (tabela do
-- IBGE/SUS), endereço com CEP, um segundo telefone e o contato de emergência. O sexo já existia (167).
-- Ficam em patients_data, fora da view cifrada `patients` (como o sexo, em 167, e o nome social, em 200): não pedem
-- recriar a view nem o gatilho. Colunas novas herdam a RLS (tenant_isolation) e os grants da tabela.
-- =====================================================================================
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS mother_name text
  CHECK (mother_name IS NULL OR length(btrim(mother_name)) BETWEEN 3 AND 120);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS race_color text
  CHECK (race_color IS NULL OR race_color IN ('branca', 'preta', 'parda', 'amarela', 'indigena', 'sem_informacao'));
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS address_zip text CHECK (address_zip IS NULL OR address_zip ~ '^\d{8}$');
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS address_street text CHECK (address_street IS NULL OR length(address_street) <= 150);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS address_number text CHECK (address_number IS NULL OR length(address_number) <= 15);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS address_complement text CHECK (address_complement IS NULL OR length(address_complement) <= 80);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS address_district text CHECK (address_district IS NULL OR length(address_district) <= 80);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS address_city text CHECK (address_city IS NULL OR length(address_city) <= 80);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS address_state text CHECK (address_state IS NULL OR address_state ~ '^[A-Z]{2}$');
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS phone2 text CHECK (phone2 IS NULL OR phone2 ~ '^\+\d{10,15}$');
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS emergency_name text
  CHECK (emergency_name IS NULL OR length(btrim(emergency_name)) BETWEEN 2 AND 120);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS emergency_phone text CHECK (emergency_phone IS NULL OR emergency_phone ~ '^\+\d{10,15}$');
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS emergency_relation text CHECK (emergency_relation IS NULL OR length(emergency_relation) <= 40);
