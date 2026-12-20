-- =====================================================================================
-- 205 · Amamentação no exame (ADR-240), recuperação pós-sedação (ADR-241), ordem dos exames no dia (ADR-242)
-- e acesso venoso difícil (ADR-243)
--  - breastfeeding_rules / breastfeeding_checks: interrupção da amamentação por procedimento; a pergunta do agendamento.
--  - sedation_recovery_settings: leitos de recuperação e o tempo padrão (o procedimento pode ter rpa_minutes).
--  - exam_order_rules: qual exame vem antes no mesmo dia.
--  - difficult_iv_access, procedures.requires_iv, iv_access_settings, iv_access_records: o paciente de punção difícil,
--    a chegada antecipada e o registro do acesso que deu certo.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS breastfeeding_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  interrupt_hours    smallint NOT NULL CHECK (interrupt_hours BETWEEN 1 AND 720),
  guidance           text CHECK (guidance IS NULL OR length(btrim(guidance)) BETWEEN 3 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS breastfeeding_rules_ux ON breastfeeding_rules (tenant_id, procedure_id) WHERE active;
CREATE TABLE IF NOT EXISTS breastfeeding_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  rule_id            uuid NOT NULL,
  interrupt_hours    smallint NOT NULL CHECK (interrupt_hours BETWEEN 1 AND 720),
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','amamenta','nao_amamenta')),
  channel            text CHECK (channel IN ('bot','portal','recepcao')),
  answered_by        text,
  answered_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES breastfeeding_rules(tenant_id, id),
  CHECK ((status = 'pendente') = (answered_at IS NULL)),
  CHECK (answered_at IS NULL OR (answered_by IS NOT NULL AND channel IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS breastfeeding_checks_pend_ix ON breastfeeding_checks (tenant_id) WHERE status = 'pendente';

CREATE TABLE IF NOT EXISTS sedation_recovery_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  beds               smallint NOT NULL CHECK (beds BETWEEN 1 AND 50),
  default_minutes    smallint NOT NULL CHECK (default_minutes BETWEEN 15 AND 240),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS sedation_recovery_settings_uma_ativa ON sedation_recovery_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS exam_order_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  first_procedure_id uuid NOT NULL,
  then_procedure_id  uuid NOT NULL,
  mode               text NOT NULL CHECK (mode IN ('avisar','bloquear')),
  reason             text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, first_procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, then_procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (first_procedure_id <> then_procedure_id),
  CHECK (active = (deactivated_at IS NULL))
);
-- um par ativo só, em qualquer sentido
CREATE UNIQUE INDEX IF NOT EXISTS exam_order_rules_par_ux ON exam_order_rules
  (tenant_id, LEAST(first_procedure_id, then_procedure_id), GREATEST(first_procedure_id, then_procedure_id)) WHERE active;

ALTER TABLE procedures ADD COLUMN IF NOT EXISTS requires_iv boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS difficult_iv_access (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  reason             text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS difficult_iv_access_ux ON difficult_iv_access (tenant_id, patient_id) WHERE active;
CREATE TABLE IF NOT EXISTS iv_access_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  extra_minutes      smallint NOT NULL CHECK (extra_minutes BETWEEN 5 AND 60),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS iv_access_settings_uma_ativa ON iv_access_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS iv_access_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  device             text NOT NULL CHECK (device IN ('periferico','port_a_cath','picc','tunelizado')),
  site               text NOT NULL CHECK (length(btrim(site)) BETWEEN 3 AND 80),
  gauge              text CHECK (gauge IS NULL OR length(btrim(gauge)) BETWEEN 1 AND 20),
  attempts           smallint NOT NULL CHECK (attempts BETWEEN 1 AND 10),
  success            boolean NOT NULL,
  ultrasound_guided  boolean NOT NULL DEFAULT false,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS iv_access_records_patient_ix ON iv_access_records (patient_id, recorded_at DESC);

-- regras e configurações: só desativadas (função da migration 201)
DROP TRIGGER IF EXISTS breastfeeding_rules_guarda ON breastfeeding_rules;
CREATE TRIGGER breastfeeding_rules_guarda BEFORE UPDATE ON breastfeeding_rules FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS sedation_recovery_settings_guarda ON sedation_recovery_settings;
CREATE TRIGGER sedation_recovery_settings_guarda BEFORE UPDATE ON sedation_recovery_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS exam_order_rules_guarda ON exam_order_rules;
CREATE TRIGGER exam_order_rules_guarda BEFORE UPDATE ON exam_order_rules FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS difficult_iv_access_guarda ON difficult_iv_access;
CREATE TRIGGER difficult_iv_access_guarda BEFORE UPDATE ON difficult_iv_access FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS iv_access_settings_guarda ON iv_access_settings;
CREATE TRIGGER iv_access_settings_guarda BEFORE UPDATE ON iv_access_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
-- registro do acesso: só inserção (função da migration 204)
DROP TRIGGER IF EXISTS iv_access_records_guarda ON iv_access_records;
CREATE TRIGGER iv_access_records_guarda BEFORE UPDATE ON iv_access_records FOR EACH ROW EXECUTE FUNCTION so_insercao();

CREATE OR REPLACE FUNCTION breastfeeding_checks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status','channel','answered_by','answered_at']) <> (to_jsonb(OLD) - ARRAY['status','channel','answered_by','answered_at'])
     OR OLD.status <> 'pendente' THEN
    RAISE EXCEPTION 'amamentação: a resposta é registrada uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS breastfeeding_checks_guarda ON breastfeeding_checks;
CREATE TRIGGER breastfeeding_checks_guarda BEFORE UPDATE ON breastfeeding_checks FOR EACH ROW EXECUTE FUNCTION breastfeeding_checks_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['breastfeeding_rules', 'breastfeeding_checks', 'sedation_recovery_settings', 'exam_order_rules',
                           'difficult_iv_access', 'iv_access_settings', 'iv_access_records'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON breastfeeding_rules, breastfeeding_checks, sedation_recovery_settings, exam_order_rules,
  difficult_iv_access, iv_access_settings, iv_access_records TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['breastfeeding_rules', 'breastfeeding_checks', 'sedation_recovery_settings', 'exam_order_rules',
                               'difficult_iv_access', 'iv_access_settings', 'iv_access_records'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
