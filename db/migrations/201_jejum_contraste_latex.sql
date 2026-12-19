-- =====================================================================================
-- 201 · Hora-limite do jejum (ADR-225), função renal antes do contraste (ADR-226) e alergia a látex na agenda (ADR-227)
--  - fasting_cutoffs: o exame com preparo de jejum só começa até a hora-limite (uma regra ativa por preparo, ou geral com
--    preparo nulo para todo preparo com jejum). Só é desativada.
--  - contrast_renal_settings: corte da filtração (CKD-EPI 2021) e validade da creatinina para exames com contraste
--    (preparos.requires_contrast). Uma ativa por hospital; só é desativada. Sem configuração ativa, a regra não vale.
--  - contrast_renal_checks: a checagem de cada agendamento com contraste (apta, pendente ou liberada pelo médico).
--    A pendência bloqueia o check-in até a creatinina válida ou a liberação médica.
--  - Látex: sem tabela nova; usa a alergia ativa do prontuário (patient_allergies, categoria latex). Índice parcial.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS fasting_cutoffs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  preparo_id         uuid,                                   -- nulo: todo preparo com jejum
  latest_start       time NOT NULL CHECK (latest_start BETWEEN '06:00' AND '16:00'),
  reason             text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, preparo_id) REFERENCES preparos(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS fasting_cutoffs_ativa_uq
  ON fasting_cutoffs (tenant_id, coalesce(preparo_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;

CREATE TABLE IF NOT EXISTS contrast_renal_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  min_egfr           numeric(5,1) NOT NULL CHECK (min_egfr BETWEEN 10 AND 90),      -- mL/min/1,73 m²
  validity_days      int NOT NULL CHECK (validity_days BETWEEN 1 AND 180),          -- idade máxima da creatinina
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS contrast_renal_settings_ativa_uq ON contrast_renal_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS contrast_renal_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  setting_id         uuid NOT NULL,
  status             text NOT NULL CHECK (status IN ('apto','pendente','liberado')),
  reason             text CHECK (reason IN ('sem_creatinina','tfg_baixa','sem_idade')),
  creatinine         numeric(6,2),
  egfr               numeric(5,1),
  result_at          timestamptz,                            -- liberação da creatinina usada
  checked_at         timestamptz NOT NULL DEFAULT now(),
  released_physician text,
  released_reason    text,
  released_by        text,
  released_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, setting_id) REFERENCES contrast_renal_settings(tenant_id, id),
  CHECK ((status = 'apto') = (reason IS NULL) OR status = 'liberado'),
  CHECK ((status = 'liberado') = (released_at IS NOT NULL)),
  CHECK (released_at IS NULL OR (released_physician IS NOT NULL AND released_reason IS NOT NULL AND released_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS contrast_renal_checks_pend_ix ON contrast_renal_checks (tenant_id, status) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS contrast_renal_checks_patient_ix ON contrast_renal_checks (patient_id);

CREATE OR REPLACE FUNCTION regra_so_desativa() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','deactivated_at','deactivated_by']) <> (to_jsonb(OLD) - ARRAY['active','deactivated_at','deactivated_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'regra (%) só pode ser desativada', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fasting_cutoffs_guarda ON fasting_cutoffs;
CREATE TRIGGER fasting_cutoffs_guarda BEFORE UPDATE ON fasting_cutoffs FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS contrast_renal_settings_guarda ON contrast_renal_settings;
CREATE TRIGGER contrast_renal_settings_guarda BEFORE UPDATE ON contrast_renal_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();

-- a checagem: a identidade não muda e a liberação médica é definitiva
CREATE OR REPLACE FUNCTION contrast_renal_checks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.appointment_id <> OLD.appointment_id OR NEW.patient_id <> OLD.patient_id
     OR NEW.setting_id <> OLD.setting_id OR NEW.created_at <> OLD.created_at OR OLD.status = 'liberado' THEN
    RAISE EXCEPTION 'checagem renal: só a situação muda, e a liberação médica é definitiva' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS contrast_renal_checks_guarda ON contrast_renal_checks;
CREATE TRIGGER contrast_renal_checks_guarda BEFORE UPDATE ON contrast_renal_checks FOR EACH ROW EXECUTE FUNCTION contrast_renal_checks_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fasting_cutoffs', 'contrast_renal_settings', 'contrast_renal_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON fasting_cutoffs, contrast_renal_settings, contrast_renal_checks TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['fasting_cutoffs', 'contrast_renal_settings', 'contrast_renal_checks'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS patient_allergies_latex_ix ON patient_allergies (patient_id) WHERE category = 'latex' AND status = 'ativa';
