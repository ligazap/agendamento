-- =====================================================================================
-- 210 · Controle de qualidade (ADR-260), achado incidental (ADR-261), dupla leitura (ADR-262)
-- e marcapasso na RM (ADR-263)
--  - equipments.requires_daily_qc e equipment_qc_tests: teste diário do equipamento.
--  - incidental_findings: achado incidental com o seguimento recomendado (só o fechamento muda, uma vez).
--  - procedures.requires_double_reading e report_readings: leituras do exame antes da liberação do laudo.
--  - patient_cardiac_devices e cardiac_device_sessions: dispositivo RM-condicional e períodos com a cardiologia.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE equipments ADD COLUMN IF NOT EXISTS requires_daily_qc boolean NOT NULL DEFAULT false;
ALTER TABLE procedures ADD COLUMN IF NOT EXISTS requires_double_reading boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS equipment_qc_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  equipment_id       uuid NOT NULL,
  test_date          date NOT NULL,
  result             text NOT NULL CHECK (result IN ('aprovado','reprovado')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (result = 'aprovado' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS equipment_qc_tests_dia_ix ON equipment_qc_tests (tenant_id, equipment_id, test_date, recorded_at DESC);

CREATE TABLE IF NOT EXISTS incidental_findings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  description        text NOT NULL CHECK (length(btrim(description)) BETWEEN 5 AND 500),
  recommendation     text NOT NULL CHECK (length(btrim(recommendation)) BETWEEN 5 AND 300),
  recommended_procedure_id uuid,
  due_date           date NOT NULL,
  radiologist        text NOT NULL CHECK (length(btrim(radiologist)) BETWEEN 3 AND 120),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  closed_status      text CHECK (closed_status IN ('marcado','dispensado')),
  closed_appointment_id uuid,
  closed_reason      text CHECK (closed_reason IS NULL OR length(btrim(closed_reason)) BETWEEN 5 AND 300),
  closed_by          text,
  closed_at          timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((closed_status IS NULL) = (closed_at IS NULL)),
  CHECK (closed_status IS DISTINCT FROM 'marcado' OR closed_appointment_id IS NOT NULL),
  CHECK (closed_status IS DISTINCT FROM 'dispensado' OR closed_reason IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, closed_appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, recommended_procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS incidental_findings_abertos_ix ON incidental_findings (tenant_id, patient_id) WHERE closed_status IS NULL;

CREATE OR REPLACE FUNCTION achado_so_fecha() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.closed_status IS NOT NULL
     OR (to_jsonb(NEW) - ARRAY['closed_status','closed_appointment_id','closed_reason','closed_by','closed_at'])
        <> (to_jsonb(OLD) - ARRAY['closed_status','closed_appointment_id','closed_reason','closed_by','closed_at']) THEN
    RAISE EXCEPTION 'achado incidental: só o fechamento muda, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE IF NOT EXISTS report_readings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  reader             text NOT NULL CHECK (length(btrim(reader)) BETWEEN 3 AND 120),
  category           text NOT NULL CHECK (category IN ('birads_0','birads_1','birads_2','birads_3','birads_4','birads_5','birads_6')),
  consensus          boolean NOT NULL DEFAULT false,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS report_readings_leitor_ux ON report_readings (tenant_id, appointment_id, lower(btrim(reader))) WHERE NOT consensus;
CREATE UNIQUE INDEX IF NOT EXISTS report_readings_consenso_ux ON report_readings (tenant_id, appointment_id) WHERE consensus;

CREATE TABLE IF NOT EXISTS patient_cardiac_devices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  device             text NOT NULL CHECK (device IN ('marcapasso','cdi','ressincronizador')),
  model              text NOT NULL CHECK (length(btrim(model)) BETWEEN 2 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_cardiac_devices_ux ON patient_cardiac_devices (tenant_id, patient_id) WHERE active;
CREATE TABLE IF NOT EXISTS cardiac_device_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  responsible        text NOT NULL CHECK (length(btrim(responsible)) BETWEEN 3 AND 120),
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  capacity           smallint NOT NULL CHECK (capacity BETWEEN 1 AND 20),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_by       text,
  cancelled_at       timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '14 hours'),
  CHECK (active = (cancelled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS cardiac_device_sessions_inicio_ix ON cardiac_device_sessions (tenant_id, starts_at) WHERE active;

-- travas: cadastro só desativado (201); testes e leituras só inserção (204); período só cancelado; achado só fecha
CREATE OR REPLACE FUNCTION periodo_so_cancela() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','cancelled_at','cancelled_by']) <> (to_jsonb(OLD) - ARRAY['active','cancelled_at','cancelled_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'período (%) só pode ser cancelado', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS patient_cardiac_devices_guarda ON patient_cardiac_devices;
CREATE TRIGGER patient_cardiac_devices_guarda BEFORE UPDATE ON patient_cardiac_devices FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS cardiac_device_sessions_guarda ON cardiac_device_sessions;
CREATE TRIGGER cardiac_device_sessions_guarda BEFORE UPDATE ON cardiac_device_sessions FOR EACH ROW EXECUTE FUNCTION periodo_so_cancela();
DROP TRIGGER IF EXISTS equipment_qc_tests_guarda ON equipment_qc_tests;
CREATE TRIGGER equipment_qc_tests_guarda BEFORE UPDATE ON equipment_qc_tests FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS report_readings_guarda ON report_readings;
CREATE TRIGGER report_readings_guarda BEFORE UPDATE ON report_readings FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS incidental_findings_guarda ON incidental_findings;
CREATE TRIGGER incidental_findings_guarda BEFORE UPDATE ON incidental_findings FOR EACH ROW EXECUTE FUNCTION achado_so_fecha();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['equipment_qc_tests', 'incidental_findings', 'report_readings', 'patient_cardiac_devices', 'cardiac_device_sessions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
END $$;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['equipment_qc_tests', 'incidental_findings', 'report_readings', 'patient_cardiac_devices', 'cardiac_device_sessions'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
